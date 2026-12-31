// Exercise the actual production viewport bridge and the offline UI. No
// Android SDK, credentials or server are required for these regression checks.
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {launchUI,useWebKit} from './ui-engine.ts'
import {csp} from '../shared/bridge.ts'

const browser=await launchUI()
const errors:string[]=[]
const viewport={width:390,height:844}
const opts={viewport,isMobile:true,hasTouch:true,deviceScaleFactor:2,locale:'en-US'}
try{
  for(const [upgraded,stored,expected] of [[false,'','glass'],[true,'','pixel'],[true,'flora','flora']] as const){
    const p=await browser.newPage(opts)
    p.on('pageerror',e=>errors.push(e.message))
    p.setDefaultTimeout(8500)
    const site='https://appassets.androidplatform.net'
    await p.route('**/*',route=>{
      const url=new URL(route.request().url())
      assert.equal(url.origin,site)
      assert.ok(['/index.html','/app.js','/app.css','/icon.svg'].includes(url.pathname))
      return route.fulfill({path:resolve('dist/web',url.pathname.slice(1)),headers:{'Content-Security-Policy':csp}})
    })
    await p.addInitScript(({upgraded,stored})=>{
      const w=window as any
      if(!upgraded)Object.defineProperty(navigator,'hardwareConcurrency',{value:2})
      if(stored){
        localStorage.setItem('heliu.art',stored)
        localStorage.setItem('heliu.theme','dark')
      }
      window.addEventListener('load',()=>{
        const channel=new MessageChannel()
        w.tones=[]
        channel.port2.onmessage=({data})=>{
          if(data.startsWith('bars:'))return w.tones.push(data)
          const {id,path}=JSON.parse(data)
          if(path!=='local/hosts')throw new Error('unexpected request')
          channel.port2.postMessage(JSON.stringify({id,status:200,text:JSON.stringify({
            platform:'Android',active:'',hosts:[],scope:'fixture',vault:true
          })}))
        }
        w.frame=(delta:object)=>channel.port2.postMessage(JSON.stringify({
          type:'frame',upgraded,reduceMotion:false,top:88,left:0,bottom:48,right:0,...delta
        }))
        const connect=()=>{
          window.postMessage('heliu-port-v2',location.origin,[channel.port1])
          channel.port2.postMessage('not a frame')
          channel.port2.postMessage('null')
          w.frame({})
        }
        if(upgraded&&!stored){
          // Exercise an implicit 2.2 default even when the connection is
          // slower than the loading-screen timeout on a cold WebView.
          setTimeout(connect,3250)
        }else connect()
      })
    },{upgraded,stored})
    await p.goto(site+'/index.html')
    await p.locator('.login').waitFor()
    assert.equal(await p.locator('html').getAttribute('data-art'),expected)
    if(!upgraded){
      assert.equal(await p.locator('html[data-lightweight]').count(),1)
      assert.equal(await p.locator('html').evaluate(r=>getComputedStyle(r).getPropertyValue('--blur').trim()),'none')
    }
    assert.equal(await p.evaluate(()=>localStorage.getItem('heliu.art')),expected)
    await p.waitForFunction(tone=>(window as any).tones.at(-1)===tone,stored?'bars:dark':'bars:light')
    const insets=()=>p.locator('#root').evaluate(el=>{
      const s=getComputedStyle(el)
      return [s.paddingTop,s.paddingRight,s.paddingBottom,s.paddingLeft].map(v=>parseFloat(v))
    })
    assert.deepEqual(await insets(),[44,0,24,0])
    await p.evaluate(()=>{
      const w=window as any
      w.frame({top:0,left:72,bottom:0,right:32,reduceMotion:true})
      w.frame({top:-1,left:0})
      w.frame({top:5000})
      w.frame({reduceMotion:'false'})
    })
    await p.locator('html[data-still]').waitFor({state:'attached'})
    assert.deepEqual(await insets(),[0,16,0,36])
    await p.evaluate(()=>(window as any).frame({bottom:0,upgraded:true}))
    await p.locator('html[data-still]').waitFor({state:'detached'})
    assert.deepEqual(await insets(),[44,0,0,0])
    assert.equal(await p.locator('html').getAttribute('data-art'),expected)
    await p.close()
  }
  // Measure changes of computed styles while opening and closing, including
  // browser-native modal backdrops. Avoid depending on a fixed frame rate.
  const p=await browser.newPage({...opts,deviceScaleFactor:1,reducedMotion:'no-preference'})
  p.setDefaultTimeout(8500)
  p.on('pageerror',e=>errors.push(e.message))
  await p.goto(pathToFileURL(resolve('dist/heliu-preview.html')).href+'#assistant')
  const bar=p.locator('.barhead .hamburger')
  const panel=p.locator('.sidebar')
  const show=async()=>{
    await bar.click()
    await p.locator('.sidebar.expanded').waitFor()
    await p.waitForFunction(()=>Math.abs(document.querySelector('.sidebar')!.getBoundingClientRect().left)<.5)
    assert.equal(await p.locator('.desk').getAttribute('inert'),'')
    assert.equal(await panel.getAttribute('role'),'dialog')
    assert.equal(await p.locator('.closeSide:focus').count(),1)
  }
  const closed=async()=>{
    await panel.waitFor({state:'hidden'})
    assert.equal(await p.locator('.desk').getAttribute('inert'),null)
    assert.equal(await p.locator('.sidebar[inert]').count(),1)
    await p.locator('.hamburger:focus').waitFor()
  }
  await bar.waitFor()
  await p.evaluate(()=>{
    const w=window as any
    w.runs=[]
    document.addEventListener('transitionrun',e=>{
      const target=e.target
      if(target instanceof HTMLElement&&target.matches('dialog,.sidebar,.scrim,.mobile-nav'))
        w.runs.push([target.tagName==='DIALOG'?'dialog':target.classList[0],e.propertyName,e.pseudoElement||''].join('/'))
    },true)
  })
  await show()
  await p.keyboard.press('Escape')
  await closed()
  await show()
  await p.locator('.scrim').click({position:{x:370,y:310}})
  await closed()
  // A list row on Android may lose pointer capture before the finger
  // reaches its destination. A real touch cancellation must still abort.
  await show()
  for(const kind of ['cancel','vertical','multitouch','release'] as const){
    const result=await panel.evaluate((el,kind)=>{
      const row=el.querySelector('.room-item')!
      const point=(x:number,y=363,id=4)=>({clientX:x,clientY:y,identifier:id})
      const start=point(245),mid=kind==='vertical'?point(242,291):point(211)
      const end=point(55,360)
      const touch=(type:string,touches:ReturnType<typeof point>[],changed=touches)=>{
        const ev=Object.assign(new Event(type,{bubbles:true,cancelable:true}),{touches,changedTouches:changed})
        row.dispatchEvent(ev)
        return ev.defaultPrevented
      }
      const pointer=(type:string,t:ReturnType<typeof point>)=>
        row.dispatchEvent(new PointerEvent(type,{pointerId:12,pointerType:'touch',bubbles:true,
          isPrimary:true,clientX:t.clientX,clientY:t.clientY}))
      pointer('pointerdown',start)
      touch('touchstart',[start])
      pointer('pointermove',mid)
      const handled=touch('touchmove',[mid])
      pointer('pointercancel',mid)
      const sliding=el.hasAttribute('data-sliding')
      if(kind==='multitouch')touch('touchstart',[mid,point(235,305,5)])
      if(kind==='cancel')touch('touchcancel',[],[mid])
      // A delayed pointerup from a cancelled stream must do nothing.
      pointer('pointerup',end)
      touch('touchend',[],[end])
      return {handled,sliding,reset:!el.hasAttribute('data-sliding')}
    },kind)
    assert.deepEqual(result,{handled:kind!=='vertical',sliding:kind!=='vertical',reset:true},kind)
    if(kind==='release')await closed()
    else{
      await p.waitForFunction(()=>Math.abs(document.querySelector('.sidebar')!.getBoundingClientRect().left)<.5)
      assert.equal(await p.locator('.sidebar.expanded').count(),1)
    }
  }
  if(!useWebKit){
    const session=await p.context().newCDPSession(p)
    async function swipe(dx:number,dy:number,cancel=false,reverse=false){
      for(let i=0;i<=(reverse?14:7);i++){
        const f=(i<=7?i:14-i)/7
        await session.send('Input.dispatchTouchEvent',{type:i?'touchMove':'touchStart',
          touchPoints:[{x:250+dx*f,y:360+dy*f,id:1}]})
      }
      await session.send('Input.dispatchTouchEvent',{type:cancel?'touchCancel':'touchEnd',touchPoints:[]})
    }
    await show()
    for(const f of [()=>swipe(-25,0),()=>swipe(0,105),()=>swipe(-164,0,true),()=>swipe(-145,0,false,true)]){
      await f()
      await p.waitForFunction(()=>Math.abs(document.querySelector('.sidebar')!.getBoundingClientRect().left)<.5)
      assert.equal(await p.locator('.sidebar.expanded').count(),1)
    }
    await swipe(-155,10)
    await closed()
  }
  const dialog=p.locator('dialog[open]')
  const display=p.locator('.barhead .display-trigger')
  await display.click()
  await p.locator('dialog[data-visible]').waitFor()
  await p.waitForFunction(()=>Math.abs(document.querySelector('dialog')!.getBoundingClientRect().bottom-innerHeight)<.5)
  const box=await dialog.boundingBox()
  assert.ok(box&&box.height<=viewport.height*.75+1)
  assert.ok(await dialog.evaluate(el=>parseFloat(getComputedStyle(el,'::backdrop').opacity)>.95))
  // Move between opposing palettes twice before the next frame. Color
  // interpolation would briefly make the foreground indistinguishable.
  const paint=await dialog.evaluate(async el=>{
    const toggle=el.querySelector<HTMLInputElement>('[role=switch]')!
    const button=document.querySelector<HTMLElement>('.bot-compose .primary')!
    const result=[]
    for(let i=0;i<2;i++){
      toggle.click()
      await Promise.resolve()
      result.push({
        mode:document.documentElement.dataset.theme,
        color:getComputedStyle(button).color,
        fading:button.getAnimations().some(a=>'transitionProperty' in a&&String(a.transitionProperty).includes('color'))
      })
    }
    return result
  })
  assert.deepEqual(paint.map(v=>v.mode),['dark','light'])
  assert.notEqual(paint[0]!.color,paint[1]!.color)
  assert.ok(paint.every(v=>!v.fading))
  await p.waitForFunction(()=>!document.documentElement.style.getPropertyValue('--ink-time'))
  await p.keyboard.press('Escape')
  await dialog.waitFor({state:'detached'})
  const runs:string[]=await p.evaluate(()=>(window as any).runs)
  for(const id of ['dialog/transform/','sidebar/transform/','scrim/opacity/'])
    assert.ok(runs.filter(x=>x===id).length>=2,'Missing entry or exit transition '+id+' '+runs.join(' '))
  // The highlight must follow the selected tab on small screens, including
  // the non-adjacent jump from history to the board.
  const visit=async(link:string)=>{
    await show()
    await p.locator('.sidebar '+link).first().click()
    await panel.waitFor({state:'hidden'})
  }
  await visit('.room-item')
  const tabs=p.locator('.mobile-nav button')
  const tabNames=['board','chat','files','history']
  async function go(index:number){
    await tabs.nth(index).click()
    await p.waitForFunction(({index,name})=>{
      const nav=document.querySelector<HTMLElement>('.mobile-nav')!
      const current=nav.querySelector<HTMLElement>('button[aria-pressed=true]')!
      const paint=getComputedStyle(nav,'::before')
      const box=current.getBoundingClientRect()
      const center=nav.getBoundingClientRect().left+parseFloat(paint.left)
        +new DOMMatrixReadOnly(paint.transform).m41+parseFloat(paint.width)/2
      return nav.dataset.page===name&&nav.children[index]===current&&
        Math.abs(center-box.left-box.width/2)<1&&box.bottom<=innerHeight+1
    },{index,name:tabNames[index]})
    assert.equal(await p.locator('.mobile-nav button[aria-pressed=true]').count(),1)
  }
  for(const index of [1,2,3,0])await go(index)
  assert.ok(await p.locator('.mobile-nav').evaluate(nav=>
    parseFloat(getComputedStyle(nav,'::before').transitionDuration)>0))
  await visit('.assistant-link')
  // A late event from entering must not cut short an interrupted exit.
  await display.click()
  await p.locator('dialog[data-visible]').waitFor({state:'attached'})
  const interrupted=await dialog.evaluate(async el=>{
    el.querySelector<HTMLButtonElement>('header button')!.click()
    el.dispatchEvent(new TransitionEvent('transitionend',{propertyName:'transform'}))
    await Promise.resolve()
    return el.hasAttribute('data-exiting')&&el.isConnected
  })
  assert.ok(interrupted)
  await dialog.waitFor({state:'detached'})
  await p.emulateMedia({reducedMotion:'reduce'})
  await p.evaluate(()=>{(window as any).runs=[]})
  await visit('.room-item')
  await go(1)
  await go(0)
  assert.equal(await p.locator('.mobile-nav').evaluate(nav=>
    parseFloat(getComputedStyle(nav,'::before').transitionDuration)),0)
  await visit('.assistant-link')
  await show()
  await p.locator('.sidebar .closeSide').click()
  await closed()
  await display.click()
  await dialog.waitFor()
  await dialog.locator('header button').click()
  await dialog.waitFor({state:'detached'})
  assert.deepEqual(await p.evaluate(()=>(window as any).runs),[])
  await show()
  await p.setViewportSize({width:1280,height:800})
  await p.locator('.barhead .sidebtn').waitFor()
  // A WebKit media query listener can run after the new CSS is visible.
  await p.locator('.sidebar:not([role="dialog"])').waitFor()
  assert.equal(await panel.getAttribute('role'),null)
  assert.equal(await p.locator('.desk').getAttribute('inert'),null)
  await p.locator('.barhead .sidebtn').click()
  await panel.waitFor({state:'hidden'})
  await p.locator('.barhead .sidebtn').click()
  await panel.waitFor()
  await p.close()
  assert.deepEqual(errors,[])
  console.log('Frame insets, fresh and upgraded installs, bars, sidebar, focus, gestures, modal motion, reduced motion and resize passed.')
}finally{
  await browser.close()
}
