import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes,webcrypto} from 'node:crypto'
import {existsSync,mkdirSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {networkInterfaces} from 'node:os'
import {once} from 'node:events'
import {createServer} from 'node:net'
import {tempDir} from '../server/process.ts'
import {info} from './support.ts'
import {startServer} from '../server/http.ts'
import {tailAddress} from '../server/devices.ts'
import {createIdentity,material} from '../clients/desktop/identity.ts'
import {Vault} from '../clients/desktop/vault.ts'
import {Controller} from '../clients/desktop/controller.ts'
import type {Actions} from '../clients/desktop/controller.ts'
import type {Service} from '../clients/desktop/service.ts'
import type {HostDirectory} from '../shared/hosts.ts'

async function testKeyring(){
  const key=await webcrypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  return {
    async encryptStringAsync(input:string){
      const iv=randomBytes(12)
      const out=await webcrypto.subtle.encrypt({name:'AES-GCM',iv},key,Buffer.from(input))
      return Buffer.concat([iv,Buffer.from(out)])
    },
    async decryptStringAsync(payload:Buffer){
      const data=await webcrypto.subtle.decrypt({name:'AES-GCM',iv:new Uint8Array(payload.subarray(0,12))},key,new Uint8Array(payload.subarray(12)))
      return {result:Buffer.from(data).toString(),shouldReEncrypt:false}
    }
  }
}
const peer=()=>({host:'100.86.64.1',pin:Array(32).fill('AB').join(':'),port:47831,secret:randomBytes(32).toString('base64url'),viewer:true,expires:Date.now()+120000})
test('serial encrypted desktop state, same-peer re-pairing, stale logout and keyring failures',async t=>{
  const lab=tempDir()
  t.after(()=>lab.clean())
  const first=peer()
  const file=join(lab.dir,'connections.bin')
  const memory=await Vault.open(lab.dir)
  assert(!memory.persistent)
  await memory.save(first,'内存主机')
  assert(!existsSync(file))
  const seal=await testKeyring()
  const a=await Vault.open(lab.dir,seal)
  await Promise.all([a.save(first,'工作主机'),a.change(s=>{s.keepAwake=true}),a.change(s=>{s.resumeLocal=true})])
  const id=a.state.active
  assert(!readFileSync(file).includes(first.secret))
  const b=await Vault.open(lab.dir,seal)
  assert.deepEqual(b.state,a.state)
  await b.save({...first,secret:peer().secret},'')
  await b.forget(id,first.secret)
  assert.equal(b.state.hosts.length,1)
  assert.equal(b.state.active,id)
  assert.equal(b.state.hosts[0].name,'工作主机')
  const original=readFileSync(file)
  const c=await Vault.open(lab.dir,await testKeyring())
  assert(!c.persistent)
  assert(c.warning)
  assert.equal(c.state.active,'')
  await c.save(peer(),'临时')
  assert.deepEqual(readFileSync(file),original)
  const fail=await Vault.open(lab.dir,{...seal,encryptStringAsync:async()=>{throw Error()}})
  await assert.rejects(fail.forget(id),/无法加密保存/)
  assert.equal(fail.state.active,id)
  assert.deepEqual(readFileSync(file),original)
  await b.forget(id)
  assert.equal((await Vault.open(lab.dir,seal)).state.active,'')
})
function api(controller:Controller){
  let id=0
  const send=async(path:string,body?:unknown,scope='')=>controller.exchange(JSON.stringify({
    id:String(++id),scope,path,key:randomBytes(16).toString('hex'),body:body===undefined?'':JSON.stringify(body)
  }))
  const hosts=async()=>JSON.parse((await send('local/hosts')).text) as HostDirectory
  return {send,hosts}
}
const block=async():Promise<never>=>{throw new Error('No system actions allowed in this test')}
const actions:Actions={platform:'Windows',choose:block,login:block,consent:block,save:block}
test('local controller refuses renderer-selected tools, consent cancellation makes no changes and old documents lose control',async t=>{
  const lab=tempDir()
  t.after(()=>lab.clean())
  mkdirSync(join(lab.dir,'host'))
  const vault=await Vault.open(lab.dir)
  const tool={path:'',custom:false}
  const status={running:0,waiting:0,devices:[],tools:{codex:tool,agy:tool,claude:tool}}
  const service:Service={running:true,close:async()=>{},send:async()=>({status,access:{port:0,master:peer().secret}})}
  let prompts=0
  const controller=new Controller(lab.dir,vault,service,{...actions,consent:async(tool,_version,site)=>{
    assert.equal(site,'github.com')
    assert.equal(tool,'codex')
    prompts++
    return false
  }})
  const {send,hosts}=api(controller)
  const one=await hosts()
  assert.equal((await send('local/select',{id:'local'},one.scope)).status,200)
  const now=await hosts()
  assert.notEqual(now.scope,one.scope)
  assert(now.local&&!now.vault&&now.software?.claude)
  assert.equal((await send('local/login',{tool:'other'},now.scope)).status,400)
  assert.equal((await send('local/install',{tool:'not-a-tool'},now.scope)).status,400)
  assert.equal((await send('local/install',{tool:'codex',url:'https://localhost'},one.scope)).status,409)
  const r=await send('local/install',{tool:'codex',url:'https://localhost'},now.scope)
  assert.equal(JSON.parse(r.text).cancelled,true)
  assert.equal(prompts,1)
  assert(!existsSync(join(lab.dir,'host','cli')))
  assert.equal((await send('local/share',{port:47831},now.scope)).status,400)
  assert.equal((await send('local/stop',{},now.scope)).status,200)
  assert.equal((await send('rooms',{goal:'旧文档'},now.scope)).status,409)
  await controller.shutdown()
})
test('two pinned hosts, viewer, alias, stale scope, revoke, reconnect and active removal',{skip:!networkInterfaces().tailscale0,timeout:26000},async t=>{
  const tmp=tempDir()
  const tx=await testKeyring()
  const vault=await Vault.open(tmp.dir,tx)
  const service:Service={running:false,close:async()=>{},send:block}
  const controller=new Controller(tmp.dir,vault,service,actions)
  const {send,hosts}=api(controller)
  t.after(async()=>{await controller.shutdown();tmp.clean()})
  const host=tailAddress()
  async function instance(dir:string,viewer:boolean){
    const app=await startServer({dir:join(tmp.dir,dir),web:'',port:0,desktop:true,info})
    t.after(async()=>{await app.close()})
    const identity=material(await createIdentity(host),host)
    const probe=createServer()
    probe.listen({host,port:0,exclusive:true})
    await once(probe,'listening')
    const port=(probe.address() as {port:number}).port
    await new Promise<void>(done=>probe.close(()=>done()))
    await app.desktop!.attach(host,port,identity)
    const invitation=app.desktop!.offer(viewer)
    const r=await send('session',{ticket:invitation.code,alias:dir},(await hosts()).scope)
    assert.equal(r.status,200)
    assert.equal(r.text,'{}')
    return app.desktop!
  }
  const first=await instance('工作主机',true)
  const a=await hosts()
  assert.equal(a.hosts[0].viewer,true)
  assert(!JSON.stringify(a).includes(vault.state.hosts[0].secret))
  assert.equal((await send('rooms',{},a.scope)).status,403)
  assert.equal((await send('local/install',{tool:'codex'},a.scope)).status,403)
  const second=await instance('个人电脑',false)
  const b=await hosts()
  assert.equal(b.hosts.length,2)
  assert.notEqual(b.active,a.active)
  assert.equal((await send('rooms',{},a.scope)).status,409)
  assert.equal((await send('local/rename',{id:a.active,name:'只读主机'},b.scope)).status,200)
  assert.equal((await send('local/select',{id:a.active},b.scope)).status,200)
  const c=await hosts()
  assert.equal(c.active,a.active)
  assert.notEqual(c.scope,a.scope)
  assert.equal((await send('info',undefined,c.scope)).status,200)
  assert.equal((await Vault.open(tmp.dir,tx)).state.hosts[1].name,'只读主机')
  first.revoke(String(first.status().devices[0].id))
  assert.equal((await send('rooms',undefined,c.scope)).status,401)
  const d=await hosts()
  assert.equal(d.hosts.length,1)
  assert.equal(d.active,'')
  assert.equal((await send('local/select',{id:b.active},d.scope)).status,200)
  const e=await hosts()
  assert.equal((await send('local/forget',{id:b.active,revoke:true},e.scope)).status,200)
  assert.equal((await hosts()).hosts.length,0)
  assert.equal(second.status().devices.length,0)
})
