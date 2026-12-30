import {tr} from './i18n.ts'
import type {Store} from './store.ts'
import type {SearchHit} from '../shared/studio.ts'
import type {Message,Room,Summary} from '../shared/types.ts'
import type {AssistantMessage} from '../shared/assistant.ts'
import {nameOf} from '../shared/types.ts'
import {evidence,proofs} from '../shared/journal.ts'
import {insist,num,str,oneOf} from './validate.ts'

// A connection-local index. It is excluded from SQLite backups, disappears on
// close and has separate buckets for the assistant, room text and file bodies.
// We authorize the bucket *before* looking it up, including for counts and limits.
const MiB=1024*1024
const maxIndex=12*MiB
const maxScan=32*MiB
const pageSize=100
const indexes=new WeakMap<Store,SearchIndex>()
type Result=Omit<SearchHit,'body'>
type Article=Result&{body:string}
type Bucket={rev:string;size:number;more:boolean}
const decisions=['decision','approve','revise','check','handoff']
const rank=(h:Result)=>h.validity==='current'?0:h.validity==='superseded'?3:h.validity==='history'?2:1
function compare(a:Result,b:Result){
  return rank(a)-rank(b)||b.at-a.at||(b.seq??0)-(a.seq??0)
}
function* privatePosts(s:Store):Generator<Article>{
  for(const row of s.db.prepare('SELECT seq,body FROM conversation ORDER BY seq DESC').iterate()){
    const a=JSON.parse(String(row.body)) as AssistantMessage
    yield {type:'assistant',title:tr('你的助理 · {0}',(a.title??tr('对话'))),at:a.at,seq:Number(row.seq),room:a.room,cycle:a.cycle,body:a.body}
  }
}
function* files(s:Store,r:Room):Generator<Article>{
  for(const [path,hash] of Object.entries(r.files)){
    yield {type:'file',room:r.id,title:r.title,at:r.updatedAt,cycle:r.cycle,path,hash,body:path+'\n'+s.read(r.id,hash)}
  }
}
function* contents(r:Room,past=false):Generator<Article>{
  const base={room:r.id,title:r.title,cycle:r.cycle,at:r.updatedAt}
  yield {...base,type:'room',body:r.title+'\n'+r.goal,validity:past?'history':undefined}
  for(const q of r.requirements??[]){
    const state=evidence(r,q).state
    const validity=past?'history':state==='stale'?'superseded':'current'
    yield {...base,type:'criterion',ref:q.id,validity,body:[q.id,q.body,proofs[state],q.confirmation?.text].filter(Boolean).join(' · ')}
  }
  for(const c of r.cards){
    yield {...base,type:'task',ref:c.id,validity:past?'history':undefined,
      body:[c.id,c.title,c.brief,c.acceptance,c.verdict].filter(Boolean).join(' · ')}
  }
}
function* records(s:Store,room:Room):Generator<Article>{
  yield* contents(room)
  // Only explicit identities (same gate, review of the same task, same
  // requirement) can supersede each other. Unrelated advice stays a record.
  const seen=new Set<string>()
  for(const row of s.db.prepare('SELECT seq,data FROM events WHERE room=? ORDER BY seq DESC').iterate(room.id)){
    const m=JSON.parse(String(row.data)) as Message
    if(m.kind==='start')continue
    const proof=m.actor==='user'&&['approve','revise'].includes(m.kind)&&m.body.match(/^(K[A-Z0-9]+) (人工验收|撤回人工验收)/)
    const subject=proof?'criterion:'+proof[1]:
      m.kind==='decision'&&m.link?'gate:'+m.link:
      m.task&&['approve','revise'].includes(m.kind)?'review:'+m.task:''
    const old=m.cycle!==room.cycle
    const validity=old?'history':!subject?undefined:seen.has(subject)?'superseded':
      m.kind==='revise'||m.kind==='decision'&&m.actor==='system'?undefined:'current'
    if(subject&&!old)seen.add(subject)
    yield {type:'message',room:room.id,title:room.title,at:m.at,kind:m.kind,seq:Number(row.seq),cycle:m.cycle,body:m.body,validity}
  }
  for(const row of s.db.prepare('SELECT data FROM past WHERE room=? ORDER BY cycle DESC').iterate(room.id)){
    yield* contents(JSON.parse(String(row.data)),true)
  }
}
class SearchIndex {
  s:Store
  fullText=true
  size=0
  cache=new Map<string,Bucket>()
  constructor(s:Store){
    this.s=s
    // Keep the regular table as a fallback for Node builds without FTS5.
    s.db.exec('CREATE TEMP TABLE query_docs(id INTEGER PRIMARY KEY,bucket TEXT NOT NULL,raw TEXT,fold TEXT,meta TEXT,category TEXT,decision INTEGER,priority INTEGER,at INTEGER);CREATE INDEX temp.query_owner ON query_docs(bucket)')
    try{
      s.db.exec(`CREATE VIRTUAL TABLE temp.query_fts USING fts5(fold,content='query_docs',content_rowid='id',tokenize='trigram');
        CREATE TEMP TRIGGER index_new AFTER INSERT ON query_docs BEGIN INSERT INTO query_fts(rowid,fold) VALUES (new.id,new.fold); END;
        CREATE TEMP TRIGGER index_old AFTER DELETE ON query_docs BEGIN INSERT INTO query_fts(query_fts,rowid,fold) VALUES ('delete',old.id,old.fold); END;`)
    }catch{this.fullText=false}
  }
  remove(key:string){
    const old=this.cache.get(key)
    if(!old)return
    this.s.db.prepare('DELETE FROM query_docs WHERE bucket=?').run(key)
    this.size-=old.size
    this.cache.delete(key)
  }
  ready(key:string,rev:string,load:()=>Generator<Article>){
    const old=this.cache.get(key)
    if(old?.rev===rev){
      this.cache.delete(key);this.cache.set(key,old)
      return old
    }
    this.remove(key)
    const bucket={rev,size:0,more:false}
    const stmt=this.s.db.prepare('INSERT INTO query_docs(bucket,raw,fold,meta,category,decision,priority,at) VALUES(?,?,?,?,?,?,?,?)')
    this.cache.set(key,bucket)
    try{
      for(const {body,...meta} of load()){
        const size=Buffer.byteLength(body)+380
        if(size+bucket.size>maxIndex){bucket.more=true;break}
        while(this.size+size>maxIndex)this.remove(this.cache.keys().next().value!)
        const decision=meta.type==='criterion'||meta.kind&&decisions.includes(meta.kind)
        stmt.run(key,body,body.toLowerCase(),JSON.stringify(meta),meta.type,decision?1:0,rank(meta),meta.at)
        this.size+=size;bucket.size+=size
      }
    }catch(e){this.remove(key);throw e}
    return bucket
  }
  read(key:string,query:string,filter:string){
    const match=this.fullText&&Array.from(query).length>=3
    // Escaping as a quoted phrase prevents punctuation, quotes or FTS operators
    // from changing the query. Short CJK terms use exact substring matching.
    const sql=`SELECT raw,meta FROM query_docs ${match?'JOIN query_fts ON query_docs.id=query_fts.rowid WHERE query_fts MATCH ? AND':'WHERE'}
      bucket=? AND instr(query_docs.fold,?)>0 AND (?='all' OR category=? OR (?='decision' AND decision=1))
      ORDER BY priority,at DESC,id LIMIT ?`
    const args=match?['"'+query.replaceAll('"','""')+'"']:[]
    return this.s.db.prepare(sql).all(...args,key,query,filter,filter,filter,pageSize+1).map(row=>{
      const original=String(row.raw)
      const at=original.toLowerCase().indexOf(query)
      const body=(at>55?'…':'')+original.slice(Math.max(0,at-55),at+query.length+95)+(original.length>at+query.length+95?'…':'')
      return {...JSON.parse(String(row.meta)),body} as SearchHit
    })
  }
}
export type ReadAccess=(room:string,files:boolean)=>boolean
export function find(s:Store,data:Record<string,unknown>,access?:ReadAccess){
  const query=str(data.query,tr('搜索词'),96).toLowerCase()
  const filter=oneOf(data.filter??'all',['all','file','message','decision','assistant','room','task','criterion'] as const,tr('范围'))
  const allowed=s.list().filter(r=>(!access||access(r.id,false))&&(!data.space||data.space===r.space?.id)&&(!data.room||data.room===r.id))
  const index=indexes.get(s)??new SearchIndex(s)
  indexes.set(s,index)
  let more=false,size=0
  const hits:SearchHit[]=[]
  const add=(key:string,rev:string,load:()=>Generator<Article>)=>{
    if(size>=maxScan){more=true;return}
    const v=index.ready(key,rev,load)
    size+=v.size
    if(v.more)more=true
    hits.push(...index.read(key,query,filter))
    if(hits.length>pageSize){hits.sort(compare).length=pageSize;more=true}
  }
  if(!access&&!data.space&&!data.room&&['assistant','all'].includes(filter)){
    const {seq,n}=s.db.prepare('SELECT MAX(seq) seq,COUNT(*) n FROM conversation').get()!
    add('assistant',String(seq)+'/'+String(n),()=>privatePosts(s))
  }
  const searchRoom=(r:Summary)=>{
    if(filter!=='file')add('room:'+r.id,String(r.rev),()=>records(s,s.get(r.id)))
    if((filter==='all'||filter==='file')&&(!access||access(r.id,true)))add('file:'+r.id,String(r.rev),()=>files(s,s.get(r.id)))
  }
  if(filter!=='assistant')for(const r of allowed){
    if(size>=maxScan){more=true;break}
    searchRoom(r)
  }
  return {hits:hits.sort(compare),more}
}

export function around(s:Store,data:Record<string,unknown>){
  const seq=num(data.seq,1,Number.MAX_SAFE_INTEGER,tr('记录位置'))
  const assistant=data.assistant===true
  const room=assistant?undefined:s.get(str(data.room,tr('协作空间'),36,36))
  const args=room?[room.id,seq]:[seq]
  const query=room?'SELECT seq,data AS text FROM events WHERE room=? AND ':'SELECT seq,body AS text FROM conversation WHERE '
  const rows=[...s.db.prepare(query+'seq<? ORDER BY seq DESC LIMIT 4').all(...args).reverse(),
    ...s.db.prepare(query+'seq>=? ORDER BY seq LIMIT 5').all(...args)]
  insist(rows.some(row=>Number(row.seq)===seq),tr('没有找到该条记录'),404)
  return rows.map(row=>{
    const m=JSON.parse(String(row.text)) as Message|AssistantMessage
    const actor=room?nameOf(room,m.actor):m.actor==='user'?tr('你'):tr('你的助理')
    return {actor,seq:Number(row.seq),body:m.body,at:m.at,kind:m.kind,cycle:m.cycle,room:m.room}
  })
}
