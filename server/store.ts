import {language} from '../shared/language.ts'
import {tr} from './i18n.ts'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { EventEmitter } from 'node:events'
import {stopReceipts} from './journal.ts'
import {observe} from './conversation.ts'
import { summarize } from '../shared/types.ts'
import type { Note, Message, Room, Summary } from '../shared/types.ts'
import { hash, insist, ClientError } from './validate.ts'

export interface Tx {
  room: Room
  note: (e:Note)=>void
  system: (body:string, task?:string)=>void
}

export class Store {
  db:DatabaseSync
  lock:DatabaseSync
  events=new EventEmitter()
  dir:string
  constructor(dir:string) {
    this.dir=resolve(dir)
    mkdirSync(this.dir,{recursive:true,mode:0o700})
    // Separate lock file. A crash automatically releases SQLite's OS file lock.
    this.lock=new DatabaseSync(resolve(this.dir,'writer.lock'))
    try {this.lock.exec('BEGIN EXCLUSIVE')} catch {
      this.lock.close()
      throw new Error(tr('这个数据目录正在使用中。请连接原服务或指定其他目录'))
    }
    this.db=new DatabaseSync(resolve(this.dir,'rooms.sqlite'))
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA synchronous=FULL;
      PRAGMA temp_store=MEMORY;
      PRAGMA foreign_keys=ON;
      PRAGMA busy_timeout=2000;
      CREATE TABLE IF NOT EXISTS rooms(id TEXT PRIMARY KEY, updated INTEGER NOT NULL, summary TEXT NOT NULL, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY, room TEXT NOT NULL REFERENCES rooms(id), data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS room_events ON events(room,seq);
      CREATE TABLE IF NOT EXISTS blobs(hash TEXT PRIMARY KEY, value TEXT NOT NULL, bytes INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS versions(room TEXT NOT NULL REFERENCES rooms(id), hash TEXT NOT NULL REFERENCES blobs(hash), PRIMARY KEY(room,hash));
      CREATE TABLE IF NOT EXISTS requests(key TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, response TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS past(room TEXT NOT NULL REFERENCES rooms(id), cycle INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(room,cycle));
      CREATE TABLE IF NOT EXISTS teams(id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS assistant_profile(id INTEGER PRIMARY KEY CHECK(id=1), rev INTEGER NOT NULL, model TEXT);
      CREATE TABLE IF NOT EXISTS conversation(seq INTEGER PRIMARY KEY, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS intake(id TEXT PRIMARY KEY, state TEXT NOT NULL,
        summary TEXT GENERATED ALWAYS AS (json_object('seq',data->'$.seq','at',data->'$.at',
          'title',data->'$.title','planner',data->'$.planner','reason',data->'$.reason')) STORED,
        data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS studio(kind TEXT NOT NULL,id TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(kind,id));
      CREATE TABLE IF NOT EXISTS local_state(id TEXT PRIMARY KEY,data TEXT NOT NULL);
      PRAGMA user_version=1;
    `)
    this.events.setMaxListeners(0)
  }
  close() { this.db.close(); this.lock.close() }
  get(id:string):Room {
    const row=this.db.prepare('SELECT data FROM rooms WHERE id=?').get(id)
    insist(row,tr('协作空间不存在'),404)
    const r=JSON.parse(String(row.data)) as Room
    r.sessions??={}
    r.options.sessions??='isolated'
    return r
  }
  list():Summary[] {
    return this.db.prepare('SELECT summary FROM rooms ORDER BY updated DESC, rowid DESC').all().map(x=>{
      const v=JSON.parse(String(x.summary)) as Summary
      // Pre-1.1 snapshots remain usable without rewriting old rooms.
      // Refresh short-lived labels on demand, without rewriting stored history.
      if(v.status==='running'&&v.progress?.language!==language())return summarize(this.get(v.id))
      return v.progress||v.archived||v.status==='cancelled'||v.status==='finished'?v:summarize(this.get(v.id))
    })
  }
  snapshot(room:Room){
    this.db.prepare('INSERT OR IGNORE INTO past(room,cycle,data) VALUES(?,?,?)').run(room.id,room.cycle,JSON.stringify(room))
  }
  past(id:string,cycle:number):Room {
    const row=this.db.prepare('SELECT data FROM past WHERE room=? AND cycle=?').get(id,cycle)
    insist(row,tr('没有找到这次计划'),404)
    return JSON.parse(String(row.data))
  }
  history(id:string,limit=-1):Message[] {
    return this.db.prepare('SELECT seq,data FROM events WHERE room=? ORDER BY seq DESC LIMIT ?').all(id,limit)
      .reverse().map(x=>({...JSON.parse(String(x.data)),seq:Number(x.seq)}))
  }
  // A guest comment can be read in the timeline or explicitly quoted by
  // the owner. Never feed it to agents as ambient context. Excluding before
  // LIMIT also prevents a burst of comments displacing real instructions.
  modelHistory(id:string,limit:number):Message[] {
    return this.db.prepare(`SELECT seq,data FROM events WHERE room=?
      AND NOT (json_extract(data,'$.actor')='system' AND json_extract(data,'$.kind')='note')
      ORDER BY seq DESC LIMIT ?`).all(id,limit)
      .reverse().map(x=>({...JSON.parse(String(x.data)),seq:Number(x.seq)}))
  }
  page(id:string,bound:'after'|'before',cursor:number,size=300) {
    const compare=bound==='before'?'<':'>'
    const rows=this.db.prepare('SELECT seq,data FROM events WHERE room=? AND seq '+compare+' ? ORDER BY seq DESC LIMIT ?').all(id,cursor,size+1)
    const messages:Message[]=rows.slice(0,size).reverse().map(x=>({...JSON.parse(String(x.data)),seq:Number(x.seq)}))
    return {messages,earlier:rows.length>size}
  }
  put(id:string,text:string) {
    const sha=hash(text)
    this.db.prepare('INSERT OR IGNORE INTO blobs VALUES(?,?,?)').run(sha,text,Buffer.byteLength(text))
    this.db.prepare('INSERT OR IGNORE INTO versions VALUES(?,?)').run(id,sha)
    return sha
  }
  size(sha:string) {
    const row=this.db.prepare('SELECT bytes FROM blobs WHERE hash=?').get(sha)
    if(!row) throw new Error(tr('缺少交付文件内容'))
    return Number(row.bytes)
  }
  read(id:string, sha:string):string {
    const row=this.db.prepare('SELECT value FROM blobs JOIN versions USING(hash) WHERE room=? AND hash=?').get(id,sha)
    insist(row,tr('未在本协作空间找到文件版本'),404)
    return String(row.value)
  }
  // User requests and room transitions share one transaction and a post-commit notification.
  #changed?:Set<string>
  #cleanups?:Set<()=>void>
  undoOnFailure(fn:()=>void){
    if(!this.#cleanups)throw new Error(tr('请在写入事务中登记临时目录'))
    this.#cleanups.add(fn)
  }
  atomic<T>(fn:()=>T):T {
    if(this.#changed) return fn()
    this.db.exec('BEGIN IMMEDIATE')
    const changed=this.#changed=new Set<string>()
    const cleanups=this.#cleanups=new Set<()=>void>()
    let result:T
    try {
      result=fn()
      if(result instanceof Promise) throw new Error(tr('异步操作不应在事务中执行'))
      this.db.exec('COMMIT')
    } catch(e) {
      this.db.exec('ROLLBACK')
      for(const undo of cleanups)try{undo()}catch{/* Preserve the original error. */}
      throw e
    } finally { this.#changed=undefined;this.#cleanups=undefined }
    for(const id of changed) this.events.emit('change',id)
    return result
  }
  notifyAssistant(){
    if(!this.#changed)throw new Error(tr('请在写入事务中通知助理'))
    this.#changed.add('')
  }
  once<T>(key:string,digest:string,fn:()=>T):T {
    return this.atomic(()=>{
      insist(/^[0-9a-z_-]{12,128}$/i.test(key),tr('请提供有效的幂等请求标识'))
      const old=this.db.prepare('SELECT fingerprint,response FROM requests WHERE key=?').get(key)
      if(old){
        if(old.fingerprint!==digest) throw new ClientError(tr('同一请求标识不能用于不同操作'),409)
        return JSON.parse(String(old.response))
      }
      const result=fn()
      this.db.prepare('INSERT INTO requests VALUES(?,?,?,?)').run(key,digest,JSON.stringify(result),Date.now())
      return result
    })
  }
  update(id:string,fn:(t:Tx)=>void,initial?:Room):Room {
    return this.atomic(()=>{
      if(initial) this.db.prepare('INSERT INTO rooms VALUES(?,?,?,?)').run(id,initial.createdAt,'{}','{}')
      const room=initial??this.get(id)
      const note=(e:Note)=>{
        if(e.kind!=='start'&&(e.actor!=='system'||['finish','check','decision','error'].includes(e.kind)))room.posts=(room.posts??0)+1
        const event:Omit<Message,'seq'>={...e,at:Date.now(),room:room.id,cycle:room.cycle}
        const seq=Number(this.db.prepare('INSERT INTO events(room,data) VALUES(?,?)').run(id,JSON.stringify(event)).lastInsertRowid)
        if(e.run&&e.kind!=='start'){
          const entry=room.receipts?.find(row=>row.id===e.run)
          if(entry)entry.sequence=seq
        }
        observe(this,room,e)
      }
      fn({room,note,system:(body,task)=>note({kind:'system',actor:'system',body,task})})
      if(room.status!=='running')delete room.quotaUntil
      stopReceipts(room)
      room.rev++
      room.updatedAt=Date.now()
      this.db.prepare('UPDATE rooms SET updated=?,summary=?,data=? WHERE id=?').run(room.updatedAt,JSON.stringify(summarize(room)),JSON.stringify(room),id)
      this.#changed!.add(id)
      return room
    })
  }
}
