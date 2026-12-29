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
  const check=async()=>assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&
    document.querySelectorAll('section').length===22&&[...document.querySelectorAll('section')].filter(e=>e.clientWidth>0).length===1))
  assert(await p.evaluate(()=>[...document.links].every(l=>l.getAttribute('href').startsWith('#')&&document.querySelector(l.hash))&&
    [...document.images].every(i=>i.complete&&i.naturalWidth>0&&i.alt.length)))
  for(const width of [390,1440,320]){
    await p.setViewportSize({width,height:width<400?820:933})
    await check()
    await p.locator('#home .main').click()
    for(let i=1;i<=21;i++){
      const section=p.locator('#s'+String(i).padStart(2,'0'))
      await section.waitFor()
      await check()
      if((i===1||i===19)&&width!==320)await p.screenshot({path:'.tmp/screens/studio-tour-'+i+'-'+width+'.png'})
      await section.locator('nav .main').click()
    }
    await p.locator('#home').waitFor()
  }
  await p.locator('a[href="#s12"]:visible').first().click()
  await p.getByRole('heading',{name:'把问题交给具体会话'}).waitFor()
  await p.locator('#s12 header a').click()
  await p.locator('#home').waitFor()
  if(process.env.HELIU_TOUR_PDF==='1'){
    // Generate on a blank document so the build path cannot become a link.
    await p.goto('about:blank')
    await p.setContent(readFileSync(new URL(address),'utf8'))
    await p.emulateMedia({media:'print',colorScheme:'light'})
    assert.equal(await p.locator('section:visible').count(),22)
    const pdf=await p.pdf({preferCSSPageSize:true,printBackground:true,tagged:true,outline:true,displayHeaderFooter:false})
    const content=pdf.toString('latin1')
    assert.equal(content.match(/\/Type\s*\/Page\b/g)?.length,22)
    assert(!/\/URI\b|\/JavaScript\b|\/EmbeddedFile\b|file:\/\//i.test(content))
    writeFileSync('dist/Heliu-Studio.pdf',pdf)
    console.log('Print · 22 pages, no external links')
  }
  assert.deepEqual(errors,[])
  console.log('Offline studio tour · 21 screens, navigation, 3 sizes, local images only')
}finally{await browser.close()}
