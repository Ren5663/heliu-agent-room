import {tr} from './i18n.ts'
import type {Room} from '../shared/types.ts'
import type {Tx} from './store.ts'
import {localWaiting} from '../shared/journal.ts'
import {hold,verificationMode} from './journal.ts'
import {safePath,insist,uid} from './validate.ts'

export function protectedPath(r:Room,path:string) {
  const value=path.toLowerCase()
  return r.limits?.some(p=>p==='*'||value===p.toLowerCase()||p.endsWith('/')&&value.startsWith(p.toLowerCase()))
}

// Stop before a subsequent result can be accepted. Removing an active run
// invalidates its receipt and also signals the child process after commit.
export function stopConflicts(tx:Tx,newPaths?:string[]){
  const r=tx.room
  if(!r.limits?.length)return
  const affected=r.cards.filter(c=>c.state!=='done'&&c.paths.some(p=>protectedPath(r,p)||
    // A live folder writer might already have prepared a restricted child.
    p.endsWith('/')&&newPaths?.some(limit=>limit.toLowerCase().startsWith(p.toLowerCase()))))
  r.active=r.active.filter(j=>!affected.some(c=>c.id===j.task))
  for(const c of affected){
    if(c.changes.some(x=>protectedPath(r,x.path))){
      c.changes=[];c.state='todo';c.submission='';c.feedback=tr('原修改涉及受保护文件，请重新调整。')
    }
    if(!localWaiting(r,c.id))hold(tx,{type:'decision',task:c.id,actor:c.owner,reason:tr('这项任务涉及新保护范围。请指定其他文件、调整分工或重新规划。')},'task')
  }
}
export function protect(tx:Tx,cmd:Record<string,unknown>){
  const r=tx.room
  insist(r.engine==='live'&&r.phase!=='done'&&r.gate?.type!=='recovery'&&cmd.version===(r.constraintVersion??0),tr('保护范围有变化，请重新核对'),409)
  const path=cmd.path==='*'?'*':safePath(cmd.path,true)
  if(cmd.remove===true){
    insist(cmd.confirm===true&&r.status!=='running',tr('解除保护前请先暂停，并确认操作'),409)
    r.limits=r.limits?.filter(p=>p!==path)
  }else{
    r.limits??=[]
    insist((path==='*'||r.limits.length<32)&&!r.limits.includes(path),tr('路径已保护或达到上限'))
    r.limits.push(path)
    if(path==='*'&&r.status==='running'){
      r.active=[]
      r.status='paused'
      tx.system(tr('整组已停止，所有路径都禁止写入。请解除保护后再恢复。'))
    }
    stopConflicts(tx,[path])
  }
  r.constraintVersion=(r.constraintVersion??0)+1
  if(r.gate?.type==='plan')r.gate.id=uid()
  tx.note({kind:'note',actor:'user',body:(cmd.remove?tr('解除路径保护 · '):tr('禁止后续修改 · '))+path})
}

