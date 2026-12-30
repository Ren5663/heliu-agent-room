import {tr} from './i18n.ts'
import type {DownloadState,Release} from '../../shared/updates.ts'
import {releaseRoot,selectOffer,newer} from '../../shared/updates.ts'
import {roomVersion} from '../../shared/types.ts'
import {checkRelease,downloadRelease} from '../../server/updates.ts'
import {ClientError,insist} from '../../server/validate.ts'

export class DesktopUpdates {
  #release?:Release
  #pending?:Promise<Release>
  #choosing=false
  #controller?:AbortController
  #state:DownloadState={state:'idle',received:0}
  #saved=''
  #platform:NodeJS.Platform
  #arch:string
  #ui:{choose:(file:string)=>Promise<string|undefined>;show:(file:string)=>void;page:(url:string)=>Promise<void>}
  #check:typeof checkRelease
  #download:typeof downloadRelease
  constructor(ui:DesktopUpdatesUI,platform=process.platform,arch:string=process.arch,check=checkRelease,download=downloadRelease){
    this.#ui=ui
    this.#platform=platform
    this.#arch=arch
    this.#check=check
    this.#download=download
  }
  stop(){this.#controller?.abort()}
  async run(data:Record<string,unknown>){
    const {action,version,portable}=data
    insist(Object.keys(data).every(k=>['action','version','portable'].includes(k))&&
      (portable===undefined||typeof portable==='boolean'),tr('更新请求格式无效。'))
    const busy=!!this.#controller||this.#choosing
    if(action==='status')return {progress:this.#state,offer:this.#release&&selectOffer(this.#release,this.#platform,this.#arch)}
    if(action==='cancel'){this.stop();return {}}
    if(action==='check'){
      if(!busy){
        this.#pending??=this.#check().finally(()=>{this.#pending=undefined})
        this.#release=await this.#pending
      }
      insist(this.#release,tr('请稍后再试。'))
      return selectOffer(this.#release,this.#platform,this.#arch)
    }
    if(action==='page'&&version===undefined){await this.#ui.page(releaseRoot+'/latest');return {}}
    const release=this.#release
    insist(release&&version===release.version,tr('请先检查更新。'))
    if(action==='page'){await this.#ui.page(releaseRoot+'/tag/v'+release.version);return {}}
    if(action==='reveal'){
      insist(this.#state.state==='ready'&&this.#saved&&this.#state.version===version,tr('请重新下载。'))
      this.#ui.show(this.#saved)
      return {}
    }
    insist(action==='download'&&!busy&&!this.#pending&&newer(version,roomVersion),tr('暂不能下载此版本。'))
    const offer=selectOffer(release,this.#platform,this.#arch)
    const entry=portable?offer.portable:offer
    insist(entry,tr('此平台没有免安装包。'))
    this.#choosing=true
    let folder
    try{folder=await this.#ui.choose(entry.file)}
    finally{this.#choosing=false}
    if(!folder)return {cancelled:true}
    const controller=this.#controller=new AbortController()
    this.#saved=''
    const state:DownloadState={state:'downloading',file:entry.file,version,received:0}
    this.#state=state
    void this.#download(release,entry.file,folder,{signal:controller.signal,progress:n=>{state.received=n}}).then(path=>{
      this.#saved=path
      state.state='ready'
    },err=>{
      state.state=controller.signal.aborted?'cancelled':'failed'
      state.error=err instanceof ClientError?err.message:tr('下载失败，请稍后再试。')
    }).finally(()=>{this.#controller=undefined})
    return {progress:state}
  }
}
interface DesktopUpdatesUI {
  choose:(file:string)=>Promise<string|undefined>
  show:(file:string)=>void
  page:(url:string)=>Promise<void>
}
