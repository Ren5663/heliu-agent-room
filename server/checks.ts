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
export default async function* counts(events) {
  let total=0
  for await(const {type,data} of events) {
    if(type==='test:summary'&&data.entryFile)total+=data.counts.passed
  }
  yield 'HELIU_PASS '+total+'\\n'
}`).toString('base64')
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
      if(members.length)commands.push({name:'Python · '+folder,type:'python',args:['/usr/bin/python3','-B','-s','-E','-c',
        'import unittest,sys,os\\nbase=sys.argv[1]\\nsys.path.insert(0,base)\\nsuite=unittest.defaultTestLoader.loadTestsFromNames(sys.argv[2:])\\nr=unittest.TextTestRunner(verbosity=2).run(suite)\\nsys.exit(0 if r.wasSuccessful() else 1)'.replaceAll('\\n','\n'),folder,...members.map(p=>p.split('/').pop()!.slice(0,-3))]})
      else commands.push({name:'Python',type:'python',args:['/usr/bin/python3','-B','-s','-E','-m','unittest','discover']})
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
  const name=steps.length?[...new Set(steps.map(s=>s.type==='node'?'Node.js':'Python'))].join(' + '):'静态检查'
  function result(passed:boolean,tests:number,exit:number|null,log:string):CheckResult{
    return {mode,name,at,duration:Date.now()-at,passed,tests,exit,log:redact(log).slice(-6500),revision:room.fileRevision}
  }
  if(!diff.length||!Object.keys(room.files).length)return result(false,0,null,'没有可交付的变更，请提供符合任务要求的文件。')
  if(mode==='auto'){
    const previous=suites(room.original,mode)
    const names=room.checks.map(c=>c.name)
    for(const [type,label] of [['node','Node.js'],['python','Python']] as const) {
      const needed=previous.some(s=>s.type===type)||names.some(n=>n.includes(label))
      if(needed&&!steps.some(s=>s.type===type))return {...result(false,0,null,'缺少原有的 '+label+' 测试套件。请恢复测试后再验收。'),name:label}
    }
  }
  let logs=`${diff.length} 个文件有变更，路径、版本和文件体积检查通过。`
  if(!steps.length)return result(true,0,null,logs+'\n未执行程序测试。本次只验证文件约束与独立复核意见。')
  if(steps.length>12)throw new RunError('测试目录过多，请缩小任务范围，或将测试集中到少数目录',false)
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
      if(time<1)throw new RunError('验收总时间超过上限')
      const p=await execute({...exec,timeout:time,file:'/usr/bin/prlimit',args:box(tmp.dir,step.args),cwd:tmp.dir,env:{PATH:'/usr/bin:/bin'},maxOutput:1024*1024})
      if(/(?:^|\n)(?:bwrap|prlimit):/i.test(p.err))throw new RunError('当前主机无法开启隔离测试环境，已停止执行。请检查 bubblewrap 与 prlimit。',false)
      const log=p.out+'\n'+p.err.replace(/^HELIU_PASS \d+\s*$/gm,'')
      logs+='\n['+step.name+']\n'+log.trim().slice(-4500)
      const match=step.type==='node'?[...p.err.matchAll(/^HELIU_PASS (\d+)\s*$/gm)].at(-1):[...p.err.matchAll(/^Ran (\d+) tests? in /gm)].at(-1)
      const count=Number(match?.[1]||0)
      const skipped=step.type==='python'?Number(log.match(/^OK \(.*skipped=(\d+)/m)?.[1]||0):0
      tests+=Math.max(0,count-skipped)
      if(p.code!==0||count<=skipped){
        if(p.code===0)logs+='\n没有实际通过的用例，不能以空测试集通过验收。'
        return result(false,tests,p.code,logs)
      }
    }
    return result(true,tests,0,logs)
  }finally {tmp.clean()}
}
