import {auditUI,launchUI,shots,touch} from './ui-engine.ts'
import type { Page } from 'playwright-core'
import { resolve,join } from 'node:path'
import { readFileSync,mkdirSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { startServer } from '../server/http.ts'
import { tempDir } from '../server/process.ts'
import { info,until } from './support.ts'
import type { Run } from '../shared/types.ts'

// Use the production HTTP, persistence and scheduler. Only the model responses are fixtures.
const dir=tempDir()
const runs:Run[]=[]
const unexpected:string[]=[]
const service=await startServer({dir:dir.dir,web:resolve('dist/web'),info,port:0,demoMs:250,
  invoke:async(_call,r,run)=>{
    runs.push(run)
    await delay(55)
    if(run.kind==='draft')return {data:{route:'single',message:'交给擅长核心开发的 Codex，其他人只复核。',tasks:[
      {id:'T1',owner:'a1',title:'更新说明',brief:'完成说明',category:'core',reason:'熟悉接口',acceptance:'内容完整',paths:['README.md'],deps:[]}]}}
    if(run.kind==='work')return {data:{action:'submit',message:'更新了说明',edits:[{op:'write',path:'README.md',
      content:'# 交付文档 v'+r.cycle+'\n\n**接口说明**\n\n| 名称 | 类型 |\n| - | - |\n| a | number |\n\n![外部](https://outside.invalid/img)\n<script>window.pwned=1</script>\n\n[跳转](javascript:alert(1))\n'}]}}
    if(run.kind==='triage')return {data:{message:'已核对参考附件',action:'apply'}}
    return {data:{message:'核实并通过',decision:'pass'}}
  }})
const browser=await launchUI()
const out=shots
mkdirSync(out,{recursive:true})
const errs:string[]=[]
const worker=async(width:number,url:string)=>{
  const context=await browser.newContext({...(width<800?touch:{}),viewport:{width,height:width<800?844:900},locale:'zh-CN',reducedMotion:'reduce'})
  const p=await context.newPage()
  p.setDefaultTimeout(6000)
  p.on('pageerror',e=>errs.push(e.message))
  p.on('dialog',async d=>{errs.push(d.message());await d.dismiss()})
  await p.route('**/*',route=>{
    const dest=new URL(route.request().url())
    if(dest.origin===service.base)return route.continue()
    unexpected.push(dest.hostname)
    return route.abort()
  })
  await p.goto(url,{waitUntil:'domcontentloaded'})
  return p
}
const button=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
const shot=async(p:Page,name:string)=>{
  await p.evaluate(()=>document.fonts.ready)
  await p.waitForTimeout(130)
  await p.screenshot({path:out+'/'+name+'.png',animations:'disabled'})
}
const issues:string[]=[]
async function audit(p:Page,name:string){
  const extra=await p.evaluate(()=>[...document.querySelectorAll('html,body,.work,.chat,.modalcontent,.member-row,.task,.composer,.draft-actions,.compose,.compose>footer,.mobile-nav,.article,.sheet,.history,.results')].filter(el=>el.clientWidth>0&&el.scrollWidth-el.clientWidth>2).map(el=>el.className+' +'+(el.scrollWidth-el.clientWidth)))
  if(extra.length)issues.push(name+' 溢出 '+extra.join(', '))
  if(!process.env.HELIU_SKIP_AXE){
    for(const v of await auditUI(p))issues.push(name+' '+v.id+' '+v.nodes.slice(0,6).map(n=>n.target.join('/')+' '+(n.failureSummary??'').slice(0,175)).join('\n'))
  }
}
const {master}=JSON.parse(readFileSync(join(dir.dir,'control.json'),'utf8'))
const admin=async(path:string,data?:unknown)=>(await fetch(service.base+'/api/'+path,{headers:{authorization:'Bearer '+master,'Content-Type':'application/json'},method:data?'POST':'GET',body:data?JSON.stringify(data):undefined})).json()
let page:Page|undefined
try{
  const p=page=await worker(1440,service.link())
  await button(p,'新建协作室').click()
  await button(p,'开始协作').waitFor()
  assert.equal(new URL(p.url()).hash,'')
  await shot(p,'welcome')
  await audit(p,'start')
  await p.setViewportSize({width:360,height:740})
  await p.locator('.member-line').nth(1).click()
  await button(p,'设为 Leader').click()
  await p.locator('.member-row').nth(1).locator('.lead').waitFor()
  await shot(p,'skills')
  await audit(p,'phone-start')
  await p.locator('.member-line').nth(1).click()
  await p.setViewportSize({width:1440,height:900})
  await p.locator('.compose textarea').fill('让 Codex 整理一份接口说明')
  await p.getByPlaceholder('留空时根据任务目标命名').fill('安全阅读与协作')
  await p.locator('.inputfiles input').first().setInputFiles({name:'format.txt',mimeType:'text/plain',buffer:Buffer.from('请用表格说明')})
  await p.locator('.filepick').waitFor()
  await p.locator('.compose .options summary').click()
  await p.getByLabel('验收方式').selectOption('static')
  const route=p.getByLabel('派工方式')
  assert.equal(await route.inputValue(),'auto')
  await route.selectOption('team')
  assert.equal(await p.getByLabel('团队协商轮数').isEnabled(),true)
  await route.selectOption('single')
  assert.equal(await p.getByLabel('团队协商轮数').isDisabled(),true)
  await p.getByLabel('执行前由我确认计划').check()
  await button(p,'开始协作').click()
  await button(p,'通过计划').waitFor()
  assert.deepEqual(runs.map(r=>[r.actor,r.kind]),[['a2','draft']])
  const id=service.store.list()[0].id
  const {ticket}=await admin('link',{viewer:true}) as {ticket:string}
  const phone=await worker(390,service.base+'/#ticket='+ticket)
  await phone.locator('.task').waitFor()
  assert.equal(await button(phone,'通过计划').count(),0)
  assert.equal(await phone.getByLabel('发送群消息').count(),0)
  await shot(p,'plan')
  await audit(p,'gate')
  await audit(phone,'viewer')
  await p.locator('.queue-link').click()
  await p.locator('.upcoming textarea').fill('把接口示例改为 Python')
  await button(p,'加入队列').click()
  await button(p,'编辑后续任务').click()
  await p.locator('.upcoming textarea').fill('把接口示例改为 JavaScript')
  await button(p,'保存更改').click()
  await button(p,'改为自动接续').click()
  await button(p,'改为手动开始').waitFor()
  await shot(p,'queue')
  await audit(p,'upcoming')
  await button(p,'移出队列').click()
  await button(p,'确认移除').click()
  await p.locator('.queue-entry').waitFor({state:'detached'})
  await p.keyboard.press('Escape')
  await p.getByLabel('消息用途').selectOption('suggestion')
  await p.getByLabel('关联任务').selectOption('T1')
  await p.locator('.chat input[type=file]').setInputFiles({name:'hint.md',mimeType:'text/markdown',buffer:Buffer.from('# 补充条件\n\n示例文字')})
  await p.locator('.chatfiles button').waitFor()
  await p.getByLabel('发送群消息').fill('请结合附件给出的背景')
  await button(p,'发送消息').click()
  await p.locator('.chat .receipt.queued').waitFor()
  await button(p,'通过计划').click()
  let room=await until(service.store,id,r=>r.status==='finished')
  assert.equal(room.inbox?.[0].state,'applied')
  assert.equal(room.fileRevision,1)
  assert.deepEqual(runs.map(r=>r.kind),['draft','triage','work','review','audit','report'])
  assert.equal(runs.filter(r=>r.kind==='work').length,1)
  await phone.getByText('已交付',{exact:true}).first().waitFor()
  await phone.locator('.checkstrip').filter({hasText:'未执行程序测试'}).waitFor()
  await phone.locator('.mobile-nav .unread').waitFor()
  await button(phone,'群聊').click()
  await phone.locator('.mobile-nav .unread').waitFor({state:'detached'})
  await phone.getByText('当前为只读记录').waitFor()
  await button(phone,'搜索群消息').click()
  await phone.getByLabel('搜索内容').fill('结合附件')
  await phone.getByText('请结合附件给出的背景',{exact:false}).first().waitFor()
  await shot(phone,'viewer')
  await button(phone,'交付物').click()
  const verdict=phone.locator('.results .testlog summary').first()
  await verdict.waitFor()
  assert.match(await verdict.innerText(),/未执行程序测试/)
  assert.doesNotMatch(await verdict.innerText(),/无通过|0 项测试通过/)
  await phone.locator('.results .fileline').first().click()
  await phone.locator('dialog article table').waitFor()
  assert.equal(await phone.locator('article script, article img, article a').count(),0)
  assert.equal(await phone.evaluate(()=>Object.hasOwn(window,'pwned')),false)
  await shot(phone,'doc')
  await audit(phone,'markdown')
  await phone.keyboard.press('Escape')
  await button(p,'运行记录').click()
  await p.getByRole('button',{name:/我的补充/}).click()
  await p.locator('.input-response').waitFor()
  await p.locator('.input-note .reference').click()
  await p.locator('article h2').getByText('补充条件').waitFor()
  await p.keyboard.press('Escape')
  await p.getByLabel('消息用途').selectOption('question')
  await p.getByLabel('选择收件人').selectOption('all')
  await p.getByLabel('发送群消息').fill('如何验证的？')
  await button(p,'发送消息').click()
  room=await until(service.store,id,r=>r.status==='finished'&&r.inbox?.length===2)
  assert.equal(room.fileRevision,1)
  assert.deepEqual(runs.slice(-2).map(r=>[r.actor,r.kind]),[['a2','triage'],['a1','answer']])
  await p.getByLabel('消息用途').selectOption('next')
  await p.getByLabel('发送群消息').fill('增加一版新说明')
  await button(p,'提交下一项任务').click()
  await button(p,'通过计划').click()
  await until(service.store,id,r=>r.status==='finished'&&r.cycle===2)
  await button(p,'运行记录').click()
  await p.getByLabel('历史成果').selectOption('1')
  await p.locator('.snapshot .input-note .reference').first().click()
  await p.locator('article h2').getByText('补充条件').waitFor()
  await p.keyboard.press('Escape')
  await p.locator('.snapshot .results .fileline').first().click()
  await p.getByText('交付文档 v1',{exact:true}).waitFor()
  await p.keyboard.press('Escape')
  const dl=p.waitForEvent('download')
  await p.locator('.snapshot .exports button').nth(1).click()
  const file=await dl
  const report=readFileSync((await file.path())!,'utf8')
  assert.match(report,/整理一份接口说明/)
  assert.doesNotMatch(report,/增加一版新说明/)
  await p.keyboard.press('Escape')
  await p.locator('.tabs button').nth(1).click()
  await p.locator('.results .fileline').first().click()
  await p.locator('.codeview .added').first().waitFor()
  await button(p,'阅读').click()
  await p.getByText('交付文档 v2',{exact:true}).waitFor()
  await p.keyboard.press('Escape')
  await button(p,'任务看板').click()
  await p.locator('.task').first().click()
  await p.locator('dialog').waitFor()
  await audit(p,'task')
  await p.keyboard.press('Escape')
  await button(p,'深色主题').click()
  await audit(p,'dark')
  for(const width of [320,390,740,912,1280]){
    await p.setViewportSize({width,height:760})
    await audit(p,'board-'+width)
    if(width<700){
      await button(p,'群聊').click()
      await p.getByLabel('消息用途').selectOption('question')
      await audit(p,'chat-'+width)
      await button(p,'看板').click()
    }
  }
  const devices=await admin('devices') as {viewer:number;id:string}[]
  const other=devices.find(d=>d.viewer)
  assert.ok(other)
  await admin('devices',{id:other.id})
  await phone.locator('.login').waitFor()
  await p.setViewportSize({width:1440,height:900})
  await button(p,'新建协作室').click()
  await button(p,'沿用本群分工和设置').click()
  assert.equal(await p.getByLabel('派工方式').inputValue(),'single')
  await p.locator('.member-row').nth(1).locator('.lead').waitFor()
  assert.equal(await p.locator('.filepick').count(),0)
  await p.keyboard.press('Escape')
  await button(p,'继续编辑').click()
  assert.equal(await p.getByLabel('派工方式').inputValue(),'single')
  await p.locator('.member-row').nth(1).locator('.lead').waitFor()
  await p.keyboard.press('Escape')
  await button(p,'放弃修改并关闭').click()
  await p.getByRole('dialog').waitFor({state:'hidden'})
  await button(p,'体验离线演示').click()
  await button(p,'暂停').click()
  await button(p,'继续').click()
  await button(p,'更多操作').click()
  await p.locator('.popover .danger').click()
  await p.locator('.destructive').click()
  await p.getByText('已取消',{exact:true}).first().waitFor()
  assert.deepEqual(unexpected,[])
  assert.deepEqual(errs,[])
  if(issues.length)throw new Error(issues.join('\n'))
  console.log('浏览器通过 · 真实前后端 + 模拟模型 · 双客户端同步、Leader、审批、附件、追问、历史交付、下载、撤销、暂停取消、响应式与可访问性')
}catch(error){
  if(page&&!page.isClosed())await shot(page,'failure')
  console.error(issues.slice(0,8),errs)
  throw error
}finally{
  await browser.close()
  await service.close()
  dir.clean()
}
