import {test} from 'node:test'
import assert from 'node:assert/strict'
import {setTimeout as delay} from 'node:timers/promises'
import {Store} from '../server/store.ts'
import {tempDir} from '../server/process.ts'
import {Engine} from '../server/engine.ts'
import {leaderOf,teamDefault} from '../shared/types.ts'
import type {Run,Room} from '../shared/types.ts'
import {until} from './support.ts'
import {create,control} from '../server/flow.ts'
import {validatePlan} from '../server/validate.ts'
import {promptFor} from '../server/prompt.ts'
import type {TestContext} from 'node:test'
const card=(id='T1',owner='a1',path='summary.md')=>({id,owner,title:'工作项 '+id,brief:'完成 '+id,category:'core',reason:'适合核心开发',acceptance:'内容完整',paths:[path],deps:[]})
function single(r:Room,run:Run):unknown{
 if(run.kind==='draft')return {message:'范围简单',route:'single',tasks:[card()]}
 if(run.kind==='work')return {message:'实施',action:'submit',edits:[{op:'write',path:'summary.md',content:'version '+r.cycle}]}
 if(run.kind==='triage')return {message:'收到了',action:'apply'}
 return {message:'检查结果',decision:'pass'}
}
function fixture(t:TestContext,output:(r:Room,run:Run,prompt:string)=>unknown=single){
 const work=tempDir()
 const s=new Store(work.dir)
 const calls:Run[]=[]
 const e=new Engine(s,{backoff:2,concurrency:5,invoke:async(call,r,run)=>{
  calls.push(run)
  await delay(3)
  return {data:await output(r,run,call.prompt)}
 }})
 t.after(async()=>{await e.shutdown();s.close();work.clean()})
 return {s,e,calls}
}
const options={check:'static',parallel:4}
test('自选负责人第一个发言，小任务恰好一位作者，复核者无写权',async t=>{
 const {s,e,calls}=fixture(t)
 const {id}=e.create({goal:'修一处',leader:'a2',options})
 const r=await until(s,id,r=>r.status!=='running')
 assert.equal(r.status,'finished',r.gate?.reason)
 assert.equal(leaderOf(r).name,'Antigravity')
 assert.equal(calls[0].actor,'a2')
 assert.deepEqual(calls.map(v=>v.kind),['draft','work','review','audit'])
 assert.equal(calls.filter(j=>j.kind==='work').length,1)
 assert.equal(calls[1].actor,'a1')
 assert.equal(calls[2].actor,'a2')
 assert.equal(r.fileRevision,1)
 assert.equal(r.routing,'single')
})
test('声明小任务但同时派两张卡会被拒绝，停止前未派任何实施回合',async t=>{
 const {s,e,calls}=fixture(t,()=>({route:'single',message:'有两个任务',tasks:[card(),card('T2','a2','test.md')]}))
 const {id}=e.create({goal:'简单',options})
 const r=await until(s,id,r=>r.status!=='running')
 assert.equal(r.status,'waiting')
 assert.match(r.gate!.reason,/一张任务卡和一个执行人/)
 assert(calls.every(j=>j.kind==='draft'))
})
test('工作类型偏好、路径范围和重复项验证在服务端执行',t=>{
 const tmp=tempDir()
 const s=new Store(tmp.dir)
 t.after(()=>{s.close();tmp.clean()})
 const team=[teamDefault[0],{...teamDefault[1],avoid:['core']}]
 const r=create(s,{goal:'检查分工',team})
 assert.throws(()=>validatePlan([card('T1','a2')],r),/设置为不接手/)
 assert.throws(()=>validatePlan([card(),{...card(),id:'T2'}],r),/重复/)
 const plan=validatePlan([card('T1','a1','pkg/'),{...card('T2','a2','pkg/src/x.js'),category:'test'},card('T3','a1','other.md')],r)
 assert.deepEqual(plan[1].deps,['T1'])
 assert.deepEqual(plan[1].serialized,['T1'])
 assert.deepEqual(plan[2].deps,[])
 assert.throws(()=>create(s,{goal:'bad',team:[{...team[0],avoid:['core']},team[1]]}),/重复/)
 assert.throws(()=>create(s,{goal:'bad',leader:'bad'}),/未知的负责人/)
 const out=promptFor(s,r,{kind:'draft',actor:'a1',startedAt:1,key:'draft',id:'x'},r.team[0])
 assert.match(out,/strengths/)
 assert(out.includes('"avoid":["core"]'))
})
test('跨设备提问先由负责人转达，成员只读答复，交付后可以继续追问',async t=>{
 const {e,s,calls}=fixture(t)
 const {id}=e.create({goal:'先交付',options})
 const start=await until(s,id,r=>r.status==='finished')
 const n=calls.length
 e.control(id,{op:'message',kind:'question',to:'all',body:'最后是如何验证的？'})
 const end=await until(s,id,r=>r.status!=='running')
 assert.equal(end.status,'finished')
 assert.deepEqual(end.files,start.files)
 assert.equal(end.fileRevision,start.fileRevision)
 assert.deepEqual(calls.slice(n).map(j=>[j.kind,j.actor]),[['triage','a1'],['answer','a2']])
 assert.equal(end.inbox?.[0].state,'answered')
 assert(end.questions.every(q=>q.answer))
 assert.equal(end.finishedAt,start.finishedAt)
})
test('验收中收到关键补充，先处理需求并从已合入版本重新规划，附带资料不覆写原文件',async t=>{
 let unlock!:()=>void
 const hold=new Promise<void>(done=>{unlock=done})
 let received=''
 const {e,s,calls}=fixture(t,async(r,run,prompt)=>{
  if(run.kind==='audit'&&r.cycle===1)await hold
  if(run.kind==='triage')received=prompt
  return single(r,run)
 })
 const {id}=e.create({goal:'补充测试',options})
 await until(s,id,r=>r.active.some(j=>j.kind==='audit'))
 const before=e.control(id,{op:'message',kind:'update',target:'T1',body:'按新约束修改',files:[{path:'summary.md',content:'extra-source'}]})
 assert.equal(s.read(id,before.files['summary.md']),'version 1')
 unlock()
 const done=await until(s,id,r=>r.status!=='running')
 assert.equal(done.status,'finished',done.gate?.reason)
 assert.equal(done.cycle,2)
 assert.equal(s.read(id,done.files['summary.md']),'version 2')
 assert.equal(s.read(id,s.past(id,1).files['summary.md']),'version 1')
 assert.equal(done.inbox?.[0].state,'replanned')
 assert.match(received,/extra-source/)
 assert.equal(calls.filter(j=>j.kind==='triage').length,1)
 assert.equal(s.history(id).filter(m=>m.kind==='finish').length,1)
})
test('意见可以被说明理由后暂不采纳，控制权限可以更换组长',async t=>{
 const {e,s,calls}=fixture(t,(r,run)=>run.kind==='triage'?{message:'这项建议不适合当前范围',action:'respond'}:single(r,run))
 const {id}=e.create({goal:'建议',options})
 e.control(id,{op:'pause'})
 e.control(id,{op:'leader',actor:'a2'})
 e.control(id,{op:'profile',actor:'a1',role:'专注底层',strengths:['core'],avoid:['ui']})
 const paused=e.control(id,{op:'message',kind:'suggestion',body:'增加动效'})
 assert.equal(paused.inbox?.at(-1)?.state,'queued')
 e.control(id,{op:'resume'})
 const done=await until(s,id,r=>r.status!=='running')
 assert.equal(done.status,'finished')
 assert.equal(calls[0].actor,'a2')
 assert.equal(done.inbox?.[0].handledBy,'a2')
 assert.equal(done.inbox?.[0].state,'answered')
 assert.equal(done.notices.length,0)
})

