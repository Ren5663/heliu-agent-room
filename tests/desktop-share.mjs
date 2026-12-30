// Test-only ASAR. The main window and real worker run in Electron. Replace
// only the OS vault (opaque in-memory reference) and the external status CLI.
// A separate Android JVM client uses the actual interface and pinned TLS.
import {_electron as electron} from 'playwright-core'
import {createPackage} from '@electron/asar'
import {resolve,join} from 'node:path'
import {build} from 'esbuild'
import {createServer} from 'node:net'
import {once} from 'node:events'
import {randomBytes} from 'node:crypto'
import {cpSync,readFileSync,writeFileSync,mkdirSync,unlinkSync} from 'node:fs'
import {execFile,execFileSync} from 'node:child_process'
import {promisify} from 'node:util'
import assert from 'node:assert/strict'
import {tempDir} from '../server/process.ts'
import {tailAddress} from '../server/devices.ts'
import {pairCode} from '../server/pair.ts'
import {pairRemote,transmit} from '../clients/desktop/transport.ts'
process.umask(0o077)
assert.equal(process.platform,'linux')
const home=tempDir()
const t=resolve('.tmp/tools')
const host=tailAddress()
let app
let phase='fixture'
try{
  const appdir=join(home.dir,'app')
  cpSync(resolve('dist/desktop'),appdir,{recursive:true})
  const bin=join(home.dir,'bin')
  mkdirSync(bin)
  const tool=join(bin,'status-cli')
  writeFileSync(tool,`#!/bin/sh
test "$1" = "status" && test "$2" = "--json" && test "$3" = "--peers=false" || exit 1
printf '%s' '{"BackendState":"Running","TailscaleIPs":["${host}"]}'
`,{mode:0o700})
  const fakeSeal=`(()=>{const memory=new Map<string,string>()
    return {async encryptStringAsync(text:string){const key=crypto.randomUUID();memory.set(key,text);return Buffer.from(key)},
      async decryptStringAsync(buf:Buffer){return {result:memory.get(buf.toString())!,shouldReEncrypt:false}}}})()`
  const replaced=[]
  await build({entryPoints:['clients/desktop/main.ts'],platform:'node',format:'cjs',bundle:true,
    external:['electron'],target:'node24',keepNames:true,outfile:join(appdir,'main.cjs'),
    plugins:[{name:'fixture-platform',setup(b){
      b.onLoad({filter:/clients\/desktop\/(main|tailscale)\.ts$/},({path})=>{
        const original=readFileSync(path,'utf8')
        const main=path.endsWith('/main.ts')
        const contents=main?original.replace('secure?safeStorage:undefined',fakeSeal):
          original.replace("return ['/usr/bin/tailscale','/usr/local/bin/tailscale']","return [process.env.PATH!+'/status-cli']")
        assert.notEqual(contents,original)
        replaced.push(main?'storage':'status')
        return {contents,loader:'ts'}
      })
    }}]})
  assert.deepEqual(replaced.sort(),['status','storage'])
  const asar=join(home.dir,'Heliu.asar')
  await createPackage(appdir,asar)
  const cp=[home.dir,join(t,'json.jar'),join(t,'zxing.jar')].join(':')
  execFileSync(process.execPath,['tests/pair-vectors.ts',home.dir])
  execFileSync(process.execPath,['tests/update-vectors.ts',home.dir])
  execFileSync(process.execPath,['scripts/client-profile.mjs',home.dir])
  execFileSync(join(t,'jdk/bin/javac'),['-J-Xmx250m','-J-XX:ActiveProcessorCount=2','-encoding','UTF-8','-cp',cp,'-d',home.dir,join(home.dir,'Profile.java'),
    ...['UiText','Peer','HostBook','Network','UpdateChannel'].map(n=>'clients/android/src/'+n+'.java'),'tests/AndroidCheck.java'])
  const socket=createServer().listen({host,port:0,exclusive:true})
  await once(socket,'listening')
  const {port}=socket.address()
  socket.close()
  await once(socket,'close')
  phase='Electron launch'
  app=await electron.launch({executablePath:resolve(process.env.HELIU_LAB_ELECTRON||'.tmp/tools/electron-linux/electron'),
    env:{HOME:home.dir,PATH:bin,TMPDIR:home.dir,XDG_CACHE_HOME:join(home.dir,'cache'),XDG_CONFIG_HOME:join(home.dir,'config'),
      XDG_RUNTIME_DIR:home.dir,LANG:'C.UTF-8',NO_AT_BRIDGE:'1'},
    args:['--lang=zh-CN','--no-sandbox','--disable-gpu','--ozone-platform=headless','--disable-dev-shm-usage',
    '--disable-breakpad','--disable-background-networking','--password-store=basic',asar],timeout:20000})
  // Only the isolated app uses this quit-dialog response.
  await app.evaluate(({dialog})=>{dialog.showMessageBox=async()=>({response:1,checkboxChecked:false})})
  const p=await app.firstWindow({timeout:14000})
  p.setDefaultTimeout(15000)
  await p.setViewportSize({width:1340,height:900})
  const errors=[]
  p.on('pageerror',e=>errors.push(e.name))
  const btn=name=>p.getByRole('button',{name,exact:true})
  await p.locator('.host-row.local button').click()
  await p.locator('.host-label').click()
  await btn('共享给手机').click()
  phase='starting TLS'
  await p.getByLabel('私网端口').fill(String(port))
  await btn('开启共享').click()
  await btn('生成配对码').waitFor()
  assert.equal(await p.locator('.share-perms button').first().getAttribute('aria-pressed'),'true')
  const code=async()=>{
    await btn('生成配对码').click()
    const field=p.getByLabel('一次性配对码',{exact:true})
    await field.waitFor()
    return await field.inputValue()
  }
  phase='Android pairing'
  const wrongPin=pairCode(host,port,randomBytes(32).toString('hex'),randomBytes(20).toString('base64url'),Date.now()+60000)
  const input=join(home.dir,'invite.json')
  writeFileSync(input,JSON.stringify({invite:await code(),wrongPin}),{mode:0o600})
  const args=['-Xmx150m','-XX:ActiveProcessorCount=2','-cp',cp,'dev.heliu.room.AndroidCheck',join(home.dir,'pairs.json'),input]
  const r=await promisify(execFile)(join(t,'jdk/bin/java'),args,{timeout:30000})
  assert(r.stdout.includes('HTTPS pin, read-only desktop host'))
  unlinkSync(input)
  console.log('Electron host → Android networking · issued viewer code, pin enforced, room listing, read-only guard and logout passed')
  phase='controller pairing and revocation'
  await p.getByText('查看与控制',{exact:true}).click()
  const peer=await pairRemote(await code(),'test')
  const request=async()=>transmit(peer,peer.secret,{path:'info',body:'',key:randomBytes(16).toString('hex')})
  assert.equal(peer.viewer,false)
  assert.equal((await request()).status,200)
  await btn('撤销').click()
  await btn('确认撤销').click()
  await p.getByText('还没有设备获得访问权限。',{exact:true}).waitFor()
  assert.equal((await request()).status,401)
  phase='loss of Tailscale'
  unlinkSync(tool)
  await p.getByRole('heading',{name:'仅限本机',exact:true}).waitFor({timeout:40000})
  await assert.rejects(request())
  await btn('关闭').click()
  await p.locator('.bot-hello').waitFor()
  assert.deepEqual(errors,[])
  console.log('Electron host · control grant, revoke, automatic shutoff after private-network loss, intact local UI passed')
}catch(e){
  // No addresses, profile codes or device credentials in the test report.
  console.error('Share test stopped at',phase,e.name,e.code??'',e.stack?.match(/desktop-share.mjs:\d+/)?.[0]??'')
  const diag=await app?.windows()[0]?.evaluate(()=>document.querySelector('[role=alert]')?.textContent?.replace(/[^\u4e00-\u9fa5，。、]/g,'').slice(0,90)).catch(()=>null)
  if(diag)console.error(diag)
  process.exitCode=1
}finally{
  await app?.close().catch(()=>{})
  home.clean()
}
