import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Engine} from '../server/engine.ts'
import {Store} from '../server/store.ts'
import {tempDir} from '../server/process.ts'
import {parseRead} from '../server/material.ts'
import {until} from './support.ts'

test('组长、实施、复核、终审都能精准查阅群内长文件，只有执行者能提交',async t=>{
  const tmp=tempDir()
  const s=new Store(tmp.dir)
  const p='src/log.txt'
  const text='0123456789\n'.repeat(4500)+'目标 HELLO\n末尾\n'
  const checked=new Set<string>()
  const e=new Engine(s,{concurrency:3,backoff:2,invoke:async(call,r,run)=>{
    const reply=(v:object)=>({data:{...v,message:'查证材料'}})
    if(!r.lookups?.[run.key]){
      return reply({[run.kind==='draft'?'route':run.kind==='work'?'action':'decision']:'inspect',
        read:[run.kind==='draft'?'?目标':p+':4501-4501']})
    }
    const read=JSON.parse(call.prompt.split('协作数据：\n').at(-1)!)
    checked.add(run.kind)
    const target=run.kind==='draft'||run.kind==='work'?'目标 HELLO':'目标 OK'
    assert.ok(!JSON.stringify(read.files.included).includes(target))
    assert.ok(JSON.stringify(read.requestedMaterial).includes(target))
    if(run.kind==='draft')return reply({route:'single',tasks:[{id:'T1',owner:'a1',title:'修订',brief:'修订一行',paths:[p],deps:[],acceptance:'仅改一行'}]})
    if(run.kind==='work')return reply({action:'submit',edits:[{path:p,op:'replace',find:'目标 HELLO',content:'目标 OK'}]})
    if(run.kind==='review')assert.match(read.candidateChanges[0].patch,/-目标 HELLO\n\+目标 OK/)
    return reply({decision:'pass'})
  }})
  t.after(async()=>{await e.shutdown();s.close();tmp.clean()})
  const r=e.create({goal:'替换指定行',files:[{path:p,content:text}],options:{check:'static'}})
  const final=await until(s,r.id,r=>r.status!=='running')
  assert.equal(final.status,'finished',final.gate?.reason)
  assert.deepEqual([...checked],['draft','work','review','audit'])
  assert.equal(s.read(r.id,final.files[p]),text.replace('HELLO','OK'))
  assert.equal(final.fileRevision,1)
  assert.equal(s.history(r.id).filter(m=>m.kind==='submit').length,1)
  assert.deepEqual(final.lookups,{})
})
test('查阅语法拒绝主机路径、目录穿越、不存在的文件和越界行段',()=>{
  const f={'doc.md':'content'}
  for(const q of ['../../data','/etc/hosts','?.'.repeat(220),'?','doc.md:0','doc.md:10-1','doc.md:1-401','doc.txt']){
    assert.throws(()=>parseRead(q,f))
  }
  assert.deepEqual(parseRead('?x.*',f),{kind:'find',term:'x.*'})
  assert.deepEqual(parseRead('doc.md:2-5',f),{kind:'file',path:'doc.md',start:2,end:5})
})
