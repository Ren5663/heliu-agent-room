import {tr} from './i18n.ts'
import {accessSync,constants,readdirSync,readFileSync,realpathSync,statSync} from 'node:fs'
import {win32,posix} from 'node:path'

export type Tool='codex'|'agy'|'claude'
export const tools=['codex','agy','claude'] as const
let managedRoot=''
export function configureTools(root:string){managedRoot=pathFor(process.platform).resolve(root,'cli')}
export function managedPaths(tool:Tool){
  if(!managedRoot||!tools.includes(tool))throw new Error(tr('未设置合流的 CLI 目录'))
  const path=pathFor(process.platform)
  const dir=path.join(managedRoot,tool)
  return {root:managedRoot,dir,home:path.join(dir,'home'),program:path.join(dir,'program'),binary:path.join(dir,'program','bin',tool+(process.platform==='win32'?'.exe':''))}
}
export function managedEnvironment(tool:Tool,file:string):NodeJS.ProcessEnv{
  if(!managedRoot)return {}
  const {home,binary}=managedPaths(tool)
  if(file!==binary)return {}
  const path=pathFor(process.platform)
  return {HOME:home,
    ...(process.platform==='win32'?{USERPROFILE:home,APPDATA:path.join(home,'AppData','Roaming'),LOCALAPPDATA:path.join(home,'AppData','Local')}:{}),
    ...(tool==='codex'?{CODEX_HOME:path.join(home,'.codex')}:{}),
    ...(tool==='claude'?{CLAUDE_CONFIG_DIR:path.join(home,'.claude')}:{}),
    XDG_CONFIG_HOME:path.join(home,'.config'),XDG_CACHE_HOME:path.join(home,'.cache'),XDG_DATA_HOME:path.join(home,'.local','share')}
}
export type Overrides=Partial<Record<Tool,string>>
interface System {
  os: NodeJS.Platform
  env: NodeJS.ProcessEnv
  arch: string
}
const system:System={os:process.platform,get env(){return process.env},arch:process.arch}
const skip=/(?:^|[\\/])(?:\.?orca(?:-remote)?|shell-wrappers|\.codex)(?:[\\/]|$)/i
const custom:Overrides={}
function pathFor(os:NodeJS.Platform){return os==='win32'?win32:posix}

