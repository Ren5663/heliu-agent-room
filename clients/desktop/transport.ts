import {request as http} from 'node:http'
import {request as https} from 'node:https'
import {connect,checkServerIdentity} from 'node:tls'
import {randomUUID} from 'node:crypto'
import {allowedRoute} from '../../shared/bridge.ts'
import {checkedPair} from '../../shared/pair.ts'
import {tailRange} from '../../server/devices.ts'
import {ClientError,insist,limits,obj} from '../../server/validate.ts'
import {verifiedLeaf} from './identity.ts'

export interface Target {host:string;port:number;pin:string}
export interface Credential extends Target{secret:string}
export interface LocalAccess {port:number;master:string}
export interface Message {path:string;body:string;key:string}
export interface Packet extends Message {scope:string;id:string}
export interface Frame {status:number;data:Buffer}
export function addressOf(peer:Target){return peer.host+':'+peer.port}
export function validateTarget(peer:Target) {
  insist(tailRange(peer.host)&&Number.isInteger(peer.port)&&peer.port>=1024&&peer.port<=65535&&/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(peer.pin),'仅允许已固定证书的 Tailscale 地址')
}
export function validSecret(token:unknown):token is string {
  return typeof token==='string'&&/^[A-Za-z0-9_-]{43}$/.test(token)
}
// Heliu identities are pinned, self-signed end-entity certificates (CA=false).
// BoringSSL and OpenSSL disagree about treating a leaf as a root CA. Do not
// promote it to a CA or change any global trust settings. Authenticate this exact
// TLS session against the out-of-band pin *before* creating an HTTP request.
// Every request uses a new direct socket. No pool, proxy, redirect or TLS resumption.
async function pinnedConnection(peer:Target,signal:AbortSignal){
  signal.throwIfAborted()
  return new Promise<import('node:tls').TLSSocket>((resolve,reject)=>{
    const socket=connect({host:peer.host,port:peer.port,minVersion:'TLSv1.2',
      rejectUnauthorized:false})
    const onAbort=()=>socket.destroy(new Error('aborted'))
    signal.addEventListener('abort',onAbort,{once:true})
    const timer=setTimeout(()=>socket.destroy(new Error('timeout')),6500)
    socket.once('error',reject)
    socket.once('close',()=>{clearTimeout(timer);signal.removeEventListener('abort',onAbort);reject(new Error('closed'))})
    socket.once('secureConnect',()=>{
      clearTimeout(timer)
      try{
        signal.throwIfAborted()
        socket.disableRenegotiation()
        const cert=socket.getPeerCertificate()
        insist(socket.encrypted&&socket.remoteAddress===peer.host&&cert?.raw?.length,'无法确认私网主机身份。')
        verifiedLeaf(cert.raw,peer.host,peer.pin)
        insist(!checkServerIdentity(peer.host,cert),'主机证书与配对地址不符。')
        resolve(socket)
      }catch(error){socket.destroy();reject(error)}
    })
  })
}
export async function transmit(target:Target|LocalAccess,secret:string,m:Message,abort?:AbortSignal):Promise<Frame>{
  const {path,body,key}=m
  const remote='pin' in target
  const pairing=path==='session'
  if(remote)validateTarget(target)
  else insist(Number.isInteger(target.port)&&target.port>0&&target.port<=65535&&target.master===secret,'本机服务凭据已失效')
  insist(allowedRoute(path,!!body)&&/^[a-f0-9]{32}$/.test(key)&&Buffer.byteLength(body)<=(pairing?2048:limits.body),'不允许此请求')
  insist(pairing?remote&&!secret:validSecret(secret),'设备未配对',401)
  const deadline=AbortSignal.timeout(path.startsWith('sync')||path==='probe'?38000:26000)
  const signal=abort?AbortSignal.any([deadline,abort]):deadline
  const socket=remote?await pinnedConnection(target,signal):undefined
  const headers={'X-Heliu-Client':'1',Connection:'close',
    ...(secret?{Authorization:'Bearer '+secret}:{}),
    ...(body?{'Content-Type':'application/json','Content-Length':String(Buffer.byteLength(body)),'Idempotency-Key':key}:{})}
  try{
    signal.throwIfAborted()
    return await new Promise<Frame>((resolve,reject)=>{
      const channel=socket?{createConnection:()=>socket}:{agent:false as const}
      const req=(remote?https:http)({
        host:remote?target.host:'127.0.0.1',port:target.port,...channel,
        method:body?'POST':'GET',path:'/api/'+path,headers,signal,
      },res=>{
        const status=res.statusCode??500
        if(status<200||status>=300&&status<400||status>599||res.headers['content-encoding']){
          res.destroy()
          reject(new ClientError('主机返回了不允许的响应，已阻止连接。'));return
        }
        const chunks:Buffer[]=[]
        let bytes=0
        res.on('data',(part:Buffer)=>{
          bytes+=part.length
          if(bytes>(pairing?4096:28*1024*1024)){res.destroy(new ClientError('主机响应过大'));return}
          chunks.push(part)
        })
        res.on('error',reject)
        res.on('end',()=>{
          if(!res.complete){reject(new ClientError('未收到完整的响应'));return}
          resolve({status,data:Buffer.concat(chunks)})
        })
      })
      req.once('error',reject)
      req.end(body||undefined)
    })
  }finally{socket?.destroy()}
}
export async function pairRemote(code:string,client:string,signal?:AbortSignal) {
  let decoded
  try{decoded=await checkedPair(code)}catch(e){throw new ClientError((e as Error).message)}
  const {host,port,pin,data}=decoded
  const target={host,port,pin}
  const body=JSON.stringify({name:client+' 客户端',ticket:Buffer.from(data.slice(42,62)).toString('base64url'),persist:true})
  const r=await transmit(target,'',{path:'session',body,key:randomUUID().replaceAll('-','')},signal)
  insist(r.status===200,r.status===429?'尝试过多，请稍后重试':'配对码已失效或不适用于这台设备',r.status)
  const json=obj(JSON.parse(r.data.toString('utf8')))
  insist(validSecret(json.key)&&typeof json.expires==='number'&&Number.isSafeInteger(json.expires)&&typeof json.viewer==='boolean','主机的配对响应无效')
  return {...target,secret:json.key,expires:json.expires,viewer:json.viewer}
}
export function downloadName(path:string){
  const id=path.split('/')[1].slice(0,8)
  const kind=path.split('type=')[1].split('&')[0]
  const ext=kind==='report'?'md':kind==='json'?'json':kind==='patch'?'patch':'zip'
  return 'heliu-'+id+'-'+kind+'.'+ext
}
