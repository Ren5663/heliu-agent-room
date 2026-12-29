import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:net'
import {once} from 'node:events'
import {randomBytes} from 'node:crypto'
import {networkInterfaces} from 'node:os'
import {service,waitFor} from './studio-fixture.ts'
import {info,until} from './support.ts'
import {Inspections} from '../server/inspections.ts'
import {tailAddress} from '../server/devices.ts'
import {tempDir} from '../server/process.ts'
import {startServer} from '../server/http.ts'
import {createIdentity,material} from '../clients/desktop/identity.ts'
import {transmit} from '../clients/desktop/transport.ts'
import type {Offer} from '../shared/studio.ts'

const options={agent:{provider:'codex',model:''},confirm:true}
const privatePeer={host:[100,65,3,4].join('.'),port:4000,pin:Array(32).fill('AA').join(':')}
test('单次派检回执丢失，重连只查状态，不补投文本，不泄露邻近会话和授权码',async t=>{
  const source=service(t)
  let called=0
  const target=service(t,{intake:async call=>{
    called++
    assert.equal(call.kind,'answer')
    assert.equal(call.session,undefined)
    assert.ok(!call.prompt.includes('不得发给远端'))
    assert.ok(call.prompt.includes('对外内容'))
    return {data:{message:'检查了这份文档。'}}}})
  const receiver=new Inspections(target.e)
  const sender=new Inspections(source.e,async(_t,key,body)=>{
    const reply=receiver.receive(key,privatePeer.host,body)
    if(body.action==='start')throw new Error('lost')
    return reply
  })
  t.after(()=>{sender.close();receiver.close()})
  const id=source.start({goal:'不得发给远端',files:[{path:'input.md',content:'对外内容'},{path:'internal.txt',content:'不得发给远端'}]})
  const room=await until(source.s,id,r=>r.status==='finished')
  const grant=receiver.allow(options,privatePeer)
  assert.match(grant.code,/^HD1-/)
  const remote=await sender.preview({code:grant.code})
  const task={job:remote.id,identity:remote.identity,confirm:true,room:id,cycle:1,question:'只核对文字',revision:room.fileRevision,paths:['input.md']}
  await assert.rejects(sender.dispatch({...task,confirm:false}),/核对/)
  await assert.rejects(sender.dispatch({...task,revision:-1}),/版本/)
  await sender.dispatch(task)
  await waitFor(()=>receiver.list().records[0]?.state==='done')
  assert.equal(sender.list().records[0].state,'waiting')
  assert.equal(called,1)
  const pending=sender.list().records[0]
  assert.equal(Object.keys(pending.files).length,1)
  await sender.dispatch(task)
  assert.equal(called,1)
  const rec=sender.list().records[0]
  assert.equal(rec.report,'检查了这份文档。')
  assert.equal(receiver.list().records.length,1)
  assert(!JSON.stringify(target.s.db.prepare('SELECT data FROM studio').all()).includes(grant.code))
  assert(!JSON.stringify(target.s.db.prepare('SELECT data FROM studio').all()).includes('不得发给远端'))
  assert.equal(target.s.list().length,0)
  assert.equal(source.s.get(id).fileRevision,room.fileRevision)
})
test('授权只绑定发起地址，撤销后立即失效，检查意见可用新的只读码取回',async t=>{
  let calls=0
  const source=service(t),target=service(t,{intake:async()=>{calls++;return {data:{message:'仅文本检查'}}}})
  const receiver=new Inspections(target.e)
  let token=''
  const sender=new Inspections(source.e,async(_t,key,body)=>{
    token=key
    const response=receiver.receive(key,privatePeer.host,body)
    if(body.action==='start')throw new Error()
    return response
  })
  const g=receiver.allow(options,privatePeer)
  const remote=await sender.preview({code:g.code})
  assert.throws(()=>receiver.receive(token,[100,65,3,5].join('.'),{action:'hello'}),/未授权/)
  const id=source.start(),room=await until(source.s,id,r=>r.status==='finished')
  await sender.dispatch({room:id,revision:room.fileRevision,cycle:room.cycle,job:remote.id,identity:remote.identity,confirm:true,paths:['manual.md'],question:'复核文档'})
  await waitFor(()=>receiver.list().records[0].state==='done')
  receiver.revoke(g)
  assert.throws(()=>receiver.receive(token,privatePeer.host,{action:'status',job:remote.id}),/未授权/)
  const newCode=receiver.allow({...receiver.list().records[0]},privatePeer)
  const prior=await sender.preview({code:newCode.code})
  assert.equal(prior.previous,sender.list().records[0].id)
  const repeated=receiver.receive(token,privatePeer.host,{action:'start',job:remote.id})
  assert.equal(Reflect.get(repeated,'state'),'done')
  assert.equal(calls,1)
  await sender.refresh(sender.list().records[0])
  assert.equal(sender.list().records[0].state,'done')
  sender.close();receiver.close()
})
test('两台隔离主机通过实际 Tailscale 地址固定证书，只接受单次只读授权',{skip:!networkInterfaces().tailscale0},async t=>{
  let calls=0
  const temp=tempDir()
  const host=tailAddress()
  const remote=await startServer({dir:temp.dir,web:'',desktop:true,port:0,info,intake:async()=>{
    calls++
    return {data:{message:'仅检查了提供的文字'}}}})
  t.after(async()=>{await remote.close();temp.clean()})
  const admin=remote.desktop!
  const reserve=createServer()
  reserve.listen({host,port:0,exclusive:true})
  await once(reserve,'listening')
  const {port}=reserve.address() as {port:number}
  reserve.close()
  await once(reserve,'close')
  await admin.attach(host,port,material(await createIdentity(host),host))
  const local={port:Number(new URL(remote.base).port),master:admin.master}
  const packet=await transmit(local,local.master,{path:'studio',key:randomBytes(16).toString('hex'),body:JSON.stringify({op:'inspection',action:'allow',...options})})
  assert.equal(packet.status,200)
  const grant=JSON.parse(packet.data.toString())
  const {s,e,start}=service(t)
  const requester=new Inspections(e)
  t.after(()=>requester.close())
  const target:Offer=await requester.preview(grant)
  const id=start(),r=await until(s,id,r=>r.status==='finished')
  await requester.dispatch({job:target.id,room:id,identity:target.identity,cycle:r.cycle,revision:r.fileRevision,confirm:true,paths:['manual.md'],question:'只读检查'})
  await requester.refresh(requester.list().records[0])
  assert.equal(requester.list().records[0].state,'done')
  assert.equal(calls,1)
  await admin.detach()
  await assert.rejects(requester.preview(grant))
})
