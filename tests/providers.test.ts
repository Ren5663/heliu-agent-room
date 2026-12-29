import {test} from 'node:test'
import assert from 'node:assert/strict'
import {chmodSync,copyFileSync,existsSync,mkdirSync,readFileSync,symlinkSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tempDir,RunError} from '../server/process.ts'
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

test('第三方授权方式不明或切回个人 Claude 订阅时，派工前停止，状态不泄露账号',{skip:process.platform==='win32'},async t=>{
  const temp=tempDir(),saved={...process.env}
  t.after(()=>{process.env=saved;temp.clean()})
  configureTools(temp.dir)
  process.env.PATH=temp.dir;process.env.HOME=temp.dir
  const bin=join(temp.dir,'claude')
  const agent=agentChoices.find(a=>a.provider==='claude')!
  function simulated(method:string){
    const value=method==='invalid-format'?'bad-status':method==='incomplete'?'{"authMethod":"api_key"}':JSON.stringify({authMethod:method,loggedIn:true,email:'private-fixture'})
    writeFileSync(bin,'#!/bin/sh\ncase "$1" in\n--version) echo 2.1.358;;\nauth) echo \''+value+'\';;\n*) : >"$HOME/unexpected-job";exit 3;;\nesac\n',{mode:0o700})
  }
  for(const m of ['api_key','api_key_helper','third_party']){
    simulated(m)
    assert((await probe('claude')).signedIn)
  }
  for(const m of ['claude.ai','oauth_token','other','invalid-format','incomplete']){
    simulated(m)
    const info=await probe('claude')
    assert(info.installed&&!info.signedIn)
    assert.equal(info.issue,['claude.ai','oauth_token'].includes(m)?'subscription':'status')
    assert(!JSON.stringify(info).includes('private-fixture'))
    await assert.rejects(invoke({agent,prompt:'不应发送的测试文本',kind:'review',timeout:3000,signal:new AbortController().signal}),
      (e:Error)=>e instanceof RunError&&!e.retry&&e.fault==='login'&&!e.message.includes('private-fixture'))
  }
  assert.equal(existsSync(join(temp.dir,'unexpected-job')),false)
})

test('服务商明确拒绝与结构化错误不能退化成普通网络重试，原文不外传',()=>{
  for(const [provider,data,err] of [
    ['codex',{type:'turn.failed',error:{message:'connection closed'}},'HTTP 403 account suspended'],
    ['antigravity',{event:'result',result:{status:'ERROR',error:{code:403,message:'PERMISSION_DENIED'}}},''],
    ['claude',{type:'result',is_error:true,result:'account has been deactivated'},''],
    ['codex',{type:'turn.failed',error:{code:403,message:'connection closed'}},''],
    ['antigravity',{status:'PERMISSION_DENIED',error:'rate limit'},''],
    ['claude',{type:'result',is_error:true,result:'rate limited',error:{status_code:'403'}},''],
    ['codex',{type:'error',message:'Forbidden for terms of service violation'},'']
  ] as const){
    assert.throws(()=>decode(provider,JSON.stringify(data),err+' private-fixture',1),
      (e:Error)=>e instanceof RunError&&!e.retry&&e.fault==='restricted'&&!e.message.includes('private-fixture'))
  }
  const log=[{type:'error',message:'HTTP/2 403'},{type:'turn.failed',error:'network issue'}]
  assert.throws(()=>decode('codex',log.map(v=>JSON.stringify(v)).join('\n'),'',1),
    (e:Error)=>e instanceof RunError&&!e.retry&&e.fault==='restricted')
  assert.throws(()=>decode('antigravity',JSON.stringify({status:'ERROR',error:{code:429,message:'rate limit'}}),'',1),
    (e:Error)=>e instanceof RunError&&e.fault==='quota')
})

test('找不到指定的 CLI 会话时停止重试，不泄露对话编号或将整个账号标为失效',()=>{
  const key='11111111-2222-4333-8444-555555555555'
  for(const [provider,value] of [
    ['antigravity',{event:'result',result:{status:'ERROR',error:'conversation "'+key+'" not found'}}],
    ['claude',{type:'result',is_error:true,result:'No conversation found with session ID: '+key}],
    ['codex',{type:'turn.failed',error:{message:'No rollout found for thread id '+key}}]
  ] as const){
    assert.throws(()=>decode(provider,JSON.stringify(value),'',1),(e:Error)=>
      e instanceof RunError&&!e.retry&&!e.fault&&e.message.includes('使用新会话')&&!e.message.includes(key))
  }
  assert.throws(()=>decode('codex','', 'model not found for session',1),/模型不可用/)
  assert.throws(()=>decode('antigravity','','connection timed out',1),(e:Error)=>e instanceof RunError&&e.retry)
})
