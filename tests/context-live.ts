// Opt-in test. Uses both real CLI accounts on a generated file with no real-world data.
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {resolve} from 'node:path'
import {Store} from '../server/store.ts'
import {Engine} from '../server/engine.ts'
import {until} from './support.ts'

if(process.env.HELIU_LIVE!=='yes')throw new Error('此测试使用真实模型额度，需设置 HELIU_LIVE=yes')
process.umask(0o077)
const s=new Store(resolve('.tmp/context-live'))
const engine=new Engine(s,{concurrency:1})
try{
  const label=randomBytes(5).toString('hex').toUpperCase()
  const marker='FIELD-'+label+' = draft'
  const original=Array.from({length:620},(_,i)=>i===602?marker:'='.repeat(72)).join('\n')+'\n'
  assert(original.indexOf(marker)>36000)
  const result=engine.create({engine:'live',leader:'a2',title:'长文件按行校对',
    files:[{path:'records.txt',content:original}],
    goal:'一个很小的文件校对任务。Leader 是 Antigravity，请直接按单卡 T1 指派给 Codex，仅修改 records.txt 第 603 行。原行包含唯一的 FIELD-编号。请实施者在工作回合先用 action=inspect，read 填 ["records.txt:603-603"] 阅读该行，再用 replace 精确把这行改为 FIELD-原编号 = ready-原编号（原编号是文件中 FIELD- 后的实际大写字母数字串，不含空格）。行号从 1 开始。所有别的行、结尾换行和顺序都必须逐字不变。复核者同样可以按行核对结果。无需额外文件或者程序测试。',
    options:{check:'static',maxTurns:10,parallel:1,maxRepairs:1,sessions:'thread',timeoutSec:180}})
  let seq=0
  s.events.on('change',()=>{
    for(const m of s.history(result.id))if(m.seq>seq){
      seq=m.seq
      console.log(new Date(m.at).toISOString().slice(11,19),m.kind,m.actor,m.task??'',m.body.slice(0,120))
    }
  })
  const end=await until(s,result.id,r=>r.status!=='running',1900000)
  assert.equal(end.status,'finished',end.gate?.reason)
  assert.equal(end.cards.length,1)
  assert.equal(end.cards[0].owner,'a1')
  assert.equal(s.history(end.id).find(m=>m.kind==='start')?.actor,'a2')
  assert.ok(s.history(end.id).some(m=>m.kind==='system'&&m.body.includes('查阅群内资料')))
  assert.equal(s.read(end.id,end.files['records.txt']),original.replace(marker,'FIELD-'+label+' = ready-'+label))
  assert.equal(s.read(end.id,end.original['records.txt']),original)
  console.log('PASS',end.turns,'turns, confirmed exact match of the full document')
}finally{await engine.shutdown();s.close()}
