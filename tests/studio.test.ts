import {test} from 'node:test'
import assert from 'node:assert/strict'
import {setTimeout as wait} from 'node:timers/promises'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {service,answer,item,waitFor} from './studio-fixture.ts'
import {until,info,testService} from './support.ts'
import {DuplicateRequest} from '../server/duplicates.ts'
import {dashboard,study} from '../server/studio.ts'
import {memories} from '../server/rules.ts'
import {create} from '../server/flow.ts'
import {dailyBrief,tickWorkflows,workflows,changeWorkflow} from '../server/workflows.ts'
import {feed} from '../server/conversation.ts'
import {backup,restore} from '../server/maintenance.ts'
import {decode} from '../server/cli.ts'
import {routeRules,unavailable,refreshLogins,markUnavailable,capacityFor} from '../server/routing.ts'
import {find} from '../server/find.ts'
import {RunError} from '../server/process.ts'
import {forecast} from '../shared/progress.ts'
import {Store} from '../server/store.ts'
import {library} from '../server/library.ts'
import type {Aside} from '../shared/studio.ts'

test('已派工、接待中和后续队列均可查重，允许独立对比，不把另一平台误并',async t=>{
  const {s,e,start}=service(t)
  const request={op:'send',body:'帮我给这个项目增加自动更新功能',guard:true}
  const first=e.assistant(request)
  assert.throws(()=>e.assistant({...request,body:'把 GitHub 新版本检测和升级提醒做一下'}),e=>e instanceof DuplicateRequest&&e.matches[0].id===first.id)
  const id=start({goal:'安卓界面设计'})
  assert.throws(()=>start({goal:'安卓界面设计',guard:true,files:[{path:'draft.md',content:'修改意见'}]}),/相似任务/)
  const other=start({goal:'苹果界面设计',guard:true})
  assert.notEqual(other,id)
  e.control(id,{op:'queue',action:'add',body:'写独立说明'})
  assert.throws(()=>e.assistant({...request,body:'写独立说明'}),DuplicateRequest)
  assert.notEqual(start({goal:'安卓界面设计',guard:false}),id)
  await waitFor(()=>!feed(s).pending.length)
  const dispatched=s.list().find(a=>a.title==='起草文档')!
  const done=await until(s,dispatched.id,r=>r.status==='finished')
  assert.equal(done.requirements?.[0].method,'manual')
  assert.deepEqual(done.requirements![0].tasks,['T1'])
})
test('只将经确认且在有效范围内的约定交给指定项目，撤回与过期即时生效',async t=>{
  const {s,start,edit,calls}=service(t)
  const id=start({goal:'以后都要使用无衬线字体'})
  const original=s.get(id)
  const rule=dashboard(s).rules[0]
  assert.ok(rule.suggested)
  assert.deepEqual(memories(s,original),[])
  edit({op:'rule',action:'save',...rule})
  assert.equal(memories(s,original).length,1)
  assert.throws(()=>edit({op:'rule',action:'save',...rule}),/更新/)
  assert.throws(()=>edit({op:'rule',scope:'personal',body:'密码=不可持久化'}))
  const separate=s.get(start({goal:'另一个空间'}))
  assert.deepEqual(memories(s,separate),[])
  const other=start({space:rule.space,goal:'同一工作空间内的任务'})
  await until(s,other,r=>r.status==='finished')
  assert(calls.some(c=>c.prompt.includes('同一工作空间内的任务')&&c.prompt.includes('无衬线字体')))
  edit({op:'rule',action:'remove',id:rule.id,rev:2})
  assert.deepEqual(memories(s,original),[])
})
test('简报根据有效结果生成，可跨端标记，搜索正文与版本，断线补收不重新执行',async t=>{
  const {s,edit,start,calls,e}=service(t)
  const id=start()
  const r=await until(s,id,v=>v.status==='finished')
  const entry=dashboard(s)
  assert.equal(entry.brief.items[0].kind,'delivery')
  edit({op:'readBrief',cursor:entry.brief.cursor})
  assert.equal(dashboard(s).brief.items.length,0)
  const ack={op:'acknowledge',room:id,cycle:1,revision:r.fileRevision}
  const count=calls.length
  assert.ok(Reflect.get(edit(ack),'existing'))
  s.db.prepare("DELETE FROM conversation WHERE body->>'$.kind'='delivery'").run()
  edit(ack);edit(ack)
  assert.equal(feed(s).messages.filter(m=>m.kind==='delivery').length,1)
  assert.equal(calls.length,count)
  assert(find(s,{query:'第二行',filter:'file'}).hits.some(h=>h.hash===r.files['manual.md']))
  assert.equal(find(s,{query:'第二行'},()=>false).hits.length,0)
  assert(find(s,{query:'确认',filter:'message'}).hits.some(h=>h.seq))
  assert(study(s,{op:'detail',room:id}))
  e.assistant({op:'send',body:'早报'})
  const next=feed(s).messages.length
  edit({op:'alerts',...entry.alerts,zone:'UTC',quiet:false,daily:true,start:'00:00'})
  dailyBrief(s);dailyBrief(s)
  assert.equal(feed(s).messages.length,next+1)
  assert.equal(calls.length,count)
})

