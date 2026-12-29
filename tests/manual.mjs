import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
import {mkdirSync} from 'node:fs'
const url=pathToFileURL(resolve(process.argv[2]||'dist/Heliu-Guide.html'))
const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--disable-background-networking']})
const errors=[]
try{
 const ctx=await browser.newContext({offline:true,locale:'zh-CN'})
 const page=await ctx.newPage()
 page.setDefaultTimeout(9000)
 page.on('request',r=>{if(!/^(file|data):/.test(r.url()))errors.push(r.url())})
 page.on('pageerror',e=>errors.push(e.message))
 page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
 await page.goto(url.href)
 assert.equal(await page.locator('article').count(),12)
 assert.equal(await page.locator('article h1').count(),12)
 assert.equal(await page.locator('script,iframe,object,form,embed').count(),0)
 const report=await page.evaluate(()=>{
   const targets=Array.from(document.querySelectorAll('[id]'),n=>n.id)
   const badLinks=Array.from(document.links).filter(l=>l.protocol==='https:'?!l.rel.includes('noreferrer'):!l.getAttribute('href').startsWith('#')||!targets.includes(l.hash.slice(1)))
   const badImages=Array.from(document.images).filter(i=>!i.complete||!i.naturalWidth||!i.src.startsWith('data:image/png;base64,')||!i.hasAttribute('alt'))
   return {links:document.links.length,duplicate:targets.length-new Set(targets).size,images:document.images.length,badImages:badImages.length,badLinks:badLinks.map(l=>l.href)}
 })
 assert.equal(report.duplicate,0)
 assert.deepEqual(report.badLinks,[])
 assert(report.images>=20)
 assert.equal(report.badImages,0)
 mkdirSync('.tmp/screens',{recursive:true})
 for(const width of [1440,1024,768,390,320]){
   await page.setViewportSize({width,height:940})
   await page.evaluate(()=>scrollTo(0,0))
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow at '+width)
   if(width===1440||width===390)await page.screenshot({path:'.tmp/screens/manual'+width+'.png'})
   await page.locator('nav a[href="#agents"]').click()
   assert((await page.locator('#agents h1').boundingBox()).y<130)
   if(width===390)await page.screenshot({path:'.tmp/screens/manual-agents.png'})
   await page.locator('#agents .back').click()
   await page.locator('.intro a[href="#operations-5"]').click()
   assert.match(await page.locator('#operations-5').innerText(),/升级/)
   assert((await page.locator('#operations-5').boundingBox()).y<100)
 }
 assert.deepEqual(errors,[])
 console.log('Offline manual verified',report,'five viewport sizes, no external requests')
}finally{await browser.close()}
