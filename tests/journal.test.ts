import {test} from 'node:test'
import type {TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {setTimeout as wait} from 'node:timers/promises'
import {Engine} from '../server/engine.ts'
import {tempDir} from '../server/process.ts'
import {Store} from '../server/store.ts'
import {feed} from '../server/conversation.ts'
import {info,until} from './support.ts'
import {evidence,decisions} from '../shared/journal.ts'
import {forecast} from '../shared/progress.ts'
import {summarize} from '../shared/types.ts'
import {readSpec} from '../server/journal.ts'
import type {Run,Room} from '../shared/types.ts'

export function card(id:string,owner:string,deps:string[]=[]){return {id,title:id+' 的工作',owner,deps,acceptance:'补齐内容',paths:[id+'.md'],brief:'实现 '+id,criteria:id==='T1'?['K1']:[]}}
const tasks=[card('T1','a1'),card('T2','a2'),card('T3','a1',['T1'])]
export function runOutput(r:Room,run:Run){
  if(run.kind==='draft')return {message:'分头工作',route:'team'}
  if(run.kind==='plan')return {message:'三张卡',tasks}
  if(run.kind==='work')return {message:'我完成了 '+run.task,action:'submit',edits:[{op:'write',path:run.task+'.md',content:'工作内容 '+run.task+' '+r.cycle}]}
  return {message:'按约通过',decision:'pass'}
}
function demo(t:TestContext,intercept:(r:Room,j:Run)=>unknown){
  const temp=tempDir(),s=new Store(temp.dir)
  const e=new Engine(s,{sandbox:false,capabilities:()=>info.cli,backoff:5,concurrency:3,invoke:async({signal},r,j)=>{
    await wait(j.task==='T2'?20:2,null,{signal})
    return {data:intercept(r,j)??runOutput(r,j)}
  }})
  t.after(async()=>{await e.shutdown();s.close();temp.clean()})
  const {id}=e.assistant({op:'create',goal:'编写两种文档',provider:'codex',count:2})
  return {s,e,id}
}
const pause={action:'block',message:'请选择表单颜色',scope:'task',recommendation:'蓝色'}
test('只暂停明确的局部决策及其后继，独立任务仍能完成，答复不能被二次消费',async t=>{
  const {s,e,id}=demo(t,(r,j)=>j.kind==='work'&&j.task==='T1'&&!r.answers?.length?pause:null)
  const r=await until(s,id,r=>r.status==='waiting')
  assert.equal(r.cards[1].state,'done')
  assert.equal(r.cards[2].state,'todo')
  assert.equal(r.holds?.length,1)
  const [d]=decisions(r)
  assert.deepEqual(d.blocked,['T1','T3'])
  const during=forecast({...r,status:'running'},Date.now())
  assert.equal(during.left,'部分任务等待处理')
  assert.equal(during.seconds,undefined)
  assert.equal(d.recommendation,'蓝色')
  assert.equal(feed(s).messages.filter(m=>m.gate?.id===d.id).length,1)
  assert(!JSON.stringify(summarize(r)).includes(d.id))
  const read={op:'readDecision',cycle:1,version:d.version,gate:d.id,minutes:30}
  e.control(id,read)
  assert.throws(()=>e.control(id,read),/决定已更改/)
  assert.ok(s.get(id).gate!.snoozeUntil!>Date.now())
  const cmd={op:'resolve',cycle:1,gate:d.id,body:'用蓝色'}
  e.control(id,cmd)
  assert.throws(()=>e.control(id,cmd))
  const done=await until(s,id,r=>r.status==='finished')
  assert.equal(done.answers![0].task,'T1')
  assert.equal(done.receipts?.filter(x=>x.stage==='work'&&x.task==='T2').length,1)
  assert.equal(done.receipts?.at(-1)?.status,'reported')
  assert.equal(done.receipts?.some(x=>!x.ended),false)
  assert.equal(done.fileRevision,3)
})
test('高风险或不明范围即使声称仅影响本卡，也要整体等待',async t=>{
  const {s,id}=demo(t,(_,j)=>j.kind==='work'&&j.task==='T1'?{...pause,message:'请授权公开发布'}:null)
  const r=await until(s,id,r=>r.status==='waiting')
  assert.equal(r.holds,undefined)
  assert.equal(r.active.length,0)
  assert.equal(r.fileRevision,0)
  assert.equal(r.gate?.recommendation,'蓝色')
})
test('静态复核不能替代真机证据，变更版本会让旧证据失效',async t=>{
  const {s,e,id}=demo(t,()=>null)
  const r=await until(s,id,r=>r.status==='finished')
  const action={op:'criterion',cycle:1,version:r.specVersion,revision:r.fileRevision,action:'save',body:'Android 真机测试',method:'review',tasks:['T1']}
  const changed=e.control(id,action)
  assert.throws(()=>e.control(id,action))
  const req=changed.requirements!.at(-1)!
  assert.equal(req.method,'manual')
  assert.equal(evidence(changed,req).state,'verify')
  const verified=e.control(id,{...action,id:req.id,action:'confirm',version:changed.specVersion,text:'用户录入的测试结果'})
  const recorded=verified.requirements!.at(-1)!
  assert.equal(evidence(verified,recorded).state,'confirmed')
  verified.files['T1.md']='changed'
  assert.equal(evidence(verified,recorded).state,'stale')
  assert.equal(readSpec([{body:'真机测试',method:'review'}])![0].method,'manual')
  assert.equal(readSpec([{body:'不得触动服务端',method:'test'}])![0].method,'boundary')
})
