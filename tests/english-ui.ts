import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import type {Locator} from 'playwright-core'
import {launchUI,shots} from './ui-engine.ts'
import {startServer} from '../server/http.ts'
import {tempDir} from '../server/process.ts'
import {catalogInfo} from './model-fixture.ts'

const problems:string[]=[]
const dir=tempDir()
const deny=async()=>{problems.push('Unexpected AI call');throw Error('Scripted examples only')}
const service=await startServer({web:resolve('dist/web'),dir:dir.dir,info:catalogInfo(),port:0,
  concurrency:2,intake:deny,invoke:deny,demoMs:35,sandbox:false})
const browser=await launchUI()
const p=await browser.newPage({locale:'en-US',viewport:{width:1360,height:870},reducedMotion:'reduce'})
p.setDefaultTimeout(10000)
p.on('pageerror',e=>problems.push(e.message))
const button=(name:string)=>p.getByRole('button',{name,exact:true})
const dialog=p.locator('dialog[open]').last()
async function english(screen:string,root:Locator=p.locator('body')){
  const unexpected=await root.evaluate(el=>{
    const result:string[]=[]
    const check=(value:string)=>{if(/\p{Script=Han}|\{\d+(?:[:}])/u.test(value))result.push(value.slice(0,100))}
    for(const line of (el as HTMLElement).innerText.split('\n'))check(line)
    for(const a of el.querySelectorAll('[aria-label],[title],input,textarea,option')){
      if(!(a as HTMLElement).getClientRects().length&&a.tagName!=='OPTION')continue
      for(const attr of ['aria-label','title','placeholder'])check(a.getAttribute(attr)??'')
      if(a instanceof HTMLTextAreaElement||a instanceof HTMLInputElement)check(a.value)
      if(a instanceof HTMLOptionElement)check(a.text)
    }
    return [...new Set(result)]
  })
  if(unexpected.length)problems.push(screen+': '+JSON.stringify(unexpected.slice(0,6)))
  console.log('Checked',screen)
}
async function dismiss(){
  await dialog.getByRole('button',{name:'Close',exact:true}).first().click()
  await p.locator('dialog[open]').first().waitFor({state:'hidden'})
}
try{
  await p.route('**/*',r=>{
    if(new URL(r.request().url()).origin===service.base)return r.continue()
    problems.push('Unexpected network request')
    return r.abort()
  })
  await p.goto(service.link(),{waitUntil:'domcontentloaded'})
  await p.locator('.bot-hello').waitFor()
  await english('Your assistant')
  await p.getByTitle('Collaboration settings').click()
  await p.getByRole('combobox',{name:'Team',exact:true}).selectOption('codex')
  await p.getByLabel('Number of sessions').selectOption('3')
  await english('Three sessions for one provider',dialog)
  await button('Set up each agent').click()
  await p.locator('.compose .member-row').nth(2).waitFor()
  await english('Manual assignment',dialog)
  assert.equal(await p.locator('.compose .member-row').filter({hasText:'Codex'}).count(),3)
  await button('Add session').click()
  await button('Make lead').click()
  assert.equal(await p.locator('.member-row .lead').count(),1)
  await english('Agent models and reasoning',dialog)
  await p.keyboard.press('Escape')
  await button('Discard and close').click()
  await p.locator('dialog[open]').first().waitFor({state:'hidden'})
  await p.locator('.sidebar .st-side').click()
  await p.locator('.st-home').waitFor()
  await english('Workspace tools',dialog)
  await p.getByLabel('Find a tool').fill('theme')
  await dialog.getByText('Display & language',{exact:true}).click()
  await dialog.locator('.display-settings').waitFor()
  assert.equal(await dialog.locator('.style-option').count(),7)
  await dialog.locator('.style-option input[value="hills"]').check()
  await p.locator('html[data-art="hills"]').waitFor({state:'attached'})
  await dismiss()
  await p.locator('.machine').click()
  await p.locator('dialog .member-card').first().waitFor()
  await english('CLI setup',dialog)
  await dismiss()
  await button('Try the offline demo').click()
  await p.locator('.room-item').filter({hasText:'Done'}).first().waitFor({timeout:30000})
  await p.locator('.task').nth(2).waitFor()
  assert.equal(service.store.list().length,1)
  assert.equal(service.store.get(service.store.list()[0].id).language,'en')
  await english('Board and group chat')
  const meta=p.locator('.room-item .grow>div').first()
  // Wide desktop rules used to show a date even when it left less than
  // one character for the English status. Test both sides of the breakpoint.
  for(const width of [1024,1349,1350,1362,1920,1360]){
    await p.setViewportSize({width,height:870})
    const drawer=await p.locator('.barhead .hamburger').isVisible()
    if(drawer)await p.locator('.barhead .hamburger').click()
    await meta.waitFor()
    assert.equal(await meta.locator('.last-date').isVisible(),false)
    assert.equal(await meta.locator('span').first().innerText(),'Done')
    assert(await meta.evaluate(row=>{
      const status=row.firstElementChild!
      const tasks=status.nextElementSibling!
      return status.clientWidth>0&&status.scrollWidth<=status.clientWidth+1&&
        tasks.clientWidth>0&&tasks.scrollWidth<=tasks.clientWidth+1&&row.scrollWidth<=row.clientWidth+1
    }),`Status or progress clipped at ${width}px`)
    if(drawer)await p.locator('.sidebar .closeSide').click()
  }
  assert.match(await p.locator('.chat').innerText(),/Node\.js passed · 4 tests passed/)
  assert(await p.locator('.headline h1').evaluate(h=>h.scrollWidth<=h.clientWidth+1&&h.scrollHeight<=h.clientHeight+1))
  await p.screenshot({path:shots+'/english-board.png'})
  await p.locator('.tabs button').nth(1).click()
  await p.locator('.fileline').first().waitFor()
  await english('Deliverables')
  await p.locator('.tabs button').nth(2).click()
  await p.locator('.timeline').waitFor()
  await english('History')
  await p.locator('.assistant-link').click()
  await p.locator('.delivered').waitFor()
  await english('Report')
  assert.deepEqual(problems,[])
} catch(error){
  await p.screenshot({path:shots+'/english-error.png'}).catch(()=>{})
  console.error(problems.slice(0,12))
  throw error
} finally {await browser.close();await service.close();dir.clean()}
