import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {accessSync,existsSync,mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {networkInterfaces} from 'node:os'
import {once} from 'node:events'
import {createServer} from 'node:tls'
import {createServer as createNet} from 'node:net'
import {tempDir} from '../server/process.ts'
import {info} from './support.ts'
import {startServer} from '../server/http.ts'
import {tailAddress} from '../server/devices.ts'
import {toolFolders,candidates,locate,setToolPath} from '../server/paths.ts'
import {createIdentity,material,verifiedLeaf} from '../clients/desktop/identity.ts'
import {transmit,pairRemote} from '../clients/desktop/transport.ts'
import {verifiedAddress,tailscalePaths} from '../clients/desktop/tailscale.ts'
import {allowedRoute} from '../shared/bridge.ts'

const canShare=!!networkInterfaces().tailscale0
const message=(path:string,body?:unknown)=>({path,body:body===undefined?'':JSON.stringify(body),key:randomBytes(16).toString('hex')})
test('只在确定 Tailscale 状态及真实网卡地址后启用共享',()=>{
  const host='100.70.5.2'
  const running={BackendState:'Running',TailscaleIPs:[host,'fd7a:1:2::3']}
  assert.equal(verifiedAddress(running,['127.0.0.1',host]),host)
  for(const status of [{...running,BackendState:'Stopped'},null,{...running,TailscaleIPs:['10.0.1.2']}])
    assert.throws(()=>verifiedAddress(status,[host]))
  assert.throws(()=>verifiedAddress(running,['127.0.0.1']))
  assert.throws(()=>verifiedAddress(running,[host,host]))
  assert.match(tailscalePaths('win32',{})[0],/\\Tailscale\\tailscale\.exe$/)
  assert.match(tailscalePaths('darwin',{})[0],/\/MacOS\/Tailscale$/)
})
test('系统安装目录、npm 原生程序与 Finder 的非默认 nvm 版本',t=>{
  const w=tempDir()
  t.after(()=>w.clean())
  const mac={os:'darwin',env:{PATH:'/usr/bin:.:/opt/orca/bin:/opt/.codex/xx',HOME:w.dir},arch:'arm64'} as const
  for(const folder of ['.nvm/versions/node/v25.4.1/bin','.nvm/versions/node/v23.0.5/bin','.nvm/alias']){
    mkdirSync(join(w.dir,folder),{recursive:true})
  }
  writeFileSync(join(w.dir,'.nvm/alias/default'),'23')
  const folders=toolFolders(mac)
  assert.equal(folders.find(x=>x.includes('/.nvm/')),join(w.dir,'.nvm/versions/node/v23.0.5/bin'))
  assert(!(folders.some(x=>/orca|\.codex/.test(x)||x==='.')))
  assert(folders.includes('/opt/homebrew/bin'))
  const agy=join(w.dir,'.nvm/versions/node/v25.4.1/bin/agy')
  writeFileSync(agy,'fixture',{mode:0o700})
  assert.equal(locate('agy',folders),agy)
  assert.throws(()=>setToolPath('codex',agy))
  const win={os:'win32',arch:'x64',env:{PATH:'C:\\Apps;.;C:\\orca\\tools;\\\\host\\bad;D:\\bin',APPDATA:'C:\\U\\Roaming',LOCALAPPDATA:'C:\\U\\Local'}} as const
  const ws=toolFolders(win)
  assert(ws.includes('C:\\Apps')&&ws.includes('D:\\bin')&&ws.includes('C:\\U\\Local\\agy\\bin'))
  assert(!ws.some(p=>p.includes('orca')||p.includes('host')||p==='.'))
  const cmd=candidates('codex',win,ws)
  assert(cmd.some(p=>p.includes('Roaming\\npm\\node_modules\\@openai\\codex\\node_modules\\@openai\\codex-win32-x64\\vendor\\x86_64-pc-windows-msvc\\bin\\codex.exe')))
  assert(cmd.every(p=>p.endsWith('.exe')))
  accessSync(agy)
})
test('桌面端拒绝越权路由、伪造私网目标和不匹配的本机令牌',async()=>{
  for(const path of ['stop','link','devices','local/share','info\n','../info','rooms#x','//other','http://example.org','info?host=x','rooms%3f','local/hosts'])
    for(const post of [false,true])assert.equal(allowedRoute(path,post),false)
  assert(allowedRoute('rooms',true))
  assert(allowedRoute('rooms',false))
  await assert.rejects(transmit({host:'127.0.0.1',port:1234,pin:'bad'},'bad',message('info')))
  await assert.rejects(transmit({port:1,master:'no'},'bad',message('info')))
})
test('桌面端独立生成与校验 TLS 证书，密钥、用途和地址受约束',async()=>{
  const host='100.67.3.9'
  const value=await createIdentity(host)
  const identity=material(value,host)
  assert.equal(verifiedLeaf(identity.cert,host).fingerprint256,identity.fingerprint)
  assert.throws(()=>verifiedLeaf(value.cert,'100.67.3.8'))
  assert.throws(()=>verifiedLeaf(value.cert,host,'not a pin'))
  const other=await createIdentity(host)
  assert.throws(()=>material({...value,key:other.key},host))
  await assert.rejects(createIdentity('127.0.0.1'))
})
test('桌面主机不写控制文件，不向浏览器开放房间、停机或配对接口',async t=>{
  const temp=tempDir()
  const s=await startServer({dir:temp.dir,web:'',port:0,desktop:true,info})
  t.after(async()=>{await s.close();temp.clean()})
  const access={port:Number(new URL(s.base).port),master:s.desktop!.master}
  assert.equal(existsSync(join(temp.dir,'control.json')),false)
  for(const path of ['/','/api/info','/api/stop','/api/rooms','/api/link','/api/devices'])assert(!((await fetch(s.base+path)).ok))
  const result=await transmit(access,access.master,message('info'))
  assert.equal(result.status,200)
  assert.equal(JSON.parse(result.data.toString()).tailscale,false)
  assert.throws(()=>s.desktop!.offer(true))
})
test('切断错误证书的连接，验证之前绝不向错误主机发送 HTTP 数据',{skip:!canShare},async t=>{
  const address=tailAddress()
  const value=await createIdentity(address)
  let sent=0
  const server=createServer(value,socket=>socket.on('data',d=>{sent+=d.length}))
  t.after(()=>{server.close()})
  server.listen({host:address,port:0,exclusive:true})
  await once(server,'listening')
  const port=(server.address() as {port:number}).port
  const bad={host:address,port,pin:Array.from({length:32},()=> '00').join(':')}
  await assert.rejects(transmit(bad,'a'.repeat(43),message('rooms')),/不匹配/)
  assert.equal(sent,0)
})
test('桌面共享可热开关，旧连接、一次性码、设备撤销与本机调度互相隔离',{skip:!canShare,timeout:16000},async t=>{
  const temp=tempDir()
  const s=await startServer({dir:temp.dir,web:'',port:0,desktop:true,info,demoMs:6000})
  const admin=s.desktop!
  const ops={port:Number(new URL(s.base).port),master:admin.master}
  const local=(path:string,body?:unknown)=>transmit(ops,ops.master,message(path,body))
  t.after(async()=>{await s.close();temp.clean()})
  const host=tailAddress()
  const id=material(await createIdentity(host),host)
  const busy=createNet()
  busy.listen({host,port:0,exclusive:true})
  await once(busy,'listening')
  const port=(busy.address() as {port:number}).port
  try{await assert.rejects(admin.attach(host,port,id),{code:'EADDRINUSE'})}finally{busy.close()}
  assert.equal(admin.status().share,undefined)
  await admin.attach(host,port,id)
  const invite=admin.offer(true)
  const phone=await pairRemote(invite.code,'Android')
  const read=(path:string,body?:unknown)=>transmit(phone,phone.secret,message(path,body))
  assert.equal((await read('rooms')).status,200)
  assert.equal((await read('rooms',{})).status,403)
  assert.equal(admin.status().ticket,undefined)
  await assert.rejects(pairRemote(invite.code,'Android'))
  const old=admin.offer(false)
  const cursor=JSON.parse((await read('sync?cursor=')).data.toString()).cursor
  const started=read('sync?cursor='+cursor)
  const ended=assert.rejects(started)
  await new Promise(done=>setTimeout(done,100))
  await admin.detach()
  await ended
  assert.equal(admin.status().share,undefined)
  assert.equal((await local('rooms',{engine:'demo',goal:''})).status,200)
  assert.equal(admin.status().running,1)
  await assert.rejects(read('rooms'))
  await admin.attach(host,port,id)
  await assert.rejects(pairRemote(old.code,'Android'))
  assert.equal((await read('rooms')).status,200)
  admin.revoke(String(admin.status().devices[0].id))
  assert.equal((await read('rooms')).status,401)
  assert.equal((await local('rooms')).status,200)
})

test('已配对设备每次都核对同一条 TLS 连接，原地址换证不会发送凭据',{skip:!canShare,timeout:16000},async t=>{
  const host=tailAddress()
  const old=await createIdentity(host)
  const changed=await createIdentity(host)
  let contacts=0,requests=0,receivedAuth=false
  const server=createServer(old,socket=>{
    contacts++
    socket.on('error',()=>{})
    socket.once('data',data=>{
      requests++
      receivedAuth=data.toString().includes('Authorization: Bearer '+ 'a'.repeat(43))
      socket.end('HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n[]')
    })
  })
  server.listen({host,port:0,exclusive:true})
  t.after(()=>server.close())
  await once(server,'listening')
  const port=(server.address() as {port:number}).port
  const peer={host,port,pin:material(old,host).fingerprint}
  const send=()=>transmit(peer,'a'.repeat(43),message('rooms'))
  assert.equal((await send()).status,200)
  assert(receivedAuth)
  assert.equal(contacts,1,'只建立一个经过固定证书校验的连接')
  assert.equal(requests,1)
  server.setSecureContext(changed)
  await assert.rejects(send(),/不匹配/)
  await new Promise(done=>setTimeout(done,80))
  assert.equal(requests,1,'证书更换后发送了 HTTP 数据')
  server.setSecureContext(old)
  assert.equal((await send()).status,200)
  assert.equal(requests,2)
})
