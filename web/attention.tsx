import {tr} from './i18n.ts'
import {useState} from 'react'
import {ArrowRight,CalendarClock,CheckCheck,Clock3,Filter,ListChecks,MessageCircleQuestion,PauseCircle,ScanEye,TriangleAlert} from 'lucide-react'
import type {Summary} from '../shared/types.ts'
import {gateTitles,needsDecision,phases,states,summaryState} from '../shared/types.ts'
import {Empty,Modal,useTime,waitText} from './ui.tsx'

type Mode='waiting'|'running'|'paused'|'all'
const modes:Record<Mode,string>={get waiting(){return tr('待你处理')},get running(){return tr('进行中')},get paused(){return tr('已暂停')},get all(){return tr('全部')}}
export function Attention({rooms,open,close,readonly,skew,filter}:{
  rooms:Summary[];open:(s:Summary)=>void;close:()=>void;readonly:boolean;skew:number;filter:()=>void
}){
  const all=rooms.filter(s=>!s.archived)
  const rows=(mode:Mode)=>all.filter(s=>mode==='waiting'?needsDecision(s):mode==='all'||s.status===mode)
  const [mode,set]=useState<Mode>(rows('waiting').length?'waiting':rows('running').length?'running':'all')
  const now=useTime(5000)+skew
  const options=Object.keys(modes) as Mode[]
  const sorted=rows(mode).sort((a,b)=>{
    if(needsDecision(a)!==needsDecision(b))return needsDecision(a)?-1:1
    if(needsDecision(a))return (a.attention?.at??a.updatedAt)-(b.attention?.at??b.updatedAt)
    if(a.status===b.status)return b.updatedAt-a.updatedAt
    const rank={waiting:0,running:1,paused:2,finished:3,cancelled:4}
    return rank[a.status]-rank[b.status]
  })
  return <Modal title={tr('协作概览')} close={close} wide>
    <div className="padded overview-list">
      <div className="overview-modes" role="group" aria-label={tr('按状态查看协作空间')}>
        {options.map(k=><button key={k} type="button" aria-pressed={mode===k} onClick={()=>set(k)}>
          <span>{modes[k]}</span><strong>{rows(k).length}</strong>
        </button>)}
      </div>
      <div className="overview-caption flex between wrap">
        <span>{mode==='waiting'?tr('等待最久的排在前面。打开协作空间可以查看完整记录。'):tr('进度和剩余时间以最近一次更新为准。这里会隐藏已归档的协作空间。')}</span>
        {mode==='waiting'&&sorted.length>0&&<button className="textbtn" onClick={filter}><Filter size={13}/>{tr('在侧栏筛选')}</button>}
      </div>
      {sorted.length===0&&<Empty><CheckCheck size={25}/>{mode==='waiting'?tr('待办事项都已处理。'):tr('这个分类下还没有协作空间。')}</Empty>}
      {sorted.map(s=>{
        const g=s.attention,p=s.progress
        const pending=s.status==='finished'&&!!s.proof?.pending
        const Icon=pending?ListChecks:g?g.type==='decision'?MessageCircleQuestion:g.type==='plan'?ListChecks:TriangleAlert:s.status==='paused'?PauseCircle:s.status==='finished'?CheckCheck:CalendarClock
        const warn=!!p&&s.status==='running'&&p.turns>=p.limit*.8&&s.phase!=='done'
        const queued=s.status==='finished'&&!!p?.queued
        return <button key={s.id} type="button" className={'overview-row '+(g||pending?'waiting':s.status)} onClick={()=>open(s)}>
          <span className="row-status">
            <span className="row-type"><Icon size={15}/>{g?(s.status==='waiting'?'':states[s.status]+' · ')+gateTitles[g.type]:pending?summaryState(s):queued?tr('有后续任务等待开始'):states[s.status]+' · '+phases[s.phase]}</span>
            {g&&<span><Clock3 size={13}/>{tr('已等待 {0}',waitText((now-g.at)/1000))}</span>}
            {!g&&s.status==='running'&&p&&s.phase!=='done'&&<span>{p.left}</span>}
          </span>
          <strong>{s.title}</strong>
          {g?<span className="row-reason">{[g.task,g.actor,g.reason].filter(Boolean).join(' · ')}</span>:
            !!p?.active.length&&<span className="row-reason">{p.active.join('　')}</span>}
          {p&&<span className="row-track" aria-hidden="true"><i style={{width:p.percent+'%'}}/></span>}
          <span className="row-foot">
            <span>{p&&<b>{pending?tr('实施 '):''}{p.percent}%</b>}{s.count>0&&<span>{tr('{0}/{1} 项任务',s.done,s.count)}</span>}
              {p&&<span className={warn?'amber':''}>{tr('{0}{1}/{2} 回合',warn?tr('接近上限 · '):'',p.turns,p.limit)}</span>}{!!p?.queued&&<span>{tr('排队中 {0}',p.queued)}</span>}
            </span>
            <b>{readonly?<><ScanEye size={14}/>{tr('查看')}</>:g?<>{tr('去处理')}<ArrowRight size={14}/></>:<>{tr('打开')}<ArrowRight size={14}/></>}</b>
          </span>
        </button>
      })}
    </div>
  </Modal>
}
