import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {setTimeout as wait} from 'node:timers/promises'
import {canNotify,checkEvery,manifestName,newer,packages,preferences,releaseRoot,selectOffer,shouldCheck,stableVersion} from '../shared/updates.ts'
import {roomVersion} from '../shared/types.ts'
import {checkRelease,downloadRelease,parseManifest,redirect} from '../server/updates.ts'
import {DesktopUpdates} from '../clients/desktop/updates.ts'
import {fixture,record,sample} from './update-vectors.ts'

test('stable channel compares numeric versions, ignores malformed versions and prereleases',()=>{
  for(const v of ['02.3.4','2.3','1.2.3-beta','1.3.1\n','3.0.1.1','1.0.0/abc',null,'v4.9.0','100000.34.5','+8.8.8'])assert(!stableVersion(v))
  for(const [a,b] of [['1.10.0','1.9.9'],['3.0.0','2.99.99'],['2.1.11','2.1.2']]){
    assert(newer(a,b));assert(!newer(b,a));assert(!newer(a,a))
  }
  const now=10*checkEvery
  const p=preferences({last:now,auto:true,later:'1.9.8',until:now+2*checkEvery,skip:'1.9.9'},now)
  assert(!canNotify(p,'1.9.8',now));assert(canNotify(p,'1.9.8',now+2*checkEvery))
  assert(!canNotify(p,'1.9.9',now+20*checkEvery));assert(canNotify(p,'1.10.0',now))
  assert(!shouldCheck(p,'1.3.0',now));assert(shouldCheck(p,'1.3.0',now+checkEvery))
  assert(!shouldCheck({...p,auto:false},'1.3.0',now+2*checkEvery))
  assert(!shouldCheck({...p,seen:'1.9.9'},'1.3.0',now))
  assert(shouldCheck({...p,seen:'1.10.0'},'1.3.0',now))
  assert.equal(preferences({auto:false,last:Number.MAX_VALUE,skip:'x'},now).last,0)
})
test('only signed, bounded, exact project and package manifests are accepted',()=>{
  const {bytes,key}=fixture()
  assert.deepEqual(parseManifest(bytes,key),record())
  assert.throws(()=>parseManifest(bytes),/签名/)
  const {payload,signature}=JSON.parse(bytes.toString())
  for(const bad of [Buffer.alloc(32769),Buffer.from(JSON.stringify({signature,payload:payload.slice(4)})),Buffer.from('{}'),Buffer.from('null')]){
    assert.throws(()=>parseManifest(bad,key),/签名/)
  }
  const r=record()
  for(const invalid of [{...r,schema:2},{...r,project:'someone/else'},{...r,version:'2.3.4+nightly'},{...r,notes:['\u202erelease']},
    {...r,notesEn:[]},{...r,notesEn:[1]},{...r,notesEn:["\u202e"]},
    {...r,files:{}},{...r,files:{...r.files,'a.exe':r.files[packages[0]]}},
    {...r,files:{...r.files,[packages[0]]:{...r.files[packages[0]],size:0}}}]){
    const f=fixture(invalid)
    assert.throws(()=>parseManifest(f.bytes,f.key),/签名/)
  }
})
test('redirect allowlist and native requests cannot send host cookies or accept arbitrary URLs',async()=>{
  const direct=releaseRoot+'/download/v1.3.0/'+manifestName
  const cdn='https://release-assets.githubusercontent.com/github-production-release-asset/123/sample'
  assert(redirect(new URL(direct),manifestName,0))
  assert(redirect(new URL(cdn),manifestName,1))
  for(const bad of [direct.replace('/v1.3.0/','/v2-beta/'),direct+'?bad',direct.replace('github.com','github.com.example'),
    direct.replace('https','http'),direct.replace('github.com','api.github.com'),cdn.replace('.com/','.com:8080/'),cdn.replace('https://','https://user@'),
    'https://127.0.0.1/','file:///x','https://objects.githubusercontent.com/a']){
    assert(!redirect(new URL(bad),manifestName,0))
  }
  let calls=0
  await assert.rejects(checkRelease(async(url,init)=>{
    calls++
    assert.equal(String(url),releaseRoot+'/latest/download/'+manifestName)
    assert.equal(init?.credentials,'omit')
    const h=new Headers(init?.headers)
    assert(!h.has('Cookie')&&!h.has('Authorization')&&!h.has('X-Heliu-Client'))
    return new Response(null,{status:302,headers:{location:'https://example.invalid/no'}})
  }),/GitHub/)
  assert.equal(calls,1)
})
test('signed hashes are checked before publish, cancellation and collisions leave no partials',async()=>{
  const folder=mkdtempSync(join(tmpdir(),'heliu-update-'))
  const r=record(),name='Heliu-macOS-x64.zip'
  const transport:typeof fetch=async()=>new Response(new Uint8Array(sample))
  try{
    for(const data of [sample.subarray(1),Buffer.alloc(sample.length),Buffer.concat([sample,sample])]){
      await assert.rejects(downloadRelease(r,name,folder,{transport:async()=>new Response(new Uint8Array(data))}),/校验/)
    }
    await assert.rejects(downloadRelease(r,'../test',folder,{transport}),/平台/)
    await assert.rejects(downloadRelease({...r,version:roomVersion},name,folder,{transport}),/平台/)
    const cancel=new AbortController()
    await assert.rejects(downloadRelease(r,name,folder,{signal:cancel.signal,progress:()=>cancel.abort(),transport}),/已取消/)
    assert.deepEqual(readdirSync(folder),[])
    const path=await downloadRelease(r,name,folder,{transport})
    assert.deepEqual(readFileSync(path),sample)
    writeFileSync(path,'existing')
    await assert.rejects(downloadRelease(r,name,folder,{transport}),/已存在/)
    assert.equal(readFileSync(path,'utf8'),'existing')
    assert.equal(readdirSync(folder).length,1)
  }finally{rmSync(folder,{recursive:true,force:true})}
})
test('desktop update requires native selection, pins OS and arch, does not execute anything',async()=>{
  const r=record(),events:string[]=[]
  for(const arch of ['x64','arm64']){
    assert.equal(selectOffer(r,'win32',arch).file,'Heliu-Setup-Windows-'+arch+'.exe')
    assert.equal(selectOffer(r,'darwin',arch).file,'Heliu-macOS-'+arch+'.zip')
    assert.equal(selectOffer(r,'linux',arch).file,'Heliu-Server-linux-'+arch+'.tar.gz')
  }
  const folder=mkdtempSync(join(tmpdir(),'heliu-desktop-update-'))
  try{
    const local=new DesktopUpdates({choose:async file=>{events.push('choose '+file);return folder},
      show:file=>events.push('reveal '+file),page:async url=>{events.push('page '+url)}},'win32','arm64',
      async()=>r,async(r,name,dir,options)=>downloadRelease(r,name,dir,{...options,transport:async()=>new Response(new Uint8Array(sample))}))
    await assert.rejects(local.run({action:'download',version:r.version}))
    await assert.rejects(local.run({action:'check',url:'https://example.invalid'}))
    await local.run({action:'check'})
    await assert.rejects(local.run({action:'download',version:'1.3.0'}))
    await local.run({action:'download',version:r.version,portable:true})
    for(let i=0;i<100;i++){
      const value=await local.run({action:'status'}) as {progress:{state:string}}
      if(value.progress.state==='ready')break
      await wait(15)
    }
    assert.deepEqual(events,['choose Heliu-Windows-arm64.zip'])
    await local.run({action:'reveal',version:r.version})
    assert(events[1].endsWith('Heliu-27.10.1-Windows-arm64.zip'))
    await local.run({action:'page',version:r.version})
    assert.equal(events[2],'page '+releaseRoot+'/tag/v27.10.1')
  }finally{rmSync(folder,{recursive:true,force:true})}
})
