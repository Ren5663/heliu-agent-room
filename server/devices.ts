import {tr} from './i18n.ts'
import type {Scope} from '../shared/studio.ts'
import {readScope} from './access.ts'
import { randomBytes,randomUUID } from 'node:crypto'
import { networkInterfaces } from 'node:os'
import { isIPv4 } from 'node:net'
import { hash, insist, str } from './validate.ts'
import type { Store } from './store.ts'

export function tailRange(ip:string) {
  if(!isIPv4(ip))return false
  const [a,b]=ip.split('.').map(Number)
  return a===100&&b>=64&&b<=127
}
export function tailAddress() {
  const nic=networkInterfaces().tailscale0
  const ip=nic?.find(row=>row.family==='IPv4'&&!row.internal&&tailRange(row.address))?.address
  insist(ip,tr('未找到 tailscale0 的 IPv4 地址。服务不会改为监听公网地址。'))
  return ip
}
export class Devices {
  s:Store
  tickets=new Map<string,{expires:number;viewer:boolean;remote:boolean;ip?:string;setup?:boolean;scope?:Scope}>()
  // Optional setup permission exists only for the paired device, in memory.
  // It is never restored on restart, copied to a replacement or encoded in a URL.
  #setup=new Map<string,number>()
  setupUntil(id:string){
    const until=this.#setup.get(id)
    if(until&&until<=Date.now())this.#setup.delete(id)
    return this.#setup.get(id)??0
  }
  attempts=new Map<string,{until:number;count:number}>()
  constructor(store:Store) {
    this.s=store
    store.db.exec('CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY,digest TEXT NOT NULL UNIQUE,name TEXT NOT NULL,created INTEGER NOT NULL,expires INTEGER NOT NULL,viewer INTEGER NOT NULL,peer TEXT NOT NULL)')
    store.db.exec('CREATE TABLE IF NOT EXISTS device_scopes(id TEXT PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,data TEXT NOT NULL)')
    store.db.prepare('DELETE FROM devices WHERE expires<=?').run(Date.now())
  }
  issue(viewer=false,remote=false,ip?:string,setup=false,access?:unknown) {
    const scope=readScope(this.s,access)
    if(scope)viewer=true
    insist(!setup||!viewer,tr('只读设备不能获得安装权限'))
    if(ip)insist(remote&&tailRange(ip),tr('请提供接收设备的 Tailscale IPv4 地址'))
    for(const [ticket,v] of this.tickets)if(v.expires<=Date.now())this.tickets.delete(ticket)
    const ticket=randomBytes(20).toString('base64url')
    this.tickets.set(ticket,{expires:Date.now()+10*60_000,viewer,remote,ip,setup,scope})
    return ticket
  }
  pair(value:unknown,name:unknown,persist:boolean,peer='local') {
    for(const [ip,a] of this.attempts)if(a.until<Date.now())this.attempts.delete(ip)
    const limit=this.attempts.get(peer)??{until:Date.now()+60_000,count:0}
    this.attempts.set(peer,limit)
    insist(++limit.count<=10,tr('配对尝试过多，请一分钟后再试'),429)
    const ticket=str(value,tr('登录码'),80)
    const label=str(name??'浏览器',tr('设备名称'),60)
    const t=this.tickets.get(ticket)
    insist(t&&t.expires>Date.now()&&t.remote===(peer!=='local')&&(!t.ip||t.ip===peer),tr('配对码无效、已过期或设备不匹配，请重新生成'),401)
    this.tickets.delete(ticket)
    this.attempts.delete(peer)
    const now=Date.now()
    const key=randomBytes(32).toString('base64url')
    const expires=Math.min(now+(persist?30:1)*86400000,t.scope?.until??Infinity)
    const id=randomUUID()
    this.s.atomic(()=>{
      const digest=t.scope?hash('restricted/'+key):hash(key)
      this.s.db.prepare('INSERT INTO devices VALUES(?,?,?,?,?,?,?)').run(id,digest,label,now,expires,t.viewer?1:0,peer)
      if(t.scope)this.s.db.prepare('INSERT INTO device_scopes VALUES(?,?)').run(id,JSON.stringify(t.scope))
    })
    if(t.setup&&!t.viewer){
      for(const [key,value] of this.#setup)if(value<=now)this.#setup.delete(key)
      this.#setup.set(id,now+10*60_000)
    }
    return {key,expires,viewer:t.viewer}
  }
  get(key:string,peer='local') {
    if(!key||key.length>100)return undefined
    const full=this.s.db.prepare('SELECT id,name,created,expires,viewer FROM devices WHERE digest=? AND expires>? AND peer=?').get(hash(key),Date.now(),peer)
    if(full)return {id:String(full.id),name:String(full.name),created:Number(full.created),expires:Number(full.expires),viewer:Number(full.viewer),scope:undefined as Scope|undefined}
    const row=this.s.db.prepare('SELECT d.id,d.name,d.created,d.expires,a.data FROM devices d INNER JOIN device_scopes a ON a.id=d.id WHERE d.digest=? AND d.expires>? AND d.peer=? AND d.viewer=1').get(hash('restricted/'+key),Date.now(),peer)
    if(!row)return
    return {id:String(row.id),name:String(row.name),created:Number(row.created),expires:Number(row.expires),viewer:1,scope:JSON.parse(String(row.data)) as Scope}
  }
  list() {
    return this.s.db.prepare('SELECT id,name,created,expires,viewer,peer FROM devices WHERE expires>? ORDER BY created DESC').all(Date.now()).map(d=>{const scope=this.s.db.prepare('SELECT data FROM device_scopes WHERE id=?').get(d.id);return {...d,id:String(d.id),viewer:Number(d.viewer),name:String(d.name),expires:Number(d.expires),created:Number(d.created),peer:String(d.peer),scope:scope?JSON.parse(String(scope.data)) as Scope:undefined}})
  }
  drop(id:string) {
    const changes=this.s.db.prepare('DELETE FROM devices WHERE id=?').run(id).changes
    this.#setup.delete(id)
    if(changes)this.s.events.emit('revoked',id)
    return changes
  }
}
