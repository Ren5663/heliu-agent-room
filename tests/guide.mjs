import {chromium} from "playwright-core"
import {pathToFileURL,fileURLToPath} from "node:url"
import {existsSync,readFileSync} from "node:fs"
import {resolve} from "node:path"
import assert from "node:assert/strict"
const base=pathToFileURL(resolve(process.argv[2]??'dist/share','START.html'))
const brow=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox','--disable-background-networking','--disable-gpu','--disable-dev-shm-usage','--no-first-run']})
try{
const p=await brow.newPage({locale:'zh-CN',offline:true})
const errors=[]
p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
p.on('pageerror',e=>errors.push(String(e)))
p.on('request',r=>{if(!r.url().startsWith('file:'))errors.push(r.url())})
await p.goto(base.href)
const links=await p.locator('a').evaluateAll(as=>as.map(a=>a.href))
for(const link of links){
 const url=new URL(link)
 assert.equal(url.protocol,'file:')
 assert(existsSync(fileURLToPath(url)),url.href)
}
assert.equal(await p.locator('article a').count(),11)
const checksums=new Map(readFileSync(new URL('SHA256SUMS.txt',base),'utf8').trim().split('\n').map(line=>[line.slice(66),line.slice(0,64)]))
const downloads=await p.locator('article').evaluateAll(cards=>cards.map(card=>[
  card.querySelector('a').getAttribute('href'),card.querySelector('code').textContent
]))
assert.equal(new Set(downloads.map(([name])=>name)).size,11)
for(const [name,digest] of downloads)assert.equal(digest,checksums.get(name),'checksum shown for '+name)
assert(await p.locator('img').evaluateAll(images=>images.length===2&&images.every(el=>el.complete&&el.naturalWidth===1440)))
for(const width of [1440,912,700,360,320]){
 await p.setViewportSize({width,height:930})
 await p.locator('details').evaluateAll(ds=>ds.forEach(d=>d.open=true))
 assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow '+width)
 await p.locator('details').evaluateAll(ds=>ds.forEach(d=>d.open=false))
 const demoLinks=await p.locator('.examples a').evaluateAll(links=>links.map(el=>{
   const rect=el.getBoundingClientRect()
   const text=document.createRange()
   const label=[...el.querySelectorAll('[lang]')].find(node=>node.getClientRects().length)
   text.selectNodeContents(label??el)
   return {left:rect.left,right:rect.right,top:rect.top,height:rect.height,lines:text.getClientRects().length}
 }))
 assert.equal(demoLinks.length,3)
 assert(demoLinks.every((r,i)=>r.lines===1&&r.height>=44&&r.top===demoLinks[0].top&&(!i||r.left-demoLinks[i-1].right>=12)), 'example link spacing '+width+' '+JSON.stringify(demoLinks))
 if(width===1440||width===360)await p.screenshot({path:'.tmp/screens/guide'+width+'.png'})
 await p.locator('label[for=lang]').click()
 assert.equal(await p.locator('#lang').isChecked(),true)
 assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'English overflow '+width)
 assert.equal(await p.locator('article:visible').count(),11)
 assert.match(await p.locator('main').innerText(),/Your own team/)
 assert.doesNotMatch((await p.locator('main').innerText()).replace('简体中文',''),/\p{Script=Han}/u)
 if(width===1440||width===360)await p.screenshot({path:'.tmp/screens/guide-en-'+width+'.png'})
 await p.locator('label[for=lang]').click()
}
await p.locator('a.button[href="Heliu-Guide.html"]').click()
// The navigation is visible before all chapters and embedded images have parsed.
await p.waitForURL(new URL('Heliu-Guide.html',base).href,{waitUntil:'load'})
await p.locator('nav a[href="#agents"]').waitFor()
assert.equal(await p.locator('article h1').count(),15)
for(const link of links){
 const url=new URL(link)
 if(url.pathname.endsWith('/Heliu-Guide.html')&&url.hash)assert.equal(await p.locator(url.hash).count(),1,url.hash)
}
await p.goBack()
await p.locator('a.button[href="Heliu-Studio.html"]').click()
await p.locator('#home .main').waitFor()
await p.goBack()
await p.locator('a[href="heliu-preview.html#assistant"]').click()
await p.getByRole('button',{name:'发送示例需求'}).waitFor()
await p.goBack()
await p.locator('a[href="heliu-preview.html"]').click()
await p.getByText('会议室预约冲突检测',{exact:true}).filter({visible:true}).first().waitFor({timeout:5000})
await p.goBack()
await p.locator('a[href="heliu-preview.html#team"]').click()
await p.getByRole('button',{name:'查看协作记录'}).waitFor({timeout:7500})
assert.equal(await p.locator('.projected-step').count(),4)
assert.deepEqual(errors,[])
console.log(links.length+' links, all local, eleven packages and digests, two languages, five viewport sizes, guide and preview load without requests')
}finally{await brow.close()}
