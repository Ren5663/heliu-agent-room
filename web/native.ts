import {language} from '../shared/language.ts'
import {acceptFrame,framePort} from './window-frame.ts'
import {tr} from './i18n.ts'
// A narrow local bridge. No native endpoint accepts URLs, shell commands or arbitrary headers.
import type {LocalPath,HostDirectory} from '../shared/hosts.ts'
type Reply={id:string;status:number;text:string}
type Finish=(value:Response)=>void
interface Shell {
  heliu?:{request:(message:string)=>Promise<Reply>}
  webkit?:{messageHandlers?:{heliu?:{postMessage:(message:string)=>Promise<Reply>}}}
}
const shell=window as Window&Shell
const android=location.origin==='https://appassets.androidplatform.net'
const ios=location.protocol==='heliu-ios:'&&location.hostname==='app'?shell.webkit?.messageHandlers?.heliu:undefined
const app=location.protocol==='heliu:'&&location.hostname==='app'?shell.heliu:undefined
export const native=android?'Android':ios?'iOS':app?'桌面':''
export const managed=!!(app||ios||android)
export const handheld=!!(ios||android)
let scope=''
let selected=''
export const storageScope=()=>selected?selected+'.':''
// Bind one document to exactly one host. Switching always opens a fresh document.
export async function readHosts(){
  const value=await operation<HostDirectory>('local/hosts')
  if(!value.scope||!Array.isArray(value.hosts)||!value.platform)throw new Error(tr('无法读取主机列表。'))
  return value
}
export function bindHosts(value:HostDirectory) {
  if(scope&&value.scope!==scope)throw new Error(tr('主机已变更，请重新打开合流。'))
  scope=value.scope
  selected=value.active
}
export async function operation<T=unknown>(path:LocalPath,body?:unknown):Promise<T>{
  if(!managed)throw new Error(tr('请在客户端内完成这项操作。'))
  const key=Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('')
  const response=await request(path,body,key)
  const data=await response.json()
  if(!response.ok)throw new Error(data?.error||tr('操作失败，请重试。'))
  return data as T
}
const pending=new Map<string,Finish>()
function receive(msg:Reply){
  const fn=pending.get(msg.id)
  if(!fn)return
  pending.delete(msg.id)
  fn(new Response(msg.text,{status:msg.status||503,headers:{'Content-Type':'application/json'}}))
}
const outbox:string[]=[]
let port:MessagePort|undefined
if(android)window.addEventListener('message',e=>{
  const modern=e.data==='heliu-port-v2'
  if((!modern&&e.data!=='heliu-port-v1')||port||e.ports.length!==1||window.top!==window)return
  port=e.ports[0]
  framePort(port,modern)
  port.onmessage=event=>{
    if(typeof event.data!=='string')return
    let packet
    try{packet=JSON.parse(event.data)}catch{return}
    if(!packet||typeof packet!=='object'||Array.isArray(packet))return
    if(!acceptFrame(packet))receive(packet)
  }
  for(const item of outbox.splice(0))port.postMessage(item)
})
let seq=crypto.getRandomValues(new Uint32Array(1))[0]
export async function request(path:string,data:unknown,key:string,signal?:AbortSignal):Promise<Response>{
  if(signal?.aborted)throw signal.reason
  const id=String(++seq)
  return new Promise<Response>((resolve,reject)=>{
    const clear=()=>{
      clearTimeout(timer)
      pending.delete(id)
      signal?.removeEventListener('abort',abort)
    }
    const abort=()=>{clear();reject(signal?.reason??new Error(tr('请求已取消')))}
    const timer=setTimeout(()=>{clear();reject(new Error(path==='local/update'?tr('更新请求超时，请稍后重试。'):tr('连接超时，请检查所选主机和 Tailscale。')))},path.includes('/download?')||['local/cli','local/scan','local/login','local/install','local/backup','local/restore','local/update'].includes(path)?300000:49000)
    signal?.addEventListener('abort',abort,{once:true})
    pending.set(id,v=>{clear();resolve(v)})
    const text=JSON.stringify({id,scope,path,key,lang:language(),body:data===undefined?'':JSON.stringify(data)})
    if(android){
      if(port)port.postMessage(text)
      else outbox.push(text)
    }
    else if(app||ios){
      const result=app?app.request(text):ios!.postMessage(text)
      void result.then(receive).catch(()=>{clear();reject(new Error(tr('主机连接已中断，请重新打开合流。')))})
    }
    else{clear();reject(new Error(tr('客户端连接暂不可用。')))}
  })
}
