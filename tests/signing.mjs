// Local dry runs with disposable files. No credentials, system keychains,
// real signatures, Apple submissions or actual releases are produced.
import {mkdtempSync,mkdirSync,rmSync,writeFileSync,existsSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {zipSync} from 'fflate'
import {roomVersion} from '../shared/types.ts'

const dir=mkdtempSync(join(tmpdir(),'heliu-sign-'))
function put(name,value){
  const file=join(dir,name)
  mkdirSync(join(file,'..'),{recursive:true})
  writeFileSync(file,value,{mode:0o700})
}
function run(name,args,extra={},ok=true){
  const env={HOME:dir,TMPDIR:dir,PATH:join(dir,'bin')+':/usr/bin:/bin',LANG:'C.UTF-8',...extra}
  const result=spawnSync(name,args,{cwd:dir,env,encoding:'utf8',timeout:40000})
  if(ok)assert.equal(result.status,0,result.stderr+result.stdout)
  else assert(result.status!==null&&result.status!==0,'Expected a nonzero exit')
  return result
}
try{
  const nsis=resolve('.tmp/tools/nsis/usr')
  if(existsSync(join(nsis,'bin/makensis'))){
    put('clients/windows/installer.nsi',readFileSync('clients/windows/installer.nsi'))
    put('.tmp/icons/heliu.ico',readFileSync('clients/art/heliu.ico'))
    put('stage/Heliu/Heliu.exe','not an executable')
    put('stage/files.nsh','Delete "$INSTDIR\\Heliu.exe"\n')
    const args=['-INPUTCHARSET','UTF8','-V2','-DARCH=x64','-DVERSION='+roomVersion,'-DSTAGE='+dir+'/stage',
      '-DHELIU_OUTPUT='+dir+'/fixture.exe','-DHELIU_RUNNER='+dir+'/hook','-DHELIU_SCRIPT=fixture','-DHELIU_CERT=fixture',
      '-DHELIU_INPUT=fixture','-DHELIU_SIGNER=fixture','clients/windows/installer.nsi']
    const env={NSISDIR:join(nsis,'share/nsis')}
    put('hook','#!/bin/bash\nset -eu\ntest -s "${!#}"\necho received > "$HOME/called"\nexit "$RESULT"\n')
    run(join(nsis,'bin/makensis'),args,{...env,RESULT:'13'},false)
    assert(existsSync(join(dir,'called')),'makensis did not invoke the uninstaller hook')
    rmSync(join(dir,'called'))
    run(join(nsis,'bin/makensis'),args,{...env,RESULT:'0'})
    assert(existsSync(join(dir,'called'))&&existsSync(join(dir,'fixture.exe')))
    console.log('NSIS uninstaller finalization hook, success and failure passed')
  }
  for(const f of ['scripts/sign-macos.sh','scripts/archive.py','scripts/desktop-signing.mjs','clients/desktop/hardened.plist','shared/updates.ts','shared/language.ts','shared/i18n.ts','package.json']){
    put(f,readFileSync(f))
  }
  put('bin/node','#!/bin/bash\nexec "'+process.execPath+'" "$@"\n')
  put('.tmp/icons/heliu.ico','fixture')
  for(const arch of ['arm64','x64']){
    put('dist/clients/Heliu-Windows-'+arch+'.zip','fixture')
    put('dist/clients/Heliu-macOS-'+arch+'.zip',zipSync({
      'Heliu.app/Contents/Info.plist':Buffer.from('fixture'),
      'Heliu.app/Contents/MacOS/Heliu':Buffer.from(arch),
      'Heliu.app/Contents/Frameworks/Heliu Helper.app/Contents/MacOS/Heliu Helper':Buffer.from('fixture'),
      'Heliu.app/Contents/Frameworks/Framework.framework/lib/example.dylib':Buffer.from('fixture')
    }))
  }
  const manifest=join(dir,'dist/desktop-inputs.json')
  run(process.execPath,['scripts/desktop-signing.mjs','prepare'])
  const sum=createHash('sha256').update(readFileSync(manifest)).digest('hex')
  const env={HELIU_INPUT_SHA256:sum,HELIU_MAC_IDENTITY:'Developer ID Application: Lab (ABCDEFGHIJ)',HELIU_NOTARY_PROFILE:'test-only'}
  run(process.execPath,['scripts/desktop-signing.mjs','check','windows'],env)
  run(process.execPath,['scripts/desktop-signing.mjs','check','macos'],{...env,HELIU_INPUT_SHA256:'0'.repeat(64)},false)
  run('bash',['scripts/sign-macos.sh'],{},false)
  put('bin/file','#!/bin/bash\necho data\n')
  put('bin/uname','#!/bin/bash\necho Darwin\n')
  put('bin/security','#!/bin/bash\necho "\\"$HELIU_MAC_IDENTITY\\""\n')
  put('bin/ditto',String.raw`#!/bin/bash
set -eu
if [[ "$1" == -x ]];then unzip -qo "$3" -d "$4";else touch "$5";fi
`)
  put('bin/codesign',String.raw`#!/bin/bash
set -eu
echo "code $*" >> "$HOME/log"
if [[ "$1" = -dv ]];then echo TeamIdentifier=ABCDEFGHIJ; echo Timestamp=test;fi
if [[ "$1" = --force && "$CASE" = fail-sign ]];then exit 13;fi
for last in "$@";do :;done
if [[ "$1" = --force && "$last" = */Heliu.app ]];then touch "$last/Contents/signed";fi
`)
  put('bin/xcrun',String.raw`#!/bin/bash
set -eu
echo "$*" >> "$HOME/log"
if [[ "$1" = lipo ]];then
  if [[ "$3" = *arm64* ]];then echo arm64; else echo x86_64;fi
elif [[ "$2" = submit ]];then echo '{}'
elif [[ "$1 $2" = 'stapler validate' && "$CASE" = fail-staple ]];then exit 7;fi
`)
  put('bin/plutil',String.raw`#!/bin/bash
if [[ "$1" = -lint ]];then exit 0;fi
case "$2" in
 CFBundleIdentifier) echo dev.heliu.room ;;
 CFBundleShortVersionString) echo 'VERSION' ;;
 status) if [[ "$CASE" = rejected ]];then echo Invalid;else echo Accepted;fi ;;
 *) exit 2 ;;
esac
`.replace('VERSION',roomVersion))
  put('bin/spctl','#!/bin/bash\necho "assess $*" >> "$HOME/log"\n')
  for(const value of ['fail-sign','rejected','fail-staple','accepted']){
    const folder=join(dir,'dist/signed-macos')
    rmSync(folder,{recursive:true,force:true})
    put('log','')
    run('bash',['scripts/sign-macos.sh'],{...env,CASE:value},value==='accepted')
    const log=readFileSync(join(dir,'log'),'utf8')
    assert.equal(existsSync(join(folder,'macos-verified.json')),value==='accepted')
    assert(log.includes('code --force'),value+' did not reach signing')
    if(value==='fail-sign')assert(!log.includes('notarytool submit'))
    if(value!=='fail-sign')assert(log.includes('notarytool submit'))
    if(value==='fail-staple')assert(log.includes('stapler validate'))
    if(value==='rejected')assert(!log.includes('stapler staple'))
    if(value==='accepted'){
      assert.equal(log.match(/notarytool submit/g)?.length,2)
      assert.equal(log.match(/stapler validate/g)?.length,4)
      assert.equal(log.match(/^assess /gm)?.length,4)
      assert(log.indexOf('Heliu Helper.app')<log.indexOf('Heliu.app\n'))
    }
  }
  console.log('Isolated Mac tool doubles · signing failure, rejected notarization, missing ticket and accepted workflow passed')
}finally{rmSync(dir,{recursive:true,force:true})}
