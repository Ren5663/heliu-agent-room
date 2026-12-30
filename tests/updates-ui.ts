// Full packaged UI against a simulated native channel. The fixture never contacts
// GitHub or a host. Separate tests verify the native signature and download paths.
import {build} from 'esbuild'
import {resolve} from 'node:path'
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
import {alternateView,launchUI,shots} from './ui-engine.ts'
import {csp} from '../shared/bridge.ts'
import {roomVersion} from '../shared/types.ts'
import {record} from './update-vectors.ts'
import {selectOffer} from '../shared/updates.ts'
import type {DownloadState,Offer} from '../shared/updates.ts'

const browser=await launchUI()
try{
  for(const platform of ['Android','Windows','macOS','iOS']){
    const ios=platform==='iOS',android=platform==='Android',phone=ios||android
    const script=android?undefined:await build({entryPoints:['web/app.tsx'],bundle:true,minify:true,platform:'browser',
      target:'es2022',jsx:'automatic',write:false,outfile:'app.js',define:{
        'process.env.NODE_ENV':'"production"','location.protocol':JSON.stringify(ios?'heliu-ios:':'heliu:'),'location.hostname':'"app"'}})
    const p=await browser.newPage({viewport:phone?{width:390,height:844}:{width:1280,height:830},locale:'zh-CN',
      hasTouch:phone,isMobile:phone,reducedMotion:'reduce'})
    const button=(name:string)=>p.getByRole('button',{name,exact:true})
    const site=android?'https://appassets.androidplatform.net':'https://app.invalid'
    const scope=randomUUID(),events:string[]=[],failures:string[]=[]
    const sample=record(),file=ios?'Heliu-iOS-Xcode.zip':'Heliu-Android.apk'
    const offer:Offer=phone?{version:sample.version,notes:sample.notes,notesEn:sample.notesEn,file,...sample.files[file]}:
      selectOffer(sample,platform==='Windows'?'win32':'darwin','arm64')
    let progress:DownloadState={state:'idle',received:0},prefs:unknown={},fail=false
    p.setDefaultTimeout(8000)
    p.on('pageerror',err=>failures.push(err.message))
    await p.route('**/*',route=>{
      const url=new URL(route.request().url())
      if(url.origin!==site||!['/index.html','/app.css','/app.js','/icon.svg'].includes(url.pathname)){
        failures.push('Unexpected request');return route.abort()
      }
      const js=script?.outputFiles.find(f=>f.path.endsWith('.js'))
      const body=url.pathname==='/app.js'&&js?{body:Buffer.from(js.contents),contentType:'text/javascript'}:{path:resolve('dist/web',url.pathname.slice(1))}
      return route.fulfill({...body,headers:{'Content-Security-Policy':csp,'Cache-Control':'no-store'}})
    })
    await p.exposeFunction('simulate',async(raw:string)=>{
      const {id,path,body,scope:client}=JSON.parse(raw)
      const reply=(v:unknown,status=200)=>({id,status,text:JSON.stringify(v)})
      if(path==='local/hosts')return reply({platform,updates:true,vault:true,active:'',scope,hosts:[]})
      assert.equal(path,'local/update')
      assert.equal(client,scope)
      const data=JSON.parse(body)
      assert(!('url' in data))
      events.push(data.action)
      switch(data.action){
        case 'prefs':return reply(prefs)
        case 'save':prefs=data.prefs;return reply({})
        case 'check':return fail?reply({error:'更新清单签名或内容无效，已停止更新。'},400):reply(android?{...offer,progress}:offer)
        case 'status':return reply({progress})
        case 'download':
          assert.equal(data.version,offer.version)
          progress={state:'downloading',received:10,version:offer.version,file:data.portable?offer.portable!.file:offer.file}
          return reply({progress})
        case 'cancel':progress={...progress,state:'cancelled'};return reply({progress})
        case 'install':return reply({permission:true})
        case 'reveal':case 'page':return reply({})
        default:failures.push('Unexpected bridge request');return reply({},400)
      }
    })
    await p.addInitScript(kind=>{
      const native=window as any
      if(kind==='iOS')native.webkit={messageHandlers:{heliu:{postMessage:native.simulate}}}
      else if(kind==='Android')window.addEventListener('load',()=>{
        const channel=new MessageChannel()
        channel.port2.onmessage=async({data})=>channel.port2.postMessage(JSON.stringify(await native.simulate(data)))
        window.postMessage('heliu-port-v1',location.origin,[channel.port1])
      })
      else native.heliu={request:native.simulate}
    },platform)
    await p.goto(site+'/index.html')
    await p.locator('.release-alert').waitFor()
    assert(!events.includes('download'))
    await p.locator('.release-alert button').first().click()
    const dialog=p.getByRole('dialog',{name:'版本与更新'})
    await dialog.waitFor()
    assert.match(await dialog.innerText(),/已验证更新清单签名/)
    if(phone){
      const box=(await dialog.boundingBox())!
      assert(box.height<=634&&box.y>=210)
    }
    if(platform==='Windows')assert.match(await dialog.innerText(),/发布者未知/)
    if(platform==='macOS')assert.match(await dialog.innerText(),/未经 Apple 公证/)
    if(ios){
      assert.match(await dialog.innerText(),/Xcode/)
      assert.equal(await dialog.locator('button.primary').count(),0)
      await button('GitHub 发布页').click()
    }else{
      await button(android?'下载更新':'下载安装包').click()
      await p.locator('progress').waitFor()
      await button('取消下载').click()
      await p.locator('progress').waitFor({state:'hidden'})
      if(platform==='Windows')await p.getByRole('button',{name:/^免安装版/}).click()
      else await button(android?'下载更新':'下载安装包').click()
      await p.locator('progress').waitFor()
      progress={...progress,state:'ready',received:offer.size}
      await button(android?'打开系统安装器':'显示已下载的文件').click()
      if(android){
        await p.getByText(/只为合流开启“允许安装此来源的应用”/).waitFor()
        await p.reload()
        await button('版本与更新').click()
        await button('检查更新').click()
        await button('打开系统安装器').waitFor()
        assert.equal(events.filter(e=>e==='download').length,2)
      }else assert(events.includes('reveal'))
      progress={state:'idle',received:0}
      await button('检查更新').click()
    }
    await button('关闭').click()
    await dialog.waitFor({state:'hidden'})
    const open=async()=>{await button('版本与更新').click();await dialog.waitFor()}
    await open()
    const automatic=p.getByRole('switch',{name:'自动检查更新'})
    await automatic.uncheck()
    await p.waitForTimeout(120)
    const n=events.filter(x=>x==='check').length
    await p.reload()
    await open()
    await automatic.waitFor()
    assert(!await automatic.isChecked())
    assert.equal(n,events.filter(x=>x==='check').length)
    fail=true
    await button('检查更新').click()
    await p.getByRole('alert').filter({hasText:'已停止更新'}).waitFor()
    fail=false
    await automatic.check()
    await button('跳过此版本').click()
    await p.waitForTimeout(150)
    await p.reload()
    await open()
    await button('检查更新').click()
    await button('恢复此版本提醒').waitFor()
    assert.equal(await p.locator('.release-alert').count(),0)
    offer.version=roomVersion
    await button('检查更新').click()
    await p.getByText('已是最新版本',{exact:true}).waitFor()
    for(const width of phone?[320,390]:[920,1280]){
      await p.setViewportSize({width,height:width===320?600:844})
      assert(await p.evaluate(()=>Array.from(document.querySelectorAll('dialog,.modalcontent')).every(el=>el.scrollWidth<=el.clientWidth+1)))
    }
    await p.screenshot({path:shots+'/update-'+platform+'.png',animations:'disabled'})
    if(platform==='Windows'||platform==='Android')await alternateView(p,'update-'+platform)
    await button('关闭').click()
    await p.close()
    assert.deepEqual(failures,[])
    console.log(platform,'automatic check, preferences, signed offer, explicit actions, failures and offline recovery passed')
  }
}finally{await browser.close()}