test('补充需求需要澄清时，确认后交回组长处理再恢复计划',async t=>{
  let turn=0,applied=''
  const {s,e,calls}=fixture(t,(r,run,prompt)=>{
    if(run.kind==='triage'&&!turn++)return {action:'block',message:'请输入偏好'}
    if(run.kind==='triage')applied=prompt
    return single(r,run)
  })
  const {id}=e.create({goal:'先补充再继续',options})
  e.control(id,{op:'message',body:'按首选语言编写'})
  const held=await until(s,id,r=>r.status==='waiting')
  assert.equal(held.inbox?.[0].state,'waiting')
  e.control(id,{op:'resolve',gate:held.gate!.id,body:'选择中文'})
  const completed=await until(s,id,r=>r.status==='finished')
  assert.match(applied,/"clarification":"选择中文"/u)
  assert.equal(completed.inbox?.[0].state,'applied')
  assert.deepEqual(calls.slice(0,3).map(v=>v.kind),['triage','triage','draft'])
})

test('队列只在上一项验收后自动接续，保留已交付的快照和会话，手动任务阻断后续',async t=>{
  const prompts:string[]=[]
  const {s,e,calls}=fixture(t,(r,run,prompt)=>{
    if(r.cycle===1)prompts.push(prompt)
    return single(r,run)
  })
  const {id}=e.create({goal:'第一项',leader:'a2',options})
  e.control(id,{op:'pause'})
  const submit=(body:string,auto=false)=>e.control(id,{op:'queue',action:'add',body,auto})
  submit('内部代号青藤',true)
  assert.throws(()=>submit(' 内部代号青藤 '),/已在当前协作空间执行或排队/)
  assert.throws(()=>submit('第一项'),/已在当前协作空间执行或排队/)
  submit('暂缓任务')
  const queued=submit('队尾任务',true)
  assert.equal(queued.queue?.length,3)
  assert.equal(calls.length,0)
  e.control(id,{op:'resume'})
  const r=await until(s,id,r=>r.status==='finished')
  assert.equal(r.cycle,2)
  assert.equal(r.goal,'内部代号青藤')
  assert(prompts.every(v=>!v.includes('内部代号青藤')))
  assert.deepEqual(calls.filter(r=>r.kind==='draft').map(r=>r.actor),['a2','a2'])
  assert.equal(r.queue?.length,2)
  const prev=s.past(id,1)
  assert.equal(prev.status,'finished')
  assert.equal(r.sessions.a1.id,prev.sessions.a1.id)
  assert.equal(s.read(id,r.original['summary.md']),'version 1')
  assert.equal(s.read(id,r.files['summary.md']),'version 2')
  assert.throws(()=>e.control(id,{op:'queue',action:'start',item:r.queue![1].id}),/移到队首/)
  assert.throws(()=>e.control(id,{op:'next',body:'跳过队列'}),/排队/)
  const start=r.queue![0].id
  e.control(id,{op:'queue',action:'start',item:start})
  assert.throws(()=>e.control(id,{op:'queue',action:'start',item:start}),/移除/)
  const end=await until(s,id,r=>r.status==='finished')
  assert.equal(end.cycle,4)
  assert.equal(end.queue?.length,0)
  assert.equal(s.history(id).filter(m=>m.kind==='finish').length,4)
})
test('等待确认期间可以排队、修改、置顶、移除，取消不启动已排队工作',async t=>{
  const {s,e,calls}=fixture(t)
  const {id}=e.create({goal:'原始要求',options:{...options,askPlan:true}})
  await until(s,id,r=>r.status==='waiting')
  const add=(body:string)=>e.control(id,{op:'queue',action:'add',body,auto:true})
  add('甲')
  const second=add('乙').queue![1].id
  const cmd=(action:string,extra={})=>e.control(id,{op:'queue',action,item:second,...extra})
  cmd('first')
  cmd('mode',{auto:false})
  assert.equal(cmd('edit',{body:'改为丙'}).queue![0].body,'改为丙')
  assert.equal(cmd('remove').queue!.length,1)
  e.control(id,{op:'cancel'})
  await delay(25)
  assert.equal(calls.length,1)
  assert.equal(s.get(id).cycle,1)
  assert.throws(()=>add('丁'),/不能安排/)
})

