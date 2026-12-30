import assert from 'node:assert/strict'
import {test} from 'node:test'
import {catalogInfo,configured,answer} from './model-fixture.ts'
import type {Member,Room,Card,Job} from '../shared/types.ts'
import {teamDefault} from '../shared/types.ts'
import {antigravityCatalog,codexCatalog} from '../server/catalog.ts'
import {chooseRequest,selectionError,locateModel} from '../shared/models.ts'
import {member} from '../server/validate.ts'
import {selectionFlags} from '../server/cli.ts'
import {tempDir} from '../server/process.ts'
import {Engine} from '../server/engine.ts'
import {Store} from '../server/store.ts'
import {until} from './support.ts'
import {publicRoom,report} from '../server/export.ts'

test('Codex 目录仅允许可见型号、已知强度与有效的默认值，不携带提示、价格、账号和任意 URL',()=>{
  const raw={models:[
    {slug:'c-1',display_name:'C 1',default_reasoning_level:'high',supported_reasoning_levels:[{effort:'high',description:'private'},'low','low','other'],visibility:'list',base_instructions:'private',account:'private'},
    {id:'c-2',displayName:'C 2',supportedReasoningEfforts:[{reasoningEffort:'xhigh'},{reasoningEffort:'medium'}],defaultReasoningEffort:'unsupported'},
    {id:'custom/namespace:tag',displayName:'<script>'},
    {id:'c-2',displayName:'duplicate'},{id:'hidden',hidden:true},{slug:'hidden',visibility:'hide'},
    {slug:'--model'},{slug:'http://demo'},{slug:'sk-pretend'},{slug:'a b'},{slug:'x/../y'},null,'bad'
  ]}
  assert.deepEqual(codexCatalog(raw),[
    {id:'c-1',label:'C 1',levels:['low','high'],defaultEffort:'high'},
    {id:'c-2',label:'C 2',levels:['medium','xhigh']},
    {id:'custom/namespace:tag',label:'custom/namespace:tag',levels:[]}
  ])
  assert.deepEqual(codexCatalog(raw,false)[0],{id:'c-1',label:'C 1',levels:[]})
  assert.deepEqual(codexCatalog({data:[{slug:'new'}]}),[{id:'new',label:'new',levels:[]}])
  assert.deepEqual(codexCatalog(null),[])
})
test('Antigravity 仅合并型号后缀与标签匹配的变体，旧 CLI 只选完整模型',()=>{
  const raw={status:'SUCCESS',command:{name:'models',data:{models:[
    {id:'eco-high',label:'Eco (High)'},{id:'eco-low',label:'Eco (Low)'},{id:'eco-high',label:'Eco (High)'},
    {id:'other-high',label:'Unrelated name'},{id:'eco-max',label:'Eco (High)'},{id:'f',label:'Fixed',hidden:true},
    {id:'not permitted'},{id:'--option'},{id:'stable',label:'Stable',credentials:'private'}
  ]}}}
  const expected=[{id:'eco',label:'Eco',levels:['low','high']},{id:'other-high',label:'Unrelated name',levels:[]},
    {id:'eco-max',label:'Eco (High)',levels:[]},{id:'stable',label:'Stable',levels:[]}]
  assert.deepEqual(antigravityCatalog(raw),expected)
  assert.deepEqual(antigravityCatalog({response:'eco-high\tEco (High)\neco-low\tEco (Low)'}),expected.slice(0,1))
  assert.deepEqual(antigravityCatalog(raw,false).map(m=>m.id),['eco-high','eco-low','other-high','eco-max','stable'])
  assert.deepEqual(antigravityCatalog({...raw,status:'ERROR'}),[])
  assert.deepEqual(antigravityCatalog({command:{...raw.command,name:'auth'}}),[])
})
test('调用只加每轮参数，手填、完整变体、固定型号和不支持的档位有明确边界',()=>{
  const cli=catalogInfo().cli
  const m=configured[1],cap=cli.antigravity
  assert.equal(selectionError(m,cap),'')
  assert.match(selectionError({...m,model:''},cap),/选择模型/)
  assert.match(selectionError({...m,model:'fixed'},cap),/不支持 high 档/)
  assert.match(selectionError({...m,model:'other'},cap),/列表里没有这个模型/)
  assert.equal(selectionError({...m,model:'other',effort:''},cap),'')
  assert.match(selectionError({...m,model:'fixed',effort:'auto'},cap),/可调/)
  const legacy={...m,model:'gemini-4-neon-high'}
  assert.equal(locateModel(legacy,cap).variant,'high')
  assert.equal(selectionError(legacy,cap),'')
  assert.match(selectionError({...legacy,effort:'medium'},cap),/基础型号/)
  assert.deepEqual(selectionFlags({model:''}),[])
  assert.deepEqual(selectionFlags({model:'custom/name'}),['--model','custom/name'])
  assert.deepEqual(selectionFlags(m),['--model','gemini-4-neon','--effort','high'])
  assert.throws(()=>selectionFlags(configured[0]),/明确/)
  assert.throws(()=>selectionFlags({model:'--anything'}),/格式/)
  assert.throws(()=>member({...m,effort:'unlimited'},0),/思考强度/)
  assert.throws(()=>member({...m,model:'sk-not-a-real-key'},0),/格式/)
})
test('按阶段只选真实支持的常规档位，固定值优先，额外高档和持续档需明确选择',()=>{
  const cli=catalogInfo().cli
  const task={id:'T1',category:'core',rounds:0} as Card
  const room={cards:[task]} as Room
  const req=(kind:Job['kind'],agent:Member=configured[0])=>chooseRequest(room,{actor:agent.id,key:kind,kind,task:'T1'},agent,cli[agent.provider])
  for(const k of ['answer','triage'] as const)assert.equal(req(k).effort,'low')
  for(const k of ['draft','discuss'] as const)assert.equal(req(k).effort,'medium')
  for(const k of ['plan','review','audit','work'] as const)assert.equal(req(k).effort,'high')
  task.category='docs'
  assert.equal(req('work').effort,'medium')
  task.rounds++
  assert.match(req('work').reason!,/修改与修复/)
  assert.equal(req('work',{...configured[0],model:'codex-lite'}).effort,'low')
  assert.equal(req('answer',configured[1]).effort,'high')
  assert.equal(req('answer',{...configured[0],effort:'persistent'}).effort,'persistent')
  assert.equal(req('answer',{...configured[0],model:'codex-lite',effort:'none'}).effort,'none')
  assert.equal(req('answer',teamDefault[0]).effort,undefined)
})
test('真实调度路径记录请求，切档可留原会话，换模型只清空此人会话，导出报告无外部会话标识',async t=>{
  const sandbox=tempDir(),s=new Store(sandbox.dir)
  const cli=catalogInfo().cli
  const seen:{kind:string;actor:string;args:string[];thread?:string}[]=[]
  const e=new Engine(s,{capabilities:()=>cli,invoke:async(call,_r,run)=>{
    seen.push({kind:run.kind,actor:run.actor,args:selectionFlags(call.agent),thread:call.session?.thread})
    return {data:answer(run),thread:'private-'+run.actor}
  }})
  t.after(async()=>{await e.shutdown();s.close();sandbox.clean()})
  const {id}=e.create({goal:'说明',team:configured,options:{askPlan:true,check:'static'}})
  const r=await until(s,id,r=>r.status==='waiting')
  assert.equal(r.latest!.a1.effort,'medium')
  assert.equal(r.sessions.a1.external,'private-a1')
  const change={op:'engine',actor:'a1',provider:'codex',model:'gpt-6.3-astra',effort:'low',keep:true}
  assert.throws(()=>e.control(id,{...change,model:'codex-lite'}),/保留会话/)
  assert.throws(()=>e.control(id,{...change,effort:''}),/保留会话/)
  const tuned=e.control(id,change)
  assert.equal(tuned.sessions.a1.id,r.sessions.a1.id)
  assert.equal(tuned.latest?.a1,undefined)
  e.control(id,{op:'resolve',gate:r.gate!.id})
  const done=await until(s,id,r=>r.status!=='running')
  assert.equal(done.status,'finished',done.gate?.reason)
  assert.deepEqual(seen.map(t=>[t.kind,t.actor,t.args.at(-1),t.thread]),[
    ['draft','a1','medium',undefined],['work','a1','low','private-a1'],
    ['review','a2','high',undefined],['audit','a2','high','private-a2']
  ])
  assert.ok(!JSON.stringify(publicRoom(done)).includes('private-'))
  const text=report(s,done)
  assert.match(text,/gpt-6.3-astra · 中 · medium（自动）/)
  assert.match(text,/gemini-4-neon · 高 · high/)
  assert(!text.includes('private-'))
  e.control(id,{op:'next',body:'追加示例'})
  e.control(id,{op:'pause'})
  const changed=e.control(id,{...change,model:'codex-lite',keep:false})
  assert.equal(changed.sessions.a1,undefined)
  assert.equal(changed.sessions.a2.id,done.sessions.a2.id)
})
test('刷新后原档位消失就等待处理，不扣回合、不静默降级，用户调整后继续',async t=>{
  const dir=tempDir(),s=new Store(dir.dir)
  const cli=catalogInfo().cli
  cli.codex.models=[]
  let calls=0
  const e=new Engine(s,{capabilities:()=>cli,invoke:async(_call,_r,run)=>{calls++;return {data:answer(run)}}})
  t.after(async()=>{await e.shutdown();s.close();dir.clean()})
  const {id}=e.create({goal:'说明',team:configured,options:{check:'static'}})
  const r=await until(s,id,r=>r.status==='waiting')
  assert.equal(r.gate?.type,'error')
  assert.match(r.gate!.reason,/列表里没有这个模型/)
  assert.equal(r.turns,0)
  assert.equal(calls,0)
  e.control(id,{op:'engine',actor:'a1',provider:'codex',model:'custom',effort:''})
  e.control(id,{op:'resolve',gate:r.gate!.id})
  const done=await until(s,id,r=>r.status!=='running')
  assert.equal(done.status,'finished')
  assert.equal(calls,4)
})
