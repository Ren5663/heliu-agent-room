import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {writeFileSync,readFileSync,existsSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {unzipSync,strFromU8} from 'fflate'
import {Store} from '../server/store.ts'
import {tempDir} from '../server/process.ts'
import {verify,sandboxAvailable} from '../server/checks.ts'
import {create} from '../server/flow.ts'
import {makePatch,bundle,download,publicRoom,report} from '../server/export.ts'
import {safePath,safeContent,manifestGuard,member} from '../server/validate.ts'
import {gitInput} from '../server/git.ts'
import { testEvidence, type CheckMode } from '../shared/types.ts'
const ready=await sandboxAvailable()
function fixture(t:{after:(cb:()=>void)=>void},check:CheckMode='auto'){
  const tmp=tempDir()
  const s=new Store(tmp.dir)
  t.after(()=>{s.close();tmp.clean()})
  const r=create(s,{goal:'验证',options:{check}})
  const edit=(p:string,v:string)=>{r.files[p]=s.put(r.id,v);r.fileRevision++}
  return {s,r,edit,dir:tmp.dir,run:()=>verify(s,r,{timeout:12000,signal:new AbortController().signal})}
}
test('机制校验拒绝越界、隐藏配置、碰撞和凭据',()=>{
 for(const path of ['.git/config','./a','/tmp/f','x/../f','..','C:/dev','__proto__','constructor','ab\\c','node_modules/x','bad/foo.','a/con.txt','nul','a/.env.dev','x\\y','a//b','inject\nq','foo\u202e.txt','a.key','.ssh/history','.claude/x','.codex/rules','x/.config/abc','.github/workflows/test.yml'])assert.throws(()=>safePath(path),path)
 for(const path of ['a/test.ts','folder-8/doc.md','项目 概况.md'])assert.equal(safePath(path),path)
 assert.throws(()=>safeContent('a\0b'))
 assert.throws(()=>safeContent('sk-'+'1'.repeat(40)))
 assert.throws(()=>safeContent('------'+'BEGIN RSA PRIVATE KEY-----'))
 assert.throws(()=>safeContent('汉'.repeat(200000)))
 assert.throws(()=>manifestGuard({'d/a':'h','d/A':'h'},()=>1),/大小写/)
 assert.throws(()=>manifestGuard({'a/b':'h','A':'h'},()=>1),/文件名/)
 assert.throws(()=>member({name:'a',role:'管理',provider:'codex',model:'--flag'},0))
})
test('不同房间不能通过版本号读取内容，输出不泄露进程和 CLI 会话 ID',t=>{
 const {s,r,edit}=fixture(t)
 edit('notes.md','some private content')
 const other=create(s,{goal:'other'})
 assert.throws(()=>s.read(other.id,r.files['notes.md']))
 r.sessions={a1:{id:'room-id',started:1,provider:'codex',external:'my-thread'}}
 r.active=[{id:'x',key:'x',kind:'work',actor:'a1',startedAt:3,pid:100}]
 assert(!publicRoom(r).active[0].pid)
 assert(!String(download(s,r,'json').data).includes('my-thread'))
 assert.equal(r.sessions.a1.external,'my-thread')
 assert.equal(r.active[0].pid,100)
})
test('静态检查明确标记无程序验证，不能用无变更或删除测试冒充通过',async t=>{
 const {s,r,edit,run}=fixture(t)
 assert.equal((await run()).passed,false)
 edit('guide.md','说明')
 assert.match((await run()).log,/未运行程序测试/)
 r.original['x.test.js']=s.put(r.id,'// initial')
 assert.equal((await run()).passed,false)
 delete r.original['x.test.js']
 r.checks.push({...await run(),name:'Python',passed:false})
 assert.equal((await run()).passed,false)
})
test('Node.js 测试实际执行，空文件、跳过全部、零用例和失败不能验收',{skip:!ready},async t=>{
 const {edit,run}=fixture(t,'node')
 edit('x.mjs','export const a=1')
 assert.equal((await run()).passed,false)
 edit('x.test.mjs','// 空文件')
 const empty=await run()
 assert(!empty.passed&&empty.tests===0,empty.log)
 edit('x.test.mjs',"import test from 'node:test'; test.skip('skip',()=>{})")
 assert(!(await run()).passed)
 edit('x.test.mjs',"import test from 'node:test'; test('fail',()=>{throw Error('failing-test')})")
 const bad=await run()
 assert(!bad.passed);assert.match(bad.log,/failing-test/)
 edit('x.test.mjs',"import test from 'node:test'; test('one',()=>{}); test('two',()=>{})")
 edit('empty.test.mjs','// no assertions here')
 const ok=await run()
 assert(ok.passed,ok.log)
 assert.equal(ok.tests,2)
})
test('在隔离区运行 Python 与 Node，工作区只读、看不到宿主 HOME 和服务文件',{skip:!ready},async t=>{
 const {edit,run}=fixture(t)
 edit('calc.py','def add(a,b):return a+b')
 edit('sub/test_add.py',`import unittest,os
from calc import add
class TestAdd(unittest.TestCase):
    def test_core(self):
        self.assertEqual(add(1,2),3)
    def test_host_is_hidden(self):
        self.assertEqual(os.environ.get("HOME"),"/tmp")
        self.assertFalse(os.path.exists("/root"))
        self.assertFalse(os.path.exists("/etc/shadow"))
        self.assertFalse(os.path.exists("/run"))
        self.assertFalse(os.path.exists("/home"))
        with self.assertRaises(OSError):
            with open("calc.py","w") as f: f.write("modified")
    @unittest.skip("intentionally skipped")
    def test_skipped(self): pass
`)
 edit('math.test.mjs',`import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
test('no external network',()=>assert.equal(Object.values(os.networkInterfaces()).flat().filter(a=>!a.internal).length,0))`)
 const ok=await run()
 assert(ok.passed,ok.log)
 assert.equal(ok.tests,3)
 assert.equal(ok.name,'Node.js + Python')
 edit('sub/test_add.py','import unittest')
 assert(!(await run()).passed)
})
test('Git 取样只读 HEAD，补丁和 ZIP 可恢复实际文件',t=>{
 const {dir,s,r,edit}=fixture(t)
 const cwd=join(dir,'repo')
 mkdirSync(cwd)
 const git=(...args:string[])=>execFileSync('git',args,{cwd,env:{PATH:'/usr/bin:/bin',HOME:dir,GIT_CONFIG_NOSYSTEM:'1'},encoding:'utf8'})
 git('init','--quiet')
 writeFileSync(join(cwd,'hello world.txt'),'before\nline2\n')
 writeFileSync(join(cwd,'old.md'),'old')
 writeFileSync(join(cwd,'.env.local'),'test')
 git('add','.')
 git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','--quiet','-m','fixture')
 writeFileSync(join(cwd,'old.md'),'dirty')
 const head=gitInput(cwd)
 assert.equal(head.files.find(f=>f.path==='old.md')!.content,'old')
 assert.equal(head.files.length,2)
 assert.equal(readFileSync(join(cwd,'old.md'),'utf8'),'dirty')
 writeFileSync(join(cwd,'old.md'),'old')
 for(const f of head.files)edit(f.path,f.content)
 r.original={...r.files}
 delete r.files['old.md']
 edit('hello world.txt','after\nline2\n')
 edit('说明.md','说明正文\n')
 const patch=makePatch(s,r)
 writeFileSync(join(dir,'file.patch'),patch)
 git('apply','--check',join(dir,'file.patch'))
 git('apply',join(dir,'file.patch'))
 assert(!existsSync(join(cwd,'old.md')))
 const archive=unzipSync(bundle(s,r))
 for(const [p,sha] of Object.entries(r.files)){
  assert.equal(readFileSync(join(cwd,p),'utf8'),s.read(r.id,sha))
  assert.equal(strFromU8(archive[p]),s.read(r.id,sha))
 }
})

test('验收只关联指明要求的成功用例，跳过、未标记及不在本版的测试不作证据',{skip:!ready},async t=>{
  const {edit,r,run}=fixture(t)
  r.requirements=['K1','K2','K3'].map(id=>({id,body:'验证 '+id,revision:1,method:'test',tasks:['T1'],source:'bot'}))
  edit('math.test.mjs',`import test from 'node:test'
import assert from 'node:assert/strict'
test('[K1] one',()=>assert.equal(1+1,2))
test('[K1] two',()=>assert.equal(2+2,4))
test.skip('[K2] not run',()=>{})
test.todo('[K2] todo')
test('unrelated',()=>{})
test('[K7] not present',()=>{})`)
  edit('unit/test_light.py',`import unittest
class Maths(unittest.TestCase):
    def test_K3_sum(self):
        self.assertEqual(11+12,23)
    @unittest.skip("fixture")
    def test_K2_skipped(self): pass
`)
  const result=await run()
  assert(result.passed,result.log)
  assert.deepEqual(result.examples,[{id:'K1',path:'math.test.mjs',count:2},{id:'K3',path:'unit/test_light.py',count:1}])
  const {evidence}=await import('../shared/journal.ts')
  r.checks.push(result)
  const changed=Object.entries(r.files).map(([path,after])=>({path,before:null,after}))
  r.cards=[{id:'T1',state:'done',changes:changed} as typeof r.cards[number]]
  assert.deepEqual(r.requirements.map(q=>evidence(r,q).state),['tested','verify','tested'])
  r.cards[0].changes=changed.slice(1)
  assert.equal(evidence(r,r.requirements[0]).state,'verify')
  r.fileRevision++
  assert.equal(evidence(r,r.requirements[2]).state,'verify')
})

test('Python 验收只统计实际成功的用例，排除失败、报错、跳过与预期失败',{skip:!ready},async t=>{
 const {edit,run}=fixture(t,'python')
 edit('test_mixed.py',`import unittest
class Mixed(unittest.TestCase):
    def test_a_ok(self): self.assertTrue(True)
    def test_b_fail(self): self.fail("expected-failure")
    def test_c_error(self): raise ValueError("bad input")
    @unittest.skip("not run")
    def test_d_skip(self): pass
    @unittest.expectedFailure
    def test_e_expected(self): self.fail()
`)
 const bad=await run()
 assert.equal(bad.passed,false)
 assert.notEqual(bad.exit,null)
 assert.match(bad.log,/expected-failure/)
 assert.equal(bad.tests,1)
 assert.equal(bad.examples,undefined)
})
test('只有 Python 预期失败的空成果不能通过验收，混合用例只计真实通过数',{skip:!ready},async t=>{
 const {edit,run}=fixture(t)
 const content=`import unittest
class Expected(unittest.TestCase):
    @unittest.expectedFailure
    def test_expected(self): self.fail()
`
 edit('test_expected.py',content)
 const empty=await run()
 assert.equal(empty.passed,false)
 assert.equal(empty.tests,0)
 assert.equal(empty.exit,0)
 assert.match(empty.log,/没有实际通过/)
 edit('test_expected.py',content+'    def test_good(self): self.assertEqual(5+4,9)\n')
 const valid=await run()
 assert.equal(valid.passed,true,valid.log)
 assert.equal(valid.tests,1)
 assert.doesNotMatch(valid.log,/^HELIU_PASS /m)
})

test('验收摘要区分只检查文件、空测试组、执行报错和真实通过，兼容旧主机计数',async t=>{
 assert.equal(testEvidence({passed:true,tests:0,exit:null}),'未运行程序测试')
 assert.equal(testEvidence({passed:false,tests:0,exit:null}),'未运行程序测试')
 assert.equal(testEvidence({passed:false,tests:0,exit:0}),'没有用例通过')
 assert.equal(testEvidence({passed:false,tests:1,exit:0}),'部分测试组没有用例通过')
 assert.equal(testEvidence({passed:false,tests:0,exit:1}),'用例失败或运行出错')
 assert.equal(testEvidence({passed:false,tests:5,exit:1}),'用例失败或运行出错')
 assert.equal(testEvidence({passed:true,tests:1,exit:0}),'1 项测试通过')
 const {s,r,edit,run}=fixture(t)
 edit('notes.md','说明')
 const onlyFiles=await run()
 r.checks.push(onlyFiles,{...onlyFiles,name:'Python',exit:1,tests:5,passed:false})
 const output=report(s,r)
 assert.match(output,/静态检查 · 通过 · 未运行程序测试/)
 assert.match(output,/Python · 失败 · 用例失败或运行出错/)
 assert.doesNotMatch(output,/5 项测试通过|0 项测试通过/)
})