test('三人团队两轮协商，第二轮能看到前轮异议，互不重叠的文件才允许并行',async t=>{
  let max=0
  let live=0
  const team=[...teamDefault,{...teamDefault[0],name:'资料员',id:'a3',strengths:['docs']}]
  const {s,e,calls}=fixture(t,async(r,run,prompt)=>{
    if(run.kind==='draft'){
      if(r.previousProposals?.length)assert.match(prompt,/旧方案的风险/)
      return {route:'team',message:'按文件类型拆分，先核对契约',tasks:[]}
    }
    if(run.kind==='discuss')return {message:'旧方案的风险，补充 '+run.actor}
    if(run.kind==='plan')return {message:'采纳意见',tasks:[card(),{...card('T2','a2','spec.md'),category:'test'},{...card('T3','a3','manual.md'),category:'docs'}]}
    if(run.kind==='work'){
      live++
      max=Math.max(live,max)
      await delay(45)
      live--
      return {action:'submit',message:'已交付',edits:[{op:'write',path:r.cards.find(t=>t.id===run.task)!.paths[0],content:'说明 '+run.task}]}
    }
    return {decision:'pass',message:'独立检查'}
  })
  const {id}=e.create({goal:'协商两轮',team,leader:'a2',options:{...options,discussionRounds:2}})
  const done=await until(s,id,r=>r.status!=='running')
  assert.equal(done.status,'finished',done.gate?.reason)
  assert.equal(done.previousProposals?.length,1)
  assert.deepEqual(calls.filter(r=>r.kind==='draft').map(j=>j.actor),['a2','a2'])
  assert.equal(calls.filter(r=>r.kind==='discuss').length,4)
  assert.equal(calls.findIndex(j=>j.kind==='plan'),6)
  assert.equal(max,3)
  assert.equal(done.fileRevision,3)
  assert(done.cards.every(c=>c.owner!==c.reviewer))
})

