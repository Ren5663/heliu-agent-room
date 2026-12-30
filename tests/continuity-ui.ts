/** Two independent clients, a locally blocked task, lost acknowledgements and navigation failures. */
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {launchUI,shots,touch} from './ui-engine.ts'
import {startServer} from '../server/http.ts'
import {tempDir} from '../server/process.ts'
import {catalogInfo,answer} from './model-fixture.ts'
import {until} from './support.ts'
import type {Page} from 'playwright-core'
import type {Run} from '../shared/types.ts'

const temp=tempDir()
const bugs:string[]=[]
const expect=(ok:boolean,name:string)=>{if(!ok)bugs.push(name);console.log(ok?'PASS':'FAIL',name)}
const running='分别编写封面和附录。'
let release!:()=>void
const wait=new Promise<void>(r=>{release=r})
const calls:Run[]=[]
const service=await startServer({dir:temp.dir,port:0,info:catalogInfo(),web:resolve(process.env.HELIU_TEST_WEB||'dist/web'),concurrency:3,sandbox:false,
  intake:async()=>({data:{action:'clarify',message:'你希望文档面向哪一类读者？'}}),
  invoke:async(_,r,j)=>{
    calls.push(j)
    if(r.goal===running){
      if(j.kind==='draft')return {data:{message:'有两份文档。',route:'team'}}
      if(j.kind==='plan')return {data:{message:'同步编写，交叉检查。',tasks:[
        {id:'T1',title:'确定封面',brief:'为手册设置标题',acceptance:'标题清晰',paths:['封面.md'],owner:'a1',deps:[]},
        {id:'T2',title:'整理附录',brief:'整理目录索引',acceptance:'可查阅',paths:['附录.md'],owner:'a2',deps:[]}
      ]}}
      if(j.kind==='work'&&j.task==='T1')return {data:{action:'block',scope:'task',message:'目标读者是谁？',recommendation:'第一次出行的读者。'}}
      if(j.kind==='work'){
        await wait
        return {data:{action:'submit',message:'附录已整理。',edits:[{op:'write',path:'附录.md',content:'# 附录\n参考资料'}]}}
      }
      return {data:{decision:'pass',message:'已核对分工。'}}
    }
    return {data:answer(j)}
  }})
