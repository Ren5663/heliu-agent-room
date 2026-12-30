import {alternateView,auditUI,launchUI,shots,touch} from './ui-engine.ts'
import {resolve} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'
import type {Page} from 'playwright-core'
import {tempDir} from '../server/process.ts'
import {startServer} from '../server/http.ts'
import {until} from './support.ts'
import {catalogInfo} from './model-fixture.ts'
import type {Run} from '../shared/types.ts'

const temp=tempDir()
const issues:string[]=[]
const calls:Run[]=[]
const planners:string[]=[]
// Hold both workers until the observer has captured the active board.
let resumeWork!:()=>void
const work=new Promise<void>(resolve=>{resumeWork=resolve})
const goal='请用三个 Codex 会话整理一份旅行清单，附上可复用的行前检查表。'
const info=catalogInfo()
const service=await startServer({dir:temp.dir,web:resolve('dist/web'),info,port:0,concurrency:3,sandbox:false,
  intake:async call=>{
    planners.push([call.agent.provider,call.agent.model,call.agent.effort].join('/'))
    await delay(80)
    if(call.prompt.includes('你好，助理'))return {data:{action:'clarify',message:'你好。想先从哪一项开始？'}}
    return {data:{action:'dispatch',message:'我会留意清单是否实用，并请团队单独核对遗漏项。',title:'旅行清单',space:'旅行计划',category:'docs',leader:'a2'}}
  },
  invoke:async(_call,r,j)=>{
    calls.push(j)
    await delay(100)
    if(j.kind==='draft')return {data:{message:'把准备事项和出发前的核对表分开，两份文档交叉检查。',route:'team'}}
    if(j.kind==='discuss')return {data:{message:j.actor==='a1'?'我来梳理资料和准备事项。':'我来制作一页可以直接勾选的检查表。'}}
    if(j.kind==='plan')return {data:{message:'两人并行写清单和检查表，我负责核对交付。',tasks:[
      {id:'T1',owner:'a1',title:'整理出行准备事项',category:'analysis',brief:'按场景分类',reason:'擅长规划',acceptance:'有明确时间和负责人',paths:['准备.md'],deps:[]},
      {id:'T2',owner:'a3',title:'制作行前检查表',category:'docs',brief:'按出发顺序组织',reason:'负责模板制作',acceptance:'可勾选复用',paths:['清单.md'],deps:[]}
    ]}}
    if(j.kind==='work')await work
    if(j.kind==='work')return {data:{action:'submit',message:'已整理文件，供同伴复核。',edits:[{op:'write',path:j.task==='T1'?'准备.md':'清单.md',
      content:'# 旅行准备\n\n- [ ] 核对证件\n- [ ] 检查充电器\n\n| 项目 | 金额（元） |\n|---|---|\n| 预算 | 1234.5 |\n\n第 '+r.cycle+' 期'}]}}
    if(j.kind==='report')return {data:{message:'出行准备事项和行前检查表都已整理好。打开「清单.md」就能逐项核对，出发前别忘了检查证件。'}}
    if(j.kind==='triage')return {data:{message:'建议在出发前一天再次核对证件有效期。',action:'respond'}}
    return {data:{decision:'pass',message:'分类清楚，已核对两份文档。'}}
  }})
