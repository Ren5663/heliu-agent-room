import {tr} from './i18n.ts'
import {useState} from 'react'
import {ArrowRight,CheckCircle2,FileText,Lock,MessageCircle,Pause,Plus,ShieldCheck,Undo2} from 'lucide-react'
import {nameOf,roles,leaderOf} from '../shared/types.ts'
import type {Room} from '../shared/types.ts'
import {evidence,incomplete,methods,proofs,receiptLabels} from '../shared/journal.ts'
import type {Handoff,ProofMode,Requirement} from '../shared/journal.ts'
import type {Aside as Question} from '../shared/studio.ts'
import {Confirm,details,LinkTo,Nothing,useAction,useLoad,usePanel,useRoom} from './panel.tsx'
import type {Panel} from './panel.tsx'
import {desk,save} from './api.ts'
import {Content,short} from './ui.tsx'
import {stamp} from './format.ts'
const action=(r:Room,cmd:Record<string,unknown>)=>save('rooms/'+r.id+'/actions',{cycle:r.cycle,...cmd})
function CriteriaForm({r,existing,close,refresh}:{r:Room;existing?:Requirement;close:()=>void;refresh:()=>Promise<void>}){
  const [body,edit]=useState(existing?.body??'')
  const [method,set]=useState<ProofMode>(existing?.method??'review')
  const [tasks,bind]=useState(existing?.tasks??[])
  const [original]=useState({cycle:r.cycle,revision:r.fileRevision,version:r.specVersion??0})
  const {act,busy,problem}=useAction()
  const revised=r.status==='finished'||r.cards.some(c=>c.state!=='todo'&&(!tasks.length||tasks.includes(c.id)))
  return <form data-unsaved={!!body.trim()} className="st-editor" onSubmit={e=>{e.preventDefault()
    void act(()=>action(r,{op:'criterion',action:'save',id:existing?.id,body,method,tasks,...original}),async()=>{close();await refresh()})}}>
    <label>{tr('验收要求')}<textarea rows={2} maxLength={600} value={body} onChange={e=>edit(e.target.value)}/></label>
    <label>{tr('验证方法')}<select disabled={revised} value={revised?'manual':method} onChange={e=>set(e.target.value as ProofMode)}>
      {Object.entries(methods).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
    {revised&&<p className="st-hint">{tr('关联任务已经开始。新增标准需要你登记验证结果。')}</p>}
    <div className="st-checks">{r.cards.map(c=><label key={c.id}><input type="checkbox" checked={tasks.includes(c.id)} onChange={e=>bind(e.target.checked?[...tasks,c.id]:tasks.filter(v=>v!==c.id))}/>{c.id} · {c.title}</label>)}</div>
    {!tasks.length&&<small>{tr('未选择任务时，需要你人工验收整个项目。')}</small>}
    {problem}
    <div className="st-actions"><button className="textbtn" type="button" onClick={close}>{tr('取消')}</button><button className="primary" disabled={!body.trim()||busy}>{tr('保存要求')}</button></div>
  </form>
}
function Proof({r,item,refresh,canEdit,edit}:{r:Room;item:Requirement;refresh:()=>Promise<void>;canEdit:boolean;edit:()=>void}){
  const {open}=usePanel()
  const [text,set]=useState('')
  const {act,busy,problem}=useAction()
  const {state,run,cards,files,linked}=evidence(r,item)
  const current=item.confirmation
  const saveProof=(actionName:'confirm'|'reopen')=>act(()=>action(r,{op:'criterion',action:actionName,id:item.id,text,version:r.specVersion??0,revision:r.fileRevision}),async()=>{set('');await refresh()})
  const passed=['reviewed','tested','confirmed'].includes(state)
  const canConfirm=r.status==='finished'&&!r.archived&&state!=='open'&&!passed
  return <details className="st-fold">
    <summary><span><b>{item.id} · {item.body}</b><small>{tr('{0} · 要求 v{1}',methods[item.method],item.revision)}</small></span>
      <span className={'st-status '+(passed?'good':'pending')}>{state==='verify'&&item.method==='manual'?tr('等待实测'):proofs[state]}</span></summary>
    <div className="st-stack">
      {cards.map(c=><div key={c.id}><b>{c.id} · {c.title}</b><p className="st-hint">{tr('{0} 执行 · {1} 复核',nameOf(r,c.owner),nameOf(r,c.reviewer))}</p>
        {c.verdict&&<Content text={c.verdict} small max={340}/>}</div>)}
      {Object.entries(files).length>0&&<details><summary>{tr('对应版本 · {0} 份文件',Object.keys(files).length)}</summary>
        {Object.entries(files).map(([path,hash])=>hash?<button className="textbtn st-path" key={path} onClick={()=>open({page:'context',room:r.id,cycle:r.cycle,path,hash})}><FileText size={15}/>{path} · {hash.slice(0,9)}</button>:<p key={path}>{tr('{0} · 已删除',path)}</p>)}</details>}
      {run&&<small>{tr('这个版本通过了 {0} 项项目测试。',run.tests)}{item.method==='test'&&!linked.length?tr('这项要求还没有关联通过的测试，请人工核实。'):tr('请在交付物中核对覆盖范围。')}</small>}
      {linked.map(hit=><small key={hit.path}>{tr('对应测试 · {0} · 通过 {1} 项',hit.path,hit.count)}</small>)}
      {!run&&item.method==='test'&&<small>{tr('未找到当前版本通过的程序测试。')}</small>}
      {!!current&&<div className="st-advice"><p>{tr('人工验收 · v{0} · {1}',current.revision,stamp(current.at))}</p><Content text={current.text}/></div>}
      {canConfirm&&<label>{tr('实测环境和结果')}<textarea readOnly={busy} data-unsaved={!!text} maxLength={1200} rows={2} value={text} onChange={e=>set(e.target.value)} placeholder={tr('写明设备、操作步骤和实际结果')}/></label>}
      {problem}
      <div className="st-actions">
        {canEdit&&<button className="textbtn" onClick={edit}>{tr('编辑要求')}</button>}
        {current&&!r.archived&&<button className="textbtn" disabled={busy} onClick={()=>void saveProof('reopen')}><Undo2 size={15}/>{tr('撤回验收')}</button>}
        {canConfirm&&<button className="primary" disabled={busy||!text.trim()} onClick={()=>void saveProof('confirm')}><CheckCircle2 size={16}/>{tr('登记通过')}</button>}
      </div>
    </div>
  </details>
}
export function Evidence({panel}:{panel:Panel}){
  const {data,status,fetch}=useRoom(panel.room!,panel.cycle)
  const r=panel.cycle&&data?{...data.room,archived:true}:data?.room
  const [item,choose]=useState<Requirement|'new'>()
  const {busy,problem,act}=useAction()
  if(!r)return status
  const left=incomplete(r),total=r.requirements?.length??0
  const canEdit=!r.active.length&&!['cancelled','running'].includes(r.status)&&!r.archived&&r.gate?.type!=='recovery'
  return <>{status}
    <p className="st-hint">{details(r)}</p>
    <div className="flex wrap"><h3>{tr('已核对 {0} / {1} 项',total-left,total)}</h3><span className="grow"/>
      {canEdit&&!item&&<button className="outline" onClick={()=>choose('new')}><Plus size={16}/>{tr('添加要求')}</button>}
      {r.status==='running'&&<button className="textbtn" disabled={busy} onClick={()=>void act(()=>action(r,{op:'pause'}),fetch)}><Pause size={15}/>{tr('暂停后编辑')}</button>}
    </div>
    {problem}
    {item&&canEdit&&<CriteriaForm r={r} existing={item==='new'?undefined:item} close={()=>choose(undefined)} refresh={fetch}/>}
    {!total&&<Nothing>{tr('你的助理会列出验收要求，负责人在制定计划时关联任务。你也可以暂停后补充。')}</Nothing>}
    <p className="st-hint">{tr('静态互审、程序测试和人工实测分别记录。已交付的文件仍可能需要实测。')}</p>
    {r.requirements?.map(v=><Proof key={r.cycle+'-'+v.id+'-'+v.revision+'-'+(v.confirmation?.at??0)} r={r} item={v} refresh={fetch} canEdit={canEdit} edit={()=>choose(v)}/>)}
  </>
}
function HandoffTitle({r,m}:{r:Room;m:Handoff}){
  const original=m.fromActor??m.actor
  const from=(m.fromName??nameOf(r,original))+' · '+original
  const to=(m.toName??nameOf(r,m.actor))+' · '+m.actor
  return <summary><span><b>{from}{original!==m.actor&&' → '+to}</b>
    <small>{m.reason} · {stamp(m.at)}</small>
    <small>{m.from}{m.to!==m.from&&' → '+m.to}</small></span></summary>
}
export function Receipts({panel}:{panel:Panel}){
  const {data,status}=useRoom(panel.room!)
  const {open,notify}=usePanel()
  const {act,busy,problem}=useAction()
  const [filter,pick]=useState('')
  const r=data?.room
  if(!r)return status
  const rows=(r.receipts??[]).filter(q=>!filter||q.task===filter).reverse()
  return <>{status}<small>{details(r)}</small>
    {r.assistant?.program&&<button className="textbtn" onClick={()=>open({page:'program',id:r.assistant!.program!.id})}>{tr('查看总目标')}<ArrowRight size={15}/></button>}
    {!!r.handoffs?.length&&<><h3>{tr('交接记录')}</h3>{r.handoffs.toReversed().map(m=><details key={m.id} className="st-fold">
      <HandoffTitle r={r} m={m}/>
      <div className="st-stack"><small>{tr('第 {0} 轮 · 文件 v{1}',m.cycle,m.revision)}</small>
      <Content text={m.summary}/>
        {m.files&&Object.keys(m.files).length>0&&<details><summary>{tr('当时的文件版本')}</summary>
          {Object.entries(m.files).map(([path,hash])=><button type="button" className="textbtn st-path" key={path} onClick={()=>open({page:'context',room:r.id,cycle:m.cycle,path,hash})}>{path} · {hash.slice(0,10)}</button>)}</details>}
        {m.sources?.map(s=><LinkTo key={s.seq} room={r.id} cycle={m.cycle} seq={s.seq} label={tr('原文 #{0}',s.seq)}/>)}
        <button type="button" className="textbtn" onClick={()=>open({page:'evidence',room:r.id})}>{tr('核对验收要求')}<ArrowRight size={15}/></button></div>
    </details>)}</>}
    <div className="flex wrap"><h3>{tr('分工与回执')}</h3><span className="grow"/>
      <select value={filter} onChange={e=>pick(e.target.value)} aria-label={tr('按任务筛选回执')}><option value="">{tr('全部任务')}</option>{r.cards.map(c=><option key={c.id}>{c.id}</option>)}</select>
    </div>
    {r.assistant?.report&&r.status==='finished'&&<button type="button" className="outline" disabled={busy} onClick={()=>void act(()=>desk<{existing?:boolean}>({op:'acknowledge',room:r.id,cycle:r.cycle,revision:r.fileRevision}),v=>notify(v.existing?tr('你的助理已收到交付成果'):tr('已补发交付回执')))}>{tr('核对助理回执')}</button>}
    {problem}
    {!rows.length&&<Nothing>{tr('智能体接手后，这里会显示任务、尝试次数、提交版本和复核结果。只显示有记录的活动。')}</Nothing>}
    {rows.map(v=><article key={v.id} className="st-record"><div><b>{v.task?v.task+' · ':''}{roles[v.stage]} · {nameOf(r,v.actor)}</b>
      <small>{tr('{0} · {1} · 文件 v{2}{3}',stamp(v.at),v.id.slice(0,8),v.revision,v.attempt?tr(' · 第 {0} 次',v.attempt):'')}</small>
      {v.result&&<Content text={v.result} small/>}
      {v.sequence&&<LinkTo room={r.id} cycle={r.cycle} seq={v.sequence} label={tr('原文')}/>}</div>
      <span className="st-status">{receiptLabels[v.status]}</span></article>)}
  </>
}
export function Bounds({panel}:{panel:Panel}){
  const {data,status,fetch}=useRoom(panel.room!)
  const {act,busy,problem}=useAction()
  const [path,choose]=useState(''),[removing,set]=useState('')
  const r=data?.room
  if(!r)return status
  const ended=['finished','cancelled'].includes(r.status)
  const protect=(v:string,remove=false)=>act(()=>action(r,{op:'protect',path:v,remove,confirm:remove,version:r.constraintVersion??0}),async()=>{choose('');set('');await fetch()})
  return <>{status}<p className="st-hint">{details(r)}</p>
    <p>{tr('主机收到指令后开始保护，拦截尚未合入的修改。已接受的文件会保留。')}</p>
    {problem}
    {!ended&&<>
      <form onSubmit={e=>{e.preventDefault();void protect(path.trim())}}>
        <label>{tr('文件或目录')}<input list="bound-paths" placeholder={tr('例如 server/ 或 README.md')} value={path} onChange={e=>choose(e.target.value)}/></label>
        <datalist id="bound-paths">{[...new Set([...Object.keys(r.files),...r.cards.flatMap(c=>c.paths)])].slice(0,300).map(path=><option value={path} key={path}/>)}</datalist>
        <div className="st-actions"><button type="button" className="outline danger" disabled={busy||r.limits?.includes('*')} onClick={()=>void protect('*')}>{tr('停止全部写入')}</button>
          <button className="primary" disabled={!path.trim()||busy}><ShieldCheck size={16}/>{tr('立即保护')}</button></div>
      </form>
    </>}
    {r.limits?.map(v=><div className="flex wrap" key={v}><Lock size={16}/><b className="grow">{v==='*'?tr('全部路径'):v}</b>
      {!ended&&<button className="textbtn" disabled={busy||r.status==='running'} onClick={()=>set(v)}>{tr('解除保护')}</button>}</div>)}
    {r.status==='running'&&!!r.limits?.length&&<small>{tr('请先在看板暂停任务，再解除保护。')}</small>}
    {removing&&<Confirm title={tr('解除保护')} accept={()=>{set('');void protect(removing,true)}} cancel={()=>set('')}><p>{tr('允许后续任务修改 {0}？其他保护规则会继续生效。',removing==='*'?tr('全部路径'):removing)}</p></Confirm>}
  </>
}
export function Aside({panel}:{panel:Panel}){
  const {data,status}=useRoom(panel.room!)
  const {go,open}=usePanel()
  const {data:list,status:loading,fetch}=useLoad<{asides:Question[]}>('aside',()=>desk({op:'detail',room:panel.room}))
  const [actor,pick]=useState(panel.actor??''),[body,type]=useState(panel.reply?tr('针对“{0}',panel.reply)+tr('”\n'):'')
  const [transfer,select]=useState<Question>()
  const {act,busy,problem}=useAction()
  const r=data?.room
  if(!r)return status
  const current=actor||leaderOf(r).id
  return <>{status}{loading}
    <p className="st-hint">{tr('{0}。单独调用一个回合，读取当前目标、计划和最近的对话，不修改任务。只有具备控制权限的设备可见。',details(r))}</p>
    {panel.seq&&<LinkTo room={r.id} seq={panel.seq} label={tr('已引用 #{0}',panel.seq)}/>}
    <form onSubmit={e=>{e.preventDefault();void act(()=>save('studio',{op:'aside',room:r.id,cycle:r.cycle,replyTo:panel.seq,actor:current,question:body}),async()=>{type('');await fetch()})}}>
      <label>{tr('回答问题的智能体')}<select value={current} onChange={e=>pick(e.target.value)}>{r.team.map(a=><option key={a.id} value={a.id}>{a.name} · {a.id}</option>)}</select></label>
      <label>{tr('单独提问')}<textarea data-unsaved={!!body} rows={3} maxLength={2600} value={body} onChange={e=>type(e.target.value)} placeholder={tr('为什么选择这个库？')}/></label>
      <div className="st-actions"><button className="primary" disabled={busy||!body.trim()||r.archived||r.status==='cancelled'}><MessageCircle size={15}/>{tr('发送问题')}</button></div>
    </form>{problem}
    {list?.asides.map(q=><article key={q.id} className="st-row"><h3>{short(q.question,300)}</h3>
      <small>{tr('{0} · 第 {1} 轮 · 截至文件 v{2} · {3}',nameOf(r,q.actor),q.cycle,q.revision,stamp(q.at))}</small>
      <Content text={q.response??(q.state==='queued'?tr('等待调用'):tr('正在回答…'))} max={600}/>
      <div className="flex wrap">
        {q.state==='answered'&&r.cycle===q.cycle&&!r.archived&&r.status!=='cancelled'&&<button className="textbtn" onClick={()=>select(q)}>{tr('转为需求')}</button>}
        {q.replyTo&&<LinkTo room={r.id} seq={q.replyTo} label={tr('原文')}/>}
        {q.state!=='busy'&&<button className="textbtn" onClick={()=>void act(()=>save('studio',{op:'aside',action:'remove',room:r.id,id:q.id,rev:q.rev}),fetch)}>{tr('删除记录')}</button>}
      </div></article>)}
    {transfer&&<Convert question={transfer} room={r} close={()=>select(undefined)} done={()=>go(r.id,'chat')}/>}
  </>
}
function Convert({question:q,room:r,close,done}:{question:Question;room:Room;close:()=>void;done:()=>void}){
  const {busy,problem,act}=useAction()
  const [body,set]=useState((q.question+tr('\n参考意见 · ')+q.response).slice(0,4000))
  const next=r.status==='finished'
  return <Confirm title={next?tr('开始下一轮'):tr('补充需求')} disabled={!body.trim()||busy||q.cycle!==r.cycle} cancel={close} label={tr('交给负责人')} accept={()=>void act(()=>action(r,{op:next?'next':'message',kind:'update',body}),done)}>
    <label>{tr('确认发送的内容')}<textarea rows={6} maxLength={4000} value={body} onChange={e=>set(e.target.value)}/></label>{problem}
  </Confirm>
}
