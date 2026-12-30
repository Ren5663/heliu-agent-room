// The real HTTP API, SQLite store, planner and multi-session scheduler.
// Only the provider boundary is deterministic. No installed CLI or account is used.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes,randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import {startServer} from '../server/http.ts'
import {decode} from '../server/cli.ts'
import {feed} from '../server/conversation.ts'
import type {Run} from '../shared/types.ts'
import {catalogInfo,answer} from './model-fixture.ts'
import {until,webFixture} from './support.ts'

const ident=()=>randomBytes(16).toString('hex')
type Host=Awaited<ReturnType<typeof startServer>>
async function device(s:Host){
  const ticket=s.link().split('#ticket=')[1]
  const auth=await fetch(s.base+'/api/session',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({ticket})})
  assert.equal(auth.status,200)
  const {key}=await auth.json() as {key:string}
  return async(route:string,data:unknown,id=ident())=>{
    const result=await fetch(s.base+'/api/'+route,{method:'POST',headers:{
      authorization:'Bearer '+key,'content-type':'application/json','idempotency-key':id
    },body:JSON.stringify(data),signal:AbortSignal.timeout(9000)})
    return {status:result.status,value:await result.json() as {id:string;keys:string[];error?:string}}
  }
}
async function eventually(check:()=>boolean){
  const end=Date.now()+14000
  while(!check()){
    if(Date.now()>end)throw Error('等待状态变化超时')
    await delay(20)
  }
}
test('两台设备同时派工，12 次重传只有一个协作空间和一份交付。相同目标与过期批准被拦下',{timeout:35000},async t=>{
  const temp=webFixture(),calls:Run[]=[]
  let planned=0
  let go!:()=>void
  const ready=new Promise<void>(r=>{go=r})
  const server=await startServer({dir:temp.dir,web:temp.dir,info:catalogInfo(),port:0,concurrency:3,sandbox:false,
    intake:async()=>{planned++;await ready;return {data:{action:'dispatch',title:'审查接口',message:'由三位成员核对。',leader:'a2',category:'core',space:'文档核对'}}},
    invoke:async(call,r,j)=>{
      calls.push(j)
      await delay(5)
      return {data:answer(j),thread:call.session?.thread??randomUUID()}
    }})
  t.after(async()=>{go();await server.close();temp.clean()})
  const a=await device(server),b=await device(server)
  const key=ident()
  const input={op:'send',body:'请用三个 Codex 会话补充接口示例和异常参数的处理说明。',guard:true,track:true,options:{askPlan:true}}
  const batch=await Promise.all(Array.from({length:12},()=>a('assistant',input,key)))
  assert(batch.every(x=>x.status===200&&x.value.id===batch[0].value.id))
  assert.equal(feed(server.store).pending.length,1)
  assert.equal((await a('assistant',{...input,body:'别的任务'},key)).status,409)
  assert.equal((await b('assistant',input)).status,409)
  assert.deepEqual((await b('studio',{op:'received',keys:[key]})).value.keys,[])
  assert.deepEqual((await a('studio',{op:'received',keys:[key]})).value.keys,[key])
  assert.equal(server.store.list().length,0)
  go()
  await eventually(()=>server.store.list().length===1)
  const id=server.store.list()[0].id
  const room=await until(server.store,id,r=>r.status==='waiting'||r.status==='finished')
  assert.equal(room.team.length,3)
  assert(room.team.every(v=>v.provider==='codex'))
  assert.equal(calls[0].actor,room.leader)
  assert.equal(room.gate?.type,'plan')
  assert(!calls.some(j=>j.kind==='work'))
  const ok={op:'approve',room:id,cycle:room.cycle,rev:room.rev,gate:room.gate!.id}
  const race=await Promise.all([a('assistant',ok),b('assistant',ok)])
  assert.deepEqual(race.map(x=>x.status).sort(),[200,409])
  const done=await until(server.store,id,r=>r.status==='finished')
  assert.equal(planned,1)
  assert.deepEqual(Object.keys(done.files),['README.md'])
  assert.equal(calls.filter(x=>x.kind==='work').length,1)
  assert.equal(calls.filter(x=>x.kind==='report').length,1)
  assert.notEqual(calls.find(x=>x.kind==='review')?.actor,calls.find(x=>x.kind==='work')?.actor)
  assert.equal(feed(server.store).messages.filter(m=>m.kind==='delivery').length,1)
  assert.equal((await b('assistant',input)).status,409)
  assert.equal((await a('assistant',input,key)).value.id,batch[0].value.id)
  assert.equal(server.store.list().length,1)
  assert.equal(planned,1)
})

