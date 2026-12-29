import {useState,useSyncExternalStore} from 'react'
import {ArrowRight,Check,Clock,FileText,Inbox,Search,ShieldAlert} from 'lucide-react'
import type {Brief,Focus,SearchHit} from '../shared/studio.ts'
import type {Panel} from './panel.tsx'
import {priority} from '../shared/journal.ts'
import {gateTitles,nameOf} from '../shared/types.ts'
import {DraftNotice,LinkTo,Nothing,PickRoom,useAction,useLoad,usePanel,useRoom} from './panel.tsx'
import {contents,desk,RequestError,requestId,save} from './api.ts'
import {spaceOptions} from './brief.tsx'
import {Content,short,useTime} from './ui.tsx'
import {stamp} from './format.ts'

function Decision({entry,refresh}:{entry:Focus;refresh:()=>Promise<void>}){
  const {decision:d,id,title,cycle,local}=entry
  const {act,busy,problem}=useAction()
  const {go,drafts,online,notify}=usePanel()
  const idDraft='decision/'+d.id
  const draft=useSyncExternalStore(drafts.subscribe,()=>drafts.current(idDraft))
  const path='rooms/'+id+'/actions'
  const {data,status}=useRoom(id)
  const room=data?.room
  const common={cycle,gate:d.id}
  const pause=(minutes:number)=>act(()=>save(path,{...common,op:'readDecision',version:d.version??0,minutes}),refresh)
  const resolve=()=>act(async()=>{
    if(d.type==='plan')return save(path,{...common,op:'resolve',rev:room?.rev})
    const key=requestId()
    const sent=await drafts.markSending(idDraft,draft,key)
    try{
      const result=await save(path,{...common,op:'resolve',body:draft.body,track:true},key)
      drafts.clear(idDraft,sent)
      return result
    }catch(error){if(error instanceof RequestError)drafts.unsent(idDraft,sent);throw error}
  },async()=>{notify('答复已送达');await refresh()})
  const blocked=room?.status==='paused'||local&&room?.status==='waiting'&&!room.holds?.some(g=>g.id===room.gate?.id)
  return <div className="st-stack">
    {status}
    {room&&<p className="st-hint">{d.actor&&nameOf(room,d.actor)+' · '}{local?'仅影响相关任务':'全组暂停'} · 第 {cycle} 期</p>}
    <Content text={d.reason}/>
    {d.recommendation&&<p className="st-advice"><b>建议</b>　{d.recommendation}</p>}
    {d.blocked.length>0&&<p className="st-hint">影响 {d.blocked.map(k=>{const c=room?.cards.find(c=>c.id===k);return c?k+' '+c.title:k}).join('、')}</p>}
    {blocked?<p className="st-hint">请先从看板处理整组的暂停原因。</p>:d.type==='decision'?<>
      <label>你的决定<textarea readOnly={!!draft.pending} rows={3} value={draft.body} maxLength={4000} onChange={e=>drafts.change(idDraft,{body:e.target.value,hint:title+' · 第 '+cycle+' 期 · '+short(d.reason,48),origin:{cycle,done:false,next:false}})}/></label>
      <DraftNotice drafts={drafts} id={idDraft} draft={draft} disabled={busy}/>
    </>:d.type==='plan'&&room?<><Content text={room.plan} max={1200}/>
      {room.cards.map(c=><p key={c.id}><b>{c.id} · {c.title}</b>　{nameOf(room,c.owner)} 负责，{nameOf(room,c.reviewer)} 复核<br/>{c.acceptance}</p>)}</>:null}
    {problem}
    <div className="st-actions">
      <button className="textbtn" disabled={busy} onClick={()=>go(id)}>看板</button>
      <button className="outline" disabled={!online||busy} onClick={()=>void pause((d.snoozeUntil??0)>Date.now()?0:30)}><Clock size={16}/>{(d.snoozeUntil??0)>Date.now()?'取消稍后提醒':'30 分钟后提醒'}</button>
      {!blocked&&['decision','plan'].includes(d.type)?<button className="primary" disabled={!online||busy||!room||d.type==='decision'&&(!draft.body.trim()||!!draft.pending||draft.restored)} onClick={()=>void resolve()}>{d.type==='decision'?'发送答复':'确认分工并执行'}</button>:
        <button className="primary" onClick={()=>go(id)}>去处理<ArrowRight size={16}/></button>}
    </div>
  </div>
}
export function Choices({panel}:{panel:Panel}){
  const {data,status,fetch}=useLoad<Focus[]>('focus',()=>desk({op:'focus'}))
  const {rooms,drafts}=usePanel()
  const {act,busy,problem}=useAction()
  const [room,filter]=useState(panel.room??'')
  const [opened,choose]=useState('')
  const now=useTime(15000)
  const ids=useSyncExternalStore(drafts.subscribe,drafts.marked)
  const detached=data?[...ids].filter(k=>k.startsWith('decision/')&&!data.some(r=>'decision/'+r.decision.id===k)):[]
  const filtered=data?.filter(x=>!room||x.id===room)??[]
  const open=(row:Focus)=>{
    const d=row.decision,show=opened!==d.id
    choose(show?d.id:'')
    if(show&&!d.readAt)void act(()=>save('rooms/'+row.id+'/actions',{op:'readDecision',gate:d.id,cycle:row.cycle,version:d.version??0}),fetch)
  }
  return <>
    {rooms.filter(r=>r.decisions?.count).length>1||room?<PickRoom label="筛选协作室" all value={room} set={filter}/>:null}
    <p className="st-hint">风险和阻塞步骤多的排在前面。稍后提醒的事项仍可处理。</p>
    {status}{problem}
    {data&&!filtered.length&&<Nothing>没有待决定事项。计划确认、授权问题和成员提问会集中到这里。</Nothing>}
    {filtered.map(row=>{
      const d=row.decision,shown=d.id===opened
      const later=(d.snoozeUntil??0)>now
      return <section key={d.id} className="st-row">
        <button type="button" className="st-open" aria-expanded={shown} disabled={busy} onClick={()=>open(row)}>
          {priority(d)>=10000?<ShieldAlert size={18}/>:<Inbox size={18}/>}
          <span><b>{row.title} · {gateTitles[d.type]}</b>{!shown&&<span>{short(d.reason,98)}</span>}
            <small>{later?'稍后 · '+stamp(d.snoozeUntil!):d.readAt?'已看过':'未读'} · {d.blocked.length} 步受影响{d.at?' · '+stamp(d.at):''}</small>
          </span>
        </button>
        {shown&&<Decision entry={row} refresh={fetch}/>}
      </section>
    })}
    {detached.map(id=>{const d=drafts.current(id);return <section key={id} className="st-row"><h3>原问题已变化 · 仅供参考</h3>
      <small>{d.hint}</small><Content text={d.body}/><button className="textbtn" onClick={()=>drafts.clear(id,d)}>移除草稿</button></section>})}
  </>
}
export function Highlights(){
  const {go,open,rooms}=usePanel()
  const [today,set]=useState(false)
  const mode=today?'today':'brief'
  const {act,busy,problem}=useAction()
  const {data,status,fetch}=useLoad<Brief>(mode,()=>desk({op:mode}))
  const pending=rooms.reduce((t,r)=>t+(r.decisions?.count??0),0)
  return <>
    <div className="st-segments"><button aria-pressed={!today} onClick={()=>set(false)}>上次看过之后</button><button aria-pressed={today} onClick={()=>set(true)}>近 24 小时</button></div>
    {!!pending&&<button className="st-open st-advice" onClick={()=>open({page:'focus'})}><Inbox size={17}/><span>{pending} 项待决定</span><ArrowRight size={16}/></button>}
    {status}{problem}
    {data&&<>
      <p className="st-hint">{data.since?'从 '+stamp(data.since)+' 起':'首次查看'} · 更新至 {stamp(data.through)}，按协作室归纳</p>
      {!data.items.length&&<Nothing>没有新的交付或异常。可以在协作室记录中查看最后活动。</Nothing>}
      {data.items.map(v=><section key={v.room} className="st-row">
        <h3>{v.kind==='risk'&&<ShieldAlert size={16} className="amber"/>}{v.title}</h3>
        <Content text={v.body} small/>
        <small>{stamp(v.at)} · 第 {v.cycle} 期</small>
        <div className="flex wrap">{v.seq&&<LinkTo room={v.room} seq={v.seq} cycle={v.cycle} label="查看原文"/>}
          <button className="textbtn" onClick={()=>go(v.room,v.kind==='delivery'?'files':'board')}>{v.kind==='delivery'?'查看交付物':'打开看板'}</button></div>
      </section>)}
      {data.more&&<p className="st-hint">已列前 120 个，请通过搜索核对其余变动。</p>}
      {!today&&!!data.items.length&&<div className="st-actions"><button className="outline" disabled={busy} onClick={()=>void act(()=>save('studio',{op:'readBrief',cursor:data.cursor}),fetch)}><Check size={16}/>同步标为已读</button></div>}
    </>}
  </>
}
const categories={all:'全部',decision:'决定与验收',task:'任务',criterion:'验收要求',message:'发言',file:'文件',assistant:'主 Bot'}
const resultNames={assistant:'主 Bot',room:'目标',task:'任务',criterion:'验收',message:'发言',file:'文件'}
export function SearchPage({panel}:{panel:Panel}){
  const {rooms,go,open,info}=usePanel()
  const [query,set]=useState(''),[filter,kind]=useState('all'),[room,select]=useState(panel.room??''),[space,limit]=useState('')
  const [result,show]=useState<{hits:SearchHit[];more:boolean}>()
  const {act,busy,problem}=useAction()
  const sheets=spaceOptions(rooms)
  const follow=(h:SearchHit)=>{
    if(h.type==='file')open({page:'context',room:h.room,path:h.path,hash:h.hash,cycle:h.cycle})
    else if(h.seq)open({page:'context',room:h.room,seq:h.seq,cycle:h.cycle,assistant:h.type==='assistant'})
    else if(h.room&&(h.type==='criterion'||h.type==='task'))open({page:'context',room:h.room,cycle:h.cycle,task:h.type==='task'?h.ref:undefined,id:h.type==='criterion'?h.ref:undefined})
    else if(h.room)go(h.room)
  }
  return <>
    <form onSubmit={e=>{e.preventDefault();void act(()=>desk<{hits:SearchHit[];more:boolean}>({op:'search',query,room,space,filter}),v=>show(v))}}>
      <div className="flex"><input className="grow" type="search" data-focus placeholder="输入关键词或文件名" maxLength={96} aria-label="跨群关键词" value={query} onChange={e=>set(e.target.value)}/>
        <button className="primary" disabled={!query.trim()||busy}><Search size={16}/>搜索</button></div>
      <div className="st-columns">
        <label>搜索内容<select value={filter} onChange={e=>{kind(e.target.value);if(e.target.value==='assistant'){select('');limit('')}}}>
          {Object.entries(categories).filter(([k])=>!(k==='assistant'&&info.viewer||k==='file'&&info.scope&&!info.scope.rights.includes('download'))).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        {filter!=='assistant'&&<label>范围<select value={room||space} onChange={e=>{const v=e.target.value;select(rooms.some(r=>r.id===v)?v:'');limit(sheets.some(s=>s.id===v)?v:'')}}>
          <option value="">全部工作空间</option>
          <optgroup label="工作空间">{sheets.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</optgroup>
          <optgroup label="协作室">{rooms.map(r=><option key={r.id} value={r.id}>{r.title}</option>)}</optgroup>
        </select></label>}
      </div>
    </form>
    {problem}
    {result?!result.hits.length&&<Nothing>未找到匹配记录。请试试其他关键词或放宽范围。</Nothing>:<Nothing>搜索主机上的发言、验收结论和当前文件。仅在本机查询，不调用模型。</Nothing>}
    {result?.hits.map((h,i)=>{
      const r=rooms.find(r=>r.id===h.room)
      return <button type="button" className="st-open st-search-hit" key={i} onClick={()=>follow(h)}>
        <span><b>{h.title}{h.path?' · '+h.path:''}</b><span>{h.body}</span>
          <small>{resultNames[h.type]} · {h.cycle?'第 '+h.cycle+' 期 · ':''}{h.cycle&&r&&r.cycle!==h.cycle?'历史记录 · ':h.validity==='superseded'?'已被取代 · ':h.validity==='current'?'当前记录 · ':''}{stamp(h.at)}</small></span>
      </button>
    })}
    {result?.more&&<p className="st-hint">仅展示部分结果，请按项目、协作室或资料类型缩小范围。</p>}
  </>
}
interface ContextLine {seq:number;at:number;actor:string;body:string;cycle?:number}
function Source({p}:{p:Panel}){
  const {data,status}=useLoad<string>('source',()=>contents(p.room!,p.hash!),false)
  return <>{status}<h3><FileText size={16}/>{p.path}</h3><small>第 {p.cycle} 期 · {p.hash?.slice(0,12)}</small><pre>{data}</pre></>
}
function Conversation({panel:p}:{panel:Panel}){
  const {status,data}=useLoad<ContextLine[]>('context',()=>desk({op:'context',room:p.room,seq:p.seq,assistant:p.assistant}),false)
  return <>{status}{data?.map(m=><article key={m.seq} className={'st-row'+(m.seq===p.seq?' st-emphasis':'')}>
    <h3>{m.actor} · #{m.seq}</h3><small>{stamp(m.at)} {m.cycle?' · 第 '+m.cycle+' 期':''}</small>
    <Content text={m.body} max={m.seq===p.seq?0:240}/>
  </article>)}</>
}
function ItemSource({p}:{p:Panel}){
  const {status,data}=useRoom(p.room!,p.cycle)
  const r=data?.room
  if(!r)return status
  const task=r.cards.find(c=>c.id===p.task)
  const req=r.requirements?.find(c=>c.id===p.id)
  return <>{status}<h3>{r.title} · 第 {r.cycle} 期</h3>
    {task?<><b>{task.id} · {task.title}</b><Content text={task.brief}/><small>{nameOf(r,task.owner)} 负责 · {nameOf(r,task.reviewer)} 复核</small>
      <Content text={'验收要求 · '+task.acceptance}/>{task.verdict&&<Content text={task.verdict}/>}</>:req?<><b>{req.id} · {req.body}</b>
      <small>要求 v{req.revision} · {req.tasks.join('、')||'整组'}</small>
      {req.confirmation&&<Content text={'用户验收 · '+req.confirmation.text}/>}</>:<Nothing>该条记录已更新，请重新搜索。</Nothing>}
  </>
}
export function Original({panel:p}:{panel:Panel}){
  const {go,bot}=usePanel()
  return <>{p.hash?<Source p={p}/>:p.task||p.id?<ItemSource p={p}/>:<Conversation panel={p}/>}
    <div className="st-actions"><button type="button" className="outline" onClick={()=>p.room?go(p.room,p.hash?'files':p.task||p.id?'board':'chat'):bot()}>{p.room?'打开协作室':'打开主 Bot'}</button></div>
  </>
}
