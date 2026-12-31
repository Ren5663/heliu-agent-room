import {_electron as electron} from 'playwright-core'
import assert from 'node:assert/strict'
import {createPackage} from '@electron/asar'
import {copyFileSync,chmodSync,symlinkSync,mkdirSync,readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {tempDir} from '../server/process.ts'

const home=tempDir()
const snapshot=join(home.dir,'snapshot.sqlite')
const shot=resolve('.tmp/screens')
mkdirSync(shot,{recursive:true})
const cli=join(home.dir,'bin')
mkdirSync(cli)
symlinkSync(process.execPath,join(cli,'node'))
writeFileSync(join(home.dir,'package.json'),'{"type":"commonjs"}')
for(const name of ['codex','agy']){
  const path=join(cli,name)
  copyFileSync('tests/stub-cli.cjs',path)
  chmodSync(path,0o700)
}
const executablePath=resolve(process.env.HELIU_LAB_ELECTRON||'.tmp/tools/electron-linux/electron')
const env={
  HOME:home.dir,PATH:cli,HELIU_SECRET_TEST:'must-not-be-inherited',
  TMPDIR:home.dir,XDG_CACHE_HOME:join(home.dir,'cache'),XDG_CONFIG_HOME:join(home.dir,'config'),
  XDG_RUNTIME_DIR:home.dir,LANG:'C.UTF-8',NO_AT_BRIDGE:'1'
}
const asar=join(home.dir,'Heliu.asar')
const args=['--lang=zh-CN','--no-sandbox','--disable-gpu','--ozone-platform=headless','--disable-dev-shm-usage',
  '--disable-breakpad','--disable-background-networking','--password-store=basic',asar]
try{
  await createPackage(resolve('dist/desktop'),asar)
  const app=await electron.launch({executablePath,args,env,timeout:18000})
  const errors:string[]=[]
  try{
    const page=await app.firstWindow({timeout:12000})
    page.setDefaultTimeout(11000)
    page.on('pageerror',e=>errors.push(e.message))
    page.on('console',m=>{if(m.type()==='error')console.error(m.text().slice(0,180))})
    const btn=(name:string)=>page.getByRole('button',{name,exact:true})
    const shotUI=async(name:string)=>{
      await page.waitForTimeout(250)
      await page.screenshot({path:join(shot,name+'.png'),animations:'disabled'})
    }
    await page.setViewportSize({width:1280,height:850})
    await page.locator('.host-home').waitFor()
    assert.equal(await page.locator('html').getAttribute('data-art'),'glass')
    assert.equal(await page.evaluate(()=>typeof (window as any).require),'undefined')
    await shotUI('desktop-home')
    await page.locator('.host-row.local button').click()
    await page.locator('.bot-hello').waitFor()
    assert.match(await page.locator('.host-label').innerText(),/本机/)
    await shotUI('desktop-new')
    const start=Date.now()
    await page.locator('.st-side').first().click()
    await page.locator('.st-tiles button').filter({hasText:'通知与草稿'}).click()
    await page.getByText('主机提醒',{exact:true}).waitFor()
    const ready=Date.now()
    const keep=page.getByRole('switch',{name:'加密保存草稿'})
    await keep.click()
    await page.getByText(/最近保存/).waitFor()
    assert.equal(await keep.getAttribute('aria-checked'),'true')
    console.log('Desktop · studio preferences rendered after',ready-start,'ms. Encrypted draft enabled after',Date.now()-ready,'ms.')
    await page.getByRole('dialog',{name:'通知与草稿'}).getByRole('button',{name:'关闭',exact:true}).click()
    // Underlying fields remain inert while the modal moves away.
    await page.locator('dialog[open]').waitFor({state:'detached'})
    const text='本机断开后再继续编辑测试材料'
    const field=page.getByLabel('给助理的消息',{exact:true})
    await field.fill(text)
    assert.equal(await field.inputValue(),text)
    await page.waitForTimeout(950)
    await page.reload({waitUntil:'domcontentloaded'})
    await btn('继续编辑').waitFor()
    assert.equal(await field.inputValue(),text)
    assert(await btn('发给你的助理').isDisabled())
    assert.equal(await page.locator('.room-item').count(),0)
    await btn('继续编辑').click()
    await field.fill('')
    console.log('Desktop · local encrypted draft restored on reload, needs explicit review and was never dispatched.')
    await page.locator('.host-label').click()
    await btn('运行环境').click()
    assert.equal(await page.getByText('已登录',{exact:true}).count(),2)
    assert.equal(await page.getByText(/1 个模型 · 1 个支持调整思考强度/).count(),2)
    assert.equal(await page.getByText('未安装 CLI',{exact:true}).count(),1)
    assert.equal(await btn('一键安装').count(),1)
    await shotUI('desktop-settings')
    // Only in this test process: decline the native installer consent dialog, redirect
    // the terminal opener and track the exact single command that would be launched.
    await app.evaluate(({dialog,shell})=>{
      const lab=(globalThis as any).heliuTest={prompts:[] as string[],scripts:[] as string[]}
      dialog.showMessageBox=(async(_win:unknown,opts:any)=>{
        lab.prompts.push(opts.message)
        return {response:opts.buttons[0]==='打开登录终端'?0:1,checkboxChecked:false}
      }) as any
      shell.openPath=async(file:string)=>{lab.scripts.push(file);return ''}
    })
    await btn('一键安装').click()
    await page.waitForFunction(()=>!(Array.from(document.querySelectorAll('button')).find(b=>b.textContent?.includes('一键安装'))?.disabled??true))
    const events=()=>app.evaluate(()=>(globalThis as any).heliuTest)
    assert.match((await events()).prompts[0],/claude .*独立目录/)
    const marker=join(home.dir,'signed-out-claude')
    writeFileSync(marker,'')
    copyFileSync('tests/stub-cli.cjs',join(cli,'claude'))
    chmodSync(join(cli,'claude'),0o700)
    await btn('重新检测').click()
    await btn('引导登录').click()
    await btn('已登录，重新检测').waitFor()
    const actions=await events()
    assert.equal(actions.prompts.length,2)
    assert.equal(actions.scripts.length,1)
    const launch=readFileSync(actions.scripts[0],'utf8')
    assert(launch.includes(join(cli,'claude')+"' auth login --console"))
    assert(!launch.includes('must-not-be-inherited'))
    await shotUI('desktop-login')
    unlinkSync(marker)
    await btn('已登录，重新检测').click()
    await page.getByText('已登录',{exact:true}).nth(2).waitFor()
    await btn('共享给手机').click()
    assert(await page.getByRole('heading',{name:'仅限本机',exact:true}).isVisible())
    assert(await btn('开启共享').isDisabled())
    await btn('关闭').click()
    await page.locator('dialog[open]').waitFor({state:'detached'})
    await page.locator('.bot-compose textarea').first().fill('请写一份本机部署说明')
    await btn('发给你的助理').click()
    await page.locator('.room-item').first().waitFor()
    await page.locator('.room-item').filter({hasText:'已完成'}).first().waitFor({timeout:22000})
    const rows=readFileSync(join(home.dir,'activity.ndjson'),'utf8').trim().split('\n').map(x=>JSON.parse(x))
    assert.equal(rows[0].name,'codex')
    assert.equal(rows[0].type,'intake')
    assert.equal(rows[1].type,'draft')
    await page.locator('.delivered').waitFor()
    await page.locator('.room-item').first().click()
    assert.equal(rows.filter(row=>row.type==='work').length,1)
    assert(rows.some(row=>row.name==='agy'&&row.type==='review'))
    assert(rows.some(row=>row.resume))
    await shotUI('desktop-board')
    await page.locator('.host-label').click()
    await btn('运行环境').click()
    await app.evaluate(({dialog},path:string)=>{
      dialog.showMessageBox=(async(_win:unknown,opts:any)=>({response:opts.buttons[0]==='选择保存位置'?0:1,checkboxChecked:false})) as any
      dialog.showSaveDialog=(async()=>({filePath:path,canceled:false})) as any
    },snapshot)
    await btn('备份本机协作空间').click()
    await page.getByText(/已导出 1 个协作空间/).waitFor()
    assert(!readFileSync(snapshot).includes('11111111-1111-4111-8111-111111111111'))
    await btn('停止本机服务').click()
    await btn('确认停止').click()
    await page.locator('.host-home').waitFor()
    assert.equal(await page.locator('.restore-host').count(),0)
    await page.locator('.host-row.local button').click()
    await page.locator('.room-item').filter({hasText:'已完成'}).first().waitFor()
    assert.deepEqual(errors,[])
    await page.locator('.display-row .display-trigger').click()
    await page.locator('input[name="art"][value="flora"]').check()
    await page.locator('html[data-art="flora"]').waitFor({state:'attached'})
    // Closing the local window leaves the host running. Quit immediately
    // afterwards to catch preferences which are otherwise only in memory.
    assert(await app.evaluate(({BrowserWindow})=>{
      const [win]=BrowserWindow.getAllWindows()
      win.close()
      return !win.isDestroyed()
    }))
    console.log('Desktop · ASAR, setup consent, login UI, isolated shell, discovery, model catalog, Leader, CLI session reuse, review, board, service restart passed')
  }catch(e){
    const page=app.windows()[0]
    if(page){
      console.error('UI state:',(await page.locator('body').innerText({timeout:2000}).catch(()=>'' )).slice(0,560))
      await page.screenshot({path:join(shot,'desktop-problem.png')}).catch(()=>{})
    }
    throw e
  }finally{await app.close().catch(()=>{})}
  const resume=await electron.launch({executablePath,args,env,timeout:18000})
  try{
    const w=await resume.firstWindow({timeout:14000})
    await w.locator('html[lang="zh-CN"][data-art="flora"]').waitFor({state:'attached',timeout:14000})
    console.log('Desktop · selected art persisted after closing the host window and immediately quitting.')
  }finally{await resume.close()}
  // 2.2 created an Electron profile but wrote no art preference for a
  // person who never visited the theme picker.
  const prior=join(home.dir,'previous')
  mkdirSync(join(prior,'HeliuAgentRoom','app'),{recursive:true,mode:0o700})
  const upgraded=await electron.launch({executablePath,args,env:{...env,XDG_CONFIG_HOME:prior},timeout:18000})
  try{
    const w=await upgraded.firstWindow({timeout:14000})
    await w.locator('.host-home').waitFor({timeout:14000})
    assert.equal(await w.locator('html').getAttribute('data-art'),'pixel')
    assert.equal(await w.evaluate(()=>localStorage.getItem('heliu.art')),'pixel')
    console.log('Desktop · implicit Pixel art preference retained on upgrade.')
  }finally{await upgraded.close()}
  const next=await electron.launch({executablePath,args,env:{...env,XDG_CONFIG_HOME:join(home.dir,'other')},timeout:18000})
  try{
    const w=await next.firstWindow({timeout:14000})
    w.setDefaultTimeout(15000)
    await w.setViewportSize({width:1280,height:850})
    await w.locator('.restore-host').waitFor()
    assert.equal(await w.locator('html').getAttribute('data-art'),'glass')
    await next.evaluate(({dialog},file:string)=>{
      dialog.showMessageBox=(async(_win:unknown,opts:any)=>({response:opts.buttons[0]==='选择可信备份'?0:1,checkboxChecked:false})) as any
      dialog.showOpenDialog=(async()=>({filePaths:[file],canceled:false})) as any
    },snapshot)
    await w.locator('.restore-host').click()
    await w.getByText(/已恢复 1 个协作空间/).waitFor()
    assert.equal(await w.locator('.restore-host').count(),0)
    await w.locator('.host-row.local button').click()
    await w.locator('.room-item').filter({hasText:'已完成'}).first().waitFor()
    console.log('Desktop · SQLite backup via native file picker, fresh-profile restore and no overwrite passed')
  }finally{await next.close().catch(()=>{})}
}finally{home.clean()}