test('重新规划保留旧问题时必须等负责人先确认新范围，查阅或重试期间也不能让另一人抢答',async t=>{
  let resume!:()=>void
  const hold=new Promise<void>(finish=>{resume=finish})
  const log:string[]=[]
  const {e,s}=fixture(t,async(r,run)=>{
    log.push([r.cycle,run.kind,run.actor].join('/'))
    if(run.kind==='answer'&&r.cycle===1)await hold
    if(run.kind==='draft'&&r.cycle===2){
      if(log.filter(x=>x==='2/draft/a1').length===1)throw new Error('重试一次')
      await delay(18)
      log.push('2/leader-replied')
    }
    return single(r,run)
  })
  const {id}=e.create({goal:'过程中重拟计划',options})
  e.control(id,{op:'message',kind:'question',to:'a2',body:'旧任务的输入是什么？'})
  await until(s,id,r=>r.active.some(j=>j.kind==='answer'))
  e.control(id,{op:'replan',body:'先处理新需求'})
  resume()
  const r=await until(s,id,r=>r.status!=='running')
  assert.equal(r.status,'finished',r.gate?.reason)
  assert.deepEqual(log.filter(x=>x.startsWith('2/')).slice(0,3),['2/draft/a1','2/draft/a1','2/leader-replied'])
  assert(log.includes('2/answer/a2'))
  assert.equal(r.questions.length,1)
  assert.ok(r.questions[0].answer)
})

test('用户明确要求单人或团队时，服务端拒绝相反的派工方式，改正前禁止实施',async t=>{
  const {s,e,calls}=fixture(t,(r,run,prompt)=>{
    if(run.kind==='draft'){
      if(r.options.dispatch==='single'){
        assert.match(prompt,/用户已指定单人实施/)
        if(!r.failures.draft)return {route:'team',message:'邀请全体',tasks:[]}
      }else if(r.options.dispatch==='team'){
        assert.match(prompt,/用户指定团队协商/)
        return single(r,run)
      }
    }
    return single(r,run)
  })
  const {id}=e.create({goal:'只要一人',options:{...options,dispatch:'single'}})
  const a=await until(s,id,r=>r.status!=='running')
  assert.equal(a.status,'finished',a.gate?.reason)
  assert.deepEqual(calls.map(j=>j.kind),['draft','draft','work','review','audit'])
  const n=calls.length
  const b=e.create({goal:'要求团队讨论',options:{...options,dispatch:'team'}})
  const stop=await until(s,b.id,r=>r.status!=='running')
  assert.equal(stop.status,'waiting')
  assert.match(stop.gate!.reason,/指定团队讨论/)
  assert.deepEqual(calls.slice(n).map(j=>j.kind),['draft','draft','draft'])
  assert.throws(()=>e.create({goal:'无效模式',options:{dispatch:'everyone'}}),/分工方式/)
})

