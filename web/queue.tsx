import {tr} from './i18n.ts'
import {useState,useRef} from 'react'
import {ArrowUpToLine,Clock3,ListPlus,Play,Pencil,Trash2,ChevronRight,Layers3} from 'lucide-react'
import type {Room} from '../shared/types.ts'
import {Modal,Content,IconBtn,clock,date} from './ui.tsx'
import type {Action} from './ui.tsx'

export function QueueLink({r,open,readonly}:{r:Room;open:()=>void;readonly:boolean}){
  const list=r.queue??[]
  if(r.engine!=='live'||(!list.length&&(readonly||r.status==='cancelled'||r.archived)))return null
  return <button className="queue-link" onClick={open}>
    {list.length?<Layers3 size={17}/>:<ListPlus size={17}/>}
    <b>{tr('后续任务')}</b>
    {list.length>0&&<span className="count">{list.length}</span>}
    <span className="grow cut">{list[0]?.body??tr('安排这个协作空间的后续任务')}</span>
    {list.length>0&&<strong>{r.status==='cancelled'?tr('已停止'):r.status==='finished'?tr('待开始'):list[0].auto?tr('自动接续'):tr('手动开始')}</strong>}
    <ChevronRight size={14}/>
  </button>
}
export function Queue({r,readonly,locked,action,close}:{r:Room;readonly:boolean;locked:boolean;action:Action;close:()=>void}){
  const list=r.queue??[]
  const can=!readonly&&r.status!=='cancelled'&&!r.archived
  const idle=r.status==='finished'
  const [id,edit]=useState('')
  const [body,draft]=useState('')
  const [confirm,remove]=useState('')
  const [auto,setAuto]=useState(false)
  const field=useRef<HTMLTextAreaElement>(null)
  const reset=()=>{edit('');draft('');remove('');setAuto(false)}
  const send=(act:string,item:string,extra:object={})=>action({op:'queue',item,action:act,...extra})
  return <Modal title={tr('后续任务')} close={close}>
    <div className="padded upcoming">
      <div className="queue-now">
        <div className="flex"><Clock3 size={15}/>{tr('第 {0} 轮 · {1}',r.cycle,idle?tr('已交付'):r.status==='cancelled'?tr('已取消'):tr('当前任务'))}</div>
        <Content text={r.goal} max={130} small/>
      </div>
      <p className="hint">{tr('每个任务沿用当前协作空间的智能体和上轮交付的文件。负责人按顺序接手。手动开始的任务会让后续任务等待。')}</p>
      {list.length>0&&<h3>{tr('待开始 ')}<span className="count">{list.length}</span></h3>}
      {list.map((t,i)=><div className="queue-entry" key={t.id}>
        <div className="flex between"><strong>#{i+1}　{idle&&i===0?tr('等你开始'):t.auto?tr('自动接续'):tr('手动开始')}</strong><small>{date(t.at)} {clock(t.at)}</small></div>
        <Content text={t.body} max={250} small/>
        {can&&<div className="flex between wrap">
          {idle&&i===0?<button className="primary" disabled={locked||!!id} onClick={async()=>{if(await send('start',t.id))close()}}><Play size={14}/>{tr('开始这项任务')}</button>:
            <button className="textbtn" disabled={locked||!!id} onClick={()=>void send('mode',t.id,{auto:!t.auto})}>{t.auto?tr('改为手动开始'):tr('改为自动接续')}</button>}
          <div className="flex">
            {i!==0&&<IconBtn disabled={locked||!!id} title={tr('移到队首')} onClick={()=>void send('first',t.id)}><ArrowUpToLine size={15}/></IconBtn>}
            <IconBtn title={tr('编辑后续任务')} disabled={locked||!!id} onClick={()=>{
              edit(t.id);draft(t.body);setAuto(t.auto);remove('')
              field.current?.focus()
              field.current?.scrollIntoView({block:'center'})
            }}><Pencil size={15}/></IconBtn>
            <IconBtn title={tr('移出队列')} disabled={locked||!!id} onClick={()=>remove(confirm===t.id?'':t.id)}><Trash2 size={15}/></IconBtn>
          </div>
        </div>}
        {can&&confirm===t.id&&<div className="flex end">
          <button className="textbtn" onClick={()=>remove('')}>{tr('保留')}</button>
          <button className="outline danger" disabled={locked} onClick={()=>void send('remove',t.id)}>{tr('确认移除')}</button></div>}
      </div>)}
      {can&&<form data-unsaved={!!body.trim()} onSubmit={async e=>{
        e.preventDefault()
        if(!body.trim()||locked)return
        if(await send(id?'edit':'add',id,{body,auto:idle&&!list.length?false:auto}))reset()
      }}>
        <label>{id?tr('编辑排队任务'):tr('安排下一项任务')}<textarea rows={3} ref={field} placeholder={tr('填写下一项任务的目标和验收条件…')} value={body} onChange={e=>draft(e.target.value)} maxLength={12000}/></label>
        {(!idle||list.length>0)&&<label className="check"><input type="checkbox" role="switch" checked={auto} onChange={e=>setAuto(e.target.checked)}/>{tr('前一项交付后自动开始')}</label>}
        <p className="hint">{tr('每项任务开始时重新分配 {0} 个模型回合，会消耗对应账号的额度。暂停或验收未通过时不会自动开始下一项。',r.initialLimits?.maxTurns??r.options.maxTurns)}</p>
        <div className="flex end">
          {id&&<button type="button" className="outline" onClick={reset}>{tr('放弃编辑')}</button>}
          {idle&&!list.length&&!id&&<button type="button" className="outline" disabled={locked||!body.trim()} onClick={async()=>{if(await action({op:'next',body}))close()}}>{tr('立即开始')}</button>}
          <button className="primary" disabled={locked||!body.trim()||(!id&&list.length>=12)}><ListPlus size={15}/>{id?tr('保存更改'):tr('加入队列')}</button>
        </div>
      </form>}
    </div>
  </Modal>
}
