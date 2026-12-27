// Test only packaged files. Use an empty HOME and never call a real model.
import {accessSync,constants,existsSync,mkdirSync,readFileSync,symlinkSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {createServer} from 'node:net'
import {spawnSync,spawn} from 'node:child_process'
import {once} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {tempDir} from '../server/process.ts'
import {tailAddress} from '../server/devices.ts'
import {decodePair} from '../shared/pair.ts'
import type {View} from '../shared/types.ts'
process.umask(0o077)
async function free(){
  const sock=createServer()
  sock.listen(0,'127.0.0.1')
  await once(sock,'listening')
  const addr=sock.address()
  assert.ok(addr&&typeof addr==='object')
  sock.close()
  await once(sock,'close')
  return addr.port
}
async function exercise(arch:'x64'|'arm64'){
  const tmp=tempDir()
  const port=await free()
  const local='http://127.0.0.1:'+port
  let tail=''
  try{tail=tailAddress()}catch{}
  const options=tail?['--tailscale']:[]
  const cwd=join(tmp.dir,'heliu')
  const home=join(tmp.dir,'empty home')
  mkdirSync(home)
  const dir=join(home,'personal')
  const config=join(dir,'control.json')
  const bin=join(home,'bin')
  mkdirSync(bin)
  symlinkSync('/usr/bin/dirname',join(bin,'dirname'))
  const env:NodeJS.ProcessEnv={PATH:bin,LANG:'C.UTF-8',HOME:home,HELIU_PORT:String(port),HELIU_DATA:dir}
  let foreground:ReturnType<typeof spawn>|undefined
  const command=(args:string[],overrides:NodeJS.ProcessEnv={})=>{
    const r=spawnSync('./room',args,{cwd,env:{...env,...overrides},encoding:'utf8',timeout:43000})
    if(r.status!==0)throw new Error(args[0]+' exited '+r.status+' '+r.stderr.slice(-400))
    return r.stdout.trim()
  }
  const configData=()=>JSON.parse(readFileSync(config,'utf8'))
  const api=async(path:string,data?:unknown)=>{
    const res=await fetch(local+'/api/'+path,{headers:{'Content-Type':'application/json',Authorization:'Bearer '+configData().master,'Idempotency-Key':crypto.randomUUID()},method:data?'POST':'GET',body:data?JSON.stringify(data):undefined,signal:AbortSignal.timeout(7000)})
    if(!res.ok)throw new Error('server '+path+' '+res.status)
    return res
  }
  try{
    const archive=resolve('dist/servers/Heliu-Server-linux-'+arch+'.tar.gz')
    const x=spawnSync('tar',['-xzf',archive,'-C',tmp.dir],{encoding:'utf8'})
    assert.equal(x.status,0,x.stderr)
    for(const p of ['room','runtime/bin/node'])accessSync(join(cwd,p),constants.X_OK)
    assert(!existsSync(join(cwd,'node_modules')))
    if(arch===process.arch){
      const unit=command(['service-file','--tailscale'])
      assert(unit.includes('ExecStart="'+join(cwd,'runtime/bin/node')+'" "'+join(cwd,'dist/app.mjs')+'" serve --tailscale --wait-network'))
      assert(unit.includes('Environment="HELIU_DATA='+dir+'"'))
      assert(unit.includes('Environment=HELIU_PORT='+port))
      assert(!existsSync(dir))
      const output=command(['start',...options,'--viewer'])
      if(tail){
        const peer=decodePair(output.split('\n').at(-1)!)
        assert.equal(peer.host,tail)
        assert.equal(peer.port,port)
        assert.equal(peer.pin,configData().fingerprint)
      }
      const state=JSON.parse(command(['status']))
      assert.equal(state.version,'1.3.0')
      assert.equal(state.cliSetup,true)
      assert.equal(state.cli.claude.installed,false)
      assert.equal(state.cli.codex.installed,false)
      assert.equal(state.cli.antigravity.installed,false)
    }else{
      const qemu=process.env.QEMU_AARCH64||resolve('.tmp/tools/isolated/usr/bin/qemu-aarch64')
      const root=process.env.QEMU_ARM_LIBS||resolve('.tmp/tools/isolated/usr/aarch64-linux-gnu')
      assert.ok(existsSync(qemu)&&existsSync(root),'指定 QEMU_AARCH64 和 QEMU_ARM_LIBS 再验证 ARM 包')
      foreground=spawn(qemu,['-L',root,'./runtime/bin/node','./dist/app.mjs','serve',...options,...(tail?['--wait-network']:[])],{cwd,env,stdio:['ignore','ignore','inherit']})
      for(let i=0;i<200&&!existsSync(config)&&foreground.exitCode===null;i++)await delay(150)
      assert.ok(existsSync(config),'ARM server failed to boot')
    }
    assert.equal((await fetch(local+'/')).status,200)
    assert.equal((await fetch(local+'/api/rooms')).status,401)
    assert.deepEqual(await (await api('rooms')).json(),[])
    const capabilities=await (await api('info')).json() as {sandbox:boolean}
    const {id}=await (await api('rooms',{engine:'demo'})).json() as {id:string}
    let v:View|undefined
    for(let i=0;i<110;i++){
      v=await (await api('rooms/'+id)).json() as View
      if(v.room.status!=='running')break
      await delay(500)
    }
    const r=v!.room
    assert.equal(r.status,'finished',r.gate?.reason)
    assert.equal(r.cards.length,3)
    if(capabilities.sandbox)assert.equal(r.checks[0].tests,4)
    assert.ok(r.checks[0].passed)
    assert.ok((await (await api('rooms/'+id+'/download?type=files')).arrayBuffer()).byteLength>300)
    if(arch===process.arch){
      const path=join(tmp.dir,'out.sqlite')
      const clean={HELIU_DATA:join(home,'moved')}
      assert.match(command(['ls']),/温度换算工具/)
      assert.match(command(['show',id.slice(0,12)]),/交付/)
      assert.match(command(['backup',path]),/已备份 1/)
      assert.match(command(['restore',path],clean),/已恢复 1/)
      command(['stop'])
      command(['start'],clean)
      try{assert.match(command(['ls'],clean),/温度换算工具/)}finally{command(['stop'],clean)}
    }
    console.log(arch,process.arch===arch?'原生':'QEMU',tail?'私网 TLS':'仅回环','独立服务包启动、身份、三卡演示与下载通过，程序测试数',r.checks[0].tests)
  }finally{
    if(existsSync(config)){
      try{await api('stop',{})}catch{}
      for(let i=0;i<60&&existsSync(config);i++)await delay(120)
    }
    if(foreground&&foreground.exitCode===null){
      await Promise.race([once(foreground,'close'),delay(600)])
      if(foreground.exitCode===null)foreground.kill('SIGTERM')
    }
    tmp.clean()
  }
}
if(process.argv.includes('--arm'))await exercise('arm64')
else await exercise(process.arch==='arm64'?'arm64':'x64')
