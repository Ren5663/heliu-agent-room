import {chromium} from 'playwright-core'
import {pathToFileURL} from 'node:url'
import {readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
const address=pathToFileURL(resolve(process.argv[2]||'dist/Heliu-Studio.html')).href
const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--disable-background-networking']})
try{
  const p=await browser.newPage({offline:true,locale:'zh-CN'})
  p.setDefaultTimeout(4500)
  const errors=[]
  p.on('request',req=>{if(!/^(file|data):/.test(req.url()))errors.push('unexpected network request')})
  p.on('pageerror',e=>errors.push(e.message))
  p.on('console',v=>{if(v.type()==='error')errors.push(v.text().slice(0,180))})
  await p.goto(address)
  assert.equal(await p.locator('script,form,iframe,object').count(),0)
  assert.equal(await p.locator('#home .index a').count(),21)
  assert.equal(await p.locator('#english .index a').count(),21)
  const check=async()=>assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&
    document.querySelectorAll('section').length===44&&[...document.querySelectorAll('section')].filter(e=>e.clientWidth>0).length===1))
  assert(await p.evaluate(()=>[...document.links].every(l=>l.getAttribute('href').startsWith('#')&&document.querySelector(l.hash))&&
    [...document.images].every(i=>i.complete&&i.naturalWidth>0&&i.alt.length)))
  for(const width of [390,1440,320]){
    await p.setViewportSize({width,height:width<400?820:933})
    for(const en of [false,true]){
      if(en)await p.locator('#home a.language').click()
      const home=p.locator(en?'#english':'#home')
      await check()
      await home.locator('.main').click()
      for(let i=1;i<=21;i++){
        const id=String(i).padStart(2,'0')
        const section=p.locator((en?'#en':'#s')+id)
        await section.waitFor()
        await check()
        if(en)assert.doesNotMatch(await section.locator('.copy').innerText(),/\p{Script=Han}/u)
        if(i===12){
          await section.locator('header a.language').click()
          const other=p.locator((en?'#s':'#en')+id)
          await other.waitFor()
          await check()
          await other.locator('header a.language').click()
          await section.waitFor()
        }
        if((i===1||i===19)&&width!==320)await p.screenshot({path:'.tmp/screens/studio-tour-'+(en?'en-':'')+i+'-'+width+'.png'})
        await section.locator('nav .main').click()
      }
      await home.waitFor()
      if(en)await home.locator('.language').click()
      await p.locator('#home').waitFor()
    }
  }
  await p.locator('a[href="#s12"]:visible').first().click()
  await p.getByRole('heading',{name:'把问题交给具体会话'}).waitFor()
  await p.locator('#s12 header a[href="#home"]').click()
  await p.locator('#home').waitFor()
  if(process.env.HELIU_TOUR_PDF==='1'){
    // Generate on a blank document so the build path cannot become a link.
    await p.goto('about:blank')
    await p.setContent(readFileSync(new URL(address),'utf8'))
    await p.emulateMedia({media:'print',colorScheme:'light'})
    assert.equal(await p.locator('section:visible').count(),44)
    const pdf=await p.pdf({preferCSSPageSize:true,printBackground:true,tagged:true,outline:true,displayHeaderFooter:false})
    const content=pdf.toString('latin1')
    assert.equal(content.match(/\/Type\s*\/Page\b/g)?.length,44)
    assert(!/\/URI\b|\/JavaScript\b|\/EmbeddedFile\b|file:\/\//i.test(content))
    writeFileSync('dist/Heliu-Studio.pdf',pdf)
    console.log('Print · 44 pages, no external links')
  }
  assert.deepEqual(errors,[])
  console.log('Offline studio tour · 21 screens × 2 languages, navigation, 3 sizes, local images only')
}finally{await browser.close()}
