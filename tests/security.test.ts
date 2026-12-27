import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync, statSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { networkInterfaces } from 'node:os'
import { request } from 'node:https'
import { randomUUID, X509Certificate } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { testService } from './support.ts'
import { tempDir, agentEnv } from '../server/process.ts'
import { Devices, tailRange } from '../server/devices.ts'
import { identity } from '../server/tls.ts'
import { Store } from '../server/store.ts'

type Args={token?:string;data?:unknown;headers?:Record<string,string>}
function options({token,data,headers}:Args={}){
  const body=data!==undefined?JSON.stringify(data):undefined
  return {method:body?'POST':'GET',headers:{...token?{Authorization:'Bearer '+token}:{},...body?{'Content-Type':'application/json','Content-Length':String(Buffer.byteLength(body)),'Idempotency-Key':randomUUID()}:{},...headers},body}
}
function tlsClient(host:string,port:number,ca:Buffer){
  return (path:string,args:Args={},config:{native?:boolean;maxVersion?:'TLSv1.1'}={})=>new Promise<{status:number;json:any}>((resolve,reject)=>{
    const {method,headers,body}=options(args)
    const req=request({host,port,method,path:'/api/'+path,ca,agent:false,maxVersion:config.maxVersion,timeout:4000,headers:{...config.native===false?{}:{'X-Heliu-Client':'1'},...headers}},res=>{
      const chunks:Buffer[]=[]
      res.on('data',chunk=>chunks.push(chunk))
      res.on('end',()=>{
        try{resolve({status:res.statusCode!,json:JSON.parse(Buffer.concat(chunks).toString('utf8'))})}
        catch(e){reject(e)}
      })
    })
    req.on('timeout',()=>req.destroy(new Error('超时')))
    req.on('error',reject)
    req.end(body)
  })
}
test('私网范围、独立证书和密钥保护',t=>{
  for(const ip of ['127.0.0.1','100.63.0.1','100.128.4.3','::1','10.0.0.4','100.foo.0.8','0.0.0.0','1.2.3.4'])assert.equal(tailRange(ip),false)
  assert(tailRange('100.64.0.6'));assert(tailRange('100.127.250.1'))
  const work=tempDir()
  t.after(()=>work.clean())
  assert.throws(()=>identity(work.dir,'0.0.0.0'))
  const id=identity(work.dir,'100.64.0.2')
  const cert=new X509Certificate(id.cert)
  assert.equal(cert.ca,false)
  assert.equal(cert.checkIP('100.64.0.2'),'100.64.0.2')
  assert.equal(cert.checkIP('100.64.0.3'),undefined)
  assert.equal(identity(work.dir,'100.64.0.2').fingerprint,id.fingerprint)
  assert.throws(()=>identity(work.dir,'100.64.0.3'),/匹配/)
  chmodSync(join(work.dir,'tls/server.key'),0o644)
  assert.throws(()=>identity(work.dir,'100.64.0.2'),/权限/)
})
test('配对码限时一次、地址绑定、持久化摘要、注销与防猜测',t=>{
  const work=tempDir()
  let store=new Store(work.dir)
  t.after(()=>{store.close();work.clean()})
  let d=new Devices(store)
  const ip='100.90.10.5'
  assert.throws(()=>d.issue(false,true,'192.168.0.1'))
  const ticket=d.issue(true,true,ip)
  assert.throws(()=>d.pair(ticket,'浏览器',false))
  assert.throws(()=>d.pair(ticket,'异地',true,'100.80.0.1'))
  const device=d.pair(ticket,'手机',true,ip)
  assert(device.viewer)
  assert(device.expires>Date.now()+29*86400000)
  assert.throws(()=>d.pair(ticket,'重复',true,ip))
  const expired=d.issue(false)
  d.tickets.get(expired)!.expires=1
  assert.throws(()=>d.pair(expired,'浏览器',false))
  assert(!d.get(device.key));assert(!d.get(device.key,'100.64.4.2'))
  assert(!JSON.stringify(store.db.prepare('SELECT * FROM devices').all()).includes(device.key))
  assert(!JSON.stringify(d.list()).includes('digest'))
  store.close()
  store=new Store(work.dir)
  d=new Devices(store)
  const row=d.get(device.key,ip)!
  assert.equal(row.viewer,1)
  d.drop(String(row.id));assert(!d.get(device.key,ip))
  const web=d.pair(d.issue(),'浏览器',false)
  assert(web.expires<=Date.now()+86400000)
  store.db.exec('UPDATE devices SET expires=1')
  assert(!d.get(web.key))
  for(let i=0;i<10;i++)assert.throws(()=>d.pair('fake','浏览器',false),/无效/)
  assert.throws(()=>d.pair('fake','浏览器',false),/过多/)
})
test('回环入口强制身份、同源与最小权限，拒绝重复提交冲突',async t=>{
  const s=await testService()
  t.after(()=>s.cleanup())
  const api=(path:string,args?:Args)=>fetch(s.base+'/api/'+path,options(args))
  const ownerFile=join(s.dir,'control.json')
  assert.equal(statSync(ownerFile).mode&0o077,0)
  const owner=JSON.parse(readFileSync(ownerFile,'utf8')).master
  assert.equal((await api('rooms')).status,401)
  assert.equal((await api('info',{token:owner,headers:{Origin:'https://other.invalid'}})).status,403)
  assert.equal((await api('info',{token:owner,headers:{'Sec-Fetch-Site':'cross-site'}})).status,403)
  const html=await fetch(s.base)
  assert.match(html.headers.get('Content-Security-Policy')??'',/frame-ancestors 'none'/)
  assert.equal(html.headers.get('Access-Control-Allow-Origin'),null)
  const ticket=s.link().split('#ticket=')[1]
  const once=await api('session',{data:{ticket,persist:true}})
  const {key:token,expires}=await once.json() as any
  assert(expires<=Date.now()+86400000)
  assert.equal((await api('session',{data:{ticket}})).status,401)
  for(const path of ['devices','stop','link'])assert.equal((await api(path,{token,data:{}})).status,403)
  assert.equal((await api('link',{token:owner,data:{remote:true}})).status,409)
  const payload={token,data:{engine:'demo'},headers:{'Idempotency-Key':randomUUID()}}
  const first=await api('rooms',payload)
  assert.equal(first.status,200)
  const room=await first.json() as any
  assert.deepEqual(await (await api('rooms',payload)).json(),room)
  assert.equal((await api('rooms',{...payload,data:{engine:'live'}})).status,409)
  assert.equal(s.store.list().length,1)
  const stream=await api('events',{token})
  const reader=stream.body!.getReader()
  assert.match(new TextDecoder().decode((await reader.read()).value),/ready/)
  const response=await api('rooms/'+room.id+'/actions',{token,data:{op:'pause'}})
  assert.equal(response.status,200)
  assert.match(new TextDecoder().decode((await reader.read()).value),new RegExp(room.id))
  assert.equal((await api('logout',{token,data:{}})).status,200)
  while(!(await reader.read()).done){}
  assert.equal((await api('rooms',{token})).status,401)
  assert.equal((await api('rooms',{token:owner})).status,200)
})
test('私网 TLS 证书、只读权限、禁止明文和跨端复用、撤销时唤醒长轮询',{skip:!networkInterfaces().tailscale0,timeout:15000},async t=>{
  const s=await testService(true)
  t.after(()=>s.cleanup())
  const ip=s.tail!
  const owner=JSON.parse(readFileSync(join(s.dir,'control.json'),'utf8')).master
  const admin=(path:string,data?:unknown)=>fetch(s.base+'/api/'+path,options({token:owner,data}))
  const port=Number(new URL(s.base).port)
  const call=tlsClient(ip,port,readFileSync(join(s.dir,'tls/server.crt')))
  const other=tempDir()
  t.after(()=>other.clean())
  await assert.rejects(tlsClient(ip,port,identity(other.dir,ip).cert)('info'),/self-signed|certificate|unable to verify/i)
  await assert.rejects(call('info',{}, {maxVersion:'TLSv1.1'}))
  await assert.rejects(fetch('http://'+ip+':'+port+'/api/info',{signal:AbortSignal.timeout(2000)}))
  assert.equal((await call('rooms')).status,401)
  assert.equal((await call('rooms',{token:owner})).status,401)
  assert.equal((await call('rooms',{},{native:false})).status,403)
  assert.equal((await call('rooms',{headers:{Origin:'http://'+ip+':'+port}})).status,403)
  await assert.rejects(call('info',{headers:{Host:'bad.invalid'}}),/altnames/i)
  assert.equal((await call('info',{headers:{Host:ip+':1'}})).status,403)
  assert.equal((await call('session',{data:{ticket:'x'.repeat(2100)}})).status,413)
  const local=s.link().split('#ticket=')[1]
  assert.equal((await call('session',{data:{ticket:local}})).status,401)
  const {ticket}=await (await admin('link',{remote:true,viewer:true,ip})).json() as any
  const login={data:{ticket,name:'Android 测试',persist:true}}
  assert.equal((await fetch(s.base+'/api/session',options(login))).status,401)
  const {json:{key:token}}=await call('session',login)
  assert(token)
  assert.equal((await call('session',login)).status,401)
  assert.equal((await call('info',{token})).json.viewer,true)
  assert.equal((await fetch(s.base+'/api/rooms',options({token}))).status,401)
  for(const path of ['rooms','probe','devices','link','stop'])assert.equal((await call(path,{token,data:{}})).status,403)
  const {json:{cursor}}=await call('sync',{token})
  const pending=call('sync?cursor='+cursor,{token})
  await delay(40)
  const {id}=await (await admin('rooms',{engine:'demo'})).json() as any
  assert((await pending).json.changed)
  assert.equal((await call('rooms/'+id,{token})).status,200)
  assert.equal((await call('rooms/'+id+'/actions',{token,data:{op:'pause'}})).status,403)
  const devices=await (await admin('devices')).json() as any[]
  assert.equal(devices.length,1)
  assert.equal(devices[0].peer,ip)
  const cur=(await call('sync',{token})).json.cursor
  const waiting=call('sync?cursor='+cur,{token})
  await delay(50)
  await admin('devices',{id:devices[0].id})
  assert.equal((await waiting).status,401)
  assert.equal((await call('rooms',{token})).status,401)
})
test('工作进程不继承父会话令牌',()=>{
  process.env.HELIU_ACCESS='unit'
  process.env.ORCA_PARENT_TOKEN='unit'
  const env=agentEnv()
  assert(!env.HELIU_ACCESS&&!env.ORCA_PARENT_TOKEN&&!env.CODEX_THREAD_ID&&!env.OPENAI_API_KEY)
  delete process.env.HELIU_ACCESS
  delete process.env.ORCA_PARENT_TOKEN
})
