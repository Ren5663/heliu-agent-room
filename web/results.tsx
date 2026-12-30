import {tr} from './i18n.ts'
import {fileSize} from './format.ts'
import {useStudio} from './panel.tsx'
import { useEffect, useState } from 'react'
import { PlainFile, Difference } from './fileview.tsx'
import { ArrowDownToLine, Archive, Copy, BookOpen, CheckCircle2, ChevronRight, CircleAlert, Clock, File, FileCode2, FileText, FileArchive, ListFilter, ShieldCheck } from 'lucide-react'
import { changedFiles, nameOf, plainMessage, testEvidence } from '../shared/types.ts'
import type { View, Room, Change } from '../shared/types.ts'
import { Content, Empty, Loader, Modal, clock, date, Person } from './ui.tsx'
import { kinds, supplementNames, responseNames } from './chat.tsx'
import {requestLabel} from '../shared/models.ts'
import { contents, download, view as getView, offline } from './api.ts'
import { Document } from './document.tsx'
import { CardDetail } from './board.tsx'
import { leaderOf } from '../shared/types.ts'
import type { Preview } from './board.tsx'

type Feedback=(text:string)=>void
export function Results({r,preview,notify,cycle}:{r:Room;preview:Preview;notify:Feedback;cycle?:number}) {
  const portal=useStudio()
  const changes=changedFiles(r.original,r.files)
  const canDownload=!portal?.info.scope||portal.info.scope.rights.includes('download')
  const [all,toggle]=useState(false)
  const [search,query]=useState('')
  const list=(all?Object.entries(r.files).map(([path,after])=>({path,after,before:r.original[path]??null})):changes).filter(c=>c.path.toLowerCase().includes(search.toLowerCase()))
  const dl=(type:string)=>download(r.id,type,cycle).catch(e=>notify(e.message))
  return <div className="results">
    {portal&&!portal.info.viewer&&r.engine==='live'&&!cycle&&!r.archived&&<div className="flex wrap st-results">
      <button type="button" className="outline" onClick={()=>portal.open({page:'notes',room:r.id})}>{tr('批注交付物')}</button>
      {r.status==='finished'&&<><button className="textbtn" onClick={()=>portal.open({page:'workflow',room:r.id})}>{tr('存为流程')}</button>
        <button className="textbtn" onClick={()=>portal.open({page:'watch',room:r.id})}>{tr('发布跟进')}</button></>}
    </div>}
    {r.conclusion&&<div className="conclusion"><h3><CheckCircle2 size={17}/>{tr('交付总结')}</h3><Content text={r.conclusion} max={650} small/></div>}
    {!canDownload?<p className="hint">{tr('当前设备只能查看进度和验收摘要。如需读取文件或导出记录，请获取下载权限。')}</p>:<>
    <div className="flex between wrap"><h3>{tr('文件 ')}<span className="count">{list.length}</span></h3>
      <div className="flex wrap"><button className="textbtn" onClick={()=>toggle(!all)}>{all?tr('仅看变更'):tr('所有文件')}</button>
      <button className="outline" disabled={!Object.keys(r.files).length} onClick={()=>void dl('files')}><FileArchive size={15}/>{tr('打包下载')}</button></div>
    </div>
    {Object.keys(r.files).length>5&&<label className="search"><ListFilter size={16}/><input value={search} onChange={e=>query(e.target.value)} placeholder={tr('按路径查找文件…')} aria-label={tr('按路径查找文件')}/></label>}
    {list.length?<div className="filelist">{list.map(f=><button className="fileline" key={f.path} onClick={()=>preview(f)}>
      {f.path.endsWith('.md')?<FileText size={18}/>:<FileCode2 size={18}/>}<strong className="grow">{f.path}</strong><span>{!f.after?tr('已删除'):!f.before?tr('新增'):f.after!==f.before?tr('已修改'):tr('原文件')}</span><ChevronRight size={15}/></button>)}</div>:<Empty><File size={21}/>{search?tr('没有匹配的文件'):tr('还没有通过复核的修改')}</Empty>}</>}
    <h3>{tr('验收记录 ')}<span className="count">{r.checks.length}</span></h3>
    {!r.checks.length&&<Empty>{tr('所有任务通过互审后会自动验收')}</Empty>}
    {r.checks.toReversed().map((c,i)=><details className="testlog" key={c.at}>
      <summary>{c.passed?<ShieldCheck size={18} className="green"/>:<CircleAlert size={18} className="amber"/>}
        <div className="grow"><b>{c.name} · {c.passed?tr('通过'):tr('未通过')}</b><span>{tr('版本 {0} · {1} · {2} ms',c.revision,testEvidence(c),c.duration)}</span></div>
        {i===0&&<span>{tr('最近')}</span>}<ChevronRight size={16}/>
      </summary>
      <pre>{c.log}</pre>
    </details>)}
    {canDownload&&<><h3>{tr('导出')}</h3>
    <div className="exports">{[['report',tr('协作报告 .md')],['json',tr('原始记录 .json')],['patch',tr('变更补丁 .patch')],['changes',tr('变更文件 .zip')]].map(([k,v])=>
      <button key={k} className="outline" disabled={['patch','changes'].includes(k)&&!changes.length} onClick={()=>void dl(k)}><ArrowDownToLine size={15}/>{v}</button>)}</div>
    <p className="hint">{tr('通过验收的文件保存在当前协作空间。导出内容包含协作资料，应用到其他项目前请先检查。')}</p></>}
  </div>
}

