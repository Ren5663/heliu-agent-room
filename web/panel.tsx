import {tr} from './i18n.ts'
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
  get home(){return tr('工作台')},get focus(){return tr('等你决定')},get brief(){return tr('进展简报')},get search(){return tr('搜索所有协作空间')},get context(){return tr('原文与上下文')},
  get rules(){return tr('项目记忆')},get routes(){return tr('额度与备用模型')},get appearance(){return tr('外观与语言')},get preferences(){return tr('通知与草稿')},get accounts(){return tr('登录与会话')},
  get evidence(){return tr('验收与依据')},get receipts(){return tr('分工与交接')},get aside(){return tr('只读提问')},get notes(){return tr('交付批注')},get bounds(){return tr('保护范围')},
  get workflows(){return tr('常用流程')},get workflow(){return tr('流程设置')},get programs(){return tr('总目标和方案对比')},get program(){return tr('协作方案')},get outline(){return tr('安排协作空间')},
  get inspections(){return tr('跨主机检查')},get watch(){return tr('发布跟进')},get devices(){return tr('项目权限')}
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
  const status=error?<p className="st-error" role="alert">{error} <button type="button" className="textbtn" onClick={()=>void fetch()}>{tr('重试')}</button></p>:
    data===undefined?<p className="st-hint" role="status">{tr('正在读取…')}</p>:null
  return {data,status,fetch}
}
export function useRoom(id:string,cycle?:number){
  const ctx=usePanel()
  const known=ctx.rooms.find(x=>x.id===id)
  return useLoad<View>(id+':'+cycle,()=>view(id,cycle&&known?.cycle!==cycle?cycle:undefined))
}
export const workspace=(room:Room)=>room.assistant?.space.name??tr('独立协作空间')
export function details(room:Room){return tr('{0} · 第 {1} 轮 · 文件 v{2}',room.title,room.cycle,room.fileRevision)}
export function Toggle({label,on,change,disabled=false,detail}:{label:string;on:boolean;change:(value:boolean)=>void;disabled?:boolean;detail?:string}){
  return <button className="st-switch" type="button" role="switch" aria-checked={on} aria-label={label} onClick={()=>change(!on)} disabled={disabled}>
    <span><b>{label}</b>{detail&&<small>{detail}</small>}</span><span className="st-track" aria-hidden><i/></span>
  </button>
}
export function Nothing({children}:{children:ReactNode}){return <p className="st-hint st-nothing">{children}</p>}
export function PickRoom({value,set,complete=false,all=false,label=tr('选择协作空间')}:{value:string;set:(id:string)=>void;complete?:boolean;all?:boolean;label?:string}){
  const {rooms}=usePanel()
  const eligible=rooms.filter(r=>r.engine==='live'&&!r.archived&&(!complete||r.status==='finished'))
  return <label className="st-field">{label}<select value={value} onChange={e=>set(e.target.value)}>
    <option value="">{!eligible.length?complete?tr('交付后可用'):tr('请先创建协作空间'):all?tr('全部协作空间'):tr('选择协作空间')}</option>
    {eligible.map(r=><option key={r.id} value={r.id}>{tr('{0} · 第 {1} 轮 · {2}',short(r.title,48),r.cycle,r.id.slice(0,5))}</option>)}
  </select></label>
}
export function Files({r,on,set,max,all=true}:{r:Room;on:string[];set:(v:string[])=>void;max?:number;all?:boolean}){
  const [q,search]=useState('')
  const files=Object.keys(r.files).filter(p=>p.toLowerCase().includes(q.toLowerCase()))
  return <div className="st-choose">
    <div className="flex wrap"><b>{tr('已选 {0} 份',on.length)}</b><span className="grow"/>
      {all&&<button className="textbtn" type="button" onClick={()=>set([...new Set([...on,...files])])}>{tr('选中所列文件')}</button>}
      <button className="textbtn" type="button" disabled={!on.length} onClick={()=>set([])}>{tr('清空')}</button></div>
    {Object.keys(r.files).length>6&&<input type="search" placeholder={tr('筛选路径')} aria-label={tr('筛选文件')} value={q} onChange={e=>search(e.target.value)}/>}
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
    <b>{pending?tr('等待确认送达状态'):tr('本机草稿')}</b> {draft.hint} {draft.at?stamp(draft.at):''}
    {!!draft.missing&&<span>{tr(' · {0} 个附件需重选',draft.missing)}</span>}
    {pending&&<button type="button" className="textbtn" disabled={checking} onClick={async()=>{
      check(true)
      try{if(!await drafts.reconcile(received,id))note(tr('尚未查到回执。请先查看原会话，确认未送达再编辑，避免重复发送。'))}catch{note(tr('暂时无法核对，请联网后重试。'))}
      finally{check(false)}
    }}><RotateCw size={15}/>{checking?tr('核对中…'):tr('核对回执')}</button>}
    {(!pending||!!msg)&&<button type="button" disabled={checking} className="textbtn" onClick={()=>drafts.change(id,{restored:false,pending:undefined,missing:undefined})}>{pending?tr('已确认未送达，继续编辑'):draft.missing?tr('继续编辑并重选附件'):tr('继续编辑')}</button>}
    <button type="button" disabled={checking} className="textbtn" onClick={()=>drafts.clear(id,draft)}>{tr('清除')}</button>
    {msg&&<p>{msg}</p>}
  </div>
}
export function SameWork({matches,close,open,follow,separate,busy}:{matches:Duplicate[];close:()=>void;open:(room:string)=>void;follow?:(row:Duplicate)=>void;separate:()=>void;busy:boolean}){
  return <Modal title={tr('发现相似任务')} close={close}>
    <div className="studio">
      <p className="st-hint">{tr('还没有重复分配任务。你可以继续原任务，也可以保留两份独立结果。')}</p>
      {matches.map(row=><section key={row.id} className="st-row">
        <h3><FileText size={16}/>{row.title}</h3><p>{row.reason}</p><small>{row.state} · {stamp(row.updated)}</small>
        {row.previous&&<p>{tr('原需求 · {0}',row.previous)}</p>}{row.changes?.length?<small>{tr('变更附件 · {0}',row.changes.join(tr('、')))}</small>:null}
        {row.room&&<div className="flex wrap">
          <button type="button" className="outline" onClick={()=>open(row.room!)}>{tr('查看原任务')}<ChevronRight size={16}/></button>
          {follow&&!!row.cycle&&<button className="textbtn" type="button" onClick={()=>follow(row)}><ArrowRight size={16}/>{row.delivered?tr('改为下一轮'):tr('改为补充需求')}</button>}
        </div>}
      </section>)}
      <div className="st-actions"><button className="textbtn" type="button" onClick={close}>{tr('返回编辑')}</button>
        <button className="primary" type="button" disabled={busy} onClick={separate}>{tr('单独执行')}<Check size={16}/></button></div>
    </div>
  </Modal>
}
export function Confirm({title,children,accept,disabled,label=tr('确认'),cancel}:{title:string;children:ReactNode;accept:()=>void;disabled?:boolean;label?:string;cancel:()=>void}){
  return <Modal title={title} close={cancel}><div className="studio">
    {children}<div className="st-actions"><button type="button" className="textbtn" onClick={cancel}>{tr('返回')}</button><button type="button" className="primary" disabled={disabled} onClick={accept}>{label}</button></div>
  </div></Modal>
}
export function LinkTo({room,cycle,seq,label=tr('查看上下文')}:{room?:string;cycle?:number;seq?:number;label?:string}){
  const {open,go,bot}=usePanel()
  return <button type="button" className="textbtn" onClick={()=>seq?open({page:'context',room,cycle,seq}):room?go(room,'chat'):bot()}>{label}<ChevronRight size={15}/></button>
}
export {desk}
