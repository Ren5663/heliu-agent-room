import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import type {Page} from 'playwright-core'
import {tempDir} from '../server/process.ts'
import {startServer} from '../server/http.ts'
import {waitFor} from './studio-fixture.ts'
import {catalogInfo} from './model-fixture.ts'
import {alternateView,auditUI,launchUI,shots,touch} from './ui-engine.ts'
import type {Run} from '../shared/types.ts'
import type {Watch} from '../shared/studio.ts'
import {library} from '../server/library.ts'
import {markUnavailable,unavailable} from '../server/routing.ts'

const temp=tempDir(),issues:string[]=[],calls:Run[]=[]
const divided='为手册更新封面并编写附录'
const goal='为旅行手册补充一页出行核对表，附上检查步骤。需要在手机实测版式。'
const service=await startServer({dir:temp.dir,port:0,info:catalogInfo(),web:resolve('dist/web'),concurrency:3,sandbox:false,
  intake:async()=>({data:{action:'dispatch',message:'先整理清单，再请另一位成员核对遗漏。手机排版需要你实测。',space:'旅行计划',title:'整理行前核对表',category:'docs',leader:'a1',criteria:[
    {body:'列出出行检查步骤',method:'review'},{body:'在手机上实测排版',method:'manual'}
  ]}}),
  invoke:async(_,r,run)=>{
    await delay(35)
    calls.push(run)
    if(r.goal===divided){
      if(run.kind==='draft')return {data:{message:'封面和附录可以分别推进。',route:'team'}}
      if(run.kind==='plan')return {data:{message:'两人独立编写，完成后互相校对。',tasks:[
        {id:'T1',title:'补充封面标题',brief:'明确面向读者',acceptance:'标题准确',paths:['封面.md'],owner:'a1',deps:[]},
        {id:'T2',title:'整理附录',brief:'按主题列出索引',acceptance:'能够查找常见问题',paths:['附录.md'],owner:'a2',deps:[]}
      ]}}
      if(run.kind==='work')return {data:run.task==='T1'?{action:'block',scope:'task',message:'封面主要写给哪一类读者？',recommendation:'面向第一次独立出行的读者。'}:
        {action:'submit',message:'附录的行前索引已整理好。',edits:[{op:'write',path:'附录.md',content:'# 行前索引\n行李和证件'}]}}
      return {data:{message:'已核对附录索引。',decision:'pass'}}
    }
    if(run.kind==='draft')return {data:{route:'single',message:'清单篇幅很短。由一人执笔，另一人复核。',tasks:[
      {id:'T1',owner:'a1',title:'写出行前核对表',brief:'按准备时间排序',category:'docs',acceptance:'步骤明确，留有勾选位置',paths:['核对表.md'],deps:[],criteria:['K1','K2']}
    ]}}
    if(run.kind==='work')return {data:{message:'清单已经按出发时间排列，请复核。',action:'submit',edits:[{op:'write',path:'核对表.md',content:'# 行前核对表\n默认提前一天检查\n- [ ] 核对证件有效期\n- [ ] 检查充电器和转换插头\n- [ ] 下载离线地图'+(r.cycle>1?'\n- [ ] 确认天气情况':'')}]}}
    if(run.kind==='report')return {data:{message:'行前核对表已交付，出发前一天按顺序勾选即可。手机上的排版仍需实测。'}}
    if(run.kind==='answer')return {data:{message:'先核对证件，再整理行李，最后检查设备。'}}
    return {data:{message:'步骤易读，清单可逐项勾选。',decision:'pass'}}
  }})
