import {tr} from './i18n.ts'
import {userConstraints} from './boundaries.ts'
import {readSpec,resetJournal} from './journal.ts'
import type { Room } from '../shared/types.ts'
import { leaderOf } from '../shared/types.ts'
import type { Store,Tx } from './store.ts'
import { insist, str, uid, oneOf } from './validate.ts'

const normal=(s:string)=>s.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu,' ')
export function following(tx:Tx,body:unknown) {
  const r=tx.room
  insist(r.status==='finished'&&r.engine==='live'&&!r.archived,tr('仅已完成的真实协作可以直接布置下一项任务'),409)
  insist(r.cycle<100,tr('协作空间已达到 100 轮，请从交付物新建协作空间'))
  r.goal=str(body,tr('任务目标'),12000)
  r.cycle++
  resetJournal(r)
  if(r.assistant?.program?.checklist)r.requirements=readSpec(r.assistant.program.checklist)
  if(r.assistant){delete r.assistant.audit;delete r.assistant.report}
  r.cycleStartedAt=Date.now()
  delete r.finishedAt
  r.original={...r.files}
  r.phase='draft'
  r.status='running'
  r.checks=[]
  r.advice={}
  r.previousProposals=[]
  r.questions=[]
  r.inbox=[]
  delete r.routing
  r.cards=[]
  r.notices=[]
  r.usage={}
  r.latest={}
  r.turns=0
  r.repairs=0
  r.failures={}
  r.lookups={}
  if(r.initialLimits)Object.assign(r.options,r.initialLimits)
  r.draft=r.plan=r.conclusion=''
  tx.note({kind:'goal',actor:'user',body:r.goal})
  userConstraints(tx,r.goal,false)
  tx.system(tr('第 {0} 轮开始，沿用上次交付的文件。负责人 {1} 会先回应。',r.cycle,leaderOf(r).name))
}
function take(tx:Tx,s:Store){
  const r=tx.room
  const item=r.queue?.[0]
  insist(item,tr('任务队列为空'),409)
  s.snapshot(r)
  r.queue!.shift()
  following(tx,item.body)
}
export function afterDelivery(tx:Tx,s:Store){
  const r=tx.room
  if(!r.queue?.length)return
  if(!r.queue[0].auto||r.cycle>=100){
    tx.system(tr('本轮已交付。还有 {0} 项后续任务在队列里等你安排。',r.queue.length))
    return
  }
  take(tx,s)
}
export function manageQueue(tx:Tx,cmd:Record<string,unknown>,s?:Store) {
  const r=tx.room
  insist(r.engine==='live'&&!r.archived&&r.status!=='cancelled',tr('当前协作空间不能安排后续任务'),409)
  r.queue??=[]
  const items=r.queue
  const action=oneOf(cmd.action,['add','remove','first','mode','start','edit'] as const,tr('排队操作'))
  const index=items.findIndex(v=>v.id===cmd.item)
  const selected=items[index]
  if(action!=='add')insist(selected,tr('任务已开始或已从队列移除，请刷新'),409)
  if(action==='start'){
    insist(index===0&&s,tr('请先将需要的任务移到队首'))
    take(tx,s)
    return
  }
  if(action==='remove'){
    items.splice(index,1)
    tx.system(tr('已从队列移除“{0}”。',selected.body.slice(0,40)))
    return
  }
  if(action==='first'){
    items.unshift(items.splice(index,1)[0])
    tx.system(tr('下一项任务已改为“{0}”。',selected.body.slice(0,40)))
    return
  }
  insist(cmd.auto===undefined||typeof cmd.auto==='boolean',tr('开始方式不正确'))
  if(action==='mode'){
    selected.auto=cmd.auto===true
    tx.system(tr('“{0}”已改为{1}',selected.body.slice(0,40),(selected.auto?tr('交付后自动开始。'):tr('手动开始。'))))
    return
  }
  const body=str(cmd.body,tr('后续任务'),12000)
  const text=normal(body)
  insist(text!==normal(r.goal)&&!items.some(v=>v.id!==selected?.id&&normal(v.body)===text),tr('这个任务已在当前协作空间执行或排队'),409)
  if(action==='add'){
    insist(items.length<12&&items.length+r.cycle<100,tr('队列最多 12 项，每个协作空间最多 100 轮'))
    items.push({id:uid(),at:Date.now(),body,auto:cmd.auto===true})
  }else{
    selected.body=body
    if(cmd.auto!==undefined)selected.auto=cmd.auto
  }
  tx.system(tr('{0}“{1}”。当前任务保持不变。',(action==='add'?tr('已排入后续任务'):tr('已编辑后续任务')),body.slice(0,40)))
}
