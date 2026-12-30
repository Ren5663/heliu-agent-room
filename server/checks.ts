import {tr} from './i18n.ts'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import type { Room, CheckResult, Manifest } from '../shared/types.ts'
import { changedFiles } from '../shared/types.ts'
import type { Store } from './store.ts'
import { tempDir, execute, redact, RunError } from './process.ts'
import type { Execution } from './process.ts'
import { manifestGuard } from './validate.ts'

function box(dir:string,command:string[]) {
  // Fixed binaries only; no host HOME, /run, networking, or write access to the submitted files.
  return [
    '--cpu=30:32','--nofile=256','--nproc=96','--fsize=8388608','--core=0','--as=4294967296','--',
    '/usr/bin/bwrap','--unshare-all','--new-session','--cap-drop','ALL','--die-with-parent',
    '--ro-bind','/usr/bin','/usr/bin','--ro-bind','/usr/lib','/usr/lib',
    '--ro-bind',process.execPath,'/runtime/node',
    '--ro-bind-try','/usr/lib64','/usr/lib64','--symlink','usr/bin','/bin',
    '--symlink','usr/lib','/lib','--symlink','usr/lib64','/lib64',
    '--proc','/proc','--dev','/dev','--size','33554432','--tmpfs','/tmp',
    '--ro-bind',dir,'/work','--chdir','/work','--clearenv',
    '--setenv','PATH','/runtime:/usr/bin:/bin','--setenv','HOME','/tmp','--setenv','LC_ALL','C.UTF-8',
    '--setenv','TZ','UTC','--setenv','CI','1','--',...command
  ]
}
export async function sandboxAvailable() {
  if(process.platform!=='linux')return false
  const tmp=tempDir()
  try{
    const v=await execute({file:'/usr/bin/prlimit',args:box(tmp.dir,['/runtime/node','--version']),cwd:tmp.dir,env:{PATH:'/usr/bin:/bin'},signal:new AbortController().signal,timeout:4000})
    return v.code===0
  }catch{return false}finally{tmp.clean()}
}

const nodeTest=/(?:^|\/)(?:[^/]*[._-]test|test|test-[^/]+)\.(?:mjs|cjs|js|ts|mts|cts)$|(?:^|\/)test\/.*\.(?:mjs|cjs|js|ts|mts|cts)$/i
const pyTest=/(?:^|\/)test[^/]*\.py$/
// Node's TAP summary treats a file that registers zero tests as one passing test.
// Count per-entrypoint test summaries produced by the parent runner instead.
const countReporter='data:text/javascript;base64,'+Buffer.from(`
import {relative} from 'node:path'
export default async function* counts(events) {
  let total=0,hits=0
  for await(const {type,data} of events) {
    if(type==='test:pass'&&!data.skip&&!data.todo&&!data.details?.error&&data.details?.type!=='suite'&&data.file&&hits<512){
      const id=/^\\[((?:KT?|U)\\d{1,3})\\]/.exec(data.name)?.[1]
      if(id){
        yield 'HELIU_CASE '+JSON.stringify([id,relative(process.cwd(),data.file)])+'\\n'
        hits++
      }
    }
    if(type==='test:summary'&&data.entryFile)total+=data.counts.passed
  }
  yield 'HELIU_PASS '+total+'\\n'
}`).toString('base64')
const pythonRunner=`import unittest,sys,os,json,re
base=sys.argv[1]
sys.path.insert(0,base)
class Result(unittest.TextTestResult):
    reported=0
    passed=0
    def addSuccess(self,t):
        super().addSuccess(t)
        self.passed+=1
        name=getattr(t,"_testMethodName","")
        m=re.match(r"test_((?:KT?|U)[0-9]{1,3})_", name)
        mod=sys.modules.get(t.__class__.__module__)
        path=getattr(mod,"__file__",None)
        if path and m and self.reported<512:
            self.reported+=1
            print('HELIU_CASE '+json.dumps([m[1],os.path.relpath(path)]),file=sys.stderr)
loader=unittest.defaultTestLoader
suite=loader.loadTestsFromNames(sys.argv[2:]) if len(sys.argv)>2 else loader.discover(base)
r=unittest.TextTestRunner(verbosity=2,resultclass=Result).run(suite)
print('HELIU_PASS '+str(r.passed),file=sys.stderr)
sys.exit(0 if r.wasSuccessful() else 1)`
export function suites(files:Manifest, mode:Room['options']['check']) {
  const paths=Object.keys(files)
  const commands:{name:string;type:'node'|'python';args:string[]}[]=[]
  const nodeFiles=paths.filter(p=>nodeTest.test(p)).sort()
  if(mode==='node'||(mode==='auto'&&nodeFiles.length)) {
    commands.push({name:'Node.js',type:'node',args:['/runtime/node','--disable-wasm-trap-handler','--test','--test-reporter=tap','--test-reporter-destination=stdout','--test-reporter='+countReporter,'--test-reporter-destination=stderr','--test-concurrency=1',...nodeFiles.map(p=>'./'+p)]})
  }
  if(mode==='python'||(mode==='auto'&&paths.some(p=>pyTest.test(p)))) {
    const folders=[...new Set(paths.filter(p=>pyTest.test(p)).map(p=>dirname(p)))]
    const roots=folders.length?folders:['.']
    // Load exactly one module per file, independent of unittest's directory recursion.
    for(const folder of roots.sort()) {
      const members=paths.filter(p=>pyTest.test(p)&&dirname(p)===folder).sort()
      commands.push({name:'Python · '+folder,type:'python',args:['/usr/bin/python3','-B','-s','-E','-c',
        pythonRunner,folder,...members.map(p=>p.split('/').pop()!.slice(0,-3))]})
    }
  }
  return commands
}