// A launcher started from Finder or Explorer often has a different PATH than a terminal.
// No login shells, rc files, package managers or .cmd/.ps1 launchers are evaluated.
export function toolFolders({os,env}:System=system) {
  const win=os==='win32'
  const path=pathFor(os)
  const home=win?env.USERPROFILE:env.HOME
  const folders=new Map<string,string>()
  function add(dir:string|undefined,...parts:string[]) {
    if(!dir)return
    const folder=path.join(dir,...parts)
    if(!path.isAbsolute(folder)||skip.test(folder)||/[\r\n\0]/.test(folder))return
    if(win&&!/^[a-z]:\\/i.test(folder))return
    const key=win?folder.toLowerCase():folder
    if(!folders.has(key))folders.set(key,folder)
  }
  for(const item of (env.PATH??env.Path??(win?'':'/usr/local/bin:/usr/bin:/bin')).split(path.delimiter))add(item.replace(/^"(.*)"$/,'$1'))
  add(home,'.local','bin')
  if(win){
    add(env.LOCALAPPDATA,'agy','bin')
    add(env.APPDATA,'npm')
    add(env.npm_config_prefix)
    add(env.NVM_SYMLINK)
    add(env.ProgramFiles,'nodejs')
    add(env.LOCALAPPDATA,'Programs','nodejs')
    add(env.LOCALAPPDATA,'Volta','bin')
    add(env.LOCALAPPDATA,'pnpm')
    add(home,'scoop','shims')
    add(env.SystemRoot,'System32')
  }else if(os==='darwin'){
    for(const folder of ['/opt/homebrew/bin','/usr/local/bin','/usr/bin','/bin'])add(folder)
    for(const folder of ['.npm-global/bin','.volta/bin','.local/share/mise/shims','.asdf/shims'])add(home,folder)
  }
  if(os==='darwin'||win){
    add(home,'.bun','bin')
    add(home,'.cargo','bin')
    const roots=win?[
      [env.NVM_HOME||env.APPDATA&&path.join(env.APPDATA,'nvm'),''],
      [env.LOCALAPPDATA&&path.join(env.LOCALAPPDATA,'nvm'),''],
      [env.APPDATA&&path.join(env.APPDATA,'fnm','node-versions'),'installation']
    ]:[
      [home&&path.join(home,'.nvm','versions','node'),'bin'],
      [home&&path.join(home,'.local/share/fnm/node-versions'),'installation/bin'],
      [home&&path.join(home,'.local/share/mise/installs/node'),'bin'],
      [home&&path.join(home,'.asdf/installs/nodejs'),'bin']
    ]
    for(const [root,suffix] of roots){
      if(!root||!path.isAbsolute(root)||win&&!/^[a-z]:\\/i.test(root))continue
      try{
        const names=readdirSync(root).filter(x=>/^v?\d+(\.\d+){0,2}$/.test(x))
          .sort((a,b)=>b.localeCompare(a,'en',{numeric:true}))
        if(!win&&root.endsWith('/.nvm/versions/node')){
          try{
            const alias=readFileSync(path.join(root,'../../alias/default'),'utf8').trim().replace(/^v/,'')
            const n=names.findIndex(x=>x==='v'+alias||x.startsWith('v'+alias+'.'))
            if(n>0)names.unshift(...names.splice(n,1))
          }catch{}
        }
        for(const name of names.slice(0,24))add(root,name,suffix??'')
      }catch{}
    }
  }
  return [...folders.values()]
}
export function candidates(tool:Tool,s:System=system,folders=toolFolders(s)){
  const win=s.os==='win32'
  const path=pathFor(s.os)
  const files:string[]=[]
  for(const folder of folders){
    files.push(path.join(folder,tool+(win?'.exe':'')))
    if(win&&tool==='claude'){
      const scope=path.join(folder,'node_modules','@anthropic-ai')
      for(const arch of (s.arch==='arm64'?['arm64','x64']:['x64'])){
        const name='claude-code-win32-'+arch
        for(const pkg of [path.join(scope,name),path.join(scope,'claude-code','node_modules','@anthropic-ai',name),path.join(scope,'claude-code')]){
          files.push(path.join(pkg,'claude.exe'),path.join(pkg,'bin','claude.exe'))
        }
      }
    }
    if(win&&tool==='codex'){
      const scope=path.join(folder,'node_modules','@openai')
      const pkg=path.join(scope,'codex')
      for(const arch of (s.arch==='arm64'?['arm64','x64']:['x64','arm64'])){
        const id='codex-win32-'+arch
        const triple=(arch==='x64'?'x86_64':'aarch64')+'-pc-windows-msvc'
        for(const root of [path.join(pkg,'node_modules','@openai',id),path.join(scope,id),pkg]){
          for(const sub of ['bin','codex'])files.push(path.join(root,'vendor',triple,sub,'codex.exe'))
        }
      }
    }
  }
  return files
}
function executable(file:string) {
  try{
    const resolved=realpathSync(file)
    if(skip.test(resolved)||!statSync(resolved).isFile())return false
    if(process.platform==='win32'&&!/^[a-z]:\\.*\.exe$/i.test(resolved))return false
    accessSync(resolved,constants.X_OK)
    return true
  }catch{return false}
}
export function setToolPath(tool:Tool,file?:string,restore=false) {
  if(!tools.includes(tool))throw new Error(tr('未知 CLI'))
  if(!file){delete custom[tool];return}
  const path=pathFor(process.platform)
  const name=path.basename(file)
  const win=process.platform==='win32'
  if(!path.isAbsolute(file)||skip.test(file)||(win?name.toLowerCase()!==tool+'.exe'||!/^[a-z]:\\/i.test(file):name!==tool)||!restore&&!executable(file)){
    throw new Error(tr('请选择本机可执行的 {0}{1} 主程序。',tool,(win?'.exe':'')))
  }
  custom[tool]=file
}
export function locate(tool:Tool,folders=toolFolders()) {
  // Never silently change accounts by falling back when a selected executable disappears.
  if(custom[tool])return executable(custom[tool])?custom[tool]:undefined
  if(managedRoot&&executable(managedPaths(tool).binary))return managedPaths(tool).binary
  return candidates(tool,system,folders).find(executable)
}
export function toolReport(){
  const folders=toolFolders()
  const details=(tool:Tool)=>{
    const path=locate(tool,folders)??''
    return {path,custom:!!custom[tool],managed:!!managedRoot&&path===managedPaths(tool).binary}
  }
  return {codex:details('codex'),agy:details('agy'),claude:details('claude')}
}