const browser=await launchUI()
let p:Page
async function view(width:number,height:number){
  const ctx=await browser.newContext({viewport:{width,height},...(width<800?touch:{}),locale:'zh-CN',reducedMotion:'reduce'})
  const page=await ctx.newPage()
  page.setDefaultTimeout(7500)
  page.on('pageerror',e=>{
    console.error('Studio browser error',width,height,e.message)
    issues.push(e.message)
  })
  await page.route('**/*',route=>{
    if(new URL(route.request().url()).origin===service.base)return route.continue()
    issues.push('unexpected origin')
    return route.abort()
  })
  await page.goto(service.link(),{waitUntil:'domcontentloaded'})
  await page.locator('.personal').waitFor()
  return page
}
const button=(name:string)=>p.getByRole('button',{name,exact:true}).last()
const top=()=>p.locator('dialog[open]').last()
const open=async()=>{await p.getByRole('button',{name:/^打开工作台/}).click();await p.locator('.st-home').waitFor()}
const tile=async(label:string)=>{await p.locator('.st-tiles button').filter({hasText:label}).first().click();await p.getByRole('dialog',{name:label,exact:true}).waitFor()}
const close=async()=>{await top().getByRole('button',{name:'关闭',exact:true}).first().click();await p.locator('dialog[open]').first().waitFor({state:'hidden'})}
async function audit(name:string,axe=false){
  await p.evaluate(()=>document.fonts.ready)
  await p.waitForTimeout(190)
  await p.screenshot({path:shots+'/studio-'+name+'.png',animations:'disabled'})
  if(['mobile','desktop','proof','local','decision','duplicates','receipts','digest','memory','aside','annotations','routing','handover','thread','original','recovery','workflow','accounts','peer','publish'].includes(name))await alternateView(p,'studio-'+name)
  const over=await p.evaluate(()=>[...document.querySelectorAll('html,body,.sheet,.modalcontent,.studio,.st-row,.st-open,.st-record,.st-tiles,.st-stack,.st-actions,.work-inner,.st-links,.chatfilter,.chat,.personal,.bot-stream,.bot-compose,.barhead,.st-editor,.st-columns,.st-nav,.st-scope')].filter(el=>el.clientWidth&&el.scrollWidth>el.clientWidth+2).map(el=>[el.className,el.scrollWidth-el.clientWidth]))
  if(over.length)issues.push(name+' 水平溢出 '+JSON.stringify(over))
  if((p.viewportSize()?.width??900)<700&&await top().count()){
    const rect=await top().boundingBox()
    if(rect&&rect.height>p.viewportSize()!.height*.75+1)issues.push(name+' 弹窗过高')
  }
  if(await p.locator('.st-error:visible').count())issues.push(name+' 界面报错 '+await p.locator('.st-error:visible').first().innerText())
  if(axe&&!process.env.HELIU_SKIP_AXE){
    for(const v of await auditUI(p)){
      issues.push(name+' '+v.id+' '+v.nodes.slice(0,4).map(n=>n.target+' '+n.failureSummary?.slice(0,110)).join())
    }
  }
  console.log('✓',name)
}
try{
  const phone=p=await view(390,844)
  await open()
  await audit('mobile',true)
  await tile('通知与草稿')
  const keep=p.getByRole('switch',{name:'加密保存草稿'})
  await keep.click()
  await p.locator('[role=switch][aria-label="加密保存草稿"][aria-checked=true]').waitFor()
  await audit('drafts',true)
  await close()
  const field=()=>p.getByLabel('给助理的消息',{exact:true})
  await field().fill(goal)
  await p.waitForTimeout(900)
  await p.reload({waitUntil:'domcontentloaded'})
  await button('继续编辑').waitFor()
  assert.equal(await field().inputValue(),goal)
  assert(await button('发给你的助理').isDisabled())
  assert.equal(service.store.list().length,0)
  await audit('recovery')
  await button('继续编辑').click()
  await p.getByTitle('协作设置').click()
  await p.getByLabel('协作团队').selectOption('codex')
  await p.getByLabel('会话数量').selectOption('2')
  await p.getByRole('switch',{name:'分工后等我确认'}).check()
  await button('应用').click()
  await button('发给你的助理').click()
  await button('查看分工').waitFor()
  const id=service.store.list()[0].id
  const room=()=>service.store.get(id)
  assert.equal(room().status,'waiting')
  await open();await tile('等你决定')
  await p.locator('.st-focus .st-open').first().click()
  await button('确认分工并开始').waitFor()
  await audit('decision',true)
  await button('30 分钟后提醒').click()
  await button('取消稍后提醒').waitFor()
  await close()
  const desktop=p=await view(1300,820)
  await open();await tile('等你决定')
  await p.locator('.st-focus .st-open').first().click()
  await button('取消稍后提醒').waitFor()
  await button('确认分工并开始').click()
  await waitFor(()=>room().status==='finished')
  await close()
  p=phone
  await p.locator('.delivered').waitFor()
  const receipt='交付时还有 1 项要求待验证。'
  assert((await p.locator('.delivered').last().innerText()).includes(receipt))
  const pending=await p.locator('.bot-project').last().innerText()
  assert(pending.includes('待验证')&&!pending.includes('100%'),'人工验收仍待确认，你的助理不显示全部完成')
  await p.locator('.bot-project').last().click()
  await p.locator('.st-links').waitFor()
  await audit('board',true)
  await p.locator('.st-links').getByRole('button',{name:/验收/}).click()
  await p.locator('.st-evidence .st-fold').nth(1).locator('summary').first().click()
  await p.getByRole('textbox',{name:'实测环境和结果'}).waitFor()
  await audit('proof',true)
  const proofInput=p.getByRole('textbox',{name:'实测环境和结果'})
  const size=p.viewportSize()!
  await proofInput.focus()
  await p.setViewportSize({width:390,height:490})
  assert(await button('登记通过').isDisabled())
  const beforeProof=(await proofInput.boundingBox())!
  await proofInput.pressSequentially('API35 QA preview OK')
  assert.equal(await proofInput.inputValue(),'API35 QA preview OK')
  assert(Math.abs((await proofInput.boundingBox())!.height-beforeProof.height)<1)
  await p.setViewportSize(size)
  const result='API35 QA preview OK\n测试示例，窄屏上换行清晰'
  await proofInput.press('End')
  await proofInput.press('Enter')
  await p.keyboard.insertText('测试示例，窄屏上换行清晰')
  assert.equal(await proofInput.inputValue(),result)
  await button('登记通过').click()
  await p.getByText('已核对 2 / 2 项').waitFor()
  assert.equal(room().requirements?.find(row=>row.method==='manual')?.confirmation?.text,result)
  const reported=desktop.locator('.delivered').last()
  await reported.locator('.bot-project').filter({hasText:'100%'}).waitFor({timeout:14000})
  assert((await reported.innerText()).includes(receipt),'历史回执标注交付时的情况')
  assert.equal(await reported.getByRole('button',{name:'查看验证依据'}).count(),0,'另一台设备同步最新验收状态')
  await close()
  await p.locator('.st-links').getByText('分工记录').click()
  await button('核对助理回执').click()
  await audit('receipts')
  await close()
  await p.locator('.st-links').getByText('工作台').click()
  await tile('只读提问')
  const count=calls.length,version=room().fileRevision
  await p.getByRole('textbox',{name:'单独提问',exact:true}).fill('按什么顺序检查？')
  await button('发送问题').click()
  await button('转为需求').waitFor()
  assert.equal(calls.length,count+1)
  assert.equal(room().fileRevision,version)
  await audit('aside')
  await close()
  await button('群聊').click()
  await p.getByLabel('按任务查看话题').selectOption('T1')
  const written=p.locator('.chat article').filter({hasText:'清单已经按出发时间排列'}).first()
  await written.getByRole('button',{name:'引用或单独提问'}).click()
  await written.getByRole('button',{name:'引用提问'}).click()
  const destination=p.getByLabel('选择收件人')
  const other=(await destination.inputValue())==='a1'?'a2':'a1'
  await destination.selectOption(other)
  const input=p.getByLabel('发送群聊消息')
  await input.fill('你会先检查哪一项？')
  const previous=calls.length
  await audit('thread',true)
  assert.equal(calls.length,previous)
  await button('发送消息').click()
  await waitFor(()=>room().status==='finished'&&calls.length>previous)
  assert.equal(calls.length,previous+1)
  assert.equal(calls.at(-1)!.kind,'answer')
  assert.equal(calls.at(-1)!.actor,other)
  await p.getByRole('button',{name:/查看引用/}).first().waitFor()
  await p.getByLabel('按任务查看话题').selectOption('')
  await input.fill('@Codex 不清楚具体会话')
  await p.locator('.composer .send').click()
  await p.getByText(/未找到这个智能体/).waitFor()
  await input.fill('')
  assert.equal(calls.length,previous+1)
  await button('看板').click()
  await button('返回你的助理').click()
  await field().fill(goal)
  await button('发给你的助理').click()
  await button('单独执行').waitFor()
  await audit('duplicates',true)
  await button('返回编辑').click()
  await field().fill('')
  await button('跟进').first().click()
  await p.getByLabel('跟进方式').selectOption('next')
  await field().fill('参考原文，增加行李部分。')
  await p.waitForTimeout(950)
  await p.reload({waitUntil:'domcontentloaded'})
  await button('继续编辑').waitFor()
  assert.equal(await p.getByLabel('跟进方式').inputValue(),'next')
  assert(await button('发给你的助理').isDisabled())
  await button('继续编辑').click()
  await field().fill('')
  await button('取消跟进').click()
  assert.equal(service.store.list().length,1)
  await open();await tile('搜索所有协作空间')
  await p.getByLabel('跨空间关键词').fill('充电器')
  await button('搜索').click()
  await p.locator('.st-search-hit').first().click()
  await p.locator('.st-context pre').getByText('充电器',{exact:false}).first().waitFor()
  await audit('original')
  await button('返回').click()
  assert.equal(await p.getByLabel('跨空间关键词').inputValue(),'充电器')
  await p.locator('.st-search-hit').first().waitFor()
  await close()
  await open();await tile('项目记忆')
  await button('添加约定').click()
  await p.getByPlaceholder(/例如，底部弹窗/).fill('每项检查单独占一行')
  await button('确认保存').click()
  await button('编辑').waitFor()
  await audit('memory')
  await close()
  await p.setViewportSize({width:320,height:640})
  const delivered=room()
  const commit='a1b2c3d4'.repeat(5),merged='bb21fced'.repeat(5)
  service.store.atomic(()=>library<Watch>(service.store,'watch').save({repo:'example/travel-guide',room:delivered.id,cycle:delivered.cycle,revision:delivered.fileRevision,
    title:'示例手册',pr:28,tag:'v1.0.0',last:{head:{sha:commit,status:'success',count:4,failed:0,incomplete:false},
    merged:true,closed:true,merge:{sha:merged,status:'success',count:2,failed:0,incomplete:false},review:{approved:1,changes:0,comments:2,previous:0},at:Date.now(),build:{sha:merged,run:314,status:'failure'}}}))
  for(const [label,name] of [['进展简报','digest'],['登录与会话','accounts'],['额度与备用模型','routing'],['跨主机检查','peer'],['发布跟进','publish'],['项目权限','grant'],['总目标和方案对比','goals']]){
    await open();await tile(label);if(name==='publish'){
      const notice=p.locator('.st-watch .st-advice').filter({hasText:'构建失败'})
      await notice.waitFor()
      await notice.evaluate(n=>n.scrollIntoView({block:'end'}))
    }
    await audit(name,['digest','routing','grant'].includes(name));await close()
  }
  // A successful probe isn't the user's permission to resume after a denial.
  const suspended=()=>service.store.atomic(()=>markUnavailable(service.store,'codex','restricted'))
  suspended()
  const priorJobs=calls.length
  await open()
  const quick=p.getByLabel('查找工作台功能')
  await quick.fill('403 Codex')
  await quick.press('Enter')
  const check=button('核实 Codex CLI 授权')
  await check.waitFor()
  const billing=p.locator('details').filter({hasText:'账号使用与费用'}).last()
  await billing.locator('summary').click()
  assert.match(await billing.innerText(),/Codex.*API 密钥/)
  assert.match(await billing.innerText(),/Claude Code.*费用另计/)
  assert.equal(calls.length,priorJobs)
  await billing.locator('summary').click()
  await button('重新检测').click()
  await check.click()
  await audit('account-review',true)
  await button('返回').click()
  assert(unavailable(service.store).some(v=>v.provider==='codex'&&v.review))
  await check.click()
  suspended()
  await button('已核实，恢复分工').click()
  await top().getByText(/暂停状态已变化/).waitFor()
  await button('返回').click()
  await check.click()
  await button('已核实，恢复分工').click()
  await check.waitFor({state:'hidden'})
  await waitFor(()=>!unavailable(service.store).length)
  assert.equal(calls.length,priorJobs)
  await close()
  await p.setViewportSize({width:390,height:844})
  p=desktop
  await p.locator('.bot-project').last().click()
  await p.locator('.st-links').getByText('工作台').click()
  await audit('desktop',true)
  await tile('常用流程')
  await button('从交付记录保存').click()
  await p.getByLabel('流程名称').fill('行前准备')
  await p.getByLabel('任务模板').fill('为{{目的地}}准备检查清单')
  await audit('workflow',true)
  await button('保存流程').click()
  await p.getByText('行前准备',{exact:true}).last().waitFor()
  await close()
  p=phone
  await p.locator('.bot-project').last().click()
  await p.locator('.st-links').getByText('批注').click()
  await p.getByLabel('起始行').fill('3')
  await p.getByLabel('修改意见').fill('补充天气提醒')
  await button('加入本批').click()
  await audit('annotations-form',true)
  const sent:string[]=[]
  p.on('request',request=>{
    if(request.method()==='POST')sent.push(request.postData()??'')
  })
  const picture=await p.screenshot({type:'png',clip:{x:20,y:420,width:260,height:80}})
  await button('截图').click()
  await p.locator('.st-notes input[type=file]').setInputFiles({name:'示例图.png',mimeType:'image/png',buffer:picture})
  await p.getByAltText('截图只在本机预览').waitFor()
  await button('选中整张').click()
  await p.locator('.st-coordinates input').nth(2).fill('550')
  await p.getByLabel('修改意见').fill('缩小左边的留白')
  await button('加入本批').click()
  await button('PDF 页码').click()
  const pdf=Buffer.from('%PDF-1.4\n%LocalOnlyBytes1046\n%%EOF')
  await p.locator('.st-notes input[type=file]').setInputFiles({name:'手册示例.pdf',mimeType:'application/pdf',buffer:pdf})
  await p.getByRole('spinbutton',{name:'PDF 页码'}).fill('2')
  await p.getByLabel('修改意见').fill('第二页也要加上页脚')
  await button('加入本批').click()
  await button('核对并发送').click()
  await p.getByText('不会上传图片或 PDF 原件。',{exact:true}).last().waitFor()
  const reviewText=await top().innerText()
  for(const note of ['补充天气提醒','缩小左边的留白','第二页也要加上页脚'])assert(reviewText.includes(note))
  await audit('annotations',true)
  await button('发送并开始下一轮').click()
  await waitFor(()=>room().cycle===2)
  const raw=sent.find(body=>body.includes('"op":"annotate"'))
  assert(raw)
  const {marks}=JSON.parse(raw)
  assert.deepEqual(marks.map((m:{kind:string})=>m.kind),['text','image','pdf'])
  assert.equal(marks[1].area.w,550)
  assert.equal(marks[2].page,2)
  assert(!sent.some(body=>body.includes('LocalOnlyBytes1046')||body.includes('data:image/')||body.includes(picture.toString('base64').slice(0,32))||body.includes(pdf.toString('base64').slice(0,20))))
  assert.equal(service.store.list().length,1)
  console.log('One revision for three annotations. Media bytes remained local.')
  await close()
  p=desktop
  const extra=service.engine.assistant({op:'create',provider:'codex',count:2,title:'读者手册',goal:divided})
  const working=()=>service.store.get(extra.id)
  await waitFor(()=>working().status==='waiting')
  assert.equal(working().holds?.length,1)
  assert.equal(working().cards[1].state,'done')
  await p.locator('.room-item').filter({hasText:'读者手册'}).first().click()
  await p.locator('.st-links').getByText(/等你决定/).click()
  await p.locator('.st-focus .st-open').first().click()
  await p.locator('.st-focus .st-advice').getByText('建议').waitFor()
  assert((await p.locator('.st-focus .st-advice').innerText()).includes('第一次独立出行'))
  await audit('local',true)
  await close()
  service.engine.control(extra.id,{op:'leader',actor:working().leader==='a2'?'a1':'a2',cycle:working().cycle})
  await p.locator('.st-links').getByText('分工记录').click()
  await p.locator('.st-receipts .st-fold summary').first().click()
  const handover=await p.locator('.st-receipts .st-fold summary').first().innerText()
  assert.match(handover,/a[12] → .*a[12]/)
  assert(handover.includes('a1')&&handover.includes('a2'))
  await audit('handover',true)
  await close()
  if(issues.length)throw Error(issues.join('\n'))
  console.log('Mobile and desktop studio, encrypted draft recovery, two-device decision, evidence, receipts, independent reply, duplicate guard, search, memory, templates, annotations and navigation passed.')
}catch(e){
  if(p!){
    await p.screenshot({path:shots+'/studio-error.png'}).catch(()=>{})
    console.error((await p.locator('body').innerText().catch(()=>'')).slice(-650))
  }
  if(issues.length)console.error(issues)
  throw e
}finally{
  await browser.close()
  await service.close()
  temp.clean()
}