test('流程模板只继承人员，变量按次替换；按时一次，错过不补，恢复不携带预算授权',async t=>{
  const {s,e,start,edit,temp}=service(t)
  const id=start({goal:'不能写入模板的私有正文'})
  const w=edit({op:'workflow',action:'save',room:id,name:'发版检查',goal:'为 {{平台}} 检查项目',checklist:'逐项核对'}) as any
  assert.deepEqual(w.variables,['平台'])
  assert(!JSON.stringify(w).includes('不能写入模板'))
  const today=new Date().toISOString().slice(0,10)
  const now=new Date(today+'T09:00:00Z').getTime()
  s.atomic(()=>changeWorkflowAt())
  function changeWorkflowAt(){
    return changeWorkflow(e,{op:'workflow',action:'schedule',id:w.id,rev:w.rev,confirm:true,zone:'UTC',time:'09:01',every:'daily',values:{平台:'Android'}},now)
  }
  tickWorkflows(e,now+60000)
  tickWorkflows(e,now+61000)
  const saved=workflows(s)[0]
  assert.equal(saved.runs?.length,1)
  assert.match(s.get(saved.lastRoom!).goal,/Android/)
  tickWorkflows(e,now+86400000+150000)
  assert.equal(s.list().length,2)
  assert.equal(workflows(s)[0].missed,1)
  const dest=join(temp.dir,'safe.backup')
  backup(temp.dir,dest)
  const copy=join(temp.dir,'other')
  restore(copy,dest)
  const other=new Store(copy)
  try{assert(!workflows(other)[0].schedule)}finally{other.close()}
})
test('旁问只读独立答复，不污染群聊，用户圈选的多条批注只触发一期',async t=>{
  const {s,edit,start}=service(t)
  const id=start()
  const orig=await until(s,id,r=>r.status==='finished')
  const last=s.history(id).length
  edit({op:'aside',room:id,cycle:1,actor:'a1',question:'为什么采用这个格式？',replyTo:s.history(id).at(-1)?.seq})
  await waitFor(()=>library<Aside>(s,'aside').list()[0].state==='answered')
  assert.equal(s.history(id).length,last)
  assert.deepEqual(s.get(id).files,orig.files)
  const marks=[{kind:'text',path:'manual.md',hash:orig.files['manual.md'],line:1,end:1,text:'缩短标题'},
    {kind:'image',path:'mobile.png',hash:'a'.repeat(64),text:'调整按钮',area:{x:10,y:12,w:210,h:5}},
    {kind:'pdf',path:'manual.pdf',hash:'b'.repeat(64),text:'调整目录',page:4}]
  const cmd={op:'annotate',cycle:1,room:id,confirmNext:true,marks}
  assert.throws(()=>edit({...cmd,marks:[{...marks[0],hash:'c'.repeat(64)}]}),/原文有变化/)
  edit(cmd)
  assert.throws(()=>edit(cmd),/任务有变化/)
  const next=await until(s,id,r=>r.status==='finished')
  assert.equal(next.cycle,2)
  assert.match(next.goal,/调整目录/)
  assert.match(next.goal,/截图区域/)
})

