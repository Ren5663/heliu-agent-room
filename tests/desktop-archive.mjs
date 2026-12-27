import {getRawHeader,extractFile,listPackage} from '@electron/asar'
import {getCurrentFuseWire,FuseV1Options as F,FuseState} from '@electron/fuses'
import {Resource,NtExecutable,NtExecutableResource} from 'resedit'
import {mkdtempSync,rmSync,readFileSync,existsSync,readdirSync,statSync,createReadStream} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {resolve,join} from 'node:path'
import assert from 'node:assert/strict'

const files=root=>readdirSync(root,{recursive:true}).filter(n=>statSync(join(root,n)).isFile()).sort()
async function digest(path){
  const hash=createHash('sha256')
  for await(const data of createReadStream(path))hash.update(data)
  return hash.digest('hex')
}
const version=JSON.parse(readFileSync('package.json','utf8')).version
async function signedOutput(platform,files){
  const path='dist/'+platform+'-verified.json'
  if(!existsSync(path))return false
  const proof=JSON.parse(readFileSync(path,'utf8'))
  assert(proof.version===version&&proof.platform===platform&&proof.verified===true)
  for(const name of files)assert.equal(proof.hashes[name],await digest(join('dist/clients',name)))
  return true
}
function winResources(file,sha,arch,signed){
  const b=readFileSync(file)
  assert.equal(b.readUInt16LE(b.readUInt32LE(60)+4),arch==='x64'?0x8664:0xaa64)
  if(signed){
    const optional=b.readUInt32LE(60)+24
    assert.equal(b.readUInt16LE(optional),0x20b)
    const cert=optional+112+4*8
    const offset=b.readUInt32LE(cert),size=b.readUInt32LE(cert+4)
    assert(offset>0&&size>8&&offset+size<=b.length&&b.readUInt16LE(offset+6)===2)
  }
  const resources=NtExecutableResource.from(NtExecutable.from(b,{ignoreCert:signed}))
  const manifest=resources.entries.filter(x=>x.type==='INTEGRITY'&&x.id==='ELECTRONASAR')
  assert.equal(manifest.length,1)
  assert.deepEqual(JSON.parse(Buffer.from(manifest[0].bin).toString('utf8')),[{file:'resources\\app.asar',alg:'sha256',value:sha}])
  const [v]=Resource.VersionInfo.fromEntries(resources.entries)
  assert.equal(v.getStringValues(v.getAllLanguagesForStringValues()[0]).OriginalFilename,'Heliu.exe')
  assert.equal(Resource.IconGroupEntry.fromEntries(resources.entries)[0].icons.length,7)
}
const targets=process.argv.length>2?process.argv.slice(2):['Windows-x64','Windows-arm64','macOS-arm64','macOS-x64']
let header
for(const name of targets){
  assert(/^(Windows|macOS)-(arm64|x64)$/.test(name))
  const temp=mkdtempSync(resolve('.tmp/test-client-'))
  const mac=name.startsWith('macOS')
  const arch=name.split('-')[1]
  try{
    const zip='Heliu-'+name+'.zip'
    const signed=await signedOutput(mac?'macos':'windows',mac?[zip]:[zip,'Heliu-Setup-'+name+'.exe'])
    execFileSync('unzip',['-oq','dist/clients/'+zip,'-d',temp])
    const base=join(temp,mac?'Heliu.app':'Heliu')
    const resources=mac?join(base,'Contents/Resources'):join(base,'resources')
    const exe=mac?base:join(base,'Heliu.exe')
    const asar=join(resources,'app.asar')
    assert(!existsSync(join(resources,'default_app.asar')))
    assert(!existsSync(join(resources,'app')))
    const wire=await getCurrentFuseWire(exe)
    for(const n of [F.RunAsNode,F.EnableNodeOptionsEnvironmentVariable,F.EnableNodeCliInspectArguments,F.GrantFileProtocolExtraPrivileges])assert.equal(wire[n],FuseState.DISABLE)
    for(const n of [F.EnableEmbeddedAsarIntegrityValidation,F.OnlyLoadAppFromAsar,F.EnableCookieEncryption])assert.equal(wire[n],FuseState.ENABLE)
    const {headerString}=getRawHeader(asar)
    const sha=createHash('sha256').update(headerString).digest('hex')
    if(header)assert.equal(sha,header)
    header=sha
    const items=files('dist/desktop')
    assert.deepEqual(listPackage(asar).map(x=>x.slice(1)).filter(n=>n!=='web').sort(),items)
    for(const file of items)assert(extractFile(asar,file).equals(readFileSync(join('dist/desktop',file))),file)
    if(mac){
      execFileSync('python3',['scripts/verify-ad-hoc.py',base,arch,...(signed?['--developer-id']:[])],{stdio:'inherit'})
      const value=execFileSync('python3',['-c',"import plistlib,sys; print(plistlib.load(open(sys.argv[1],'rb'))['ElectronAsarIntegrity']['Resources/app.asar']['hash'])",join(base,'Contents/Info.plist')])
      assert.equal(value.toString().trim(),sha)
    }else{
      const install=join(temp,'setup')
      const local=resolve('.tmp/tools/isolated/usr/lib/7zip/7z')
      execFileSync(process.env.SEVENZIP||(existsSync(local)?local:'7z'),['x','-y','-mmt1','-o'+install,'dist/clients/Heliu-Setup-'+name+'.exe'])
      const opened=files(install).filter(n=>!n.startsWith('$PLUGINSDIR/')&&!n.endsWith('Uninstall.exe'))
      assert.deepEqual(opened,files(base))
      for(const item of opened)assert.equal(await digest(join(install,item)),await digest(join(base,item)),item)
      winResources(exe,sha,arch,signed)
      console.log('Matched NSIS and standalone Windows ZIP',opened.length,'files')
    }
    console.log(name,'CPU, resources, sealed ASAR, fuses and bundled code passed ·',sha.slice(0,12))
  }finally{
    rmSync(temp,{recursive:true,force:true})
  }
}
