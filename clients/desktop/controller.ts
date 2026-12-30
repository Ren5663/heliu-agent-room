import {inLanguage} from '../../server/language.ts'
import {language,type Language} from '../../shared/language.ts'
import {tr} from './i18n.ts'
import {randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {canRestore} from '../../server/maintenance.ts'
import {installTool,installChoices,release} from '../../server/installer.ts'
import {configureTools} from '../../server/paths.ts'
import {ClientError,insist,obj,str} from '../../server/validate.ts'
import type {Tool} from '../../server/paths.ts'
import {checkedPair} from '../../shared/pair.ts'
import {allowedRoute} from '../../shared/bridge.ts'
import {commonOps,desktopOps} from '../../shared/hosts.ts'
import type {HostDirectory,LocalState,Platform,SetupProgress} from '../../shared/hosts.ts'
import {pairRemote,downloadName,transmit,addressOf} from './transport.ts'
import type {LocalAccess,Packet,Frame} from './transport.ts'
import {detectTail,localIPv4} from './tailscale.ts'
import {createIdentity,material} from './identity.ts'
import {Vault,label,publicEntry} from './vault.ts'
import type {Remote} from './vault.ts'
import type {Command,Service} from './service.ts'

export interface Actions {
  language?:(value:Language)=>void
  platform:Exclude<Platform,'Android'|'iOS'>
  save:(name:string,data:Buffer)=>Promise<boolean>
  choose:(tool:Tool)=>Promise<string|undefined>
  consent:(tool:Tool,version:string,site:string)=>Promise<boolean>
  login:(tool:Tool,path:string)=>Promise<void>
  transfer?:(mode:'backup'|'restore')=>Promise<number|undefined>
  update?:(request:Record<string,unknown>)=>Promise<unknown>
  changed?:()=>void
}
export type NativeReply={id:string;status:number;text:string}
const known=new Set<string>([...commonOps,...desktopOps,'session','logout'])
const fail=(id:string,error:unknown):NativeReply=>{
  if(error instanceof ClientError)return {id,status:error.status,text:JSON.stringify({error:error.message})}
  return {id,status:503,text:JSON.stringify({error:tr('无法连接主机，请检查主机是否在线、共享是否开启以及 Tailscale 连接。')})}
}
function checkedPacket(data:string) {
  insist(typeof data==='string'&&data.length<=24*1024*1024,tr('请求过大'))
  const pkt=obj(JSON.parse(data)) as unknown as Packet
  insist(['id','scope','path','body','key'].every(k=>typeof obj(pkt)[k]==='string')&&/^\d{1,15}$/.test(pkt.id)&&
    pkt.scope.length<=64&&pkt.path.length<=220&&/^[a-f0-9]{32}$/.test(pkt.key),tr('客户端请求无效'))
  insist(pkt.lang===undefined||pkt.lang==='zh'||pkt.lang==='en',tr('客户端请求无效'))
  return pkt
}
export class Controller {
  vault:Vault
  service:Service
  actions:Actions
  #root:string
  #scope:string=randomUUID()
  #shutdown=false
  #read=new AbortController()
  #changing=false
  #writes=0
  #pending=0
  #local?:LocalAccess
  #state?:LocalState
  #warning=''
  #check=0
  #watching=false
  #install?:SetupProgress
  #download?:{abort:AbortController;promise:Promise<void>}
  get local(){return this.#state}
  get active(){return this.vault.state.active}
  get busy(){return this.#changing||this.#writes>0}
  get downloading(){return !!this.#download}
  constructor(root:string,vault:Vault,service:Service,actions:Actions){
    this.#root=root
    this.vault=vault
    this.service=service
    this.actions=actions
    configureTools(join(root,'host'))
  }
  #rotate(){
    this.#scope=randomUUID()
    this.#read.abort()
    this.#read=new AbortController()
    this.actions.changed?.()
  }
  async #command(command:Command){
    const reply=await this.service.send(command)
    if(reply.status){
      this.#state=reply.status
      this.actions.changed?.()
    }
    if(reply.access)this.#local=reply.access
    return reply
  }
  async #start(){
    if(this.#local)return
    this.#warning=''
    await this.#command({op:'boot',dir:join(this.#root,'host'),overrides:this.vault.state.overrides})
    insist(this.#local,tr('本机服务没有响应'))
  }
  async restore(){
    if(this.active==='local'||this.vault.state.resumeLocal){
      try{await this.#start()}catch{
        this.#warning=tr('无法重新启动本机服务，请检查数据目录与 CLI 后重试。')
      }
    }
  }
  stopped(){
    this.#state=undefined
    this.#local=undefined
    if(!this.#shutdown&&this.active==='local'){
      this.#warning=tr('本机服务已停止，请重新选择本机。')
      this.#rotate()
    }
    this.actions.changed?.()
  }
  async shutdown(){
    this.#shutdown=true
    this.#download?.abort.abort()
    this.#read.abort()
    await this.#download?.promise
    await this.vault.flush()
    await this.service.close()
  }
  async directory():Promise<HostDirectory>{
    if(this.#local)await this.#command({op:'status'})
    const s=this.vault.state
    return {platform:this.actions.platform,updates:!!this.actions.update,scope:this.#scope,active:s.active==='local'&&!this.#local?'':s.active,
      canRestore:!s.active&&!this.#local&&canRestore(join(this.#root,'host')),
      hosts:s.hosts.map(publicEntry),local:this.#state,keepAwake:s.keepAwake,resumeLocal:s.resumeLocal,
      installing:this.#install,software:this.#local?installChoices():undefined,
      vault:this.vault.persistent,warning:this.#warning||this.vault.warning}
  }
  // Calls from power/resume, the status timer and the tray never come from a network request.
  async monitor(force=false){
    if(!this.#local||this.#watching||this.#shutdown||this.#changing)return
    this.#watching=true
    try{
      await this.#command({op:'status'})
      const host=this.#state?.share?.host
      if(!host)return
      const full=force||Date.now()>=this.#check
      if(full)this.#check=Date.now()+25_000
      const ok=localIPv4().includes(host)&&(!full||await detectTail().catch(()=>null)===host)
      if(!ok&&this.#state?.share?.host===host){
        this.#warning=tr('Tailscale 连接或地址已改变，共享已自动关闭。请重新确认连接并开启。')
        await this.#command({op:'detach'})
      }
    }finally{this.#watching=false}
  }
  async unshare(){
    if(this.#local)await this.#command({op:'detach'})
  }
  async #installCli(tool:Tool){
    insist(!this.#download,tr('请等待当前安装结束。'))
    await this.#command({op:'rescan'})
    const found=this.#state?.tools[tool]
    insist(found&&!found.path&&!found.custom,tr('已检测到安装或手动路径，请使用已有 CLI。'))
    const meta=release(tool)
    if(!await this.actions.consent(tool,meta.version,new URL(meta.url).hostname))return {cancelled:true}
    const abort=new AbortController()
    const id=randomUUID()
    this.#install={id,tool,phase:'download',bytes:0,total:meta.size}
    const promise=installTool(tool,abort.signal,p=>{this.#install={id,tool,...p}}).then(async()=>{
      if(!this.#shutdown)await this.#command({op:'rescan'})
      this.#install={...this.#install!,phase:'done'}
    }).catch(e=>{
      this.#install={...this.#install!,phase:'failed',error:e instanceof ClientError?e.message:tr('安装未能完成。')}
    }).finally(()=>{this.#download=undefined;this.actions.changed?.()})
    this.#download={abort,promise}
    return {started:true}
  }
  async #share(port:unknown){
    insist(this.vault.persistent,tr('无法安全保存本机证书，请先解锁系统安全存储。'))
    insist(typeof port==='number'&&Number.isInteger(port)&&port>=1024&&port<=65535,tr('端口范围为 1024 到 65535。'))
    insist(!this.#state?.share,tr('本机共享已经开启。'))
    const host=await detectTail()
    let identity=this.vault.state.identity
    if(!identity||identity.host!==host){
      identity={...await createIdentity(host),host}
      await this.vault.change(s=>{s.identity=identity})
    }
    material(identity,host)
    insist(localIPv4().includes(host),tr('Tailscale 地址已经变化，请重新连接。'))
    this.#warning=''
    await this.#command({op:'attach',host,port,identity})
  }
  #find(id:unknown){
    const h=this.vault.state.hosts.find(v=>v.id===id)
    insist(h,tr('未找到这台主机，请重新配对。'),404)
    return h
  }
  async #remove(h:Remote,logout:boolean){
    if(logout){
      const frame=await transmit(h,h.secret,{path:'logout',key:randomUUID().replaceAll('-',''),body:'{}'})
      insist(frame.status===200||frame.status===401,tr('主机未能确认注销，请重试。'))
    }
    await this.vault.forget(h.id,h.secret)
    if(!this.vault.state.active)this.#rotate()
  }
  async #pair(data:Record<string,unknown>){
    insist(typeof data.ticket==='string'&&data.ticket.length<=300,tr('配对码无效'))
    const alias=data.alias?label(data.alias):''
    let pair
    try{pair=await checkedPair(data.ticket)}catch(e){throw new ClientError((e as Error).message)}
    const old=this.vault.state.hosts.find(v=>addressOf(v)===addressOf(pair)&&v.pin===pair.pin)
    insist(old||this.vault.state.hosts.length<12,tr('最多保存 12 台主机，请先移除不用的连接。'))
    const self=this.#state?.share
    insist(!self||self.host!==pair.host||self.port!==pair.port,tr('这是本机的配对码，请直接选择“这台电脑”。'))
    const peer=await pairRemote(pair.code,this.actions.platform)
    try{await this.vault.save(peer,alias)}catch(e){
      // Revoke the never-saved device where possible.
      await transmit(peer,peer.secret,{path:'logout',body:'{}',key:randomUUID().replaceAll('-','')},AbortSignal.timeout(3500)).catch(()=>{})
      throw e
    }
    this.#rotate()
    if(old)void transmit(old,old.secret,{path:'logout',body:'{}',key:randomUUID().replaceAll('-','')},AbortSignal.timeout(3500)).catch(()=>{})
  }
  async #control(path:string,data:Record<string,unknown>){
    if(path==='session')return this.#pair(data)
    if(path==='local/restore'||path==='local/backup'){
      insist(this.actions.transfer&&!Object.keys(data).length,tr('只允许使用系统文件对话框。'))
      const restore=path==='local/restore'
      if(restore)insist(!this.active&&!this.#local&&canRestore(join(this.#root,'host')),tr('仅可在首次启用本机服务前恢复。'),409)
      else insist(this.active==='local'&&this.#local,tr('请先切到本机。'),403)
      const count=await this.actions.transfer(restore?'restore':'backup')
      return count===undefined?{cancelled:true}:{count}
    }
    if(path==='local/select'){
      if(data.id==='local')await this.#start()
      else this.#find(data.id)
      await this.vault.change(s=>{s.active=String(data.id)})
      this.#rotate()
      return
    }
    if(path==='local/rename'){
      const item=this.#find(data.id)
      const name=label(data.name)
      await this.vault.change(s=>{s.hosts.find(v=>v.id===item.id)!.name=name})
      return
    }
    if(path==='local/forget'||path==='logout'){
      const item=this.#find(path==='logout'?this.active:data.id)
      await this.#remove(item,path==='logout'||data.revoke===true)
      return
    }
    insist(this.active==='local'&&this.#local,tr('请先切到本机再管理本机服务。'),403)
    switch(path){
      case 'local/install':case 'local/login':{
        const tool=data.tool
        insist(tool==='codex'||tool==='agy'||tool==='claude',tr('未知 CLI'))
        if(path==='local/install')return this.#installCli(tool)
        await this.#command({op:'rescan'})
        const file=this.#state?.tools[tool].path
        insist(file,tr('请先安装或选择 CLI 程序。'))
        insist(!this.#state?.running,tr('登录会变更账号，请先暂停本机正在运行的任务。'))
        await this.actions.login(tool,file)
        return
      }
      case 'local/cancel-install':{
        insist(this.#install?.id===data.id,tr('安装已结束。'))
        this.#download?.abort.abort()
        return
      }
      case 'local/share':return this.#share(data.port)
      case 'local/unshare':return this.unshare()
      case 'local/offer':{
        insist(typeof data.viewer==='boolean',tr('请选择设备权限'))
        const ip=data.ip?str(data.ip,'IP',16):undefined
        const value=await this.#command({op:'offer',viewer:data.viewer,ip,scope:data.scope})
        return value.invite
      }
      case 'local/cancel':await this.#command({op:'cancel'});return
      case 'local/revoke':await this.#command({op:'revoke',id:str(data.id,tr('设备'),60)});return
      case 'local/stop':{
        insist(!this.#download,tr('有安装正在进行，请先取消安装或等待完成。'))
        await this.#command({op:'status'})
        insist(!this.#state?.running,tr('请先暂停运行中的本机任务。'))
        await this.vault.change(s=>{s.active='';s.resumeLocal=false})
        this.#rotate()
        await this.service.close()
        return
      }
      case 'local/preferences':{
        await this.vault.change(s=>{
          if(typeof data.keepAwake==='boolean')s.keepAwake=data.keepAwake
          if(typeof data.resumeLocal==='boolean')s.resumeLocal=data.resumeLocal
        })
        this.actions.changed?.()
        return
      }
      case 'local/cli':{
        insist(!this.#download,tr('安装期间请勿修改 CLI 路径。'))
        const tool=data.tool
        insist(tool==='codex'||tool==='agy'||tool==='claude',tr('未知 CLI'))
        const selected=data.reset===true?undefined:await this.actions.choose(tool)
        if(!selected&&data.reset!==true)return {cancelled:true}
        const previous=this.vault.state.overrides[tool]
        await this.#command({op:'cli',tool,path:selected})
        try{await this.vault.change(s=>{if(selected)s.overrides[tool]=selected;else delete s.overrides[tool]})}
        catch(e){await this.#command({op:'cli',tool,path:previous});throw e}
        return
      }
    }
    throw new ClientError(tr('此操作不可用'))
  }
  async #forward(pkt:Packet):Promise<Frame>{
    const active=this.active
    insist(active,tr('请选择要连接的主机'),401)
    const target=active==='local'?this.#local:this.#find(active)
    insist(target,tr('本机服务已停止，请重新启动。'),401)
    const secret='master' in target?target.master:target.secret
    const frame=await transmit(target,secret,pkt,this.#read.signal)
    if(active==='local'&&pkt.path==='probe'&&frame.status===200)await this.#command({op:'rescan'})
    insist(pkt.scope===this.#scope&&!this.#shutdown,tr('主机已切换，本次响应已忽略。'),409)
    if(frame.status===401&&!this.#changing&&'secret' in target){
      // A response from a former host cannot log out a newer session.
      if(this.vault.state.hosts.some(h=>h.id===active&&h.secret===target.secret)){
        await this.vault.forget(active,target.secret)
        if(pkt.scope===this.#scope&&!this.active)this.#rotate()
      }
    }
    if(frame.status===200&&pkt.path.includes('/download?')){
      const saved=await this.actions.save(downloadName(pkt.path),frame.data)
      insist(saved,tr('已取消保存文件'))
      return {status:200,data:Buffer.from('{}')}
    }
    return frame
  }
  async exchange(input:string):Promise<NativeReply>{
    let pkt:Packet
    try{pkt=checkedPacket(input)}catch(e){return fail('0',e)}
    return inLanguage(pkt.lang??language(),()=>{
      this.actions.language?.(language())
      return this.#handle(pkt).catch(e=>fail(pkt.id,e))
    })
  }
  async #handle(pkt:Packet):Promise<NativeReply>{
    const id=pkt.id
    insist(!this.#shutdown&&this.#pending<24,tr('操作过多，请稍后再试'),429)
    const ok=(value:unknown={}):NativeReply=>({id,status:200,text:JSON.stringify(value??{})})
    if(pkt.path==='local/hosts'&&!pkt.body)return ok(await this.directory())
    insist(pkt.scope===this.#scope,tr('连接已经切换，请重新打开当前主机。'),409)
    if(pkt.path==='local/update'){
      insist(this.actions.update&&pkt.body.length>0&&pkt.body.length<=512,tr('不支持此更新请求。'))
      this.#pending++
      try{
        const result=await this.actions.update(obj(JSON.parse(pkt.body)))
        insist(pkt.scope===this.#scope&&!this.#shutdown,tr('连接已切换。'),409)
        return ok(result)
      }finally{this.#pending--}
    }
    if(known.has(pkt.path)){
      insist(pkt.body.length>0&&pkt.body.length<=2048,tr('请求格式不正确'))
      insist(!this.busy,tr('正在提交其他操作，请稍后再试。'),409)
      this.#changing=true
      try{return ok(await this.#control(pkt.path,obj(JSON.parse(pkt.body))))}
      finally{this.#changing=false}
    }
    insist(allowedRoute(pkt.path,!!pkt.body),tr('不允许此请求'),403)
    const write=!!pkt.body||pkt.path.includes('/download?')
    if(write){
      insist(!this.#changing,tr('主机正在切换，请稍后再试。'),409)
      this.#writes++
    }
    this.#pending++
    try{
      const frame=await this.#forward(pkt)
      return {id,status:frame.status,text:frame.data.toString('utf8')}
    }finally{
      this.#pending--
      if(write)this.#writes--
    }
  }
}
