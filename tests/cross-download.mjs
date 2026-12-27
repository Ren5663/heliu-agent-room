// Linux-only optional package-format test. No downloaded code is run. Give
// each test its own private, short-lived file tree. Replace the compile target
// only inside the installer, keeping the host filesystem layer on POSIX.
import {readFileSync,writeFileSync,mkdirSync,statSync,existsSync,readdirSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {transformSync} from 'esbuild'
import assert from 'node:assert/strict'
import {Readable} from 'node:stream'
import {setTimeout as delay} from 'node:timers/promises'
import {tempDir} from '../server/process.ts'
import {tools,configureTools,managedPaths} from '../server/paths.ts'
import {releases} from '../server/releases.ts'
const [, , opt,key,...selected]=process.argv
assert(process.platform==='linux'&&opt==='--download'&&Object.hasOwn(releases,key)&&selected.length&&selected.every(s=>tools.includes(s)),
  'Opt-in: node tests/cross-download.mjs --download darwin-arm64 codex agy')
const [os,arch]=key.split('-')
const input=readFileSync('server/installer.ts','utf8')+'\nexport {fetchArtifact}\n'
const source=transformSync(input,{format:'esm',loader:'ts',target:'node24',
  define:{'process.platform':JSON.stringify(os),'process.arch':JSON.stringify(arch)}})
const tmp=tempDir(resolve('.tmp'))
const checked=join(tmp.dir,'inspector.mjs')
try{
  writeFileSync(checked,source.code.replaceAll('from "./','from "../../server/'),{flag:'wx',mode:0o600})
  const {stage,release,fetchArtifact}=await import(pathToFileURL(checked))
  process.env.PATH=join(tmp.dir,'empty')
  process.env.HOME=tmp.dir
  mkdirSync(process.env.PATH)
  configureTools(tmp.dir)
  for(const tool of selected){
    const spec=release(tool)
    assert.deepEqual(spec,releases[key][tool])
    console.log(key,tool,spec.version,'checking',new URL(spec.url).hostname)
    const signal=AbortSignal.timeout(600000)
    const stream=await fetchArtifact(spec.url,tool,signal)
    try{
      let bytes=0
      const start=performance.now()
      // Keep optional publisher checks gentle on shared development hosts.
      async function *limited(){
        for await(const chunk of stream){
          bytes+=chunk.length
          const wait=bytes*1000/(3*1024*1024)-(performance.now()-start)
          if(wait>25)await delay(wait,undefined,{signal})
          yield chunk
        }
      }
      const phases=new Set()
      await stage(tool,spec,Readable.from(limited()),signal,e=>phases.add(e.phase),Number(stream.headers['content-length']))
      assert.deepEqual([...phases],['download','check','unpack'])
      const dir=managedPaths(tool).program
      assert(statSync(join(dir,'bin',tool+(os==='win32'?'.exe':''))).size>1024*1024)
      if(tool==='codex')assert(existsSync(join(dir,'codex-package.json')))
      console.log(tool,key,bytes,'publisher checksum, archive and native header verified.',readdirSync(join(dir,'bin')).length,'program files')
    }finally{stream.destroy()}
  }
}finally{tmp.clean()}