test('来回转交触发独占的负责人协调，拒绝第二次转回，之后只有被指定成员提交',async t=>{
  let steps=0
  let coordinated=false
  const {e,s,calls}=fixture(t,(r,run,prompt)=>{
    if(run.kind==='work'&&steps++<2)return {action:'handoff',to:run.actor==='a1'?'a2':'a1',message:'对方更合适'}
    if(run.kind==='mediate'){
      assert.equal(run.actor,'a1')
      assert.equal(r.active.length,1)
      assert.equal(r.cards[0].owner,'a2')
      assert.match(prompt,/转回上一个执行人/)
      coordinated=true
      return {action:'assign',to:'a1',message:'仅补充接口示例并校验边界',edits:[{op:'delete',path:'summary.md'}]}
    }
    if(run.kind==='work'){
      assert(coordinated)
      assert.match(prompt,/仅补充接口示例/)
    }
    return single(r,run)
  })
  const {id}=e.create({goal:'商定接口说明',options})
  const r=await until(s,id,v=>v.status!=='running')
  assert.equal(r.status,'finished',r.gate?.reason)
  assert.deepEqual(calls.map(j=>j.kind),['draft','work','work','mediate','work','review','audit'])
  const c=r.cards[0]
  assert.equal(c.guidance?.by,'a1')
  assert.equal(c.owner,'a1')
  assert.equal(c.reviewer,'a2')
  assert.equal(c.attempts,1)
  assert.equal(s.read(id,r.files['summary.md']),'version 1')
  assert.equal(s.history(id).filter(m=>m.kind==='submit').length,1)
})
test('相同问题不重复打扰成员，协调后仍停滞则交给用户，不会无穷消耗回合',async t=>{
  let n=0
  const {e,s,calls}=fixture(t,(r,run)=>{
    if(run.kind==='work'&&!r.notices.length)return {action:'ask',to:'a2',message:++n%2?'应该输出 JSON 吗？':'应该输出 json 吗?'}
    if(run.kind==='answer')return {message:'输出 JSON'}
    if(run.kind==='mediate')return {action:'continue',to:'',message:'按字段表输出 JSON'}
    return single(r,run)
  })
  const {id}=e.create({goal:'确认约定',options})
  const r=await until(s,id,v=>v.status!=='running')
  assert.equal(r.gate?.type,'decision')
  assert.match(r.gate!.reason,/协调后仍无法继续/)
  assert.equal(calls.filter(v=>v.kind==='mediate').length,1)
  assert.equal(r.questions.length,2)
  assert(r.questions.every(q=>q.answer))
  assert.equal(r.turns,8)
  e.control(id,{op:'resolve',gate:r.gate!.id,body:'按建议提交 JSON 示例。'})
  const done=await until(s,id,v=>v.status!=='running')
  assert.equal(done.status,'finished')
  assert.equal(done.cards[0].attempts,1)
  assert.equal(calls.filter(v=>v.kind==='mediate').length,1)
})
test('二次退回保留候选文件，负责人不能通过协调直接合入代码或跳过复核',async t=>{
  let n=0,work=0
  const {e,s,calls}=fixture(t,(r,run,prompt)=>{
    if(run.kind==='work')return {action:'submit',message:'说明已更新',edits:[{op:'write',path:'summary.md',content:'候选文本 '+(++work)}]}
    if(run.kind==='review'&&n++<2)return {decision:'revise',message:'请补充缺失的返回值 '+n}
    if(run.kind==='mediate'){
      assert.equal(r.fileRevision,0)
      assert.match(prompt,/候选文本 2/)
      assert.match(prompt,/缺失的返回值 2/)
      return {action:'continue',message:'补齐异常返回值，按实际接口验证。',decision:'pass',edits:[{op:'write',path:'other.md',content:'坏数据'}]}
    }
    return single(r,run)
  })
  const {id}=e.create({goal:'说明',options})
  const done=await until(s,id,r=>r.status!=='running')
  assert.equal(done.status,'finished',done.gate?.reason)
  assert.equal(done.cards[0].rounds,2)
  assert.equal(done.cards[0].guidance?.action,'continue')
  assert.deepEqual(calls.map(j=>j.kind),['draft','work','review','work','review','mediate','work','review','audit'])
  assert.equal(done.fileRevision,1)
  assert.deepEqual(Object.keys(done.files),['summary.md'])
  assert.equal(s.read(id,done.files['summary.md']),'候选文本 3')
})
test('协调也受用户的返工和总轮数上限约束，单一成员不能自行追加预算',async t=>{
  const {e,s,calls}=fixture(t,(r,run)=>run.kind==='review'?{decision:'revise',message:'需要修改'}:single(r,run))
  for(const o of [{maxRepairs:1},{maxTurns:6}]){
    const n=calls.length
    const {id}=e.create({goal:'限额',options:{...options,...o}})
    const r=await until(s,id,v=>v.status!=='running')
    assert.equal(r.gate?.type,o.maxRepairs?'repair':'budget')
    assert.equal(r.turns,o.maxRepairs?5:6)
    assert.equal(calls.slice(n).filter(j=>j.kind==='mediate').length,o.maxRepairs?0:1)
    assert.equal(r.fileRevision,0)
  }
})
test('复核优先选擅长该领域的人，避开明确不接手该类工作的其他成员',async t=>{
  const {s,e}=fixture(t)
  const team=[teamDefault[0],{...teamDefault[1],avoid:['core']},
    {...teamDefault[0],name:'资深复核',strengths:['test','core']},{...teamDefault[1],name:'资料',strengths:['docs']}]
  const {id}=e.create({goal:'审查',team,options})
  const done=await until(s,id,r=>r.status!=='running')
  assert.equal(done.status,'finished')
  assert.equal(done.cards[0].reviewer,'a3')
})
