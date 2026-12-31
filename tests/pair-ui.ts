import {build} from 'esbuild'
import {csp} from '../shared/bridge.ts'
import {launchUI,shots,touch} from './ui-engine.ts'
import {resolve} from 'node:path'
import {mkdirSync} from 'node:fs'
import {randomBytes} from 'node:crypto'
import {pairCode,qr} from '../server/pair.ts'
import assert from 'node:assert/strict'

// The test browser has no iOS or Electron custom scheme, so only the two scheme constants
// are supplied to a disposable build of the same UI. Android uses the exact production bundle.
const browser=await launchUI()
const folder=shots
mkdirSync(folder,{recursive:true})
try{
  for(const name of ['iOS','Windows','Android']){
    const windows=name==='Windows'
    const custom=name==='Android'?null:await build({entryPoints:['web/app.tsx'],bundle:true,minify:true,platform:'browser',target:'es2022',jsx:'automatic',write:false,outfile:'fixture.js',define:{
      'process.env.NODE_ENV':'"production"','location.protocol':JSON.stringify(windows?'heliu:':'heliu-ios:'),'location.hostname':'"app"'
    }})
    const page=await browser.newPage({locale:'zh-CN',...(windows?{}:touch),viewport:windows?{width:1280,height:800}:{width:360,height:774}})
    const site=name==='Android'?'https://appassets.androidplatform.net':'https://native.invalid'
    const events:string[]=[],errors:string[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(6000)
    await page.route('**/*',route=>{
      const url=new URL(route.request().url())
      if(url.origin!==site||!['/app.js','/index.html','/app.css','/icon.svg'].includes(url.pathname)){
        errors.push(url.hostname)
        return route.abort()
      }
      const js=custom?.outputFiles.find(o=>o.path.endsWith('.js'))
      const resource=url.pathname==='/app.js'&&js?{body:js.contents as Uint8Array,contentType:'text/javascript'}:{path:resolve('dist/web',url.pathname.slice(1))}
      return route.fulfill({...('body' in resource?{body:Buffer.from(resource.body!),contentType:resource.contentType}:resource),headers:{'Content-Security-Policy':csp}})
    })
    const bytes=randomBytes(20)
    const pin=randomBytes(32).toString('hex')
    const make=(n:number)=>pairCode('100.100.10.15',43210,pin,bytes.toString('base64url'),Date.now()+n)
    const code=make(590000)
    await page.exposeFunction('simulate',async(raw:string)=>{
      const {id,path,body}=JSON.parse(raw)
      events.push(path)
      if(path==='local/hosts')return {id,status:200,text:JSON.stringify({platform:name,scope:'fixture',active:'',hosts:[],vault:true})}
      if(path==='local/scan'&&!windows)return {id,status:200,text:JSON.stringify({code})}
      if(path==='session'){
        if(JSON.parse(body).ticket!==code)errors.push('unexpected credential')
        return {id,status:403,text:JSON.stringify({error:'已交给原生层验证'})}
      }
      return {id,status:401,text:'{}'}
    })
    await page.addInitScript((kind)=>{
      const host=window as any
      if(kind==='Windows')host.heliu={request:host.simulate}
      else if(kind==='iOS')host.webkit={messageHandlers:{heliu:{postMessage:host.simulate}}}
      else window.addEventListener('load',()=>{
        const channel=new MessageChannel()
        channel.port2.onmessage=async({data})=>channel.port2.postMessage(JSON.stringify(await host.simulate(data)))
        window.postMessage('heliu-port-v1',location.origin,[channel.port1])
      })
    },name)
    await page.goto(site+'/index.html')
    if(windows)await page.getByText('连接已有主机',{exact:true}).click()
    await page.locator('.login').waitFor()
    await page.screenshot({path:folder+(windows?'/pair-desktop.png':name==='iOS'?'/pair-ios.png':'/pair-phone.png')})
    if(!windows){
      // Android insets resize the WebView while the keyboard is open.
      // The submit action must not cover the active input, even mid-scroll.
      const alias=page.getByRole('textbox',{name:/主机别名/})
      const unobscured=async(height:number)=>{
        await alias.focus()
        await page.setViewportSize({width:390,height})
        await alias.evaluate(el=>el.scrollIntoView({block:'end'}))
        await alias.fill('测试主机')
        const hit=await alias.evaluate(el=>{
          const field=el.getBoundingClientRect()
          const submit=document.querySelector('.pair-submit')!.getBoundingClientRect()
          return field.top>=0&&field.bottom<=innerHeight+1&&submit.top>=field.bottom&&
            document.elementFromPoint(field.left+field.width/2,field.bottom-8)===el
        })
        assert(hit,'软键盘展开时能编辑整个别名输入框')
        await alias.blur()
        await page.setViewportSize({width:360,height:774})
      }
      await unobscured(490)
      await page.getByRole('button',{name:'扫一扫'}).click()
      await page.locator('.peer strong').waitFor()
      await unobscured(348)
      assert.equal(events.filter(p=>p==='local/scan').length,1)
    }
    const input=page.locator('input[type=password]')
    const connect=page.getByRole('button',{name:'配对并连接'})
    const editing=()=>input.evaluate(e=>new Promise<boolean>(r=>requestAnimationFrame(()=>r(e===document.activeElement))))
    if(!windows){
      await page.setViewportSize({width:390,height:480})
      await input.fill(code.slice(0,40))
      assert.ok(await editing())
      await input.fill(code)
      await page.waitForFunction(()=>!document.querySelector('input[type=password]:focus'))
      assert.ok(await connect.evaluate(b=>{
        const rect=b.getBoundingClientRect()
        const pin=document.querySelector('.peer code')!.getBoundingClientRect()
        return pin.top>=0&&pin.bottom<=rect.top&&rect.bottom<=innerHeight+1
      }))
      assert.equal(events.filter(p=>p==='session').length,0)
      await page.setViewportSize({width:360,height:774})
    }
    await input.fill(make(-120000))
    assert.ok(await editing())
    await connect.click()
    await page.getByText(/过期/).waitFor()
    await input.fill(code.slice(0,89)+(code.endsWith('AAA')?'BBB':'AAA'))
    assert.ok(await editing())
    await connect.click()
    await page.getByText(/校验失败/).waitFor()
    assert.equal(events.filter(p=>p==='session').length,0)
    const matrix=qr(code),n=matrix.getModuleCount()
    const dots=Array.from({length:n},(_,row)=>Array.from({length:n},(_,col)=>matrix.isDark(row,col)))
    const encoded=await page.evaluate(rows=>{
      const canvas=document.createElement('canvas')
      canvas.width=canvas.height=(rows.length+8)*8
      const g=canvas.getContext('2d')!
      g.fillStyle='white'
      g.fillRect(0,0,canvas.width,canvas.height)
      g.fillStyle='black'
      rows.forEach((row,y)=>row.forEach((b,x)=>{if(b)g.fillRect((4+x)*8,(4+y)*8,8,8)}))
      return canvas.toDataURL('image/png').split(',')[1]
    },dots)
    await input.fill('')
    await page.locator('input[type=file]').setInputFiles({name:'fixture.png',mimeType:'image/png',buffer:Buffer.from(encoded,'base64')})
    await page.locator('.peer strong').waitFor()
    assert.equal(await page.locator('.peer strong').textContent(),'100.100.10.15:43210')
    assert.equal((await page.locator('.peer code').textContent())?.replaceAll(':','').toLowerCase(),pin)
    assert(await page.locator('.peer').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    await connect.click()
    await page.getByText('已交给原生层验证').waitFor()
    assert.equal(events.filter(p=>p==='session').length,1)
    assert.deepEqual(errors,[])
    await page.close()
    console.log(name,'桥接界面通过 · 键盘与别名可见、二维码本地识别、指纹、过期拒绝、误码拒绝、无外部网页请求')
  }
}finally{await browser.close()}
