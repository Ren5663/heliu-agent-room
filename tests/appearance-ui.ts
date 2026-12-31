import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import type {Page} from 'playwright-core'
import {alternateView,launchUI,shots,touch,auditUI} from './ui-engine.ts'
import {startServer} from '../server/http.ts'
import {tempDir} from '../server/process.ts'
import {catalogInfo} from './model-fixture.ts'
import {styles} from '../web/display.ts'

const issues:string[]=[]
const dir=tempDir()
const deny=async()=>{issues.push('Unexpected AI request');throw Error('No model in appearance tests')}
const service=await startServer({web:resolve('dist/web'),dir:dir.dir,info:catalogInfo(),port:0,
  concurrency:2,intake:deny,invoke:deny,demoMs:5})
const browser=await launchUI()
const sample='协作室 {0} · This draft belongs to me · $&'
const capture=async(p:Page,id:string)=>{
  await p.evaluate(()=>document.fonts.ready)
  await p.screenshot({path:shots+'/theme-'+id+'.png',animations:'disabled'})
}
const open=async(p:Page)=>{
  if(await p.locator('.hamburger').isVisible()&&!(await p.locator('.sidebar.expanded').count()))await p.locator('.hamburger').click()
  await p.locator('.display-row .display-trigger').click()
  const dialog=p.locator('dialog[open]').last()
  await dialog.locator('.display-settings').waitFor()
  return dialog
}
async function check(p:Page,name:string){
  await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(1)))))
  const over=await p.evaluate(()=>[...document.querySelectorAll('html,body,.personal,.bot-hello,.barhead,.bot-compose,.modalcontent,.display-settings,.style-option,.display-row,dialog[open]')]
    .filter(el=>el.clientWidth&&el.scrollWidth>el.clientWidth+2).map(el=>[el.tagName,el.className,el.clientWidth,el.scrollWidth]))
  if(over.length)issues.push(name+' overflow '+JSON.stringify(over))
}
async function checkSidebar(p:Page,small:boolean){
  if(small)await p.locator('.hamburger').click()
  const row=p.locator('.sidebar .section-label')
  await row.waitFor()
  // The label can fit the row yet collide with New if its own text spills out.
  // Test counts without creating or modifying any collaboration spaces.
  const errors=await row.evaluate(group=>{
    const first=group.querySelector('button')!
    const count=first.querySelector('span')!
    const next=group.querySelector('button.icon')!
    const value=count.textContent
    const flags:string[]=[]
    try{
      for(const n of ['0','27','1234']){
        count.textContent=n
        const left=first.getBoundingClientRect()
        const plus=next.getBoundingClientRect()
        const glyph=first.querySelector('svg')!.getBoundingClientRect()
        if(!left.width||left.left<0||glyph.right>plus.left||
           first.scrollWidth>first.clientWidth+1||group.scrollWidth>group.clientWidth+1)flags.push(n)
      }
    }finally{count.textContent=value}
    return flags
  })
  assert.deepEqual(errors,[],'Sidebar text or space count overlaps a control')
  if(small)await p.locator('.sidebar .closeSide').click()
}
async function audit(p:Page,name:string){
  for(const v of await auditUI(p))issues.push(name+' '+v.id+' '+v.nodes.slice(0,3).map(n=>n.target+' '+n.failureSummary?.slice(0,190)).join())
}
try{
  for(const [width,height,locale] of [[1360,870,'en-GB'],[390,844,'zh-CN']] as const){
    const small=width<800
    const context=await browser.newContext({...(small?touch:{}),viewport:{width,height},locale,reducedMotion:'reduce'})
    const p=await context.newPage()
    p.setDefaultTimeout(8500)
    const headers=new Set<string>()
    p.on('pageerror',e=>issues.push(e.message))
    await p.route('**/*',r=>{
      const url=new URL(r.request().url())
      if(url.origin!==service.base){
        issues.push('Unexpected external request')
        return r.abort()
      }
      if(url.pathname==='/api/info')headers.add(r.request().headers()['accept-language'])
      return r.continue()
    })
    await p.goto(service.link(),{waitUntil:'domcontentloaded'})
    const home=p.locator('.bot-hello')
    const field=p.locator('.personal textarea')
    const root=p.locator('html')
    const expectLanguage=async(lang:string)=>{
      assert.equal(await root.getAttribute('lang'),lang)
      const english=lang==='en-US'
      const title=await p.locator('.bot-title').innerText()
      assert.equal(title,english?'Your assistant':'你的助理')
      if(english)assert.doesNotMatch(await home.innerText(),/\p{Script=Han}/u)
      assert.equal(await field.getAttribute('aria-label'),english?'Message for your assistant':'给助理的消息')
    }
    await home.waitFor()
    assert.equal(await root.getAttribute('data-art'),'glass')
    assert.equal(await root.getAttribute('data-theme'),'light')
    await expectLanguage(small?'zh-CN':'en-US')
    if(!small)await audit(p,'desktop English home')
    await checkSidebar(p,small)
    const palette=new Set<string>()
    for(const style of styles){
      const dialog=await open(p)
      const options=dialog.locator('input[name="art"]')
      assert.equal(await options.count(),styles.length)
      assert.equal(await dialog.locator('input[name="art"]:checked').count(),1)
      if(small)assert((await dialog.boundingBox())!.height<=height*.75+1)
      await dialog.locator('.style-option img').evaluateAll(imgs=>Promise.all(imgs.map(v=>(v as HTMLImageElement).decode())))
      const sw=dialog.getByRole('switch')
      await dialog.locator('input[name="art"][value="'+style+'"]').check()
      const selected=dialog.getByRole('radio',{name:small?/当前主题$/:/current theme$/})
      assert.equal(await selected.count(),1)
      assert.equal(await selected.getAttribute('value'),style)
      assert.ok(await selected.isChecked())
      const expectedSrc=await dialog.locator('.style-option:has(:checked) img').getAttribute('src')
      assert.equal(await home.locator('img').getAttribute('src'),expectedSrc)
      if(style==='glass'){
        await audit(p,'appearance '+width)
        await capture(p,width+'-settings')
        await alternateView(p,'theme-'+width+'-settings')
      }
      for(const dark of [true,false]){
        await sw.setChecked(dark)
        const mode=dark?'dark':'light'
        await p.locator('html[data-art="'+style+'"][data-theme="'+mode+'"]').waitFor({state:'attached'})
        await check(p,style+' '+mode+' '+width)
        palette.add(await root.evaluate(el=>getComputedStyle(el).getPropertyValue('--brand')))
        if(dark&&style==='deco'&&!small)await audit(p,'appearance dark')
      }
      await dialog.locator('header button').first().click()
      if(small)assert.equal(await p.locator('.sidebar.expanded').count(),0)
      await check(p,style+' home '+width)
      await capture(p,width+'-'+style)
    }
    assert.equal(palette.size,styles.length*2)
    await field.fill(sample)
    const d=await open(p)
    await d.getByRole('switch').check()
    await d.locator('select').selectOption(small?'en':'zh')
    await expectLanguage(small?'en-US':'zh-CN')
    assert.equal(await field.inputValue(),sample)
    if(small){
      await p.setViewportSize({width:320,height:650})
      await check(p,'320 English settings')
      await d.locator('input[value="pixel"]').check()
      await d.locator('input[value="deco"]').check()
      await p.setViewportSize({width,height})
    }
    assert.equal(await root.getAttribute('data-art'),'deco')
    await d.locator('header button').first().click()
    if(small)assert.equal(await p.locator('.sidebar.expanded').count(),0)
    assert.equal(await field.inputValue(),sample)
    await check(p,'draft preserved '+width)
    await capture(p,width+'-switched')
    await field.fill('')
    await p.waitForTimeout(250)
    assert(headers.has('zh-CN')&&headers.has('en-US'))
    assert.equal(service.store.list().length,0)
    await p.reload({waitUntil:'domcontentloaded'})
    await home.waitFor()
    await expectLanguage(small?'en-US':'zh-CN')
    assert.equal(await root.getAttribute('data-art'),'deco')
    assert.equal(await root.getAttribute('data-theme'),'dark')
    if(small)await audit(p,'mobile English dark home')
    await checkSidebar(p,small)
    const choices=await open(p)
    await choices.locator('select').selectOption('auto')
    await expectLanguage(small?'zh-CN':'en-US')
    await context.close()
    console.log('Verified',width,locale,'seven themes, two modes, live translation and persistence')
  }
  assert.deepEqual(issues,[])
}finally{await browser.close();await service.close();dir.clean()}
