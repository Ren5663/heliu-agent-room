import {language} from '../shared/language.ts'
import {tr} from './i18n.ts'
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
const mode={get daily(){return tr('每天')},get weekly(){return tr('每周')},get once(){return tr('单次')}}

function useFlows(){return useLoad<Workflow[]>('workflows',()=>desk({op:'workflows'}))}
function Selection({team}:{team:TeamSetup}){
  return <p className="st-hint">{team.team.map(m=>m.name+(m.id===team.leader?tr('（负责人）'):'')+' · '+providers[m.provider]+(m.model?' '+m.model:'')).join(' / ')}<br/>{tr('{0} · 每次最多 {1} 个回合',checkNames[team.options.check],team.options.maxTurns)}</p>
}
export function WorkflowList({panel}:{panel:Panel}){
  const {data,status}=useFlows()
  const {open,rooms}=usePanel()
  const can=rooms.some(r=>r.engine==='live'&&r.status==='finished')
  return <>
    <div className="flex wrap"><span className="grow st-hint">{tr('每次运行都会创建一个新项目。')}</span>
      <button type="button" className="primary" disabled={!can} onClick={()=>open({page:'workflow',room:panel.room})}><Plus size={16}/>{tr('从交付记录保存')}</button></div>
    {status}
    {!data?.length&&<Nothing>{tr('完成首次交付后，你可以把团队、步骤和验收要求存成流程。用双层花括号标记变量，每次填写新值。')}</Nothing>}
    {data?.map(w=><button type="button" key={w.id} className="st-open" onClick={()=>open({page:'workflow',id:w.id})}>
      <Repeat2 size={18}/><span><b>{w.name}</b><small>{tr('{0} 个变量 · {1} 个会话 · {2}',w.variables.length,w.team.length,w.schedule?mode[w.schedule.every]+' '+w.schedule.at:tr('手动'))}</small>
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
    <label>{tr('流程名称')}<input required maxLength={48} value={name} onChange={e=>label(e.target.value)}/></label>
    <label>{tr('任务模板')}<textarea required rows={4} maxLength={9200} value={goal} onChange={e=>edit(e.target.value)}/></label>
    <small>{tr('用 {0} 这样的变量替换原项目的专有内容，最多 12 个。请移除账号资料和授权文字。',tr('{{平台}}'))}</small>
    <label>{tr('参考步骤')}<textarea rows={3} maxLength={3000} value={steps} onChange={e=>plan(e.target.value)}/></label>
    <label>{tr('验收要求 · 每行一项')}<textarea rows={3} maxLength={2400} value={checks} onChange={e=>verify(e.target.value)}/></label>
    <p className="st-hint">{tr('不会复制原文件、聊天记录、登录状态或执行权限。编辑后原定时设置会关闭。')}</p>
    {problem}
    <div className="st-actions">{cancel&&<button type="button" className="textbtn" onClick={cancel}>{tr('取消')}</button>}
      <button className="primary" disabled={busy||!name.trim()||!goal.trim()}>{tr('保存流程')}</button></div>
  </form>
}
function FromRoom({id}:{id:string}){
  const {data,status}=useRoom(id)
  return <>{status}{data?.room.status==='finished'&&<Editor room={data.room}/>}</>
}
function Settings({w,reload}:{w:Workflow;reload:()=>Promise<void>}){
  const weeks=language()==='en'?['Sun','Mon','Tue','Wed','Thu','Fri','Sat']:Array.from('日一二三四五六')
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
      <button className="textbtn" onClick={()=>edit(true)}>{tr('编辑模板')}</button><button className="textbtn danger" onClick={()=>ask('remove')}>{tr('删除')}</button></div>
    <Selection team={w}/>
    <Content text={w.goal} max={620}/>
    {(w.steps||w.checklist)&&<details><summary>{tr('参考步骤与验收')}</summary><Content text={[w.steps,w.checklist].filter(Boolean).join('\n\n')}/></details>}
    {w.schedule&&<div className="st-advice"><h3><CalendarClock size={16}/>{tr('已启用 · {0} {1} {2} {3} · {4}',mode[w.schedule.every],w.schedule.date||'',w.schedule.every==='weekly'?tr('周{0}',weeks[w.schedule.weekday]):'',w.schedule.at,w.schedule.zone)}</h3>
      <button type="button" className="textbtn" disabled={busy} onClick={()=>void cmd('pause')}>{tr('关闭定时任务')}</button></div>}
    <div className="st-segments"><button aria-pressed={!scheduling} onClick={()=>plan(false)}>{tr('手动运行')}</button><button aria-pressed={scheduling} onClick={()=>plan(true)}>{tr('设置时间')}</button></div>
    {w.variables.map(v=><label key={v}>{v}<input maxLength={1200} value={values[v]??''} onChange={e=>fill({...values,[v]:e.target.value})}/></label>)}
    {scheduling&&<>
      <div className="st-columns"><label>{tr('周期')}<select value={every} onChange={e=>repeat(e.target.value as keyof typeof mode)}>
        {Object.entries(mode).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        <label>{tr('时间')}<input type="time" value={time} onChange={e=>at(e.target.value)}/></label>
      </div>
      {every==='once'&&<label>{tr('日期')}<input type="date" value={date} onChange={e=>day(e.target.value)}/></label>}
      {every==='weekly'&&<label>{tr('星期')}<select value={week} onChange={e=>pick(+e.target.value)}>{weeks.map((w,i)=><option key={w} value={i}>{tr('星期{0}',w)}</option>)}</select></label>}
      <label>{tr('时区')}<input value={zone} maxLength={70} onChange={e=>where(e.target.value)}/></label>
      <p className="st-hint">{tr('启用后每次自动调用 CLI，参数保存在当前主机。离线错过的任务不会补跑。上次任务未结束时会跳过，连续三次失败后自动关闭。')}</p>
    </>}
    {problem}
    <div className="st-actions">
      <button type="button" className="primary" disabled={!valid||busy} onClick={()=>ask(scheduling?'schedule':'start')}><Play size={16}/>{scheduling?tr('核对定时设置'):tr('核对并运行')}</button>
    </div>
    {w.runs?.length?<><h3>{tr('最近记录')}</h3>{w.runs.map((log,index)=><div className="flex wrap" key={index}>
      <small>{stamp(log.at)}</small><span className="grow">{log.detail}</span>{log.room&&<button className="textbtn" onClick={()=>ctx.go(log.room!)}>{tr('打开协作空间')}</button>}</div>)}</>:null}
    {confirm&&<Confirm title={confirm==='remove'?tr('删除流程和定时设置？'):confirm==='schedule'?tr('允许定时消耗模型额度？'):tr('开始独立任务？')} cancel={()=>ask(undefined)} disabled={busy} accept={()=>void cmd(confirm)} label={confirm==='schedule'?tr('授权定时运行'):confirm==='remove'?tr('删除流程'):tr('开始执行')}>
      <h3>{w.name}</h3>
      {confirm==='remove'?<p>{tr('已创建的协作空间和交付不受影响。')}</p>:<>
        <Selection team={w}/>
        {confirm==='schedule'&&<p>{ctx.info.hostKind} · {mode[every]} {every==='weekly'?tr('星期{0}',weeks[week]):every==='once'?date:''} {time} · {zone}</p>}
        {Object.entries(values).map(([k,v])=><p key={k}><b>{k}</b> · {v}</p>)}
        <p>{tr('将创建一个新项目，使用这台主机已登录的 CLI。')}</p></>}{problem}
    </Confirm>}
  </>
}
export function WorkflowSettings({panel}:{panel:Panel}){
  const ctx=usePanel()
  const [id,pick]=useState(ctx.rooms.find(r=>r.id===panel.room&&r.status==='finished')?.id??'')
  const {data,status,fetch}=useFlows()
  const w=data?.find(v=>v.id===panel.id)
  if(!panel.id)return <><PickRoom value={id} set={pick} complete label={tr('从哪次交付开始')}/>{id&&<FromRoom key={id} id={id}/>}</>
  return <>{status}{w?<Settings w={w} key={w.rev} reload={fetch}/>:data&&<Nothing>{tr('流程已移除。')}</Nothing>}</>
}
