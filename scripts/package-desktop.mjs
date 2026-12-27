// Cross-package the same self-contained Electron app for Windows and macOS.
// No online build services, global compilers, registry edits or account material.
import {createPackage,getRawHeader,extractFile} from '@electron/asar'
import {flipFuses,getCurrentFuseWire,FuseV1Options as F,FuseVersion,FuseState} from '@electron/fuses'
import {Data,NtExecutable,NtExecutableResource,Resource} from 'resedit'
import {readFileSync,writeFileSync,mkdirSync,copyFileSync,mkdtempSync,rmSync,lstatSync,readdirSync,statSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'

const [os,requested]=process.argv.slice(2)
assert(['win32','darwin'].includes(os)&&(!requested||['x64','arm64'].includes(requested)))
const mac=os==='darwin'
const targets=requested?[requested]:(mac?['arm64','x64']:['x64','arm64'])
const {version,devDependencies}=JSON.parse(readFileSync('package.json','utf8'))
const tools=resolve('.tmp/tools')
const dist=resolve('dist/clients')
const app=resolve('dist/desktop')
const run=(cmd,args,extra={})=>execFileSync(cmd,args,{stdio:'inherit',...extra})
const hash=source=>createHash('sha256').update(source).digest('hex')
mkdirSync(dist,{recursive:true})
const expected=['NOTICE.txt','icon.png','main.cjs','package.json','preload.cjs','web','web/app.css','web/app.js','web/icon.svg','web/index.html','worker.cjs'].sort()
assert.deepEqual(readdirSync(app,{recursive:true}).sort(),expected,'Unexpected build output. Use a new dist/desktop directory.')
for(const file of expected)assert(!lstatSync(join(app,file)).isSymbolicLink(),'Symlink in desktop build')
run('./scripts/fetch-build-tools.sh',[mac?'mac':'windows'])
const scratch=mkdtempSync(resolve('.tmp/desktop-pack-'))
const wanted={
  [F.RunAsNode]:false,[F.EnableCookieEncryption]:true,[F.EnableNodeOptionsEnvironmentVariable]:false,
  [F.EnableNodeCliInspectArguments]:false,[F.EnableEmbeddedAsarIntegrityValidation]:true,
  [F.OnlyLoadAppFromAsar]:true,[F.GrantFileProtocolExtraPrivileges]:false
}
async function harden(file){
  assert.equal(await flipFuses(file,{version:FuseVersion.V1,resetAdHocDarwinSignature:false,...wanted}),1)
  const wire=await getCurrentFuseWire(file)
  for(const [key,value] of Object.entries(wanted)){
    assert.equal(wire[key],value?FuseState.ENABLE:FuseState.DISABLE,'Fuse '+F[key])
  }
}
function windowsExe(dir,digest,arch){
  const path=join(dir,'electron.exe')
  const exe=NtExecutable.from(readFileSync(path),{ignoreCert:true})
  const resources=NtExecutableResource.from(exe)
  const {IconGroupEntry,VersionInfo}=Resource
  const [group]=IconGroupEntry.fromEntries(resources.entries)
  const ico=Data.IconFile.from(readFileSync('.tmp/icons/heliu.ico'))
  IconGroupEntry.replaceIconsForResource(resources.entries,group.id,group.lang,ico.icons.map(item=>item.data))
  const [metadata]=VersionInfo.fromEntries(resources.entries)
  const [locale]=metadata.getAllLanguagesForStringValues()
  metadata.setFileVersion(...version.split('.').map(Number),0,locale.lang)
  metadata.setProductVersion(...version.split('.').map(Number),0,locale.lang)
  metadata.setStringValues(locale,{
    CompanyName:'Heliu contributors',FileDescription:'合流 · Agent Room',ProductName:'Heliu',
    InternalName:'Heliu',OriginalFilename:'Heliu.exe',ProductVersion:version,FileVersion:version,
    LegalCopyright:'Heliu contributors'
  })
  metadata.outputToResourceEntries(resources.entries)
  resources.entries=resources.entries.filter(e=>!(e.type==='INTEGRITY'&&e.id==='ELECTRONASAR'))
  const manifest=[{file:'resources\\app.asar',alg:'sha256',value:digest}]
  resources.entries.push({type:'INTEGRITY',id:'ELECTRONASAR',...locale,bin:new TextEncoder().encode(JSON.stringify(manifest)).buffer})
  resources.outputResource(exe)
  const binary=Buffer.from(exe.generate())
  assert.equal(binary.readUInt16LE(binary.readUInt32LE(60)+4),arch==='x64'?0x8664:0xaa64)
  const output=join(dir,'Heliu.exe')
  writeFileSync(output,binary)
  rmSync(path)
  return output
}
function installer(stage,arch){
  const root=join(stage,'Heliu')
  const files=[],folders=[]
  for(const file of readdirSync(root,{recursive:true}).sort()){
    assert(/^[\w.\- /]+$/.test(file)&&!file.includes('..'))
    const path='"$INSTDIR\\'+file.replaceAll('/','\\')+'"'
    if(statSync(join(root,file)).isDirectory())folders.push('RMDir '+path)
    else files.push('Delete '+path)
  }
  writeFileSync(join(stage,'files.nsh'),[...files,...folders.reverse(),''].join('\n'))
  const nsis=join(tools,'nsis/usr')
  run(join(nsis,'bin/makensis'),['-INPUTCHARSET','UTF8','-V2','-DARCH='+arch,'-DVERSION='+version,
    '-DSTAGE='+stage,'clients/windows/installer.nsi'],{env:{...process.env,NSISDIR:join(nsis,'share/nsis')}})
  const setup=join(dist,'Heliu-Setup-Windows-'+arch+'.exe')
  assert(statSync(setup).size>64*1024*1024)
  console.log(setup,statSync(setup).size,'bytes')
}
async function packageTarget(arch,archive,digest){
  console.log('Packaging '+os+' '+arch+' · '+version)
  const stage=join(scratch,arch)
  const root=join(stage,mac?'Heliu.app':'Heliu')
  mkdirSync(stage)
  const runtime=join(tools,'electron-v'+devDependencies.electron+'-'+os+'-'+arch+'.zip')
  run('unzip',['-oq',runtime,'-d',mac?stage:root])
  if(mac)run('python3',['scripts/mac-bundle.py',stage,version,digest])
  else{
    rmSync(join(root,'version'))
    rmSync(join(root,'resources/default_app.asar'))
  }
  const resources=mac?join(root,'Contents/Resources'):join(root,'resources')
  copyFileSync(archive,join(resources,'app.asar'))
  copyFileSync(join(app,'NOTICE.txt'),join(resources,'NOTICE.txt'))
  if(mac){
    await harden(root)
    const sign=join(tools,'rcodesign')
    run(sign,['sign','--timestamp-url','none',root])
    // The ad-hoc development seal has no publisher CMS. Verify CodeDirectory pages
    // and resources separately. Developer ID signing happens on the release Mac.
    run('python3',['scripts/verify-ad-hoc.py',root,arch])
  }else{
    const exe=windowsExe(root,digest,arch)
    await harden(exe)
    installer(stage,arch)
  }
  run('python3',['scripts/archive.py',root,join(dist,'Heliu-'+(mac?'macOS':'Windows')+'-'+arch+'.zip')])
}
try{
  const archive=join(scratch,'app.asar')
  await createPackage(app,archive)
  const {headerString}=getRawHeader(archive)
  const digest=hash(headerString)
  for(const file of ['main.cjs','worker.cjs','preload.cjs','package.json','web/app.js','web/app.css','NOTICE.txt']){
    assert.equal(hash(extractFile(archive,file)),hash(readFileSync(join(app,file))))
  }
  console.log('app.asar header',digest)
  for(const arch of targets)await packageTarget(arch,archive,digest)
}finally{
  rmSync(scratch,{recursive:true,force:true})
}
