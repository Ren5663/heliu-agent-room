import {tr} from './i18n.ts'
import {connect,checkServerIdentity} from 'node:tls'
import {X509Certificate} from 'node:crypto'
import {tailRange} from './devices.ts'
import {insist} from './validate.ts'
export interface Target {host:string;port:number;pin:string}
export function validateTarget(peer:Target) {
  insist(tailRange(peer.host)&&Number.isInteger(peer.port)&&peer.port>=1024&&peer.port<=65535&&/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(peer.pin),tr('仅允许已固定证书的 Tailscale 地址'))
}
export function verifiedLeaf(raw:Buffer|string,address:string,pin?:string){
  const cert=new X509Certificate(raw)
  insist(tailRange(address)&&(!pin||cert.fingerprint256===pin)&&cert.checkIP(address)===address,
    tr('主机地址或证书指纹不匹配，已阻止连接。请在主机上核对证书。'))
  insist(!cert.ca&&cert.keyUsage?.includes('1.3.6.1.5.5.7.3.1')&&cert.verify(cert.publicKey),
    tr('主机没有提供有效的合流服务器证书。'))
  insist(Date.parse(cert.validFrom)<=Date.now()&&Date.now()<Date.parse(cert.validTo),tr('证书时间无效，请核对设备时钟及证书有效期。'))
  return cert
}
// Heliu identities are pinned, self-signed end-entity certificates (CA=false).
// BoringSSL and OpenSSL disagree about treating a leaf as a root CA. Do not
// promote it to a CA or change any global trust settings. Authenticate this exact
// TLS session against the out-of-band pin *before* creating an HTTP request.
// Every request uses a new direct socket. No pool, proxy, redirect or TLS resumption.
export async function pinnedConnection(peer:Target,signal:AbortSignal){
  validateTarget(peer)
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
        insist(socket.encrypted&&socket.remoteAddress===peer.host&&cert?.raw?.length,tr('无法确认私网主机身份。'))
        verifiedLeaf(cert.raw,peer.host,peer.pin)
        insist(!checkServerIdentity(peer.host,cert),tr('主机证书与配对地址不符。'))
        resolve(socket)
      }catch(error){socket.destroy();reject(error)}
    })
  })
}
