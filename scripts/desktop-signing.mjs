// Store only the public file hashes and version, never certificate metadata.
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync,createReadStream,lstatSync} from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {stableVersion} from '../shared/updates.ts'
const version=JSON.parse(readFileSync('package.json','utf8')).version
assert(stableVersion(version))
const [command,platform]=process.argv.slice(2)
const arches=['arm64','x64']
const names={
  windows:arches.map(a=>'Heliu-Windows-'+a+'.zip'),
  macos:arches.map(a=>'Heliu-macOS-'+a+'.zip')
}
const setup=arches.map(a=>'Heliu-Setup-Windows-'+a+'.exe')
const input='dist/desktop-inputs.json'
async function digests(folder,files){
  const out={}
  for(const file of files){
    const path=join(folder,file)
    const stat=lstatSync(path)
    assert(stat.isFile()&&stat.size>0&&stat.size<=512*1024*1024)
    const h=createHash('sha256')
    for await(const chunk of createReadStream(path))h.update(chunk)
    out[file]=h.digest('hex')
  }
  return out
}
function write(file,record){writeFileSync(file,JSON.stringify(record,null,2)+'\n',{flag:'wx',mode:0o600})}
if(command==='prepare'&&!platform){
  const packages=await digests('dist/clients',[...names.windows,...names.macos])
  const icon=(await digests('.tmp/icons',['heliu.ico']))['heliu.ico']
  write(input,{version,packages,icon})
  console.log('Check this SHA-256 on each signing machine:',createHash('sha256').update(readFileSync(input)).digest('hex'))
}else{
  assert(['windows','macos'].includes(platform))
  assert(['check','receipt'].includes(command))
  const bytes=readFileSync(input)
  assert.equal(createHash('sha256').update(bytes).digest('hex'),process.env.HELIU_INPUT_SHA256,'Input hashes do not match the trusted build')
  const expected=JSON.parse(bytes)
  assert.equal(expected.version,version)
  const actual=await digests('dist/clients',names[platform])
  for(const file of names[platform])assert.equal(actual[file],expected.packages[file])
  if(platform==='windows')assert.equal((await digests('.tmp/icons',['heliu.ico']))['heliu.ico'],expected.icon)
  if(command==='receipt'){
    const folder=join('dist','signed-'+platform)
    const hashes=await digests(folder,[...names[platform],...(platform==='windows'?setup:[])])
    for(const file of names[platform])assert.notEqual(hashes[file],expected.packages[file])
    write(join(folder,platform+'-verified.json'),{version,platform,verified:true,hashes})
  }
  console.log(platform,version,command,'OK')
}