export async function verify(store:Store,room:Room,exec:Execution):Promise<CheckResult> {
  const at=Date.now()
  const mode=room.options.check
  manifestGuard(room.files,sha=>store.size(sha))
  const diff=changedFiles(room.original,room.files)
  const steps=suites(room.files,mode)
  const name=steps.length?[...new Set(steps.map(s=>s.type==='node'?'Node.js':'Python'))].join(' + '):tr('静态检查')
  const cases:NonNullable<CheckResult['examples']>=[]
  function result(passed:boolean,tests:number,exit:number|null,log:string):CheckResult{
    return {mode,name,at,duration:Date.now()-at,passed,tests,examples:passed&&cases.length?cases:undefined,exit,log:redact(log).slice(-6500),revision:room.fileRevision}
  }
  if(!diff.length||!Object.keys(room.files).length)return result(false,0,null,tr('没有可交付的变更，请提供符合任务要求的文件。'))
  if(mode==='auto'){
    const previous=suites(room.original,mode)
    const names=room.checks.map(c=>c.name)
    for(const [type,label] of [['node','Node.js'],['python','Python']] as const) {
      const needed=previous.some(s=>s.type===type)||names.some(n=>n.includes(label))
      if(needed&&!steps.some(s=>s.type===type))return {...result(false,0,null,tr('缺少原有的 {0} 测试套件。请恢复测试后再验收。',label)),name:label}
    }
  }
  let logs=tr('{0} 个文件有变更，路径、版本和文件体积检查通过。',diff.length)
  if(!steps.length)return result(true,0,null,logs+tr('\n未运行程序测试。只验证了文件约束和独立复核意见。'))
  if(steps.length>12)throw new RunError(tr('测试目录过多，请缩小任务范围，或把测试集中在少数目录'),false)
  const tmp=tempDir()
  try {
    for(const [path,sha] of Object.entries(room.files)){
      const target=join(tmp.dir,path)
      mkdirSync(dirname(target),{recursive:true,mode:0o700})
      writeFileSync(target,store.read(room.id,sha),{flag:'wx',mode:0o600})
    }
    let tests=0
    for(const step of steps){
      const time=Math.min(exec.timeout,60_000)-(Date.now()-at)
      if(time<1)throw new RunError(tr('验收总时间超过上限'))
      const p=await execute({...exec,timeout:time,file:'/usr/bin/prlimit',args:box(tmp.dir,step.args),cwd:tmp.dir,env:{PATH:'/usr/bin:/bin'},maxOutput:1024*1024})
      if(/(?:^|\n)(?:bwrap|prlimit):/i.test(p.err))throw new RunError(tr('当前主机无法开启隔离测试环境，已停止执行。请检查 bubblewrap 和 prlimit。'),false)
      const log=p.out+'\n'+p.err.replace(/^HELIU_(?:PASS \d+|CASE \[.*\])$/gm,'')
      logs+='\n['+step.name+']\n'+log.trim().slice(-4500)
      // unittest's testsRun includes skips, errors, failures and expected failures.
      // Use the runner's success count only, just as the Node reporter does.
      const match=[...p.err.matchAll(/^HELIU_PASS (\d+)\s*$/gm)].at(-1)
      const count=match&&Number.isSafeInteger(Number(match[1]))?Number(match[1]):0
      tests+=count
      // Labels support navigation, never the success/failure verdict. No test
      // name or arbitrary output is copied into durable evidence metadata.
      let left=count
      for(const match of p.err.matchAll(/^HELIU_CASE (\[.*\])$/gm)){
        if(left<=0)break
        try{
          const [id,path]=JSON.parse(match[1])
          if(typeof id!=='string'||typeof path!=='string'||!Object.hasOwn(room.files,path)||
            !(step.type==='node'?nodeTest:pyTest).test(path)||!room.requirements?.some(q=>q.id===id&&q.method==='test'))continue
          const old=cases.find(v=>v.id===id&&v.path===path)
          if(old)old.count++
          else if(cases.length<128)cases.push({id,path,count:1})
          left--
        }catch{/* An incomplete result is not evidence. */}
      }
      if(p.code!==0||!count){
        if(p.code===0)logs+=tr('\n没有实际通过的用例，不能以空测试集通过验收。')
        return result(false,tests,p.code,logs)
      }
    }
    return result(true,tests,0,logs)
  }finally {tmp.clean()}
}
