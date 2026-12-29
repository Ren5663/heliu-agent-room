import {launchUI,shots,touch} from './ui-engine.ts'
import {resolve,join} from 'node:path'
import {mkdirSync,readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {startServer} from '../server/http.ts'
import {tempDir} from '../server/process.ts'
import {info} from './support.ts'
import type {Info} from '../shared/types.ts'

const temp=tempDir()
const catalog:Info=structuredClone({...info,now:Date.now(),version:'1.2.0',cliSetup:true})
for(const key of Object.keys(catalog.cli) as (keyof Info['cli'])[])catalog.cli[key]={installed:false,signedIn:false,version:'',help:'login'}
let calls=0
const server=await startServer({dir:temp.dir,web:resolve('dist/web'),port:0,info:catalog,
  install:async(tool,signal,send)=>{
    calls++
    assert.equal(tool,'claude')
    send?.({phase:'download',bytes:163230040,total:326460080})
    await delay(calls===1?18000:350,undefined,{signal})
    catalog.cli.claude={installed:true,signedIn:false,help:'claude auth login',version:'2.1.358'}
    return 'fixture'
  },invoke:async()=>{throw Error('No live models in browser tests')}})
const browser=await launchUI()
const folder=shots
mkdirSync(folder,{recursive:true})
const errors:string[]=[]
const p=await browser.newPage({...touch,viewport:{width:375,height:790},locale:'zh-CN'})
const button=(name:string)=>p.getByRole('button',{name,exact:true})
const shot=async(name:string)=>p.screenshot({path:join(folder,name+'.png'),animations:'disabled'})
p.setDefaultTimeout(10000)
p.on('pageerror',e=>errors.push(e.message))
try{
  const m=JSON.parse(readFileSync(join(temp.dir,'control.json'),'utf8')).master
  const r=await fetch(server.base+'/api/link',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+m},body:JSON.stringify({setup:true})})
  const {ticket}=await r.json() as {ticket:string}
  await p.goto(server.base+'/#ticket='+ticket)
  const goal='我的目标在安装期间必须保留'
  await p.locator('.bot-compose textarea').first().fill(goal)
  await button('接入第一个 Agent').click()
  await p.getByText('未安装 CLI',{exact:true}).first().waitFor()
  assert.equal(await button('一键安装').count(),3)
  const card=p.locator('.member-card').filter({hasText:'Claude Code CLI'})
  const install=card.getByRole('button',{name:'一键安装'})
  await install.click()
  await button('取消').click()
  assert.equal(calls,0)
  await install.click()
  await button('确认安装').click()
  await p.locator('.cli-download').waitFor()
  await p.getByText(/50%.*155.7/).waitFor()
  await shot('mobile-install')
  await button('取消安装').click()
  await p.getByText('已取消安装。').waitFor()
  await install.click()
  await button('确认安装').click()
  await card.getByText('待登录',{exact:true}).waitFor()
  assert.equal(await card.locator('.cmdline code').textContent(),'./room login claude')
  catalog.cli.claude.signedIn=true
  await button('重新检测').click()
  await card.getByText('已登录',{exact:true}).waitFor()
  await button('关闭').click()
  await p.getByTitle('协作设置').click()
  await button('逐个配置成员').click()
  await p.locator('.teamlist .member-row').filter({hasText:'Claude Code'}).first().waitFor()
  assert.equal(await p.locator('.compose textarea').first().inputValue(),goal)
  assert(await button('开始协作').isEnabled())
  await p.keyboard.press('Escape')
  await button('放弃修改并关闭').click()
  assert.equal(await p.locator('.bot-compose textarea').inputValue(),goal)
  await p.setViewportSize({width:320,height:720})
  await p.locator('.machine').evaluate((el:HTMLButtonElement)=>el.click())
  await p.locator('dialog .member-card').first().waitFor()
  const overflow=await p.evaluate(()=>Array.from(document.querySelectorAll('dialog,.modalcontent,.member-card,.cli-help,.cmdline,.cli-intro')).filter(el=>el.scrollWidth>el.clientWidth+2).map(el=>el.className))
  assert.deepEqual(overflow,[])
  assert.equal(calls,2)
  assert.deepEqual(errors,[])
  console.log('VPS setup UI · operator grant, confirm, cancel, retry, auth refresh, automatic team and draft preservation passed')
}catch(e){
  await shot('setup-error')
  console.error((await p.locator('body').innerText()).slice(-370))
  throw e
}finally{
  await browser.close();await server.close();temp.clean()
}