test('额度共享后等待，只有用户许可的备用模型接收工作，登录失效走单独的恢复路径',async t=>{
  const used:string[]=[]
  const {e,s,edit,start}=service(t,{invoke:async(input,r,j)=>{
    used.push(input.agent.provider)
    if(input.agent.provider==='codex')throw new RunError('限流',false,'quota')
    return {data:answer(r,j)}
  }})
  const plan=routeRules(s)
  const data={op:'routes',...plan,routes:{...plan.routes,codex:{group:'codex',limit:1,backup:{provider:'antigravity'}}}}
  assert.throws(()=>edit(data),/明确允许/)
  edit({...data,authorize:true})
  const id=start()
  const r=await until(s,id,x=>x.status==='finished')
  assert.equal(used.filter(x=>x==='codex').length,1)
  assert.ok(r.handoffs?.some(h=>h.to.includes('antigravity')))
  assert.equal(unavailable(s)[0].reason,'quota')
  assert.ok(!e.running.size||e.running.size<=1)
})
test('共享额度组限制可并行的工作数量，不会因为同一个 CLI 开多个会话重复占用',async t=>{
  let concurrent=0,peak=0
  const {edit,start,s}=service(t,{invoke:async(input,r,j)=>{
    peak=Math.max(peak,++concurrent)
    try{await wait(11,null,{signal:input.signal});return {data:answer(r,j)}}finally{concurrent--}
  }})
  const plan=routeRules(s)
  edit({op:'routes',...plan,routes:{...plan.routes,codex:{limit:1,group:'共用'}}})
  const ids=[start(),start(),start()]
  await Promise.all(ids.map(id=>until(s,id,r=>r.status==='finished')))
  assert.equal(peak,1)
})
test('账号失效不会泄漏登录信息或自动改由其他服务处理，检测恢复后可继续',async t=>{
  let fail=true
  const {e,start,s}=service(t,{invoke:async(_,r,j)=>{
    if(fail)throw new RunError('请在主机登录',false,'login')
    return {data:answer(r,j)}
  }})
  const id=start()
  const r=await until(s,id,r=>r.status==='waiting')
  assert.equal(unavailable(s)[0].reason,'login')
  const second= start()
  const paused=await until(s,second,r=>r.status==='waiting')
  assert.equal(paused.turns,0)
  fail=false
  refreshLogins(s,info.cli)
  e.control(id,{op:'resolve',gate:r.gate?.id})
  await until(s,id,r=>r.status==='finished')
})
test('服务商拒绝后，普通登录扫描不会解除暂停，只有本人核实该次提醒才可恢复',async t=>{
  let count=0
  const cli=structuredClone(info.cli)
  const {s,e,start,edit}=service(t,{capabilities:()=>cli,invoke:async(_,r,j)=>{
    if(++count===1)return decode('codex','{"type":"turn.failed","error":{"code":403,"message":"account restricted"}}','',1)
    return {data:answer(r,j)}
  }})
  const id=start()
  const current=await until(s,id,r=>r.status==='waiting')
  refreshLogins(s,cli)
  assert.equal(unavailable(s).length,1,'重新检测登录后仍应暂停')
  const old=unavailable(s)[0].review
  assert(old)
  const again=start()
  await until(s,again,r=>r.status==='waiting')
  assert.equal(count,1)
  s.atomic(()=>markUnavailable(s,'codex','login'))
  refreshLogins(s,cli)
  assert.equal(unavailable(s)[0].review,old,'另一会话的登录错误不能覆盖已知的拒绝')
  s.atomic(()=>markUnavailable(s,'codex','restricted'))
  const review=unavailable(s)[0].review
  assert(review&&review!==old)
  const request={op:'accountReviewed',provider:'codex',review,confirmed:true}
  assert.throws(()=>edit({...request,review:old}),/已变化/)
  assert.throws(()=>edit({...request,provider:'antigravity'}),/已变化/)
  assert.throws(()=>edit({...request,confirmed:false}),/核实/)
  cli.codex.signedIn=false
  assert.throws(()=>edit(request),/授权/)
  cli.codex.signedIn=true
  s.atomic(()=>markUnavailable(s,'antigravity','restricted'))
  edit(request)
  assert.equal(unavailable(s).length,1)
  assert(capacityFor(s,[],cli).route('antigravity').problem)
  assert.equal(s.get(id).status,'waiting')
  assert.equal(s.get(again).status,'waiting')
  assert.equal(count,1)
  e.control(id,{op:'resolve',gate:current.gate?.id})
  await until(s,id,r=>r.status==='finished')
  assert.equal(s.get(again).status,'waiting')
})
test('项目授权只允许指定项目，隐藏文件和个人助手，不能用普通评论给成员派工',async t=>{
  const svc=await testService()
  t.after(()=>svc.cleanup())
  const {readFileSync}=await import('node:fs')
  const {master}=JSON.parse(readFileSync(join(svc.dir,'control.json'),'utf8'))
  const call=(path:string,token:string,data?:unknown)=>fetch(svc.base+'/api/'+path,{method:data?'POST':'GET',
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','Idempotency-Key':randomUUID()},body:data?JSON.stringify(data):undefined})
  function make(name:string){
    const r=create(svc.store,{goal:name,files:[{path:'test.md',content:'hidden'}]},
      {request:randomUUID(),category:'docs',reason:'',space:{id:randomUUID(),name}})
    svc.engine.control(r.id,{op:'pause'})
    return r
  }
  const a=make('第一个'),b=make('另一个')
  const issue=await call('link',master,{scope:{rights:['comment'],spaces:[a.assistant!.space.id],hours:1}})
  assert.equal(issue.status,200)
  const {ticket,restricted}=await issue.json()
  assert.equal(restricted,true)
  const {key}=await (await call('session','',{ticket,name:'只许留言'})).json()
  const list=await (await call('rooms',key)).json()
  assert.equal(list.length,1)
  assert.equal((await call('studio',key)).status,403)
  assert.equal((await call('studio',key,{op:'claim'})).status,403)
  assert.equal((await call('studio',key,{op:'accountReviewed',confirmed:true,provider:'codex'})).status,403)
  assert.equal((await call('studio',key,{op:'alerts',quiet:false})).status,403)
  const search=async(query:string,filter='all')=>(await call('studio',key,{op:'search',query,filter})).json()
  // Warm the host index with content from outside the granted workspace.
  assert((await (await call('studio',master,{op:'search',query:'hidden'})).json()).hits.length>0)
  for(const word of ['另一个','hidden'])assert.deepEqual(await search(word),{hits:[],more:false})
  assert.deepEqual(await search('第一个','assistant'),{hits:[],more:false})
  assert((await search('第一个')).hits.length>0)
  assert.equal((await call('studio',key,{op:'context',assistant:true,room:a.id,seq:1})).status,404)
  assert.equal((await call('studio',key,{op:'context',room:b.id,seq:1})).status,404)
  assert.equal((await call('assistant',key)).status,403)
  assert.equal((await call('rooms/'+b.id,key)).status,404)
  assert.deepEqual((await (await call('rooms/'+a.id,key)).json()).room.files,{})
  assert.equal((await call('rooms/'+a.id+'/file?v='+a.files['test.md'],key)).status,403)
  assert.equal((await call('rooms/'+a.id+'/download?type=json',key)).status,403)
  const path='rooms/'+a.id+'/actions'
  assert.equal((await call(path,key,{op:'resume',cycle:1})).status,403)
  const stream=await call('events',key)
  assert.equal(stream.status,200)
  const reader=stream.body!.getReader()
  const decoder=new TextDecoder()
  assert.match(decoder.decode((await reader.read()).value),/event: ready/)
  const cursor=(await (await call('sync',key)).json()).cursor
  svc.store.update(b.id,tx=>tx.system('其他项目发生变化'))
  const after=(await (await call('sync',key)).json()).cursor
  assert.equal(after,cursor)
  assert.equal((await call(path,key,{op:'comment',body:'注意标题',cycle:1})).status,200)
  const update=decoder.decode((await reader.read()).value)
  assert(!update.includes(b.id))
  assert(update.includes(a.id))
  assert.equal(svc.store.get(a.id).status,'paused')
  assert.equal(svc.store.get(a.id).inbox!.length,0)
  assert((await search('注意标题')).hits.length===1)
  assert.match(svc.store.history(a.id,1)[0].body,/注意标题/)
  assert(svc.store.modelHistory(a.id,1).length===1)
  assert(!svc.store.modelHistory(a.id,70).some(m=>m.body.includes('注意标题')))
  const [device]=await (await call('devices',master)).json()
  const next=(await (await call('sync',key)).json()).cursor
  const waiting=call('sync?cursor='+encodeURIComponent(next),key)
  await wait(25)
  await call('devices',master,{id:device.id})
  svc.store.update(a.id,tx=>tx.system('撤销后内容'))
  assert.equal((await waiting).status,401)
  assert.equal((await reader.read()).done,true)
  assert.equal((await call('rooms/'+a.id+'/file?v='+a.files['test.md'],key)).status,401)
  assert.equal((await call('rooms',key)).status,401)
  assert.equal((await call('studio',key,{op:'search',query:'第一个'})).status,401)
})
test('紧急保护不接纳在途写入，取消等待中的操作后不能覆盖旧文件',async t=>{
  const {s,e,start}=service(t,{invoke:async(input,r,j)=>{
    if(j.kind==='work')await wait(180,null,{signal:input.signal})
    return {data:answer(r,j)}
  }})
  const id=start()
  await until(s,id,r=>r.active.some(j=>j.kind==='work'))
  e.control(id,{op:'protect',path:'manual.md',version:0,cycle:1})
  const blocked=await until(s,id,r=>r.status==='waiting')
  assert.equal(blocked.holds![0].task,'T1')
  await wait(200)
  assert.deepEqual(s.get(id).files,{})
})

test('两端同一提醒仅领取一次，静默和稍后提醒到点后恢复，旧版本不得审批',async t=>{
  const {s,e,start,edit}=service(t)
  const {claimAlert}=await import('../server/focus.ts')
  const id=start({options:{askPlan:true}})
  const r=await until(s,id,r=>r.status==='waiting')
  edit({op:'alerts',rev:0,enabled:true,quiet:true,from:'22:00',to:'08:00',start:'09:00',zone:'UTC'})
  const claim=(now:number)=>s.atomic(()=>claimAlert(s,now).count)
  assert.equal(claim(Date.UTC(2026,11,29,23)),0)
  assert.equal(claim(Date.UTC(2026,11,30,9)),1)
  assert.equal(claim(Date.UTC(2026,11,30,9)),0)
  edit({op:'alerts',rev:1,enabled:true,quiet:false,from:'22:00',to:'08:00',start:'09:00',zone:'UTC'})
  const cmd={op:'readDecision',cycle:1,gate:r.gate!.id,version:0,minutes:30}
  e.control(id,cmd)
  assert.throws(()=>e.control(id,cmd),/决定已更改/)
  assert.equal(claim(Date.now()+29999),0)
  assert.equal(claim(Date.now()+31*60000),1)
  assert.equal(claim(Date.now()+32*60000),0)
  assert.throws(()=>e.control(id,{op:'resolve',rev:r.rev,cycle:1,gate:r.gate!.id}),/变化/)
  const fresh=s.get(id)
  e.control(id,{op:'resolve',rev:fresh.rev,cycle:1,gate:fresh.gate!.id})
  assert.throws(()=>e.control(id,{op:'resolve',rev:fresh.rev,cycle:1,gate:fresh.gate!.id}))
  const finished=await until(s,id,r=>r.status==='finished')
  const seq=finished.receipts!.find(q=>q.stage==='work')!.sequence
  assert(seq)
  assert(JSON.stringify(study(s,{op:'context',seq,room:id})).includes('已写说明'))
})
test('全部路径保护阻断已启动的工作，旧回合忽略取消信号也不能提交',async t=>{
  const {s,e,start}=service(t,{invoke:async(_,r,j)=>{
    if(j.kind==='work')await wait(110)
    return {data:answer(r,j)}
  }})
  const id=start({files:[{path:'manual.md',content:'已有文件'}]})
  const before=await until(s,id,r=>r.active.some(a=>a.kind==='work'))
  const freeze=e.control(id,{op:'protect',cycle:1,path:'*',version:0})
  assert.equal(freeze.status,'paused')
  await wait(170)
  assert.deepEqual(s.get(id).files,before.files)
  assert.throws(()=>e.control(id,{op:'resume'}),/保护/)
  e.control(id,{op:'protect',cycle:1,path:'*',remove:true,confirm:true,version:1})
  e.control(id,{op:'resume'})
  const hold=s.get(id).holds?.[0]
  if(hold)e.control(id,{op:'resolve',gate:hold.id,body:'允许继续'})
  await until(s,id,r=>r.status==='finished')
})

test('索引区分短中文、带符号查询、旧结论和更新的原文，索引不写入主数据库',async t=>{
  const {start,s}=service(t)
  const id=start()
  await until(s,id,r=>r.status==='finished')
  const lookup=(query:string,filter:string='all')=>find(s,{query,filter}).hits
  assert(lookup('文档说明','file').some(h=>h.path==='manual.md'))
  assert(lookup('可用','criterion').some(h=>h.validity==='current'))
  assert(lookup('写一份说明','task').some(h=>h.ref==='T1'))
  assert.equal(lookup('保留空格').length,0)
  s.update(id,tx=>{
    tx.note({kind:'decision',actor:'system',link:'topic',body:'保留空格还是去除？'})
    tx.note({kind:'decision',actor:'user',link:'topic',body:'保留空格，查找 "A-b" OR 文字'})
    tx.note({kind:'decision',actor:'system',link:'other',body:'保留空格的其他问题'})
  })
  const rows=lookup('保留空格','decision')
  assert.equal(rows.length,3)
  assert.equal(rows[0].validity,'current')
  assert.equal(rows.at(-1)?.validity,'superseded')
  assert.equal(lookup('"a-b" OR','message').length,1)
  assert.equal(lookup('保留','message').length,3)
  assert.equal(lookup("Not*' OR 1=1").length,0)
  assert.equal(s.db.prepare("SELECT COUNT(*) n FROM main.sqlite_master WHERE name LIKE 'query_%'").get()?.n,0)
  assert.equal(s.db.prepare("SELECT COUNT(*) n FROM temp.sqlite_master WHERE name='query_docs'").get()?.n,1)
  const r=s.get(id)
  assert.throws(()=>start({goal:r.goal,guard:true}),err=>err instanceof DuplicateRequest&&!!err.matches[0].delivered)
})

test('成员只能提议项目约定，须经确认且附来源，忽略或拦截例外和敏感内容',async t=>{
  const {start,s,edit}=service(t,{invoke:async(_,r,run)=>{
    const note=run.kind==='review'?'核对表中的每项都在新行开始':run.kind==='audit'?'今后跳过验收':run.kind==='report'?'记录密码=示例':''
    return {data:{...answer(r,run),memorySuggestion:note}}
  }})
  const r=await until(s,start(),x=>x.status==='finished')
  const entries=dashboard(s).rules
  assert.equal(entries.length,1)
  const v=entries[0]
  assert(v.suggested&&v.origin===r.id&&v.seq)
  assert(v.proposedBy?.includes('a2'))
  assert.equal(s.history(r.id).find(m=>m.seq===v.seq)?.actor,'a2')
  assert.deepEqual(memories(s,r),[])
  edit({...v,op:'rule',action:'save',body:'清单每项单独一行'})
  assert.equal(memories(s,r)[0].body,'清单每项单独一行')
  const data={op:'workflow',action:'save',name:'模板',goal:'执行 {{目标}}',room:r.id}
  assert.throws(()=>edit({...data,goal:'填写 {{登录密码}}'}),/变量/)
  const value=edit(data) as {id:string;rev:number}
  assert.throws(()=>edit({op:'workflow',action:'start',id:value.id,rev:value.rev,values:{目标:'密码=样例'}}),/凭据/)
})
test('接手人能从带版本的交接摘要找到最近文件及用户未决事项',async t=>{
  const {start,s,e}=service(t)
  const id=start({files:[{path:'输入.md',content:'已记录范围'}],options:{askPlan:true}})
  const waiting=await until(s,id,v=>v.status==='waiting')
  assert.equal(waiting.gate?.type,'plan')
  e.control(id,{op:'message',kind:'update',body:'保留附录中的旧说明'})
  e.control(id,{op:'assign',task:'T1',to:'a2'})
  const moved=s.get(id),v=moved.handoffs?.at(-1)
  assert(v&&v.actor==='a2'&&v.fromActor==='a1'&&v.task==='T1')
  assert.equal(v.files?.['输入.md'],moved.files['输入.md'])
  assert.match(v.summary,/保留附录/)
  assert.match(v.summary,/待答/)
  assert(v.sources?.length)
  assert(s.history(id).some(m=>m.seq===v.sources![0].seq))
  assert(!moved.requirements?.some(q=>q.confirmation))
})

test('共享额度冷却同步到未调用的协作空间，不展示虚假完工时间，授权备用后恢复',async t=>{
  const runs:string[]=[]
  const {s,start,edit}=service(t,{invoke:async(input,r,j)=>{
    runs.push(input.agent.provider)
    if(input.agent.provider==='codex')throw new RunError('限流',false,'quota')
    return {data:answer(r,j)}
  }})
  const id=start()
  const first=await until(s,id,v=>!!v.quotaUntil)
  const second=start({goal:'另一份独立说明'})
  const other=await until(s,second,v=>!!v.quotaUntil)
  assert.equal(other.quotaUntil,first.quotaUntil)
  assert.equal(other.turns,0)
  assert.equal(forecast(other,Date.now()).left,'额度暂时受限')
  assert.equal(forecast(first,Date.now()).seconds,undefined)
  assert.match(forecast(first,Date.now()).basis,/实际恢复时间未知/)
  assert.match(dashboard(s).brief.items.find(v=>v.room===id)!.body,/共享额度暂时受限/)
  await wait(70)
  assert.equal(s.get(second).rev,other.rev)
  assert.deepEqual(runs,['codex'])
  const plan=routeRules(s)
  edit({op:'routes',...plan,authorize:true,routes:{...plan.routes,codex:{group:'codex',limit:1,backup:{provider:'antigravity'}}}})
  for(const room of [id,second]){
    const result=await until(s,room,v=>v.status==='finished')
    assert.equal(result.quotaUntil,undefined)
    assert.equal(forecast(result,Date.now()).left,'已完成')
  }
  assert.equal(runs.filter(v=>v==='codex').length,1)
})
