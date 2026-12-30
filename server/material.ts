import {tr} from './i18n.ts'
import type {Manifest,Room,Run} from '../shared/types.ts'
import type {Store} from './store.ts'
import {insist,str,safePath} from './validate.ts'
import {createTwoFilesPatch} from 'diff'
import type {Card} from '../shared/types.ts'

// Queries run against content-addressed room versions. The grammar has no regular
// expressions supplied by users, shell commands, host paths, URLs or filesystem reads.
export function parseRead(query:unknown,files:Manifest){
  const q=str(query,tr('查阅请求'),248)
  if(q.startsWith('?'))return {kind:'find' as const,term:str(q.slice(1),tr('关键字'),100)}
  const parts=/^([^:]+)(?::(\d{1,7})(?:-(\d{1,7}))?)?$/u.exec(q)
  insist(parts,tr('使用相对路径、路径:起始行-结束行，或 ?关键字'))
  const path=safePath(parts[1])
  insist(Object.hasOwn(files,path),tr('只能查阅当前协作空间文件清单中的文件'))
  const start=Number(parts[2]||1),end=parts[3]?Number(parts[3]):start+199
  insist(start>=1&&end>=start&&end-start<400,tr('行号从 1 开始，一次最多 400 行'))
  return {kind:'file' as const,path,start,end}
}
export function rememberReads(r:Room,run:Run,values:unknown,files:Manifest) {
  insist(Array.isArray(values)&&values.length>=1&&values.length<=8,tr('请在 read 指明 1–8 个文件、片段或关键字'))
  const list=values.map(x=>str(x,tr('查阅请求'),248))
  for(const value of list)parseRead(value,files)
  r.lookups??={}
  const current=r.lookups[run.key]
  insist(!current||current.requests.join('\n')!==list.join('\n'),tr('不要原样重复上轮查阅请求。请使用已提供的片段或另选行号'))
  const count=(current?.count??0)+1
  if(count>5){
    delete r.lookups[run.key]
    return false
  }
  r.lookups[run.key]={requests:list,count}
  return true
}
export function readResults(store:Store,r:Room,run:Run,files:Manifest){
  const lookup=r.lookups?.[run.key]
  if(!lookup)return undefined
  let remaining=30000
  const snippets:Record<string,string>=Object.create(null)
  for(const request of lookup.requests){
    if(remaining<=0){snippets[request]=tr('本轮查阅字数达上限，请拆分请求');continue}
    let q
    try{q=parseRead(request,files)}catch{snippets[request]=tr('文件已变化，请重新核对清单');continue}
    const limit=Math.min(remaining,15000)
    if(q.kind==='file'){
      const lines=store.read(r.id,files[q.path]).split('\n')
      const left=q.start-1
      const range=lines.slice(left,q.end).join('\n')
      snippets[request]=tr('共 {0} 行，从第 {1} 行起\n',lines.length,q.start)+range.slice(0,limit)+(range.length>limit?tr('\n[本次内容有截断]'):'')
    }else{
      const rows:string[]=[]
      const word=q.term.toLowerCase()
      let bytes=0
      let matches=0
      for(const [path,sha] of Object.entries(files)){
        const lines=store.read(r.id,sha).split('\n')
        for(let i=0;i<lines.length;i++){
          const at=lines[i].toLowerCase().indexOf(word)
          if(at===-1)continue
          matches++
          if(rows.length>=50||bytes>=limit)continue
          const result=path+':'+(i+1)+'  '+lines[i].slice(Math.max(0,at-75),at+word.length+120)
          rows.push(result)
          bytes+=result.length
        }
      }
      snippets[request]=tr('共命中 {0}',matches)+tr(' 行，以下为匹配摘要\n')+rows.join('\n').slice(0,limit)
    }
    remaining-=snippets[request].length
  }
  return {round:lookup.count,snippets}
}
export function changedExcerpts(store:Store,r:Room,card:Card){
  let remaining=18000
  return card.changes.map(c=>{
    const before=c.before?store.read(r.id,c.before):''
    const after=c.after?store.read(r.id,c.after):''
    if(!before)return {path:c.path,kind:'create',lines:after.split('\n').length}
    if(!after)return {path:c.path,kind:'delete',prior:before.slice(0,Math.max(0,Math.min(600,remaining)))}
    if(remaining<=0)return {path:c.path,kind:'change',truncated:true}
    const diff=createTwoFilesPatch('a/'+c.path,'b/'+c.path,before,after,'','',{timeout:60,context:3})
    if(!diff)return {path:c.path,kind:'change',truncated:true}
    const patch=diff.slice(0,Math.min(6000,remaining))
    remaining-=patch.length
    return {path:c.path,kind:'change',patch,truncated:patch.length<diff.length}
  })
}
