import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {writeFileSync,readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {join} from 'node:path'
import {tempDir} from '../server/process.ts'
import {startServer} from '../server/http.ts'
import {info} from './support.ts'
import {release} from '../server/installer.ts'
import type {Tool} from '../server/paths.ts'
import {Devices} from '../server/devices.ts'
import {Store} from '../server/store.ts'

const linux=process.platform==='linux'&&['x64','arm64'].includes(process.arch)
test('VPS setup requires an explicit device grant, rejects alternate commands, revocation aborts the private job',{skip:!linux,timeout:10000},async t=>{
  const lab=tempDir()
  for(const name of ['index.html','app.js','icon.svg','app.css'])writeFileSync(join(lab.dir,name),'fixture')
  let calls=0,canceled=0
  const start=async()=>await startServer({dir:lab.dir,web:lab.dir,port:0,info:{...info,cliSetup:true},
    install:async(tool,signal,progress)=>{
      ++calls
      assert.equal(tool,'claude')
      progress?.({phase:'download',bytes:13,total:150})
      try{await delay(10000,undefined,{signal})}catch(e){++canceled;throw e}
      return 'not published'
    }
  })
  let s=await start()
  t.after(async()=>{await s.close();lab.clean()})
  const master=()=>JSON.parse(readFileSync(join(lab.dir,'control.json'),'utf8')).master
  const send=async(path:string,key:string,body?:unknown,expected=200,nonce=randomUUID())=>{
    const r=await fetch(s.base+'/api/'+path,{method:body?'POST':'GET',
      headers:{Authorization:'Bearer '+key,'Idempotency-Key':nonce,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined})
    const value=await r.json() as any
    assert.equal(r.status,expected,path+': '+(value.error??''))
    return value
  }
  async function login(name:string,setup:boolean,viewer=false){
    const {ticket}=await send('link',master(),{viewer,setup})
    const response=await send('session','',{ticket,name,setup:true})
    return {key:response.key,id:(await send('devices',master())).find((d:any)=>d.name===name).id}
  }
  const spec=(tool:Tool)=>({op:'install',tool,version:release(tool).version})
  const cmd=spec('claude')
  await send('link',master(),{viewer:true,setup:true},400)
  const ordinary=await login('普通',false)
  const viewer=await login('观察',false,true)
  for(const k of [viewer.key,ordinary.key,master()]){
    assert(!(await send('info',k)).setup)
    await send('cli-setup',k,cmd,403)
  }
  const a=await login('权限 A',true)
  const b=await login('权限 B',true)
  const state=(await send('info',a.key)).setup
  assert(state.until>Date.now()&&state.until<=Date.now()+600000)
  assert.equal(state.software.claude.version,cmd.version)
  await send('cli-setup',a.key,{...cmd,url:'https://localhost'},400)
  await send('cli-setup',a.key,{...cmd,version:'0.0.1'},409)
  await send('cli-setup',a.key,{...cmd,tool:'not-a-tool'},400)
  await send('cli-setup',a.key,{...cmd,op:'login'},400)
  assert.equal(calls,0)
  const nonce=randomUUID()
  const first=await send('cli-setup',a.key,cmd,200,nonce)
  assert.equal(first.installing.tool,'claude')
  assert.equal((await send('cli-setup',a.key,cmd,200,nonce)).installing.id,first.installing.id)
  assert.equal(calls,1)
  const other=(await send('info',b.key)).setup
  assert(other.occupied&&!other.installing)
  await send('cli-setup',b.key,cmd,409)
  const stop={op:'cancel',id:first.installing.id}
  await send('cli-setup',b.key,stop,409)
  await send('cli-setup',a.key,stop)
  assert.equal(canceled,1)
  assert.equal((await send('info',a.key)).setup.installing.phase,'failed')
  await send('cli-setup',a.key,cmd)
  await send('devices',master(),{id:a.id})
  assert.equal(canceled,2)
  await send('cli-setup',a.key,cmd,401)
  await send('cli-setup',b.key,cmd)
  await s.close()
  assert.equal(canceled,3)
  s=await start()
  assert(!(await send('info',b.key)).setup)
  await send('cli-setup',b.key,cmd,403)
  assert.equal(calls,3)
})
test('an expired tooling grant never changes the paired device lifetime',t=>{
  const lab=tempDir()
  const db=new Store(lab.dir)
  t.after(()=>{db.close();lab.clean()})
  const devices=new Devices(db)
  const ticket=devices.issue(false,false,undefined,true)
  const actor=devices.pair(ticket,'配对设备',false)
  const id=String(devices.get(actor.key)!.id)
  const until=devices.setupUntil(id)
  assert(until>0)
  t.mock.method(Date,'now',()=>until+1)
  assert.equal(devices.setupUntil(id),0)
  assert(devices.get(actor.key))
})
