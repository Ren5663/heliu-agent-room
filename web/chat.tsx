import {tr} from './i18n.ts'
import {adjacent} from './threads.ts'
import {DraftNotice,useStudio} from './panel.tsx'
import {RequestError,dashError,requestId,save} from './api.ts'
import {attachText} from './attachments.ts'
import type {Drafts,DraftMode as Draft} from './drafts.ts'
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Ellipsis, Reply, ArrowDown, ArrowRight, ArrowUp, AtSign, Paperclip, Target, Crown, BadgeCheck, CircleCheck, CircleHelp, Filter, History, MessageCircle, MessagesSquare, Search, Users, X } from 'lucide-react'
import { isTerminal, nameOf, plainMessage, roles, leaderOf } from '../shared/types.ts'
import type { Message, Room, View, Change, InputFile } from '../shared/types.ts'
import { afterResize, Avatar, Content, Empty, IconBtn, clock, date } from './ui.tsx'
import type { Action } from './ui.tsx'
import { offline } from './api.ts'

export const kinds:Record<Message['kind'],string>={get goal(){return tr('任务')},get discussion(){return tr('讨论')},get plan(){return tr('计划')},get submit(){return tr('提交')},get approve(){return tr('通过')},get revise(){return tr('修改')},get question(){return tr('提问')},get answer(){return tr('答复')},get handoff(){return tr('交接')},get note(){return tr('补充')},get system(){return tr('动态')},get start(){return tr('开始')},get error(){return tr('错误')},get check(){return tr('验收')},get finish(){return tr('交付')},get decision(){return tr('决定')},get conflict(){return tr('冲突')}}

