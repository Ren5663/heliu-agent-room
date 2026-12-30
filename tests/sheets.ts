// Exercise native touch direction arbitration on the actual offline UI, with no
// remote host, cookies or internal component state involved.
import {launchUI,shots} from './ui-engine.ts'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {strict as assert} from 'node:assert'
const browser=await launchUI()
try{
  const errors:string[]=[]
  const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,reducedMotion:'reduce',locale:'zh-CN'})
  page.on('pageerror',err=>errors.push(err.message))
  page.setDefaultTimeout(4500)
  const session=await page.context().newCDPSession(page)
  async function drag(x:number,y:number,dx:number,dy:number,cancel=false){
    for(let step=0;step<=8;step++){
      await session.send('Input.dispatchTouchEvent',{type:step?'touchMove':'touchStart',touchPoints:[{x:x+dx*step/8,y:y+dy*step/8,id:1}]})
    }
    await session.send('Input.dispatchTouchEvent',{type:cancel?'touchCancel':'touchEnd',touchPoints:[]})
  }
  await page.goto(pathToFileURL(resolve('dist/heliu-preview.html')).href)
  const dialog=page.locator('dialog[open]').last()
  const body=dialog.locator('.modalcontent')
  const open=async()=>{
    await page.getByRole('button',{name:'交付物',exact:true}).tap()
    await page.locator('.fileline').first().tap()
    await dialog.waitFor()
    return (await dialog.boundingBox())!
  }
  const box=await open()
  assert(box.height<=844*.75+1&&box.y>=844*.25-1)
  assert(Math.abs(box.y+box.height-844)<2)
  assert(await body.evaluate(el=>el.scrollHeight>el.clientHeight),'need scrollable fixture')
  await page.screenshot({path:shots+'/phone-sheet.png'})
  // Small movement, pan to the right, cancelled drag.
  await drag(170,box.y+20,0,23)
  await drag(60,box.y+20,204,63)
  await drag(170,box.y+20,0,171,true)
  assert.equal(await dialog.count(),1)
  assert.equal((await dialog.boundingBox())!.y,box.y)
  await drag(182,box.y+176,0,-121)
  await page.waitForTimeout(380)
  assert(await body.evaluate(el=>el.scrollTop>0),'native scrolling still works')
  await drag(170,box.y+105,0,230)
  await page.waitForTimeout(130)
  assert.equal(await dialog.count(),1,'down scroll inside list kept the sheet open')
  await body.evaluate(el=>el.scrollTop=0)
  await drag(23,box.y+85,1,169)
  await dialog.waitFor({state:'detached'})
  await open()
  await body.evaluate(el=>el.scrollTop=100)
  await drag(193,box.y+11,2,172)
  await dialog.waitFor({state:'detached'})
  await open()
  // Emulate WebView coalescing a long swipe down to one small move and the
  // final release, then a swipe that reverses before finger-up.
  const dropped=async(last:number)=>dialog.locator('header').evaluate((header,last)=>{
    const target=document.querySelector('dialog[open] .modalcontent')!
    target.scrollTop=0
    const y=header.getBoundingClientRect().top+20
    function send(type:string,dy:number){
      const point=new Touch({identifier:9,target,clientX:60,clientY:y+dy})
      target.dispatchEvent(new TouchEvent(type,{touches:type==='touchend'?[]:[point],changedTouches:[point],bubbles:true,cancelable:true}))
    }
    send('touchstart',0)
    send('touchmove',last>90?29:176)
    send('touchend',last)
  },last)
  await dropped(14)
  assert.equal(await dialog.count(),1,'reversed gesture stays open')
  await dropped(224)
  await dialog.waitFor({state:'detached'})
  await open()
  const input=page.locator('textarea[aria-label=测试输入]')
  await body.evaluate(el=>{
    const draft=document.createElement('textarea')
    draft.setAttribute('aria-label','测试输入')
    draft.dataset.unsaved='true'
    draft.style.minHeight='65px'
    el.prepend(draft)
    el.scrollTop=0
  })
  await input.fill('保留这段未提交的目标')
  const rect=(await input.boundingBox())!
  await drag(rect.x+18,rect.y+12,0,178)
  assert.equal(await page.locator('dialog[open]').count(),1)
  await drag(193,box.y+12,1,200)
  const discard=page.getByRole('dialog',{name:'放弃未保存的修改？'})
  const keep=async()=>{
    await discard.waitFor()
    await discard.getByRole('button',{name:'继续编辑'}).tap()
    await discard.waitFor({state:'detached'})
  }
  await keep()
  assert.equal(await input.inputValue(),'保留这段未提交的目标')
  for(const how of ['button','system','backdrop','button']){
    // The first close tap can immediately follow the cancelled swipe.
    if(how==='system')await page.keyboard.press('Escape')
    else if(how==='backdrop')await page.touchscreen.tap(110,44)
    else await page.getByRole('button',{name:'关闭',exact:true}).tap()
    await keep()
    assert.equal(await input.inputValue(),'保留这段未提交的目标')
  }
  await drag(193,box.y+12,0,194)
  await discard.waitFor()
  await discard.getByRole('button',{name:'放弃修改并关闭'}).tap()
  await dialog.waitFor({state:'detached'})
  await open()
  await page.setViewportSize({width:844,height:390})
  const short=(await dialog.boundingBox())!
  assert(short.height<=390*.75+1)
  await page.emulateMedia({reducedMotion:'no-preference'})
  await page.waitForTimeout(230)
  await drag(193,short.y+12,2,121)
  await dialog.waitFor({state:'detached'})
  await page.setViewportSize({width:390,height:844})
  await page.locator('.barhead .display-trigger').tap()
  await dialog.locator('.display-settings').waitFor()
  await dialog.locator('input[value="hills"]').tap()
  await page.locator('html[data-art="hills"]').waitFor({state:'attached'})
  await page.waitForTimeout(300)
  const options=(await dialog.boundingBox())!
  assert(options.height<=844*.75+1)
  await drag(178,options.y+24,0,165)
  await dialog.waitFor({state:'detached'})
  assert.equal(await page.locator('html').getAttribute('data-art'),'hills')
  assert.deepEqual(errors,[])
  console.log('Bottom sheet · 75% portrait and landscape, scrolling, horizontal pan, cancelled gesture, short drag and both dismiss paths OK')
}finally{await browser.close()}
