import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {spawn,spawnSync,execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {existsSync,mkdirSync,readFileSync,statSync,writeFileSync,symlinkSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {randomBytes} from 'node:crypto'
import {tempDir} from '../server/process.ts'
import {userService,waitForNetwork} from '../server/unit.ts'

const example={runtime:'/srv/Agent Room/runtime/bin/node',entry:'/srv/Agent Room/dist/app.mjs',
  home:'/home/user',data:'/home/user/个人 100%/%N',port:55442,concurrency:3,tailscale:false}
const target=resolve('server/main.ts')
const linux={skip:process.platform!=='linux'}

test('unit output uses a foreground process, a private umask, literal values and no login credentials',()=>{
  const text=userService(example)
  assert.match(text,/^ExecStart="\/srv\/Agent Room\/runtime\/bin\/node" "\/srv\/Agent Room\/dist\/app.mjs" serve$/m)
  assert(text.includes('"HELIU_DATA=/home/user/个人 100%%/%%N"'))
  assert(text.includes('HELIU_PORT=55442')&&text.includes('HELIU_CONCURRENCY=3'))
  assert(text.includes('UMask=0077')&&text.includes('NoNewPrivileges=yes')&&text.includes('Restart=on-failure'))
  assert(!/tailscale|ticket=|--setup|sudo|User=|systemctl|loginctl|bash |sh -c/.test(text))
  assert.match(userService({...example,tailscale:true}),/ serve --tailscale --wait-network$/m)
  for(const field of ['entry','home','data','runtime']){
    for(const v of ['relative','/','/a"b','/a\\b','/a:b','/a$b','/a\nExecStart=bad','/a\rEnvironment=X=y','/a\x00b']){
      assert.throws(()=>userService({...example,[field]:v}))
    }
  }
  for(const port of [-1,0,80,65536,1.5,NaN])assert.throws(()=>userService({...example,port}))
  for(const concurrency of [-1,0,7,3.5])assert.throws(()=>userService({...example,concurrency}))
})

test('one startup notice while the private interface is missing and no polling after it appears',async()=>{
  let attempts=0,notices=0,pauses=0
  await waitForNetwork(()=>{
    if(++attempts<=3)throw Error('not ready')
    return '100.100.10.15'
  },async()=>{pauses++},()=>{notices++})
  assert.deepEqual([attempts,notices,pauses],[4,1,3])
  await waitForNetwork(()=>'100.100.10.15',async()=>{throw Error('already ready')},()=>{notices++})
  assert.equal(notices,1)
})

test('optional systemd file is generated without probing accounts or changing the service manager',linux,()=>{
  const tmp=tempDir()
  try{
    const home=join(tmp.dir,'使用者 profile 100%')
    const dir=join(home,'room data')
    const runtime=join(home,'run')
    const bin=join(home,'bin')
    const touch=join(home,'called')
    const out=join(home,'heliu-room.service')
    mkdirSync(home)
    mkdirSync(bin)
    mkdirSync(runtime,{mode:0o700})
    for(const tool of ['codex','agy','claude','systemctl','loginctl']){
      writeFileSync(join(bin,tool),'#!/bin/sh\nprintf attempt > "$HOME/called"\nexit 3\n',{mode:0o700})
    }
    const canary='synthetic-'+randomBytes(12).toString('hex')
    const env={HOME:home,PATH:bin,LANG:'C.UTF-8',TMPDIR:tmp.dir,HELIU_DATA:dir,HELIU_PORT:'48733',HELIU_CONCURRENCY:'4',
      CODEX_API_KEY:canary,HTTPS_PROXY:canary}
    const run=(...args:string[])=>spawnSync(process.execPath,[target,...args],{cwd:home,env,timeout:10000,encoding:'utf8'})
    const generated=run('service-file','--tailscale')
    assert.equal(generated.status,0,generated.stderr)
    assert.match(generated.stdout,/HELIU_PORT=48733/)
    assert(!generated.stdout.includes(bin)&&!generated.stdout.includes(canary))
    assert.equal(run('service-file',out,'--tailscale').status,0)
    assert.equal(statSync(out).mode&0o777,0o600)
    assert.equal(readFileSync(out,'utf8'),generated.stdout)
    assert.notEqual(run('service-file',out).status,0)
    assert.equal(readFileSync(out,'utf8'),generated.stdout)
    const link=join(home,'link.service')
    symlinkSync(out,link)
    assert.notEqual(run('service-file',link).status,0)
    for(const args of [['service-file','--setup'],['service-file','config.txt'],['start','--wait-network'],['serve','--wait-network']]){
      assert.notEqual(run(...args).status,0)
    }
    assert(!existsSync(dir)&&!existsSync(touch)&&!existsSync(join(home,'config.txt')))
    if(existsSync('/usr/bin/systemd-analyze')&&existsSync('/usr/lib/systemd/user/basic.target')){
      const result=spawnSync('/usr/bin/systemd-analyze',['--user','--man=no','--generators=no','verify',out],
        {cwd:home,env:{HOME:home,PATH:'/usr/bin:/bin',XDG_RUNTIME_DIR:runtime,SYSTEMD_UNIT_PATH:home+':/usr/lib/systemd/user'},
          timeout:12000,encoding:'utf8'})
      assert.equal(result.status,0,result.stderr)
    }
  }finally{tmp.clean()}
})

test('a boot with no private interface waits before probing tools, creating data or opening a listener',linux,async()=>{
  const tmp=tempDir()
  const dir=join(tmp.dir,'data')
  const preload=join(tmp.dir,'offline.mjs')
  const denied=join(tmp.dir,'attempt')
  // The overrides exist only in this process's child. A false positive must
  // leave a marker, even if startup catches an exception and retries.
  writeFileSync(preload,`
    import os from 'node:os'
    import net from 'node:net'
    import fs from 'node:fs'
    import {syncBuiltinESMExports} from 'node:module'
    os.networkInterfaces=()=>({})
    net.Server.prototype.listen=function(){
      fs.writeFileSync('attempt','listen')
      throw new Error('unexpected listener')
    }
    syncBuiltinESMExports()
  `)
  for(const tool of ['codex','agy','claude']){
    writeFileSync(join(tmp.dir,tool),'#!/bin/sh\nprintf attempt > "$HOME/attempt"\nexit 3\n',{mode:0o700})
  }
  const child=spawn(process.execPath,['--import',preload,target,'serve','--tailscale','--wait-network'],{
    env:{HOME:tmp.dir,PATH:tmp.dir,TMPDIR:tmp.dir,HELIU_DATA:dir},cwd:tmp.dir,stdio:['ignore','pipe','pipe']
  })
  const closed=once(child,'close')
  try{
    const result=await Promise.race([
      once(child.stdout,'data',{signal:AbortSignal.timeout(9000)}).then(([chunk])=>String(chunk)),
      closed.then(()=>'closed')
    ])
    assert.match(result,/等待 tailscale0/)
    assert.equal(child.exitCode,null)
    assert(!existsSync(dir)&&!existsSync(denied))
  }finally{
    if(child.exitCode===null)child.kill('SIGTERM')
    await closed
    tmp.clean()
  }
})

test('stale process or unsafe control file never sends a bearer token to a reused local port',linux,async()=>{
  const tmp=tempDir()
  let seen=0
  const server=createServer((_q,r)=>{seen++;r.writeHead(401);r.end('{}')}).listen({host:'127.0.0.1',port:0})
  try{
    await once(server,'listening')
    const address=server.address()
    assert(address&&typeof address==='object')
    const ctl=join(tmp.dir,'control.json')
    const key=randomBytes(32).toString('base64url')
    const finished=spawnSync(process.execPath,['-e','process.exit(0)'],{cwd:tmp.dir,env:{}})
    assert.equal(finished.status,0)
    const write=(pid:number)=>writeFileSync(ctl,JSON.stringify({port:address.port,pid,master:key}),{mode:0o600})
    const env={HOME:tmp.dir,PATH:tmp.dir,LANG:'C.UTF-8',HELIU_DATA:tmp.dir,TMPDIR:tmp.dir}
    const status=async()=>{
      const r=await promisify(execFile)(process.execPath,[target,'status'],{env,cwd:tmp.dir,timeout:7500})
      assert.match(r.stdout,/未运行/)
      assert.equal(seen,0)
      assert(!r.stdout.includes(key)&&!r.stderr.includes(key))
    }
    write(finished.pid)
    await status()
    write(0)
    await status()
    const real=join(tmp.dir,'real')
    writeFileSync(real,JSON.stringify({port:address.port,pid:process.pid,master:key}),{mode:0o600})
    const fake=join(tmp.dir,'fake')
    mkdirSync(fake)
    symlinkSync(real,join(fake,'control.json'))
    env.HELIU_DATA=fake
    await status()
  }finally{server.close();tmp.clean()}
})
