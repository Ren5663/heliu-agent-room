import {tr} from './i18n.ts'
import {useState,useMemo,useLayoutEffect,useRef} from 'react'
import {structuredPatch} from 'diff'
import {ChevronUp,ChevronDown,Search} from 'lucide-react'
import {IconBtn} from './ui.tsx'

export function PlainFile({text}:{text:string}){
  const [query,search]=useState('')
  const [at,focus]=useState(0)
  const selection=useRef<HTMLElement>(null)
  const matches=useMemo(()=>{
    if(!query)return []
    const list:number[]=[]
    // Literal matches only, bounded to keep pathological short searches interactive.
    for(let i=text.indexOf(query);i>=0&&list.length<1000;i=text.indexOf(query,i+query.length))list.push(i)
    return list
  },[query,text])
  const p=matches.length?matches[at%matches.length]:-1
  const jump=(step:number)=>{if(matches.length)focus((at+step+matches.length)%matches.length)}
  useLayoutEffect(()=>{if(selection.current)selection.current.scrollIntoView({block:'center',inline:'nearest'})},[p,query])
  return <>
    <div className="file-find flex"><label className="grow search"><Search size={14}/><input aria-label={tr('在文件中查找')} value={query} placeholder={tr('查找原文…')} maxLength={120} onKeyDown={e=>{
      if(e.key==='Enter'){e.preventDefault();jump(e.shiftKey?-1:1)}
    }} onChange={e=>{search(e.target.value);focus(0)}}/></label>
      {query&&<><small>{matches.length?(at+1)+' / '+matches.length+(matches.length===1000?'+':''):tr('无匹配')}</small>
        <IconBtn title={tr('上一处匹配')} onClick={()=>jump(-1)} disabled={matches.length<2}><ChevronUp size={14}/></IconBtn>
        <IconBtn title={tr('下一处匹配')} onClick={()=>jump(1)} disabled={matches.length<2}><ChevronDown size={14}/></IconBtn></>}
    </div>
    <pre className="codeview" tabIndex={0}>{p<0?text:<>{text.slice(0,p)}<mark ref={selection}>{text.slice(p,p+query.length)}</mark>{text.slice(p+query.length)}</>}</pre>
  </>
}

function sections(lines:string[]){
  // Group contiguous lines so a large generated file does not create thousands of elements.
  const spans:{kind:string;body:string}[]=[]
  for(const row of lines){
    const kind=row.startsWith('+')?'added':row.startsWith('-')?'removed':'context'
    if(spans.at(-1)?.kind!==kind)spans.push({kind,body:''})
    spans.at(-1)!.body+=row+'\n'
  }
  return spans
}
export function Difference({before,after}:{before:string;after:string}){
  const [full,expand]=useState(false)
  const patch=useMemo(()=>structuredPatch('original','candidate',before,after,'','',{context:full?500000:4,timeout:140}),[before,after,full])
  if(!patch)return <div className="warning">{tr('差异较大，请分别查看原文件和新文件。')}</div>
  let added=0,removed=0
  for(const h of patch.hunks)for(const a of h.lines){
    if(a.startsWith('+'))added++
    if(a.startsWith('-'))removed++
  }
  return <>
    <div className="diff-summary flex between wrap">
      <span className="flex"><b className="green">+{added}</b><b className="danger">−{removed}</b><small>{tr('{0} 个片段',patch.hunks.length)}</small></span>
      <button type="button" className="textbtn" onClick={()=>expand(!full)}>{full?tr('只看变更附近'):tr('展开全部上下文')}</button>
    </div>
    <pre className="codeview diffview" tabIndex={0}>{patch.hunks.map((h,i)=><span key={i}><span className="offset">{'@@ -'+h.oldStart+','+h.oldLines+' +'+h.newStart+','+h.newLines+' @@\n'}</span>{sections(h.lines).map((s,k)=><span key={k} className={s.kind}>{s.body}</span>)}</span>)}</pre>
  </>
}
