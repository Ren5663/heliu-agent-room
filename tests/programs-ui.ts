import {readFileSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import {strict as assert} from 'node:assert'
import AxeBuilder from '@axe-core/playwright'
import type {Page} from 'playwright-core'
import {launchUI,shots,touch} from './ui-engine.ts'
import {startServer} from '../server/http.ts'
import {tempDir} from '../server/process.ts'
import {listPrograms,readProgram} from '../server/programs.ts'
import {waitFor} from './studio-fixture.ts'
import {catalogInfo} from './model-fixture.ts'

const temp=tempDir()
const issues:string[]=[]
const service=await startServer({dir:temp.dir,web:resolve('dist/web'),port:0,concurrency:3,info:catalogInfo(),sandbox:false,
  intake:async call=>{
    assert.equal(call.kind,'outline')
    return {data:{title:'两种行程手册',checklist:[{body:'列出当天的出发时间',method:'review'}],
      nodes:['按时间排列','按目的地分组'].map(title=>({title,goal:title+'，制作一页出行手册。',checklist:[],inputs:[],shared:[]}))}}
  },
  invoke:async(_,r,run)=>{
    await delay(35)
    if(run.kind==='draft')return {data:{message:'由一人编排，另一人独立复核。',route:'single',tasks:[{
      id:'T1',title:'编排行程',brief:'列出路线及时间',acceptance:'出发时间清晰',paths:['行程.md'],deps:[],owner:'a1',criteria:['K1']
    }]}}
    if(run.kind==='work')return {data:{action:'submit',message:'已整理成清单。',edits:[{op:'write',path:'行程.md',content:'# '+r.title+'\n09:00 出发，参观公园。'}]}}
    if(run.kind==='answer')return {data:{message:'先确认时间，接着检查目的地。'}}
    if(run.kind==='report')return {data:{message:'出发时间已经写在行程手册。'}}
    return {data:{message:'出发时间和行程标题对应。',decision:'pass'}}
  }})
const browser=await launchUI()
let p:Page
const btn=(name:string)=>p.getByRole('button',{name,exact:true})
async function view(url:string,width:number){
  const ctx=await browser.newContext({viewport:{width,height:844},...(width<800?touch:{}),locale:'zh-CN',reducedMotion:'reduce'})
  const p=await ctx.newPage()
  p.setDefaultTimeout(9000)
  p.on('pageerror',e=>issues.push(e.message))
  await p.route('**/*',r=>{
    if(new URL(r.request().url()).origin===service.base)return r.continue()
    issues.push('unexpected external request')
    return r.abort()
  })
  await p.goto(url,{waitUntil:'domcontentloaded'})
  return p
}
async function audit(name:string){
  await p.waitForTimeout(245)
  await p.screenshot({path:shots+'/studio-'+name+'.png'})
  const feedback=await p.evaluate(()=>[...document.querySelectorAll('body,.st-program,.st-row,.modalcontent,.st-open,.st-actions,.st-scope,.st-editor,.st-stack,.st-nav,.desk,.sheet,.work-inner,.results')].filter(d=>d.clientWidth&&d.scrollWidth>d.clientWidth+2).map(d=>[d.className,d.scrollWidth-d.clientWidth]))
  if(feedback.length)issues.push(name+' overflow '+JSON.stringify(feedback))
  if(!process.env.HELIU_SKIP_AXE){
    const axe=await new AxeBuilder({page:p}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze()
    for(const v of axe.violations.filter(i=>i.impact==='serious'||i.impact==='critical')){
      issues.push(name+' '+v.id+': '+v.nodes.slice(0,3).map(n=>n.target+' '+n.failureSummary?.slice(0,110)).join(','))
    }
  }
  console.log('✓',name)
}
async function owner(path:string,data:unknown){
  const key=JSON.parse(readFileSync(join(temp.dir,'control.json'),'utf8')).master
  const resp=await fetch(service.base+'/api/'+path,{method:'POST',headers:{authorization:'Bearer '+key,'content-type':'application/json','idempotency-key':randomUUID()},body:JSON.stringify(data)})
  assert(resp.ok)
  return resp.json()
}
try{
  p=await view(service.link(),390)
  await p.locator('.bot-hello').waitFor()
  await p.getByTitle('协作设置').click()
  await p.getByLabel('任务组织').selectOption('compare')
  await p.getByLabel('协作团队').selectOption('codex')
  await btn('应用').click()
  await p.getByLabel('发给主 Bot',{exact:true}).fill('对比两种行程手册的版式。')
  await btn('发送给主 Bot').click()
  await btn('查看协作方案').last().click()
  await btn('确认方案').waitFor()
  const first=listPrograms(service.store)[0]
  assert(first&&first.mode==='compare')
  const current=()=>readProgram(service.store,first)
  assert.equal(service.store.list().length,0)
  await audit('comparison-draft')
  await btn('调整草案').click()
  await p.locator('.st-outline textarea').first().fill('还在写的目标')
  await btn('返回').click()
  await btn('放弃并离开').click()
  await btn('确认方案').click()
  const phone=p
  const {ticket:desktopTicket}=await owner('link',{})
  const desktop=await view(service.base+'/#ticket='+desktopTicket,1280)
  p=desktop
  await btn('查看协作方案').last().click()
  await btn('调整草案').click()
  await p.locator('.st-outline').getByLabel('名称',{exact:true}).first().fill('旅行手册 · 两种版式')
  await btn('保存草案').click()
  await waitFor(()=>current().program.rev>first.rev)
  p=phone
  await p.getByText(/方案已更新，请返回核对/).waitFor()
  assert(await btn('确认并启动').isDisabled())
  assert.equal(service.store.list().length,0)
  await p.getByRole('dialog',{name:'核对可用资料和预算'}).getByRole('button',{name:'返回',exact:true}).click()
  await p.getByText('旅行手册 · 两种版式',{exact:true}).last().waitFor()
  await btn('确认方案').click()
  await btn('确认并启动').click()
  await waitFor(()=>current().program.status==='complete')
  await btn('沿用此方案').nth(1).waitFor()
  const rows=service.store.list()
  assert.equal(rows.length,2)
  assert.deepEqual(rows.map(r=>service.store.get(r.id).team.map(m=>m.provider)),[['codex','codex'],['codex','codex']])
  await audit('comparison')
  p=desktop
  await btn('沿用此方案').nth(1).waitFor()
  await audit('comparison-full')
  await btn('沿用此方案').nth(1).click()
  await p.getByLabel('后续目标').fill('把选中的行程说明整理成终稿。')
  await btn('开始新任务').click()
  await p.getByRole('button',{name:/打开后续任务/}).waitFor()
  const picked=current().program.winner!
  assert.equal(picked.room,current().program.nodes[1].room)
  await phone.getByRole('button',{name:/打开后续任务/}).waitFor()
  assert.equal(await phone.getByRole('button',{name:'沿用此方案'}).count(),0)
  assert.equal(service.store.list().length,3)
  console.log('Two independently paired clients rejected stale consent and agreed on one candidate.')
  await waitFor(()=>service.store.get(picked.next).status==='finished')
  assert.deepEqual(service.store.get(picked.next).original,service.store.get(picked.room).files)
  await btn('关闭').last().click()
  await p.getByRole('button',{name:/^打开工作台/}).click()
  await p.locator('.st-tiles button').filter({hasText:'总目标和方案对比'}).click()
  await btn('拆分总目标').click()
  await p.locator('.st-outline').waitFor()
  await p.getByLabel('名称',{exact:true}).first().fill('资料分组编写')
  await p.locator('.st-outline').getByLabel('总目标',{exact:true}).fill('编写出行资料和路线手册')
  await audit('project-edit')
  await btn('关闭').first().click()
  await btn('放弃修改并关闭').click()
  await p.locator('dialog[open]').first().waitFor({state:'hidden'})
  const a=current().program.space.id
  const {ticket}=await owner('link',{scope:{spaces:[a],rights:['comment'],hours:2}})
  p=await view(service.base+'/#ticket='+ticket,1230)
  await p.locator('.st-scope summary').click()
  await p.getByLabel('项目评论').fill('建议把出发时间加粗。')
  await btn('发送评论').click()
  await p.getByText('项目评论（无操作授权） · 建议把出发时间加粗。').first().waitFor()
  assert.equal(await p.locator('.bot-compose,.st-entry,.st-links').count(),0)
  await audit('scoped')
  await btn('跨群搜索').click()
  assert.equal(await p.locator('.st-search option[value="assistant"],.st-search option[value="file"]').count(),0)
  await p.getByLabel('跨群关键词').fill('出发时间加粗')
  await btn('搜索').click()
  await p.locator('.st-search-hit').first().click()
  await p.locator('.st-emphasis').waitFor()
  await btn('关闭').click()
  await p.locator('.tabs').getByRole('button',{name:/交付|文件/}).first().click()
  await p.getByText(/需要下载权限/).waitFor()
  assert.equal(await btn('打包下载').count(),0)
  assert.equal(issues.length,0,issues.join('\n'))
  console.log('Bot proposal, approval, two Codex candidate rooms, same-baseline selection, safe form navigation and project-only search passed.')
}catch(error){
  if(p!){
    await p.screenshot({path:shots+'/studio-project-error.png'}).catch(()=>{})
    console.error((await p.locator('body').innerText().catch(()=>'')).slice(-540))
  }
  console.error(issues)
  throw error
}finally{await browser.close();await service.close();temp.clean()}
