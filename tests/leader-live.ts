// Opt-in. Exercises actual model billing on a synthetic, public, isolated problem.
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {Store} from '../server/store.ts'
import {Engine} from '../server/engine.ts'
import {until} from './support.ts'
import {sandboxAvailable} from '../server/checks.ts'
import {leaderOf} from '../shared/types.ts'

if(process.env.HELIU_LIVE!=='yes')throw new Error('本测试会消耗真实额度，请显式设置 HELIU_LIVE=yes')
process.umask(0o077)
assert(await sandboxAvailable())
const store=new Store(resolve(process.env.HELIU_DATA||'.tmp/leader'))
const e=new Engine(store,{concurrency:2,sandbox:true})
try{
  const start=e.create({engine:'live',title:'会话时长格式化',
    goal:'这是一个边界清楚的小任务。一名开发者用一张卡即可交付，请 Leader 选择一位成员实现一个零依赖 Python 函数 format_minutes(n)，写到 duration.py。输入是 0–1439 的整数，返回两位小时和分钟组成的 HH:MM 字符串。拒绝布尔值、非整数及越界输入，抛出 ValueError。同一张卡同时在 test_duration.py 写 4 个以上独立的 unittest 测试。另一名成员只负责复核，无需写说明文档。',
    options:{check:'python',maxTurns:14,maxRepairs:2,sessions:'thread',timeoutSec:220}})
  let seq=0
  const log=()=>{
    for(const m of store.history(start.id))if(m.seq>seq){
      seq=m.seq
      console.log(new Date(m.at).toISOString().slice(11,19),m.kind,m.actor,m.task||'-',m.body.slice(0,170))
    }
  }
  log()
  store.events.on('change',log)
  const result=await until(store,start.id,r=>r.status!=='running',1500000)
  assert.equal(result.status,'finished',result.gate?.reason)
  assert.equal(result.routing,'single')
  assert.equal(result.cards.length,1)
  const writers=new Set(store.history(result.id).filter(m=>m.kind==='submit').map(m=>m.actor))
  assert.equal(writers.size,1)
  assert.equal(store.history(result.id).find(m=>m.kind==='start')?.actor,leaderOf(result).id)
  assert(result.cards[0].reviewer!==result.cards[0].owner)
  assert(result.checks.at(-1)!.tests>=4)
  const sessions=Object.values(result.sessions).map(s=>s.external)
  assert(sessions.length===2&&sessions.every(Boolean)&&new Set(sessions).size===2)
  e.control(result.id,{op:'message',kind:'question',to:leaderOf(result).id,body:'简短说明一天的最后一分钟如何表示，以及本次真实执行通过了多少条测试。不用改文件。'})
  const answered=await until(store,start.id,r=>r.status!=='running',300000)
  assert.equal(answered.status,'finished',answered.gate?.reason)
  assert.equal(answered.inbox?.[0].state,'answered')
  assert.equal(answered.sessions[leaderOf(result).id].external,result.sessions[leaderOf(result).id].external)
  assert.deepEqual(answered.files,result.files)
  console.log('OK single, one writer, separate reviewer, persisted threads, verified tests and post-delivery question',answered.turns)
}finally{await e.shutdown();store.close()}