test('八个独立协作空间并发运行，禁止串用会话，重启保留全部历史和文件且不重复派单',{timeout:45000},async t=>{
  const temp=webFixture(),calls:Run[]=[],threads=new Map<string,string>()
  const active=new Set<string>()
  let high=0
  const errors:string[]=[]
  const start=()=>startServer({dir:temp.dir,web:temp.dir,info:catalogInfo(),port:0,concurrency:3,sandbox:false,
    invoke:async(call,room,j)=>{
      calls.push(j)
      const id=room.id+'/'+j.actor
      if(active.has(id))errors.push('同一会话重叠')
      active.add(id)
      high=Math.max(high,active.size)
      const thread=threads.get(id)
      if(thread!==call.session?.thread)errors.push('CLI 线程不一致')
      const token=thread??randomUUID()
      threads.set(id,token)
      await delay(14)
      active.delete(id)
      return {thread:token,data:answer(j)}
    }})
  let s=await start()
  t.after(async()=>{await s.close();temp.clean()})
  const a=await device(s),b=await device(s)
  const batch=await Promise.all(Array.from({length:8},(_,i)=>(i%2?a:b)('assistant',{
    op:'create',title:'并发任务 '+i,goal:'第 '+i+' 组核对接口示例',provider:i%2?'codex':'antigravity',count:2,
    options:{sessions:'thread'}
  })))
  assert(batch.every(x=>x.status===200))
  const ids=batch.map(v=>v.value.id)
  assert.equal(new Set(ids).size,8)
  await eventually(()=>s.store.list().every(r=>r.status==='finished'||r.status==='waiting'))
  const rows=s.store.list()
  assert.equal(rows.length,8)
  assert(rows.every(r=>r.status==='finished'))
  assert.equal(new Set(rows.map(r=>r.space?.id)).size,8)
  assert.equal(calls.filter(r=>r.kind==='work').length,8)
  assert.equal(calls.filter(r=>r.kind==='report').length,8)
  assert.equal(threads.size,16)
  assert.equal(new Set(threads.values()).size,16)
  assert.deepEqual(errors,[])
  assert(high>=2&&high<=3)
  const previous=ids.map(id=>s.store.get(id).files)
  const n=calls.length
  await s.close()
  s=await start()
  await delay(180)
  assert.equal(s.store.list().length,8)
  assert.equal(feed(s.store).messages.filter(m=>m.kind==='delivery').length,8)
  assert.deepEqual(ids.map(id=>s.store.get(id).files),previous)
  assert.equal(calls.length,n)
})

test('交付时原会话已丢失，只暂停一次。用户更新该成员后沿用已验收的文件重新汇报',{timeout:21000},async t=>{
  const temp=webFixture(),calls:Run[]=[]
  let missing='',lost=0
  const s=await startServer({dir:temp.dir,web:temp.dir,info:catalogInfo(),port:0,sandbox:false,
    invoke:async(call,_room,j)=>{
      calls.push(j)
      const thread=call.session?.thread
      if(j.kind==='report'&&thread){
        missing=thread
        lost++
        return decode('antigravity',JSON.stringify({event:'result',result:{
          status:'ERROR',conversation_id:thread,error:'conversation "'+thread+'" not found'
        }}),'',1)
      }
      return {data:answer(j),thread:thread??randomUUID()}
    }})
  t.after(async()=>{await s.close();temp.clean()})
  const a=await device(s)
  const made=await a('assistant',{op:'create',goal:'补充接口示例并检查异常处理。',title:'恢复会话',provider:'antigravity',count:2,options:{sessions:'thread'}})
  assert.equal(made.status,200)
  const id=made.value.id,path='rooms/'+id+'/actions'
  const stopped=await until(s.store,id,r=>r.status==='waiting'||!!Object.keys(r.failures).length)
  assert.equal(stopped.gate?.type,'error')
  assert(stopped.leader)
  assert.equal(stopped.gate?.actor,stopped.leader)
  assert.match(stopped.gate!.reason,/使用新会话/)
  assert(missing&&!stopped.gate!.reason.includes(missing))
  assert.deepEqual(Object.keys(stopped.files),['README.md'])
  const other=stopped.team.find(v=>v.id!==stopped.leader)!
  const swap={op:'engine',actor:stopped.leader,teamRev:stopped.teamRev??0,provider:'antigravity',model:'',keep:false}
  assert.equal((await a(path,swap)).status,200)
  assert.equal((await a(path,swap)).status,409)
  assert.equal(s.store.get(id).sessions[stopped.leader],undefined)
  assert.equal((await a(path,{op:'resolve',gate:stopped.gate!.id})).status,200)
  const done=await until(s.store,id,r=>r.status==='finished')
  assert.equal(lost,1)
  assert.equal(calls.filter(v=>v.kind==='work').length,1)
  assert.equal(calls.filter(v=>v.kind==='report').length,2)
  assert.deepEqual(done.files,stopped.files)
  assert.deepEqual(done.sessions[other.id],stopped.sessions[other.id])
  assert.equal(done.leader,stopped.leader)
  assert(done.sessions[stopped.leader].external&&done.sessions[stopped.leader].external!==missing)
  assert.equal(feed(s.store).messages.filter(m=>m.kind==='delivery').length,1)
})