const browser=await launchUI()
const button=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
async function open(w:number,h:number){
  const p=await browser.newPage({viewport:{width:w,height:h},...(w<800?touch:{}),locale:'zh-CN',reducedMotion:'reduce'})
  p.setDefaultTimeout(10000)
  p.on('pageerror',e=>bugs.push(e.message))
  await p.route('**/*',route=>{
    if(new URL(route.request().url()).origin===service.base)return route.continue()
    bugs.push('unexpected origin')
    return route.abort()
  })
  await p.goto(service.link(),{waitUntil:'domcontentloaded'})
  await p.locator('.personal').waitFor()
  return p
}
async function image(p:Page,name:string){
  await p.evaluate(()=>document.fonts.ready)
  await p.screenshot({path:shots+'/continuity-'+name+'.png',animations:'disabled'})
}
try{
  const desk=await open(1360,860)
  const phone=await open(375,780)
  await phone.locator('.bot-hello').waitFor()
  const compose=phone.getByLabel('给助理的消息',{exact:true})
  await button(phone,'填入示例').click()
  assert.match(await compose.inputValue(),/项目上线清单/)
  await delay(160)
  expect(!service.store.list().length&&!calls.length,'示例只填到输入框，不调用模型')
  await compose.fill('')
  await phone.getByRole('button',{name:/^打开工作台/}).click()
  const search=phone.getByLabel('查找工作台功能')
  await search.fill('  审批  ')
  assert.equal(await phone.locator('.st-tiles button').count(),1)
  await search.press('Enter')
  await phone.locator('.st-focus').waitFor()
  await button(phone,'返回').click()
  assert.equal(await search.inputValue(),'  审批  ')
  await search.fill('完全不存在的名字')
  await button(phone,'显示全部功能').click()
  const allPages=await phone.locator('.st-tiles button').evaluateAll(nodes=>nodes.map(el=>el.getAttribute('data-page')))
  assert.equal(allPages.length,13)
  assert.equal(new Set(allPages).size,13)
  assert(allPages.includes('appearance'))
  await search.fill('主题')
  await search.press('Enter')
  await phone.locator('.display-settings').waitFor()
  await button(phone,'返回').click()
  assert.equal(await search.inputValue(),'主题')
  await search.fill('cli')
  await phone.locator('.st-tiles button[data-page="accounts"]').waitFor()
  await search.press('Escape')
  expect(await search.isVisible()&&await search.inputValue()==='','退出功能筛选保留工作台')
  await button(phone,'关闭').click()
  const task=service.engine.assistant({op:'create',goal:'校对接口文档并验证异常参数。',title:'接口使用说明',provider:'codex',count:2})
  await until(service.store,task.id,r=>r.status==='finished')
  await phone.locator('.delivered .bot-project').waitFor()
  const partial=service.engine.assistant({op:'create',goal:running,title:'出行手册',provider:'codex',count:2,options:{parallel:2}})
  await until(service.store,partial.id,r=>!!r.holds?.length&&r.active.some(a=>a.task==='T2'))
  assert.equal(service.store.get(partial.id).status,'running')
  await desk.locator('.room-item').filter({hasText:'出行手册'}).click()
  await desk.locator('.st-links').getByText(/等你决定/).waitFor()
  await image(desk,'active')
  expect((await desk.locator('.task').first().innerText()).includes('等你决定'),'单卡等待不可显示为待开始')
  await desk.locator('.need-help').click()
  const waiting=desk.locator('.overview-modes button').filter({hasText:'待你处理'})
  expect((await waiting.locator('strong').innerText())==='1','仍在工作的协作空间进入待处理筛选')
  await waiting.click()
  expect(await desk.locator('.overview-row').filter({hasText:'目标读者是谁'}).count()===1,'待处理列表能看到局部问题')
  // The panel opens before its decisions arrive. Hold that request so the
  // loading state and the selected space are checked independently.
  const focusURL=service.base+'/api/studio'
  let deliver!:()=>void
  const pendingFocus=new Promise<void>(resolve=>{deliver=resolve})
  await desk.route(focusURL,async route=>{
    if(route.request().postDataJSON()?.op==='focus')await pendingFocus
    await route.fallback()
  })
  const focus=desk.locator('.st-focus:not([hidden])')
  try{
    await Promise.all([
      desk.waitForRequest(req=>req.url()===focusURL&&req.postDataJSON()?.op==='focus'),
      desk.locator('.overview-row').first().click()
    ])
    await focus.getByRole('status').filter({hasText:'正在读取'}).waitFor()
    assert.equal(await focus.locator('select').inputValue(),partial.id)
    assert.equal(await focus.locator('.st-row').count(),0)
  }finally{deliver()}
  const question=focus.locator('.st-row .st-open').filter({hasText:'目标读者是谁'})
  await question.waitFor()
  expect((await question.innerText()).includes('出行手册'),'从总览直达有问题的卡片')
  await question.click()
  await focus.locator('.st-stack').getByText(/T1 确定封面/).waitFor()
  await desk.unroute(focusURL)
  await desk.keyboard.press('Escape')
  await desk.locator('.overview-modes').waitFor({state:'hidden'})
  release()
  await until(service.store,partial.id,r=>r.status==='waiting')
  await desk.locator('.room-item').filter({hasText:'接口使用说明'}).click()
  await desk.locator('.crumb-room').filter({hasText:'接口使用说明'}).waitFor()
  const failURL='**/api/rooms/'+partial.id+'?**'
  await desk.route(failURL,route=>route.fulfill({status:503,json:{error:'测试切换中断'}}))
  await desk.locator('.room-item').filter({hasText:'出行手册'}).click()
  await desk.getByText('测试切换中断',{exact:true}).waitFor()
  expect((await desk.locator('.room-item[aria-current]').innerText()).includes('接口使用说明')&&
    (await desk.locator('.crumb-room').innerText()).includes('接口使用说明'),'读不到新房间时侧栏与当前操作目标保持一致')
  await desk.unroute(failURL)

  await phone.locator('.delivered').getByRole('button',{name:'群聊',exact:true}).click()
  await phone.locator('.chat').waitFor()
  await button(phone,'问答与交接').click()
  await button(phone,'搜索群聊消息').click()
  await phone.getByLabel('搜索内容').fill('校对接口文档')
  expect((await phone.locator('.chatlog').innerText()).includes('校对接口文档'),'搜索不受隐藏的消息分类影响')
  await button(phone,'搜索群聊消息').click()
  expect(await button(phone,'问答与交接').getAttribute('aria-pressed')==='true','退出搜索保留原来的消息分类')
  await button(phone,'全部消息').click()
  const input=phone.getByLabel('发送群聊消息',{exact:true})
  const mode=phone.getByLabel('消息类型')
  await mode.selectOption('question')
  await input.fill('这是拼音输入结束时的回车')
  let posts=0
  phone.on('request',req=>{if(req.method()==='POST'&&req.url().endsWith('/actions'))posts++})
  await input.evaluate(el=>el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',keyCode:229,bubbles:true,cancelable:true})))
  await delay(220)
  expect(posts===0,'中文输入法确认候选词不发送消息')
  await until(service.store,task.id,r=>r.status==='finished')
  await phone.setViewportSize({width:320,height:358})
  await mode.selectOption('question')
  await input.fill('请补充说明异常输入的处理依据。')
  await image(phone,'keyboard')
  expect(await phone.locator('.chatlog').evaluate(el=>el.clientHeight>=100),'窄屏输入时能同时阅读上一条消息')
  const send=phone.locator('.composer .send')
  const usable=await send.evaluate(el=>{
    const rect=el.getBoundingClientRect()
    return el.contains(document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2))
  })
  expect(usable,'输入法弹起时提醒没有盖住发送按钮')
  const visible=await send.boundingBox()
  expect(!!visible&&visible.x>=0&&visible.y>=0&&visible.x+visible.width<=320&&visible.y+visible.height<=358,'窄屏键盘展开时能发送')
  await phone.setViewportSize({width:375,height:780})
  const prior=posts
  const action='**/api/rooms/'+task.id+'/actions'
  await phone.route(action,async route=>{
    const response=await route.fetch()
    assert(response.ok())
    await route.fulfill({status:503,json:{error:'测试结果丢失'}})
  })
  await button(phone,'发送消息').click()
  await phone.locator('.st-recovered').filter({hasText:'等待确认送达状态'}).waitFor()
  if(!await mode.isDisabled())await mode.selectOption('next')
  const safe=await phone.locator('.st-recovered').isVisible()
  expect(safe&&await input.getAttribute('readonly')!==null,'核对之前修改用途不会让同一条消息再次可发')
  if(safe){
    await button(phone,'核对回执').click()
    await phone.locator('.st-recovered').waitFor({state:'hidden'})
    assert.equal(await input.inputValue(),'')
  }
  assert.equal(posts,prior+1)
  await phone.unroute(action)
  await until(service.store,task.id,r=>r.status==='finished')
  await button(phone,'返回你的助理').click()
  await phone.locator('.delivered').waitFor()
  await phone.locator('.bot-line').filter({hasText:'接口使用说明'}).getByRole('button',{name:'跟进',exact:true}).last().click()
  const bot=phone.getByLabel('给助理的消息',{exact:true})
  await bot.fill('为什么采用这份说明？')
  await phone.route('**/api/assistant',async route=>{
    if(route.request().method()!=='POST')return route.continue()
    const response=await route.fetch()
    assert(response.ok())
    await route.fulfill({status:503,json:{error:'模拟你的助理 回执中断'}})
  })
  await button(phone,'发给你的助理').click()
  await button(phone,'核对回执').waitFor()
  expect(await phone.getByLabel('跟进方式').isDisabled()&&await button(phone,'取消跟进').isDisabled(),'失去回执时不能切换跟进目标')
  await button(phone,'打开协作空间列表').click()
  await button(phone,'新建协作空间').click()
  expect(await phone.locator('.compose textarea').first().inputValue()==='','单独新建协作空间不会复制尚未核实的跟进内容')
  await button(phone,'关闭').click()
  await button(phone,'核对回执').click()
  await phone.locator('.st-recovered').waitFor({state:'hidden'})
  expect(await bot.inputValue()===''&&await phone.locator('.bot-target').count()===0,'已核实送达后解除上一条的跟进对象')
  assert.equal(service.store.list().length,2)
  assert.equal(posts,prior+1)
  console.log('Executed',calls.length,'synthetic steps across two independent clients')
  assert.deepEqual(bugs,[])
}finally{
  release()
  await browser.close()
  await service.close()
  temp.clean()
}
