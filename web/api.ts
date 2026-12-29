import type { View, Summary, Info } from '../shared/types.ts'
import {native,request} from './native.ts'
export interface Offline {view:View&{preview?:import('../shared/assistant.ts').AssistantMessage[]}; files:Record<string,string>; exports:Record<string,string>}
declare global {interface Window { HELIU_SAMPLES?:Offline[]; HELIU_EXAMPLE_SETUP?:Info }}
export const samples=window.HELIU_SAMPLES??[]
export const tour=samples.find(item=>item.view.preview?.length)?.view
export const sample=samples[0]
export const offline=!!sample

export class DuplicateError extends Error {
  matches:import('../shared/studio.ts').Duplicate[]
  constructor(message:string,matches:import('../shared/studio.ts').Duplicate[]){super(message);this.matches=matches}
}
export class RequestError extends Error {}
export class LoginError extends Error {}
let key=native?'':sessionStorageSafe()
const client=native?native+' 客户端':'浏览器'
export const requestId=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('')
function sessionStorageSafe(){try{return sessionStorage.getItem('heliu.access')||localStorage.getItem('heliu.access')||''}catch{return ''}}
export function forget() {
  key=''
  try{sessionStorage.removeItem('heliu.access');localStorage.removeItem('heliu.access')}catch{}
}
function authorized(){
  if(!key)throw new LoginError('请用登录链接打开')
  return {Authorization:'Bearer '+key}
}
async function load(url:string,data?:unknown,id?:string,signal?:AbortSignal) {
  const login=url==='session'
  const response=native?await request(url,data,id||requestId(),signal):await fetch('/api/'+url,{method:data===undefined?'GET':'POST',signal,cache:'no-store',redirect:'error',
    headers:{...(!login?authorized():{}),'Content-Type':'application/json',...(data?{'Idempotency-Key':id||requestId()}: {})},
    body:data===undefined?undefined:JSON.stringify(data)
  })
  if(!response.ok){
    const payload=await response.json().catch(()=>null)
    const message=payload?.error||'访问失败'
    if(response.status===409&&Array.isArray(payload?.matches))throw new DuplicateError(message,payload.matches)
    if(response.status===401){forget();throw new LoginError(message)}
    throw response.status<500?new RequestError(message):new Error(message)
  }
  return response
}
export async function login(str:string,alias=''){
  const ticket=(str.includes('#')?new URLSearchParams(str.split('#')[1]).get('ticket'):str)?.trim()
  if(!ticket)throw new LoginError('请粘贴一次性登录链接')
  const persist=client!=='浏览器'
  const r=await load('session',{ticket,persist,name:client,alias})
  if(native)return
  key=(await r.json()).key
  try{(persist?localStorage:sessionStorage).setItem('heliu.access',key)}catch{}
}
export async function logout(){try{await load('logout',{})}finally{forget()}}
export async function forgetPeer(){
  if(!native)return
  await load('local/forget',{})
  forget()
}
export async function desk<T=import('../shared/studio.ts').Dashboard>(data?:Record<string,unknown>,signal?:AbortSignal):Promise<T>{
  return (await load('studio',data,requestId(),signal)).json()
}
export async function received(keys:string[]):Promise<string[]>{
  return keys.length?(await desk<{keys:string[]}>({op:'received',keys})).keys:[]
}
export async function rooms():Promise<Summary[]> {return (await load('rooms')).json()}
export async function view(id:string,cycle?:number,cursor=0):Promise<View> {
  const query=cycle?'cycle='+cycle:cursor<0?'before='+(-cursor):'after='+cursor
  return (await load('rooms/'+id+'?'+query)).json()
}
export async function info(check=false):Promise<Info> {return (await load(check?'probe':'info',check?{}:undefined)).json()}
export async function setupCli(data:unknown){
  const key=requestId()
  const request=async()=>await (await load('cli-setup',data,key)).json() as import('../shared/hosts.ts').SetupAccess
  try{return await request()}catch(e){
    if(e instanceof TypeError&&navigator.onLine)return request()
    throw e
  }
}
export async function contents(id:string,v:string):Promise<string>{
  if(offline)return samples.find(a=>a.view.room.id===id)?.files[v]??''
  return (await (await load('rooms/'+id+'/file?v='+v)).json()).content
}
export async function conversation(cursor=0):Promise<import('../shared/assistant.ts').AssistantFeed>{
  const query=cursor<0?'?before='+(-cursor):cursor?'?after='+cursor:''
  return (await load('assistant'+query)).json()
}
export async function save(path:string,data:unknown,id=requestId()) {
  const send=async()=>await (await load(path,data,id)).json() as {id:string;rev:number}
  try{return await send()}catch(e){
    if(e instanceof TypeError&&navigator.onLine)return send()
    throw e
  }
}
export function saveBlob(blob:Blob,name:string){
  const url=URL.createObjectURL(blob)
  const a=document.createElement('a')
  a.href=url
  a.download=name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(()=>URL.revokeObjectURL(url),10000)
}
export async function download(id:string,kind:string,cycle?:number) {
  const path='rooms/'+id+'/download?type='+kind+(cycle?'&cycle='+cycle:'')
  if(native){await load(path);return}
  const ext=kind==='report'?'md':kind==='json'?'json':kind==='patch'?'patch':'zip'
  const local=samples.find(a=>a.view.room.id===id)
  const blob=local?new Blob([Uint8Array.from(atob(local.exports[kind]),c=>c.charCodeAt(0))]):await (await load(path)).blob()
  saveBlob(blob,'heliu-'+id.slice(0,8)+'-'+kind+'.'+ext)
}
export async function stream(signal:AbortSignal,onChange:(id?:string)=>void) {
  if(native){
    let cursor=''
    let preferences:number|undefined
    while(!signal.aborted){
      const data=await (await load('sync?cursor='+cursor,undefined,undefined,signal)).json()
      if(data.changed)onChange(data.preferences!==preferences||cursor.split('.')[0]!==data.cursor?.split('.')[0]?'preferences':undefined)
      preferences=data.preferences
      cursor=data.cursor
    }
    return
  }
  const response=await load('events',undefined,undefined,signal)
  if(!response.body)throw new Error('浏览器不可读取事件流')
  const reader=response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buf=''
  while(!signal.aborted){
    const chunk=await reader.read()
    if(chunk.done)break
    buf+=chunk.value
    const rows=buf.split('\n\n')
    buf=rows.pop()!
    for(const frame of rows){
      const line=frame.split('\n').find(v=>v.startsWith('data: '))
      if(line)onChange(JSON.parse(line.slice(6)).id)
    }
  }
}
export const dashError=(e:unknown)=>e instanceof TypeError?'网络暂时不可用，已保留当前内容。':e instanceof Error?e.message:'操作暂时不可用'
