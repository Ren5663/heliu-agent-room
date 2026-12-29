import type {TestContext} from 'node:test'
import {randomUUID} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'
import {tempDir} from '../server/process.ts'
import type {Room,Run} from '../shared/types.ts'
import {Store} from '../server/store.ts'
import {Engine} from '../server/engine.ts'
import type {EngineConfig} from '../server/engine.ts'
import {info} from './support.ts'
import {studio} from '../server/studio.ts'
export const item=(id='T1',path='manual.md',owner='a1')=>({id,paths:[path],owner,title:id,brief:'写一份说明'+id,acceptance:'可用',deps:[],criteria:['K1']})
export function answer(r:Room,j:Run){
  const file=r.cards.find(c=>c.id===j.task)?.paths[0]??'manual.md'
  if(j.kind==='draft')return {message:'一个人足够',tasks:[item()],route:'single'}
  if(j.kind==='work')return {action:'submit',message:'已写说明',edits:[{op:'write',path:file,content:'文档说明\n第二行\n'+r.cycle+(r.assistant?.program?.node??'')}]}
  if(j.kind==='answer')return {message:'我在回答问题'}
  if(j.kind==='triage')return {action:'apply',message:'确认收到'}
  return {message:'独立审查确认',decision:'pass'}
}
export function service(t:TestContext,opts:EngineConfig={}){
  const temp=tempDir(),s=new Store(temp.dir)
  const calls:{prompt:string;run:Run;provider:string}[]=[]
  const e=new Engine(s,{backoff:5,concurrency:3,sandbox:false,capabilities:()=>info.cli,
    invoke:async (inbox,r,run)=>{
      calls.push({prompt:inbox.prompt,run,provider:inbox.agent.provider})
      await wait(4,null,{signal:inbox.signal})
      return {data:answer(r,run),thread:inbox.session?.thread||randomUUID()}
    },
    intake:async()=>({data:{action:'dispatch',title:'起草文档',message:'交给文档组',space:'个人项目',category:'docs',criteria:[{body:'真机测试',method:'manual'}]}}),...opts})
  t.after(async()=>{await e.shutdown();s.close();temp.clean()})
  const edit=(data:Record<string,unknown>)=>s.atomic(()=>studio(e,data))
  const start=(extra:Record<string,unknown>={})=>e.assistant({op:'create',goal:'更新手册',provider:'codex',count:2,...extra}).id
  return {temp,s,e,calls,edit,start}
}
export async function waitFor(test:()=>boolean){
  const end=Date.now()+6000
  while(!test()){
    if(Date.now()>end)throw new Error('等待任务状态超时')
    await wait(8)
  }
}
