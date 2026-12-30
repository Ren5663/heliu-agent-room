// End-to-end offline desktop onboarding. The fixture is a real local executable
// with no credentials or network access code. Only release metadata and the
// HTTPS origin are substituted in the isolated ASAR. Never used for distribution.
import {_electron as electron} from 'playwright-core'
import {createPackage} from '@electron/asar'
import {resolve,join} from 'node:path'
import {build} from 'esbuild'
import {createHash} from 'node:crypto'
import {cpSync,readFileSync,writeFileSync,mkdirSync,existsSync,symlinkSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {promisify} from 'node:util'
import {execFile} from 'node:child_process'
import assert from 'node:assert/strict'
import {tempDir} from '../server/process.ts'
import {releases} from '../server/releases.ts'
assert(process.platform==='linux'&&process.arch==='x64')
process.umask(0o077)
const home=tempDir()
const appdir=join(home.dir,'app')
const bundle=join(home.dir,'Heliu.asar')
const bin=join(home.dir,'empty')
const exe=join(home.dir,'local-fixture')
const target=join(home.dir,'config','HeliuAgentRoom','host','cli','claude')
const expected=join(target,'program','bin','claude')
const data=join(target,'home')
let app,phase='fixture'
try{
  mkdirSync(bin)
  symlinkSync('/usr/bin/dirname',join(bin,'dirname'))
  const c=join(home.dir,'fixture.c')
  writeFileSync(c,String.raw`#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
int main(int argc, char **argv) {
  char *home=getenv("HOME");
  char *conf=getenv("CLAUDE_CONFIG_DIR");
  if (!home || !strstr(home, "/HeliuAgentRoom/host/cli/claude/home") ||
      !conf || strncmp(conf,home,strlen(home)) || strcmp(conf+strlen(home),"/.claude") ||
      access(conf,R_OK|W_OK|X_OK)) return 4;
  if(argc==2 && !strcmp(argv[1],"--version")) {puts("2.1.358 (fixture)"); return 0;}
  if(argc==2 && !strcmp(argv[1],"--help")) {puts("--model --effort"); return 0;}
  if((argc==3||argc==4) && !strcmp(argv[1],"auth")){
    if(chdir(home))return 3;
    if(!strcmp(argv[2],"status")){
      if(access("fixture-logged-in",F_OK))return 1;
      puts("{\"loggedIn\":true,\"authMethod\":\"api_key\"}"); return 0;
    }
    if(argc==4 && !strcmp(argv[2],"login") && !strcmp(argv[3],"--console")) {
      FILE *f=fopen("fixture-logged-in","wx"); if(!f)return 5;
      return fclose(f);
    }
  }
  return 2;
}
`)
  execFileSync('cc',['-O0','-o',exe,c])
  const bytes=readFileSync(exe)
  const sha=createHash('sha256').update(bytes).digest('hex')
  const spec=structuredClone(releases)
  Object.assign(spec['linux-x64'].claude,{sha,size:bytes.length})
  const origin=join(home.dir,'fixture.mjs')
  writeFileSync(origin,`
    import {Readable} from 'node:stream'
    import {readFileSync} from 'node:fs'
    import {EventEmitter} from 'node:events'
    import {setTimeout as delay} from 'node:timers/promises'
    let runs=0
    export function get(url,options,callback){
      if(url.toString()!==${JSON.stringify(spec['linux-x64'].claude.url)}||!options.rejectUnauthorized)throw Error('Unexpected download origin')
      const id=++runs
      const bytes=readFileSync(${JSON.stringify(exe)})
      const signal=options.signal
      const request=new EventEmitter()
      request.setTimeout=()=>{}
      const stream=Readable.from((async function*(){
        yield bytes.subarray(0,8000)
        await delay(id===1?30000:500,undefined,{signal})
        if(id===2)bytes[10000]^=1
        yield bytes.subarray(8000)
      })())
      stream.statusCode=200
      stream.headers={'content-length':String(bytes.length)}
      setImmediate(()=>callback(stream))
      return request
    }
  `)
  cpSync(resolve('dist/desktop'),appdir,{recursive:true})
  const replaced=[]
  await build({entryPoints:['clients/desktop/main.ts'],platform:'node',format:'cjs',bundle:true,
    external:['electron'],target:'node24',keepNames:true,outfile:join(appdir,'main.cjs'),
    plugins:[{name:'fixture-package',setup(b){
      b.onLoad({filter:/server\/(releases|installer)\.ts$/},({path})=>{
        if(path.endsWith('/releases.ts')){
          replaced.push('lock')
          return {contents:'export const releases='+JSON.stringify(spec),loader:'ts'}
        }
        const original=readFileSync(path,'utf8')
        const contents=original.replace("import {get} from 'node:https'","import {get} from "+JSON.stringify(origin))
        assert.notEqual(contents,original)
        replaced.push('fixture')
        return {contents,loader:'ts'}
      })
    }}]})
  assert.deepEqual(replaced.sort(),['fixture','lock'])
  await createPackage(appdir,bundle)
  phase='launch'
  app=await electron.launch({executablePath:resolve(process.env.HELIU_LAB_ELECTRON||'.tmp/tools/electron-linux/electron'),
    env:{HOME:home.dir,PATH:bin,TMPDIR:home.dir,XDG_CACHE_HOME:join(home.dir,'cache'),XDG_CONFIG_HOME:join(home.dir,'config'),
      XDG_RUNTIME_DIR:home.dir,LANG:'C.UTF-8',NO_AT_BRIDGE:'1'},
    args:['--lang=zh-CN','--no-sandbox','--disable-gpu','--ozone-platform=headless','--disable-dev-shm-usage',
    '--disable-breakpad','--disable-background-networking','--password-store=basic',bundle],timeout:20000})
  await app.evaluate(({dialog,shell})=>{
    globalThis.lab={prompts:[],scripts:[]}
    dialog.showMessageBox=async(_window,options)=>{
      globalThis.lab.prompts.push(options.message)
      return {response:0,checkboxChecked:false}
    }
    shell.openPath=async file=>{globalThis.lab.scripts.push(file);return ''}
  })
  const p=await app.firstWindow({timeout:15000})
  p.setDefaultTimeout(15000)
  await p.setViewportSize({width:1340,height:900})
  const errors=[]
  p.on('pageerror',e=>errors.push(e.name))
  const btn=name=>p.getByRole('button',{name,exact:true})
  await p.locator('.host-row.local button').click()
  const draft=p.getByRole('textbox',{name:'给助理的消息',exact:true})
  await draft.fill('继续我还未提交的工作')
  await btn('连接第一个智能体').click()
  const card=p.locator('.member-card').filter({hasText:'Claude Code CLI'})
  const install=card.getByRole('button',{name:'一键安装'})
  phase='cancel'
  await install.click()
  await card.locator('.cli-download').waitFor()
  await card.locator('.cli-download button').click()
  await card.getByText(/已取消安装/).waitFor()
  assert(!existsSync(expected))
  phase='invalid hash'
  await install.click()
  await card.getByText(/安装包校验失败/).waitFor()
  assert(!existsSync(expected))
  phase='install'
  await install.click()
  await card.getByText('待登录',{exact:true}).waitFor()
  assert(readFileSync(expected).equals(bytes))
  assert.equal(await install.count(),0)
  phase='login'
  await btn('引导登录').click()
  await btn('已登录，重新检测').waitFor()
  const ops=await app.evaluate(()=>globalThis.lab)
  assert.equal(ops.prompts.length,4)
  assert.equal(ops.scripts.length,1)
  assert(ops.scripts[0].startsWith(home.dir+'/'))
  const script=readFileSync(ops.scripts[0],'utf8')
  assert(script.includes("'"+expected+"' auth login --console"))
  // Execute the generated terminal command only against the exact fixture above.
  await promisify(execFile)(ops.scripts[0],[],{env:{HOME:home.dir,PATH:bin},cwd:home.dir,timeout:3500})
  assert(existsSync(join(data,'fixture-logged-in')))
  await btn('已登录，重新检测').click()
  await card.getByText('已登录',{exact:true}).waitFor()
  await btn('关闭').click()
  assert.equal(await draft.inputValue(),'继续我还未提交的工作')
  phase='assistant handoff'
  await p.locator('.bot-settings').click()
  assert.match(await p.locator('.brief-note').innerText(),/Claude Code CLI/)
  await btn('逐个设置智能体').click()
  const members=p.locator('.teamlist .member-row').filter({hasText:'Claude Code'})
  await members.nth(1).waitFor()
  assert.equal(await members.count(),2)
  assert.equal(await p.locator('dialog .compose textarea').first().inputValue(),'继续我还未提交的工作')
  assert(await btn('开始协作').isEnabled())
  assert.deepEqual(errors,[])
  console.log('Electron onboarding · consent, cancellation, digest rejection, install, isolated command, detection, two sessions and draft passed')
}catch(e){
  console.error('Onboarding test stopped at',phase,e.name,e.code??'',e.stack?.match(/desktop-install.mjs:\d+/)?.[0]??'')
  const diag=await app?.windows()[0]?.evaluate(()=>[...document.querySelectorAll('[role=alert]')].map(e=>e.textContent.replace(/[^\u4e00-\u9fa5，。、]/g,'').slice(0,80))).catch(()=>null)
  if(diag)console.error(diag)
  process.exitCode=1
}finally{
  await app?.close().catch(()=>{})
  home.clean()
}
