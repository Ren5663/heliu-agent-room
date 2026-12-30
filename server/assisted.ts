import {tr} from './i18n.ts'
import {randomUUID} from 'node:crypto'
import type {ToolName,SetupAccess,SetupProgress} from '../shared/hosts.ts'
import {installChoices,installTool,release} from './installer.ts'
import {ClientError,insist} from './validate.ts'
import type {Devices} from './devices.ts'

interface Job {
  owner:string
  progress:SetupProgress
  abort:AbortController
  finished?:Promise<void>
}
const active=(job?:Job)=>!!job&&!['done','failed'].includes(job.progress.phase)

// No path, file, argument, command, login material, digest or download URL is accepted
// from a network client. This capability is opt-in per device, never per room.
export class AssistedSetup {
  #devices:Devices
  #install:typeof installTool
  #changed:(probe:boolean)=>Promise<void>
  #job?:Job
  #closing=false
  #sent=new Map<string,string>()
  #limits=new Map<string,{until:number;counts:Partial<Record<ToolName,number>>}>()
  constructor(devices:Devices,changed:(probe:boolean)=>Promise<void>,install=installTool){
    this.#devices=devices
    this.#install=install
    this.#changed=changed
  }
  view(id:string):SetupAccess|undefined{
    const until=this.#devices.setupUntil(id)
    const mine=this.#job?.owner===id?this.#job:undefined
    if(!until&&!active(mine))return
    return {until,software:installChoices(),installing:mine?.progress,occupied:active(this.#job)&&!mine}
  }
  revoke(id:string){
    this.#limits.delete(id)
    if(this.#job?.owner===id)this.#job.abort.abort()
  }
  async close(){
    this.#closing=true
    this.#job?.abort.abort()
    await this.#job?.finished
  }
  run(id:string,key:string,data:Record<string,unknown>){
    const state=this.view(id)
    insist(state&&!this.#closing,tr('此设备没有有效的 CLI 安装授权。请在主机用 --setup 重新配对。'),403)
    insist(/^[a-f0-9-]{32,36}$/i.test(key),tr('缺少请求编号'))
    const request=id+'/'+key
    if(this.#sent.has(request)){
      insist(this.#sent.get(request)===JSON.stringify(data),tr('同一请求编号的操作已变更。'),409)
      return state
    }
    if(data.op==='cancel'){
      const job=this.#job
      insist(Object.keys(data).length===2&&job&&job.owner===id&&job.progress.id===data.id&&active(job),tr('只能取消本设备正在进行的安装。'),409)
      job.abort.abort()
    }else{
      const tool=data.tool
      insist(state.until>Date.now(),tr('临时安装授权已过期。'),403)
      insist(data.op==='install'&&Object.keys(data).length===3&&(tool==='codex'||tool==='agy'||tool==='claude'),tr('不允许此安装请求。'))
      insist(!active(this.#job),tr('另一项安装正在进行。'),409)
      const spec=release(tool)
      insist(spec.version===data.version,tr('可安装版本已变化，请刷新后重试。'),409)
      for(const [name,limits] of this.#limits)if(limits.until<=Date.now())this.#limits.delete(name)
      const grant=this.#limits.get(id)??{until:state.until,counts:{} as Partial<Record<ToolName,number>>}
      const count=grant.counts[tool]??0
      insist(count<3,tr('这个程序已尝试安装三次，请在主机终端处理。'),429)
      grant.counts[tool]=count+1
      this.#limits.set(id,grant)
      const job:Job={owner:id,abort:new AbortController(),progress:{id:randomUUID(),tool,bytes:0,phase:'download',total:spec.size}}
      this.#job=job
      job.finished=this.#download(job)
    }
    this.#sent.set(request,JSON.stringify(data))
    if(this.#sent.size>100)this.#sent.delete(this.#sent.keys().next().value!)
    return this.view(id)
  }
  async #download(job:Job){
    try{
      await this.#changed(false)
      job.abort.signal.throwIfAborted()
      await this.#install(job.progress.tool,job.abort.signal,p=>{job.progress={...job.progress,...p}})
      // Finishing a verified install is independent of model/auth probing.
      job.progress={...job.progress,phase:'done'}
    }catch(e){
      job.progress={...job.progress,phase:'failed',error:job.abort.signal.aborted?tr('已取消安装。'):
        e instanceof ClientError?e.message:tr('安装未完成，请检查主机网络和磁盘空间。')}
    }
    if(!this.#closing)await this.#changed(job.progress.phase==='done').catch(()=>{})
  }
}
