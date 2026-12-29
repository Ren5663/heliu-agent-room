// Test only packaged files. Use an empty HOME and never call a real model.
import {chmodSync,copyFileSync,accessSync,constants,existsSync,mkdirSync,readFileSync,symlinkSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {createServer} from 'node:net'
import {spawnSync,spawn} from 'node:child_process'
import {once} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {tempDir} from '../server/process.ts'
import {tailAddress} from '../server/devices.ts'
import {decodePair} from '../shared/pair.ts'
import {pairRemote,transmit} from '../clients/desktop/transport.ts'
import type {AssistantFeed} from '../shared/assistant.ts'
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
    // The same loopback port is reused by three successive isolated
    // instances. Do not pool the old instance's sockets across restarts.
    const res=await fetch(local+'/api/'+path,{headers:{Connection:'close','Content-Type':'application/json',Authorization:'Bearer '+configData().master,'Idempotency-Key':crypto.randomUUID()},method:data?'POST':'GET',body:data?JSON.stringify(data):undefined,signal:AbortSignal.timeout(7000)})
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
      assert.equal(state.version,'2.1.0')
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
    const capabilities=await (await api('info')).json() as {sandbox:boolean;studio?:number}
    assert.equal(capabilities.studio,2)
    const {id}=await (await api('assistant',{op:'demo'})).json() as {id:string}
    let v:View|undefined
    for(let i=0;i<110;i++){
      v=await (await api('rooms/'+id)).json() as View
      if(v.room.status!=='running')break
      await delay(500)
    }
    const r=v!.room
    assert.equal(r.status,'finished',r.gate?.reason)
    assert.equal(r.cards.length,3)
    assert(r.assistant?.report)
    assert.equal(((await (await api('assistant')).json()) as AssistantFeed).messages.at(-1)?.kind,'delivery')
    if(capabilities.sandbox)assert.equal(r.checks[0].tests,4)
    assert.ok(r.checks[0].passed)
    // The demo deliberately returns T2 for a missing negative case.
    // A second submission for that revision is legitimate and traceable.
    const submitted=r.receipts!.filter(v=>v.stage==='work'&&v.status==='submitted')
    assert.deepEqual(submitted.map(v=>v.task).sort(),['T1','T2','T2','T3'])
    assert.equal(new Set(submitted.map(v=>v.id)).size,4)
    assert.deepEqual(r.receipts?.filter(v=>v.stage==='review'&&v.status==='returned').map(v=>v.task),['T2'])
    assert.equal(r.receipts?.filter(v=>v.stage==='review'&&v.status==='accepted').length,3)
    const digest=await (await api('studio',{op:'brief'})).json() as {items:{room:string;kind:string}[]}
    assert.ok(digest.items.some(v=>v.room===id&&v.kind==='delivery'))
    const page=await (await api('studio',{op:'search',room:id,query:r.title})).json() as {hits:{room:string}[]}
    assert.ok(page.hits.some(v=>v.room===id))
    const bundle='rooms/'+id+'/download?type=files'
    assert.ok((await (await api(bundle)).arrayBuffer()).byteLength>300)
    if(tail){
      // Exercise the shipped server with the real desktop transport on both
      // architectures, including the ARM build running under emulation.
      const {code}=await (await api('link',{remote:true,viewer:true,ip:tail})).json() as {code:string}
      const peer=await pairRemote(code,'临时只读')
      assert(peer.viewer&&peer.pin===configData().fingerprint&&peer.host===tail&&peer.port===port)
      await assert.rejects(pairRemote(code,'重复配对'),/失效/)
      const send=(path:string,data?:unknown)=>transmit(peer,peer.secret,{
        key:crypto.randomUUID().replaceAll('-',''),path,body:data?JSON.stringify(data):''
      })
      const info=await send('info')
      assert.equal(info.status,200)
      const perms=JSON.parse(info.data.toString())
      assert(perms.viewer&&!perms.hostOwner&&!perms.setup&&!perms.assistant)
      assert.equal((await send('rooms/'+id)).status,200)
      const remote=await send(bundle)
      assert(remote.status===200&&remote.data.length>300&&remote.data.subarray(0,2).toString()==='PK')
      assert.equal((await send('assistant',{op:'demo'})).status,403)
      assert.equal((await send('rooms/'+id+'/actions',{op:'pause'})).status,403)
      const devices=await (await api('devices')).json() as {id:string}[]
      assert.equal(devices.length,1)
      const revoked=await (await api('devices',{id:devices[0].id})).json() as {revoked:boolean}
      assert(revoked.revoked)
      assert.equal((await send('rooms')).status,401)
      assert.equal((await send(bundle)).status,401)
      console.log(arch,'桌面连接实测通过。私网配对、只读查看、文件下载、拒绝重复配对和写入、撤销后禁止继续访问。')
    }
    if(arch===process.arch){
      const path=join(tmp.dir,'out.sqlite')
      const clean={HELIU_DATA:join(home,'moved')}
      assert.match(command(['ls']),/温度换算工具/)
      assert.match(command(['show',id.slice(0,12)]),/交付/)
      assert.match(command(['backup',path]),/已备份 1/)
      assert.match(command(['restore',path],clean),/已恢复 1/)
      command(['stop'])
      command(['start'],clean)
      try{
        assert.match(command(['ls'],clean),/温度换算工具/)
        assert.match(command(['inbox'],clean),/体验离线协作演示/)
      }finally{command(['stop'],clean)}
      // Run an actual CLI executable from the disposable fixture directory.
      // No host credentials or external model services are available.
      symlinkSync(join(cwd,'runtime/bin/node'),join(bin,'node'))
      copyFileSync('tests/stub-cli.cjs',join(bin,'codex'))
      chmodSync(join(bin,'codex'),0o700)
      command(['start'])
      console.log('正在检查打包服务的模拟 CLI、分工和交付。')
      const intake=JSON.parse(command(['ask','制作安装指南。Android 真机操作由我验证。','--agent','codex','--count','3','--space-name','安装文档','--json']))
      let page:AssistantFeed|undefined
      for(let i=0;i<75;i++){
        page=await (await api('assistant')).json() as AssistantFeed
        if(page.messages.some(m=>m.request===intake.id&&m.kind==='delivery'))break
        await delay(250)
      }
      const delivery=page!.messages.find(m=>m.request===intake.id&&m.kind==='delivery')
      if(!delivery)console.log('接待状态',page!.pending.map(m=>[m.state,m.reason]),'回执',page!.messages.filter(m=>m.request===intake.id).map(m=>[m.kind,m.body.slice(0,150)]))
      assert.ok(delivery?.room,'同类会话未完成交付')
      const {room}=await (await api('rooms/'+delivery.room)).json() as View
      assert.equal(room.assistant?.space.name,'安装文档')
      assert.equal(room.team.length,3)
      assert.ok(room.requirements?.some(q=>q.method==='manual'&&q.body.includes('Android')&&!q.confirmation))
      assert(room.team.every(m=>m.provider==='codex'))
      assert(Object.values(room.sessions).every(s=>!s.external),'客户端不应获取 CLI 私有会话编号')
      const ids=Object.values(room.sessions).map(s=>s.id)
      assert.equal(ids.length,2,'小任务只安排一人执行、另一人复核')
      assert.equal(new Set(ids).size,ids.length)
      const rows=readFileSync(join(home,'activity.ndjson'),'utf8').trim().split('\n').map(x=>JSON.parse(x))
      assert.equal(rows.filter(r=>r.type==='work').length,1)
      assert.equal(rows[0].type,'intake')
      assert(rows.some(r=>r.resume))
      assert.match(command(['ask','查看进度','--room',room.id,'--kind','question']),/已提交/)
      assert.match(command(['inbox']),/100%/)
      assert.throws(()=>command(['ask','示例','--check','node']),/请核对/)
      const receipt=JSON.parse(command(['inbox','--json'])) as AssistantFeed
      assert.equal(receipt.messages.at(-1)?.kind,'status')
      assert.deepEqual(receipt.pending,[])
      const two=JSON.parse(command(['ask','3 codex sessions write two guides','--json']))
      for(let i=0;i<100;i++){
        page=await (await api('assistant')).json() as AssistantFeed
        if(page.messages.some(m=>m.request===two.id&&m.kind==='delivery'))break
        await delay(250)
      }
      const delivered=page!.messages.find(m=>m.request===two.id&&m.kind==='delivery')
      assert.ok(delivered?.room,'三会话分工未收到主 Bot 交付消息')
      const pair=((await (await api('rooms/'+delivered.room)).json()) as View).room
      assert.equal(pair.leader,'a1')
      assert.equal(pair.team.length,3)
      assert(pair.team.every(m=>m.provider==='codex'))
      assert.deepEqual(Object.keys(pair.sessions).sort(),['a1','a2','a3'])
      const allIds=[...ids,...Object.values(pair.sessions).map(session=>session.id)]
      assert.equal(new Set(allIds).size,5,'两间协作室不得复用同一会话编号')
      assert.deepEqual(Object.keys(pair.files).sort(),['SETUP.md','VERIFY.md'])
      assert.deepEqual(pair.cards.map(c=>c.owner).sort(),['a2','a3'])
      const work=pair.receipts!.filter(v=>v.stage==='work')
      assert.equal(work.length,2)
      assert.equal(new Set(work.map(v=>v.id)).size,2)
      assert.ok(work.every(v=>v.status==='submitted'&&v.sequence&&v.ended))
      assert.equal(pair.receipts?.filter(v=>v.status==='reported').length,1)
      assert.equal(delivered.delivery?.actor,pair.team[0].name)
      assert.match(delivered.body,/先安装再验证/)
      console.log('小任务仅 2 个会话参与，复杂任务的 3 个 Codex 会话在独立进程内完成讨论、分工与交付。')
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
