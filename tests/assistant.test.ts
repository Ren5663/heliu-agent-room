import {test} from 'node:test'
import type {TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {setTimeout as wait} from 'node:timers/promises'
import {join} from 'node:path'
import {existsSync,mkdirSync,renameSync,symlinkSync,statSync,readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {Engine} from '../server/engine.ts'
import type {EngineConfig} from '../server/engine.ts'
import {Store} from '../server/store.ts'
import {tempDir} from '../server/process.ts'
import {feed} from '../server/conversation.ts'
import {report,reportTime} from '../server/export.ts'
import {backup,restore} from '../server/maintenance.ts'
import {catalogInfo} from './model-fixture.ts'
import {chooseLeader,requestedSessions,sessions,readProfile} from '../server/dispatch.ts'
import {roomDirectory} from '../server/workspace.ts'
import {info,until,testService} from './support.ts'
import {mergeFeed,workPath} from '../shared/assistant.ts'
import {allowedRoute} from '../shared/bridge.ts'
import {teamDefault} from '../shared/types.ts'
import type {Run,Room} from '../shared/types.ts'

const intake={action:'dispatch',message:'整理说明和示例。',title:'编写手册',space:'文档计划',leader:'a2',category:'core'}
function turn(r:Room,run:Run){
  if(run.kind==='draft')return {message:'只委派一个会话',route:'single',tasks:[{
    id:'T1',owner:'a1',title:'写说明',category:'core',brief:'完成内容',reason:'熟悉项目',acceptance:'说明完整',paths:['README.md'],deps:[]
  }]}
  if(run.kind==='work')return {action:'submit',message:'已提交',edits:[{path:'README.md',op:'write',content:'使用方法 '+r.cycle}]}
  if(run.kind==='report')return {message:'说明在 README.md 第 '+r.cycle+' 版。'}
  if(run.kind==='triage')return {message:'确认补充',action:'apply'}
  return {message:'已逐项检查',decision:'pass'}
}
function fixture(t:TestContext,extra:EngineConfig={}){
  const dir=tempDir(),s=new Store(dir.dir)
  const calls:Run[]=[]
  const e=new Engine(s,{backoff:2,concurrency:3,sandbox:false,capabilities:()=>info.cli,
    intake:async()=>({data:intake}),invoke:async(call,r,run)=>{
      calls.push(run)
      await wait(2)
      return {data:turn(r,run),thread:call.session?.thread??randomUUID()}
    },...extra})
  t.after(async()=>{await e.shutdown();s.close();dir.clean()})
  return {e,s,calls}
}
async function eventually(test:()=>boolean){
  const end=Date.now()+4500
  while(!test()){if(Date.now()>end)throw new Error('等待助理超时');await wait(5)}
}
test('直接派活，助理接待、负责人先分派、另一会话复核、负责人汇报，助理按真实证据交付一次',async t=>{
  const {e,s,calls}=fixture(t)
  const request=e.assistant({op:'send',body:'用三个 Codex 会话编写手册'})
  assert.equal(feed(s).pending[0].id,request.id)
  await eventually(()=>s.list().length===1)
  const r=await until(s,s.list()[0].id,r=>r.status!=='running')
  assert.equal(r.status,'finished',r.gate?.reason)
  assert.equal(r.leader,'a1')
  assert.deepEqual(r.team.map(m=>m.provider),['codex','codex','codex'])
  assert.equal(new Set(r.team.map(m=>m.name)).size,3)
  assert.deepEqual(calls.map(u=>u.kind),['draft','work','review','audit','report'])
  assert.equal(calls[0].actor,r.leader)
  assert.equal(calls.at(-1)?.actor,r.leader)
  assert.notEqual(calls[1].actor,calls[2].actor)
  const entries=Object.values(r.sessions)
  assert.equal(new Set(entries.map(v=>v.external)).size,entries.length)
  assert(entries.length>=2)
  const a=r.assistant!
  assert(a.report&&a.audit)
  assert.equal(a.space.name,'文档计划')
  const document=report(s,r)
  assert.equal(reportTime(Date.UTC(2026,0,2,3,4,5,123)),'2026-01-02 03:04:05')
  assert.match(document,/项目 · 文档计划/)
  assert.match(document,/向你的助理汇报 · \d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC/)
  assert.doesNotMatch(document,/\d{4}-\d\d-\d\dT\d\d:/)
  assert(!document.includes(s.dir)&&!document.includes(a.space.id))
  for(const v of entries)assert(statSync(join(s.dir,workPath(a.space,r.id),'sessions',v.id)).isDirectory())
  assert.match(a.report.directory!,/^delivery-1-[a-zA-Z0-9]+$/)
  const copy=join(roomDirectory(s.dir,r),a.report.directory!,'README.md')
  assert.equal(readFileSync(copy,'utf8'),s.read(r.id,r.files['README.md']))
  if(process.platform!=='win32')assert.equal(statSync(copy).mode&0o777,0o600)
  assert.equal(s.history(r.id).at(-1)?.to,'assistant')
  assert.equal(s.history(r.id).at(-1)?.actor,r.leader)
  const {messages,pending}=feed(s)
  assert(!pending.length)
  assert.deepEqual(messages.map(m=>m.kind),['request','dispatch','plan','delivery'])
  assert.match(messages.at(-1)!.body,/未运行程序测试/)
  assert.equal(messages.at(-1)!.delivery?.report,r.conclusion)
  assert.equal(messages.at(-1)!.delivery?.changes,1)
  assert(!JSON.stringify(messages).includes(s.dir))
  const n=calls.length
  e.assistant({op:'send',body:'现在任务进度怎么样了？'})
  assert.equal(calls.length,n)
  assert.match(feed(s).messages.at(-1)!.body,/100%/)
  e.assistant({op:'follow',room:r.id,cycle:1,kind:'question',body:'文档在哪里？'})
  await until(s,r.id,v=>v.status==='finished')
  assert.equal(feed(s).messages.filter(m=>m.kind==='delivery').length,1)
  assert.match(feed(s).messages.at(-1)!.body,/确认补充/)
})
test('会话数量识别、能力匹配与用户明确指定的负责人优先',()=>{
  assert.deepEqual(requestedSessions('请开两个 codex 会话'),['codex','codex'])
  assert.equal(requestedSessions('Codex × 6')!.length,6)
  assert.deepEqual(requestedSessions('用 2 个 Codex 和 1 个 Claude Code 会话'),['codex','codex','claude'])
  assert.deepEqual(requestedSessions('全部使用 Antigravity'),['antigravity','antigravity'])
  assert.throws(()=>requestedSessions('创建七个 Codex 会话'))
  assert.deepEqual(requestedSessions('多个相同的 Codex 会话'),['codex','codex'])
  assert.deepEqual(requestedSessions('新建一个 Codex 和一个 Claude Code'),['codex','claude'])
  assert.deepEqual(requestedSessions('请用三个独立的 Codex 会话'),Array(3).fill('codex'))
  assert.deepEqual(requestedSessions('Use three separate Antigravity sessions.'),Array(3).fill('antigravity'))
  assert.deepEqual(requestedSessions('Claude Code 4 个会话'),Array(4).fill('claude'))
  assert.equal(requestedSessions('请对比 1.2 Codex 和 Antigravity 的发布说明'),undefined)
  assert.equal(requestedSessions('写一个 Codex 会话管理器'),undefined)
  assert.equal(chooseLeader(teamDefault,'ui','a1'),'a2')
  assert.equal(chooseLeader(teamDefault,'core','a2'),'a1')
  assert.equal(chooseLeader(teamDefault,'core','a1','a2'),'a2')
})
test('显式组队支持六个相同会话，独立空间复用不带入其他群的上下文',async t=>{
  const {e,s}=fixture(t)
  const team=sessions(Array(6).fill('codex'))
  const {id}=e.assistant({op:'create',goal:'第一份',team,leader:'a6',files:[{path:'private.md',content:'private-one'}]})
  const r=await until(s,id,v=>v.status==='finished')
  assert.equal(r.leader,'a6')
  const second=e.assistant({op:'create',goal:'另一个任务',team,space:r.assistant!.space.id})
  const other=await until(s,second.id,v=>v.status==='finished')
  assert.deepEqual(other.assistant!.space,r.assistant!.space)
  assert.notEqual(roomDirectory(s.dir,r),roomDirectory(s.dir,other))
  assert.equal(other.files['private.md'],undefined)
  assert.throws(()=>s.read(other.id,r.files['private.md']))
  assert.throws(()=>e.assistant({op:'create',goal:'无效引用',space:randomUUID()}))
  assert.throws(()=>e.assistant({op:'send',body:'测试',provider:'claude'}),/安装并登录 Claude Code CLI/)
  assert.throws(()=>e.assistant({op:'send',body:'测试',count:10,provider:'codex'}))
  assert.throws(()=>e.assistant({op:'follow',room:id,cycle:2,kind:'next',body:'已经过期'}),/任务已切换/)
})
test('交付前补充需求，忽略过期报告；自动队列在每期汇报入库后才开始',async t=>{
  let first=true
  const {e,s}=fixture(t,{invoke:async(_call,r,j)=>{
    if(j.kind==='report'&&first){
      first=false
      e.assistant({op:'follow',room:r.id,kind:'question',cycle:1,body:'还需核对么？'})
      return {data:{message:'过期报告'}}
    }
    return {data:turn(r,j)}
  }})
  const {id}=e.assistant({op:'create',goal:'第一期'})
  e.control(id,{op:'queue',action:'add',body:'第二期',auto:true})
  const r=await until(s,id,r=>r.status!=='running')
  assert.equal(r.status,'finished',r.gate?.reason)
  assert.equal(r.cycle,2)
  assert.equal(s.past(id,1).assistant?.report?.message,'说明在 README.md 第 1 版。')
  const messages=feed(s).messages
  assert.deepEqual(messages.filter(m=>m.kind==='delivery').map(m=>m.cycle),[1,2])
  assert(!JSON.stringify(messages).includes('过期报告'))
  assert(messages.findIndex(m=>m.kind==='delivery')<messages.findIndex(m=>m.cycle===2))
})
test('直接聊天和针对性澄清不会误开协作空间，只有所回复的消息进入上下文',async t=>{
  const prompts:string[]=[]
  const {e,s}=fixture(t,{intake:async c=>{
    prompts.push(c.prompt)
    return {data:prompts.length===3?intake:{action:'reply',message:'请说明范围'}}
  }})
  e.assistant({op:'send',body:'单独的问题甲'})
  await eventually(()=>!feed(s).pending.length)
  e.assistant({op:'send',body:'为项目乙写文档'})
  await eventually(()=>!feed(s).pending.length)
  assert(!s.list().length)
  const m=feed(s).messages.at(-1)!
  e.assistant({op:'send',body:'写安装说明',parent:m.seq})
  await eventually(()=>!!s.list().length)
  assert(prompts[2].includes('为项目乙写文档')&&!prompts[2].includes('单独的问题甲'))
  assert.equal(s.get(s.list()[0].id).goal,'为项目乙写文档\n写安装说明')
  assert.throws(()=>e.assistant({op:'send',body:'继续',parent:m.seq-1}))
})
test('助理失败等待手动重试，撤回后迟到的输出不得创建协作空间，助理与协作空间共享并发上限',async t=>{
  let tries=0,active=0,max=0
  const {e,s}=fixture(t,{concurrency:1,intake:async()=>{
    max=Math.max(++active,max);await wait(12);active--
    if(!tries++)throw new Error('模拟登录失效')
    return {data:intake}
  },invoke:async(_c,r,j)=>{max=Math.max(++active,max);await wait(5);active--;return {data:turn(r,j)}}})
  const req=e.assistant({op:'send',body:'第一份'})
  await eventually(()=>feed(s).pending.some(p=>p.state==='failed'))
  assert.match(feed(s).pending[0].reason!,/登录失效/)
  e.assistant({op:'retry',id:req.id})
  assert.throws(()=>e.assistant({op:'retry',id:req.id}))
  await eventually(()=>feed(s).pending.some(p=>p.state==='planning'))
  e.assistant({op:'cancel',id:req.id})
  assert.throws(()=>e.assistant({op:'retry',id:req.id}))
  e.assistant({op:'send',body:'第二份'})
  e.assistant({op:'send',body:'第三份'})
  await eventually(()=>s.list().filter(r=>r.status==='finished').length===2)
  assert.equal(s.list().length,2)
  assert.equal(max,1)
})
test('备份只有对话与已暂停请求，恢复不自动开房或调用 CLI，实时分页不会丢消息',async t=>{
  const {s,e}=fixture(t)
  for(let i=0;i<8;i++)e.assistant({op:'progress'})
  const latest=feed(s,0,4)
  const oldest=feed(s,-latest.messages[0].seq,12)
  const merged=mergeFeed(latest,oldest,-latest.messages[0].seq)
  assert.equal(merged.messages.length,16)
  assert(!merged.earlier&&latest.earlier)
  const req=e.assistant({op:'send',body:'尚未开始的任务'})
  const fresh=mergeFeed(merged,feed(s,16),16)
  assert.equal(fresh.pending[0].id,req.id)
  assert.equal(fresh.messages.at(-1)?.body,'尚未开始的任务')
  const file=join(s.dir,'out.sqlite'),dest=join(s.dir,'restore')
  backup(s.dir,file)
  restore(dest,file)
  const db=new Store(dest)
  try{assert.equal(feed(db).pending[0].state,'failed');assert.equal(feed(db).messages.length,17)}finally{db.close()}
})
test('目录只接受服务端 UUID，拒绝替换过的目录或会话标识',t=>{
  const {s,e}=fixture(t)
  const {id}=e.assistant({op:'create',goal:'目录检查',spaceName:'../../outside'})
  const r=s.get(id)
  assert(existsSync(join(s.dir,workPath(r.assistant!.space,id))))
  assert.throws(()=>roomDirectory(s.dir,{...r,id:'../untrusted'}))
  if(process.platform!=='win32'){
    const base=join(s.dir,'workspaces'),outside=join(s.dir,'outside')
    mkdirSync(outside,{mode:0o700})
    renameSync(base,join(s.dir,'earlier'))
    symlinkSync(outside,base)
    assert.throws(()=>e.assistant({op:'create',goal:'不可用'}),/无法建立私有工作目录/)
    assert.equal(s.list().length,1)
    assert.throws(()=>roomDirectory(s.dir,r))
    assert.equal(existsSync(join(outside,r.assistant!.space.id)),false)
  }
})
test('同引擎返回重复外部会话号会停止，不能覆盖另一个成员的会话',async t=>{
  const duplicate=randomUUID()
  const {s,e}=fixture(t,{invoke:async(_c,r,j)=>({data:turn(r,j),thread:duplicate})})
  const {id}=e.assistant({op:'create',goal:'检查会话',provider:'codex'})
  const room=await until(s,id,r=>r.status==='waiting')
  assert.match(room.gate!.reason,/重复或不匹配/)
  assert.equal(Object.values(room.sessions).filter(v=>v.external===duplicate).length,1)
  assert(!feed(s).messages.some(m=>m.kind==='delivery'))
})
test('私聊需要控制权限，重发同一网络请求只产生一条需求；各端仅允许固定的助理 API',async t=>{
  const srv=await testService()
  t.after(()=>srv.cleanup())
  const {master}=JSON.parse(readFileSync(join(srv.dir,'control.json'),'utf8'))
  const req=(path:string,auth:string,data?:object,key=randomUUID())=>fetch(srv.base+'/api/'+path,{method:data?'POST':'GET',
    headers:{authorization:'Bearer '+auth,'content-type':'application/json','idempotency-key':key},body:data?JSON.stringify(data):undefined})
  const {ticket}=await (await req('link',master,{viewer:true})).json()
  const {key}=await (await req('session','',{ticket,name:'观察'})).json()
  assert.equal((await req('assistant',key)).status,403)
  assert.equal((await req('assistant',key,{op:'progress'})).status,403)
  assert.equal((await req('assistant','fake')).status,401)
  const uuid=randomUUID()
  for(let i=0;i<2;i++)assert.equal((await req('assistant',master,{op:'send',body:'开一个项目'},uuid)).status,200)
  assert.equal((await req('assistant',master,{op:'send',body:'换一个项目'},uuid)).status,409)
  const data=await (await req('assistant',master)).json()
  assert.equal(data.messages.length,1)
  assert.equal(data.pending.length,1)
  assert(!JSON.stringify(data).includes(master))
  assert.equal((await req('assistant?after=-1',master)).status,400)
  assert(allowedRoute('assistant',true)&&allowedRoute('assistant?before=42',false))
  for(const path of ['assistant?after=x','assistant?before=1&path=etc','assistant/../info','assistant?after=55\n']){
    assert(!allowedRoute(path,true)&&!allowedRoute(path,false))
  }
})
test('自动组队只在已允许的会话池内调整人数，预设与明确人数不可覆盖',async t=>{
  const {e,s}=fixture(t,{intake:async()=>({data:{...intake,seats:'4',provider:'claude',leader:'a6'}})})
  e.assistant({op:'send',body:'较复杂的多个交付项'})
  await eventually(()=>s.list().length===1)
  const r=s.get(s.list()[0].id)
  assert.equal(r.team.length,4)
  assert.deepEqual(r.team.map(m=>m.provider),['codex','antigravity','codex','antigravity'])
  assert.equal(r.leader,'a1')
  e.assistant({op:'send',body:'明确人数',provider:'codex',count:3})
  await eventually(()=>s.list().length===2)
  const exact=s.get(s.list().find(x=>x.id!==r.id)!.id)
  assert.deepEqual(exact.team.map(m=>m.provider),['codex','codex','codex'])
})
test('确认分工需要当前期、当前版本和对应的计划决策，不能代替其他决策',async t=>{
  const {e,s}=fixture(t)
  const {id}=e.assistant({op:'create',goal:'请先看计划',options:{askPlan:true}})
  const r=await until(s,id,x=>x.status==='waiting')
  const cmd={op:'approve',room:id,gate:r.gate!.id,rev:r.rev,cycle:r.cycle}
  assert.throws(()=>e.assistant({...cmd,gate:randomUUID()}),/分工有变化/)
  e.control(id,{op:'assign',task:'T1',to:'a2'})
  assert.throws(()=>e.assistant(cmd),/分工有变化/)
  assert.equal(s.get(id).status,'waiting')
  e.assistant({...cmd,rev:s.get(id).rev})
  assert.throws(()=>e.assistant({...cmd,rev:s.get(id).rev}),/分工有变化/)
  assert.equal((await until(s,id,v=>v.status==='finished')).cards[0].owner,'a2')
})
test('只有 Claude Code 登录时也能自动组建独立的两个会话',async t=>{
  const {e,s}=fixture(t,{capabilities:()=>({claude:info.cli.codex,codex:info.cli.claude,antigravity:info.cli.claude})})
  e.assistant({op:'send',body:'写一份操作说明'})
  await eventually(()=>s.list().length===1)
  const r=await until(s,s.list()[0].id,x=>x.status==='finished')
  assert.deepEqual(r.team.map(m=>m.provider),['claude','claude'])
  assert.equal(new Set(r.team.map(m=>m.name)).size,2)
})

test('离线演示也通过助理派工和交付，不依赖登录，不调用真实模型',async t=>{
  const {e,s,calls}=fixture(t,{demoMs:2,capabilities:()=>({} as typeof info.cli),
    intake:async()=>{throw new Error('演示不能调用助理模型')}})
  const {id}=e.assistant({op:'demo',body:'不会冒充用户发言'})
  const r=await until(s,id,r=>r.status!=='running')
  assert.equal(r.status,'finished',r.gate?.reason)
  assert.equal(calls.length,0)
  const messages=feed(s).messages
  assert.equal(messages[0].body,'体验离线协作演示')
  assert.match(messages[1].body,/固定演示脚本/)
  assert.equal(messages.at(-1)?.kind,'delivery')
  assert.equal(messages.at(-1)?.delivery?.count,3)
  assert.match(r.assistant!.report!.message,/演示已完成/)
  assert.throws(()=>e.assistant({op:'follow',room:r.id,cycle:1,kind:'question',body:'自定义'}))
})

test('助理偏好按主机同步，旧版本不得改写，团队与接待模型互不干扰',async t=>{
  const {e,s}=fixture(t,{capabilities:()=>catalogInfo().cli})
  const model={provider:'antigravity',model:'gemini-4-neon',effort:'medium'}
  const result=e.assistant({op:'profile',rev:0,model:{...model,prompt:'不要保存',session:'test'}})
  assert.equal(result.rev,1)
  assert.deepEqual(readProfile(s),{rev:1,model})
  assert.throws(()=>e.assistant({op:'profile',rev:0,model:null}),/另一台设备更改了助理设置/)
  assert.throws(()=>e.assistant({op:'profile',rev:1,model:{...model,effort:'ultra'}}),/你的助理 · 这个模型不支持 ultra 档/)
  assert.throws(()=>e.assistant({op:'send',profileRev:0,body:'不该转发'}),/助理设置已更改/)
  e.assistant({op:'send',profileRev:1,body:'请开三个 Codex 会话'})
  e.assistant({op:'profile',rev:1,model:null})
  assert.equal(readProfile(s).model,undefined)
  await eventually(()=>s.list().length===1)
  const r=await until(s,s.list()[0].id,v=>v.status==='finished')
  assert.deepEqual(r.assistant?.planner,model)
  assert(r.team.length===3&&r.team.every(m=>m.provider==='codex'&&!m.model))
  assert(!JSON.stringify(feed(s)).includes('不要保存'))
  e.assistant({op:'send',profileRev:2,body:'仅用 Codex'})
  assert.equal(feed(s).pending[0].planner.provider,'codex')
})