const browser=await launchUI()
const view=async(width:number,height:number)=>{
  const context=await browser.newContext({...(width<800?touch:{}),viewport:{width,height},locale:'zh-CN',reducedMotion:'reduce'})
  const p=await context.newPage()
  p.setDefaultTimeout(11000)
  p.on('pageerror',e=>issues.push(e.message))
  await p.route('**/*',route=>{
    if(new URL(route.request().url()).origin===service.base)return route.continue()
    issues.push('unexpected request')
    return route.abort()
  })
  await p.goto(service.link(),{waitUntil:'domcontentloaded'})
  await p.locator('.personal').waitFor()
  return p
}
const button=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
async function audit(p:Page,name:string,axe=false){
  await p.evaluate(()=>document.fonts.ready)
  await p.waitForTimeout(170)
  await p.screenshot({path:shots+'/bot-'+name+'.png',animations:'disabled'})
  if(['chat','board-live','desktop-board'].includes(name))await alternateView(p,'bot-'+name)
  const over=await p.evaluate(()=>[...document.querySelectorAll('html,body,.personal,.bot-stream,.bot-compose,.bot-line,.bot-outcome,.barhead,.brief-form,.sheet,.work,.work-inner,.mobile-nav,.modalcontent,.task,.composer,.chat,.overview,.bot-target')].filter(el=>el.clientWidth&&el.scrollWidth>el.clientWidth+2).map(el=>[el.className,el.scrollWidth-el.clientWidth]))
  if(over.length)issues.push(name+' 水平溢出 '+JSON.stringify(over))
  if(axe&&!process.env.HELIU_SKIP_AXE){
    for(const v of await auditUI(p)){
      issues.push(name+' '+v.id+' '+v.nodes.slice(0,4).map(n=>n.target+' '+n.failureSummary?.slice(0,135)).join())
    }
  }
}
let active:Page|undefined
try{
  const phone=active=await view(390,844)
  await phone.locator('.bot-hello').waitFor()
  await audit(phone,'mobile-empty',true)
  const desk=active=await view(1360,870)
  await desk.locator('.bot-hello').waitFor()
  await audit(desk,'desktop-empty',true)
  active=phone
  await button(phone,'组队示例').click()
  const input=phone.getByLabel('给助理的消息',{exact:true})
  assert.equal(await input.inputValue(),goal)
  assert.equal(await button(phone,'组队示例').count(),0)
  assert.equal(planners.length,0)
  assert.equal(calls.length,0)
  await phone.getByTitle('协作设置').click()
  await phone.getByLabel('协作团队').selectOption('codex')
  await phone.getByLabel('会话数量').selectOption('3')
  await phone.getByRole('switch',{name:'分工后等我确认'}).check()
  await audit(phone,'settings',true)
  assert((await phone.locator('dialog[open]').boundingBox())!.height<=844*.75+1)
  await phone.locator('.brief-form summary').click()
  await phone.getByLabel('助理使用的智能体').selectOption('antigravity')
  await phone.getByLabel('助理使用的模型',{exact:true}).selectOption('gemini-4-neon')
  await phone.getByLabel('助理的思考强度',{exact:true}).selectOption('medium')
  await button(phone,'应用').click()
  await button(phone,'发给你的助理').click()
  await phone.getByText('计划已整理好。',{exact:false}).first().waitFor()
  const room=service.store.list()[0]
  assert.equal(room.status,'waiting')
  assert.equal(service.store.get(room.id).team.length,3)
  assert.equal(calls[0].actor,'a2')
  assert.deepEqual(planners,['antigravity/gemini-4-neon/medium'])
  await desk.getByTitle('协作设置').click()
  await desk.locator('.brief-form summary').click()
  assert.equal(await desk.getByLabel('助理使用的模型',{exact:true}).inputValue(),'gemini-4-neon')
  assert.equal(await desk.getByLabel('助理的思考强度',{exact:true}).inputValue(),'medium')
  await desk.keyboard.press('Escape')
  await audit(phone,'approval',true)
  await phone.locator('.bot-project').last().click()
  await button(phone,'确认计划').waitFor()
  assert.match(await phone.locator('.proghint strong').innerText(),/分工等你确认/)
  assert.match(await phone.locator('.stages [aria-current="step"]').innerText(),/计划/)
  await audit(phone,'board-wait')
  assert.equal(await phone.locator('.st-prompt').count(),0,'可直接处理的分工确认不应用相同提示遮住目标')
  await button(phone,'返回你的助理').click()
  await button(phone,'查看分工').click()
  await phone.locator('.approval-details li').nth(1).waitFor()
  await audit(phone,'review',true)
  await button(phone,'确认并开始').click()
  await phone.locator('.bot-project').last().click()
  await phone.locator('.working').waitFor()
  assert.match(await phone.locator('.stages [aria-current="step"]').innerText(),/实施/)
  await audit(phone,'board-live')
  resumeWork()
  await until(service.store,room.id,r=>r.status==='finished')
  assert.equal(calls.at(-1)?.kind,'report')
  await button(phone,'返回你的助理').click()
  await phone.locator('.delivered').waitFor()
  await audit(phone,'mobile-delivery',true)
  active=desk
  await desk.locator('.delivered').waitFor()
  await audit(desk,'desktop-delivery',true)
  await button(desk,'跟进').click()
  await desk.getByLabel('给助理的消息',{exact:true}).fill('出发前还要注意哪些事情？')
  await button(desk,'发给你的助理').click()
  await phone.getByText('建议在出发前一天',{exact:false}).waitFor()
  active=phone
  await button(phone,'群聊').click()
  await phone.locator('.chat').waitFor()
  await audit(phone,'chat')
  await button(phone,'交付物').click()
  await phone.locator('.results .fileline').first().click()
  await phone.locator('article .amount').first().waitFor()
  assert.equal(await phone.locator('article td.amount').first().textContent(),'1,234.50')
  assert.equal(await phone.locator('article td.amount').first().evaluate(el=>getComputedStyle(el).textAlign),'right')
  await audit(phone,'file')
  await phone.keyboard.press('Escape')
  await button(phone,'返回你的助理').click()
  await phone.getByLabel('给助理的消息',{exact:true}).fill('查看进度')
  await button(phone,'发给你的助理').click()
  await phone.getByText('“旅行清单” · 已完成 · 100%',{exact:false}).waitFor()
  assert.equal(service.store.list().length,1)
  for(const [width,height] of [[320,568],[375,620],[430,932],[820,1000]]){
    await phone.setViewportSize({width,height})
    await audit(phone,'width-'+width)
  }
  await phone.setViewportSize({width:390,height:844})
  await button(phone,'打开协作空间列表').click()
  await audit(phone,'sidebar')
  await button(phone,'深色模式').click()
  await button(phone,'关闭侧栏').click()
  await audit(phone,'dark',true)
  await phone.getByLabel('给助理的消息',{exact:true}).fill('你好，助理')
  await button(phone,'发给你的助理').click()
  await button(phone,'继续对话').waitFor()
  await phone.locator('.bot-target').waitFor()
  await button(phone,'取消跟进').click()
  await button(phone,'继续对话').click()
  assert(await phone.locator('.bot-target').isVisible())
  assert.equal(service.store.list().length,1)
  await button(phone,'取消跟进').click()
  await phone.getByLabel('给助理的消息',{exact:true}).fill('保留团队偏好与草稿')
  await phone.getByTitle('协作设置').click()
  await phone.getByRole('combobox',{name:'项目',exact:true}).selectOption('new')
  await phone.getByLabel('新项目名称').fill('项目测试')
  await button(phone,'逐个设置智能体').click()
  await phone.locator('.compose .member-row').nth(2).waitFor()
  assert.equal(await phone.locator('.compose .member-row').count(),3)
  assert.equal(await phone.locator('.compose .member-row').filter({hasText:'Codex'}).count(),3)
  assert.equal(await phone.locator('.compose textarea').first().inputValue(),'保留团队偏好与草稿')
  await phone.locator('.compose .options summary').click()
  assert(await phone.getByRole('switch',{name:'执行前等我确认计划'}).isChecked())
  await phone.keyboard.press('Escape')
  await button(phone,'放弃修改并关闭').click()
  assert.equal(await phone.getByLabel('给助理的消息',{exact:true}).inputValue(),'保留团队偏好与草稿')
  active=desk
  await desk.locator('.room-item').first().click()
  await desk.locator('.work').waitFor()
  await audit(desk,'desktop-board',true)
  await desk.locator('.goal-line').click()
  await desk.getByText('项目',{exact:true}).waitFor()
  await audit(desk,'workspace')
  assert.deepEqual(issues,[])
  console.log('助理跨设备交付、同引擎会话、计划确认、追问与交付预览通过')
}catch(e){
  if(active)await active.screenshot({path:shots+'/bot-error.png'}).catch(()=>{})
  console.log(JSON.stringify(issues).slice(0,4000))
  throw e
}finally{resumeWork();await browser.close();await service.close();temp.clean()}
