import {test} from 'node:test'
import assert from 'node:assert/strict'
import {service,waitFor} from './studio-fixture.ts'
import {advancePrograms,changeProgram,listPrograms,readProgram,watchPrograms} from '../server/programs.ts'
import {getLocal,setLocal} from '../server/library.ts'
import {feed} from '../server/conversation.ts'
import {until} from './support.ts'

const nodes=[{title:'接口',goal:'写接口',checklist:'接口正确',shared:['api.md']},
  {title:'客户端',goal:'实现客户端',checklist:'实现正确',inputs:[{from:'P1',paths:['manual.md']}]},
  {title:'手册',goal:'独立用户手册',checklist:'实现正确'}]
const base={action:'save',mode:'project',title:'联动试验',goal:'总目标',nodes,provider:'codex',count:2,
  files:[{path:'api.md',content:'仅接口读取'},{path:'secret-less.md',content:'无关资料'}]}
const compare={...base,mode:'compare',checklist:'交付可用',nodes:[{title:'方案甲',goal:'原生'},{title:'方案乙',goal:'网页'}]}
test('总目标先确认投料，独立下游不等候，接力只取指定路径，版本变化仅重验相关分支',async t=>{
  const {s,e}=service(t)
  const unwatch=watchPrograms(e)
  t.after(unwatch)
  const run=(data:Record<string,unknown>)=>s.atomic(()=>changeProgram(e,data))
  const draft=run(base)
  const current=()=>readProgram(s,draft)
  assert.equal(s.list().length,0)
  assert.throws(()=>run({action:'start',...draft}),/确认/)
  run({...draft,action:'start',confirm:true})
  const first=current().program
  assert.equal(s.list().length,2)
  assert.ok(first.nodes[0].room&&first.nodes[2].room&&!first.nodes[1].room)
  assert.deepEqual(Object.keys(s.get(first.nodes[0].room).files),['api.md'])
  assert.deepEqual(s.get(first.nodes[2].room).files,{})
  await waitFor(()=>current().program.status==='complete')
  const {program,done,total}=current()
  assert.equal(done,2)
  assert.equal(total,2)
  const [up,down,independent]=program.nodes
  const room=s.get(down.room!)
  assert.deepEqual(Object.keys(room.original),['manual.md'])
  assert.equal(room.original['manual.md'],s.get(up.room!).files['manual.md'])
  assert.equal(feed(s).messages.filter(m=>m.program&&m.kind==='delivery').length,1)
  s.update(up.room!,tx=>{tx.room.files['other.md']=s.put(up.room!,'新文件');tx.room.fileRevision++})
  advancePrograms(e)
  assert.equal(current().program.status,'complete')
  s.update(up.room!,tx=>{tx.room.files['manual.md']=s.put(up.room!,'指定产物变化');tx.room.fileRevision++})
  advancePrograms(e)
  const stale=current().program
  assert.ok(stale.nodes[1].stale&&!stale.nodes[2].stale)
  assert.equal(current().done,0)
  assert.throws(()=>run({...program,action:'rebuild',confirm:true,node:'P2',room:room.id,roomRev:room.rev}),/更新/)
  run({...stale,action:'rebuild',confirm:true,node:'P2',room:room.id,roomRev:room.rev})
  assert.equal(current().program.nodes[2].room,independent.room)
  assert.equal(current().program.nodes[1].history?.[0],room.id)
  assert.equal(s.get(room.id).files['manual.md'],room.files['manual.md'])
})
test('对比固定基线和预算，必须核对结果版本，选中后只复用获选文件',async t=>{
  const {s,e}=service(t)
  const run=(d:Record<string,unknown>)=>s.atomic(()=>changeProgram(e,d))
  const p=run(compare)
  run({...p,action:'start',confirm:true})
  const current=()=>readProgram(s,p)
  const [a,b]=current().program.nodes.map(n=>s.get(n.room!))
  assert.deepEqual(a.original,b.original)
  assert.deepEqual(a.options,b.options)
  await until(s,a.id,v=>v.status==='finished')
  await until(s,b.id,v=>v.status==='finished')
  advancePrograms(e)
  const v=current(),first=v.results[0]
  assert.equal(v.program.status,'complete')
  const choice={...v.program,action:'choose',confirm:true,room:first.room,node:first.node,roomRev:first.rev,cycle:1,revision:first.revision,goal:'只使用选中方案'}
  assert.throws(()=>run({...choice,revision:0}),/已变化/)
  run(choice)
  const winner=current().program.winner!
  assert.equal(winner.room,a.id)
  assert.deepEqual(s.get(winner.next).original,s.get(a.id).files)
  assert.equal(s.get(b.id).status,'finished')
  assert.throws(()=>run(choice),/更新/)
})
test('主 Bot 只能提议已知文件和前置组，不能从模型参数开启调用或提升预算',async t=>{
  const {s,e}=service(t,{intake:async call=>{
    assert.equal(call.kind,'outline')
    return {data:{...base,options:{maxTurns:200},confirm:true,action:'start',space:'unknown'}}
  }})
  const run=(d:Record<string,unknown>)=>s.atomic(()=>changeProgram(e,d))
  assert.throws(()=>run({...base,nodes:[nodes[1],nodes[0]]}),/前|依赖/)
  assert.throws(()=>run({...base,nodes:[{...nodes[0],shared:['unapproved']},nodes[2]]}),/输入/)
  e.assistant({op:'send',body:'写一套说明',files:base.files,provider:'codex',structure:'project'})
  await waitFor(()=>listPrograms(s).length===1)
  const p=readProgram(s,listPrograms(s)[0]).program
  assert.equal(p.status,'draft')
  assert.equal(p.options.maxTurns,48)
  assert.equal(feed(s).messages.at(-1)?.program,p.id)
  assert.equal(s.list().length,0)
  assert.equal(getLocal(s,'program:'+p.id,false),false)
  run({...p,action:'start',confirm:true})
  s.atomic(()=>setLocal(s,'program:'+p.id,undefined))
  const [one]=readProgram(s,p).program.nodes
  await until(s,one.room!,x=>x.status==='finished')
  advancePrograms(e)
  assert.equal(s.list().length,2)
  assert.equal(readProgram(s,p).permitted,false)
})

