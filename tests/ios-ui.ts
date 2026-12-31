// Browser-side iPhone integration against an isolated API. Only the WK bridge and
// native request transport are simulated. Swift tests cover packet and host handling.
import {build} from 'esbuild'
import {resolve} from 'node:path'
import {randomBytes,randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {unzipSync} from 'fflate'
import {allowedRoute,csp} from '../shared/bridge.ts'
import {startServer} from '../server/http.ts'
import {pairCode} from '../server/pair.ts'
import {tempDir} from '../server/process.ts'
import {info} from './support.ts'
import {launchUI,shots,touch} from './ui-engine.ts'

const web=resolve('dist/web')
const files=await build({entryPoints:['web/app.tsx'],bundle:true,minify:true,platform:'browser',
  target:'es2022',jsx:'automatic',write:false,outfile:'fixture.js',define:{
    'process.env.NODE_ENV':'"production"','location.protocol':'"heliu-ios:"','location.hostname':'"app"'}})
const js=Buffer.from(files.outputFiles.find(f=>f.path.endsWith('.js'))!.contents)
const browser=await launchUI()
const dir=tempDir()
const host=await startServer({dir:dir.dir,web,port:0,info:{...info,sandbox:false},demoMs:300,
  invoke:async()=>{throw Error('This test never calls models')}})
const ticket=host.link().split('#ticket=')[1]
const fingerprint=randomBytes(32).toString('hex')
const invite=pairCode('100.100.10.15',43210,fingerprint,ticket,Date.now()+590000)
const site='https://ios-test.invalid'
const device=randomUUID()
const events:string[]=[]
let display:Record<string,string>={}
const errors:string[]=[]
let auth='',scope=randomUUID(),download:string[]=[]
let stage='launch'
const p=await browser.newPage({...touch,viewport:{width:390,height:844},locale:'zh-CN',reducedMotion:'reduce'})
const button=(name:string)=>p.getByRole('button',{name,exact:true})
const checkScreen=async (name:string)=>{
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Viewport overflow at '+name)
  await p.screenshot({path:shots+'/ios-'+name+'.png',animations:'disabled'})
}
p.setDefaultTimeout(14000)
p.on('pageerror',e=>errors.push(e.name))
try{
  await p.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.origin!==site||!['/app.js','/index.html','/app.css','/icon.svg'].includes(url.pathname)){
      errors.push('Unexpected network request')
      return route.abort()
    }
    const resource=url.pathname==='/app.js'?{body:js,contentType:'text/javascript'}:{path:resolve(web,url.pathname.slice(1))}
    return route.fulfill({...resource,headers:{'Content-Security-Policy':csp,'Cache-Control':'no-store'}})
  })
  await p.exposeFunction('simulate',async(raw:string)=>{
    const {id,path,body,key,scope:client,lang}=JSON.parse(raw)
    assert(lang==='zh'||lang==='en')
    const ok=(data:unknown)=>({id,status:200,text:JSON.stringify(data)})
    events.push(path)
    if(path==='local/hosts')return ok({platform:'iOS',active:auth?device:'',scope,vault:true,
      hosts:auth?[{id:device,name:'测试工作站',address:'100.100.10.15:43210',pin:fingerprint}]:[]})
    if(client!==scope||!/^[0-9a-f]{32}$/.test(key))throw Error('Invalid bridge request')
    if(path==='local/scan')return ok({code:invite})
    if(!allowedRoute(path,!!body))throw Error('Unsupported operation')
    if(path==='session'){
      if(auth||JSON.parse(body).ticket!==invite)throw Error('Unexpected pairing')
      const r=await fetch(host.base+'/api/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ticket,name:'Test'})})
      auth=(await r.json() as {key:string}).key
      assert(auth)
      scope=randomUUID()
      return ok({})
    }
    assert(auth)
    const response=await fetch(host.base+'/api/'+path,{method:body?'POST':'GET',body:body||undefined,
      headers:{'Accept-Language':lang,Authorization:'Bearer '+auth,'Content-Type':'application/json','Idempotency-Key':key,'X-Heliu-Client':'1'},
      signal:AbortSignal.timeout(35000)})
    if(path.includes('/download?')&&response.ok){
      download=Object.keys(unzipSync(new Uint8Array(await response.arrayBuffer())))
      return ok({})
    }
    const text=await response.text()
    if(text.includes(auth)||text.includes(ticket))throw Error('Unexpected credentials in a response')
    return {id,status:response.status,text}
  })
  await p.exposeFunction('preferences',(next:unknown)=>{
    if(next==='read')return display
    assert.deepEqual(Object.keys(next as object).sort(),['art','language','theme'])
    display=next as Record<string,string>
    return true
  })
  await p.addInitScript(()=>{
    const host=window as any
    host.webkit={messageHandlers:{heliu:{postMessage:host.simulate},heliuDisplay:{postMessage:host.preferences}}}
  })
  stage='pair'
  await p.goto(site+'/index.html')
  await p.locator('.identity-row .display-trigger').click()
  assert.equal(await p.locator('html').getAttribute('data-art'),'glass')
  assert.equal(await p.locator('.display-settings input[name="art"]').count(),7)
  await p.locator('.display-settings select').selectOption('en')
  await p.locator('input[name="art"][value="flora"]').check()
  await p.locator('.display-settings [role=switch]').check()
  await p.locator('dialog header button').click()
  await p.evaluate(()=>localStorage.clear())
  await p.reload()
  await p.locator('html[data-art="flora"][data-theme="dark"][lang="en-US"]').waitFor({state:'attached'})
  assert.deepEqual(display,{language:'en',theme:'dark',art:'flora'})
  await p.locator('.identity-row .display-trigger').click()
  await p.locator('.display-settings select').selectOption('zh')
  await p.locator('input[name="art"][value="pixel"]').check()
  await p.locator('.display-settings [role=switch]').uncheck()
  await p.locator('dialog header button').click()
  await button('扫一扫').click()
  await p.locator('.peer strong').waitFor()
  await button('配对并连接').click()
  await p.locator('.bot-hello').waitFor()
  assert.equal(events.filter(v=>v==='session').length,1)
  assert.equal(await p.getByText('在这台电脑上运行').count(),0)
  stage='begin demo'
  await button('打开协作空间列表').click()
  await button('体验离线演示').click()
  await p.locator('.mobile-nav').waitFor()
  await p.getByText('已交付',{exact:true}).first().waitFor({timeout:30000})
  assert.equal(await p.locator('.task').count(),3)
  await checkScreen('board')
  stage='chat'
  await button('群聊').click()
  await p.locator('.chat .msg').last().waitFor()
  assert(await p.locator('.chat .msg').count()>=15)
  await checkScreen('chat')
  await button('搜索群聊消息').click()
  await p.getByLabel('搜索内容').fill('温度')
  await p.locator('.chat .msg').filter({hasText:'温度'}).first().waitFor()
  stage='files'
  await button('交付物').click()
  await p.locator('.results .fileline').first().waitFor()
  assert.equal(await p.locator('.results .fileline').count(),3)
  await checkScreen('files')
  await p.locator('.results .fileline').filter({hasText:'README.md'}).click()
  await p.locator('dialog article').waitFor()
  await checkScreen('readme')
  await p.keyboard.press('Escape')
  await button('打包下载').click()
  for(let i=0;i<70&&!download.length;i++)await delay(100)
  assert(download.some(n=>n.endsWith('README.md')))
  stage='history'
  await button('记录').click()
  await p.getByLabel('搜索完整记录').waitFor()
  await p.setViewportSize({width:320,height:700})
  await checkScreen('history')
  assert(events.some(v=>v.startsWith('sync?')))
  assert(events.some(v=>v.includes('/file?')))
  assert.deepEqual(errors,[])
  console.log('iOS UI · simulated WK bridge, real loopback API, pairing, demo, sync, board, chat, search, file preview, ZIP and history passed')
}catch(e){
  console.error('Phone test stage',stage,'errors',errors,'total operations',events.length)
  await p.screenshot({path:shots+'/ios-failure.png'}).catch(()=>{})
  throw e
}finally{
  await browser.close()
  await host.close()
  dir.clean()
}
