import {test} from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,lstatSync,readdirSync,readFileSync,writeFileSync,mkdirSync,symlinkSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {Readable} from 'node:stream'
import {gzipSync} from 'node:zlib'
import {pack} from 'tar-stream'
import {allowedDownload,release,stage,installTool} from '../server/installer.ts'
import type {Release} from '../server/installer.ts'
import {tempDir} from '../server/process.ts'
import {tools,configureTools,locate,managedEnvironment,managedPaths,setToolPath,toolReport} from '../server/paths.ts'
import type {Tool} from '../server/paths.ts'
import {commandText,desktopLoginFile,loginArgs} from '../server/login.ts'

// Never install or execute any publisher software during tests. Fake payloads have
// only enough header bytes to identify the platform and machine architecture.
function fakeBinary(){
  const file=Buffer.alloc(512)
  if(process.platform==='win32'){
    file.writeUInt16LE(0x5a4d)
    file.writeUInt32LE(64,60)
    file.writeUInt32LE(0x4550,64)
    file.writeUInt16LE(process.arch==='arm64'?0xaa64:0x8664,68)
  }else if(process.platform==='darwin'){
    file.writeUInt32LE(0xfeedfacf)
    file.writeUInt32LE(process.arch==='arm64'?0x100000c:0x1000007,4)
  }else{
    file.writeUInt32LE(0x464c457f);file.writeUInt16LE(process.arch==='arm64'?183:62,18)
  }
  return file
}
type Entry={name:string;type?:'file'|'directory'|'symlink';data?:Buffer}
async function archive(entries:Entry[]){
  const t=pack()
  const chunks:Buffer[]=[]
  const read=(async()=>{for await(const chunk of t)chunks.push(chunk as Buffer)})()
  for(const x of entries)t.entry({name:x.name,type:x.type??'file',linkname:x.type==='symlink'?'../../outside':undefined},x.data??(x.type?Buffer.alloc(0):fakeBinary()))
  t.finalize()
  await read
  return gzipSync(Buffer.concat(chunks))
}
const digest=(data:Buffer,tool:Tool)=>createHash(tool==='agy'?'sha512':'sha256').update(data).digest('hex')
function spec(tool:Tool,data:Buffer):Release{return {...release(tool),sha:digest(data,tool),size:data.length}}
const fresh=()=>new AbortController().signal
function isolated(){
  const tmp=tempDir()
  const {HOME,PATH,USERPROFILE}=process.env
  const restore=(k:string,v?:string)=>{if(v===undefined)delete process.env[k];else process.env[k]=v}
  process.env.HOME=tmp.dir;process.env.PATH=join(tmp.dir,'bin');process.env.USERPROFILE=tmp.dir
  configureTools(tmp.dir)
  return {dir:tmp.dir,close(){
    for(const key of tools)setToolPath(key)
    restore('HOME',HOME);restore('PATH',PATH);restore('USERPROFILE',USERPROFILE)
    tmp.clean()
  }}
}
test('release matrix is pinned and downloads accept only the relevant HTTPS publisher',()=>{
  for(const os of ['darwin','win32','linux'] as const)for(const arch of ['arm64','x64'] as const)for(const tool of tools){
    const r=release(tool,os,arch)
    assert(allowedDownload(new URL(r.url),tool))
    assert.match(r.sha,tool==='agy'?/^[0-9a-f]{128}$/:/^[0-9a-f]{64}$/)
    for(const link of ['https://localhost:8080/',r.url.replace('https:','http:'),r.url.replace('https://','https://user:secret@'),r.url+'#other','https://evil.example.invalid/',r.url.replace(new URL(r.url).hostname,'github.com.invalid')]){
      assert(!allowedDownload(new URL(link),tool))
    }
  }
  assert(!allowedDownload(new URL('https://github.com/unrelated/archive/zip'),'codex'))
  assert(allowedDownload(new URL('https://release-assets.githubusercontent.com/file'),'codex',true))
  assert.throws(()=>release('codex','linux','ia32'))
})
test('downloads are staged privately, support nested helpers, and install once',async()=>{
  const lab=isolated()
  try{
    for(const tool of tools){
      const suffix=process.platform==='win32'?'.exe':''
      const payload=tool==='codex'?await archive([{name:'bin/',type:'directory'},{name:'bin/codex'+suffix},
        {name:'codex-path/rg'+suffix},{name:'codex-resources/voice/licenses/LGPL-2.1.txt'},
        {name:'codex-package.json'},{name:'codex-resources/voice/lib/libffi.8.dylib'},
        {name:'codex-resources/voice/lib/gstreamer-1.0/libgstapp.so'}]):
        tool==='agy'&&process.platform!=='win32'?await archive([{name:'antigravity'}]):fakeBinary()
      const log:string[]=[]
      const source=Readable.from([payload.subarray(0,25),payload.subarray(25)])
      const path=await stage(tool,spec(tool,payload),source,fresh(),p=>log.push(p.phase))
      assert.deepEqual(log,['download','check','unpack'])
      assert.equal(path,managedPaths(tool).binary)
      assert.equal(locate(tool),path)
      assert.equal(toolReport()[tool].managed,true)
      assert.deepEqual(readFileSync(path),fakeBinary())
      if(process.platform!=='win32')assert.equal(lstatSync(path).mode&0o777,0o700)
      const {HOME,CODEX_HOME,CLAUDE_CONFIG_DIR}=managedEnvironment(tool,path)
      assert.equal(HOME,managedPaths(tool).home)
      if(tool==='codex'||tool==='claude'){
        const profile=tool==='codex'?CODEX_HOME:CLAUDE_CONFIG_DIR
        assert.equal(profile,join(managedPaths(tool).home,'.'+tool))
        assert(profile&&lstatSync(profile).isDirectory())
        assert.deepEqual(readdirSync(profile),[])
        if(process.platform!=='win32')assert.equal(lstatSync(profile).mode&0o777,0o700)
      }
      assert.deepEqual(managedEnvironment(tool,join(lab.dir,'another')), {})
      await assert.rejects(installTool(tool,fresh()),/已检测/)
      assert.deepEqual(readdirSync(managedPaths(tool).dir).sort(),['home','program'])
    }
  }finally{lab.close()}
})
test('a redirected Codex account directory prevents installation before first login',async()=>{
  const lab=isolated()
  try{
    const {home,program}=managedPaths('codex')
    const outside=join(lab.dir,'outside')
    mkdirSync(outside,{mode:0o700})
    mkdirSync(home,{recursive:true,mode:0o700})
    symlinkSync(outside,join(home,'.codex'),process.platform==='win32'?'junction':'dir')
    const suffix=process.platform==='win32'?'.exe':''
    const payload=await archive([{name:'bin/codex'+suffix}])
    await assert.rejects(stage('codex',spec('codex',payload),Readable.from([payload]),fresh()),/存储目录/)
    assert(!existsSync(program))
    assert.deepEqual(readdirSync(outside),[])
    assert(lstatSync(join(home,'.codex')).isSymbolicLink())
  }finally{lab.close()}
})
test('interrupt, checksum, malformed payload, traversal, duplicate and link failures do not publish',async()=>{
  const lab=isolated()
  try{
    const wrong=Buffer.alloc(200)
    const forbid=async(tool:Tool,data:Buffer,extra:Partial<Release>={},signal=fresh())=>{
      const r={...spec(tool,data),...extra}
      await assert.rejects(stage(tool,r,Readable.from([data]),signal))
      assert(!existsSync(managedPaths(tool).program))
      assert.deepEqual(readdirSync(managedPaths(tool).dir),[])
    }
    await forbid('claude',fakeBinary(),{sha:'0'.repeat(64)})
    await forbid('claude',fakeBinary(),{size:500})
    await forbid('claude',fakeBinary(),{size:900*1024*1024})
    await forbid('claude',wrong)
    await forbid('claude',fakeBinary(),{},AbortSignal.abort())
    await forbid('codex',wrong)
    for(const entry of [{name:'../../outside'},{name:'bin/link',type:'symlink'},{name:'bin/CODEX'},{name:'bin/aux.exe'},{name:'bin/win\\change'},{name:'bin/.profile'}] as const){
      await forbid('codex',await archive([{name:'bin/codex'},entry]))
    }
    assert(!existsSync(join(lab.dir,'outside')))
  }finally{lab.close()}
})
test('existing or selected tool stays intact even if detected during a download',async()=>{
  const lab=isolated()
  try{
    const from=join(lab.dir,'bin')
    mkdirSync(from)
    const file=join(from,'claude'+(process.platform==='win32'?'.exe':''))
    const data=fakeBinary()
    await assert.rejects(stage('claude',spec('claude',data),Readable.from([data]),fresh(),p=>{
      if(p.phase==='check')writeFileSync(file,'original',{mode:0o700})
    }),/已有 CLI/)
    assert.equal(locate('claude'),file)
    assert.equal(readFileSync(file,'utf8'),'original')
    setToolPath('codex',join(lab.dir,'deleted','codex'+(process.platform==='win32'?'.exe':'')),true)
    await assert.rejects(installTool('codex',fresh()),/已检测/)
  }finally{lab.close()}
})
test('login launchers only contain fixed auth commands and quote account paths',()=>{
  assert.deepEqual(loginArgs('codex',true),['login','--device-auth'])
  assert.deepEqual(loginArgs('agy',true),['login','--no-browser'])
  assert.deepEqual(loginArgs('claude',false),['auth','login','--console'])
  const cmd=commandText('claude','C:\\Users\\user %cmd% & Q\\claude.exe',{HOME:'C:\\A&B'},true)
  assert(cmd.includes('"C:\\Users\\user %%cmd%% & Q\\claude.exe" auth login --console'))
  assert(cmd.includes('set "HOME=C:\\A&B"'))
  const mac=commandText('codex',"/Users/d'Angelo/codex",{},false)
  assert(mac.includes("'/Users/d'\\''Angelo/codex' login"))
  assert.throws(()=>commandText('agy','/tmp/agy\nOther',{},false))
  assert.throws(()=>commandText('agy','a"b',{},true))
  const lab=isolated()
  try{
    const path=desktopLoginFile(lab.dir,'codex',managedPaths('codex').binary)
    const source=readFileSync(path,'utf8')
    assert(source.includes('CODEX_HOME'))
    assert(!source.includes('SECRET_TEST'))
    if(process.platform!=='win32')assert.equal(lstatSync(path).mode&0o777,0o700)
  }finally{lab.close()}
})
