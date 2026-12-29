import {createContext,useCallback,useContext,useEffect,useRef,useState,useSyncExternalStore} from 'react'
import type {ReactNode} from 'react'
import {ArrowRight,Check,ChevronRight,FileText,RotateCw} from 'lucide-react'
import type {Info,Room,Summary,View} from '../shared/types.ts'
import type {Drafts,ChatDraft} from './drafts.ts'
import type {Duplicate} from '../shared/studio.ts'
import {dashError,desk,received,view} from './api.ts'
import {Modal,short} from './ui.tsx'
import {stamp} from './format.ts'

export const titles={
  home:'工作台',focus:'待决定',brief:'进展简报',search:'跨群搜索',context:'原文与上下文',
  rules:'项目记忆',routes:'额度与备用模型',preferences:'通知与草稿',accounts:'登录与会话',
  evidence:'验收与证据',receipts:'派工与交接',aside:'只读旁问',notes:'交付批注',bounds:'保护范围',
  workflows:'常用流程',workflow:'流程设置',programs:'总目标和方案对比',program:'协作方案',outline:'编排协作室',
  inspections:'跨主机检查',watch:'发布跟进',devices:'项目权限'
}
export type PanelName=keyof typeof titles
export interface Panel {
  page:PanelName;id?:string;room?:string;cycle?:number;seq?:number;path?:string;hash?:string;actor?:string
  task?:string;assistant?:boolean;mode?:'compare'|'project';reply?:string;line?:number;end?:number;body?:string
}
export interface Studio {
  hidden?:boolean;drafts:Drafts;info:Info;rooms:Summary[];room?:Room;online:boolean
  open:(p:Panel,replace?:boolean)=>void;close:()=>void;back:()=>void
  go:(id:string,tab?:'board'|'files'|'chat')=>void
  bot:()=>void;refresh:()=>Promise<void>;notify:(body:string)=>void
  setup:()=>void;machine:()=>void;sync:()=>Promise<void>
}
export const Portal=createContext<Studio|undefined>(undefined)
export const useStudio=()=>useContext(Portal)
export function usePanel(){return useStudio()!}
type Job=<T>(fn:()=>Promise<T>,ok?:(result:T)=>void|Promise<void>)=>Promise<boolean>
export function useAction(){
  const ctx=usePanel()
  const [error,issue]=useState('')
  const [busy,set]=useState(false)
  const lock=useRef(false)
  const act:Job=async(fn,ok)=>{
    if(lock.current)return false
    lock.current=true;set(true);issue('')
    try{
      const result=await fn()
      if(ok)await ok(result)
      void ctx.refresh().catch(()=>{})
      return true
    }catch(e){issue(dashError(e));return false}
    finally{lock.current=false;set(false)}
  }
  return {act,busy,error,issue,problem:error?<p className="st-error" role="alert">{error}</p>:null}
}
export function useLoad<T>(identity:string,load:()=>Promise<T>,live=true){
  const ctx=usePanel()
  const [response,put]=useState<{identity:string;data?:T;error?:string}>({identity:''})
  const ref=useRef(load)
  const revision=useRef(0)
  ref.current=load
  const fetch=useCallback(async()=>{
    const n=++revision.current
    try{
      const data=await ref.current()
      if(n===revision.current)put({identity,data})
    }catch(e){if(n===revision.current)put(old=>({identity,error:dashError(e),data:old.identity===identity?old.data:undefined}))}
  },[identity])
  const last=useRef('')
  useEffect(()=>{
    if(ctx.hidden)return
    const immediate=last.current!==identity
    last.current=identity
    if(immediate){void fetch();return}
    const timer=setTimeout(()=>void fetch(),220)
    return ()=>clearTimeout(timer)
  },[fetch,live?ctx.rooms:null,identity,ctx.hidden])
  useEffect(()=>()=>{revision.current++},[identity])
  const data=response.identity===identity?response.data:undefined
  const error=response.identity===identity?response.error:undefined
  const status=error?<p className="st-error" role="alert">{error} <button type="button" className="textbtn" onClick={()=>void fetch()}>重试</button></p>:
    data===undefined?<p className="st-hint" role="status">正在读取…</p>:null
  return {data,status,fetch}
}
export function useRoom(id:string,cycle?:number){
  const ctx=usePanel()
  const known=ctx.rooms.find(x=>x.id===id)
  return useLoad<View>(id+':'+cycle,()=>view(id,cycle&&known?.cycle!==cycle?cycle:undefined))
}
export const workspace=(room:Room)=>room.assistant?.space.name??'独立协作室'
export function details(room:Room){return room.title+' · 第 '+room.cycle+' 期 · 文件 v'+room.fileRevision}
export function Toggle({label,on,change,disabled=false,detail}:{label:string;on:boolean;change:(value:boolean)=>void;disabled?:boolean;detail?:string}){
  return <button className="st-switch" type="button" role="switch" aria-checked={on} aria-label={label} onClick={()=>change(!on)} disabled={disabled}>
    <span><b>{label}</b>{detail&&<small>{detail}</small>}</span><span className="st-track" aria-hidden><i/></span>
  </button>
}
export function Nothing({children}:{children:ReactNode}){return <p className="st-hint st-nothing">{children}</p>}
export function PickRoom({value,set,complete=false,all=false,label='选择协作室'}:{value:string;set:(id:string)=>void;complete?:boolean;all?:boolean;label?:string}){
  const {rooms}=usePanel()
  const eligible=rooms.filter(r=>r.engine==='live'&&!r.archived&&(!complete||r.status==='finished'))
  return <label className="st-field">{label}<select value={value} onChange={e=>set(e.target.value)}>
    <option value="">{!eligible.length?complete?'交付后可用':'请先创建协作室':all?'全部协作室':'选择协作室'}</option>
    {eligible.map(r=><option key={r.id} value={r.id}>{short(r.title,48)} · 第 {r.cycle} 期 · {r.id.slice(0,5)}</option>)}
  </select></label>
}
export function Files({r,on,set,max,all=true}:{r:Room;on:string[];set:(v:string[])=>void;max?:number;all?:boolean}){
  const [q,search]=useState('')
  const files=Object.keys(r.files).filter(p=>p.toLowerCase().includes(q.toLowerCase()))
  return <div className="st-choose">
    <div className="flex wrap"><b>已选 {on.length} 份</b><span className="grow"/>
      {all&&<button className="textbtn" type="button" onClick={()=>set([...new Set([...on,...files])])}>选中所列</button>}
      <button className="textbtn" type="button" disabled={!on.length} onClick={()=>set([])}>清空</button></div>
    {Object.keys(r.files).length>6&&<input type="search" placeholder="筛选路径" aria-label="筛选文件" value={q} onChange={e=>search(e.target.value)}/>}
    <div className="st-checks">{files.map(p=><label key={p}><input type="checkbox" checked={on.includes(p)}
      disabled={!on.includes(p)&&!!max&&on.length>=max} onChange={e=>set(e.target.checked?[...on,p]:on.filter(v=>v!==p))}/><span>{p}<small> · {r.files[p].slice(0,10)}</small></span></label>)}</div>
  </div>
}
export function DraftNotice({drafts,id,draft,disabled=false}:{drafts:Drafts;id:string;draft:ChatDraft;disabled?:boolean}){
  const [msg,note]=useState('')
  const [checking,check]=useState(false)
  const state=useSyncExternalStore(drafts.subscribe,drafts.state)
  useEffect(()=>{note('')},[id,draft.pending])
  if(disabled||!draft.restored&&!draft.pending&&!draft.missing)return state.issue&&state.enabled?<p className="st-hint">{state.issue}</p>:null
  const pending=!!draft.pending
  return <div className="st-recovered" role="status">
    <b>{pending?'待核对送达状态':'本机草稿'}</b> {draft.hint} {draft.at?stamp(draft.at):''}
    {!!draft.missing&&<span> · {draft.missing} 个附件需重选</span>}
    {pending&&<button type="button" className="textbtn" disabled={checking} onClick={async()=>{
      check(true)
      try{if(!await drafts.reconcile(received,id))note('尚未查到回执。请先查看原会话，确认未送达再编辑，以免重复发送。')}catch{note('无法核对，请在联网后重试。')}
      finally{check(false)}
    }}><RotateCw size={15}/>{checking?'核对中…':'核对回执'}</button>}
    {(!pending||!!msg)&&<button type="button" disabled={checking} className="textbtn" onClick={()=>drafts.change(id,{restored:false,pending:undefined,missing:undefined})}>{pending?'已确认未送达，继续编辑':draft.missing?'继续编辑并重选附件':'继续编辑'}</button>}
    <button type="button" disabled={checking} className="textbtn" onClick={()=>drafts.clear(id,draft)}>清除</button>
    {msg&&<p>{msg}</p>}
  </div>
}
export function SameWork({matches,close,open,follow,separate,busy}:{matches:Duplicate[];close:()=>void;open:(room:string)=>void;follow?:(row:Duplicate)=>void;separate:()=>void;busy:boolean}){
  return <Modal title="有相似的工作" close={close}>
    <div className="studio">
      <p className="st-hint">本次尚未重复派工。选择原任务继续，或保留两份独立结果。</p>
      {matches.map(row=><section key={row.id} className="st-row">
        <h3><FileText size={16}/>{row.title}</h3><p>{row.reason}</p><small>{row.state} · {stamp(row.updated)}</small>
        {row.previous&&<p>原需求 · {row.previous}</p>}{row.changes?.length?<small>变更附件 · {row.changes.join('、')}</small>:null}
        {row.room&&<div className="flex wrap">
          <button type="button" className="outline" onClick={()=>open(row.room!)}>查看原任务<ChevronRight size={16}/></button>
          {follow&&!!row.cycle&&<button className="textbtn" type="button" onClick={()=>follow(row)}><ArrowRight size={16}/>{row.delivered?'改为下一期':'改为补充'}</button>}
        </div>}
      </section>)}
      <div className="st-actions"><button className="textbtn" type="button" onClick={close}>返回编辑</button>
        <button className="primary" type="button" disabled={busy} onClick={separate}>单独执行<Check size={16}/></button></div>
    </div>
  </Modal>
}
export function Confirm({title,children,accept,disabled,label='确认',cancel}:{title:string;children:ReactNode;accept:()=>void;disabled?:boolean;label?:string;cancel:()=>void}){
  return <Modal title={title} close={cancel}><div className="studio">
    {children}<div className="st-actions"><button type="button" className="textbtn" onClick={cancel}>返回</button><button type="button" className="primary" disabled={disabled} onClick={accept}>{label}</button></div>
  </div></Modal>
}
export function LinkTo({room,cycle,seq,label='查看上下文'}:{room?:string;cycle?:number;seq?:number;label?:string}){
  const {open,go,bot}=usePanel()
  return <button type="button" className="textbtn" onClick={()=>seq?open({page:'context',room,cycle,seq}):room?go(room,'chat'):bot()}>{label}<ChevronRight size={15}/></button>
}
export {desk}
