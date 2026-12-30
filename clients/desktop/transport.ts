import {locale,type Language} from '../../shared/language.ts'
import {tr} from './i18n.ts'
import {request as http} from 'node:http'
import {request as https} from 'node:https'
import {randomUUID} from 'node:crypto'
import {allowedRoute} from '../../shared/bridge.ts'
import {checkedPair} from '../../shared/pair.ts'
import {ClientError,insist,limits,obj} from '../../server/validate.ts'
import {pinnedConnection,validateTarget} from '../../server/pinned.ts'
import type {Target} from '../../server/pinned.ts'
export {validateTarget} from '../../server/pinned.ts'
export type {Target} from '../../server/pinned.ts'

export interface Credential extends Target{secret:string}
export interface LocalAccess {port:number;master:string}
export interface Message {path:string;body:string;key:string}
export interface Packet extends Message {scope:string;id:string;lang?:Language}
export interface Frame {status:number;data:Buffer}
export function addressOf(peer:Target){return peer.host+':'+peer.port}
export function validSecret(token:unknown):token is string {
  return typeof token==='string'&&/^[A-Za-z0-9_-]{43}$/.test(token)
}
export async function transmit(target:Target|LocalAccess,secret:string,m:Message,abort?:AbortSignal):Promise<Frame>{
  const {path,body,key}=m
  const remote='pin' in target
  const pairing=path==='session'
  if(remote)validateTarget(target)
  else insist(Number.isInteger(target.port)&&target.port>0&&target.port<=65535&&target.master===secret,tr('本机服务凭据已失效'))
  insist(allowedRoute(path,!!body)&&/^[a-f0-9]{32}$/.test(key)&&Buffer.byteLength(body)<=(pairing?2048:limits.body),tr('不允许此请求'))
  insist(pairing?remote&&!secret:validSecret(secret),tr('设备未配对'),401)
  const deadline=AbortSignal.timeout(path.startsWith('sync')||path==='probe'?38000:26000)
  const signal=abort?AbortSignal.any([deadline,abort]):deadline
  const socket=remote?await pinnedConnection(target,signal):undefined
  const headers={'Accept-Language':locale(),'X-Heliu-Client':'1',Connection:'close',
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
          reject(new ClientError(tr('主机返回了不允许的响应，已阻止连接。')));return
        }
        const chunks:Buffer[]=[]
        let bytes=0
        res.on('data',(part:Buffer)=>{
          bytes+=part.length
          if(bytes>(pairing?4096:28*1024*1024)){res.destroy(new ClientError(tr('主机响应过大')));return}
          chunks.push(part)
        })
        res.on('error',reject)
        res.on('end',()=>{
          if(!res.complete){reject(new ClientError(tr('未收到完整的响应')));return}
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
  insist(r.status===200,r.status===429?tr('尝试过多，请稍后重试'):tr('配对码已失效或不适用于这台设备'),r.status)
  const json=obj(JSON.parse(r.data.toString('utf8')))
  insist(validSecret(json.key)&&typeof json.expires==='number'&&Number.isSafeInteger(json.expires)&&typeof json.viewer==='boolean',tr('主机的配对响应无效'))
  return {...target,secret:json.key,expires:json.expires,viewer:json.viewer}
}
export function downloadName(path:string){
  const id=path.split('/')[1].slice(0,8)
  const kind=path.split('type=')[1].split('&')[0]
  const ext=kind==='report'?'md':kind==='json'?'json':kind==='patch'?'patch':'zip'
  return 'heliu-'+id+'-'+kind+'.'+ext
}
