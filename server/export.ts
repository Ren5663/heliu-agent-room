import {evidence,proofs,methods,receiptLabels} from '../shared/journal.ts'
import { createTwoFilesPatch } from 'diff'
import { zipSync, strToU8 } from 'fflate'
import type { Store } from './store.ts'
import { changedFiles, nameOf, states, plainMessage, testEvidence, leaderOf, skillNames } from '../shared/types.ts'
import type { Room, Change } from '../shared/types.ts'
import { insist } from './validate.ts'
import { effortLabel,requestLabel } from '../shared/models.ts'

export function publicRoom(room:Room):Room {
  const copy=structuredClone(room)
  for(const job of copy.active)delete job.pid
  for(const session of Object.values(copy.sessions??{}))delete session.external
  return copy
}

// A shared report should show the same instant on different devices. Keep
// machine-readable event timestamps intact in the JSON export.
export const reportTime=(at:number)=>new Date(at).toISOString().slice(0,19).replace('T',' ')
export function report(store:Store,r:Room) {
  const who=(id:string)=>nameOf(r,id)
  // An exported report must not turn chat text into externally loaded images or raw HTML.
  const md=(s:string)=>s.replace(/[\x00-\x08\x0B-\x1F]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('[','&#91;').replaceAll(']','&#93;')
  const out=['# '+md(r.title),'',states[r.status]+' · '+(r.engine==='demo'?'固定演示':'真实 CLI')+' · '+reportTime(r.updatedAt)+' UTC','','## 目标','',md(r.goal),'']
  for(const text of r.notices)out.push('> '+md(text),'')
  if(r.assistant){
    const a=r.assistant
    out.push('## 主 Bot 派工','', '工作空间 · '+md(a.space.name),'',md(a.reason),'')
    if(a.report)out.push(md(who(a.report.actor))+' 向主 Bot 汇报 · '+reportTime(a.report.at)+' UTC','')
  }
  out.push('## 结果','',md(r.conclusion||r.gate?.reason||'尚未完成验收。'),'','## 成员','')
  out.push('第 '+r.cycle+' 期 · Leader '+md(leaderOf(r).name)+' · '+(r.routing==='single'?'一人实施，独立复核':r.cards.length?'团队分工':'规划中'),'')
  for(const m of r.team) {
    const u=r.usage[m.id]
    out.push(`- ${md(m.name)}（${m.provider} / ${md(m.model||'默认模型')}） · ${md(m.role)} · ${u?.turns||0} 轮`)
    if(r.engine==='live')out.push('  - 思考强度 '+effortLabel(m.effort))
    if(m.strengths?.length)out.push('  - 擅长 '+m.strengths.map(k=>skillNames[k]).join('、'))
    if(m.avoid?.length)out.push('  - 不接手 '+m.avoid.map(k=>skillNames[k]).join('、'))
  }
  if(r.inbox?.length){
    out.push('','## 我的补充及处理情况','')
    for(const m of r.inbox){
      out.push('### '+({update:'补充需求',question:'提问',suggestion:'建议'})[m.kind]+' · '+({queued:'排队中',answered:'已回应',applied:'已纳入',waiting:'待确认',replanned:'重拟计划'})[m.state]+(m.target?' '+m.target:''),'',md(m.body),'')
      if(m.clarification)out.push('我的答复 · '+md(m.clarification),'')
      if(m.response)out.push(md(who(m.handledBy??leaderOf(r).id))+' · '+md(m.response),'')
      if(Object.keys(m.files).length)out.push('参考附件 · '+Object.keys(m.files).map(md).join('、'),'')
    }
  }
  out.push('','## 分工与复核','',md(r.plan),'')
  for(const t of r.cards) {
    out.push('### '+t.id+' '+md(t.title),'',`${md(who(t.owner))} 提交 · ${md(who(t.reviewer))} 复核 · ${t.rounds} 次返工`,'')
    if(t.reason)out.push(skillNames[t.category??'other']+' · '+md(t.reason),'')
    if(t.guidance)out.push('Leader 协调 · '+md(t.guidance.reason)+' '+md(t.guidance.message),'')
    out.push('验收标准 · '+md(t.acceptance),'',md(t.submission),'',md(t.verdict||'尚未通过'), '')
  }
  if(r.requirements?.length){
    out.push('## 验收清单','')
    for(const req of r.requirements){
      const entry=evidence(r,req)
      out.push('- '+req.id+' · '+md(req.body)+' · '+methods[req.method]+' · '+proofs[entry.state],
        '  - '+(req.tasks.join('、')||'整体')+' · 文件版本 '+r.fileRevision+(req.confirmation?' · 用户记录 '+md(req.confirmation.text):''))
    }
    out.push('')
  }
  if(r.receipts?.length){
    out.push('## 派工与核收','')
    for(const row of r.receipts)out.push('- '+reportTime(row.at)+' · '+md(who(row.actor))+' · '+(row.task||row.stage)+' · '+receiptLabels[row.status]+' · '+row.id)
    out.push('')
  }
  out.push('## 验收记录','')
  for(const c of r.checks) {
    out.push(`### ${c.name} · ${c.passed?'通过':'失败'} · ${testEvidence(c)} · 文件版本 ${c.revision}`,'',...c.log.split('\n').map(x=>'    '+x),'')
  }
  if(!r.checks.length)out.push('暂无验收记录。','')
  out.push('## 变更清单','')
  for(const c of changedFiles(r.original,r.files))out.push('- '+(!c.before?'新增':!c.after?'删除':'修改')+' '+md(c.path))
  out.push('','## 讨论与事件（UTC）','')
  for(const m of store.history(r.id)){
    if(m.kind==='start'&&m.request&&m.cycle<=r.cycle)out.push('- '+reportTime(m.at)+' '+md(who(m.actor))+' · '+md(m.body)+' · 请求 '+md(m.request.provider+' / '+requestLabel(m.request)),'')
    if(m.kind==='start'||m.cycle>r.cycle)continue
    out.push(`**${reportTime(m.at)} · ${md(who(m.actor))}${m.to?' → '+md(who(m.to)):''}${m.task?' / '+m.task:''}**`,'',md(plainMessage(m.body)),'')
  }
  return out.join('\n')
}
function paths(c:Change){
  return {old:'a/'+c.path,new:'b/'+c.path}
}
export function makePatch(store:Store,r:Room) {
  let text=''
  for(const c of changedFiles(r.original,r.files)){
    const p=paths(c)
    const before=c.before?store.read(r.id,c.before):''
    const after=c.after?store.read(r.id,c.after):''
    const patch=createTwoFilesPatch(c.before?p.old:'/dev/null',c.after?p.new:'/dev/null',before,after,'','',{context:3,timeout:180})
    insist(patch!==undefined,'该文件差异过大，请直接下载文件',422)
    const header='diff --git '+p.old+' '+p.new+'\n'+(!c.before?'new file mode 100644\n':!c.after?'deleted file mode 100644\n':'')
    text+=header+patch.replace(/^={4,}\n/,'')
  }
  return text
}
export function bundle(store:Store,r:Room,onlyChanges=false) {
  const entries:Record<string,Uint8Array>=Object.create(null)
  for(const [p,sha] of Object.entries(r.files)){
    if(onlyChanges&&r.original[p]===sha)continue
    entries[p]=strToU8(store.read(r.id,sha))
  }
  return zipSync(entries,{level:3})
}
export function download(store:Store,r:Room,type:string) {
  switch(type) {
    case 'report':return {mime:'text/markdown; charset=utf-8',ext:'md',data:report(store,r)}
    case 'patch':return {mime:'text/plain; charset=utf-8',ext:'patch',data:makePatch(store,r)}
    case 'files':case 'changes':return {mime:'application/zip',ext:'zip',data:bundle(store,r,type==='changes')}
    case 'json':return {mime:'application/json',ext:'json',data:JSON.stringify({room:publicRoom(r),messages:store.history(r.id).filter(m=>m.cycle<=r.cycle)},null,2)}
    default:insist(false,'下载类型不存在',404)
  }
}
