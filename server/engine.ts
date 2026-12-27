import { next, start, applyTurn, create, gate, control } from './flow.ts'
import { join } from 'node:path'
import { Store } from './store.ts'
import { invoke } from './cli.ts'
import type { Output, Invocation } from './cli.ts'
import { promptFor } from './prompt.ts'
import { verify } from './checks.ts'
import { simulate } from './demo.ts'
import { alive, RunError, redact } from './process.ts'
import type { Execution } from './process.ts'
import { insist } from './validate.ts'
import type { Run, Room, CheckResult, Info } from '../shared/types.ts'
import { chooseRequest } from '../shared/models.ts'

export interface EngineConfig {
  capabilities?:()=>Info['cli']
  concurrency?:number
  demoMs?:number
  sandbox?:boolean
  invoke?:(call:Invocation,room:Room,run:Run)=>Promise<Output>
  verify?:(store:Store,room:Room,exec:Execution)=>Promise<CheckResult>
  backoff?:number
}
type Ticket={roomId:string;ctrl:AbortController;promise:Promise<void>}
export class Engine {
  store: Store
  config:EngineConfig
  running=new Map<string,Ticket>()
  concurrency:number
  closed=false
  #timer?:NodeJS.Timeout
  #scheduled=false
  #queue:string[]=[]
  constructor(store:Store,config:EngineConfig={}) {
    this.store=store
    this.config=config
    this.concurrency=config.concurrency??2
    for(const s of store.list().reverse()){
      if(s.status!=='running'&&!s.busy)continue
      const r=store.get(s.id)
      if(r.active.length) {
        const pids=r.active.filter(j=>j.pid&&alive(j.pid)).map(j=>j.pid)
        store.update(s.id,tx=>{
          gate(tx,{type:'recovery',reason:pids.length?'服务重启。上次的工作进程组可能仍在运行（'+pids.join(', ')+'），请核实其退出后继续。':'上次服务在回合期间停止。已保留写入的变更，请确认是否继续未结回合。'})
        })
      } else if(s.status==='running')this.#queue.push(s.id)
    }
    store.events.on('change',this.#change)
    this.pump()
  }
  #change=(id:string)=>{
    if(!id)return // Configuration notification, no room to schedule.
    const r=this.store.get(id)
    for(const [key,ticket] of this.running) {
      if(ticket.roomId===id&&!r.active.some(j=>j.id===key))ticket.ctrl.abort()
    }
    if(r.status==='running'&&!this.#queue.includes(id))this.#queue.push(id)
    this.pump()
  }
  create(data:unknown) {
    insist(!this.closed,'服务正在停止',503)
    const running=this.store.list().filter(s=>s.status==='running')
    insist(running.length<20,'同时运行的房间已达上限',429)
    return create(this.store,data)
  }
  control(id:string,data:unknown) {
    insist(!this.closed,'服务正在停止',503)
    return this.store.update(id,tx=>{
      const op=(data as {op?:string})?.op
      if(op==='next'||op==='replan')this.store.snapshot(tx.room)
      control(tx,data,this.store)
    })
  }
  pump() {
    if(this.closed||this.#scheduled)return
    this.#scheduled=true
    setImmediate(()=>{
      this.#scheduled=false
      if(!this.closed)this.#dispatch()
    })
  }
  #dispatch() {
    clearTimeout(this.#timer)
    let left=this.#queue.length
    let wakeAt=Infinity
    while(left>0&&this.#queue.length&&this.running.size<this.concurrency){
      left--
      const id=this.#queue.shift()!
      // Pausing or replanning invalidates a turn before its process group has exited.
      // Wait for cleanup before reusing any of the room's CLI session directories.
      if([...this.running.values()].some(t=>t.roomId===id&&t.ctrl.signal.aborted)){
        this.#queue.push(id)
        continue
      }
      const r=this.store.get(id)
      if(r.status!=='running')continue
      const {job,block,wakeAt:retry}=next(r)
      if(block) {
        this.store.update(id,tx=>gate(tx,{type:block,reason:block==='budget'?'本轮预算用完。请查看当前进度，确认是否追加回合。':'暂时没有可执行任务，请核对依赖或重新规划。'}))
      } else if(job) {
        let request:Run['request']
        if(r.engine==='live'&&job.actor!=='system'){
          const agent=r.team.find(m=>m.id===job.actor)!
          try{request=chooseRequest(r,job,agent,this.config.capabilities?.()[agent.provider])}
          catch(e){
            this.store.update(id,tx=>gate(tx,{type:'error',runKey:job.key,task:job.task,actor:job.actor,reason:e instanceof Error?e.message:'请检查成员模型选择'}))
            continue
          }
        }
        const updated=this.store.update(id,tx=>start(tx,job,request))
        const run=updated.active.at(-1)!
        const ctrl=new AbortController()
        const ticket:Ticket={roomId:id,ctrl,promise:Promise.resolve()}
        this.running.set(run.id,ticket)
        ticket.promise=this.#run(updated,run,ctrl.signal)
          .catch(e=>{console.error('无法记录回合结果',id,redact(String(e)).slice(0,180))})
          .finally(()=>{this.running.delete(run.id);this.pump()})
        left=this.#queue.length
      } else {
        if(retry)wakeAt=Math.min(wakeAt,retry)
        this.#queue.push(id)
      }
    }
    if(wakeAt!==Infinity&&this.running.size<this.concurrency)this.#timer=setTimeout(()=>this.pump(),Math.max(1,wakeAt-Date.now()))
  }
  async #run(snapshot:Room,run:Run,signal:AbortSignal) {
    const s=this.store, id=snapshot.id
    const exec:Execution={
      signal,timeout:snapshot.options.timeoutSec*1000,
      onPid:pid=>s.update(id,tx=>{
        const found=tx.room.active.find(j=>j.id===run.id)
        if(!found)throw new Error('回合已被撤销')
        found.pid=pid
      })
    }
    let output:Output|undefined
    const settle=(r:Room)=>{
      r.active=r.active.filter(j=>j.id!==run.id)
      const u=r.usage[run.actor]
      if(u){
        if(output?.thread&&r.options.sessions==='thread')r.sessions[run.actor].external=output.thread
        u.ms+=Date.now()-run.startedAt
        u.samples=(u.samples??u.received)+1
        if(output?.usage){
          u.received++
          u.input+=output.usage.input
          u.output+=output.usage.output
        }
      }
    }
    const current=()=>!signal.aborted&&!this.closed&&s.get(id).active.some(a=>a.id===run.id)
    try {
      if(run.kind==='check'){
        const checkRoom=snapshot.engine==='demo'&&this.config.sandbox===false?{...snapshot,options:{...snapshot.options,check:'static' as const}}:snapshot
        output={data:await (this.config.verify??verify)(s,checkRoom,exec)}
      }else if(snapshot.engine==='demo')output=await simulate(snapshot,run,signal,this.config.demoMs)
      else {
        const actor=snapshot.team.find(a=>a.id===run.actor)!
        const agent=run.request?{...actor,model:run.request.model,effort:run.request.effort}:actor
        const prompt=promptFor(s,snapshot,run,agent)
        const record=snapshot.sessions[agent.id]
        const session=snapshot.options.sessions==='thread'?{dir:join(s.dir,'sessions',record.id),thread:record.external}:undefined
        output=await (this.config.invoke??invoke)({...exec,prompt,kind:run.kind,agent,session},snapshot,run)
      }
      if(!current())return
      s.update(id,tx=>{
        settle(tx.room)
        delete tx.room.failures[run.key]
        applyTurn(s,tx,run,snapshot.files,output!.data)
      })
    } catch(error) {
      if(!current())return
      s.update(id,tx=>{
        const r=tx.room
        settle(r)
        const reason=redact(error instanceof Error?error.message:String(error)).slice(0,650)
        const count=(r.failures[run.key]?.count||0)+1
        const retry=count<3&&(!(error instanceof RunError)||error.retry)
        const ms=(this.config.backoff??2500)*Math.pow(3,count-1)
        r.failures[run.key]={reason,count,retryAt:Date.now()+ms}
        tx.note({actor:'system',kind:'error',body:(r.team.find(a=>a.id===run.actor)?.name||'验收')+' · '+reason+(retry?'。将在 '+Math.ceil(ms/1000)+' 秒后重试。':''),task:run.task,run:run.id})
        if(!retry)gate(tx,{type:'error',actor:run.actor,reason,task:run.task,runKey:run.key})
      })
    }
  }
  async shutdown() {
    this.closed=true
    clearTimeout(this.#timer)
    this.store.events.off('change',this.#change)
    const tickets=[...this.running.values()]
    for(const t of tickets)t.ctrl.abort()
    await Promise.allSettled(tickets.map(t=>t.promise))
    // Graceful stop: retry only uncommitted work on the next startup, after confirmed process exit.
    for(const id of new Set(tickets.map(t=>t.roomId))){
      const r=this.store.get(id)
      if(r.active.length&&!r.active.some(j=>j.pid&&alive(j.pid)))this.store.update(id,tx=>{
        tx.room.active=[]
        tx.system('服务已正常停止，重新启动后继续尚未完成的回合。')
      })
    }
  }
}
