import assert from 'node:assert/strict'
import {test} from 'node:test'
import type {TestContext} from 'node:test'
import {randomUUID} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {catalogInfo,configured,answer} from './model-fixture.ts'
import {startServer} from '../server/http.ts'
import {Store} from '../server/store.ts'
import {listTeams,changeTeam} from '../server/teams.ts'
import {tempDir} from '../server/process.ts'
import {backup,restore} from '../server/maintenance.ts'
import {until} from './support.ts'
import type {Info} from '../shared/types.ts'

const draft={op:'save',name:'开发  小组',team:configured,leader:'a2',options:{askPlan:true,check:'static',maxTurns:32}}
async function fixture(t:TestContext){
  const work=tempDir()
  for(const name of ['index.html','app.js','icon.svg','app.css'])writeFileSync(join(work.dir,name),'fixture')
  const info=catalogInfo()
  let calls=0
  const s=await startServer({dir:work.dir,web:work.dir,port:0,info,invoke:async(_call,_r,run)=>{
    calls++
    return {data:answer(run)}
  }})
  t.after(async()=>{await s.close();work.clean()})
  const master=JSON.parse(readFileSync(join(work.dir,'control.json'),'utf8')).master as string
  const api=async(path:string,data?:unknown,token=master,key:string=randomUUID())=>{
    const result=await fetch(s.base+'/api/'+path,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+token,
      'Idempotency-Key':key,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined})
    return {status:result.status,body:await result.json() as any}
  }
  const device=async(viewer:boolean)=>{
    const {ticket}=(await api('link',{viewer})).body
    return (await api('session',{ticket},'')).body.key as string
  }
  return {s,api,device,calls:()=>calls}
}
test('团队模板在授权控制设备间同步，过滤任务内容，重复写入幂等，观察设备不可读写',async t=>{
  const {s,api,device,calls}=await fixture(t)
  const phone=await device(false),viewer=await device(true)
  const cursor=(await api('sync',undefined,phone)).body
  const key=randomUUID()
  const data={...draft,session:'never-transfer',goal:'never-transfer',files:[{path:'README.md',content:'never-transfer'}],
    team:configured.map(m=>({...m,secret:'never-transfer',id:'never-transfer'})),options:{...draft.options,secret:'never-transfer'}}
  const a=await api('teams',data,phone,key)
  assert.equal(a.status,200)
  assert.deepEqual(await api('teams',data,phone,key),a)
  assert.equal((await api('teams',{...data,name:'有人修改'},phone,key)).status,409)
  assert.equal((await api('sync?cursor='+cursor.cursor,undefined,phone)).body.preferences,cursor.preferences+1)
  const owner=(await api('info')).body as Info
  assert.equal(owner.presets?.length,1)
  assert.equal(owner.presets?.[0].leader,'a2')
  assert.equal(owner.presets?.[0].team[0].id,'a1')
  assert.equal(owner.presets?.[0].team[0].effort,'auto')
  assert.equal(owner.presets?.[0].options.maxTurns,32)
  assert.deepEqual(owner.presets,(await api('info',undefined,phone)).body.presets)
  assert.ok(!JSON.stringify(owner.presets).includes('never-transfer'))
  assert.equal((await api('info',undefined,viewer)).body.presets,undefined)
  for(const op of ['save','default','remove'])assert.equal((await api('teams',{...data,...a.body,op},viewer)).status,403)
  assert.equal((await api('probe',{},viewer)).status,403)
  assert.equal((await api('teams',{...data,name:'开发 小组'})).status,409)
  assert.equal((await api('teams',{...draft,team:[configured[0],{...configured[1],effort:'persistent'}]})).status,409)
  assert.equal((await api('teams',{...draft,name:'无效的档位',team:[configured[0],{...configured[1],effort:'persistent'}]})).status,409)
  assert.equal(s.store.list().length,0)
  assert.equal(calls(),0)
})
test('默认团队唯一，跨设备旧版本不能覆盖、误删或设回默认',async t=>{
  const {api,device}=await fixture(t)
  const phone=await device(false)
  const list=async()=>((await api('info',undefined,phone)).body as Info).presets!
  const a=(await api('teams',draft)).body
  const b=(await api('teams',{...draft,name:'另一组'})).body
  const up=(item:object)=>({op:'default',...item,value:true})
  const current=(await api('teams',up(a))).body
  assert.equal((await list())[0].id,a.id)
  assert.equal((await api('teams',up(b),phone)).status,200)
  const after=await list()
  assert.equal(after.filter(t=>t.preferred).length,1)
  assert.equal(after[0].id,b.id)
  assert.equal(after[1].rev,current.rev+1)
  for(const command of [up(current),{...draft,...current,name:'过期'},{op:'remove',...current}]){
    assert.equal((await api('teams',command)).status,409)
  }
  assert.equal((await api('teams',{...draft,id:after[1].id,rev:after[1].rev,name:'改名'})).status,200)
  assert.equal((await api('teams',{op:'remove',id:b.id,rev:after[0].rev},phone)).status,200)
  assert.equal((await list()).length,1)
  assert.equal((await list())[0].name,'改名')
  assert.equal((await list())[0].preferred,false)
})
test('创建、加人、改模型均由服务端验证并原子回滚，恢复后使用新的参数',async t=>{
  const {api,s,calls}=await fixture(t)
  const m={...configured[1],name:'校对',effort:'persistent'}
  const data={...draft,goal:'测试',leader:'a1'}
  assert.equal((await api('rooms',{...data,team:[configured[0],m]})).status,409)
  assert.equal(s.store.list().length,0)
  assert.equal(calls(),0)
  const res=await api('rooms',data)
  assert.equal(res.status,200)
  const {id}=res.body
  const r=await until(s.store,id,r=>r.status==='waiting')
  assert.equal(calls(),1)
  const action=(data:unknown)=>api('rooms/'+id+'/actions',data)
  assert.equal((await action({op:'add',member:m})).status,409)
  assert.equal((await action({op:'engine',actor:'a1',...m})).status,409)
  assert.deepEqual(s.store.get(id),r)
  assert.equal((await action({op:'add',member:{...m,effort:'medium'}})).status,200)
  assert.equal((await action({op:'engine',actor:'a1',...configured[0],effort:'high',keep:true})).status,200)
  assert.equal((await action({op:'resolve',gate:r.gate!.id})).status,200)
  const done=await until(s.store,id,r=>r.status!=='running')
  assert.equal(done.status,'finished')
  assert.equal(done.team.length,3)
  assert.equal(done.team[2].effort,'medium')
  assert.equal(done.latest?.a1.effort,'high')
  assert.equal(done.sessions.a1.id,r.sessions.a1.id)
  assert.equal(calls(),4)
})
test('两台设备并发编辑的成员版本互斥，普通消息不影响编辑，过期设置不能误改新成员',async t=>{
  const {api,s,device}=await fixture(t)
  const first=await device(false),other=await device(false)
  const {id}=(await api('rooms',{...draft,goal:'共同设置',leader:'a1'})).body
  const prior=await until(s.store,id,r=>r.status==='waiting')
  const path='rooms/'+id+'/actions'
  const teamRev=prior.teamRev??0
  assert.equal((await api(path,{op:'message',body:'补充一条要求'},first)).status,200)
  const phone={op:'add',teamRev,member:{...configured[1],name:'成员三'}}
  const desktop={op:'add',teamRev,member:{...configured[0],name:'成员四'}}
  const key=randomUUID()
  assert.equal((await api(path,phone,first,key)).status,200)
  assert.equal((await api(path,phone,first,key)).status,200)
  const edited=s.store.get(id)
  assert.equal(edited.team.length,3)
  assert.equal(edited.teamRev,teamRev+1)
  for(const body of [desktop,{op:'engine',teamRev,actor:'a3',...configured[0]},
    {op:'profile',teamRev,actor:'a1',role:'新角色'},{op:'leader',teamRev,actor:'a2'}]){
    assert.equal((await api(path,body,other)).status,409)
    assert.deepEqual(s.store.get(id),edited)
  }
  assert.equal((await api(path,{...desktop,teamRev:edited.teamRev},other)).status,200)
  const fresh=s.store.get(id)
  assert.equal(fresh.teamRev,teamRev+2)
  assert.deepEqual(fresh.team.slice(2).map(m=>[m.id,m.name,m.model]),[['a3','成员三',configured[1].model],['a4','成员四',configured[0].model]])
  const q=await Promise.all([api(path,{op:'engine',actor:'a1',teamRev:fresh.teamRev,...configured[0],effort:'medium',keep:true},first),
    api(path,{op:'engine',actor:'a1',teamRev:fresh.teamRev,...configured[0],effort:'high',keep:true},other)])
  assert.deepEqual(q.map(r=>r.status).sort(),[200,409])
  assert.equal(s.store.get(id).team[0].effort,q[0].status===200?'medium':'high')
  assert.equal(s.store.get(id).sessions.a1.id,prior.sessions.a1.id)
})
test('备份恢复保留常用团队，也能读升级前缺少 teams 表的旧备份',t=>{
  const root=tempDir()
  t.after(()=>root.clean())
  const base=join(root.dir,'before'),file=join(root.dir,'backup.sqlite')
  const s=new Store(base)
  const cli=catalogInfo().cli
  changeTeam(s,draft,cli)
  const old=listTeams(s)
  backup(base,file)
  s.close()
  const next=join(root.dir,'after')
  restore(next,file)
  const copy=new Store(next)
  assert.deepEqual(listTeams(copy),old)
  copy.close()
  const db=new DatabaseSync(file)
  db.exec('DROP TABLE teams')
  db.close()
  const empty=join(root.dir,'legacy')
  restore(empty,file)
  const upgrade=new Store(empty)
  assert.deepEqual(listTeams(upgrade),[])
  assert.equal(changeTeam(upgrade,draft,cli).rev,1)
  upgrade.close()
})