// Interpret direct prohibitions only. Never infer permission to remove a
// restriction. Suggestions, questions, file bodies and agent replies are
// deliberately outside this parser.
const restriction=/^(?:(?:请|另外|现在|马上|立刻|立即|注意|还有|本次|这次|暂时|一定|紧急|补充要求|先|再|please)[\s:：]*){0,3}(?:(?:禁止|严禁|不要|不准|不允许|不得|别|请勿|不可|不能|停止|不许)(?:再|继续|去|直接)?\s*(?:修改|更改|变更|改动|改写|改|动到|动|覆盖|碰|触碰|编辑|写入|写|删除|删|更新)|(?:(?:do not|don't|never|must not)\s+(?:change|touch|modify|update|write to|delete|edit|alter)|stop\s+(?:editing|writing to|changing|modifying))(?: the)?\b)\s*(.*)$/iu
function clauses(text:string){
  return text.split(/[，,。；;\n！!]|[.](?=\s|$)/u).map(v=>v.trim().replace(/^(?:[-*•]\s+|\d+[、.)]\s*)/,'')).filter(Boolean)
}
function prohibitedTarget(line:string){
  if(/[?？]$/.test(line)||/^(?:为什么|如果|如何|例如|比如)/.test(line))return
  return restriction.exec(line)?.[1]?.trim()
}
function targets(r:Room,label:string){
  if(/^(?:(?:任何|所有|全部|一切|现有|项目|原有|整个|全部的|整个项目的|所有的)?(?:代码|源码|源代码|文件|内容|东西)|(?:any |all )?(?:code|files?|anything|source code))$|^$/iu.test(label))return ['*']
  const clean=label.replace(/^[`"“‘'「]|[`"”’'」]$/gu,'').replace(/^\.\//,'')
  const known=[...Object.keys(r.files),...r.cards.flatMap(c=>c.paths)]
  if(/^(?:服务端|服务器端|后端|server|backend)(?:的?(?:文件|代码|目录|部分))?$/iu.test(clean)){
    const folders=new Set<string>()
    for(const path of known){
      const match=/(?:^|\/)(?:server|backend|api|服务端|后端)(?:\/|[._-][^/]*)/iu.exec(path)
      if(match){
        const prefix=path.slice(0,match.index+match[0].length)
        folders.add(prefix.endsWith('/')?prefix:path)
      }
    }
    // Always include both conventional roots, even if an empty directory
    // is still to be created by a later task.
    if(folders.size||!r.cards.length)return [...folders,'server/','backend/']
    return []
  }
  if(!clean)return []
  if(known.some(p=>p.startsWith(clean+'/')))return [clean+'/']
  if(known.includes(clean)||/^[\p{L}\d._@+/()-]+(?:\/|\.[a-z0-9_-]{1,15})$/iu.test(clean)){
    try{return [safePath(clean,true)]}catch{return []}
  }
  return []
}
function restrictText(tx:Tx,text:string,update:boolean){
  const r=tx.room
  if(r.engine!=='live'||r.phase==='done'||r.limits?.includes('*'))return
  const list=new Set<string>()
  let unsure=false
  for(const line of clauses(text)){
    const label=prohibitedTarget(line)
    if(label===undefined)continue
    const names=targets(r,label)
    if(!names.length)unsure=true
    for(const name of names)if(!protectedPath(r,name))list.add(name)
  }
  if(!list.size&&!(unsure&&update))return
  if(r.gate?.type==='recovery')insist(false,tr('当前没有分配任务。请先核实中断的进程，再在“保护范围”中指定禁止修改的路径。'),409)
  // If an in-flight change cannot be scoped safely, require a human to
  // refine it. An initial goal with no matching paths stays in the checklist.
  if(unsure&&update||list.size+(r.limits?.length??0)>32){
    tx.system(tr('无法确定禁止修改的路径，已暂停全部写入。请在“保护范围”中指定并核对路径，再解除保护。'))
    list.clear()
    list.add('*')
  }
  if(list.has('*')){list.clear();list.add('*')}
  for(const path of list)protect(tx,{path,version:r.constraintVersion??0})
}

// Preserve explicit human checks even when a model returns an empty checklist.
// The original text is retained, scoped to this cycle. Never grant a pass.
function preserveChecks(r:Room,text:string,target?:string){
  if(r.engine!=='live')return
  const platforms=[/android|安卓/iu,/iphone|ipad|ios|苹果手机/iu,/mac(?:os)?|苹果电脑/iu,/windows|win(?:32|64|11|10)/iu,/linux/iu]
  for(const line of clauses(text)){
    if(line.endsWith('？')||line.endsWith('?'))continue
    const path=prohibitedTarget(line)
    const manual=verificationMode(line,'review')==='manual'&&
      !/(?:无需|不要|不用|不必|没有|免去|不能|无法|暂不|跳过|不需要).{0,12}(?:真机|实机|实测|人工验收|实体设备)|\b(?:no|skip|without|cannot|not required)\b/i.test(line)
    if(path===undefined&&!manual)continue
    const method=manual?'manual':'boundary'
    const list=r.requirements??=[]
    const matches=platforms.filter(p=>p.test(line))
    if(list.some(v=>v.method===method&&(v.body===line||method==='manual'&&v.source==='bot'&&
      verificationMode(v.body,'review')==='manual'&&matches.every(p=>p.test(v.body)))))continue
    if(list.length>=80)break
    let number=1
    while(list.some(v=>v.id==='G'+number))number++
    list.push({id:'G'+number,body:line.length<=600?line:tr('{0}…（请核对原始要求全文）',line.slice(0,562)),
      method,revision:1,source:'user',tasks:target?[target]:[]})
    r.specVersion=(r.specVersion??0)+1
  }
}
export function userConstraints(tx:Tx,text:string,update=true,target?:string){
  preserveChecks(tx.room,text,target)
  restrictText(tx,text,update)
}
