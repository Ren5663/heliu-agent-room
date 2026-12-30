import {language} from '../shared/language.ts'
import {tr} from './i18n.ts'
import {cooldown} from '../shared/progress.ts'
import {decisions,priority,incomplete} from '../shared/journal.ts'
import {defaultAlerts,timeAt,quiet} from '../shared/studio.ts'
import type {Alerts,Brief,BriefLine,Focus,SearchHit} from '../shared/studio.ts'
import {phases,roles,states,nameOf} from '../shared/types.ts'
import type {Room,Message} from '../shared/types.ts'
import type {Store} from './store.ts'
import {getLocal,setLocal} from './library.ts'
import {insist,num,str} from './validate.ts'

export function inbox(s:Store,now=Date.now()){
  const rows:Focus[]=[]
  for(const summary of s.list()){
    if(summary.archived||!summary.decisions&&summary.status!=='waiting')continue
    const r=s.get(summary.id)
    for(const decision of decisions(r))rows.push({id:r.id,title:r.title,status:r.status,cycle:r.cycle,rev:r.rev,
      decision,local:!!r.holds?.some(h=>h.id===decision.id)})
  }
  const later=(item:Focus)=>Number((item.decision.snoozeUntil??0)>now)
  return rows.sort((a,b)=>later(a)-later(b)||priority(b.decision)-priority(a.decision)||(a.decision.at??0)-(b.decision.at??0))
}
export function zoneName(x:unknown){
  const zone=str(x,tr('时区'),70)
  try{timeAt(0,zone)}catch{insist(false,tr('当前主机不支持这个时区'))}
  return zone
}
export function timeName(x:unknown){
  const text=str(x,tr('时间'),5,5)
  insist(/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(text),tr('请输入 24 小时制时间'))
  return text
}
export const alerts=(s:Store)=>getLocal(s,'alerts',{...defaultAlerts,zone:Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC'})
export function updateAlerts(s:Store,data:Record<string,unknown>){
  const prev=alerts(s)
  insist(prev.rev===data.rev,tr('提醒设置已更改'),409)
  const current:Alerts={language:language(),enabled:data.enabled===true,daily:data.daily===true,quiet:data.quiet===true,zone:zoneName(data.zone),
    from:timeName(data.from),to:timeName(data.to),start:timeName(data.start),rev:prev.rev+1}
  setLocal(s,'alerts',current)
  return current
}
function latest(s:Store){return Number(s.db.prepare('SELECT COALESCE(MAX(seq),0) AS n FROM events').get()?.n)}
export function readBrief(s:Store,data:Record<string,unknown>){
  const cursor=num(data.cursor,0,latest(s),tr('简报序号'))
  const old=getLocal(s,'brief',{cursor:0,since:0})
  if(old.cursor<cursor)setLocal(s,'brief',{cursor,since:Date.now()})
  return {id:'brief',rev:cursor}
}
export function diagnose(r:Room,now:number){
  if(r.gate)return tr('待处理 · {0}',r.gate.reason.slice(0,180))
  if(r.holds?.length)return tr('还有 {0} 项局部问题待处理，其他任务可以继续',r.holds.length)
  if(r.status==='paused')return tr('已暂停，恢复后继续')
  if(r.status!=='running')return ''
  const blocked=cooldown(r,now)
  if(blocked)return blocked
  const slow=r.active.find(j=>now-j.startedAt>Math.min(120000,r.options.timeoutSec*800))
  if(slow)return tr('{0} · {1} 运行较久，尚未收到结果',nameOf(r,slow.actor),roles[slow.kind])
  const wait=Object.values(r.failures).find(f=>f.retryAt>now)
  if(wait)return tr('等待重试 · {0}',wait.reason.slice(0,150))
  if(r.turns>=r.options.maxTurns*.8)return tr('剩余 {0} 个回合',(r.options.maxTurns-r.turns))
  if(!r.active.length&&now-r.updatedAt>180000)return tr('暂时没有新进展。当前没有执行中的回合，原因未知')
  return ''
}
export function brief(s:Store,now=Date.now(),lastDay=false):Brief{
  const saved=getLocal(s,'brief',{cursor:0,since:0})
  const cursor=latest(s),since=lastDay?now-86400000:saved.since
  const items:BriefLine[]=[]
  const list=s.list().filter(a=>!a.archived)
  const query=s.db.prepare("SELECT seq,data FROM events WHERE room=? AND seq>? AND json_extract(data,'$.kind') IN ('decision','finish','approve','check','submit','answer','handoff','plan','revise','goal','error','conflict') ORDER BY seq DESC LIMIT 1")
  for(const summary of list){
    if(summary.status==='cancelled'&&summary.updatedAt<since)continue
    const raw=query.get(summary.id,lastDay?0:saved.cursor)
    const event=raw?JSON.parse(String(raw.data)) as Message:undefined
    const changed=!!event&&(!lastDay||event.at>=since)
    if(!changed&&summary.status!=='running'&&summary.status!=='waiting')continue
    const r=s.get(summary.id),reason=diagnose(r,now)
    if(!changed&&!reason)continue
    const kind=reason&&r.status!=='paused'?'risk':r.status==='finished'?'delivery':r.status==='paused'?'pause':'activity'
    const prefix=kind==='delivery'?tr('交付 {0} 份文件{1}',Object.keys(r.files).length,(incomplete(r)?tr('，{0} 项待验证',incomplete(r)):'')):
      r.status==='running'?tr('{0} · {1}/{2} 项',phases[r.phase],summary.done,summary.count):states[r.status]
    const active=summary.progress?.active.join(tr('，'))||''
    const body=reason||prefix+(changed?' · '+event!.body.slice(0,145):'')+(active?' · '+active:'')
    items.push({title:r.title,at:reason?r.updatedAt:event!.at,room:r.id,cycle:r.cycle,seq:changed?Number(raw!.seq):undefined,kind,body})
  }
  const order={risk:0,pause:1,delivery:2,activity:3}
  items.sort((a,b)=>order[a.kind]-order[b.kind]||b.at-a.at)
  return {since,through:now,cursor,items:items.slice(0,120),more:items.length>120}
}
export function briefText(s:Store,now=Date.now(),day=false){
  const b=brief(s,now,day)
  return b.items.length?b.items.slice(0,24).map(it=>tr('“{0}” · {1}',it.title,it.body)).join('\n\n'):tr('暂无新的交付、风险或决定。')
}

/** Only a visible, unlocked controller may claim a reminder. The claim stores
 * opaque decision IDs. It never clears decisions or the brief's read cursor. */
export function claimAlert(s:Store,now=Date.now()){
  const a=alerts(s)
  if(!a.enabled||quiet(a,now))return {count:0}
  const items=inbox(s,now)
  const old=getLocal<Record<string,number>>(s,'reminders',{})
  const current:Record<string,number>={}
  let count=0
  for(const {decision:d} of items){
    const at=d.snoozeUntil??0
    if(at>now)continue
    current[d.id]=at
    if(old[d.id]!==at&&(!d.readAt||at>0))count++
  }
  if(count||Object.keys(old).length!==Object.keys(current).length)setLocal(s,'reminders',current,true)
  return {count}
}
