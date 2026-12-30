import {tr} from './i18n.ts'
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
  const out=['# '+md(r.title),'',states[r.status]+' · '+(r.engine==='demo'?tr('固定演示'):tr('真实 CLI'))+' · '+reportTime(r.updatedAt)+' UTC','',tr('## 目标'),'',md(r.goal),'']
  for(const text of r.notices)out.push('> '+md(text),'')
  if(r.assistant){
    const a=r.assistant
    out.push(tr('## 你的助理安排的任务'),'', tr('项目 · {0}',md(a.space.name)),'',md(a.reason),'')
    if(a.report)out.push(tr('{0} 向你的助理汇报 · {1} UTC',md(who(a.report.actor)),reportTime(a.report.at)),'')
  }
  out.push(tr('## 结果'),'',md(r.conclusion||r.gate?.reason||tr('尚未完成验收。')),'',tr('## 智能体'),'')
  out.push(tr('第 {0} 轮 · 负责人 {1} · {2}',r.cycle,md(leaderOf(r).name),(r.routing==='single'?tr('一个智能体执行，另一个独立复核'):r.cards.length?tr('团队分工'):tr('规划中'))),'')
  for(const m of r.team) {
    const u=r.usage[m.id]
    out.push(tr('- {0}（{1} / {2}） · {3} · {4} 回合',md(m.name),m.provider,md(m.model||tr('默认模型')),md(m.role),u?.turns||0))
    if(r.engine==='live')out.push(tr('  - 思考强度 {0}',effortLabel(m.effort)))
    if(m.strengths?.length)out.push(tr('  - 擅长 {0}',m.strengths.map(k=>skillNames[k]).join(tr('、'))))
    if(m.avoid?.length)out.push(tr('  - 不接手 {0}',m.avoid.map(k=>skillNames[k]).join(tr('、'))))
  }
  if(r.inbox?.length){
    out.push('',tr('## 我的补充与处理结果'),'')
    for(const m of r.inbox){
      out.push('### '+({update:tr('补充需求'),question:tr('提问'),suggestion:tr('建议')})[m.kind]+' · '+({queued:tr('排队中'),answered:tr('已回复'),applied:tr('已纳入'),waiting:tr('等你确认'),replanned:tr('重新规划')})[m.state]+(m.target?' '+m.target:''),'',md(m.body),'')
      if(m.clarification)out.push(tr('我的答复 · {0}',md(m.clarification)),'')
      if(m.response)out.push(md(who(m.handledBy??leaderOf(r).id))+' · '+md(m.response),'')
      if(Object.keys(m.files).length)out.push(tr('参考附件 · {0}',Object.keys(m.files).map(md).join(tr('、'))),'')
    }
  }
  out.push('',tr('## 分工与复核'),'',md(r.plan),'')
  for(const t of r.cards) {
    out.push('### '+t.id+' '+md(t.title),'',tr('{0} 提交 · {1} 复核 · 修改 {2} 次',md(who(t.owner)),md(who(t.reviewer)),t.rounds),'')
    if(t.reason)out.push(skillNames[t.category??'other']+' · '+md(t.reason),'')
    if(t.guidance)out.push(tr('负责人协调 · {0} {1}',md(t.guidance.reason),md(t.guidance.message)),'')
    out.push(tr('验收标准 · {0}',md(t.acceptance)),'',md(t.submission),'',md(t.verdict||tr('尚未通过')), '')
  }
  if(r.requirements?.length){
    out.push(tr('## 验收清单'),'')
    for(const req of r.requirements){
      const entry=evidence(r,req)
      out.push('- '+req.id+' · '+md(req.body)+' · '+methods[req.method]+' · '+proofs[entry.state],
        tr('  - {0} · 文件版本 {1}{2}',(req.tasks.join(tr('、'))||tr('整体')),r.fileRevision,(req.confirmation?tr(' · 用户记录 {0}',md(req.confirmation.text)):'')))
    }
    out.push('')
  }
  if(r.receipts?.length){
    out.push(tr('## 分工与回执'),'')
    for(const row of r.receipts)out.push('- '+reportTime(row.at)+' · '+md(who(row.actor))+' · '+(row.task||row.stage)+' · '+receiptLabels[row.status]+' · '+row.id)
    out.push('')
  }
  out.push(tr('## 验收记录'),'')
  for(const c of r.checks) {
    out.push(tr('### {0} · {1} · {2} · 文件版本 {3}',c.name,c.passed?tr('通过'):tr('失败'),testEvidence(c),c.revision),'',...c.log.split('\n').map(x=>'    '+x),'')
  }
  if(!r.checks.length)out.push(tr('暂无验收记录。'),'')
  out.push(tr('## 变更清单'),'')
  for(const c of changedFiles(r.original,r.files))out.push('- '+(!c.before?tr('新增'):!c.after?tr('删除'):tr('修改'))+' '+md(c.path))
  out.push('',tr('## 讨论与动态（UTC）'),'')
  for(const m of store.history(r.id)){
    if(m.kind==='start'&&m.request&&m.cycle<=r.cycle)out.push(tr('- {0} {1} · {2} · 请求 {3}',reportTime(m.at),md(who(m.actor)),md(m.body),md(m.request.provider+' / '+requestLabel(m.request))),'')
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
    insist(patch!==undefined,tr('该文件差异过大，请直接下载文件'),422)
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
    default:insist(false,tr('下载类型不存在'),404)
  }
}
