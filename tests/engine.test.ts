import {test} from 'node:test'
import type {TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {setTimeout as delay} from 'node:timers/promises'
import {randomUUID} from 'node:crypto'
import {Engine} from '../server/engine.ts'
import type {EngineConfig} from '../server/engine.ts'
import {tempDir,RunError,execute} from '../server/process.ts'
import {Store} from '../server/store.ts'
import {applyTurn,buildCard,create,control,next,start} from '../server/flow.ts'
import {validatePlan} from '../server/validate.ts'
import {simulate} from '../server/demo.ts'
import {decode,agyRestrictions,codexRestrictions} from '../server/cli.ts'
import {forecast} from '../shared/progress.ts'
import type {Run,CheckResult,Room,PlanItem} from '../shared/types.ts'
import {until} from './support.ts'

function db(t:TestContext) {
 const tmp=tempDir()
 const s=new Store(tmp.dir)
 t.after(()=>{s.close();tmp.clean()})
 return s
}
function setup(t:TestContext,cfg:EngineConfig={}) {
 const s=db(t)
 const e=new Engine(s,{demoMs:3,backoff:3,sandbox:false,invoke:async()=>{throw new Error('测试禁止真实模型调用')},...cfg})
 t.after(()=>e.shutdown())
 return {s,e}
}
const item=(id='T1',owner='a1',path='note.md',deps:string[]=[]):PlanItem=>({id,owner,title:id+' 编写内容',brief:'实现功能',acceptance:'证据完整',deps,paths:[path]})
const pass={decision:'pass',message:'检查无误'}
const write=(path:string,content:string)=>({message:'提交说明',action:'submit',edits:[{op:'write',path,content}]})
function result(r:Room,passed=true):CheckResult{return {mode:'static',name:'静态检查',at:Date.now(),duration:1,passed,tests:0,exit:null,log:passed?'已通过':'需要修复',revision:r.fileRevision}}
const mock=async(r:Room,run:Run)=>{
 switch(run.kind){
  case 'plan':return {message:'定稿',tasks:[item()]}
  case 'work':return write('note.md','hello '+r.cycle+' '+run.id)
  case 'review':case 'audit':return pass
  default:return {message:run.kind+' 的发言'}
 }
}
test('可观察演示走真实调度、咨询、返工、互审、验收和交付',async t=>{
 const {s,e}=setup(t)
 const a=e.create({engine:'demo'})
 const r=await until(s,a.id,r=>r.status!=='running')
 assert.equal(r.status,'finished',r.gate?.reason)
 assert.equal(r.cards.length,3)
 assert(r.cards.every(c=>c.state==='done'&&c.owner!==c.reviewer))
 assert.equal(r.cards[1].rounds,1)
 assert(r.questions[0].answer)
 assert.equal(forecast(r,Date.now()).percent,100)
 const m=s.history(a.id)
 assert(m.some(v=>v.kind==='revise'))
 assert(m.some(v=>v.kind==='finish'))
 assert.deepEqual(m.map(v=>v.seq),m.map(v=>v.seq).sort((a,b)=>a-b))
 assert.equal(r.checks[0].revision,r.fileRevision)
})
test('并行工作不会占用同一成员两次，每个线程只恢复自己的 ID，历史快照和新周期分离',async t=>{
 const sessions=new Map<string,string>()
 let concurrent=0,peak=0
 const actors=new Set<string>()
 const {s,e}=setup(t,{concurrency:4,invoke:async(call,r,run)=>{
  assert(!actors.has(run.actor))
  actors.add(run.actor)
  concurrent++
  peak=Math.max(peak,concurrent)
  assert(call.session!.dir.endsWith(r.sessions[run.actor].id))
  assert.equal(call.session!.thread,sessions.get(run.actor))
  if(!sessions.has(run.actor))sessions.set(run.actor,randomUUID())
  const out=await simulate(r,run,call.signal,4)
  actors.delete(run.actor)
  concurrent--
  return {...out,thread:sessions.get(run.actor)}
 }})
 const initial=e.create({goal:'真实模式替身',options:{check:'static'}})
 const r=await until(s,initial.id,r=>r.status!=='running')
 assert.equal(r.status,'finished',r.gate?.reason)
 assert.equal(peak,2)
 assert.equal(new Set(sessions.values()).size,2)
 assert.equal(r.sessions.a1.external,sessions.get('a1'))
 const later=e.control(r.id,{op:'next',body:'新任务',cycle:1})
 assert.equal(later.cycle,2)
 assert.deepEqual(later.original,r.files)
 assert.equal(s.past(r.id,1).status,'finished')
 assert.deepEqual(later.sessions,r.sessions)
 assert.throws(()=>e.control(r.id,{op:'cancel',cycle:1}),/任务有变化/)
 assert.equal(e.control(r.id,{op:'cancel',cycle:2}).status,'cancelled')
 assert.throws(()=>e.control(r.id,{op:'resume'}))
 assert(e.control(r.id,{op:'archive',value:true}).archived)
})
test('计划确认、点名答复、调整负责人、更换会话以及过期决策',async t=>{
 const {s,e}=setup(t,{invoke:async(_,r,run)=>({data:await mock(r,run)})})
 const {id}=e.create({goal:'方案',options:{check:'static',askPlan:true}})
 const r=await until(s,id,r=>r.status==='waiting')
 assert.equal(r.gate?.type,'plan')
 assert.throws(()=>e.control(id,{op:'resolve',gate:'stale'}),/过期/)
 assert.throws(()=>e.control(id,{op:'add',member:{name:'Codex',role:'工程',provider:'codex'}}),/重复/)
 e.control(id,{op:'add',member:{name:'三号',role:'文档',provider:'codex'}})
 const moved=e.control(id,{op:'assign',task:'T1',to:'a3'})
 assert.equal(moved.cards[0].owner,'a3')
 assert.equal(moved.cards[0].reviewer,'a2')
 assert(!e.control(id,{op:'engine',actor:'a1',provider:'antigravity'}).sessions.a1)
 e.control(id,{op:'message',body:'边界如何处理？',to:'all'})
 e.control(id,{op:'resolve',gate:r.gate!.id,body:'确认，请继续'})
 assert.throws(()=>e.control(id,{op:'resolve',gate:r.gate!.id}))
 const finished=await until(s,id,r=>r.status!=='running')
 assert.equal(finished.status,'finished',finished.gate?.reason)
 assert.equal(finished.questions.length,3)
 assert(finished.questions.every(q=>q.answer))
 assert.equal(finished.notices.at(-1),'确认，请继续')
})
test('暂停后丢弃迟到结果，恢复前先等旧调用退出，取消后不再派工',async t=>{
 let started=0,parallel=0,peak=0
 const {s,e}=setup(t,{invoke:async(call,r,run)=>{
  parallel++;peak=Math.max(peak,parallel)
  if(started++===0){
   await new Promise(res=>call.signal.addEventListener('abort',res,{once:true}))
   await delay(30)
   parallel--
   return {data:{message:'迟到的结果'}}
  }
  await delay(2);parallel--
  return {data:await mock(r,run)}
 }})
 const {id}=e.create({goal:'测试暂停',options:{check:'static'}})
 await until(s,id,()=>started===1)
 const r=e.control(id,{op:'pause'})
 assert.equal(r.status,'paused')
 assert.equal(forecast(r,Date.now()).left,'已暂停')
 e.control(id,{op:'resume'})
 const finished=await until(s,id,r=>r.status!=='running')
 assert.equal(finished.status,'finished',finished.gate?.reason)
 assert.equal(peak,1)
 assert(!s.history(id).some(m=>m.body==='迟到的结果'))
 const two=e.create({engine:'demo'})
 e.control(two.id,{op:'cancel'})
 await delay(8)
 assert.equal(s.get(two.id).turns,0)
})
test('协议错误退避后修正，不可重试错误直接等待用户，回合预算可追加',async t=>{
 let drafts=0,discuss=0
 const {s,e}=setup(t,{invoke:async(call,r,run)=>{
  if(run.kind==='draft'&&drafts++===0)return {data:{message:123}}
  if(run.kind==='draft')assert(call.prompt.includes('公开发言'))
  if(run.kind==='discuss'&&discuss++===0)throw new RunError('请更新额度',false)
  return {data:await mock(r,run)}
 }})
 const {id}=e.create({goal:'运行恢复',options:{maxTurns:6,check:'static'}})
 const first=await until(s,id,r=>r.status!=='running')
 assert.equal(first.gate?.type,'error')
 assert.equal(drafts,2)
 assert.equal(discuss,1)
 assert.equal(s.history(id).filter(m=>m.kind==='error').length,2)
 e.control(id,{op:'resolve',gate:first.gate!.id})
 const second=await until(s,id,r=>r.status!=='running')
 assert.equal(second.gate?.type,'budget')
 assert.equal(second.turns,6)
 assert(forecast(second,Date.now()).percent<100)
 e.control(id,{op:'resolve',gate:second.gate!.id,more:5})
 const ready=await until(s,id,r=>r.status!=='running')
 assert.equal(ready.status,'finished',ready.gate?.reason)
 assert.equal(ready.options.maxTurns,11)
})
test('复核和真正的失败测试会生成返工单并重新运行验收',async t=>{
 let reviews=0
 const {s,e}=setup(t,{sandbox:true,invoke:async(_,r,run)=>{
  if(run.kind==='plan')return {data:{message:'提供测试',tasks:[item('T1','a1','x.test.mjs')]}}
  if(run.kind==='work')return {data:write('x.test.mjs',
   "import test from 'node:test';import assert from 'node:assert/strict';test('算术',()=>assert.equal(1+1,"+(run.task==='R1'?2:3)+"))\n//"+run.id)}
  if(run.kind==='review'&&reviews++===0)return {data:{decision:'revise',message:'请重做'}}
  return {data:await mock(r,run)}
 }})
 const {id}=e.create({goal:'失败后修复',options:{check:'node',maxRepairs:0}})
 const first=await until(s,id,r=>r.status!=='running')
 assert.equal(first.gate?.type,'repair')
 assert.equal(first.gate?.task,'T1')
 e.control(id,{op:'resolve',gate:first.gate!.id})
 const done=await until(s,id,r=>r.status!=='running')
 assert.equal(done.status,'finished',done.gate?.reason)
 assert.equal(done.repairs,1)
 assert.equal(done.cards.at(-1)?.id,'R1')
 assert.equal(done.cards[0].attempts,2)
 assert.deepEqual(done.checks.map(c=>c.passed),[false,true])
 assert.equal(done.checks[1].tests,1)
 assert.equal(done.fileRevision,2)
})
test('不可信计划、依赖环、无效改写和非授权路径全部回滚',t=>{
 const s=db(t)
 const r=create(s,{goal:'测试工作区',files:[{path:'content.md',content:'line one\nline two'}]})
 assert.throws(()=>validatePlan([item('T1','a1','x',['T2']),item('T2','a2','y',['T1'])],r),/循环/)
 assert.throws(()=>validatePlan([item('T1','a100')],r),/未知/)
 assert.throws(()=>validatePlan([item('T1','a1','../secret')],r))
 assert.throws(()=>validatePlan([item('T1'),item('T1')],r),/重复/)
 assert.throws(()=>validatePlan([item('T1','a1','x',['T2'])],r))
 s.update(r.id,tx=>{tx.room.phase='work';tx.room.cards=[buildCard(r,item('T1','a1','content.md'))]})
 const base=s.get(r.id)
 const run={...next(base).job!,id:'test',startedAt:1}
 const submit=(data:unknown)=>s.update(r.id,tx=>applyTurn(s,tx,run,r.files,data))
 assert.throws(()=>submit(write('other.md','ok')),/超出/)
 assert.throws(()=>submit({message:'覆盖',action:'submit',edits:[{op:'replace',path:'content.md',content:'z',find:'line'}]}),/唯一/)
 assert.throws(()=>submit(write('content.md','line one\nline two')),/相同/)
 assert.deepEqual(s.get(r.id),base)
 const pending=submit({message:'替换',action:'submit',edits:[{op:'replace',path:'content.md',content:'final',find:'one'}]})
 assert.equal(pending.cards[0].state,'review')
 assert.equal(s.read(r.id,pending.files['content.md']),'line one\nline two')
 assert.equal(s.read(r.id,pending.cards[0].changes[0].after!),'line final\nline two')
 assert.throws(()=>s.update(r.id,tx=>applyTurn(s,tx,{...run,kind:'review'},r.files,pass)),/其他智能体独立复核/)
})
test('并发同路径基线冲突只能合入一个版本，另一个回到待办',t=>{
 const s=db(t)
 const r=create(s,{goal:'检测并行冲突'})
 function apply(kind:'work'|'review',actor:string,task:string,data:unknown){
  return s.update(r.id,tx=>applyTurn(s,tx,{id:randomUUID(),key:task,kind,actor,startedAt:Date.now(),task},r.files,data))
 }
 s.update(r.id,tx=>{tx.room.phase='work';tx.room.cards=[buildCard(r,item()),buildCard(r,item('T2','a2'))]})
 apply('work','a1','T1',write('note.md','first'))
 apply('work','a2','T2',write('note.md','second'))
 apply('review','a2','T1',pass)
 const after=apply('review','a1','T2',pass)
 assert.equal(after.cards[1].state,'todo')
 assert.equal(after.cards[1].changes.length,0)
 assert.equal(s.read(r.id,after.files['note.md']),'first')
 assert.equal(after.fileRevision,1)
 assert(s.history(r.id).some(m=>m.kind==='conflict'))
})
test('写锁防止重复调度，异常中断进入恢复决策，不能用重新规划绕过',async t=>{
 const s=db(t)
 assert.throws(()=>new Store(s.dir),/数据目录正在使用中/)
 const r=create(s,{goal:'恢复测试'})
 const run=next(r).job!
 s.update(r.id,tx=>start(tx,run))
 const e=new Engine(s,{invoke:async(_,r,run)=>({data:await mock(r,run)})})
 t.after(()=>e.shutdown())
 const paused=s.get(r.id)
 assert.equal(paused.gate?.type,'recovery')
 assert.throws(()=>e.control(r.id,{op:'replan',body:'重来'}),/确认/)
 assert.throws(()=>s.past(r.id,1))
 e.control(r.id,{op:'resolve',gate:paused.gate!.id})
 e.control(r.id,{op:'replan',body:'保留讨论'})
 assert.equal(s.past(r.id,1).cycle,1)
 assert.equal(s.get(r.id).cycle,2)
 const later=await until(s,r.id,r=>r.status!=='running')
 assert.equal(later.status,'finished')
 assert.equal(later.notices[0],'保留讨论')
})
test('审批等待和预算使用不会因时间流逝伪造验收',t=>{
 const s=db(t)
 const r=create(s,{goal:'估计'})
 assert.equal(forecast(r,Date.now()).left,'规划中')
 r.phase='work';r.cards=[buildCard(r,item()),buildCard(r,item('T2','a2','test.md',['T1']))]
 const early=forecast(r,Date.now())
 assert(early.percent===15&&early.seconds!>0)
 r.cards[0].state='review'
 assert(forecast(r,Date.now()).percent>early.percent)
 for(const c of r.cards)c.state='done'
 assert(forecast(r,Date.now()+86400000).percent<100)
 r.phase='audit'
 assert.equal(forecast(r,Date.now()).percent,95)
 r.status='waiting'
 assert.equal(forecast(r,Date.now()).seconds,undefined)
 assert.throws(()=>s.update(r.id,tx=>{tx.room=r;applyTurn(s,tx,{id:'a',key:'audit',kind:'audit',actor:'a1',startedAt:0},{},pass)}),/不完整/)
})
test('两类 CLI 解析最终回包，不接受不完整输出或失败退出，工具默认关闭',()=>{
 const id=randomUUID()
 const stream=(...rows:unknown[])=>rows.map(row=>JSON.stringify(row)).join('\n')
 const codex=stream({type:'thread.started',thread_id:id},{type:'item.completed',item:{type:'agent_message',text:'{"message":"初稿"}'}},{type:'item.completed',item:{type:'agent_message',text:'{"message":"完整"}'}},{type:'turn.completed',usage:{input_tokens:500,output_tokens:32}})
 const decoded=decode('codex',codex,'',0)
 assert.equal(decoded.thread,id)
 assert.deepEqual(decoded.data,{message:'完整'})
 assert.equal(decoded.usage?.input,500)
 const agy=stream({event:'result',result:{conversation_id:id,status:'SUCCESS',structured_output:{message:'确认'}}})
 assert.equal(decode('antigravity',agy,'',0).thread,id)
 assert.throws(()=>decode('antigravity',agy,'',1))
 assert.throws(()=>decode('codex','{}','quota',0),/额度/)
 assert.throws(()=>decode('codex','{}','401',1),/登录/)
 assert(codexRestrictions.includes('shell_tool')&&codexRestrictions.includes('hooks'))
 assert(agyRestrictions.permissions.deny.includes('command(*)'))
})
test('有时间上限与输出上限的子进程支持主动停止',async()=>{
 const run=(code:string,timeout=800,ctrl=new AbortController())=>execute({file:process.execPath,args:['-e',code],cwd:process.cwd(),timeout,signal:ctrl.signal,maxOutput:500})
 await assert.rejects(run('setInterval(()=>{},2000)',120),/超过/)
 await assert.rejects(run('console.log("f".repeat(3000))'),/上限/)
 const ctrl=new AbortController()
 const call=run('setInterval(()=>{},2000)',2000,ctrl)
 ctrl.abort()
 await assert.rejects(call,/停止/)
})
