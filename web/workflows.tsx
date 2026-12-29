import {useState} from 'react'
import {CalendarClock,ChevronRight,Play,Plus,Repeat2} from 'lucide-react'
import type {Workflow} from '../shared/studio.ts'
import type {Room,TeamSetup} from '../shared/types.ts'
import type {Panel} from './panel.tsx'
import {checkNames,providers} from '../shared/types.ts'
import {Confirm,Nothing,PickRoom,useAction,useLoad,usePanel,useRoom} from './panel.tsx'
import {desk,save} from './api.ts'
import {stamp} from './format.ts'
import {Content} from './ui.tsx'
const mode={daily:'每天',weekly:'每周',once:'单次'}
const weeks=Array.from('日一二三四五六')
function useFlows(){return useLoad<Workflow[]>('workflows',()=>desk({op:'workflows'}))}
function Selection({team}:{team:TeamSetup}){
  return <p className="st-hint">{team.team.map(m=>m.name+(m.id===team.leader?'（Leader）':'')+' · '+providers[m.provider]+(m.model?' '+m.model:'')).join(' / ')}<br/>{checkNames[team.options.check]} · 每次最多 {team.options.maxTurns} 回合</p>
}
export function WorkflowList({panel}:{panel:Panel}){
  const {data,status}=useFlows()
  const {open,rooms}=usePanel()
  const can=rooms.some(r=>r.engine==='live'&&r.status==='finished')
  return <>
    <div className="flex wrap"><span className="grow st-hint">同一流程，每次都在新空间开始。</span>
      <button type="button" className="primary" disabled={!can} onClick={()=>open({page:'workflow',room:panel.room})}><Plus size={16}/>从交付保存</button></div>
    {status}
    {!data?.length&&<Nothing>完成第一个项目后，可以把团队、步骤和验收要求存成流程。使用双层花括号标记变量，每次填写新值。</Nothing>}
    {data?.map(w=><button type="button" key={w.id} className="st-open" onClick={()=>open({page:'workflow',id:w.id})}>
      <Repeat2 size={18}/><span><b>{w.name}</b><small>{w.variables.length} 个变量 · {w.team.length} 个会话 · {w.schedule?mode[w.schedule.every]+' '+w.schedule.at:'手动'}</small>
        {w.last&&<small>{w.last}</small>}</span><ChevronRight size={16}/></button>)}
  </>
}
function Editor({room,flow,cancel}:{room?:Room;flow?:Workflow;cancel?:()=>void}){
  const {open}=usePanel()
  const [name,label]=useState(flow?.name??room?.title.slice(0,48)??'')
  const [goal,edit]=useState(flow?.goal??room?.goal.slice(0,9200)??'')
  const [steps,plan]=useState(flow?.steps??room?.cards.map(c=>c.title).join('\n').slice(0,3000)??'')
  const [checks,verify]=useState(flow?.checklist??room?.requirements?.slice(0,32).map(c=>c.body).join('\n').slice(0,2400)??'')
  const {act,busy,problem}=useAction()
  return <form data-unsaved={name!==(flow?.name??room?.title.slice(0,48)??'')||goal!==(flow?.goal??room?.goal.slice(0,9200)??'')||steps!==(flow?.steps??room?.cards.map(c=>c.title).join('\n').slice(0,3000)??'')||checks!==(flow?.checklist??room?.requirements?.slice(0,32).map(c=>c.body).join('\n').slice(0,2400)??'')} onSubmit={e=>{e.preventDefault();void act(()=>save('studio',{op:'workflow',action:'save',id:flow?.id,rev:flow?.rev,room:room?.id,name,goal,steps,checklist:checks}),v=>{
    if(cancel)cancel()
    open({page:'workflow',id:v.id},true)
  })}}>
    <Selection team={flow??room!}/>
    <label>流程名<input required maxLength={48} value={name} onChange={e=>label(e.target.value)}/></label>
    <label>任务模板<textarea required rows={4} maxLength={9200} value={goal} onChange={e=>edit(e.target.value)}/></label>
    <small>用 {'{{平台}}'} 这样的变量替换原项目专有内容，最多 12 个变量。请移除账号资料和授权文字。</small>
    <label>参考步骤<textarea rows={3} maxLength={3000} value={steps} onChange={e=>plan(e.target.value)}/></label>
    <label>验收要求 · 每行一项<textarea rows={3} maxLength={2400} value={checks} onChange={e=>verify(e.target.value)}/></label>
    <p className="st-hint">不会复制原文件、聊天、登录态或执行权限。编辑会关闭原定时设置。</p>
    {problem}
    <div className="st-actions">{cancel&&<button type="button" className="textbtn" onClick={cancel}>取消</button>}
      <button className="primary" disabled={busy||!name.trim()||!goal.trim()}>保存流程</button></div>
  </form>
}
function FromRoom({id}:{id:string}){
  const {data,status}=useRoom(id)
  return <>{status}{data?.room.status==='finished'&&<Editor room={data.room}/>}</>
}
function Settings({w,reload}:{w:Workflow;reload:()=>Promise<void>}){
  const ctx=usePanel()
  const [editing,edit]=useState(false),[scheduling,plan]=useState(false)
  const [values,fill]=useState<Record<string,string>>({})
  const [confirm,ask]=useState<'schedule'|'start'|'remove'>()
  const [every,repeat]=useState<keyof typeof mode>(w.schedule?.every??'once')
  const [time,at]=useState(w.schedule?.at??'09:00'),[date,day]=useState(w.schedule?.date??'')
  const [week,pick]=useState(w.schedule?.weekday??1),[zone,where]=useState(w.schedule?.zone??Intl.DateTimeFormat().resolvedOptions().timeZone??'UTC')
  const {busy,problem,act}=useAction()
  const valid=w.variables.every(v=>values[v]?.trim())&&(!scheduling||!!zone&&!!time&&(every!=='once'||!!date))
  const cmd=(action:string)=>act(()=>save('studio',{op:'workflow',action,id:w.id,rev:w.rev,values,confirm:true,every,time,date,weekday:week,zone}),async answer=>{
    if(action==='start')ctx.go(answer.id)
    else if(action==='remove')ctx.back()
    else{ask(undefined);plan(false);await reload()}
  })
  if(editing)return <Editor flow={w} cancel={()=>edit(false)}/>
  return <>
    <div className="flex wrap"><h3 className="grow">{w.name}</h3>
      <button className="textbtn" onClick={()=>edit(true)}>编辑模板</button><button className="textbtn danger" onClick={()=>ask('remove')}>删除</button></div>
    <Selection team={w}/>
    <Content text={w.goal} max={620}/>
    {(w.steps||w.checklist)&&<details><summary>参考步骤与验收</summary><Content text={[w.steps,w.checklist].filter(Boolean).join('\n\n')}/></details>}
    {w.schedule&&<div className="st-advice"><h3><CalendarClock size={16}/>已启用 · {mode[w.schedule.every]} {w.schedule.date||''} {w.schedule.every==='weekly'?'周'+weeks[w.schedule.weekday]:''} {w.schedule.at} · {w.schedule.zone}</h3>
      <button type="button" className="textbtn" disabled={busy} onClick={()=>void cmd('pause')}>关闭定时派工</button></div>}
    <div className="st-segments"><button aria-pressed={!scheduling} onClick={()=>plan(false)}>手动运行</button><button aria-pressed={scheduling} onClick={()=>plan(true)}>设置时间</button></div>
    {w.variables.map(v=><label key={v}>{v}<input maxLength={1200} value={values[v]??''} onChange={e=>fill({...values,[v]:e.target.value})}/></label>)}
    {scheduling&&<>
      <div className="st-columns"><label>周期<select value={every} onChange={e=>repeat(e.target.value as keyof typeof mode)}>
        {Object.entries(mode).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        <label>时间<input type="time" value={time} onChange={e=>at(e.target.value)}/></label>
      </div>
      {every==='once'&&<label>日期<input type="date" value={date} onChange={e=>day(e.target.value)}/></label>}
      {every==='weekly'&&<label>星期<select value={week} onChange={e=>pick(+e.target.value)}>{weeks.map((w,i)=><option key={w} value={i}>星期{w}</option>)}</select></label>}
      <label>时区<input value={zone} maxLength={70} onChange={e=>where(e.target.value)}/></label>
      <p className="st-hint">启用后每次自动调用 CLI，参数保留在当前主机。离线错过的时段不补跑，有未完成的上次任务就跳过，连续三次失败会关闭。</p>
    </>}
    {problem}
    <div className="st-actions">
      <button type="button" className="primary" disabled={!valid||busy} onClick={()=>ask(scheduling?'schedule':'start')}><Play size={16}/>{scheduling?'核对定时设置':'核对并运行'}</button>
    </div>
    {w.runs?.length?<><h3>最近记录</h3>{w.runs.map((log,index)=><div className="flex wrap" key={index}>
      <small>{stamp(log.at)}</small><span className="grow">{log.detail}</span>{log.room&&<button className="textbtn" onClick={()=>ctx.go(log.room!)}>打开协作室</button>}</div>)}</>:null}
    {confirm&&<Confirm title={confirm==='remove'?'删除流程及定时设置？':confirm==='schedule'?'允许定时消耗模型额度？':'开始独立任务？'} cancel={()=>ask(undefined)} disabled={busy} accept={()=>void cmd(confirm)} label={confirm==='schedule'?'授权定时运行':confirm==='remove'?'删除流程':'开始执行'}>
      <h3>{w.name}</h3>
      {confirm==='remove'?<p>已创建的协作室和交付不受影响。</p>:<>
        <Selection team={w}/>
        {confirm==='schedule'&&<p>{ctx.info.hostKind} · {mode[every]} {every==='weekly'?weeks[week]:every==='once'?date:''} {time} · {zone}</p>}
        {Object.entries(values).map(([k,v])=><p key={k}><b>{k}</b> · {v}</p>)}
        <p>将创建新的工作空间，使用本机已登录的 CLI。</p></>}{problem}
    </Confirm>}
  </>
}
export function WorkflowSettings({panel}:{panel:Panel}){
  const ctx=usePanel()
  const [id,pick]=useState(ctx.rooms.find(r=>r.id===panel.room&&r.status==='finished')?.id??'')
  const {data,status,fetch}=useFlows()
  const w=data?.find(v=>v.id===panel.id)
  if(!panel.id)return <><PickRoom value={id} set={pick} complete label="从哪次交付开始"/>{id&&<FromRoom key={id} id={id}/>}</>
  return <>{status}{w?<Settings w={w} key={w.rev} reload={fetch}/>:data&&<Nothing>流程已移除。</Nothing>}</>
}
