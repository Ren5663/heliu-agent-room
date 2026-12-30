import {tr} from './i18n.ts'
import type {Member,Options,PlanItem,Room,Skill} from './types.ts'

/** Soft hints for the planning model. Explicit user instructions and the
 * leader's task-specific reasoning still determine assignment. */
export function candidates(team:Member[],category:Skill){
  return team.filter(m=>!m.avoid?.includes(category)).sort((a,b)=>Number(!!b.strengths?.includes(category))-Number(!!a.strengths?.includes(category)))
}

export function reviewer(team:Member[],owner:string,category?:Skill,queue:Pick<Room['cards'][number],'reviewer'|'state'>[]=[]){
  const i=team.findIndex(a=>a.id===owner)
  if(i<0||team.length<2)throw new Error(tr('独立复核需要另一个智能体。'))
  const ordered=[...team.slice(i+1), ...team.slice(0,i)]
  // Preserve round-robin order for ties. Avoid tags are hard limits on authorship.
  const score=(m:Member)=>{
    const strengths=m.strengths??[],avoid=m.avoid??[]
    const relevant=category&&category!=='other'?category:undefined
    if(avoid.includes('test')||relevant&&avoid.includes(relevant))return -20
    const specialty=(relevant&&strengths.includes(relevant)?4:0)+(strengths.includes('test')?3:0)
    const diversity=m.provider!==team[i].provider?2:m.model&&m.model!==team[i].model?1:0
    const queued=queue.filter(c=>c.state!=='done'&&c.reviewer===m.id).length
    return (specialty+diversity)*4-Math.min(queued,3)
  }
  return ordered.toSorted((a,b)=>score(b)-score(a))[0]
}

export function planBudget(size:number,settings:Pick<Options,'dispatch'|'discussionRounds'>,cards=1){
  // A single-turn draft OR every discussion round plus final plan.
  // Each authored card needs a peer review. System checks are not model calls.
  const single=4
  const team=size*settings.discussionRounds+2+2*cards
  return {single,team,minimum:settings.dispatch==='team'?team:single}
}
export function remainingTurns(r:Room){
  if(r.phase==='done'||r.status==='finished'||r.status==='cancelled')return 0
  const inFlight=r.active.filter(j=>j.kind!=='check').length
  const replies=r.questions.filter(q=>!q.answer).length+(r.inbox?.filter(i=>i.state==='queued').length??0)
  let turns=r.assistant?(r.assistant.audit?1:2):1 // final audit, then the assigned leader reports
  if(r.phase==='draft'||r.phase==='discuss'||r.phase==='plan'){
    const spent=(r.previousProposals?.length??0)*r.team.length
    if(r.phase==='plan')turns+=3
    else if(r.phase==='draft'&&r.options.dispatch!=='team'&&!spent)turns+=3
    else turns+=r.team.length*(r.options.discussionRounds??1)+3-spent-(r.phase==='discuss'?1+Object.keys(r.advice).length:0)
  }else{
    for(const t of r.cards)turns+=(t.state==='done'?0:t.state==='review'?1:2)+(t.escalation?1:0)
  }
  return Math.max(0,turns+replies-inFlight)
}

export function assignmentHints(team:Member[],skills:Skill[]):Partial<Record<Skill,PlanItem['owner'][]>> {
  return Object.fromEntries(skills.map(k=>[k,candidates(team,k).map(m=>m.id)]))
}
