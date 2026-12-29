import {test} from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,mkdirSync,readFileSync,symlinkSync,writeFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {resolve,join} from 'node:path'
import {tempDir} from '../server/process.ts'
import {tools} from '../server/paths.ts'

test('operator terminal setup keeps accounts private, avoids reinstall and checks all three login flows',{
  skip:process.platform!=='linux'||!existsSync('/usr/bin/script')
},t=>{
  const tmp=tempDir()
  t.after(()=>tmp.clean())
  const home=join(tmp.dir,'owner home')
  const bin=join(home,'bin')
  const data=join(home,'room')
  mkdirSync(bin,{recursive:true})
  symlinkSync(process.execPath,join(bin,'node'))
  writeFileSync(join(home,'package.json'),'{"type":"commonjs"}')
  const env={HOME:home,PATH:bin,SHELL:'/bin/sh',LANG:'C.UTF-8',HELIU_DATA:data,TMPDIR:tmp.dir,HELIU_SECRET_TEST:'do-not-copy'}
  const main=resolve('server/main.ts')
  const tty=(op:string)=>{
    const r=spawnSync('/usr/bin/script',['-qec','node "$TEST_MAIN" '+op,'/dev/null'],{cwd:home,env:{...env,TEST_MAIN:main},encoding:'utf8',timeout:14000})
    assert.equal(r.status,0,(r.stdout+r.stderr).slice(-450))
    assert.doesNotMatch(r.stdout+r.stderr,/personal-info|do-not-copy/)
    return r.stdout
  }
  const headless=spawnSync(process.execPath,[main,'login','codex'],{cwd:home,env,encoding:'utf8'})
  assert.notEqual(headless.status,0)
  assert.match(headless.stderr,/交互终端/)
  assert(!existsSync(data))
  for(const tool of tools){
    const managed=tool==='agy'
    const base=managed?join(data,'cli',tool):home
    const folder=managed?join(base,'program','bin'):bin
    const root=managed?join(base,'home'):home
    if(managed){
      mkdirSync(folder,{recursive:true,mode:0o700})
      mkdirSync(root,{mode:0o700})
    }
    const state=join(root,tool+'.test')
    const stub=`#!/usr/bin/env node
const fs=require('node:fs'),path=require('node:path')
if(process.env.HELIU_SECRET_TEST||process.env.TEST_MAIN||process.env.HELIU_DATA)process.exit(74)
const n=path.basename(process.argv[1])
const flag=path.join(process.env.HOME,n+'.test')
const arg=process.argv.slice(2).join(' ')
if(arg==='--version'){console.log('CLI fixture 1.2.3');process.exit(0)}
if(['auth status','login status','login --status'].includes(arg)){
  console.log(n==='claude'?JSON.stringify({loggedIn:true,authMethod:'api_key',user:'personal-info'}):'personal-info')
  process.exit(fs.existsSync(flag)?0:1)
}
if(!process.stdin.isTTY||!process.stdout.isTTY)process.exit(72)
fs.writeFileSync(flag,arg,{flag:'wx'})
`
    writeFileSync(join(folder,tool),stub,{mode:0o700})
    assert.match(tty('setup '+tool),/不会重复安装/)
    assert(!existsSync(state))
    assert.match(tty('login '+tool),/登录成功/)
    assert.equal(readFileSync(state,'utf8'),tool==='agy'?'login --no-browser':tool==='claude'?'auth login --console':'login --device-auth')
    assert.match(tty('setup '+tool),/当前已登录/)
    assert.equal(readFileSync(join(folder,tool),'utf8'),stub)
  }
})
