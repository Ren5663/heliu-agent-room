import {language} from '../../shared/language.ts'
import {tr} from './i18n.ts'
import {utilityProcess} from 'electron'
import type {UtilityProcess} from 'electron'
import {ClientError,insist} from '../../server/validate.ts'
import type {Command,Reply,Service} from './service.ts'

type Pending={resolve:(reply:Reply)=>void;reject:(e:Error)=>void;timeout:NodeJS.Timeout}
export class ServiceClient implements Service {
  #entry:string
  #notify:()=>void
  #worker?:UtilityProcess
  #seq=0
  #calls=new Map<number,Pending>()
  #closing?:Promise<void>
  get running(){return !!this.#worker}
  constructor(entry:string,onExit:()=>void){
    this.#entry=entry
    this.#notify=onExit
  }
  #spawn(){
    const child=utilityProcess.fork(this.#entry,[],{stdio:'ignore',serviceName:'Heliu Local Host'})
    this.#worker=child
    child.on('message',({id,reply}:{id:number;reply:Reply})=>{
      if(this.#worker!==child)return
      const waiter=this.#calls.get(id)
      if(!waiter)return
      this.#calls.delete(id)
      clearTimeout(waiter.timeout)
      if(reply.error)waiter.reject(new ClientError(reply.error))
      else waiter.resolve(reply)
    })
    child.once('exit',()=>{
      if(this.#worker!==child)return
      this.#worker=undefined
      for(const p of this.#calls.values()){
        clearTimeout(p.timeout)
        p.reject(new ClientError(tr('本机服务已退出，请重新启动本机。')))
      }
      this.#calls.clear()
      this.#notify()
    })
  }
  async send(cmd:Command){
    if((cmd.op==='boot'||cmd.op==='transfer')&&!this.#worker&&!this.#closing)this.#spawn()
    const worker=this.#worker
    insist(worker,tr('本机服务尚未启动'))
    const id=++this.#seq
    return new Promise<Reply>((resolve,reject)=>{
      const timeout=setTimeout(()=>{
        this.#calls.delete(id)
        if(cmd.op==='boot'||cmd.op==='close'||cmd.op==='transfer')worker.kill()
        reject(new ClientError(tr('本机服务未及时响应。')))
      },cmd.op==='transfer'?150000:cmd.op==='boot'?38000:12000)
      this.#calls.set(id,{resolve,reject,timeout})
      try{worker.postMessage({cmd,id,lang:language()})}
      catch{clearTimeout(timeout);this.#calls.delete(id);reject(new ClientError(tr('本机服务已中断。')))}
    })
  }
  async close(){
    if(this.#closing)return this.#closing
    const child=this.#worker
    if(!child)return
    this.#closing=(async()=>{
      const exited=new Promise<void>(done=>child.once('exit',()=>done()))
      try{await this.send({op:'close'})}catch{if(this.#worker===child)child.kill()}
      const timer=setTimeout(()=>{if(this.#worker===child)child.kill()},3000)
      await exited
      clearTimeout(timer)
    })().finally(()=>{this.#closing=undefined})
    return this.#closing
  }
}
