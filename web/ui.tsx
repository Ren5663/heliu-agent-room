import {tr} from './i18n.ts'
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowUpRight, Check, ChevronDown, ChevronUp, CloudOff, Command, Sparkles, LoaderCircle, MessageCircle, Orbit, UserRound, X, Zap } from 'lucide-react'
import { nameOf, states } from '../shared/types.ts'
import type { Member, Room, Status } from '../shared/types.ts'
import { offline } from './api.ts'
import { attachSheet } from './sheet.ts'

// Scrolling can change which scrollbars are needed. Write on the next
// frame so WebKit can finish delivering this round of layout measurements.
export function afterResize(el:HTMLElement,update:()=>void){
  let frame:number|undefined
  const observer=new ResizeObserver(()=>{
    if(frame===undefined)frame=requestAnimationFrame(()=>{frame=undefined;update()})
  })
  observer.observe(el)
  return()=>{
    observer.disconnect()
    if(frame!==undefined)cancelAnimationFrame(frame)
  }
}

export type Action=(data:Record<string,unknown>)=>Promise<boolean>
export const waitText=(s:number)=>s<60?tr('{0} 秒',Math.max(0,Math.floor(s))):s<3600?tr('{0} 分 {1} 秒',Math.floor(s/60),Math.floor(s%60)):tr('{0} 小时 {1} 分',Math.floor(s/3600),Math.floor((s%3600)/60))
export {date,clock} from './format.ts'
export function short(s:string,n=120){return s.length>n?s.slice(0,n).trimEnd()+'…':s}
export const titleFor=(r:Room)=>tr('{0} · 合流',r.title)
export function Brand(){return <div className="brand"><svg width="34" height="34" viewBox="0 0 64 64" fill="none" aria-hidden>
  <rect x="2" y="2" width="60" height="60" rx="17" fill="var(--solid)"/>
  <path d="M16 32V22c0-4 3-7 7-7h15c6 0 11 5 11 11v5" stroke="var(--on-solid)" strokeOpacity=".69" strokeWidth="6.5" strokeLinecap="round"/>
  <path d="M48 32v10c0 4-3 7-7 7H26c-6 0-11-5-11-11v-5M25 37l14-10" stroke="var(--on-solid)" strokeWidth="6.5" strokeLinecap="round"/>
</svg><span>{tr('合流')}</span><small>{tr('智能体协作')}</small></div>}
export function Avatar({a,size=30,person=false}:{a?:Member;size?:number;person?:boolean}) {
  const Mark=person?UserRound:!a?Zap:a.provider==='codex'?Command:a.provider==='claude'?Sparkles:Orbit
  return <span className={'avatar '+(person?'me':a?.provider??'sys')} style={{width:size,height:size}} aria-hidden><Mark size={Math.ceil(size*.57)} strokeWidth={2.1}/></span>
}
export function Person({r,id,size=20}:{r:Room;id:string;size?:number}) {
  return <span className="person"><Avatar a={r.team.find(m=>m.id===id)} size={size} person={id==='user'}/><span>{nameOf(r,id)}</span></span>
}
export function Pill({status}:{status:Status}){
  return <span className={'pill '+status}>{status==='finished'?<Check size={13} strokeWidth={2.8}/>:<i className={'dot '+status}/>}{states[status]}</span>
}
export function IconBtn({title,children,onClick,active,disabled,extra=''}:{title:string;children:ReactNode;onClick:()=>void;active?:boolean;disabled?:boolean;extra?:string}){
  return <button type="button" className={'icon '+(active?'selected ':'')+extra} onClick={onClick} aria-label={title} title={title} aria-pressed={active} disabled={disabled}>{children}</button>
}
export function Modal({title,children,close,wide=false,drawer=false}:{title:string;children:ReactNode;close:()=>void;wide?:boolean;drawer?:boolean}) {
  const el=useRef<HTMLDialogElement>(null)
  const [discard,askDiscard]=useState(false)
  const latest=useRef(close)
  latest.current=close
  const sheet=useRef<ReturnType<typeof attachSheet>|null>(null)
  const requestClose=()=>sheet.current?.close()
  useLayoutEffect(()=>{
    const d=el.current!
    d.showModal()
    const focus=d.querySelector<HTMLElement>('[data-focus]')
    if(focus&&innerWidth>700)focus.focus()
    const control=attachSheet(d,()=>{
      if(!d.querySelector('[data-unsaved="true"]'))return true
      askDiscard(true)
      return false
    },()=>latest.current())
    sheet.current=control
    const outside=(e:MouseEvent)=>{if(e.target===d && e.clientX!==0)requestClose()}
    d.addEventListener('click',outside)
    return ()=>{sheet.current=null;control.detach();d.removeEventListener('click',outside);d.close()}
  },[])
  return <><dialog ref={el} aria-label={title} onCancel={e=>{e.preventDefault();requestClose()}} className={(wide?'wide ':'')+(drawer?'drawer':'')}>
    <section className="sheet">
      <header><h2>{title}</h2><IconBtn title={tr('关闭')} onClick={requestClose}><X size={19}/></IconBtn></header>
      <div className="modalcontent">{children}</div>
    </section>
  </dialog>
    {discard&&<Modal title={tr('放弃未保存的修改？')} close={()=>askDiscard(false)}>
      <div className="padded"><p>{tr('“{0}”里还有未提交的内容。关闭后会丢失这次编辑。',title)}</p>
        <div className="flex end wrap"><button className="outline" onClick={()=>askDiscard(false)}>{tr('继续编辑')}</button>
          <button className="primary destructive" onClick={()=>{askDiscard(false);close()}}>{tr('放弃修改并关闭')}</button></div>
      </div>
    </Modal>}
  </>
}
export function Content({text,max=0,small=false}:{text:string;max?:number;small?:boolean}) {
  const [full,show]=useState(false)
  const collapse=max>0&&(text.length>max||text.split('\n').length>6)
  const value=!full&&collapse?short(text.split('\n').slice(0,5).join('\n'),max):text
  return <div className={'content '+(small?'small':'')}>
    {value.split(/(\x60[^\x60\n]+\x60|\*\*[^*\n]+\*\*)/).map((s,i)=>s.length>2&&s.startsWith('`')&&s.endsWith('`')?<code key={i}>{s.slice(1,-1)}</code>:s.startsWith('**')&&s.endsWith('**')?<strong key={i}>{s.slice(2,-2)}</strong>:<Fragment key={i}>{s}</Fragment>)}
    {collapse&&<button className="readmore" type="button" onClick={()=>show(!full)}>{full?tr('收起'):tr('展开')}{full?<ChevronUp size={13}/>:<ChevronDown size={13}/>}</button>}
  </div>
}
export function Connection({online}:{online:boolean}){
  return <span className={'connection '+(online?'':'lost')}>{offline?<><MessageCircle size={14}/>{tr('离线回放')}</>:online?<><i className="dot online"/>{tr('实时同步')}</>:<><CloudOff size={14}/>{tr('正在重连')}</>}</span>
}
export function Loader({text=tr('正在加载')}:{text?:string}){return <div className="loader"><LoaderCircle className="spin" size={20}/>{text}</div>}
export function Empty({children,action}:{children:ReactNode;action?:()=>void}) {return <div className="empty">{children}{action&&<button onClick={action} className="outline">{tr('查看详情')}<ArrowUpRight size={14}/></button>}</div>}
export function useTime(tick=4000) {
  const [time,set]=useState(Date.now())
  useEffect(()=>{const id=setInterval(()=>set(Date.now()),tick);return()=>clearInterval(id)},[tick])
  return time
}
