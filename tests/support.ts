import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tempDir } from '../server/process.ts'
import type { Info, Room } from '../shared/types.ts'
import type { Store } from '../server/store.ts'
import { setTimeout as delay } from 'node:timers/promises'
import { startServer } from '../server/http.ts'

const healthy={installed:true,signedIn:true,help:'',version:'0.0.0-test'}
export const info:Info={cli:{codex:healthy,antigravity:healthy,claude:{...healthy,installed:false,signedIn:false,help:'claude auth login'}},sandbox:true,version:'test',now:Date.now(),concurrency:2}
export function webFixture() {
  const work=tempDir()
  for(const name of ['index.html','app.js','icon.svg','app.css'])writeFileSync(join(work.dir,name),'fixture')
  return work
}
export async function testService(tailscale=false) {
  const work=webFixture()
  const server=await startServer({dir:work.dir,web:work.dir,port:0,info,tailscale,demoMs:5000,invoke:async()=>{throw new Error('禁止在单元测试中调用模型')}})
  return {...server,dir:work.dir,async cleanup(){await server.close();work.clean()}}
}
export async function until(s:Store,id:string,goal:(r:Room)=>boolean,timeout=10000) {
  const start=Date.now()
  while(true){
    const r=s.get(id)
    if(goal(r))return r
    if(Date.now()-start>timeout)throw new Error('等待超时 '+JSON.stringify({phase:r.phase,status:r.status,gate:r.gate,active:r.active,failures:r.failures}))
    await delay(10)
  }
}
