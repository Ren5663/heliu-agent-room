import {setDesktopLanguage} from '../../server/language.ts'
import {preferred,type Language} from '../../shared/language.ts'
import {tr} from './i18n.ts'
import {app,BrowserWindow,dialog,ipcMain,Menu,nativeImage,powerMonitor,powerSaveBlocker,protocol,safeStorage,session,Tray,shell} from 'electron'
import {desktopLoginFile} from '../../server/login.ts'
import {ClientError} from '../../server/validate.ts'
import type {MenuItemConstructorOptions} from 'electron'
import {join} from 'node:path'
import {existsSync,readFileSync} from 'node:fs'
import {writeFile} from 'node:fs/promises'
import {csp} from '../../shared/bridge.ts'
import {privateDir} from '../../server/maintenance.ts'
import {Controller} from './controller.ts'
import {DesktopUpdates} from './updates.ts'
import {ServiceClient} from './service-client.ts'
import {Vault} from './vault.ts'

const mac=process.platform==='darwin'
const windows=process.platform==='win32'
const origin='heliu://app'
const start=origin+'/index.html'
const dir=join(windows?process.env.LOCALAPPDATA!:app.getPath('appData'),'HeliuAgentRoom')
// Check before Electron creates an empty profile on first launch. Only a
// boolean is passed to the sandbox, never the path to the profile.
const priorProfile=existsSync(join(dir,'app'))
const icon=join(__dirname,'icon.png')
let win:BrowserWindow|undefined
let tray:Tray|undefined
let quitting=false
let confirming=false
let desktop:Controller
let blocker:number|undefined
let timer:NodeJS.Timeout|undefined
let previous=''
app.setName('Heliu')
if(windows)app.setAppUserModelId('dev.heliu.room')
protocol.registerSchemesAsPrivileged([{scheme:'heliu',privileges:{standard:true,secure:true}}])
// Only the unpackaged Linux headless integration lab runs Chromium as uid 0.
if(app.isPackaged||windows||mac||process.getuid?.()!==0)app.enableSandbox()
try{
  privateDir(dir)
  app.setPath('userData',join(dir,'app'))
}catch{
  dialog.showErrorBox(tr('无法使用数据目录'),tr('请检查当前用户的私有数据目录权限。'))
  app.exit(1)
}
// Signed, local resources only. No network-capable page, generic IPC bridge or remote module.
function installProtocol(){
  const headers={'Content-Security-Policy':csp,'X-Content-Type-Options':'nosniff',
    'Referrer-Policy':'no-referrer','Cache-Control':'no-store','Permissions-Policy':'camera=(), microphone=(), geolocation=()'}
  const resources=new Map<string,{data:Buffer;type:string}>()
  for(const [name,type] of Object.entries({'index.html':'text/html; charset=utf-8','app.js':'text/javascript; charset=utf-8','app.css':'text/css; charset=utf-8','icon.svg':'image/svg+xml'})){
    resources.set(origin+'/'+name,{data:readFileSync(join(__dirname,'web',name)),type})
  }
  protocol.handle('heliu',request=>{
    const file=resources.get(request.url)
    if(!file||request.method!=='GET')return new Response(null,{status:404})
    return new Response(new Uint8Array(file.data),{headers:{...headers,'Content-Type':file.type}})
  })
  const current=session.defaultSession
  current.setPermissionCheckHandler(()=>false)
  current.setPermissionRequestHandler((_web,_p,answer)=>answer(false))
  current.setDevicePermissionHandler(()=>false)
  current.on('will-download',e=>e.preventDefault())
  current.webRequest.onBeforeRequest((d,done)=>{
    done({cancel:!resources.has(d.url)&&!d.url.startsWith('data:image/')})
  })
}
function reveal(){
  if(quitting||!desktop)return
  if(win&&!win.isDestroyed()){
    if(win.isMinimized())win.restore()
    win.show();win.focus()
    return
  }
  const window=new BrowserWindow({
    show:false,width:1370,height:900,minWidth:820,minHeight:620,title:tr('合流 · 智能体协作'),icon,
    autoHideMenuBar:!mac,backgroundColor:'#f5f8fc',
    webPreferences:{preload:join(__dirname,'preload.cjs'),sandbox:true,nodeIntegration:false,
      additionalArguments:priorProfile?['--heliu-prior-profile']:[],
      nodeIntegrationInWorker:false,contextIsolation:true,webSecurity:true,allowRunningInsecureContent:false,
      webviewTag:false,devTools:!app.isPackaged,spellcheck:false,navigateOnDragDrop:false}
  })
  win=window
  window.webContents.setWindowOpenHandler(()=>({action:'deny'}))
  window.webContents.on('will-navigate',(e,url)=>{if(url!==start)e.preventDefault()})
  window.webContents.on('will-attach-webview',e=>e.preventDefault())
  window.webContents.on('will-frame-navigate',e=>{if(!e.isMainFrame||e.url!==start)e.preventDefault()})
  window.once('ready-to-show',()=>window.show())
  window.on('close',e=>{
    if(quitting)return
    // Closing a local host hides its window. Chromium can otherwise keep
    // the most recent appearance or language change in its pending writes.
    window.webContents.session.flushStorageData()
    if(desktop.service.running||mac){
      e.preventDefault()
      if(tray||mac)window.hide()
      else window.minimize()
    }else void quit()
  })
  window.on('closed',()=>{win=undefined})
  window.webContents.on('render-process-gone',()=>{
    if(!quitting)dialog.showMessageBox({type:'error',message:tr('界面已中断'),detail:tr('可以重新加载界面。本机协作由独立进程运行。'),buttons:[tr('重新打开'),tr('退出合流')],defaultId:0})
      .then(r=>{if(r.response===0)void window.loadURL(start);else void quit()})
  })
  void window.loadURL(start)
}
async function quit(){
  if(quitting||confirming)return
  confirming=true
  try{
    if(desktop){
      const local=desktop.local
      if(desktop.busy||desktop.downloading||local?.share||local?.running){
        const answer=await dialog.showMessageBox({type:'question',message:tr('退出合流并停止本机服务？'),
          detail:desktop.downloading?tr('退出会取消正在进行的 CLI 下载。'):desktop.busy?tr('正在提交操作，退出可能中断请求。'):tr('退出将中断本机未完成的回合并断开手机。本机任务记录会保留，下次启动本机服务时恢复。远程主机继续运行。'),
          buttons:[tr('留在后台'),tr('退出合流')],defaultId:0,cancelId:0})
        if(answer.response!==1){if(win)win.hide();return}
      }
      quitting=true
      session.defaultSession.flushStorageData()
      clearInterval(timer)
      if(blocker!==undefined)powerSaveBlocker.stop(blocker)
      blocker=undefined
      await desktop.shutdown()
    }
  }finally{confirming=false}
  quitting=true
  tray?.destroy()
  app.quit()
}
function refresh(){
  if(!desktop||quitting)return
  const running=desktop.local?.running??0
  const waiting=desktop.local?.waiting??0
  const share=!!desktop.local?.share
  const awake=desktop.vault.state.keepAwake&&!!(running||share)
  if(awake&&blocker===undefined)blocker=powerSaveBlocker.start('prevent-app-suspension')
  if(!awake&&blocker!==undefined){powerSaveBlocker.stop(blocker);blocker=undefined}
  if(!tray)return
  const line=!desktop.local?tr('本机服务未启动'):tr('本机 {0} 个任务运行中 · {1} 个待处理{2}',running,waiting,(share?tr(' · 共享中'):''))
  if(previous===line)return
  previous=line
  tray.setToolTip(tr('合流 · {0}',line))
  tray.setContextMenu(Menu.buildFromTemplate([
    {label:tr('打开合流'),click:reveal},{label:line,enabled:false},
    ...(share?[{label:tr('关闭本机共享'),click:()=>{void desktop.unshare().catch(reveal)}}]:[]),
    {type:'separator'},{label:tr('退出合流'),click:()=>void quit()}
  ]))
}
let uiLanguage:Language
const showMenus=()=>windows||mac||app.commandLine.getSwitchValue('ozone-platform')!=='headless'
function menus(){
  const exit:MenuItemConstructorOptions={label:tr('退出合流'),accelerator:'CmdOrCtrl+Q',click:()=>void quit()}
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {label:tr('合流'),submenu:[{label:tr('显示主窗口'),click:reveal},{type:'separator'},exit]},
    {label:tr('编辑'),submenu:[{role:'undo',label:tr('撤销')},{role:'redo',label:tr('重做')},{type:'separator'},
      {role:'cut',label:tr('剪切')},{role:'copy',label:tr('复制')},{role:'paste',label:tr('粘贴')},{role:'selectAll',label:tr('全选')}]},
    {label:tr('窗口'),submenu:[{role:'minimize',label:tr('最小化')},{role:'togglefullscreen',label:tr('全屏')},{role:'close',label:tr('关闭窗口')}]}
  ]))
  if(!tray)try{
    tray=new Tray(nativeImage.createFromPath(icon).resize({width:mac?18:32,height:mac?18:32}))
    tray.on('click',reveal)
  }catch{tray=undefined}
  refresh()
}
async function launch(){
  uiLanguage=preferred([app.getLocale()],'en')
  setDesktopLanguage(uiLanguage)
  installProtocol()
  const secure=await safeStorage.isAsyncEncryptionAvailable().catch(()=>false)
    &&(mac||windows||!['unknown','basic_text'].includes(safeStorage.getSelectedStorageBackend()))
  const vault=await Vault.open(dir,secure?safeStorage:undefined)
  const service=new ServiceClient(join(__dirname,'worker.cjs'),()=>desktop.stopped())
  const updates=new DesktopUpdates({
    async choose(file){
      if(!win||win.isDestroyed())return
      const result=await dialog.showOpenDialog(win,{title:tr('选择保存 {0} 的文件夹',file),
        buttonLabel:tr('保存更新包'),properties:['openDirectory','createDirectory']})
      return result.canceled?undefined:result.filePaths[0]
    },
    show:path=>shell.showItemInFolder(path),
    page:url=>shell.openExternal(url)
  })
  app.once('will-quit',()=>updates.stop())
  desktop=new Controller(dir,vault,service,{
    language(value){
      if(value===uiLanguage)return
      uiLanguage=value
      setDesktopLanguage(value)
      if(showMenus())menus()
    },
    update:mac||windows?data=>updates.run(data):undefined,
    platform:mac?'macOS':windows?'Windows':'Linux',changed:refresh,
    async transfer(mode){
      const parent=win
      if(!parent)return
      const restore=mode==='restore'
      const ok=await dialog.showMessageBox(parent,{type:'warning',
        message:restore?tr('从可信备份恢复到这台电脑？'):tr('导出这台电脑的所有协作空间？'),
        detail:restore?tr('只选自己导出的合流备份。恢复群聊、常用团队、文件及历史。未完成的任务需要手动继续。后续仅做文件检查和独立复核，不会运行程序测试。请重新设置 CLI 和配对设备。'):
          tr('备份含全部项目和聊天明文，不含设备授权、CLI 登录或会话。请使用安全的本地目录保存，并妥善加密保管。不要发给其他人。'),
        buttons:[restore?tr('选择可信备份'):tr('选择保存位置'),tr('取消')],defaultId:1,cancelId:1})
      if(ok.response!==0)return
      const filters=[{name:tr('合流协作空间备份'),extensions:['sqlite']}]
      const file=restore?
        (await dialog.showOpenDialog(parent,{title:tr('选择自己的备份'),filters,properties:['openFile']})).filePaths[0]:
        (await dialog.showSaveDialog(parent,{title:tr('保存本机备份'),defaultPath:'Heliu-'+new Date().toISOString().slice(0,10)+'.sqlite',filters,properties:['createDirectory']})).filePath
      if(!file)return
      if(!file.toLowerCase().endsWith('.sqlite'))throw new ClientError(tr('仅支持 .sqlite 备份文件'))
      const transfer=new ServiceClient(join(__dirname,'worker.cjs'),()=>{})
      const reply=await transfer.send({op:'transfer',mode,dir:join(dir,'host'),file})
      if(!Number.isSafeInteger(reply.count))throw new ClientError(tr('未能确认迁移结果，请检查文件。'))
      return reply.count
    },
    async consent(tool,version,site){
      if(!win)return false
      const prompt=await dialog.showMessageBox(win,{type:'question',title:tr('合流 · CLI 安装'),
        message:tr('将 {0} {1} 安装到合流的独立目录？',tool,version),
        detail:tr('将从 {0} 下载官方发行包并校验摘要。建议预留 2 GB 空间。仅供合流调用，不会替换已有程序或改动系统 PATH。安装后需要单独登录并遵守提供方的使用条款。',site),
        buttons:[tr('安装 CLI'),tr('取消')],cancelId:1,defaultId:0})
      return prompt.response===0
    },
    async login(tool,path){
      if(!win)return
      const prompt=await dialog.showMessageBox(win,{type:'question',message:tr('在本机终端登录 {0}？',tool),
        detail:tr('即将运行以下程序，请确认来源可信。登录由官方 CLI 在终端或浏览器中完成。请勿把登录凭据发给合流或发到群聊。\n\n')+path,
        buttons:[tr('打开登录终端'),tr('取消')],defaultId:1,cancelId:1})
      if(prompt.response!==0)throw new ClientError(tr('已取消登录。'))
      const result=await shell.openPath(desktopLoginFile(dir,tool,path))
      if(result)throw new ClientError(tr('无法打开系统终端，请确认系统允许打开登录脚本。'))
    },
    async choose(tool){
      if(!win)return
      const result=await dialog.showOpenDialog(win,{title:tr('选择受信任的 {0} 主程序',tool),properties:['openFile','showHiddenFiles'],
        filters:windows?[{name:tr('Windows 应用'),extensions:['exe']}]:undefined})
      if(!result.canceled)return result.filePaths[0]
    },
    async save(name,data){
      if(!win)return false
      const ext=name.split('.').at(-1)!
      const save=await dialog.showSaveDialog(win,{title:tr('保存交付物'),defaultPath:name,filters:[{name:tr('合流交付物'),extensions:[ext]}],
        properties:['showOverwriteConfirmation','createDirectory']})
      if(save.canceled||!save.filePath)return false
      if(!save.filePath.toLowerCase().endsWith('.'+ext))return false
      try{await writeFile(save.filePath,data,{mode:0o600,flag:'wx'});return true}
      catch(e){
        if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e
        await dialog.showMessageBox(win,{type:'warning',message:tr('目标文件已存在，为保护原文件，请使用新的文件名。')})
        return false
      }
    }
  })
  const ready=desktop.restore()
  ipcMain.handle('heliu:request',async(e,input:unknown)=>{
    if(!win||e.sender!==win.webContents||e.senderFrame!==win.webContents.mainFrame||e.senderFrame?.url!==start||typeof input!=='string')throw new Error('Invalid client')
    await ready
    return desktop.exchange(input)
  })
  if(showMenus())menus()
  reveal()
  await ready
  const monitor=(force=false)=>{void desktop.monitor(force).catch(()=>{})}
  timer=setInterval(()=>monitor(),5000)
  powerMonitor.on('resume',()=>monitor(true))
}
if(!app.requestSingleInstanceLock())app.quit()
else {
  app.on('second-instance',reveal)
  app.on('activate',reveal)
  app.on('before-quit',event=>{if(!quitting){event.preventDefault();void quit()}})
  app.on('window-all-closed',()=>{if(!mac&&!desktop?.service.running)void quit()})
  void app.whenReady().then(launch).catch(()=>{
    dialog.showErrorBox(tr('无法打开合流'),tr('请检查应用资源和本机私有数据目录。'))
    app.exit(1)
  })
}
