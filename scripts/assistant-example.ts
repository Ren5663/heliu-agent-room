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

import {inLanguage} from '../server/language.ts'

const en=process.argv.includes('--en')
const choose=(zh:string,english:string)=>en?english:zh
const goal=choose('请用三个 Codex 会话整理一份旅行清单，附上可复用的行前检查表。',
  'Ask three Codex sessions to prepare a travel guide and a reusable checklist for departure day.')
const prep=choose('准备.md','Preparation.md')
const checklist=choose('清单.md','Checklist.md')
const files:Record<string,string>=en?{
  'Preparation.md':'# Prepare for your trip\n\n## When you book\n\n- Check your travel documents and entry requirements.\n- Verify the names, dates and locations on your bookings.\n- Save offline maps and emergency contacts.\n\n## The day before you leave\n\n- Check the weather, traffic and arrival time.\n- Charge your phone and other devices.\n- Keep essentials in your carry-on bag.\n',
  'Checklist.md':'# Departure day\n\n## Pack\n\n- [ ] Travel documents and tickets\n- [ ] Phone, keys and payment cards\n- [ ] Charging cables and adapters\n- [ ] Clothing and personal items\n\n## Before you leave\n\n- [ ] Confirm where to go and when to arrive\n- [ ] Check your offline copies of essential documents\n- [ ] Switch off unused appliances and lock all doors and windows\n'
}:{
  '准备.md':'# 行前准备\n\n## 确认行程时\n\n- 核对证件有效期和目的地入境要求。\n- 核对交通和住宿订单的姓名、日期和地点。\n- 下载离线地图，保存紧急联系方式。\n\n## 出发前一天\n\n- 留意天气和交通变化，确认到站时间。\n- 给手机与随身设备充电。\n- 把需要临时取用的物品放进随身包。\n',
  '清单.md':'# 出发前核对\n\n## 随身携带\n\n- [ ] 有效证件和票据\n- [ ] 手机、钥匙和付款方式\n- [ ] 充电线和转换插头\n- [ ] 衣物和个人用品\n\n## 离家前\n\n- [ ] 确认出发地点和到达时间\n- [ ] 核对必要文件的离线副本\n- [ ] 关闭不需要的电器并锁好门窗\n'
}
const folder='.tmp/assistant-example'+(en?'-en':'')
await inLanguage(en?'en':'zh',async()=>{
  await record()
})

async function record(){
  mkdirSync('.tmp',{recursive:true})
  mkdirSync(folder,{mode:0o700})
  const temp=tempDir()
  const store=new Store(temp.dir)
  const disabled={installed:false,signedIn:false,version:'',help:''}
  const engine=new Engine(store,{sandbox:false,concurrency:3,
    capabilities:()=>({codex:{...disabled,installed:true,signedIn:true},antigravity:disabled,claude:disabled}),
    intake:async()=>({data:{action:'dispatch',category:'docs',seats:'fixed',leader:'a2',title:choose('旅行清单 · 模拟','Travel plans · Demo'),space:choose('行前准备','Trip planning'),
      message:choose('我会请团队区分需要提前准备的事项和离家前才要核对的物品。','I’ll ask the team to separate early preparations from the last checks before you leave.')}}),
    invoke:async(_input,r,j)=>{
      switch(j.kind){
        case 'draft':return {data:{message:choose('分成两份文档。请大家说说如何避免两份清单内容重复。','Let’s make two documents. How can we keep the checklists from overlapping?'),route:'team'}}
        case 'discuss':return {data:{message:j.actor==='a1'?choose('我按时间整理出发前一天及更早的准备事项。','I’ll organize the steps by date, from booking through the day before departure.'):choose('我负责离家前的核对表，每一项都能直接勾选。','I’ll make a checklist you can tick off as you leave home.')}}
        case 'plan':return {data:{message:choose('统筹会话负责分阶段的准备指南，开发会话制作可勾选清单。我来交叉核对日期和遗漏项。','The planner will write the preparation guide. The developer will make a checklist. I’ll check the timing and look for missing items.'),tasks:[
          {id:'T1',owner:'a1',title:choose('按时间整理准备事项','Plan the steps in order'),category:'analysis',brief:choose('区分预订与出发前一天','Separate booking from the day before departure'),reason:choose('擅长规划','Planning experience'),acceptance:choose('每个阶段有明确动作','Each stage has clear steps'),paths:[prep],deps:[]},
          {id:'T2',owner:'a3',title:choose('制作出门前检查表','Make a departure checklist'),category:'docs',brief:choose('区分随身物品和离家动作','Separate packing from closing up the house'),reason:choose('可并行制作模板','Can work independently on the template'),acceptance:choose('逐项可勾选','Every item has a check box'),paths:[checklist],deps:[]}
        ]}}
        case 'work':{
          const path=j.task==='T1'?prep:checklist
          return {data:{message:choose('已整理 '+path+'，请复核。',path+' is ready for review.'),action:'submit',edits:[{op:'write',path,content:files[path]}]}}
        }
        case 'review':return {data:{decision:'pass',message:j.task==='T1'?choose('阶段清晰，日期、订单与路线已覆盖。','The stages are clear and cover dates, bookings and routes.'):choose('已区分物品和离家动作，都可以勾选。','Separate lists for packing and leaving, with check boxes for each item.')}}
        case 'audit':return {data:{decision:'pass',message:choose('已静态核对两份文档，准备事项在前，离家核对在后。','I reviewed both documents. Preparations come first, followed by the final checks.')}}
        case 'report':return {data:{message:choose('先按「准备.md」安排时间，出门前再打开「清单.md」逐项核对。两份文件都可下载复用。','Use Preparation.md to plan ahead, then tick off each item in Checklist.md before you leave. Both files are ready to download and reuse.')}}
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
    assert.equal(room.language,en?'en':'zh')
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
    const save=(ext:string,data:string|Uint8Array)=>writeFileSync(join(folder,choose('travel.','travel-en.')+ext),typeof data==='string'?clean(data):data,{flag:'wx',mode:0o600})
    save('json',JSON.stringify(data,null,2)+'\n')
    for(const kind of ['files','patch','report']){
      const file=download(store,room,kind)
      save(file.ext,file.data)
    }
    console.log('仅生成离线演示，发布前请检查 '+folder)
  }finally{await engine.shutdown();store.close();temp.clean()}
}
