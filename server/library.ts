import {tr} from './i18n.ts'
import type {Store} from './store.ts'
import type {Entry} from '../shared/studio.ts'
import {insist,uid,str} from './validate.ts'

type Kind='rule'|'workflow'|'portfolio'|'program-input'|'watch'|'note'|'gate'|'comparison'|'aside'|'assessment'|'inspection'
export function library<T extends Entry>(store:Store,kind:Kind){
  const db=store.db
  function find(id:string){
    const raw=db.prepare('SELECT data FROM studio WHERE kind=? AND id=?').get(kind,id)
    return raw?JSON.parse(String(raw.data)) as T:undefined
  }
  function current(data:Record<string,unknown>){
    const v=find(str(data.id,tr('记录编号'),64))
    insist(v&&v.rev===data.rev,tr('数据已更新或移除，请核对后重试'),409)
    return v
  }
  function save(body:Omit<T,keyof Entry>,prev?:Entry,limit=100){
    if(!prev)insist(Number(db.prepare('SELECT count(*) AS n FROM studio WHERE kind=?').get(kind)?.n)<limit,tr('已达数量上限，请先清理历史记录'),409)
    const id=prev?.id??uid()
    const entry={...body,id,at:Date.now(),rev:(prev?.rev??0)+1} as T
    if(prev){
      const res=db.prepare("UPDATE studio SET data=? WHERE kind=? AND id=? AND json_extract(data,'$.rev')=?").run(JSON.stringify(entry),kind,id,prev.rev)
      insist(res.changes,tr('这条记录已更新，请重新核对'),409)
    }else db.prepare('INSERT INTO studio(kind,id,data) VALUES(?,?,?)').run(kind,id,JSON.stringify(entry))
    store.notifyAssistant()
    return entry
  }
  function remove(data:Record<string,unknown>){
    const entry=current(data)
    db.prepare('DELETE FROM studio WHERE kind=? AND id=?').run(kind,entry.id)
    store.notifyAssistant()
    return {id:entry.id,removed:true}
  }
  const list=()=>db.prepare('SELECT data FROM studio WHERE kind=? ORDER BY rowid DESC').all(kind).map(row=>JSON.parse(String(row.data)) as T)
  return {save,remove,find,current,list}
}
/** Machine-only state. Never exported, restored, or used as a source of worker instructions. */
export function getLocal<T>(s:Store,key:string,fallback:T):T{
  const row=s.db.prepare('SELECT data FROM local_state WHERE id=?').get(key)
  return row?JSON.parse(String(row.data)):fallback
}
export function setLocal(s:Store,key:string,value:unknown,quiet=false){
  if(value===undefined)s.db.prepare('DELETE FROM local_state WHERE id=?').run(key)
  else s.db.prepare('INSERT INTO local_state VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(key,JSON.stringify(value))
  if(!quiet)s.notifyAssistant()
}
