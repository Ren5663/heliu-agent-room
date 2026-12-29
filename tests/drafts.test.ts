import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {Drafts,lifetime} from '../web/drafts.ts'
import type {DraftVault,LocalDocument} from '../web/drafts.ts'
import {str,safeContent,reusable} from '../server/validate.ts'
import {redact,RunError} from '../server/process.ts'
import {decode} from '../server/cli.ts'
import {testService} from './support.ts'

function memory(){
  let saved:LocalDocument[]|undefined
  const vault:DraftVault={
    read:async()=>saved?structuredClone(saved):undefined,
    write:async entries=>{saved=structuredClone(entries)},
    remove:async()=>{saved=undefined}
  }
  return vault
}
test('草稿明确启用后才写入，恢复停在确认，过期和疑似敏感内容不保存',async()=>{
  const a=new Drafts(),vault=memory()
  await a.attach(vault)
  a.change('r1',{body:'第一期建议',origin:{cycle:1,done:false,next:false},files:[{path:'draft.md',content:'附注'}]})
  await a.flush()
  assert.equal(await vault.read(),undefined)
  await a.enable(true)
  a.change('r2',{body:'密'+'码'+'=示例'})
  a.change('r3',{body:'附件太大',files:[{path:'draft.md',content:'字'.repeat(184000)}]})
  await a.flush()
  const stored=await vault.read()
  assert.equal(stored?.length,2)
  a.close()
  const b=new Drafts()
  await b.attach(vault)
  assert.equal(b.current('r1').restored,true)
  assert.equal(b.current('r1').files[0].content,'附注')
  assert.equal(b.current('r1').origin?.cycle,1)
  assert.equal(b.current('r3').missing,1)
  assert.deepEqual(b.current('r3').files,[])
  b.close()
  await vault.write(stored!.map(d=>({...d,value:{...d.value,at:Date.now()-lifetime-1}})))
  const c=new Drafts()
  await c.attach(vault)
  assert.equal(c.marked().size,0)
  assert.deepEqual(await vault.read(),[])
  await c.enable(false)
  assert.equal(await vault.read(),undefined)
  c.close()
})
test('丢回执后重开，查到已送达只清本次，迟到的回执不清新版',async()=>{
  const before=new Drafts(),vault=memory()
  await before.attach(vault)
  await before.enable(true)
  before.change('assistant',{body:'发出去的需求'})
  await before.markSending('assistant',before.current('assistant'),'first')
  before.close()
  const after=new Drafts()
  await after.attach(vault)
  assert.equal(after.current('assistant').pending,'first')
  assert.equal(await after.reconcile(async values=>values),1)
  after.change('r1',{body:'草稿第一版'})
  await after.markSending('r1',after.current('r1'),'second')
  await after.reconcile(async values=>{after.change('r1',{body:'草稿第二版'});return values})
  assert.equal(after.current('r1').body,'草稿第二版')
  assert.equal(after.current('r1').pending,undefined)
  await after.flush()
  after.close()
})
test('发送确认接口仅返回本机、当前配对的已送达编号，不产生新的副作用',async t=>{
  const s=await testService()
  t.after(()=>s.cleanup())
  async function device(){
    const ticket=s.link().split('#ticket=')[1]
    const response=await fetch(s.base+'/api/session',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({ticket})})
    const {key}=await response.json() as {key:string}
    return (route:string,data:unknown,id=randomBytes(16).toString('hex'))=>fetch(s.base+'/api/'+route,{method:'POST',
      headers:{'content-type':'application/json',authorization:'Bearer '+key,'idempotency-key':id},body:JSON.stringify(data)})
  }
  const a=await device(),b=await device()
  const id=randomBytes(16).toString('hex')
  const item={op:'demo',track:true}
  assert.equal((await a('assistant',item,id)).status,200)
  assert.equal((await a('assistant',item,id)).status,200)
  const requested={op:'received',keys:[id,randomBytes(16).toString('hex')]}
  assert.deepEqual(await (await a('studio',requested)).json(),{keys:[id]})
  assert.deepEqual(await (await b('studio',requested)).json(),{keys:[]})
  assert.equal(s.store.list().length,1)
})

test('配对、云平台、VPN 与 HTTP 授权信息不进入文件、草稿或诊断',async()=>{
  const key=randomBytes(28).toString('hex')
  const values=['tskey-'+'auth-'+key,'tskey-'+'client-'+key,'ghr'+'_'+key,'xoxb'+'-'+key,
    'Basic '+Buffer.from('tester:'+key).toString('base64'),'Bearer '+key,'#ticket='+key,
    'ASIA'+key.slice(0,16).toUpperCase(),'ya29.'+key,'eyJ'+key+'.eyJ'+key+'.'+key,'HD1-'+key]
  const a=new Drafts(),vault=memory()
  await a.attach(vault)
  await a.enable(true)
  for(const [i,value] of values.entries()){
    assert.throws(()=>str('请检查 '+value,'说明'),/凭据/)
    assert.throws(()=>safeContent(value),/凭据/)
    assert.equal(redact('消息 '+value+' 结束'),'[已隐藏]')
    a.change('d'+i,{body:'保存 '+value})
  }
  const labels=['验证码：'+key,'passphrase = "one '+key+'"','授权 https://example.invalid/?access_token='+key]
  for(const [i,value] of labels.entries()){
    assert.throws(()=>reusable(value),/凭据/)
    assert.ok(!redact(value).includes(key))
    a.change('p'+i,{body:value})
  }
  a.change('a1',{body:'basic functionality works',files:[{path:'draft.md',content:values[0]}]})
  await a.flush()
  const visible=await vault.read()
  assert.equal(visible?.length,1)
  assert.equal(visible?.[0].value.missing,1)
  assert.equal(visible?.[0].value.body,'basic functionality works')
  assert.deepEqual(visible?.[0].value.files,[])
  assert.ok(!redact('start\n-----BEGIN '+'PRIVATE KEY-----\n'+key+'\ntruncated').includes(key))
  a.close()
})
test('CLI 返回的任意诊断文本不会透传给群聊，仍保留登录和配额分类',()=>{
  const opaque=randomBytes(23).toString('hex')
  for(const provider of ['codex','antigravity','claude'] as const){
    for(const [message,category] of [['anonymous',undefined],['login required','login'],['rate limit','quota']] as const){
      assert.throws(()=>decode(provider,'',message+' '+opaque,1),e=>e instanceof RunError&&!e.message.includes(opaque)&&e.fault===category)
    }
  }
})
