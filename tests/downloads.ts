// Optional, networked compatibility check. Download into a private disposable
// directory and validate publisher bytes with the actual installer. The extra
// --check-help and --check-offline options only run the verified binaries
// in an offline namespace with an empty disposable account directory.
import {statSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {configureTools,managedPaths,managedEnvironment,tools} from '../server/paths.ts'
import {tempDir,RunError} from '../server/process.ts'
import {installTool,release} from '../server/installer.ts'
import {decode,invocationArgs,schema} from '../server/cli.ts'
import {agentChoices,binaries} from '../shared/types.ts'
if(process.platform!=='linux'||process.argv[2]!=='--download')throw Error('Opt-in Linux check: node tests/downloads.ts --download [codex|agy|claude]')
const pick=process.argv.slice(3).find(v=>!v.startsWith('--'))
const selected=tools.filter(t=>!pick||pick===t)
const negative=process.argv.includes('--check-offline')
const offlineChecks=negative||process.argv.includes('--check-help')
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
    const response=join(tmp.dir,'response.json')
    writeFileSync(response,JSON.stringify(schema('work')),{mode:0o600})
    const runWithInput=(input:string,...args:string[])=>{
      const p=spawnSync('/usr/bin/prlimit',[
        '--cpu=12:15','--nproc=80','--fsize=8388608','--core=0','--',
        '/usr/bin/bwrap','--unshare-all','--new-session','--cap-drop','ALL','--die-with-parent',
        '--ro-bind','/usr/lib','/usr/lib','--ro-bind-try','/usr/lib64','/usr/lib64',
        '--symlink','usr/lib','/lib','--symlink','usr/lib64','/lib64',
        '--dev','/dev','--proc','/proc','--size','67108864','--tmpfs','/tmp',
        '--bind',home,'/tmp/owner','--dir','/tmp/work','--chdir','/tmp/work',
        '--ro-bind',response,'/tmp/work/response.json',
        '--ro-bind',managedPaths(tool).program,'/cli','--clearenv','--setenv','PATH','/cli/bin',
        ...sandboxEnvironment,'--setenv','USER','offline','--setenv','LC_ALL','C.UTF-8',
        '--setenv','DISABLE_AUTOUPDATER','1','--setenv','CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC','1',
        '--','/cli/bin/'+tool,...args
      ],{cwd:tmp.dir,input,stdio:['pipe','pipe','pipe'],encoding:'utf8',env:{},timeout:25000,killSignal:'SIGKILL'})
      const text=(p.stdout||'')+(p.stderr||'')
      console.log(tool,input?'offline refusal':args.length>6?'workflow flags --help':args.join(' '),'exit',p.status,'bytes',text.length)
      assert.doesNotMatch(text,/CODEX_HOME points to|failed to (?:read|canonicalize) CODEX_HOME|CLAUDE_CONFIG_DIR.*(?:does not exist|not a directory)/i)
      return {status:p.status,text,out:p.stdout,err:p.stderr}
    }
    const run=(...args:string[])=>runWithInput('',...args)
    const version=run('--version')
    assert.equal(version.status,0,version.text.slice(0,125))
    assert(version.text.includes(spec.version))
    const help=tool==='codex'?run('exec','--help'):tool==='agy'?run('--no-server','--help'):run('--help')
    assert.equal(help.status,0,help.text.slice(0,125))
    const flags=tool==='codex'?['--effort','--output-schema','--no-read-memories','--no-subagents','--ignore-user-config','--sandbox','--json','--skip-git-repo-check','--ephemeral']:
      tool==='agy'?['--no-server','--json-schema','--effort','--sandbox','--settings','--conversation','--input-format','--output-format','--disable-slash-commands','--mode']:
      ['--model','--effort','--safe-mode','--permission-mode','--json-schema','--tools','--strict-mcp-config','--no-session-persistence','--input-format','--output-format','--resume','--disable-slash-commands']
    for(const flag of flags)assert(help.text.includes(flag),tool+' is missing '+flag)
    // Parse the exact flag combinations, including the different 'exec resume'
    // subcommand, in help mode only. Empty disposable home, stdin and network.
    const member=agentChoices.find(a=>binaries[a.provider]===tool)!
    assert(member)
    const dir='/tmp/work'
    for(const session of [undefined,{dir},{dir,thread:'11111111-2222-4333-8444-555555555555'}]){
      const args=invocationArgs({agent:{...member,model:'test-model',effort:'high'},kind:'work',session},dir+'/response.json')
      if(args.at(-1)==='-')args.pop()
      const parsed=run(...args,'--help')
      assert.equal(parsed.status,0,tool+' rejected the workflow flags '+parsed.text.slice(0,225))
      assert.match(parsed.text,/usage|options|flags/i)
    }
    if(tool==='codex')assert(run('login','--help').text.includes('--device-auth'))
    else if(tool==='agy')assert(run('login','--help').text.includes('--no-browser'))
    else {
      const login=run('auth','login','--help')
      assert.equal(login.status,0)
      assert(login.text.includes('--console'),'Need the official Console sign-in method')
    }
    const status=tool==='claude'?run('auth','status'):run('login',tool==='codex'?'status':'--status')
    assert.equal(status.status,1,'Expected an unconfigured offline account')
    console.log(tool,'offline version, help and signed-out status passed')
    // A --help shortcut may skip parsing later arguments. Also exercise the
    // actual command up to refusal, with an unreachable network, no inherited
    // environment, a synthetic question, and no account. The Claude adapter
    // stops before launching a job whenever the auth status is negative.
    if(negative&&tool!=='claude'){
      const text='offline probe'
      const input=tool==='codex'?text:JSON.stringify({event:'user',message:{content:text}})+'\n'
      for(const session of [undefined,{dir},{dir,thread:'11111111-2222-4333-8444-555555555555'}]){
        const args=invocationArgs({agent:member,kind:'work',session},dir+'/response.json')
        const r=runWithInput(input,...args)
        assert.equal(r.status,1,'Expected missing authorization or session')
        assert.throws(()=>decode(member.provider,r.out,r.err,r.status),(e:Error)=>
          e instanceof RunError&&!e.retry&&(e.fault==='login'||!!session?.thread&&e.message.includes('使用新会话')))
      }
      console.log(tool,'offline single, new and resumed session refusals validated')
    }
  }
}finally{tmp.clean()}
