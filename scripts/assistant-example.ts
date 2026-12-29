// Record a scripted dispatch through the production scheduler for the offline
// tour. Never probe or start an actual CLI. Write to an empty review folder.
import {mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {Engine} from '../server/engine.ts'
import {Store} from '../server/store.ts'
import {feed} from '../server/conversation.ts'
import {download,publicRoom} from '../server/export.ts'
import {tempDir} from '../server/process.ts'

const goal='请用三个 Codex 会话整理一份旅行清单，附上可复用的行前检查表。'
const files={
  '准备.md':'# 行前准备\n\n## 确认行程时\n\n- 核对证件有效期和目的地入境要求。\n- 核对交通和住宿订单的姓名、日期和地点。\n- 下载离线地图，保存紧急联系方式。\n\n## 出发前一天\n\n- 留意天气和交通变化，确认到站时间。\n- 给手机与随身设备充电。\n- 把需要临时取用的物品放进随身包。\n',
  '清单.md':'# 出发前核对\n\n## 随身携带\n\n- [ ] 有效证件和票据\n- [ ] 手机、钥匙和付款方式\n- [ ] 充电线和转换插头\n- [ ] 衣物和个人用品\n\n## 离家前\n\n- [ ] 确认出发地点和到达时间\n- [ ] 核对必要文件的离线副本\n- [ ] 关闭不需要的电器并锁好门窗\n'
}
const folder='.tmp/assistant-example'
mkdirSync('.tmp',{recursive:true})
mkdirSync(folder,{mode:0o700})
const temp=tempDir()
const store=new Store(temp.dir)
const disabled={installed:false,signedIn:false,version:'',help:''}
const engine=new Engine(store,{sandbox:false,concurrency:3,
  capabilities:()=>({codex:{...disabled,installed:true,signedIn:true},antigravity:disabled,claude:disabled}),
  intake:async()=>({data:{action:'dispatch',category:'docs',seats:'fixed',leader:'a2',title:'旅行清单 · 模拟',space:'行前准备',
    message:'我会请团队区分需要提前准备的事项和离家前才要核对的物品。'}}),
  invoke:async(_input,r,j)=>{
    switch(j.kind){
      case 'draft':return {data:{message:'分成两份文档。请大家说说如何避免两份清单内容重复。',route:'team'}}
      case 'discuss':return {data:{message:j.actor==='a1'?'我按时间整理出发前一天及更早的准备事项。':'我负责离家前的核对表，每一项都能直接勾选。'}}
      case 'plan':return {data:{message:'统筹会话负责分阶段的准备指南，开发会话制作可勾选清单。我来交叉核对日期和遗漏项。',tasks:[
        {id:'T1',owner:'a1',title:'按时间整理准备事项',category:'analysis',brief:'区分预订与出发前一天',reason:'擅长规划',acceptance:'每个阶段有明确动作',paths:['准备.md'],deps:[]},
        {id:'T2',owner:'a3',title:'制作出门前检查表',category:'docs',brief:'区分随身物品和离家动作',reason:'可并行制作模板',acceptance:'逐项可勾选',paths:['清单.md'],deps:[]}
      ]}}
      case 'work':{
        const path=j.task==='T1'?'准备.md':'清单.md'
        return {data:{message:'已整理 '+path+'，请复核。',action:'submit',edits:[{op:'write',path,content:files[path]}]}}
      }
      case 'review':return {data:{decision:'pass',message:j.task==='T1'?'阶段清晰，日期、订单与路线已覆盖。':'已区分物品和离家动作，都可以勾选。'}}
      case 'audit':return {data:{decision:'pass',message:'已静态核对两份文档，准备事项在前，离家核对在后。'}}
      case 'report':return {data:{message:'先按「准备.md」安排时间，出门前再打开「清单.md」逐项核对。两份文件都可下载复用。'}}
      default:throw new Error('Unexpected turn '+r.phase)
    }
  }
})
try{
  engine.assistant({op:'send',body:goal})
  for(let i=0;i<200;i++){
    if(store.list()[0]?.status==='finished')break
    await wait(12)
  }
  const id=store.list()[0]?.id
  assert(id)
  const room=publicRoom(store.get(id))
  const preview=feed(store).messages
  assert.equal(room.status,'finished')
  assert.deepEqual(preview.map(m=>m.kind),['request','dispatch','plan','delivery'])
  assert.equal(room.team.length,3)
  assert(room.team.every(m=>m.provider==='codex'))
  room.engine='demo'
  room.sessions={}
  room.posts=0
  delete room.assistant!.report!.directory
  const contents=Object.fromEntries(Object.values(room.files).map(hash=>[hash,store.read(id,hash)]))
  const data={view:{room,messages:store.history(id),preview},files:contents}
  const ids=new Map([[id,'travel'],[room.assistant!.space.id,'journey']])
  const clean=(s:string)=>s.replace(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/g,u=>{
    if(!ids.has(u))ids.set(u,'sample-'+(ids.size+1))
    return ids.get(u)!
  })
  const save=(ext:string,data:string|Uint8Array)=>writeFileSync(join(folder,'travel.'+ext),typeof data==='string'?clean(data):data,{flag:'wx',mode:0o600})
  save('json',JSON.stringify(data,null,2)+'\n')
  for(const kind of ['files','patch','report']){
    const file=download(store,room,kind)
    save(file.ext,file.data)
  }
  console.log('仅生成离线演示，发布前请检查 '+folder)
}finally{await engine.shutdown();store.close();temp.clean()}
