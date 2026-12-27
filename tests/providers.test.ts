import {test} from 'node:test'
import assert from 'node:assert/strict'
import {chmodSync,copyFileSync,mkdirSync,readFileSync,symlinkSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tempDir} from '../server/process.ts'
import {configureTools} from '../server/paths.ts'
import {agentChoices,binaries,availableTeam} from '../shared/types.ts'
import type {Info} from '../shared/types.ts'
import {invoke,probe,decode} from '../server/cli.ts'

test('three engines share an isolated turn protocol, independent sessions, explicit model and effort',{skip:process.platform==='win32',timeout:30000},async t=>{
  const temp=tempDir()
  const saved={...process.env}
  t.after(()=>{process.env=saved;temp.clean()})
  const bin=join(temp.dir,'bin')
  mkdirSync(bin)
  writeFileSync(join(bin,'package.json'),'{"type":"commonjs"}')
  configureTools(temp.dir)
  process.env.HELIU_SECRET_TEST='do-not-forward'
  process.env.PATH=bin;process.env.HOME=temp.dir
  symlinkSync(process.execPath,join(bin,'node'))
  for(const {provider} of agentChoices){
    const file=join(bin,binaries[provider])
    copyFileSync('tests/stub-cli.cjs',file)
    chmodSync(file,0o700)
  }
  const caps={} as Info['cli']
  for(const agent of agentChoices){
    const {provider}=agent
    const cap=await probe(provider,true)
    assert.equal(cap.installed,true)
    assert.equal(cap.signedIn,true)
    assert(!JSON.stringify(cap).includes('fixture-private-account-id'))
    caps[provider]=cap
    assert(cap.models?.length)
    const model=cap.models[0].id
    const invocation={agent:{...agent,model,effort:'high' as const},prompt:'只返回测试回复',kind:'review' as const,
      signal:new AbortController().signal,timeout:6000}
    const dir=join(temp.dir,'sessions',agent.id)
    const first=await invoke({...invocation,session:{dir}})
    assert.deepEqual(first.usage,{input:471,output:200})
    assert.equal((first.data as any).decision,'pass')
    const next=await invoke({...invocation,session:{dir,thread:first.thread}})
    assert.equal(first.thread,next.thread)
    const rows=readFileSync(join(temp.dir,'activity.ndjson'),'utf8').trim().split('\n').slice(-2).map(s=>JSON.parse(s))
    assert(rows.every(row=>row.name===binaries[provider]&&row.effort==='high'&&row.model===model))
    assert(!rows[0].resume&&rows[1].resume)
    if(provider==='claude'){
      await invoke(invocation)
      const last=readFileSync(join(temp.dir,'activity.ndjson'),'utf8').trim().split('\n').at(-1)!
      assert(JSON.parse(last).isolated)
    }
    writeFileSync(join(temp.dir,'signed-out-'+binaries[provider]),'')
    assert(!(await probe(provider,true)).signedIn)
  }
  assert.deepEqual(availableTeam(caps).map(x=>x.provider),['codex','antigravity'])
  caps.codex.signedIn=false
  assert.deepEqual(availableTeam(caps).map(x=>x.provider),['antigravity','claude'])
  caps.antigravity.signedIn=false
  assert.deepEqual(availableTeam(caps).map(x=>x.provider),['claude','claude'])
})
test('Claude errors and malformed replies never become member messages',()=>{
  for(const value of [{type:'result',is_error:true,result:'not logged in',subtype:'success'},
    {type:'result',subtype:'error_during_execution',result:'unknown option'},{type:'result',subtype:'success',result:'unstructured'}])
    assert.throws(()=>decode('claude',JSON.stringify(value),'',0))
})

test('a present but broken CLI is never shown as a new installation or a signed-out account',{skip:process.platform!=='linux'},async t=>{
  const temp=tempDir()
  const saved={...process.env}
  t.after(()=>{process.env=saved;temp.clean()})
  configureTools(temp.dir)
  process.env.PATH=temp.dir;process.env.HOME=temp.dir
  assert(!(await probe('claude')).installed)
  const bin=join(temp.dir,'claude')
  writeFileSync(bin,'#!/bin/sh\nexit 1\n',{mode:0o700})
  const bad=await probe('claude')
  assert(bad.installed&&!bad.signedIn&&bad.issue==='binary')
  writeFileSync(bin,'#!/bin/sh\nif [ "$1" = "--version" ]; then echo 2.1.358; exit 0; fi\necho "secret-account"; exit 5\n')
  const stale=await probe('claude')
  assert(stale.installed&&!stale.signedIn&&stale.issue==='status')
  assert(!JSON.stringify(stale).includes('secret-account'))
})
