import {useState} from 'react'
import {ArrowRight,CalendarClock,CheckCheck,Clock3,Filter,ListChecks,MessageCircleQuestion,PauseCircle,ScanEye,TriangleAlert} from 'lucide-react'
import type {Summary} from '../shared/types.ts'
import {gateTitles,needsDecision,phases,states,summaryState} from '../shared/types.ts'
import {Empty,Modal,useTime,waitText} from './ui.tsx'

type Mode='waiting'|'running'|'paused'|'all'
const modes:Record<Mode,string>={waiting:'等我处理',running:'进行中',paused:'已暂停',all:'全部'}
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
  return <Modal title="协作总览" close={close} wide>
    <div className="padded overview-list">
      <div className="overview-modes" role="group" aria-label="按状态查看协作室">
        {options.map(k=><button key={k} type="button" aria-pressed={mode===k} onClick={()=>set(k)}>
          <span>{modes[k]}</span><strong>{rows(k).length}</strong>
        </button>)}
      </div>
      <div className="overview-caption flex between wrap">
        <span>{mode==='waiting'?'等待最久的排在前面。打开协作室可核对完整上下文。':'进度和剩余时间基于最近一次更新，不含已归档的协作室。'}</span>
        {mode==='waiting'&&sorted.length>0&&<button className="textbtn" onClick={filter}><Filter size={13}/>在侧栏筛选</button>}
      </div>
      {sorted.length===0&&<Empty><CheckCheck size={25}/>{mode==='waiting'?'需要处理的事项已清空':'此分类暂时没有协作室'}</Empty>}
      {sorted.map(s=>{
        const g=s.attention,p=s.progress
        const pending=s.status==='finished'&&!!s.proof?.pending
        const Icon=pending?ListChecks:g?g.type==='decision'?MessageCircleQuestion:g.type==='plan'?ListChecks:TriangleAlert:s.status==='paused'?PauseCircle:s.status==='finished'?CheckCheck:CalendarClock
        const warn=!!p&&s.status==='running'&&p.turns>=p.limit*.8&&s.phase!=='done'
        const queued=s.status==='finished'&&!!p?.queued
        return <button key={s.id} type="button" className={'overview-row '+(g||pending?'waiting':s.status)} onClick={()=>open(s)}>
          <span className="row-status">
            <span className="row-type"><Icon size={15}/>{g?(s.status==='waiting'?'':states[s.status]+' · ')+gateTitles[g.type]:pending?summaryState(s):queued?'有后续任务待启动':states[s.status]+' · '+phases[s.phase]}</span>
            {g&&<span><Clock3 size={13}/>已等待 {waitText((now-g.at)/1000)}</span>}
            {!g&&s.status==='running'&&p&&s.phase!=='done'&&<span>{p.left}</span>}
          </span>
          <strong>{s.title}</strong>
          {g?<span className="row-reason">{[g.task,g.actor,g.reason].filter(Boolean).join(' · ')}</span>:
            !!p?.active.length&&<span className="row-reason">{p.active.join('　')}</span>}
          {p&&<span className="row-track" aria-hidden="true"><i style={{width:p.percent+'%'}}/></span>}
          <span className="row-foot">
            <span>{p&&<b>{pending?'实施 ':''}{p.percent}%</b>}{s.count>0&&<span>{s.done}/{s.count} 卡</span>}
              {p&&<span className={warn?'amber':''}>{warn?'注意预算 · ':''}{p.turns}/{p.limit} 轮</span>}{!!p?.queued&&<span>队列 {p.queued}</span>}
            </span>
            <b>{readonly?<><ScanEye size={14}/>查看</>:g?<>去处理<ArrowRight size={14}/></>:<>打开<ArrowRight size={14}/></>}</b>
          </span>
        </button>
      })}
    </div>
  </Modal>
}
