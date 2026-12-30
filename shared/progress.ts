import {tr} from './i18n.ts'
import type { Room } from './types.ts'

export interface Forecast {
  percent:number
  done:number
  total:number
  left:string
  basis:string
  seconds?:number
  rateLimited?:boolean
}
function format(lo:number,hi:number) {
  const label=(n:number)=>n<60?tr('{0} 秒',n):n<3600?tr('{0} 分钟',Math.ceil(n/60)):tr('{0} 小时',(n/3600).toFixed(1))
  if(hi<60)return tr('约 {0}–{1} 秒',Math.floor(lo/5)*5,Math.ceil(hi/5)*5)
  if(hi<3600){
    const a=Math.max(1,Math.floor(lo/60)),b=Math.ceil(hi/60)
    return tr('约 {0} 分钟',(a===b?String(a):a+'–'+b))
  }
  return tr('约 {0}–{1}',label(lo),label(hi))
}
export function cooldown(r:Room,now:number){
  if(r.status!=='running'||r.active.length||!r.quotaUntil||r.quotaUntil<=now)return ''
  const minutes=Math.ceil((r.quotaUntil-now)/60000)
  return tr('共享额度暂时受限，约 {0} 分钟后重试。服务商实际恢复时间未知。',minutes)
}
/** Progress is milestone-based. Time alone never moves an acceptance gate forward. */
export function forecast(r:Room,now:number):Forecast {
  const total=r.cards.length
  const done=r.cards.filter(c=>c.state==='done').length
  const discussing=Object.keys(r.advice).length/Math.max(1,r.team.length-1)
  const started=new Set(r.active.map(j=>j.task))
  const units=r.cards.reduce((n,c)=>n+(c.state==='done'?1:c.state==='review'?0.65:started.has(c.id)?0.15:0),0)
  const round=(value:number)=>2+((r.previousProposals?.length??0)*10+value-2)/(r.options.discussionRounds??1)
  const progress={draft:round(2),discuss:round(6+6*discussing),plan:13,work:15+70*units/Math.max(1,total),check:85,audit:r.assistant?.audit?98:95,done:100}[r.phase]
  const percent=r.phase==='done'||r.status==='finished'?100:Math.min(99,Math.round(progress))
  const result={percent,done,total}
  if(r.phase==='done'||r.status==='finished')return {...result,left:tr('已完成'),seconds:0,basis:tr('本轮文件已交付。各项验证结果请查看验收清单。追问不会改变交付进度。')}
  if(r.status!=='running')return {...result,left:r.status==='waiting'?tr('等待处理'):r.status==='paused'?tr('已暂停'):tr('已取消'),basis:tr('恢复协作后会重新估算。')}
  if(r.holds?.length)return {...result,left:tr('部分任务等待处理'),basis:tr('还有 {0} 个问题影响进度。其他任务可以继续，答复后会重新估算总用时。',r.holds.length)}
  const blocked=cooldown(r,now)
  if(blocked)return {...result,rateLimited:true,left:tr('额度暂时受限'),basis:blocked}
  if(!total)return {...result,left:tr('规划中'),basis:tr('确定分工和任务顺序后开始估算。')}
  const count=Object.values(r.usage).reduce((n,u)=>n+(u.samples??u.received),0)
  function seconds(actor:string){
    const u=r.usage[actor]
    if(r.engine==='demo')return 1.6
    const prior=45
    const samples=u?.samples??u?.received??0
    if(!samples)return prior
    return Math.min(r.options.timeoutSec,Math.max(4,(u.ms/1000+prior)/(samples+1)))
  }
  function eta(actor:string,card?:string) {
    const active=r.active.find(x=>x.actor===actor&&x.task===card)
    const duration=seconds(actor)
    return active?Math.max(duration*0.25,duration-Math.max(0,now-active.startedAt)/1000):duration
  }
  const perActor=new Map<string,number>()
  const add=(id:string,n:number)=>perActor.set(id,(perActor.get(id)??0)+n)
  const dur=new Map<string,number>()
  for(const c of r.cards){
    if(c.state==='done'){dur.set(c.id,0);continue}
    const work=c.state==='todo'?eta(c.owner,c.id):0
    const judge=eta(c.reviewer,c.id)
    add(c.owner,work)
    add(c.reviewer,judge)
    dur.set(c.id,work+judge)
  }
  for(const q of r.questions)if(!q.answer)add(q.to,seconds(q.to))
  const queued=r.inbox?.filter(m=>m.state==='queued').length||0
  if(queued)add(r.leader||r.team[0].id,seconds(r.leader||r.team[0].id)*queued)
  const lead=r.leader||r.team[0].id
  const coordinating=r.cards.filter(c=>c.escalation)
  const exclusive=coordinating.reduce((n,c)=>n+eta(lead,c.id),0)
  const memo=new Map<string,number>()
  const path=(id:string):number=>{
    if(memo.has(id))return memo.get(id)!
    const deps=r.cards.find(c=>c.id===id)?.deps||[]
    const cost=(dur.get(id)||0)+Math.max(0,...deps.map(path))
    memo.set(id,cost)
    return cost
  }
  const byAgent=[...perActor.values()]
  const busy=Math.max(0,...byAgent,byAgent.reduce((a,b)=>a+b,0)/r.options.parallel,...r.cards.map(c=>path(c.id)))
  const last=r.active.find(x=>x.kind==='audit')?.actor
  const report=r.assistant?eta(lead):0
  const tail=r.assistant?.audit?0:last?eta(last):seconds(r.cards.at(-1)?.reviewer||r.team[0].id)
  const raw=exclusive+busy+tail+report+(r.phase==='audit'?0:Math.max(1,(r.checks.at(-1)?.duration??3000)/1000))
  const low=Math.max(5,raw*(count<5?.55:.72))
  const high=Math.max(low+5,raw*(count<5?1.85:1.45))
  const basis=r.engine==='demo'?tr('演示按固定脚本估算。'):tr('参考已上报的 {0} 个回合、任务依赖和并行情况。计划占 15%，任务和互审占 70%，验收和终审占 15%。修改会影响估算。',count)
  return {...result,left:format(low,high),seconds:Math.round(raw),basis}
}
