// Run in the clean build root. The key is never a CLI argument, archive input or build dependency.
import {createHash,generateKeyPairSync,sign,createPrivateKey,createPublicKey} from 'node:crypto'
import {createReadStream,readFileSync,lstatSync,writeFileSync,realpathSync,existsSync} from 'node:fs'
import {resolve,join,relative,dirname,isAbsolute,sep} from 'node:path'
import assert from 'node:assert/strict'
import {roomVersion} from '../shared/types.ts'
import {releaseProject,updateKey,manifestName,packages,stableVersion} from '../shared/updates.ts'
import {parseManifest} from '../server/updates.ts'

const [mode,folder]=process.argv.slice(2)
assert(['--sign','--verify','--keygen'].includes(mode),'Use --sign, --verify [release-directory] or --keygen')
assert(!folder||mode==='--verify','Only --verify takes a path')
const root=realpathSync('.')
const publicData=k=>k.export({type:'spki',format:'der'}).toString('base64')
function externalPath(){
  assert(process.env.HELIU_UPDATE_KEY_FILE,'Set HELIU_UPDATE_KEY_FILE to a private file outside the repository')
  const path=resolve(process.env.HELIU_UPDATE_KEY_FILE)
  const parent=realpathSync(dirname(path)),inside=relative(root,parent)
  assert(inside==='..'||inside.startsWith('..'+sep)||isAbsolute(inside),'Keep the private key outside the repository')
  if(process.platform!=='win32')assert.equal(lstatSync(parent).mode&0o077,0,'Use a private directory (0700)')
  return path
}
if(mode==='--keygen'){
  const file=externalPath()
  const pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'})
  writeFileSync(file,pair.privateKey.export({type:'pkcs8',format:'pem'}),{flag:'wx',mode:0o600})
  console.log('Public verification key for shared/updates.ts:',publicData(pair.publicKey))
  process.exit(0)
}
const version=JSON.parse(readFileSync('package.json','utf8')).version
assert(stableVersion(version)&&version===roomVersion)
const metadata=JSON.parse(readFileSync('scripts/update-notes.json','utf8'))
assert.equal(metadata.version,version)
const files={}
for(const file of packages){
  const path=folder?join(folder,file):join('dist',file.startsWith('Heliu-Server-')?'servers':'clients',file)
  const info=lstatSync(path)
  assert(info.isFile()&&info.size>0&&info.size<=512*1024*1024)
  const hash=createHash('sha256')
  for await(const chunk of createReadStream(path))hash.update(chunk)
  files[file]={sha256:hash.digest('hex'),size:info.size}
}
function sealed(platform,prefixes){
  const path='dist/'+platform+'-verified.json'
  if(!existsSync(path))return false
  const proof=JSON.parse(readFileSync(path,'utf8'))
  assert(proof.version===version&&proof.platform===platform&&proof.verified===true)
  for(const [file,item] of Object.entries(files)){
    if(prefixes.some(p=>file.startsWith(p)))assert.equal(proof.hashes[file],item.sha256,'Different binary than the one verified on '+platform)
  }
  return true
}
const output=join(folder||'dist',manifestName)
if(mode==='--sign'){
  const record={schema:1,project:releaseProject,version,notes:metadata.notes,notesEn:metadata.notesEn,files,
    windowsSigned:sealed('windows',['Heliu-Setup-','Heliu-Windows-']),macNotarized:sealed('macos',['Heliu-macOS-'])}
  const payload=Buffer.from(JSON.stringify(record))
  const file=externalPath(),stat=lstatSync(file)
  assert(stat.isFile()&&stat.nlink===1&&stat.size<4096)
  if(process.platform!=='win32')assert.equal(stat.mode&0o077,0,'Use a private file (0600)')
  const key=createPrivateKey(readFileSync(file))
  assert(publicData(createPublicKey(key))===updateKey,'Signing key does not match the public key embedded in these clients')
  const signature=sign('sha256',payload,key)
  const bytes=Buffer.from(JSON.stringify({payload:payload.toString('base64'),signature:signature.toString('base64')})+'\n')
  assert.deepEqual(parseManifest(bytes),record)
  writeFileSync(output,bytes,{flag:'wx',mode:0o644})
}
const r=parseManifest(readFileSync(output))
assert.equal(r.version,version)
assert.deepEqual(r.notes,metadata.notes)
assert.deepEqual(r.notesEn,metadata.notesEn)
assert.deepEqual(r.files,files)
console.log('Verified release',r.version,'·',packages.length,'packages · Windows signed',r.windowsSigned,'· Mac notarized',r.macNotarized)