export const supplementNames={get update(){return tr('补充需求')},get question(){return tr('提问')},get suggestion(){return tr('建议')}}
export const responseNames={get queued(){return tr('等待负责人处理')},get applied(){return tr('已纳入需求')},get answered(){return tr('已回复')},get replanned(){return tr('已更新计划')},get waiting(){return tr('等你确认')}}
export function Chat({drafts,view,readOnly,action,members,openCard,openFull,locked,preview,earlier,loadingEarlier}:{drafts:Drafts;view:View;readOnly:boolean;action:Action;members:()=>void;openCard:(id:string)=>void;openFull:()=>void;locked:boolean;preview:(c:Change)=>void;earlier:()=>Promise<void>;loadingEarlier:boolean}) {
  const {room:r,messages}=view
  const portal=useStudio()
  const [topic,thread]=useState('')
  const [options,expand]=useState(0)
  useLayoutEffect(()=>{thread('');expand(0)},[r.cycle])
  const [sending,setSending]=useState(false)
  const [combine,merge]=useState(false)
  const held=useRef<ReturnType<typeof setTimeout>|undefined>(undefined)
  const long=useRef(false)
  const disarm=()=>clearTimeout(held.current)
  useLayoutEffect(()=>disarm,[])
  const advanced=!!portal&&!portal.info.viewer&&r.engine==='live'
  const draft=useSyncExternalStore(drafts.subscribe,()=>drafts.current(r.id))
  const {recipient,body,origin,draftMode,target,files}=draft
  const frozen=sending||!!draft.pending
  const edit=(patch:Partial<typeof draft>)=>{if(!frozen)drafts.change(r.id,patch)}
  const [find,setFind]=useState(false)
  const [query,search]=useState('')
  const [filter,narrow]=useState<'all'|'dialog'|'key'>('all')
  const [who,setWho]=useState('')
  const [behind,setBehind]=useState(false)
  const [problem,issue]=useState('')
  const [loading,load]=useState(false)
  const upload=useRef<HTMLInputElement>(null)
  const supplemental=(m:Message)=>m.link&&m.actor==='user'?r.inbox?.find(x=>x.id===m.link):undefined
  const box=useRef<HTMLDivElement>(null)
  const previousSize=useRef(0)
  const follow=useRef(true)
  const lastSeen=useRef(0)
  const input=useRef<HTMLTextAreaElement>(null)
  const terminal=isTerminal(r)
  const mayAsk=r.status==='finished'&&r.engine==='live'&&!r.archived
  const next=mayAsk&&!r.queue?.length
  const mode:Draft=next?(draftMode==='question'||files.length?'question':'next'):r.phase==='done'?'question':draftMode==='next'?'update':draftMode??'update'
  const here={cycle:r.cycle,done:r.phase==='done',next:mode==='next'}
  const changed=!!origin&&(origin.cycle!==r.cycle||(!origin.done&&here.done)||origin.next!==here.next)&&!!(body.trim()||files.length)
  const rebase=()=>edit({origin:{...here,next:false},target:'',recipient:'',draftMode:'question',mention:false,replyTo:undefined})
  const leader=leaderOf(r)
  const live=r.engine==='live'
  const targeting=live&&mode!=='next'&&mode!=='replan'
  const canSpeak=!readOnly&&(!terminal||mayAsk)
  const term=query.trim().toLowerCase()
  const list=messages.filter((m,i)=>{
    if(m.kind==='start')return false
    // Keep the actionable question. The identical audit entry is still in history and key events.
    const prev=messages[i-1]
    if(m.kind==='decision'&&m.actor==='system'&&prev?.kind==='question'&&m.body===prev.body&&
      m.cycle===prev.cycle&&m.task===prev.task&&(find?!who:filter==='all'))return false
    if(find){
      if(who&&m.actor!==who)return false
      return !term||[m.body,nameOf(r,m.actor),m.task,kinds[m.kind]].join(' ').toLowerCase().includes(term)
    }
    if(topic&&(m.cycle!==r.cycle||m.task!==topic&&m.kind!=='decision'))return false
    if(filter==='dialog')return ['question','answer','handoff'].includes(m.kind)
    return filter==='all'||['goal','plan','approve','revise','check','finish','decision','conflict'].includes(m.kind)
  })
  const grouped=advanced&&combine&&!query?adjacent(list,leader.id):list.map(first=>({first,rest:[] as Message[]}))
  const blocked=locked||loading||sending||changed||!!draft.pending||!!draft.restored||!!draft.missing
  const mention=(m:Message,quote:boolean)=>{
    if(changed||frozen||files.length||!r.team.some(a=>a.id===m.actor)){issue(tr('请先处理已有的草稿和附件，再单独向智能体提问。'));return}
    edit({draftMode:'question',recipient:m.actor,mention:true,target:m.cycle===r.cycle?m.task??'':'',replyTo:quote?m.seq:undefined,origin:body?{...here,next:false}:undefined})
    expand(0);issue('');input.current?.focus()
  }
  const actors=r.active.filter(a=>a.actor!=='system')
  function bottom(){
    const b=box.current
    if(b)b.scrollTop=b.scrollHeight
    follow.current=true;setBehind(false)
  }
  const tail=messages.at(-1)?.seq??0
  const match=list.at(-1)?.seq??0
  useLayoutEffect(()=>{
    if(!find&&match>lastSeen.current){
      if(follow.current)bottom()
      else if(lastSeen.current&&!offline)setBehind(true)
    }
    lastSeen.current=tail
  },[tail,match,find])
  useLayoutEffect(()=>{if(!draft.at)issue('')},[draft.at])
  useLayoutEffect(()=>{
    const b=box.current
    if(previousSize.current&&b){
      b.scrollTop+=b.scrollHeight-previousSize.current
      previousSize.current=0
    }
  },[messages[0]?.seq])
  useLayoutEffect(()=>{
    setBehind(false)
    if(find||filter!=='all'){
      const el=box.current
      if(el){el.scrollTop=0;follow.current=!find&&el.scrollHeight<=el.clientHeight+60}
    }else bottom()
  },[find,query,who,filter,topic,combine])
  useLayoutEffect(()=>{
    const el=box.current
    if(el)return afterResize(el,()=>{if(follow.current&&el.clientHeight)bottom()})
  },[])
  function jump(m:Message) {
    const found=messages.find(n=>(n.kind==='question'||n.kind==='note')&&n.link&&m.link?.startsWith(n.link))
    if(!found){
      if(portal)portal.open({page:'context',room:r.id,seq:m.seq})
      else openFull()
      return
    }
    setFind(false);search('');setWho('');narrow('all');thread('');merge(false)
    requestAnimationFrame(()=>{
      const el=document.getElementById('m'+found.seq)
      el?.scrollIntoView({block:'center',behavior:'smooth'})
      el?.animate([{background:'var(--selected)'},{background:'transparent'}],{duration:2000})
    })
  }
  async function addFiles(chosen:FileList|null){
    if(frozen||!chosen?.length)return
    issue('');load(true)
    try{
      const all=await attachText(files,chosen)
      const current=drafts.current(r.id)
      if(current.files!==files)throw new Error(tr('附件有变化，请重新选择。'))
      edit({files:all,origin:current.origin??{...here,next:false}})
    }catch(e){issue(e instanceof TypeError?tr('请选择 UTF-8 文本文件。'):(e as Error).message)}
    finally{load(false);if(upload.current)upload.current.value=''}
  }
  async function send(){
    if(blocked||!body.trim())return
    const prefix=body.match(/^@([^\s]+)\s+([\s\S]+)$/u)
    const name=prefix?.[1]
    const tag=/^(?:全员|everyone|all)$/i.test(name??'')?'all':r.team.find(a=>a.name===name)?.id??(advanced?r.team.find(a=>a.id===name)?.id:undefined)
    if(advanced&&prefix&&!tag&&mode!=='replan'){issue(tr('未找到这个智能体。请点头像或从收件人中选择会话。草稿还没发送。'));return}
    if(advanced&&tag&&draft.mention&&recipient!==tag){issue(tr('点名的智能体与收件人不一致，请保留一个。'));return}
    const direct=tag&&mode!=='replan'
    const value=direct&&prefix?prefix[2]:body.trim()
    const dest=direct?tag:mode==='question'?(recipient||leader.id):undefined
    const op=direct?'message':mode==='next'?'next':mode==='replan'?'replan':'message'
    if(advanced&&draft.mention&&(!dest||dest==='all'||files.length)){issue(tr('请选择一个智能体。要添加附件，请使用“补充需求”。'));return}
    const once=advanced&&dest&&dest!=='all'&&(direct||mode==='question'&&!!recipient)
    if(once&&files.length){issue(tr('单独提问只能发送文字。请移除附件，或改用“补充需求”。'));return}
    const command={op:once?'mention':op,body:value,kind:direct?'question':mode,to:dest,target:target||undefined,files,replyTo:draft.replyTo}
    let result=false,sent=draft
    if(portal&&advanced){
      setSending(true)
      try{
        const key=requestId()
        sent=await drafts.markSending(r.id,draft,key)
        await save('rooms/'+r.id+'/actions',{...command,cycle:r.cycle,track:true},key)
        result=true
        void portal.refresh().catch(()=>{})
      }catch(e){
        if(e instanceof RequestError)drafts.unsent(r.id,sent)
        issue(dashError(e))
      }finally{setSending(false)}
    }else result=await action(command)
    if(result&&drafts.clear(r.id,sent)){
      issue('')
      setFind(false);search('');setWho('');narrow('all');thread('');bottom()
    }
  }
  const help=mode==='next'?tr('新任务会沿用智能体会话和已交付的文件。'):mode==='replan'?tr('立即停止尚未完成的回合，保留已复核的文件并重新规划。'):
    mode==='question'?advanced&&recipient&&recipient!=='all'?tr('只向选中的智能体提问，已有分工保持不变。'):tr('负责人会先回答或转达你的问题，提问不会产生新任务。'):mode==='suggestion'?tr('负责人会评估建议，在群聊里说明是否采纳。'):
    tr('负责人会先评估影响，必要时再调整计划。')
  return <aside className="chat" aria-label={tr('协作群聊')}>
    <header className="chat-head">
      <MessagesSquare size={19}/><h2>{tr('协作群聊')}</h2><span className="count">{tr('{0} 个智能体',r.team.length)}</span>
      <div className="grow"/>
      <IconBtn title={tr('搜索群聊消息')} active={find} onClick={()=>{setFind(!find);search('');setWho('')}}><Search size={17}/></IconBtn>
      <IconBtn title={tr('智能体与用量')} onClick={members}><Users size={17}/></IconBtn>
    </header>
    {find?<div className="chatsearch">
      <div className="search"><Search size={15}/><input autoFocus aria-label={tr('搜索内容')} placeholder={tr('搜索消息、任务编号或智能体…')} onKeyDown={e=>{if(e.key==='Escape'&&!e.nativeEvent.isComposing&&e.keyCode!==229){e.preventDefault();setFind(false);search('');setWho('')}}} value={query} onChange={e=>search(e.target.value)}/>{query&&<IconBtn title={tr('清空搜索')} onClick={()=>search('')}><X size={14}/></IconBtn>}</div>
      <select value={who} onChange={e=>setWho(e.target.value)} aria-label={tr('发言人')}><option value="">{tr('全部智能体')}</option><option value="user">{tr('我')}</option>{r.team.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select>
    </div>:<div className="chatfilter">
      <button aria-pressed={filter==='all'} onClick={()=>narrow('all')}>{tr('全部消息')}</button>
      <button aria-pressed={filter==='dialog'} onClick={()=>narrow('dialog')}>{tr('问答与交接')}</button>
      <button aria-pressed={filter==='key'} onClick={()=>narrow('key')}>{tr('关键结论')}</button>
      <div className="grow"/>{advanced&&r.cards.length>0?<select aria-label={tr('按任务查看话题')} className="st-topic" value={topic} onChange={e=>thread(e.target.value)}>
        <option value="">{tr('话题')}</option>{r.cards.map(c=><option key={c.id} value={c.id}>{c.id} {c.title}</option>)}
      </select>:<span>{tr('{0} 条',list.length)}</span>}
    </div>}
    {find&&<div className="chat-results">
      <span role="status">{term||who?tr('找到 {0} 条',list.length):tr('搜索当前群聊')}{view.earlier?tr(' · 仅含已加载消息'):''}</span>
      <button type="button" className="textbtn" onClick={()=>{setFind(false);search('');setWho('')}}>{tr('退出搜索')}</button>
    </div>}
    {!find&&!!topic&&<div className="thread-label"><Target size={15}/><span className="cut">{topic} · {r.cards.find(c=>c.id===topic)?.title??tr('当前话题')}</span>
      <button type="button" className="textbtn" onClick={()=>thread('')}>{tr('全部话题')}</button></div>}
    {advanced&&find&&<div className="st-chat-opts"><label><input type="checkbox" role="switch" checked={combine} onChange={e=>merge(e.target.checked)}/>{tr('合并负责人连续发送的进展')}</label><button className="textbtn" onClick={()=>portal.open({page:'search',room:r.id})}>{tr('搜索所有协作空间')}</button></div>}
    <div className="chatlog" ref={box} onScroll={e=>{
      const b=e.currentTarget
      follow.current=b.scrollHeight-b.clientHeight-b.scrollTop<60
      if(follow.current)setBehind(false)
    }}>
      {view.earlier&&<button className="textbtn more-events" disabled={loadingEarlier} onClick={()=>{
        previousSize.current=box.current?.scrollHeight??0
        follow.current=false
        void earlier()
      }}>{tr('加载更早的消息')}</button>}
      {!list.length&&<Empty><Filter size={22}/>{tr('没有匹配的消息')}</Empty>}
      {grouped.map(({first:m,rest},index)=>{
        const a=r.team.find(a=>a.id===m.actor)
        const day=!index||date(m.at)!==date(grouped[index-1].first.at)
        const sup=supplemental(m)
        const isSystem=m.actor==='system'
        const important=m.kind==='check'||m.kind==='finish'
        return <div key={m.seq}>
          {(day||m.cycle!==grouped[index-1]?.first.cycle)&&<div className="datediv">{date(m.at)}{r.cycle>1?tr(' · 第 {0} 轮',m.cycle):''}</div>}
          {isSystem&&!important?<div className={'systemline '+m.kind}><span>{clock(m.at)}</span><span>{m.body}</span></div>:
          <article id={'m'+m.seq} className={'msg '+m.kind+(m.actor==='user'?' from-me':'')}>
            {advanced&&a&&canSpeak?<button className="st-point" type="button" disabled={frozen} aria-label={tr('点名 {0} · {1}',a.name,a.id)} title={tr('点名 {0} · {1}',a.name,a.id)}
              onPointerDown={ev=>{if(!ev.isPrimary)return;long.current=false;disarm();held.current=setTimeout(()=>{long.current=true;mention(m,false)},480)}}
              onPointerLeave={disarm} onPointerUp={disarm} onPointerCancel={disarm} onClick={()=>{if(!long.current)mention(m,false);long.current=false}}><Avatar a={a} size={32}/></button>:
            <Avatar a={a} person={m.actor==='user'} size={32}/>}

            <div className="msgbody">
              <div className="byline">
                <strong>{nameOf(r,m.actor)}</strong>
                {m.actor===leader.id&&<span className="chatlead" title={tr('负责人')}><Crown size={11}/>{tr('负责人')}</span>}
                {m.to&&<><ArrowRight size={12}/><span>{m.to==='all'?tr('全员'):nameOf(r,m.to)}</span></>}
                <time>{clock(m.at)}</time>
                {advanced&&a&&<IconBtn title={tr('引用或单独提问')} extra="st-options" active={options===m.seq} onClick={()=>expand(options===m.seq?0:m.seq)}><Ellipsis size={15}/></IconBtn>}
                {m.task&&m.cycle===r.cycle&&<button className="linktag" onClick={()=>openCard(m.task!)}>{m.task}</button>}
              </div>
              <div className="speech">
                {sup&&<small className="intent extra">{supplementNames[sup.kind]}</small>}
                {!sup&&m.kind!=='discussion'&&m.kind!=='note'&&<small className={'intent '+m.kind}>
                  {m.kind==='approve'&&<CircleCheck size={12}/>}{m.kind==='finish'&&<BadgeCheck size={13}/>}{m.kind==='question'&&<CircleHelp size={12}/>}{kinds[m.kind]}
                </small>}
                <Content text={plainMessage(m.body)} max={m.kind==='goal'?140:220} small/>
              </div>
              {rest.length>0&&<details className="st-merged"><summary>{tr('另有 {0} 条相关进展',rest.length)}</summary>
                {rest.map(other=><div key={other.seq} id={'m'+other.seq}><button className="textbtn" onClick={()=>portal?.open({page:'context',seq:other.seq,room:r.id})}>#{other.seq} · {clock(other.at)}</button><Content text={other.body} small/></div>)}</details>}
              {advanced&&a&&options===m.seq&&<div className="st-message-actions">
                {canSpeak&&<button type="button" className="textbtn" disabled={frozen} onClick={()=>mention(m,true)}><Reply size={14}/>{tr('引用提问')}</button>}
                <button type="button" className="textbtn" onClick={()=>{const selection=window.getSelection();const text=selection?.toString().trim()??''
                  portal.open({page:'aside',room:r.id,actor:a.id,seq:m.seq,reply:text&&m.body.includes(text)?text.slice(0,1000):undefined})}}>{tr('只读提问')}</button>
                {m.task&&m.cycle===r.cycle&&<button type="button" className="textbtn" onClick={()=>{setFind(false);search('');setWho('');narrow('all');thread(m.task!);expand(0)}}>{tr('只看这个话题')}</button>}
                <button type="button" className="textbtn" onClick={()=>portal.open({page:'rules',room:r.id,body:m.body.slice(0,600),seq:m.seq})}>{tr('存为约定')}</button>
              </div>}
              {advanced&&m.replyTo&&<button className="reply" onClick={()=>portal.open({page:'context',room:r.id,seq:m.replyTo})}>{tr('查看引用 · #{0}',m.replyTo)}</button>}
              {sup&&<>
                {Object.entries(sup.files).map(([path,after])=><button className="reference" key={path} onClick={()=>preview({path,before:null,after})}><Paperclip size={13}/>{path}</button>)}
                <span className={'receipt '+sup.state}>{responseNames[sup.state]}</span>
              </>}
              {m.kind==='answer'&&m.link&&<button className="reply" onClick={()=>jump(m)}><MessageCircle size={12}/>{tr('查看原消息')}</button>}
            </div>
          </article>}
        </div>
      })}
    </div>
    {behind&&<button className="newmsg" onClick={bottom}><ArrowDown size={15}/>{tr('新消息')}</button>}
    {actors.length>0&&<div className="typing" aria-live="polite"><i/>{actors.map(a=>nameOf(r,a.actor)+' · '+roles[a.kind]).join('　')}</div>}
    {canSpeak?<footer className="composer">
      {advanced&&<DraftNotice drafts={drafts} id={r.id} draft={draft} disabled={sending}/>}
      {advanced&&draft.mention&&<div className="st-mention"><AtSign size={14}/><span className="cut grow">{tr('{0}只请 {1} 回答 · {2}',draft.replyTo?tr('引用 #{0} · ',draft.replyTo):'',nameOf(r,recipient),recipient)}</span>
        <IconBtn disabled={frozen} title={tr('取消点名')} onClick={()=>edit({replyTo:undefined,mention:false,recipient:'',target:''})}><X size={15}/></IconBtn></div>}
      {mode==='replan'&&<div className="warning">{help}</div>}
      {problem&&<div className="warning" role="alert">{problem}</div>}
      {changed&&!frozen&&<div className="warning" role="alert">{tr('任务有变化，草稿已保留。')}<button className="textbtn" onClick={rebase}>{tr('改成本轮提问，继续编辑')}</button><button type="button" className="textbtn" onClick={()=>drafts.clear(r.id,draft)}>{tr('清除草稿')}</button></div>}
      <div className="textbox">
        {!!files.length&&<div className="chatfiles">{files.map(f=><button className="reference" disabled={frozen||loading} key={f.path} onClick={()=>edit({files:files.filter(v=>v!==f)})} title={tr('移除附件')}><span className="cut">{f.path}</span><X size={13}/></button>)}</div>}
        <textarea readOnly={frozen} ref={input} rows={2} aria-label={tr('发送群聊消息')} maxLength={draft.mention?3200:mode==='next'?12000:4000} placeholder={mode==='next'?tr('在这个协作空间里安排下一项任务…'):mode==='replan'?tr('输入新计划要遵守的条件…'):mode==='question'?tr('想问哪个智能体什么问题？'):mode==='suggestion'?tr('写下建议，让负责人评估…'):tr('补充需求，或 @智能体 提问…')} value={body} onChange={e=>{
          edit({body:e.target.value,origin:origin??here})
        }}
          onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing&&e.keyCode!==229&&(e.ctrlKey||e.metaKey||matchMedia('(pointer: fine)').matches)){e.preventDefault();void send()}}}/>
        <div className="flex draft-actions">
          <label className="recipient purpose"><select disabled={frozen||loading} aria-label={tr('消息类型')} value={mode} onChange={e=>{const selected=e.target.value as Draft;edit({draftMode:selected,recipient:'',target:'',mention:false,replyTo:undefined,origin:origin?{...origin,next:selected==='next'}:undefined});issue('')}}>
            {next&&<option value="next" disabled={!!files.length}>{tr('新任务')}</option>}
            {r.phase!=='done'&&<option value="update">{live?tr('补充需求'):tr('群公告')}</option>}
            {live&&r.phase!=='done'&&<option value="suggestion">{tr('提建议')}</option>}
            <option value="question">{tr('提问')}</option>
            {live&&r.phase!=='done'&&<option disabled={!!files.length||r.gate?.type==='recovery'} value="replan">{tr('重新规划')}</option>}
          </select></label>
          {mode==='question'?<label className="recipient"><AtSign size={13}/><select disabled={frozen||loading} value={recipient} aria-label={tr('选择收件人')} onChange={e=>edit({recipient:e.target.value,...(!e.target.value||e.target.value==='all'?{mention:false,replyTo:undefined}:{})})}><option value={live?'':leader.id}>{tr('负责人')}</option><option value="all">{tr('全员')}</option>{r.team.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>:targeting&&r.cards.length>0&&<label className="recipient"><Target size={13}/><select disabled={frozen||loading} value={target} aria-label={tr('关联任务')} onChange={e=>edit({target:e.target.value})}><option value="">{tr('整个协作空间')}</option>{r.cards.map(c=><option key={c.id} value={c.id}>{c.id} {c.title}</option>)}</select></label>}
          {targeting&&!draft.mention&&<><input ref={upload} type="file" multiple hidden onChange={e=>void addFiles(e.target.files)}/><IconBtn disabled={frozen||loading} title={tr('添加参考文件')} onClick={()=>upload.current?.click()}><Paperclip size={16}/></IconBtn></>}
          <div className="grow"/>
          <button className="send" type="button" disabled={!body.trim()||blocked} onClick={()=>void send()} aria-label={mode==='next'?tr('提交下一项任务'):tr('发送消息')}><ArrowUp size={17} strokeWidth={2.5}/></button>
        </div>
      </div>
      {mode!=='replan'&&<p className="hint">{live?(['waiting','paused'].includes(r.status)?tr('消息会先排队，恢复协作后由负责人处理。'):files.length?tr('附件只作参考，不会覆盖已交付的文件。'):help):tr('离线演示使用预设回复，不会调用 CLI。')}</p>}
    </footer>:<footer className="readonly"><History size={15}/>{readOnly?tr('当前记录仅供查看'):r.engine==='demo'?tr('演示已结束'):tr('本轮已结束')}<button className="textbtn" onClick={openFull}>{tr('查看完整记录')}</button></footer>}
  </aside>
}