test('对比按完整方案计数，原群开启新一期后仍可选择锁定版本',async t=>{
  const {e,s}=service(t)
  const run=(d:Record<string,unknown>)=>s.atomic(()=>changeProgram(e,d))
  const p=run({...compare,checklist:[{body:'检查图标',method:'manual'},{body:'检查字体',method:'manual'}]})
  run({...p,action:'start',confirm:true})
  const current=()=>readProgram(s,p)
  const [a,b]=current().program.nodes.map(n=>n.room!)
  const one=await until(s,a,r=>r.status==='finished')
  await until(s,b,r=>r.status==='finished')
  function approve(id:string,key:string){
    const r=s.get(id)
    e.control(id,{op:'criterion',action:'confirm',id:key,revision:r.fileRevision,version:r.specVersion,cycle:r.cycle,text:'本人检查完成'})
  }
  approve(a,'K1');approve(b,'K2')
  assert.equal(current().done,0)
  approve(a,'K2')
  advancePrograms(e)
  assert.equal(current().done,1)
  e.control(a,{op:'next',body:'该方案已另作他用'})
  const next=await until(s,a,r=>r.cycle===2&&r.status==='finished')
  assert.notEqual(one.files['manual.md'],next.files['manual.md'])
  advancePrograms(e)
  const v=current(),first=v.results[0]
  assert.equal(first.historical,true)
  assert.equal(first.cycle,1)
  run({...v.program,action:'choose',confirm:true,room:a,node:first.node,roomRev:first.rev,cycle:first.cycle,revision:first.revision,goal:'沿用第一版'})
  const chosen=current().program.winner!
  assert.deepEqual(s.get(chosen.next).original,one.files)
  assert.equal(s.get(b).cycle,1)
})
test('上游交付又开始新一期，恢复原验收清单，指定文件变化后只重建有关组',async t=>{
  const {s,e}=service(t)
  t.after(watchPrograms(e))
  const run=(d:Record<string,unknown>)=>s.atomic(()=>changeProgram(e,d))
  const p=run(base)
  const current=()=>readProgram(s,p)
  run({...p,action:'start',confirm:true})
  await waitFor(()=>current().program.status==='complete')
  const [u,d,h]=current().program.nodes
  e.control(u.room!,{op:'next',body:'在原文上补充一段说明'})
  await until(s,u.room!,r=>r.status==='finished'&&r.cycle===2)
  assert.equal(s.get(u.room!).requirements?.[0].body,'接口正确')
  await waitFor(()=>!!current().program.nodes[1].stale)
  const room=s.get(d.room!)
  run({...current().program,action:'rebuild',node:d.id,room:d.room,roomRev:room.rev,confirm:true})
  await waitFor(()=>current().program.status==='complete')
  const view=current().program
  assert.equal(view.nodes[1].sources?.[0].cycle,2)
  assert.equal(view.nodes[2].room,h.room)
  assert.equal(s.list().length,4)
})
