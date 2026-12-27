import type {InputFile} from '../shared/types.ts'

export type DraftMode='update'|'suggestion'|'question'|'replan'|'next'
export interface ChatDraft {
  body:string
  files:InputFile[]
  draftMode?:DraftMode
  recipient:string
  target:string
  origin?:{cycle:number;done:boolean;next:boolean}
}
const blank:ChatDraft={body:'',files:[],target:'',recipient:''}
const hasText=(v:ChatDraft)=>!!(v.body||v.files.length)

// One bank per signed-in app lifetime. No browser storage, no draft data
// sent to the server. A late acknowledgement only clears the submitted draft.
export class Drafts {
  #drafts=new Map<string,ChatDraft>()
  #listeners=new Set<()=>void>()
  #ids=new Set<string>()
  #closed=false
  subscribe=(listener:()=>void)=>{
    this.#listeners.add(listener)
    return ()=>{this.#listeners.delete(listener)}
  }
  current=(id:string)=>this.#drafts.get(id)??blank
  marked=()=>this.#ids
  change(id:string,patch:Partial<ChatDraft>){
    if(this.#closed)return
    const next={...this.current(id),...patch}
    if(!hasText(next))delete next.origin
    this.#drafts.set(id,next)
    if(this.#ids.has(id)!==hasText(next))this.#mark()
    for(const notify of this.#listeners)notify()
  }
  clear(id:string,expected:ChatDraft){
    if(this.#closed||this.current(id)!==expected)return false
    this.#drafts.delete(id)
    if(this.#ids.has(id))this.#mark()
    for(const notify of this.#listeners)notify()
    return true
  }
  close(){
    this.#closed=true
    this.#drafts.clear()
    this.#ids=new Set()
    this.#listeners.clear()
  }
  #mark(){
    this.#ids=new Set([...this.#drafts].filter(([,v])=>hasText(v)).map(([id])=>id))
  }
}
