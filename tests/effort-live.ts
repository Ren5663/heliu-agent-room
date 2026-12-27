// This test uses the real CLI credentials only after explicit opt-in.
// Always create a dedicated, empty store. Never read an existing service directory.
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {mkdirSync,mkdtempSync} from 'node:fs'
import {startServer} from '../server/http.ts'
import {teamDefault} from '../shared/types.ts'
import type {Info,Room} from '../shared/types.ts'
import {setTimeout as wait} from 'node:timers/promises'
import {randomUUID} from 'node:crypto'
if(process.env.HELIU_LIVE!=='yes')throw new Error('真实运行会使用账号额度。先构建项目，再设置 HELIU_LIVE=yes')
process.umask(0o077)
mkdirSync('.tmp',{recursive:true})
const dir=mkdtempSync('.tmp/adaptive-')
const service=await startServer({dir:resolve(dir),port:0,web:resolve('dist/web'),concurrency:1})
let key=''
const api=async(path:string,data?:unknown)=>{
  const res=await fetch(service.base+'/api/'+path,{method:data?'POST':'GET',headers:{
    Authorization:'Bearer '+key,'Content-Type':'application/json','Idempotency-Key':randomUUID()
  },body:data?JSON.stringify(data):undefined})
  if(!res.ok)throw new Error('请求 '+path+' 失败 · '+res.status)
  return res.json() as Promise<any>
}
try{
  key=(await api('session',{ticket:service.link().split('#ticket=')[1]})).key
  const {cli,sandbox}=await api('info') as Info
  assert(sandbox,'请在具备隔离验收能力的 Linux 机器运行')
  const team=teamDefault.map((m,i)=>{
    const catalog=cli[m.provider]
    const model=catalog.models?.find(m=>m.levels.includes('low')&&m.levels.includes('medium')&&m.levels.includes('high'))
    assert(catalog.signedIn&&model,'两个 CLI 均需已登录且提供 low、medium、high 档')
    return {...m,model:model.id,effort:i?'medium':'auto'}
  })
  const {id}=await api('rooms',{goal:'一个单卡的核心开发任务。请让 Codex 负责 core 类型的实现和测试，Antigravity 负责独立复核。在 ranges.mjs 导出 mergeRanges(ranges)，合并无序、可重叠或端点相接的闭区间，返回按起点升序的新数组，不能修改输入。每段是两个有限数字且起点不大于终点，无效参数抛 TypeError。用 ranges.test.mjs 编写至少 5 个独立的 node:test 用例，覆盖空数组、排序与嵌套、端点、非法输入和原数据不变。再附一份简短的 README.md。只交付这三个文件。',
    title:'合并时间区间',team,leader:'a1',options:{dispatch:'single',check:'node',maxTurns:8,maxRepairs:1,sessions:'thread',parallel:1,timeoutSec:240}})
  const settle=async()=>{
    const end=Date.now()+1200000
    while(Date.now()<end){
      const r=service.store.get(id)
      if(r.status!=='running')return r
      await wait(350)
    }
    throw new Error('真实协作超时')
  }
  console.log('隔离样例目录',dir)
  let seq=0
  const log=()=>{
    for(const m of service.store.history(id))if(m.seq>seq){
      seq=m.seq
      if(m.kind==='start')console.log(m.actor,m.body,m.request?.model??'-',m.request?.effort??'-')
      else console.log(m.actor,m.kind)
    }
  }
  log()
  service.store.events.on('change',log)
  const r:Room=await settle()
  assert.equal(r.status,'finished',r.gate?.reason)
  assert.equal(r.cards.length,1)
  assert.equal(r.cards[0].owner,'a1')
  assert.equal(r.cards[0].reviewer,'a2')
  assert(r.checks.at(-1)!.tests>=5)
  assert.deepEqual(Object.keys(r.files).sort(),['README.md','ranges.mjs','ranges.test.mjs'])
  assert(r.sessions.a1.external&&r.sessions.a2.external&&r.sessions.a1.external!==r.sessions.a2.external)
  const starts=service.store.history(id).filter(t=>t.kind==='start'&&t.request)
  assert.equal(starts[0].request?.effort,'medium')
  assert.equal(starts.find(m=>m.task&&m.actor==='a1')?.request?.effort,'high')
  assert(starts.filter(m=>m.actor==='a2').every(m=>m.request?.effort==='medium'&&!m.request?.adaptive))
  if(r.turns<r.options.maxTurns){
    await api('rooms/'+id+'/actions',{op:'message',kind:'question',body:'端点相等的两段如何处理？请给一个例子，并说明本次实际通过了多少个测试。'})
    const finished=await settle()
    assert.equal(finished.status,'finished',finished.gate?.reason)
    assert.equal(finished.latest!.a1.effort,'low')
    assert.equal(finished.sessions.a1.external,r.sessions.a1.external)
    assert.deepEqual(finished.files,r.files)
    assert.equal(finished.inbox?.[0].state,'answered')
  }
  console.log('已通过 · 测试数',r.checks.at(-1)!.tests,'总回合',service.store.get(id).turns)
}finally{await service.close()}
