// The whole site and interactive demo run against intercepted static files.
// The test does not contact Pages, GitHub, a live host or a model provider.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {existsSync,readFileSync,statSync,mkdirSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {platforms,styles,views} from '../scripts/site/data.mjs'
import {releaseProject} from '../shared/updates.ts'
import {launchUI,useWebKit,auditUI} from './ui-engine.ts'

const [site,mode]=process.argv.slice(2).filter(v=>v!=='--webkit')
assert(site&&(!mode||mode==='--preview'))
const preview=mode==='--preview'
const root=resolve(site)
const version=JSON.parse(readFileSync('package.json','utf8')).version
const base='https://pages.example.test/heliu/'
const dir='.tmp/site-'+(useWebKit?'webkit':'chromium')
mkdirSync(dir,{recursive:true})
const project='https://github.com/'+releaseProject
const release=project+'/releases/download/v'+version+'/'
const expected=platforms(version).flatMap(([,,,files])=>files.map(([file])=>file)).sort()
const files=new Set()
for(const path of ['index.html','site.css','site.js','demo.html','guide.html','404.html','README.md','.nojekyll','assets/cover.png']){
  assert(statSync(join(root,path)).isFile())
}
const cover=readFileSync(join(root,'assets/cover.png'))
assert.deepEqual([cover.readUInt32BE(16),cover.readUInt32BE(20)],[1200,630])
const errors=[]
const browser=await launchUI()
try {
  const ctx=await browser.newContext({locale:'zh-CN',viewport:{width:1440,height:950}})
  const p=await ctx.newPage()
  p.setDefaultTimeout(10000)
  await p.route('**/*',async route=>{
    const url=new URL(route.request().url())
    if(!url.href.startsWith(base)) {
      errors.push('Unexpected remote resource '+url.origin)
      return route.abort()
    }
    const rel=url.pathname.slice(new URL(base).pathname.length)||'index.html'
    if(!/^(?:(?:index|404|demo|guide)\.html|site\.(?:css|js)|assets\/[a-z0-9-]+\.(?:svg|png))$/.test(rel)||!existsSync(join(root,rel))){
      errors.push('Unexpected local path '+rel)
      return route.abort()
    }
    files.add(rel)
    await route.fulfill({path:join(root,rel)})
  })
  p.on('pageerror',e=>errors.push(e.message))
  p.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text().slice(0,100))})
  const ready=async()=>{
    await p.evaluate(async()=>{
      await document.fonts.ready
      await Promise.all(Array.from(document.images,img=>img.decode()))
    })
  }
  const noOverflow=async name=>{
    const over=await p.evaluate(()=>[...document.querySelectorAll('html,body,header,.styles,.styles button,.tools,.screens,.package,.platform,.intro,.exhibit,.actions,#views,dialog,summary,nav,footer')].filter(el=>el.clientWidth>0&&el.scrollWidth>el.clientWidth+1).map(el=>[el.className||el.tagName,el.clientWidth,el.scrollWidth]))
    assert.deepEqual(over,[],name+' horizontal overflow '+JSON.stringify(over))
  }
  const shot=async name=>p.screenshot({path:dir+'/'+name+'.png',animations:'disabled'})
  const active=async id=>assert.equal(await p.locator('#views button[aria-selected=true]').getAttribute('id'),'tab-'+id)
  await p.goto(base)
  await ready()
  assert.equal(await p.locator('html').getAttribute('lang'),'zh-CN')
  assert.equal(await p.locator('html').getAttribute('data-art'),'glass')
  assert.equal(await p.locator('#mode').getAttribute('aria-pressed'),'false')
  assert.equal(await p.locator('#themes button[data-style]').count(),7)
  assert.equal(await p.locator('button[role=tab]').count(),views.length)
  assert.equal(await p.locator('.package').count(),expected.length)
  assert.equal(await p.locator('button.digest').count(),preview?0:expected.length)
  const addresses=await p.locator('a[href]').evaluateAll(links=>links.map(a=>a.getAttribute('href')))
  assert.equal(addresses.filter(address=>address===release+'SHA256SUMS.txt').length,1)
  assert.deepEqual(addresses.filter(a=>a.startsWith(release)).map(a=>a.slice(release.length)).sort(),[...expected,'SHA256SUMS.txt'].sort())
  for(const address of addresses) {
    if(address.startsWith('https://'))assert(address.startsWith(project))
    else if(address.startsWith('#'))assert.equal(await p.locator(address).count(),1)
    else if(address!=='./')assert(statSync(join(root,address.split('#')[0])).isFile())
  }
  assert(readFileSync(join(root,'guide.html'),'utf8').includes('id="english"'))
  if(!preview){
    const sums=await p.locator('.digest').evaluateAll(buttons=>buttons.map(b=>b.dataset.sha))
    assert(sums.every(hash=>/^[0-9a-f]{64}$/.test(hash)))
    await p.locator('.digest').first().click()
    const dialog=p.getByRole('dialog')
    assert.equal(await dialog.locator('#sum').innerText(),sums[0])
    await dialog.locator('#copy').click()
    await dialog.locator('#status').getByText(/已复制|请手动复制/).waitFor()
    await p.keyboard.press('Escape')
    await dialog.waitFor({state:'hidden'})
    assert.equal(await p.locator('.digest:focus').count(),1)
    const file=await p.locator('[data-file="heliu-preview.html"]').getAttribute('data-sha')
    assert.equal(file,createHash('sha256').update(readFileSync(join(root,'demo.html'))).digest('hex'))
  }
  for(const lang of ['zh','en']){
    if(lang==='en')await p.locator('#language').click()
    assert.equal(await p.locator('html').getAttribute('lang'),lang==='en'?'en':'zh-CN')
    if(lang==='en'){
      const visible=await p.locator('body').innerText()
      assert.doesNotMatch(visible.replace('简体中文',''),/\p{Script=Han}/u)
      assert.match(await p.locator('.guide').first().getAttribute('href'),/#english$/)
    }
    for(const [id] of styles){
      await p.locator('[data-style="'+id+'"]').click()
      await ready()
      assert.equal(await p.locator('#art').getAttribute('src').then(s=>s.split('/').pop()),id+'.svg')
      assert.equal(await p.locator('[data-style][aria-pressed=true]').count(),1)
      for(const dark of [true,false]){
        await p.locator('#mode').click()
        assert.equal(await p.locator('html').getAttribute('data-theme'),dark?'dark':'light')
        const ratio=await p.evaluate(()=>{
          function light(s){
            const [r,g,b]=s.match(/\d+/g).slice(0,3).map(x=>x/255).map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4)
            return .2126*r+.7152*g+.0722*b
          }
          const b=getComputedStyle(document.querySelector('.primary'))
          const [low,high]=[light(b.color),light(b.backgroundColor)].sort((a,b)=>a-b)
          return (high+.05)/(low+.05)
        })
        assert(ratio>=4.5,id+' primary contrast '+ratio)
      }
    }
    await p.locator('[data-style=glass]').click()
    const alpha=lang==='en'?'en-':''
    for(const [id,,,desktop,mobile] of views){
      await p.locator('#tab-'+id).click()
      await active(id)
      await ready()
      assert.equal(await p.locator('#screen').getAttribute('src'),'assets/'+alpha+desktop.toLowerCase()+'.png')
      assert.equal(await p.locator('#mobile').getAttribute('src'),'assets/'+alpha+mobile.toLowerCase()+'.png')
      await noOverflow(id)
    }
    await p.locator('#tab-updates').focus()
    await p.keyboard.press('ArrowRight')
    await active('assistant')
    await p.keyboard.press('End')
    await active('updates')
    await p.keyboard.press('Home')
    await active('assistant')
    await ready()
    for(const width of [1440,1101,960,800,768,500,390,360,320]){
      await p.setViewportSize({width,height:width>780?950:844})
      await p.evaluate(()=>window.scrollTo(0,0))
      await noOverflow(lang+' '+width)
      // Playwright adds an inline style to synchronize WebKit screenshots.
      // Keep the published CSP active for every interaction in both engines.
      if(!useWebKit&&[1440,390].includes(width))await shot(lang+'-'+width)
      if(width===390){
        const violations=await auditUI(p)
        assert.deepEqual(violations.map(v=>[v.id,v.nodes.map(n=>n.target).slice(0,6)]),[])
      }
    }
    if(!preview){
      await p.locator('.digest').last().click()
      await noOverflow('digest '+lang)
      await p.locator('#dismiss').click()
      await p.locator('#verify').waitFor({state:'hidden'})
      assert.equal(await p.locator('.digest:focus').getAttribute('data-file'),await p.locator('.digest').last().getAttribute('data-file'))
    }
    await p.setViewportSize({width:1440,height:950})
  }
  await p.locator('[data-style=hills]').click()
  await p.locator('#mode').click()
  await p.reload()
  await p.locator('html[lang=en][data-art=hills][data-theme=dark]').waitFor({state:'attached'})
  await p.locator('a[href="demo.html#assistant"]').click()
  await p.locator('html[lang=en-US][data-art=hills][data-theme=dark]').waitFor({state:'attached'})
  await p.locator('.tour').waitFor()
  assert.deepEqual(errors,[])
  console.log('Site verified',version,expected.length,'downloads',files.size,'local resources, 2 languages, 7 themes, keyboard navigation, demo preferences, 9 sizes')
  await ctx.close()
}finally{await browser.close()}
