import {tr} from './i18n.ts'
import {unsafeToRemember} from '../shared/secrets.ts'
import type {InputFile} from '../shared/types.ts'

export type DraftMode='update'|'suggestion'|'question'|'replan'|'next'
export type FollowTarget={id:string;cycle:number;title:string;gate?:string}|{parent:number;title:string}
export type FollowKind='update'|'suggestion'|'question'|'next'|'resolve'
export interface RoutingDraft {
  target?:FollowTarget
  kind:FollowKind
  brief:import('./brief.tsx').Brief
  presetId?:string
  presetRev?:number
  profileRev?:number
}
export interface ChatDraft {
  route?:RoutingDraft
  body:string
  files:InputFile[]
  draftMode?:DraftMode
  recipient:string
  target:string
  origin?:{cycle:number;done:boolean;next:boolean}
  replyTo?:number
  mention?:boolean
  restored?:boolean
  missing?:number
  hint?:string
  pending?:string
  at?:number
}
export type LocalDocument={id:string;value:ChatDraft}
export interface DraftVault {
  read():Promise<LocalDocument[]|undefined>
  write(documents:LocalDocument[]):Promise<void>
  remove():Promise<void>
}
export const lifetime=72*3600*1000
const blank:ChatDraft={body:'',files:[],target:'',recipient:''}
const hasText=(v:ChatDraft)=>!!(v.body||v.files.length||v.missing)
type VaultState={loaded:boolean;enabled:boolean;saved:number;issue?:string;restored:number;received:number}
const status:VaultState={loaded:false,enabled:false,saved:0,restored:0,received:0}

