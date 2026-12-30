import {tr} from './i18n.ts'
import {networkInterfaces} from 'node:os'
import {win32} from 'node:path'
import {statSync} from 'node:fs'
import {tailRange} from '../../server/devices.ts'
import {execute,agentEnv,tempDir} from '../../server/process.ts'
import {insist,ClientError} from '../../server/validate.ts'

export function tailscalePaths(os=process.platform,env=process.env) {
  if(os==='win32'){
    const dir=env.ProgramW6432||env.ProgramFiles||'C:\\Program Files'
    return [...new Set([dir,'C:\\Program Files'])].filter(x=>/^[a-z]:\\/i.test(x)).map(root=>win32.join(root,'Tailscale','tailscale.exe'))
  }
  if(os==='darwin')return ['/Applications/Tailscale.app/Contents/MacOS/Tailscale','/opt/homebrew/bin/tailscale','/usr/local/bin/tailscale']
  return ['/usr/bin/tailscale','/usr/local/bin/tailscale']
}
export function verifiedAddress(status:unknown,addresses:string[]) {
  const record=status as {BackendState?:unknown;TailscaleIPs?:unknown;Self?:{TailscaleIPs?:unknown}}
  const ips=record?.TailscaleIPs??record?.Self?.TailscaleIPs
  insist(record?.BackendState==='Running'&&Array.isArray(ips),tr('Tailscale 未连接，请先在这台电脑上登录并连接。'))
  const matches=ips.filter((v):v is string=>typeof v==='string'&&tailRange(v)&&addresses.includes(v))
  insist(matches.length===1&&addresses.filter(a=>a===matches[0]).length===1,tr('无法确认唯一可用的 Tailscale IPv4，未开启共享。'))
  return matches[0]
}
export function localIPv4(){
  return Object.values(networkInterfaces()).flatMap(rows=>rows?.filter(i=>i.family==='IPv4'&&!i.internal).map(i=>i.address)??[])
}
export async function detectTail(){
  const file=tailscalePaths().find(p=>{try{return statSync(p).isFile()}catch{return false}})
  insist(file,tr('未找到 Tailscale 客户端，请确认已安装在常用位置并连接。'))
  const dir=tempDir()
  try{
    const result=await execute({file,args:['status','--json','--peers=false'],cwd:dir.dir,timeout:6000,
      signal:new AbortController().signal,env:{...agentEnv(),TAILSCALE_BE_CLI:'1'},maxOutput:1024*1024})
    if(result.code!==0)throw new Error()
    return verifiedAddress(JSON.parse(result.out),localIPv4())
  }catch(e){
    if(e instanceof ClientError)throw e
    throw new ClientError(tr('无法确认 Tailscale 已连接，请检查本机的 Tailscale 客户端。'))
  }finally{dir.clean()}
}
