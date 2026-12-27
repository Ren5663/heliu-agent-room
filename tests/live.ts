// Explicit opt-in, consumes the CLIs' real quotas. No user repo, prior chat or environment keys.
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Engine } from '../server/engine.ts'
import { Store } from '../server/store.ts'
import { probe } from '../server/cli.ts'
import { sandboxAvailable } from '../server/checks.ts'
import assert from 'node:assert/strict'
import { teamDefault } from '../shared/types.ts'

if(process.env.HELIU_LIVE!=='yes')throw new Error('本测试会消耗真实额度，请显式设置 HELIU_LIVE=yes')
process.umask(0o077)
for(const m of teamDefault)assert.equal((await probe(m.provider)).signedIn,true,m.name+' 未登录')
assert(await sandboxAvailable(),'需要 Linux bubblewrap 隔离环境')
const path=resolve(process.env.HELIU_DATA||'.tmp/live')
const store=new Store(path)
const engine=new Engine(store,{concurrency:2})
const sample=engine.create({
  engine:'live',title:'会议室预约冲突检测',
  goal:'请共同交付一个零依赖的 Node.js 会议室预约冲突检测小工具。分成 3 张任务卡，Codex 在 booking.mjs 中导出 overlaps(a,b)，Antigravity 在 booking.test.mjs 用 node:test 写至少 6 条独立用例，最后补一个简短的中文 README.md。时间用同一天的整数分钟，开始含、结束不含，0 ≤ start < end ≤ 1440。预约用 {room,start,end}，room 为非空字符串。两条合法预约仅在相同会议室且有实际重叠时返回 true，首尾相接不冲突。输入不合法统一抛 TypeError。请测试方在首次执行自己的卡时通过 ask 向实现方确认边界用例，收到答复后再交测试；很好地展示一次成员之间的问答即可。每张卡做好后由另一人复核，最后跑测试并归纳结果。不要请求联网、修改已有项目或安装依赖。',
  options:{maxTurns:22,maxRepairs:2,parallel:2,check:'node',timeoutSec:210}
})
let seq=0
const watch=()=>{
  for(const m of store.history(sample.id)) if(m.seq>seq) {
    seq=m.seq
    console.log(new Date(m.at).toISOString().slice(11,19),m.kind,m.actor,m.task||'-',m.body.slice(0,280))
  }
}
console.log('Room',sample.id)
store.events.on('change',watch)
watch()
try{
  while(store.get(sample.id).status==='running')await delay(500)
  const r=store.get(sample.id)
  console.log('Result',r.status,r.checks.map(x=>({pass:x.passed,tests:x.tests})),r.turns,r.usage)
  assert.equal(r.status,'finished',r.gate?.reason)
  assert(r.team.every(a=>r.usage[a.id]?.turns>0))
  assert(r.cards.every(c=>c.reviewer!==c.owner&&c.verdict&&c.state==='done'))
  assert(r.checks.at(-1)!.passed && r.checks.at(-1)!.tests>=6)
  assert(Object.hasOwn(r.files,'booking.mjs'))
  assert(Object.hasOwn(r.files,'booking.test.mjs'))
  assert(r.questions.some(q=>q.from!=='user'&&q.answer))
}finally{
  await engine.shutdown()
  store.close()
}
