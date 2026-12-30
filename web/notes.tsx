import {tr} from './i18n.ts'
import {useEffect,useRef,useState} from 'react'
import type {PointerEvent} from 'react'
import {sha256} from '@noble/hashes/sha2.js'
import {CheckCircle2,FileText,Image,NotebookPen,Plus,Trash2} from 'lucide-react'
import type {Annotation,Mark} from '../shared/studio.ts'
import type {Room} from '../shared/types.ts'
import {contents,dashError,desk,save} from './api.ts'
import {Confirm,details,Nothing,useAction,useLoad,usePanel,useRoom} from './panel.tsx'
import type {Panel} from './panel.tsx'
import {Content,IconBtn,short} from './ui.tsx'
import {stamp} from './format.ts'

type Media={path:string;hash:string;url?:string}
const label=(v:Mark)=>v.path+(v.kind==='text'?tr(' · 第 {0}–{1} 行',v.line,v.end):v.kind==='pdf'?tr(' · 第 {0} 页',v.page):
  tr(' · 左 {0}%，上 {1}%，宽 {2}%，高 {3}%',v.area!.x/10,v.area!.y/10,v.area!.w/10,v.area!.h/10))
function TextMark({r,path,from,to,move}:{r:Room;path:string;from:number;to:number;move:(a:number,b:number)=>void}){
  const hash=r.files[path]
  const {data,status}=useLoad<string>(hash,()=>contents(r.id,hash),false)
  const lines=data?.split('\n')??[]
  return <>{status}{data!==undefined&&<>
    <label>{tr('在原文中选择一段，或输入行号 ')}<textarea className="st-code" value={data} readOnly wrap="off" rows={6} onSelect={e=>{
        const t=e.currentTarget
        if(t.selectionEnd<=t.selectionStart)return
        const start=t.value.slice(0,t.selectionStart).split('\n').length
        move(start,Math.min(start+49,t.value.slice(0,t.selectionEnd).replace(/\n$/,'').split('\n').length))
      }}/>
    </label>
    <div className="st-columns">
      <label>{tr('起始行')}<input type="number" value={from} min={1} max={lines.length} onChange={e=>move(+e.target.value,+e.target.value)}/></label>
      <label>{tr('结束行')}<input type="number" value={to} min={from} max={Math.min(lines.length,from+49)} onChange={e=>move(from,+e.target.value)}/></label>
    </div>
    <pre className="st-excerpt">{short(lines.slice(Math.max(0,from-1),to).join('\n'),720)}</pre>
  </>}</>
}
function Region({media,box,onChange}:{media:Media;box?:Mark['area'];onChange:(v?:Mark['area'])=>void}){
  const start=useRef<{x:number;y:number;id:number}|undefined>(undefined)
  const point=(e:PointerEvent<HTMLDivElement>)=>{
    const rect=e.currentTarget.getBoundingClientRect()
    const pos=(v:number)=>Math.min(1000,Math.max(0,Math.round(1000*v)))
    return {x:pos((e.clientX-rect.left)/rect.width),y:pos((e.clientY-rect.top)/rect.height)}
  }
  const move=(e:PointerEvent<HTMLDivElement>)=>{
    const p=start.current
    if(!p||p.id!==e.pointerId)return
    const q=point(e),w=Math.abs(q.x-p.x),h=Math.abs(q.y-p.y)
    if(w>1&&h>1)onChange({x:Math.min(q.x,p.x),y:Math.min(q.y,p.y),w,h})
  }
  return <>
    <p className="st-hint">{tr('在截图上拖动框选，也可用下面的输入框微调。位置按原图尺寸的千分比记录。')}</p>
    <div className="st-picture" onPointerDown={e=>{
      if(!e.isPrimary)return
      e.currentTarget.setPointerCapture(e.pointerId)
      start.current={...point(e),id:e.pointerId};onChange(undefined)
    }} onPointerMove={move} onPointerUp={e=>{move(e);start.current=undefined}} onPointerCancel={()=>{start.current=undefined}}>
      <img src={media.url} draggable={false} alt={tr('截图只在本机预览')}/>
      {box&&<i style={{left:box.x/10+'%',top:box.y/10+'%',width:box.w/10+'%',height:box.h/10+'%'}}/>}
    </div>
    <div className="st-coordinates">{(['x','y','w','h'] as const).map((k,i)=><label key={k}>{[tr('左'),tr('上'),tr('宽'),tr('高度')][i]}
      <input type="number" min={i>=2?1:0} max={i>=2?1000:999} value={box?.[k]??(i>=2?1000:0)} onChange={e=>onChange({...box??{x:0,y:0,w:1000,h:1000},[k]:+e.target.value})}/></label>)}</div>
    {!box&&<button className="textbtn" type="button" onClick={()=>onChange({x:0,y:0,w:1000,h:1000})}>{tr('选中整张')}</button>}
  </>
}
function Attachment({kind,update}:{kind:'image'|'pdf';update:(f?:Media)=>void}){
  const [error,issue]=useState('')
  const nonce=useRef(0)
  useEffect(()=>()=>{nonce.current++},[])
  async function pick(file?:File){
    const id=++nonce.current
    issue('');update(undefined)
    if(!file)return
    try{
      if(file.size>12*1024*1024)throw new Error(tr('请选择不超过 12 MiB 的媒体文件。'))
      if(kind==='image'&&!/^(image\/(?:png|jpeg|webp))$/.test(file.type))throw new Error(tr('请选择 PNG、JPEG 或 WebP 图片。'))
      const bytes=await file.arrayBuffer()
      if(kind==='pdf'&&!new TextDecoder().decode(bytes.slice(0,8)).startsWith('%PDF-'))throw new Error(tr('请选择有效的 PDF 文件。'))
      const hash=Array.from(sha256(new Uint8Array(bytes)),n=>n.toString(16).padStart(2,'0')).join('')
      const url=kind==='image'?await new Promise<string>((resolve,reject)=>{
        const reader=new FileReader()
        reader.onload=()=>resolve(String(reader.result))
        reader.onerror=()=>reject(new Error(tr('无法打开图片。')))
        reader.readAsDataURL(file)
      }):undefined
      if(nonce.current!==id)return
      if(url){
        const preview=new window.Image()
        preview.src=url
        await preview.decode().catch(()=>{throw new Error(tr('图片无法读取，请重新选择。'))})
        if(!preview.naturalWidth||!preview.naturalHeight)throw new Error(tr('图片为空。'))
      }
      if(nonce.current===id)update({path:file.name,hash,url})
    }catch(err){if(nonce.current===id)issue(dashError(err))}
  }
  return <><label>{tr('选择本机{0}',kind==='image'?tr('截图'):' PDF')}<input type="file" accept={kind==='image'?'image/png,image/jpeg,image/webp':'application/pdf,.pdf'} onChange={e=>void pick(e.target.files?.[0])}/></label>
    {error&&<p className="st-error">{error}</p>}</>
}
function MarkForm({panel,r,collect}:{panel:Panel;r:Room;collect:(mark:Mark)=>void}){
  const [kind,choose]=useState<Mark['kind']>('text')
  const [media,set]=useState<Media>(),[area,region]=useState<Mark['area']>()
  const [page,show]=useState(1),[file,pick]=useState(panel.path??Object.keys(r.files)[0]??'')
  const [[from,to],range]=useState([panel.line??1,panel.end??1])
  const [seen,accept]=useState(panel.hash??r.files[file])
  const [text,note]=useState('')
  const valid=kind==='text'?!!r.files[file]&&seen===r.files[file]&&from>0&&to>=from:
    !!media&&(kind==='pdf'?page>0&&page<=50000:!!area&&area.w>0&&area.h>0&&area.x+area.w<=1000&&area.y+area.h<=1000)
  return <form data-unsaved={!!text.trim()} onSubmit={e=>{
    e.preventDefault()
    if(!valid||!text.trim())return
    if(kind==='text')collect({kind,path:file,hash:r.files[file],text,line:from,end:to})
    else if(media)collect({kind,path:media.path,hash:media.hash,text,...(kind==='image'?{area}:{page})})
    note('')
  }}>
    <div className="st-segments">{(['text','image','pdf'] as const).map(k=><button type="button" key={k} aria-pressed={k===kind} onClick={()=>{choose(k);set(undefined);region(undefined)}}>
      {k==='text'?<><NotebookPen size={15}/>{tr('原文')}</>:k==='image'?<><Image size={15}/>{tr('截图')}</>:<><FileText size={15}/>{tr('PDF 页码')}</>}</button>)}</div>
    {kind==='text'?<>
      {Object.keys(r.files).length?<><label>{tr('交付文件')}<select value={file} onChange={e=>{pick(e.target.value);range([1,1]);accept(r.files[e.target.value])}}>
        {Object.keys(r.files).map(p=><option key={p}>{p}</option>)}</select></label>
        {r.files[file]&&seen===r.files[file]?<TextMark r={r} path={file} from={from} to={to} move={(a,b)=>range([a,b])}/>:
          <p role="alert" className="st-error">{tr('文件有变化，请重新选择位置。')}<button type="button" className="textbtn" onClick={()=>{accept(r.files[file]);range([1,1])}}>{tr('核对新版本')}</button></p>}</>:
          <Nothing>{tr('暂时没有可批注的交付文件。你也可以标记本机截图或 PDF 页码。')}</Nothing>}
    </>:<>
      <p className="st-hint">{tr('媒体文件留在本机。只发送文件名、版本摘要、位置和意见，请用文字描述要修改的细节。')}</p>
      <Attachment key={kind} kind={kind} update={v=>{set(v);region(undefined);show(1)}}/>
      {media&&(kind==='image'?<Region media={media} box={area} onChange={region}/>:<label>{tr('PDF 页码')}<input type="number" min={1} max={50000} value={page} onChange={e=>show(+e.target.value)}/></label>)}
    </>}
    <label>{tr('修改意见')}<textarea maxLength={600} rows={2} value={text} onChange={e=>note(e.target.value)}/></label>
    <div className="st-actions"><button type="submit" className="outline" disabled={!valid||!text.trim()}><Plus size={16}/>{tr('加入本批')}</button></div>
  </form>
}
function Existing({r,n,refresh}:{r:Room;n:Annotation;refresh:()=>Promise<void>}){
  const {act,busy,problem}=useAction()
  const {open}=usePanel()
  const link=r.inbox?.find(i=>i.id===n.supplement)
  return <section className="st-row">
    <h3>{tr('第 {0} 轮批注 · {1}',n.cycle,stamp(n.at))}</h3>
    <small>{link?tr('负责人已收到 · {0}',({queued:tr('待处理'),waiting:tr('等待答复'),applied:tr('已纳入'),answered:tr('已回复'),replanned:tr('已更新计划')} as Record<string,string>)[link.state]):tr('已交给第 {0} 轮',n.targetCycle)} · {n.marks.filter(m=>m.done).length}{tr('/{0} 已核对',n.marks.length)}</small>
    {n.marks.map((m,index)=>{
      const stale=m.kind==='text'&&m.hash!==r.files[m.path]
      return <div key={index} className="st-stack">
        <b>{label(m)}</b>
        {stale&&<span className="amber">{tr('原引用已失效，请核对新版本。')}</span>}
        {m.quote&&<pre className="st-excerpt">{m.quote}</pre>}
        <Content text={m.text}/>
        <div className="st-actions">{m.kind==='text'&&<button className="textbtn" onClick={()=>open({page:'context',room:r.id,path:m.path,hash:m.hash,cycle:n.cycle})}>{tr('打开原文')}</button>}
          <button className="outline" disabled={busy} onClick={()=>void act(()=>save('studio',{op:'annotate',action:'resolve',room:r.id,id:n.id,rev:n.rev,index,done:!m.done}),refresh)}>
            <CheckCircle2 size={16}/>{m.done?tr('撤销处理标记'):tr('标为已处理')}</button></div>
      </div>
    })}
    {problem}
  </section>
}
export function Notes({panel}:{panel:Panel}){
  const {data,status}=useRoom(panel.room!)
  const {data:all,status:loading,fetch}=useLoad<{notes:Annotation[]}>('annotations',()=>desk({op:'detail',room:panel.room}))
  const [marks,items]=useState<Mark[]>([]),[confirm,ask]=useState<{next:boolean}>()
  const [origin,set]=useState(0)
  const {act,busy,problem}=useAction()
  const {notify}=usePanel()
  const r=data?.room
  if(!r)return status
  const next=r.status==='finished',changed=origin!==r.cycle||marks.some(m=>m.kind==='text'&&m.hash!==r.files[m.path])
  const send=()=>act(()=>save('studio',{op:'annotate',room:r.id,cycle:origin,marks,confirmNext:confirm?.next===true}),async()=>{
    ask(undefined);items([]);notify(tr('批注已合并成一次修改请求'));await fetch()
  })
  return <>{status}<small>{details(r)}</small>
    {!!marks.length&&<div className="st-editor" data-unsaved="true">
      <h3>{tr('本批 {0} / 12 条',marks.length)}</h3>
      {marks.map((v,i)=><div key={i} className="flex"><span className="grow"><b>{label(v)}</b> · {short(v.text,90)}</span><IconBtn title={tr('移除第 {0} 条',(i+1))} onClick={()=>items(marks.filter((_,j)=>j!==i))}><Trash2 size={16}/></IconBtn></div>)}
      {changed&&<p className="st-error">{tr('原版本有变化，请重新定位批注。')}</p>}
      <div className="st-actions"><button type="button" className="primary" disabled={!!changed||busy} onClick={()=>ask({next})}>{tr('核对并发送')}</button></div>
    </div>}
    {!r.archived&&r.status!=='cancelled'&&marks.length<12&&<MarkForm r={r} panel={panel} collect={v=>{if(!marks.length)set(r.cycle);items([...marks,v])}}/>}
    {loading}{problem}
    <h3>{tr('已发送的批注')}</h3>
    {all?.notes.map(n=><Existing key={n.id} n={n} r={r} refresh={fetch}/>)}
    {!all?.notes.length&&<Nothing>{tr('多条意见可以合成一次修改请求。群聊草稿会单独保留。')}</Nothing>}
    {confirm&&<Confirm title={next?tr('合并批注并开始下一轮？'):tr('把这批意见交给负责人？')} label={next?tr('发送并开始下一轮'):tr('确认发送')} disabled={busy||!!changed||confirm.next!==next} accept={()=>void send()} cancel={()=>ask(undefined)}>
      {confirm.next!==next&&<p role="alert" className="st-error">{tr('交付状态有变化，请返回确认是否要开始下一轮。')}</p>}
      {marks.map((v,i)=><section key={i} className="st-row"><b>{label(v)}</b><small>{tr('版本 {0}',v.hash.slice(0,10))}</small><Content text={v.text}/></section>)}
      <small>{tr('不会上传图片或 PDF 原件。')}</small>{problem}
    </Confirm>}
  </>
}
