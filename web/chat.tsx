import type {Drafts,DraftMode as Draft} from './drafts.ts'
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowDown, ArrowRight, ArrowUp, AtSign, Paperclip, Target, Crown, BadgeCheck, CircleCheck, CircleHelp, Filter, History, MessageCircle, MessagesSquare, Search, Users, X } from 'lucide-react'
import { isTerminal, nameOf, plainMessage, roles, leaderOf } from '../shared/types.ts'
import type { Message, Room, View, Change, InputFile } from '../shared/types.ts'
import { Avatar, Content, Empty, IconBtn, clock, date } from './ui.tsx'
import type { Action } from './ui.tsx'
import { offline } from './api.ts'

export const kinds:Record<Message['kind'],string>={goal:'任务',discussion:'讨论',plan:'计划',submit:'提交',approve:'通过',revise:'返工',question:'提问',answer:'答复',handoff:'交接',note:'补充',system:'动态',start:'开始',error:'错误',check:'验收',finish:'交付',decision:'决策',conflict:'冲突'}

export const supplementNames={update:'补充需求',question:'提问',suggestion:'建议'}
export const responseNames={queued:'等待 Leader',applied:'已纳入要求',answered:'已回应',replanned:'已重拟计划',waiting:'待你确认'}
export function Chat({drafts,view,readOnly,action,members,openCard,openFull,locked,preview,earlier,loadingEarlier}:{drafts:Drafts;view:View;readOnly:boolean;action:Action;members:()=>void;openCard:(id:string)=>void;openFull:()=>void;locked:boolean;preview:(c:Change)=>void;earlier:()=>Promise<void>;loadingEarlier:boolean}) {
  const {room:r,messages}=view
  const draft=useSyncExternalStore(drafts.subscribe,()=>drafts.current(r.id))
  const {recipient,body,origin,draftMode,target,files}=draft
  const edit=(patch:Partial<typeof draft>)=>drafts.change(r.id,patch)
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
  const fresh=useRef(true)
  const input=useRef<HTMLTextAreaElement>(null)
  const terminal=isTerminal(r)
  const mayAsk=r.status==='finished'&&r.engine==='live'&&!r.archived
  const next=mayAsk&&!r.queue?.length
  const mode:Draft=next?(draftMode==='question'||files.length?'question':'next'):r.phase==='done'?'question':draftMode==='next'?'update':draftMode??'update'
  const here={cycle:r.cycle,done:r.phase==='done',next:mode==='next'}
  const changed=!!origin&&(origin.cycle!==r.cycle||(!origin.done&&here.done)||origin.next!==here.next)&&!!(body.trim()||files.length)
  const rebase=()=>edit({origin:{...here,next:false},target:'',recipient:'',draftMode:'question'})
  const leader=leaderOf(r)
  const live=r.engine==='live'
  const targeting=live&&mode!=='next'&&mode!=='replan'
  const canSpeak=!readOnly&&(!terminal||mayAsk)
  const list=messages.filter(m=>m.kind!=='start'&&(filter==='all'||(filter==='dialog'?['question','answer','handoff'].includes(m.kind):['goal','plan','approve','revise','check','finish','decision','conflict'].includes(m.kind)))&&(!who||m.actor===who)&&(!query||[m.body,nameOf(r,m.actor),m.task,kinds[m.kind]].join(' ').toLowerCase().includes(query.toLowerCase())))
  const actors=r.active.filter(a=>a.actor!=='system')
  function bottom(){
    const b=box.current
    if(b)b.scrollTop=b.scrollHeight
    follow.current=true;setBehind(false)
  }
  useLayoutEffect(()=>{
    if(fresh.current||follow.current){bottom();fresh.current=false}
    else setBehind(true)
  },[list.at(-1)?.seq])
  useLayoutEffect(()=>{
    const b=box.current
    if(previousSize.current&&b){
      b.scrollTop+=b.scrollHeight-previousSize.current
      previousSize.current=0
    }
  },[messages[0]?.seq])
  useLayoutEffect(()=>{if(query||who||filter!=='all'){if(box.current)box.current.scrollTop=0}else bottom()},[query,who,filter])
  useLayoutEffect(()=>{
    const observer=new ResizeObserver(()=>{if(follow.current&&box.current?.clientHeight)bottom()})
    if(box.current)observer.observe(box.current)
    return()=>observer.disconnect()
  },[])
  function jump(m:Message) {
    const found=messages.find(n=>(n.kind==='question'||n.kind==='note')&&n.link&&m.link?.startsWith(n.link))
    if(!found)return
    search('');setWho('');narrow('all')
    requestAnimationFrame(()=>{
      const el=document.getElementById('m'+found.seq)
      el?.scrollIntoView({block:'center',behavior:'smooth'})
      el?.animate([{background:'var(--mint)'},{background:'transparent'}],{duration:2000})
    })
  }
  async function addFiles(chosen:FileList|null){
    if(!chosen?.length)return
    issue('');load(true)
    try{
      const all=[...files]
      let bytes=all.reduce((n,f)=>n+new Blob([f.content]).size,0)
      for(const file of chosen){
        if(file.size>384*1024||bytes+file.size>1024*1024||all.length>=12)throw new Error('最多补充 12 份文本，单份 ≤ 384 KiB，总计 ≤ 1 MiB。')
        if(all.some(f=>f.path===file.name))throw new Error('请勿重复添加 '+file.name)
        const content=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())
        if(content.includes('\0'))throw new Error('附件仅支持 UTF-8 文本')
        all.push({path:file.name,content});bytes+=file.size
      }
      const current=drafts.current(r.id)
      if(current.files!==files)throw new Error('附件已变化，请重新选择。')
      edit({files:all,origin:current.origin??{...here,next:false}})
    }catch(e){issue(e instanceof TypeError?'请选用 UTF-8 文本材料':(e as Error).message)}
    finally{load(false);if(upload.current)upload.current.value=''}
  }
  async function send(){
    if(locked||loading||changed||!body.trim())return
    const prefix=body.match(/^@([^\s]+)\s+([\s\S]+)$/u)
    const tag=prefix?.[1]==='全员'?'all':r.team.find(a=>a.name===prefix?.[1])?.id
    const direct=tag&&mode!=='replan'
    const value=direct&&prefix?prefix[2]:body.trim()
    const dest=direct?tag:mode==='question'?(recipient||leader.id):undefined
    const op=direct?'message':mode==='next'?'next':mode==='replan'?'replan':'message'
    const result=await action({op,body:value,kind:direct?'question':mode,to:dest,target:target||undefined,files})
    if(result&&drafts.clear(r.id,draft)){
      issue('')
      search('');setWho('');narrow('all');bottom()
    }
  }
  const help=mode==='next'?'新任务沿用成员会话和已交付文件。':mode==='replan'?'立即停止未完成的回合，保留已复核文件并重新规划。':
    mode==='question'?'Leader 先回应或转达，提问不会派发新工作。':mode==='suggestion'?'Leader 会评估建议，并在群里解释是否采纳。':
    'Leader 先评估影响，需要时会重新规划。'
  return <aside className="chat" aria-label="协作群聊">
    <header className="chat-head">
      <MessagesSquare size={19}/><h2>协作群聊</h2><span className="count">{r.team.length+1}</span>
      <div className="grow"/>
      <IconBtn title="搜索群消息" active={find} onClick={()=>{setFind(!find);search('');setWho('')}}><Search size={17}/></IconBtn>
      <IconBtn title="群成员与用量" onClick={members}><Users size={17}/></IconBtn>
    </header>
    {find?<div className="chatsearch">
      <div className="search"><Search size={15}/><input autoFocus aria-label="搜索内容" placeholder="搜消息、卡号、成员…" value={query} onChange={e=>search(e.target.value)}/>{query&&<IconBtn title="清空搜索" onClick={()=>search('')}><X size={14}/></IconBtn>}</div>
      <select value={who} onChange={e=>setWho(e.target.value)} aria-label="发言人"><option value="">全部成员</option><option value="user">我</option>{r.team.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select>
    </div>:<div className="chatfilter">
      <button aria-pressed={filter==='all'} onClick={()=>narrow('all')}>全部消息</button>
      <button aria-pressed={filter==='dialog'} onClick={()=>narrow('dialog')}>问答与交接</button>
      <button aria-pressed={filter==='key'} onClick={()=>narrow('key')}>关键结论</button>
      <div className="grow"/><span>{list.length} 条</span>
    </div>}
    <div className="chatlog" ref={box} onScroll={e=>{
      const b=e.currentTarget
      follow.current=b.scrollHeight-b.clientHeight-b.scrollTop<60
      if(follow.current)setBehind(false)
    }}>
      {view.earlier&&<button className="textbtn more-events" disabled={loadingEarlier} onClick={()=>{
        previousSize.current=box.current?.scrollHeight??0
        follow.current=false
        void earlier()
      }}>加载更早的消息</button>}
      {!list.length&&<Empty><Filter size={22}/>还没有匹配的消息</Empty>}
      {list.map((m,index)=>{
        const a=r.team.find(a=>a.id===m.actor)
        const day=!index||date(m.at)!==date(list[index-1].at)
        const sup=supplemental(m)
        const isSystem=m.actor==='system'
        const important=m.kind==='check'||m.kind==='finish'
        return <div key={m.seq}>
          {(day||m.cycle!==list[index-1]?.cycle)&&<div className="datediv">{date(m.at)}{r.cycle>1?' · 第 '+m.cycle+' 期':''}</div>}
          {isSystem&&!important?<div className={'systemline '+m.kind}><span>{clock(m.at)}</span><span>{m.body}</span></div>:
          <article id={'m'+m.seq} className={'msg '+m.kind}>
            <Avatar a={a} person={m.actor==='user'} size={32}/>
            <div className="msgbody">
              <div className="byline">
                <strong>{nameOf(r,m.actor)}</strong>
                {m.actor===leader.id&&<span className="chatlead" title="Leader"><Crown size={11}/>Leader</span>}
                {m.to&&<><ArrowRight size={12}/><span>{m.to==='all'?'全员':nameOf(r,m.to)}</span></>}
                <time>{clock(m.at)}</time>
                {m.task&&m.cycle===r.cycle&&<button className="linktag" onClick={()=>openCard(m.task!)}>{m.task}</button>}
              </div>
              <div className="speech">
                {sup&&<small className="intent extra">{supplementNames[sup.kind]}</small>}
                {!sup&&m.kind!=='discussion'&&m.kind!=='note'&&<small className={'intent '+m.kind}>
                  {m.kind==='approve'&&<CircleCheck size={12}/>}{m.kind==='finish'&&<BadgeCheck size={13}/>}{m.kind==='question'&&<CircleHelp size={12}/>}{kinds[m.kind]}
                </small>}
                <Content text={plainMessage(m.body)} max={m.kind==='goal'?140:220} small/>
              </div>
              {sup&&<>
                {Object.entries(sup.files).map(([path,after])=><button className="reference" key={path} onClick={()=>preview({path,before:null,after})}><Paperclip size={13}/>{path}</button>)}
                <span className={'receipt '+sup.state}>{responseNames[sup.state]}</span>
              </>}
              {m.kind==='answer'&&m.link&&<button className="reply" onClick={()=>jump(m)}><MessageCircle size={12}/>查看原消息</button>}
            </div>
          </article>}
        </div>
      })}
    </div>
    {behind&&<button className="newmsg" onClick={bottom}><ArrowDown size={15}/>新消息</button>}
    {actors.length>0&&<div className="typing" aria-live="polite"><i/>{actors.map(a=>nameOf(r,a.actor)+' · '+roles[a.kind]).join('　')}</div>}
    {canSpeak?<footer className="composer">
      {mode==='replan'&&<div className="warning">{help}</div>}
      {problem&&<div className="warning" role="alert">{problem}</div>}
      {changed&&<div className="warning" role="alert">任务已变化，草稿还在。<button className="textbtn" onClick={rebase}>按本期提问继续编辑</button><button type="button" className="textbtn" onClick={()=>drafts.clear(r.id,draft)}>清除草稿</button></div>}
      <div className="textbox">
        {!!files.length&&<div className="chatfiles">{files.map(f=><button className="reference" key={f.path} onClick={()=>edit({files:files.filter(v=>v!==f)})} title="移除附件"><span className="cut">{f.path}</span><X size={13}/></button>)}</div>}
        <textarea ref={input} rows={2} aria-label="发送群消息" maxLength={mode==='next'?12000:4000} placeholder={mode==='next'?'继续在这个群里布置下一项任务…':mode==='replan'?'输入新的计划约束…':mode==='question'?'想问哪位成员什么问题？':mode==='suggestion'?'写下具体意见，让 Leader 评估…':'补充要求，或 @成员 提问…'} value={body} onChange={e=>{
          edit({body:e.target.value,origin:origin??here})
        }}
          onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing&&matchMedia('(pointer: fine)').matches){e.preventDefault();void send()}}}/>
        <div className="flex draft-actions">
          <label className="recipient purpose"><select aria-label="消息用途" value={mode} onChange={e=>{const selected=e.target.value as Draft;edit({draftMode:selected,recipient:'',target:'',origin:origin?{...origin,next:selected==='next'}:undefined});issue('')}}>
            {next&&<option value="next" disabled={!!files.length}>新任务</option>}
            {r.phase!=='done'&&<option value="update">{live?'补充需求':'群公告'}</option>}
            {live&&r.phase!=='done'&&<option value="suggestion">提建议</option>}
            <option value="question">提问</option>
            {live&&r.phase!=='done'&&<option disabled={!!files.length||r.gate?.type==='recovery'} value="replan">重拟计划</option>}
          </select></label>
          {mode==='question'?<label className="recipient"><AtSign size={13}/><select value={recipient} aria-label="选择收件人" onChange={e=>edit({recipient:e.target.value})}><option value={live?'':leader.id}>Leader</option><option value="all">全员</option>{r.team.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>:targeting&&r.cards.length>0&&<label className="recipient"><Target size={13}/><select value={target} aria-label="关联任务" onChange={e=>edit({target:e.target.value})}><option value="">全局</option>{r.cards.map(c=><option key={c.id} value={c.id}>{c.id} {c.title}</option>)}</select></label>}
          {targeting&&<><input ref={upload} type="file" multiple hidden onChange={e=>void addFiles(e.target.files)}/><IconBtn title="补充参考文件" onClick={()=>upload.current?.click()}><Paperclip size={16}/></IconBtn></>}
          <div className="grow"/>
          <button className="send" type="button" disabled={!body.trim()||locked||loading||changed} onClick={()=>void send()} aria-label={mode==='next'?'提交下一项任务':'发送消息'}><ArrowUp size={17} strokeWidth={2.5}/></button>
        </div>
      </div>
      {mode!=='replan'&&<p className="hint">{live?(['waiting','paused'].includes(r.status)?'消息将先排队，恢复协作后由 Leader 处理。':files.length?'附件作为参考资料，不会覆盖交付文件。':help):'离线演示采用固定回答，不会调用 CLI。'}</p>}
    </footer>:<footer className="readonly"><History size={15}/>{readOnly?'当前为只读记录':r.engine==='demo'?'演示已结束':'本轮已结束'}<button className="textbtn" onClick={openFull}>查看完整记录</button></footer>}
  </aside>
}
