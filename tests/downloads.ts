// Optional, networked compatibility check. Download into a private disposable
// directory and validate publisher bytes with the actual installer. The extra
// --check-help option can only use disposable official binaries in a fresh offline sandbox.
import {statSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {configureTools,managedPaths,managedEnvironment,tools} from '../server/paths.ts'
import {tempDir} from '../server/process.ts'
import {installTool,release} from '../server/installer.ts'
if(process.platform!=='linux'||process.argv[2]!=='--download')throw Error('Opt-in Linux check: node tests/downloads.ts --download [codex|agy|claude]')
const pick=process.argv.slice(3).find(v=>!v.startsWith('--'))
const selected=tools.filter(t=>!pick||pick===t)
const offlineChecks=process.argv.includes('--check-help')
assert(selected.length)
const tmp=tempDir()
try{
  process.env.PATH=join(tmp.dir,'empty')
  process.env.HOME=tmp.dir
  configureTools(tmp.dir)
  for(const tool of selected){
    const phases=new Set<string>()
    const spec=release(tool)
    console.log(tool,spec.version,'checking',new URL(spec.url).hostname)
    const file=await installTool(tool,new AbortController().signal,event=>phases.add(event.phase))
    assert.deepEqual([...phases],['download','check','unpack'])
    assert.equal(file,managedPaths(tool).binary)
    assert(statSync(file).size>1024*1024)
    if(tool==='codex'){
      const manifest=JSON.parse(readFileSync(join(managedPaths(tool).program,'codex-package.json'),'utf8'))
      assert(manifest&&typeof manifest==='object')
    }
    console.log(tool,'publisher checksum, archive & native binary verified.')
    if(!offlineChecks)continue
    // Exercise the exact freshly installed home, including explicit CODEX_HOME
    // and CLAUDE_CONFIG_DIR. A generic HOME hides first-run failures.
    const {home}=managedPaths(tool)
    const sandboxEnvironment=Object.entries(managedEnvironment(tool,file)).flatMap(([key,value])=>{
      assert(value&&(value===home||value.startsWith(home+'/')))
      return ['--setenv',key,'/tmp/owner'+value.slice(home.length)]
    })
    assert(sandboxEnvironment.includes('HOME'))
    const run=(...args:string[])=>{
      const p=spawnSync('/usr/bin/prlimit',[
        '--cpu=12:15','--nproc=80','--fsize=8388608','--core=0','--',
        '/usr/bin/bwrap','--unshare-all','--new-session','--cap-drop','ALL','--die-with-parent',
        '--ro-bind','/usr/lib','/usr/lib','--ro-bind-try','/usr/lib64','/usr/lib64',
        '--symlink','usr/lib','/lib','--symlink','usr/lib64','/lib64',
        '--dev','/dev','--proc','/proc','--size','67108864','--tmpfs','/tmp',
        '--bind',home,'/tmp/owner','--dir','/tmp/work','--chdir','/tmp/work',
        '--ro-bind',managedPaths(tool).program,'/cli','--clearenv','--setenv','PATH','/cli/bin',
        ...sandboxEnvironment,'--setenv','USER','offline','--setenv','LC_ALL','C.UTF-8',
        '--setenv','DISABLE_AUTOUPDATER','1','--setenv','CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC','1',
        '--','/cli/bin/'+tool,...args
      ],{cwd:tmp.dir,stdio:['ignore','pipe','pipe'],encoding:'utf8',env:{},timeout:20000})
      const text=(p.stdout||'')+(p.stderr||'')
      console.log(tool,args.join(' '),'exit',p.status,'bytes',text.length)
      assert.doesNotMatch(text,/CODEX_HOME points to|failed to (?:read|canonicalize) CODEX_HOME|CLAUDE_CONFIG_DIR.*(?:does not exist|not a directory)/i)
      return {status:p.status,text}
    }
    const version=run('--version')
    assert.equal(version.status,0,version.text.slice(0,125))
    assert(version.text.includes(spec.version))
    const help=tool==='codex'?run('exec','--help'):tool==='agy'?run('--no-server','--help'):run('--help')
    assert.equal(help.status,0,help.text.slice(0,125))
    const flags=tool==='codex'?['--effort','--output-schema','--no-read-memories','--no-subagents']:
      tool==='agy'?['--no-server','--json-schema','--effort','--sandbox','--settings','--conversation']:
      ['--model','--effort','--safe-mode','--permission-mode','--json-schema','--tools','--strict-mcp-config','--no-session-persistence']
    for(const flag of flags)assert(help.text.includes(flag),tool+' is missing '+flag)
    if(tool==='codex')assert(run('login','--help').text.includes('--device-auth'))
    else if(tool==='agy')assert(run('login','--help').text.includes('--no-browser'))
    else assert.equal(run('auth','login','--help').status,0)
    const status=tool==='claude'?run('auth','status'):run('login',tool==='codex'?'status':'--status')
    assert.equal(status.status,1,'Expected an unconfigured offline account')
    console.log(tool,'offline version, help and signed-out status passed')
  }
}finally{tmp.clean()}