test('终端模型目录、默认团队、按名称指定和单会话覆盖使用同一服务端协议',async t=>{
  const {s,api}=await fixture(t)
  const cli=async(...args:string[])=>(await promisify(execFile)(process.execPath,['server/main.ts',...args],{
    timeout:30000,env:{HOME:s.store.dir,HELIU_DATA:s.store.dir,LANG:'C.UTF-8'}
  })).stdout
  assert.equal(JSON.parse(await cli('models','--refresh','--json')).codex.models[0].id,configured[0].model)
  assert.deepEqual(JSON.parse(await cli('teams','--json')),[])
  const a=await api('teams',draft)
  await api('teams',{op:'default',...a.body,value:true})
  assert.match(await cli('teams'),/开发  小组/)
  await cli('new','按首选团队执行')
  const first=s.store.get(s.store.list()[0].id)
  assert.equal(first.leader,'a2')
  assert.equal(first.team[0].effort,'auto')
  await cli('new','按覆盖配置执行','--team',draft.name,'--leader','Codex','--codex-model','codex-lite','--codex-effort','low','--antigravity-effort','medium')
  const second=s.store.get(s.store.list()[0].id)
  assert.equal(second.leader,'a1')
  assert.equal(second.team[0].model,'codex-lite')
  assert.equal(second.team[0].effort,'low')
  assert.equal(second.team[1].effort,'medium')
  assert.equal(listTeams(s.store)[0].team[0].effort,'auto')
  assert.equal(listTeams(s.store)[0].leader,'a2')
  await api('teams',{...draft,name:'同引擎',team:[configured[0],{...configured[0],name:'同事'}]})
  await assert.rejects(cli('new','不能猜','--team','同引擎','--codex-effort','high'),/保留一个智能体/)
  await assert.rejects(cli('new','没找到','--team','不存在'),/找不到/)
  assert.equal(s.store.list().length,2)
})