export function FilePreview({r,c,close}:{r:Room;c:Change;close:()=>void}){
  const [data,load]=useState<{before:string;after:string}>()
  const [err,error]=useState('')
  const md=/\.(?:md|markdown)$/i.test(c.path)
  const [mode,set]=useState<'old'|'new'|'diff'|'doc'>(!c.after?'old':c.before&&c.before!==c.after?'diff':md?'doc':'new')
  const portal=useStudio()
  const [copyLabel,copy]=useState(tr('复制'))
  const text=mode==='old'?data?.before:data?.after
  useEffect(()=>{
    let alive=true
    Promise.all([c.before?contents(r.id,c.before):'',c.after?contents(r.id,c.after):'']).then(([before,after])=>{if(alive)load({before,after})}).catch(e=>error(e.message))
    return ()=>{alive=false}
  },[c.path,c.before,c.after])
  return <Modal title={c.path} close={close} wide><div className="padded">
    <div className="flex between wrap"><div className="segment file-modes">
      {md&&c.after&&<button aria-pressed={mode==='doc'} onClick={()=>set('doc')}><BookOpen size={13}/>{tr('阅读')}</button>}
      {c.before&&<button aria-pressed={mode==='old'} onClick={()=>set('old')}>{tr('原文件')}</button>}
      {c.after&&<button aria-pressed={mode==='new'} onClick={()=>set('new')}>{tr('文件内容')}</button>}
      {c.before&&c.after&&<button aria-pressed={mode==='diff'} onClick={()=>set('diff')}>{tr('对比变更')}</button>}
    </div>
    {portal&&!portal.info.viewer&&c.after&&c.after===r.files[c.path]&&r.engine==='live'&&!r.archived&&data&&mode!=='old'&&<button className="textbtn" type="button" onClick={()=>{
      const selected=window.getSelection()?.toString()
      const index=selected&&data.after.indexOf(selected)
      const line=typeof index==='number'&&index>=0?data.after.slice(0,index).split('\n').length:1
      close()
      portal.open({page:'notes',room:r.id,path:c.path,hash:c.after!,line,end:Math.min(line+49,line+(selected?.split('\n').length??1)-1)})
    }}>{tr('添加批注')}</button>}
    {data&&mode!=='diff'&&<button className="textbtn" onClick={async()=>{
      try{await navigator.clipboard.writeText(text??'');copy(tr('已复制'))}catch{copy(tr('请选择要复制的文字。'))}
      setTimeout(()=>copy(tr('复制')),2200)
    }}><Copy size={15}/>{copyLabel}</button>}</div>
    {data&&mode!=='diff'&&<span className="hint">{tr('{0} 行 · {1} · UTF-8',(text??'').split('\n').length,fileSize(new Blob([text??'']).size))}</span>}
    {err?<p className="warning">{err}</p>:!data?<Loader/>:mode==='doc'?<Document source={data.after}/>:mode==='diff'?<Difference before={data.before} after={data.after}/>:<PlainFile key={mode} text={text??''}/>}
  </div></Modal>
}
function Receipts({r,preview}:{r:Room;preview:Preview}){
  const notes=(r.inbox??[]).toReversed()
  return <>{notes.map(m=><div className="input-note" key={m.id}>
      <div className="flex between"><b>{supplementNames[m.kind]} {m.target||''}</b><span className={'receipt '+m.state}>{responseNames[m.state]}</span></div>
      <Content text={m.body} max={300} small/>
      {m.clarification&&<Content text={tr('我的答复 · {0}',m.clarification)} small max={300}/>}
      {Object.entries(m.files).map(([path,after])=><button className="reference" key={path} onClick={()=>preview({path,after,before:null})}><FileText size={14}/>{path}</button>)}
      {m.response&&<div className="input-response"><Person id={m.handledBy??leaderOf(r).id} r={r}/><Content text={m.response} max={200} small/></div>}
      <small>{tr('第 {0} 轮 · {1} {2}',m.cycle,date(m.at),clock(m.at))}</small>
    </div>)}{!notes.length&&<Empty>{tr('你在群聊里补充需求、提建议或追问后，可以在这里查看处理结果。')}</Empty>}</>
}
function Snapshot({id,cycle,close,preview,notify}:{id:string;cycle:number;close:()=>void;preview:Preview;notify:Feedback}){
  const [snapshot,show]=useState<View>()
  const [error,set]=useState('')
  const [card,inspect]=useState('')
  useEffect(()=>{void getView(id,cycle).then(show).catch(e=>set(e.message))},[id,cycle])
  const r=snapshot?.room
  const current=r?.cards.find(t=>t.id===card)
  return <><Modal title={tr('第 {0} 轮 · 只读快照',cycle)} wide close={close}>
    <div className="padded snapshot">
      {error?<p className="warning">{error}</p>:!r?<Loader/>:<>
        <h3>{r.title}</h3><Content text={r.goal} small max={300}/>
        <p className="hint">{tr('{0} · {1} 个回合 · 负责人 {2}',r.phase==='done'?tr('本轮已交付'):tr('重新规划前保存的工作状态'),r.turns,leaderOf(r).name)}</p>
        <Content text={r.plan||r.draft} small max={240}/>
        {r.cards.map(c=><button className="fileline" key={c.id} onClick={()=>inspect(c.id)}><span>{c.id}</span><strong className="grow">{c.title}</strong><Person id={c.owner} r={r}/><ChevronRight size={15}/></button>)}
        {!!r.inbox?.length&&<><h3>{tr('我的补充')}</h3><Receipts r={r} preview={preview}/></>}
        <Results r={r} preview={preview} notify={notify} cycle={cycle}/>
      </>}
    </div>
  </Modal>
  {r&&current&&<CardDetail r={r} c={current} preview={preview} action={async()=>false} readonly close={()=>inspect('')}/>}
  </>
}
export function History({view,preview,notify}:{view:View;preview:Preview;notify:Feedback}) {
  const {room:r,messages}=view
  const [focus,set]=useState('')
  const [past,inspect]=useState(0)
  const [updates,filter]=useState(false)
  const notes=(r.inbox??[]).toReversed()
  const [query,search]=useState('')
  const subset=messages.filter(m=>(!focus||m.kind===focus||m.task===focus||m.actor===focus||String(m.cycle)===focus)&&(!query||[m.body,nameOf(r,m.actor),m.kind,m.request?requestLabel(m.request):''].join(' ').toLowerCase().includes(query.toLowerCase())))
  return <div className="history">
    <div className="flex between wrap">
      <div className="segment"><button aria-pressed={!updates} onClick={()=>filter(false)}>{tr('全部事件')}</button><button aria-pressed={updates} onClick={()=>filter(true)}>{tr('我的补充 · {0}',notes.length)}</button></div>
      {r.cycle>1&&!offline&&<label className="review-cycle"><Archive size={14}/><select aria-label={tr('历史成果')} value="" onChange={e=>inspect(Number(e.target.value))}>
        <option value="">{tr('历史成果')}</option>
        {Array.from({length:r.cycle-1},(_,i)=><option key={i} value={i+1}>{tr('第 {0} 轮',i+1)}</option>)}
      </select></label>}
    </div>
    {past>0&&<Snapshot id={r.id} cycle={past} close={()=>inspect(0)} preview={preview} notify={notify}/>}
    {updates?<Receipts r={r} preview={preview}/>:<>
    <div className="flex">
    <label className="search grow"><ListFilter size={16}/><input placeholder={tr('搜索完整记录…')} aria-label={tr('搜索完整记录')} value={query} onChange={e=>search(e.target.value)}/></label>
    <select value={focus} aria-label={tr('筛选记录')} onChange={e=>set(e.target.value)}>
      <option value="">{tr('所有记录')}</option><option value="start">{tr('回合参数')}</option><option value="error">{tr('异常')}</option><option value="revise">{tr('修改')}</option><option value="decision">{tr('决定')}</option>
      {r.team.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
      {Array.from({length:r.cycle},(_,i)=><option key={i} value={String(i+1)}>{tr('第 {0} 轮',i+1)}</option>)}
      {r.cards.map(c=><option key={c.id} value={c.id}>{c.id}</option>)}
    </select>
  </div>
  <div className="timeline">{subset.toReversed().map(m=>
    <div className={'event '+m.kind} key={m.seq}>
      <span><Clock size={12}/>{date(m.at)} {clock(m.at)} · {nameOf(r,m.actor)}{m.to?' → '+(m.to==='all'?tr('全员'):nameOf(r,m.to)):''} · {kinds[m.kind]} {m.task}</span>
      <Content text={plainMessage(m.body)} small max={300}/>
      {m.request&&<small className="call-request">{tr('请求 · {0} / {1}{2}',m.request.provider,requestLabel(m.request),m.request.reason?' · '+m.request.reason:'')}</small>}
    </div>)}
    {!subset.length&&<Empty>{tr('没有匹配的记录')}</Empty>}</div></>}
  </div>
}
