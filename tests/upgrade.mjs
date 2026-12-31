// Pair a 2.3 desktop with archived 1.1 to 2.2 servers, then migrate that
// disposable instance in place. Only the published archive hash is accepted.
// The operator's installed server and data paths are never used.
import {_electron as electron} from 'playwright-core'
import {createPackage} from '@electron/asar'
import {resolve,join} from 'node:path'
import {readFileSync,mkdirSync,symlinkSync,existsSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {createServer} from 'node:net'
import {spawnSync} from 'node:child_process'
import {once} from 'node:events'
import assert from 'node:assert/strict'
import {tempDir} from '../server/process.ts'
import {tailAddress} from '../server/devices.ts'
import {decodePair} from '../shared/pair.ts'
process.umask(0o077)
const previous=process.env.HELIU_PREVIOUS_SERVER
assert(previous&&process.platform==='linux'&&process.arch==='x64','Linux x64 and HELIU_PREVIOUS_SERVER are required')
const previousVersion={
  '2a5f1ec557e11ce05beeac5ae9094598f33a259dc4baac48495342d780a8eece':'2.2.0',
  '2c9619b153288f87253c89489f3825da72833012ce332566b86cd311be5d8026':'2.1.0',
  '89f6bfe5089635f7c07101dcfd79d48053768730b51633351ecc77639330aa93':'2.0.0',
  '2ea2d145cfa81ae9f41ecdf3cd0770d878d1ea13ed6ae209f370c1b26d15245e':'1.4.0',
  '98d2a9f0f279d93e7871815cfaccdcb2879f961a70232debfba4a4ad8ec433fe':'1.1.0',
  '1202ef88d479ee3dc51296466ab5bd7ccb9b5513308f092732630fb565cfb280':'1.2.0',
  '176c8967c1fd640ed260f5a9cbef45926bb12b4d689ecc11780ad78a793926cd':'1.3.0'
}[createHash('sha256').update(readFileSync(previous)).digest('hex')]
assert(previousVersion,'Unexpected reference server archive')
const studio=previousVersion==='2.2.0'||previousVersion==='2.0.0'||previousVersion==='2.1.0'
const assistant=previousVersion==='1.4.0'||studio
const welcome=assistant?'.bot-hello':'.welcome'
const legacy=previousVersion==='1.1.0'
const fresh=resolve('dist/servers/Heliu-Server-linux-x64.tar.gz')
assert(existsSync(fresh))
assert(tailAddress(),'This optional test requires an existing Tailscale IPv4')
const sock=createServer()
sock.listen(0,'127.0.0.1')
await once(sock,'listening')
const {port}=sock.address()
sock.close()
await once(sock,'close')
const tmp=tempDir()
const instance=join(tmp.dir,'private')
const bin=join(tmp.dir,'bin')
const client=join(tmp.dir,'client')
const server=join(tmp.dir,'server')
const key=join(instance,'control.json')
let app,step='preparing'
let active
try{
  for(const d of [bin,server,client])mkdirSync(d)
  symlinkSync('/usr/bin/dirname',join(bin,'dirname'))
  const launch=(cmd,args,wd,overrides={})=>{
    const env={PATH:bin,LANG:'C.UTF-8',HOME:server,HELIU_PORT:String(port),HELIU_DATA:instance,TMPDIR:server,...overrides}
    const p=spawnSync(cmd,args,{cwd:wd,env,encoding:'utf8',timeout:26000})
    if(p.status!==0)throw Error('Temporary server process did not complete '+step+' status '+p.status)
    return p.stdout.trim()
  }
  const unpack=(location,folder)=>{
    const path=join(tmp.dir,folder)
    mkdirSync(path)
    const proc=spawnSync('tar',['--no-same-owner','-xzf',location,'-C',path],{encoding:'utf8'})
    assert.equal(proc.status,0)
    return (...args)=>launch('./room',args,join(path,'heliu'))
  }
  const first=unpack(previous,'old')
  const second=unpack(fresh,'new')
  const status=()=>JSON.parse(active('status'))
  const assertDemo=()=>{
    const s=active('ls')
    assert(s.includes('温度换算工具'))
  }
  step='starting temporary '+previousVersion
  active=first
  const code=first('start','--tailscale').split('\n').at(-1)
  const profile=decodePair(code)
  assert.equal(profile.port,port)
  assert.equal(status().version,previousVersion)
  assert.equal(!!status().cli.claude,!legacy)
  const executablePath=resolve(process.env.HELIU_LAB_ELECTRON||'.tmp/tools/electron-linux/electron')
  const asar=join(tmp.dir,'Heliu.asar')
  await createPackage(resolve('dist/desktop'),asar)
  step='pairing current desktop to temporary '+previousVersion
  app=await electron.launch({executablePath,env:{
    HOME:client,PATH:bin,TMPDIR:client,XDG_CACHE_HOME:join(client,'cache'),
    XDG_CONFIG_HOME:join(client,'config'),XDG_RUNTIME_DIR:client,LANG:'C.UTF-8',NO_AT_BRIDGE:'1'
  },args:['--lang=zh-CN','--no-sandbox','--disable-gpu','--ozone-platform=headless','--disable-dev-shm-usage',
    '--disable-breakpad','--disable-background-networking','--password-store=basic',asar],timeout:20000})
  const p=await app.firstWindow({timeout:15000})
  p.setDefaultTimeout(14000)
  await p.setViewportSize({width:1440,height:900})
  const errors=[]
  p.on('pageerror',e=>errors.push(e.name))
  const btn=name=>p.getByRole('button',{name,exact:true})
  await p.getByText('连接已有主机',{exact:true}).click()
  await p.locator('input[type=password]').fill(code)
  await p.getByPlaceholder(/家里的 Mac/).fill('兼容测试')
  await btn('配对并连接').click()
  await p.locator(welcome+',.login [role="alert"]').first().waitFor()
  if(!(await p.locator(welcome).count())){
    const why=(await p.locator('.login [role="alert"]').innerText()).replace(/[^\u4e00-\u9fa5，。、]/g,'').slice(0,100)
    throw Object.assign(Error('pairing refused'),{code:why})
  }
  assert((await p.locator('.host-label').innerText()).includes('兼容测试'))
  assert.equal(await p.getByRole('button',{name:/^打开工作台/}).count(),studio?1:0)
  step='legacy mode'
  await p.locator('.host-label').click()
  await btn('运行环境').click()
  await p.locator('dialog .member-card').first().waitFor()
  assert.equal(await p.locator('dialog .member-card').count(),legacy?2:3)
  assert.equal(await btn('一键安装').count(),0)
  await btn('关闭').click()
  step=previousVersion+' demo'
  await btn('体验离线演示').click()
  await p.locator('.room-item').filter({hasText:'已完成'}).first().waitFor({timeout:50000})
  assert.equal(await p.locator('.task').count(),3)
  assertDemo()
  console.log('Desktop 2.3 → disposable',previousVersion,'over private TLS · paired, CLI panels, demo delivered, no setup rights')
  if(assistant){
    step='parallel trial while previous host stays connected'
    const empty=join(tmp.dir,'trial')
    mkdirSync(empty,{mode:0o700})
    const one=createServer()
    one.listen(0,'127.0.0.1')
    await once(one,'listening')
    const freePort=one.address().port
    one.close()
    await once(one,'close')
    const original=readFileSync(key)
    const trial=(...args)=>launch('./room',args,join(tmp.dir,'new','heliu'),{
      HELIU_DATA:empty,HELIU_PORT:String(freePort),HELIU_CONCURRENCY:'1'
    })
    try{
      const newPeer=decodePair(trial('start','--tailscale','--qr').split('\n').at(-1))
      assert(newPeer.port===freePort&&freePort!==port)
      assert(newPeer.pin!==profile.pin)
      assert(JSON.parse(trial('status')).version==='2.3.0')
      assert(!trial('ls').includes('温度换算工具'))
      assert(status().version===previousVersion)
      assertDemo()
    }finally{
      if(existsSync(join(empty,'control.json')))trial('stop')
    }
    assert(!existsSync(join(empty,'control.json')))
    assert(readFileSync(key).equals(original))
    assertDemo()
    await p.reload({waitUntil:'domcontentloaded'})
    await p.locator('.room-item').filter({hasText:'已完成'}).first().waitFor({timeout:20000})
    await p.locator('.bot-stream').getByText('体验离线协作演示',{exact:true}).first().waitFor()
    console.log('Side-by-side '+previousVersion+' and 2.3 over private TLS · different endpoints and certificates, separate records, old connection still works after trial stop.')
  }
  step='migrating the temporary host'
  first('stop')
  active=second
  second('start','--tailscale')
  const now=status()
  assert.equal(now.version,'2.3.0')
  assert(now.cliSetup&&now.cli.claude)
  assert(JSON.parse(readFileSync(key)).fingerprint===profile.pin)
  assertDemo()
  step='reusing earlier device token on 2.3'
  await p.reload({waitUntil:'domcontentloaded'})
  await p.locator('.room-item').filter({hasText:'已完成'}).first().waitFor({timeout:18000})
  // A 1.4 or later demo has already populated the assistant timeline, earlier
  // releases only saved rooms. Check the actual post-migration state.
  if(assistant){
    await p.locator('.bot-stream').getByText('体验离线协作演示',{exact:true}).first().waitFor()
  }else await p.locator('.bot-hello').waitFor()
  await p.locator('.st-side').first().waitFor()
  await p.locator('.room-item').first().click()
  await p.locator('.task').first().waitFor()
  assert.equal(await p.locator('.task').count(),3)
  await p.locator('.host-label').click()
  await btn('运行环境').click()
  await p.locator('dialog .member-card').nth(2).waitFor()
  assert.equal(await btn('一键安装').count(),0)
  assert.equal(await p.locator('dialog code').filter({hasText:'./room setup claude'}).count(),1)
  assert.deepEqual(errors,[])
  console.log('Disposable',previousVersion,'→ 2.3 · host identity, paired desktop and history preserved. Setup permission not escalated.')
}catch(e){
  // No traces, tickets, host addresses or screenshots from private TLS tests.
  const diag=await app?.windows()[0]?.evaluate(()=>[document.body.firstElementChild?.firstElementChild?.className,document.querySelector('h1')?.innerText?.replace(/[^\u4e00-\u9fa5]/g,'')]).catch(()=>[])
  console.error('Upgrade test stopped at',diag,step,e.name,e.code??'',e.stack?.match(/upgrade.mjs:\d+/)?.[0]??'')
  process.exitCode=1
}finally{
  await app?.close().catch(()=>{})
  if(active&&existsSync(key)){
    try{active('stop')}catch{process.exitCode=1;console.error('Unable to stop temporary instance')}
  }
  if(!existsSync(key))tmp.clean()
}