// Only the last unsent message per destination is restored. The previous cycle,
// recipient and question are carried along so changes can be confirmed first.
export class Drafts {
  #drafts=new Map<string,ChatDraft>()
  #listeners=new Set<()=>void>()
  #ids=new Set<string>()
  #closed=false
  #vault?:DraftVault
  #status=status
  #timer?:ReturnType<typeof setTimeout>
  #queue:Promise<void>=Promise.resolve()
  #update(patch:Partial<VaultState>){
    this.#status={...this.#status,...patch}
    this.#notify()
  }
  #notify(){for(const notify of this.#listeners)notify()}
  state=()=>this.#status
  subscribe=(listener:()=>void)=>{
    this.#listeners.add(listener)
    return ()=>{this.#listeners.delete(listener)}
  }
  current=(id:string)=>this.#drafts.get(id)??blank
  marked=()=>this.#ids
  change(id:string,patch:Partial<ChatDraft>){
    if(this.#closed)return
    const previous=this.current(id)
    // Only an explicit recovery action or a new text revision may replace an in-flight receipt.
    if(previous.pending&&!('pending' in patch)&&(!('body' in patch)||patch.body===previous.body))return
    const next={...previous,pending:undefined,...patch,at:Date.now()}
    if(!hasText(next)){delete next.origin;delete next.restored;delete next.route}
    this.#drafts.set(id,next)
    if(this.#ids.has(id)!==hasText(next))this.#mark()
    this.#notify()
    this.#schedule()
  }
  clear(id:string,expected:ChatDraft){
    if(this.#closed||this.current(id)!==expected)return false
    this.#drafts.delete(id)
    if(this.#ids.has(id))this.#mark()
    this.#notify()
    void this.flush()
    return true
  }
  async attach(vault:DraftVault){
    if(this.#closed||this.#vault)return
    this.#vault=vault
    try{
      const saved=await vault.read()
      if(this.#closed)return
      if(!saved){this.#update({loaded:true});return}
      const edited=this.#drafts.size>0
      let restored=0
      for(const {id,value} of saved){
        if(!value.at||value.at<Date.now()-lifetime||this.#drafts.has(id)||!hasText(value))continue
        this.#drafts.set(id,{...value,restored:true});restored++
      }
      this.#mark()
      this.#update({loaded:true,enabled:true,restored})
      if(edited||saved.length!==restored)await this.flush()
    }catch{this.#update({loaded:true,issue:tr('无法读取加密草稿，请解锁设备后重试。当前草稿只保存在内存中。')})}
  }
  async enable(on:boolean){
    if(!this.#vault||this.#closed)throw new Error(tr('当前环境无法长期保存草稿。'))
    if(on){
      this.#update({enabled:true,issue:undefined})
      await this.flush()
      if(this.#status.issue&&!this.#status.saved)this.#update({enabled:false})
    }else{
      clearTimeout(this.#timer)
      this.#update({enabled:false,issue:undefined,saved:0})
      const vault=this.#vault
      this.#queue=this.#queue.then(()=>vault.remove()).catch(()=>this.#update({issue:tr('无法删除加密副本，请重试。')}))
      await this.#queue
    }
  }
  #schedule(){
    if(!this.#status.enabled)return
    clearTimeout(this.#timer)
    this.#timer=setTimeout(()=>void this.flush(),280)
  }
  #documents(){
    const documents:LocalDocument[]=[]
    let skipped=0,missing=0
    let total=0
    const encoder=new TextEncoder()
    for(const [id,v] of [...this.#drafts.entries()].sort((a,b)=>(b[1].at??0)-(a[1].at??0))){
      if(!hasText(v)||!v.at||v.at<Date.now()-lifetime)continue
      if(unsafeToRemember(v.body)||unsafeToRemember(v.hint??'')||v.route&&unsafeToRemember(JSON.stringify(v.route))||documents.length>=60){skipped++;continue}
      const size=encoder.encode(JSON.stringify(v.files)).byteLength
      const omit=!!v.files.length&&(total+size>512*1024||v.files.some(f=>unsafeToRemember(f.content)||unsafeToRemember(f.path)))
      if(!omit)total+=size
      else missing++
      const value={...v,files:omit?[]:v.files,missing:omit?v.files.length:v.missing}
      documents.push({id,value})
    }
    return {documents,issue:skipped?tr('部分草稿可能包含凭据，或数量超过 60 条，只保存在内存中。'):missing?tr('附件超过 512 KiB 或可能包含凭据，恢复草稿后需重新添加。'):undefined}
  }
  flush=()=>{
    clearTimeout(this.#timer)
    const vault=this.#vault
    if(!vault||this.#closed||!this.#status.enabled)return this.#queue
    this.#queue=this.#queue.then(async()=>{
      if(this.#closed||!this.#status.enabled)return
      const {documents,issue}=this.#documents()
      await vault.write(documents)
      if(!this.#closed&&this.#status.enabled)this.#update({saved:Date.now(),issue})
    }).catch(()=>this.#update({issue:tr('加密草稿保存失败，最新内容只在当前窗口。请检查可用空间或关闭其他窗口后重试。')}))
    return this.#queue
  }
  async markSending(id:string,expected:ChatDraft,key:string){
    if(this.#closed||expected.pending||this.current(id)!==expected)throw new Error(tr('内容有变化，请核对后再发送。'))
    const sent={...expected,pending:key}
    this.#drafts.set(id,sent)
    this.#notify()
    await this.flush()
    if(this.#closed)throw new Error(tr('已退出，取消发送。'))
    if(this.current(id)!==sent)throw new Error(tr('草稿已更改，取消发送。'))
    return sent
  }
  unsent(id:string,expected:ChatDraft){
    if(!this.#closed&&this.current(id)===expected)this.change(id,{pending:undefined})
  }
  async reconcile(received:(ids:string[])=>Promise<string[]>,only?:string){
    const pending=[...this.#drafts.entries()].filter(([id,v])=>v.pending&&(!only||id===only)).slice(0,80)
    if(!pending.length)return
    const known=new Set(await received(pending.map(([,v])=>v.pending!)))
    let count=0
    for(const [id,v] of pending)if(v.pending&&known.has(v.pending)&&this.clear(id,v))count++
    if(count)this.#update({received:this.#status.received+count})
    return count
  }
  close(){
    clearTimeout(this.#timer)
    this.#closed=true
    this.#drafts.clear()
    this.#ids=new Set()
    this.#listeners.clear()
  }
  #mark(){
    this.#ids=new Set([...this.#drafts].filter(([,v])=>hasText(v)).map(([id])=>id))
  }
}
