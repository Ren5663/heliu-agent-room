import {test} from 'node:test'
import assert from 'node:assert/strict'
import {setTimeout as wait} from 'node:timers/promises'
import {evidence} from '../shared/journal.ts'
import {answer,item,service,waitFor} from './studio-fixture.ts'
import {until} from './support.ts'
import {feed} from '../server/conversation.ts'

test('接待漏列真机验收时保留原句，静态通过不计入，下一期不误继承',async t=>{
  const {s,e}=service(t,{intake:async()=>({data:{action:'dispatch',title:'整理手册',space:'说明',message:'请开始',category:'docs',criteria:[]}})})
  e.assistant({op:'send',body:'整理手册。Android 真机测试下滑关闭，别动服务端。',provider:'codex',count:2})
  await waitFor(()=>s.list().length===1)
  const id=s.list()[0].id
  const r=await until(s,id,v=>v.status==='finished')
  const required=r.requirements!.find(v=>v.method==='manual')!
  assert.equal(required.body,'Android 真机测试下滑关闭')
  assert.equal(evidence(r,required).state,'verify')
  assert.ok(r.requirements?.some(v=>v.method==='boundary'&&v.body==='别动服务端'))
  assert.ok(r.limits?.includes('server/'))
  e.control(id,{op:'next',cycle:r.cycle,body:'补充文档，无需真机测试。'})
  const next=await until(s,id,v=>v.status==='finished'&&v.cycle===2)
  assert.equal(next.limits,undefined)
  assert.ok(!next.requirements?.some(v=>v.method==='manual'||v.method==='boundary'))
})
test('主 Bot 收到禁改服务端后立即撤回旧写手，独立任务仍可合入',async t=>{
  let release!:()=>void
  const late=new Promise<void>(done=>{release=done})
  const {s,e,start}=service(t,{invoke:async(_,r,j)=>{
    if(j.kind==='draft')return {data:{route:'team',message:'分工'}}
    if(j.kind==='plan')return {data:{message:'两组',tasks:[item('T1','src/server/service.ts'),item('T2','guide.md','a2')]}}
    if(j.kind==='work'&&j.task==='T1')await late
    return {data:answer(r,j)}
  }})
  t.after(release)
  const id=start({files:[{path:'src/server/service.ts',content:'必须保留的内容'}]})
  const before=await until(s,id,r=>r.active.some(v=>v.kind==='work'&&v.task==='T1'))
  try{
    e.assistant({op:'follow',kind:'update',room:id,cycle:before.cycle,body:'补充要求，不要改服务端。'})
  }finally{release()}
  const protectedRoom=s.get(id)
  assert.ok(protectedRoom.limits?.includes('src/server/'))
  assert.ok(!protectedRoom.active.some(v=>v.task==='T1'))
  assert.ok(feed(s).messages.some(m=>m.body.includes('已保护')))
  const last=await until(s,id,r=>r.status==='waiting'&&!!r.files['guide.md'])
  assert.equal(last.files['src/server/service.ts'],before.files['src/server/service.ts'])
  assert.ok(last.holds?.some(v=>v.task==='T1'))
  assert.ok(last.receipts?.some(v=>v.task==='T1'&&v.status==='cancelled'))
  assert.equal(last.cards.find(v=>v.id==='T2')?.state,'done')
})
test('不把引用、提问或建议当成停工命令，不能用文字解除禁写，范围不清时暂停',async t=>{
  const {s,e,start}=service(t,{invoke:async(_,r,j)=>{
    if(j.kind==='work')await wait(160)
    return {data:answer(r,j)}
  }})
  const id=start(),r=await until(s,id,r=>r.active.some(j=>j.kind==='work'))
  for(const [kind,body] of [['question','不要改 manual.md'],['suggestion','Do not edit manual.md'],['update','“禁止修改 manual.md” 这句是引用。']]){
    const changed=e.control(id,{op:'message',cycle:1,kind,body})
    assert.equal(changed.limits,undefined)
    assert.ok(changed.active.length)
  }
  const frozen=e.control(id,{op:'message',cycle:1,kind:'update',body:'请立即停止修改原来那套系统。'})
  assert.equal(frozen.status,'paused')
  assert.deepEqual(frozen.limits,['*'])
  e.control(id,{op:'message',cycle:1,kind:'update',body:'允许写入，继续。'})
  assert.throws(()=>e.control(id,{op:'resume'}),/保护/)
  await wait(240)
  assert.deepEqual(s.get(id).files,r.files)
})
test('初始要求中的精确路径先于模型生效，大小写和受保护目录不能绕过',async t=>{
  let executions=0
  const {s,start}=service(t,{invoke:async(_,r,j)=>{
    if(j.kind==='draft')return {data:{route:'single',message:'整理',tasks:[item('T1','Lib/readme.md')]}}
    if(j.kind==='work')executions++
    return {data:answer(r,j)}
  }})
  const id=start({goal:'整理文档。Do not modify `lib/`. 其他文件可以新增。'})
  const r=await until(s,id,r=>r.status==='waiting')
  assert.deepEqual(r.limits,['lib/'])
  assert.ok(r.holds?.some(h=>h.task==='T1'))
  assert.equal(executions,0)
})
