import {inLanguage} from './language.ts'
import {tr} from './i18n.ts'
import {takeAside,stopAside} from './asides.ts'
import {capacityFor,markUnavailable} from './routing.ts'
import {finishReceipt,handoff,hold} from './journal.ts'
import { next, start, applyTurn, create, gate, control } from './flow.ts'
import {roomDirectory,sessionDirectory} from './workspace.ts'
import {plan,receive,ready,recover,outstanding} from './intake.ts'
import type {Host} from './dispatch.ts'
import { Store } from './store.ts'
import { invoke } from './cli.ts'
import type { Output, Invocation } from './cli.ts'
import { promptFor } from './prompt.ts'
import { verify } from './checks.ts'
import { simulate } from './demo.ts'
import { alive, RunError, redact } from './process.ts'
import type { Execution } from './process.ts'
import { insist } from './validate.ts'
import type { Run, Room, CheckResult, Info, Provider } from '../shared/types.ts'
import { chooseRequest } from '../shared/models.ts'

export interface EngineConfig {
  capabilities?:()=>Info['cli']
  desktop?:boolean
  intake?:(call:Invocation)=>Promise<Output>
  concurrency?:number
  demoMs?:number
  sandbox?:boolean
  invoke?:(call:Invocation,room:Room,run:Run)=>Promise<Output>
  verify?:(store:Store,room:Room,exec:Execution)=>Promise<CheckResult>
  backoff?:number
}
type Ticket={roomId:string;inspection?:boolean;aside?:boolean;provider?:Provider;ctrl:AbortController;promise:Promise<void>}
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
        inLanguage(r.language,()=>store.update(s.id,tx=>{
          for(const run of tx.room.active){
            const m=tx.room.team.find(v=>v.id===run.actor)
            if(m)handoff(tx.room,m,m.provider+' / '+(m.model||tr('默认')),tr('服务中断，核实后恢复'))
          }
          gate(tx,{type:'recovery',reason:pids.length?tr('服务已重启。上次的工作进程组可能仍在运行（{0}），请确认已退出后再继续。',pids.join(', ')):tr('上次服务在回合中停止。已保留写入的变更，请确认是否继续未完成的回合。')})
        }))
      } else if(s.status==='running')this.#queue.push(s.id)
    }
    stopAside(store)
    recover(store)
    if(ready(store))this.#queue.push('')
    store.events.on('change',this.#change)
    this.pump()
  }
  #change=(id:string)=>{
    if(!id){
      for(const [key,ticket] of this.running)if(!ticket.roomId&&!ticket.inspection&&!outstanding(this.store,key))ticket.ctrl.abort()
      if(ready(this.store)&&!this.#queue.includes(''))this.#queue.push('')
      this.pump()
      return
    }
    const r=this.store.get(id)
    for(const [key,ticket] of this.running) {
      if(ticket.roomId===id&&(ticket.aside?r.archived||r.status==='cancelled':!r.active.some(j=>j.id===key)))ticket.ctrl.abort()
    }
    if(r.status==='running'&&!this.#queue.includes(id))this.#queue.push(id)
    this.pump()
  }
  #host=():Host=>{
    const cli=this.config.capabilities?.()
    insist(cli,tr('你的助理需要主机提供 CLI 列表'),409)
    return {cli,desktop:this.config.desktop,sandbox:!!this.config.sandbox}
  }
  assistant(data:Record<string,unknown>){
    insist(!this.closed,tr('服务正在停止'),503)
    return receive(this.store,this.#host(),data,(id,cmd)=>this.control(id,cmd))
  }
  create(data:unknown) {
    insist(!this.closed,tr('服务正在停止'),503)
    const running=this.store.list().filter(s=>s.status==='running')
    insist(running.length<20,tr('正在运行的协作空间数量已达上限'),429)
    return create(this.store,data)
  }
  control(id:string,data:unknown) {
    insist(!this.closed,tr('服务正在停止'),503)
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
    if(this.running.size<this.concurrency&&![...this.running.values()].some(v=>v.aside)){
      const item=takeAside(this.store,this.config,[...this.running.values()].map(t=>t.provider))
      if(item?.until)wakeAt=item.until
      else if(item?.key){
        const {key,ctrl,provider,roomId}=item
        const ticket:Ticket={roomId,ctrl,provider,aside:true,promise:Promise.resolve()}
        this.running.set(key,ticket)
        ticket.promise=item.process().finally(()=>{this.running.delete(key);this.pump()})
      }
    }
    while(left>0&&this.#queue.length&&this.running.size<this.concurrency){
      left--
      const id=this.#queue.shift()!
      const r=id?this.store.get(id):undefined
      const key=id?undefined:ready(this.store)
      const queued=key?this.store.db.prepare("SELECT json_extract(data,'$.language') AS language, json_extract(data,'$.planner.provider') AS provider FROM intake WHERE id=?").get(key):undefined
      // A single tick can start work from several devices. Never inherit the
      // language of whichever HTTP request happened to schedule the tick.
      inLanguage(r?.language??queued?.language,()=>{
        const router=capacityFor(this.store,Array.from(this.running.values(),t=>t.provider),this.config.capabilities?.())
        if(!r){
          if(!key)return
          // One coordinator at a time, sharing the host's worker limit with rooms.
          if([...this.running.values()].some(t=>!t.roomId)){this.#queue.push('');return}
          const provider=queued?.provider as Provider
          const available=router.route(provider,false)
          if(available.until){wakeAt=Math.min(wakeAt,available.until);this.#queue.push('');return}
          const ctrl=new AbortController()
          const ticket:Ticket={roomId:'',provider,ctrl,promise:Promise.resolve()}
          this.running.set(key,ticket)
          const call=this.config.intake??(this.config.invoke?async()=>{throw new Error(tr('未提供助理模拟回复'))}:invoke)
          ticket.promise=plan(this.store,key,this.#host,async request=>{
            if(available.problem)throw new RunError(available.problem,false)
            try{return await call(request)}
            catch(e){if(e instanceof RunError&&e.fault&&!ctrl.signal.aborted)this.store.atomic(()=>markUnavailable(this.store,provider,e.fault!));throw e}
          },ctrl.signal)
            .catch(e=>console.error(tr('无法处理发给助理的请求'),redact(String(e)).slice(0,100)))
            .finally(()=>{this.running.delete(key);this.pump()})
          left=this.#queue.length
          return
        }
        // Pausing or replanning invalidates a turn before its process group has exited.
        // Wait for cleanup before reusing any of the room's CLI session directories.
        if([...this.running.values()].some(t=>t.roomId===id&&t.ctrl.signal.aborted)){
          this.#queue.push(id)
          return
        }
        if(r.status!=='running')return
        const {job,block,wakeAt:retry,waiting,reserved}=next(r,Date.now(),router.wait,router.reserve)
        if(waiting){
          this.store.update(id,tx=>{tx.room.status='waiting';tx.room.gate=waiting})
        }else if(block) {
          this.store.update(id,tx=>gate(tx,{type:block,reason:reserved?tr('剩余回合已为复核和汇报预留，请追加回合或减少预留。'):block==='budget'?tr('本轮回合已用完，请查看进度，确认是否追加回合。'):tr('当前没有可执行的任务。请核对任务依赖或重新规划。')}))
        } else if(job) {
          let request:Run['request']
          if(r.engine==='live'&&job.actor!=='system'){
            const agent=r.team.find(m=>m.id===job.actor)!
            const route=router.route(agent.provider)
            if(route.problem){
              this.store.update(id,tx=>{
                const details={type:'error' as const,runKey:job.key,task:job.task,actor:job.actor,reason:route.problem!}
                if(!hold(tx,details,'task'))gate(tx,details)
              })
              return
            }
            const selected=route.backup?{...agent,...route.backup}:agent
            try{
              request=chooseRequest(r,job,selected,this.config.capabilities?.()[selected.provider])
              if(route.backup)request.backupFor=agent.provider
            }
            catch(e){
              this.store.update(id,tx=>gate(tx,{type:'error',runKey:job.key,task:job.task,actor:job.actor,reason:e instanceof Error?e.message:tr('请检查智能体的模型设置')}))
              return
            }
          }
          const updated=this.store.update(id,tx=>start(tx,job,request))
          const run=updated.active.at(-1)!
          const ctrl=new AbortController()
          const ticket:Ticket={roomId:id,provider:request?.provider,ctrl,promise:Promise.resolve()}
          this.running.set(run.id,ticket)
          ticket.promise=this.#run(updated,run,ctrl.signal)
            .catch(e=>{console.error(tr('无法记录回合结果'),id,redact(String(e)).slice(0,180))})
            .finally(()=>{this.running.delete(run.id);this.pump()})
          left=this.#queue.length
        } else {
          if(retry)wakeAt=Math.min(wakeAt,retry)
          // One update per change of state, including rooms that share a
          // depleted account but have never called it themselves.
          const until=retry&&!r.active.length&&router.cooldowns.has(retry)?retry:undefined
          if(r.quotaUntil!==until)this.store.update(id,tx=>{tx.room.quotaUntil=until})
          else this.#queue.push(id)
        }
      })
    }
    if(wakeAt!==Infinity&&this.running.size<this.concurrency)this.#timer=setTimeout(()=>this.pump(),Math.max(1,wakeAt-Date.now()))
  }
  async #run(snapshot:Room,run:Run,signal:AbortSignal) {
    const s=this.store, id=snapshot.id
    const exec:Execution={
      signal,timeout:snapshot.options.timeoutSec*1000,
      onPid:pid=>s.update(id,tx=>{
        const found=tx.room.active.find(j=>j.id===run.id)
        if(!found)throw new Error(tr('回合已被撤销'))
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
      const workspace=snapshot.assistant?roomDirectory(s.dir,snapshot):undefined
      if(run.kind==='check'){
        const checkRoom=snapshot.engine==='demo'&&this.config.sandbox===false?{...snapshot,options:{...snapshot.options,check:'static' as const}}:snapshot
        output={data:await (this.config.verify??verify)(s,checkRoom,exec)}
      }else if(snapshot.engine==='demo')output=await simulate(snapshot,run,signal,this.config.demoMs)
      else {
        const actor=snapshot.team.find(a=>a.id===run.actor)!
        const agent=run.request?{...actor,provider:run.request.provider,model:run.request.model,effort:run.request.effort}:actor
        const prompt=promptFor(s,snapshot,run,agent)
        const record=snapshot.sessions[agent.id]
        const session=snapshot.options.sessions==='thread'?{dir:sessionDirectory(s.dir,snapshot,record.id),thread:record.external}:undefined
        output=await (this.config.invoke??invoke)({...exec,prompt,kind:run.kind,agent,session,workspace},snapshot,run)
      }
      if(!current())return
      s.update(id,tx=>{
        if(output?.thread&&tx.room.options.sessions==='thread'){
          const actor=tx.room.sessions[run.actor]
          insist(actor&&(!actor.external||actor.external===output.thread)&&
            !Object.entries(tx.room.sessions).some(([k,v])=>k!==run.actor&&v.provider===actor.provider&&v.external===output!.thread),
            tr('收到重复或不匹配的 CLI 会话标识，已拒绝合并。'))
        }
        settle(tx.room)
        delete tx.room.failures[run.key]
        applyTurn(s,tx,run,snapshot.files,output!.data)
        finishReceipt(tx.room,run)
      })
    } catch(error) {
      if(!current())return
      if(output?.thread)output={...output,thread:undefined}
      s.update(id,tx=>{
        const r=tx.room
        settle(r)
        const reason=redact(error instanceof Error?error.message:String(error)).slice(0,650)
        finishReceipt(r,run,'failed',reason)
        const count=(r.failures[run.key]?.count||0)+1
        const fault=error instanceof RunError?error.fault:undefined
        if(fault&&run.request)markUnavailable(s,run.request.provider,fault)
        const retry=count<3&&(!(error instanceof RunError)||error.retry||fault==='quota')
        const ms=(this.config.backoff??2500)*Math.pow(3,count-1)
        r.failures[run.key]={reason,count,retryAt:fault?0:Date.now()+ms}
        tx.note({actor:'system',kind:'error',body:(r.team.find(a=>a.id===run.actor)?.name||tr('验收'))+' · '+reason+(fault==='quota'&&retry?tr('。请等待共享额度恢复，或使用已授权的备用模型。'):retry?tr('。将在 {0} 秒后重试。',Math.ceil(ms/1000)):''),task:run.task,run:run.id})
        if(!retry){
          const details={type:'error' as const,actor:run.actor,reason,task:run.task,runKey:run.key}
          if(!fault||!hold(tx,details,'task'))gate(tx,details)
        }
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
    if(tickets.some(t=>!t.roomId))recover(this.store)
    for(const id of new Set(tickets.map(t=>t.roomId).filter(Boolean))){
      const r=this.store.get(id)
      if(r.active.length&&!r.active.some(j=>j.pid&&alive(j.pid)))this.store.update(id,tx=>{
        tx.room.active=[]
        tx.system(tr('服务已正常停止。重启后会继续未完成的回合。'))
      })
    }
  }
}
