import {useEffect,useLayoutEffect,useRef,useState,useSyncExternalStore} from 'react'
import {ArrowDown,ArrowUp,ArrowUpRight,Bot,Check,ChevronRight,CircleAlert,ClipboardList,FileText,FilePenLine,Folder,LoaderCircle,MessageCircle,Paperclip,Play,Reply,Settings2,SlidersHorizontal,UsersRound,X} from 'lucide-react'
import type {AssistantFeed,AssistantMessage,PendingRequest} from '../shared/assistant.ts'
import {mergeFeed} from '../shared/assistant.ts'
import {checkNames,nameOf,summaryState,providers} from '../shared/types.ts'
import type {Summary,Info,Room} from '../shared/types.ts'
import type {Drafts,FollowKind,FollowTarget,RoutingDraft} from './drafts.ts'
import {requestLabel} from '../shared/models.ts'
import {afterResize,clock,date,IconBtn,Content,short,Loader,Modal} from './ui.tsx'
import {handheld} from './native.ts'
import {Settings,initialBrief,submission,briefRevisions,briefLabel,spaceOptions} from './brief.tsx'
import {DraftNotice,SameWork,useStudio} from './panel.tsx'
import {DuplicateError,RequestError,conversation,requestId,save,view} from './api.ts'
import {attachText} from './attachments.ts'
import './assistant.css'

type Target=FollowTarget
type Route='board'|'files'|'chat'
const labels={update:'补充需求',suggestion:'建议',question:'提问',next:'下一期任务',resolve:'答复决定'}
type Follow=FollowKind
type Props={
  visible:boolean;rooms:Summary[];info:Info;drafts:Drafts
  open:(id:string,destination:Route)=>void
  refresh:()=>Promise<void>;refreshModels:()=>Promise<void>;error:(e:unknown)=>void
  saveProfile:import('./brief.tsx').SaveProfile;demo:()=>void;setup:()=>void;manual:(settings:import('./brief.tsx').ManualSetup)=>void;unread:(n:number)=>void;busy:boolean
}

function Pending({item,busy,act}:{item:PendingRequest;busy:boolean;act:(op:string)=>void}){
  return <div className={'intake-state '+(item.state==='failed'?'failed':'')} role="status">
    {item.state==='failed'?<CircleAlert size={16}/>:<LoaderCircle className="spin" size={16}/>}
    <div className="grow"><b>{item.state==='planning'?'正在分析需求':item.state==='queued'?'等待主 Bot 接收':'尚未派工'} · {providers[item.planner.provider]}</b>
      <span>{short(item.title,50)}</span>{item.reason&&<p>{item.reason}</p>}</div>
    <div>{item.state==='failed'&&<button className="textbtn" disabled={busy} onClick={()=>act('retry')}>重试</button>}
      <button className="textbtn" disabled={busy} onClick={()=>act('cancel')}>撤回</button></div>
  </div>
}
function Approval({room,close,approve,busy}:{room:Room;close:()=>void;approve:()=>void;busy:boolean}){
  return <Modal title="确认分工" close={close}><div className="approval-details padded">
    <h3>{room.title} · 第 {room.cycle} 期</h3>
    <Content text={room.plan} max={680}/>
    <ol>{room.cards.map(c=><li key={c.id}><strong>{c.title}</strong>
      <p>{nameOf(room,c.owner)} 负责 · {nameOf(room,c.reviewer)} 复核</p>
      <Content text={c.acceptance} small max={500}/></li>)}</ol>
    <p className="hint">{checkNames[room.options.check]} · 本期上限 {room.options.maxTurns} 个成员回合</p>
    <footer className="flex end"><button className="textbtn" onClick={close}>稍后处理</button>
      <button className="primary" disabled={busy} onClick={approve}>确认并执行</button></footer>
  </div></Modal>
}
function Line({m,room,latest,open,onReply,review,frozen}:{frozen?:boolean;review:(room:Summary,gate:string)=>void;m:AssistantMessage;room?:Summary;latest:boolean;open:Props['open'];onReply:(t:Target,kind?:Follow)=>void}){
  const portal=useStudio()
  const me=m.actor==='user'
  const p=room?.progress
  const continuing=room&&room.engine==='live'&&!room.archived&&room.status!=='cancelled'&&room.cycle===m.cycle&&room.space
  const currentGate=continuing&&room.status==='waiting'&&!!m.gate&&room.attention?.type===m.gate.type&&room.attention.at===m.gate.at
  const decision=currentGate&&m.gate?.type==='decision'
  const details=room&&!me&&(latest||currentGate||m.kind==='delivery')
  const status=room?summaryState(room):''
  return <article className={'bot-line'+(me?' author':'')+(m.kind==='delivery'?' delivered':'')} data-message={m.seq}>
    {!me&&<span className="assistant-mark" aria-hidden><Bot size={18}/></span>}
    <div className="bot-copy">
      <div className="bot-by">{!me&&<b>主 Bot</b>}{room&&<button type="button" className="cut" onClick={()=>open(room.id,'board')}>{room.title}</button>}
        <time dateTime={new Date(m.at).toISOString()}>{clock(m.at)}</time></div>
      <Content text={m.body} max={me?400:m.kind==='plan'?240:760}/>
      {m.files?.length?<div className="bot-file-list">{m.files.map(path=><span className="cut" key={path}><Paperclip size={16}/>{path}</span>)}</div>:null}
      {m.model&&<details className="bot-details"><summary>接待记录</summary>
        <span>{providers[m.model.provider]} · {requestLabel(m.model)}{m.usage?' · '+(m.usage.input+m.usage.output).toLocaleString('zh-CN')+' Token':''}</span></details>}
      {details&&<div className="bot-outcome">
        {latest&&<button className="bot-project" type="button" onClick={()=>open(room.id,'board')}>
          <ClipboardList size={16}/><span className="cut">{status}{p&&!(room.status==='finished'&&room.proof?.pending)?' · '+p.percent+'%':''}{room.status==='running'&&p?.left.startsWith('约 ')?' · 剩余'+p.left:''}</span><ChevronRight size={16}/>
        </button>}
        <div className="bot-controls">
          {currentGate&&m.gate?.type==='plan'&&<button type="button" onClick={()=>review(room,m.gate!.id)}><ClipboardList size={16}/>查看分工</button>}
          {portal&&m.kind==='delivery'&&room.cycle===m.cycle&&!!room.proof?.pending&&<button type="button" onClick={()=>portal.open({page:'evidence',room:room.id})}><ClipboardList size={16}/>核对证据</button>}
          {m.kind==='delivery'&&room.cycle===m.cycle&&<button type="button" onClick={()=>open(room.id,'files')}><FileText size={16}/>查看交付物</button>}
          {m.kind==='delivery'&&room.cycle!==m.cycle&&<button type="button" onClick={()=>open(room.id,'board')}><Check size={16}/>第 {m.cycle} 期已交付</button>}
          {latest&&<button type="button" onClick={()=>open(room.id,'chat')}><MessageCircle size={16}/>群聊</button>}
          {continuing&&(latest||decision)&&<button type="button" disabled={frozen} onClick={()=>onReply({id:room.id,title:room.title,cycle:room.cycle,gate:decision?m.gate?.id:undefined},
            decision?'resolve':room.status==='finished'?'question':'update')}><Reply size={16}/>{decision?'答复':'跟进'}</button>}
        </div>
      </div>}
      {portal&&m.program&&<button type="button" className="textbtn reply-bot" onClick={()=>portal.open({page:'program',id:m.program})}><ClipboardList size={16}/>查看协作方案</button>}
      {m.kind==='reply'&&!room&&!me&&!m.program&&<button type="button" className="textbtn reply-bot" onClick={()=>onReply({parent:m.seq,title:short(m.body,36)})}><Reply size={16}/>继续对话</button>}
    </div>
  </article>
}
export function Assistant({saveProfile,visible,rooms,info,drafts,open,refresh,refreshModels,error,demo,setup,manual,unread,busy}:Props){
  const [feed,setFeed]=useState<AssistantFeed>()
  const [problem,issue]=useState('')
  const [settings,configure]=useState(false)
  const [similar,showSimilar]=useState<DuplicateError>()
  const portal=useStudio()
  const [approval,inspect]=useState<Room>()
  const clarification=useRef(0)
  const [brief,apply]=useState(initialBrief)
  const [target,select]=useState<Target>()
  const [kind,mode]=useState<Follow>('update')
  const [working,lock]=useState(false)
  const [behind,showJump]=useState(false)
  const [previous,older]=useState(false)
  const box=useRef<HTMLDivElement>(null)
  const field=useRef<HTMLTextAreaElement>(null)
  const upload=useRef<HTMLInputElement>(null)
  const oldHeight=useRef(0)
  const atEnd=useRef(true)
  const cursor=useRef(0)
  const key=useRef('')
  const read=useRef(0)
  const guard=useRef(false)
  const onError=useRef(error)
  onError.current=error
  const draft=useSyncExternalStore(drafts.subscribe,()=>drafts.current('assistant'))
  const {body,files}=draft
  const initialized=useRef(false)
  const previousDraft=useRef(draft)
  useLayoutEffect(()=>{
    // Acknowledgments may arrive later on reconnect or after a manual check.
    // Release the old destination even when the original send promise failed.
    if(previousDraft.current.at&&!draft.at){
      key.current=''
      select(undefined);mode('update')
      apply(b=>b.structure||b.space==='new'?{...b,structure:undefined,...(b.space==='new'?{name:'',space:''}:{})}:b)
    }
    previousDraft.current=draft
    if(!draft.restored||initialized.current)return
    initialized.current=true
    if(draft.route){
      select(draft.route.target)
      mode(draft.route.kind)
      apply(draft.route.brief)
    }
  },[draft])
  const plan=briefRevisions(info,brief)
  const configurationChanged=!target&&(plan.invalid||!!draft.route&&(
    draft.route.presetId!==plan.presetId||draft.route.profileRev!==plan.profileRev||draft.route.presetRev!==plan.presetRev||
    !!brief.space&&brief.space!=='new'&&!rooms.some(r=>r.space?.id===brief.space)))
  function routing(next:Target|undefined=target,way=kind,settings=brief):RoutingDraft{
    const config=briefRevisions(info,settings)
    return {target:next,kind:way,brief:settings,presetId:config.presetId,presetRev:config.presetRev,profileRev:config.profileRev}
  }
  const focused=target&&'id' in target?target:undefined
  const current=focused&&rooms.find(r=>r.id===focused.id)
  const stale=configurationChanged||draft.restored||draft.pending||draft.missing||focused&&(!current||current.cycle!==focused.cycle||current.archived||current.status==='cancelled'||
    kind==='resolve'&&current.status!=='waiting'||kind==='next'&&current.status!=='finished'||current.status==='finished'&&!['next','question'].includes(kind))
  const firstProvider=(Object.keys(providers) as (keyof typeof providers)[]).find(id=>info.cli[id]?.signedIn)
  const ready=!!firstProvider
  const suggestTeam=firstProvider&&!brief.structure&&(brief.team==='auto'||brief.team==='default'&&!info.presets?.some(p=>p.preferred))
  const disabled=busy||working
  const frozen=disabled||!!draft.pending
  const waiting=feed?.pending??[]
  const messages=feed?.messages??[]
  const empty=!!feed&&!messages.length&&!waiting.length
  const maxlength=focused&&kind!=='next'?4000:12000
  const last=messages.at(-1)?.seq
  const latest=new Map<string,number>()
  for(const m of messages)if(m.room&&m.actor==='assistant')latest.set(m.room,m.seq)
  const change=(patch:Partial<typeof draft>)=>{if(draft.pending)return;key.current='';drafts.change('assistant',{route:draft.route??routing(),hint:target?'原跟进 · '+target.title:brief.structure==='project'?'多协作室草稿':brief.structure==='compare'?'对比草稿':'主 Bot',...patch})}
  const reply=(next?:Target,kind?:Follow)=>{
    if(frozen)return
    key.current=''
    select(next);mode(kind??'update')
    if(body||files.length)change({route:{...routing(next,kind??'update'),target:next},hint:next?'原跟进 · '+next.title:'主 Bot'})
    field.current?.focus()
  }
  useEffect(()=>{
    const latest=messages.at(-1)
    if(!visible||!latest?.clarification||latest.seq<=clarification.current)return
    clarification.current=latest.seq
    if(!body.trim()&&!files.length&&!target)select({parent:latest.seq,title:short(latest.body,34)})
  },[visible,last])
  // Coalesce bursts from several rooms. A slow but valid reply should not be
  // discarded every time the board changes on another device.
  const syncFeed=useRef(()=>{})
  useEffect(()=>{
    let live=true,fetching=false,queued=false
    const run=async()=>{
      if(fetching){queued=true;return}
      fetching=true
      try{
        do{
          queued=false
          const after=cursor.current
          const page=await conversation(after)
          if(!live)return
          setFeed(old=>mergeFeed(old,page,after))
          issue(old=>old==='无法读取主 Bot 对话，请重试。'?'':old)
          cursor.current=page.messages.at(-1)?.seq??after
          if(after&&page.earlier&&cursor.current>after)queued=true
        }while(live&&queued)
      }catch(e){
        if(live){issue('无法读取主 Bot 对话，请重试。');onError.current(e)}
      }finally{
        fetching=false
        if(live&&queued)void run()
      }
    }
    syncFeed.current=()=>{void run()}
    return ()=>{live=false;syncFeed.current=()=>{}}
  },[])
  useEffect(()=>{syncFeed.current()},[rooms])
  useEffect(()=>{
    const mark=()=>{
      if(visible&&document.visibilityState==='visible')read.current=last??0
      unread(messages.filter(m=>m.seq>read.current&&m.actor==='assistant'&&['delivery','reply','decision'].includes(m.kind)).length)
    }
    mark();document.addEventListener('visibilitychange',mark)
    return()=>document.removeEventListener('visibilitychange',mark)
  },[last,visible,unread])
  useLayoutEffect(()=>{
    const el=box.current
    if(!visible||!el)return
    if(oldHeight.current){el.scrollTop+=el.scrollHeight-oldHeight.current;oldHeight.current=0}
    else if(atEnd.current)el.scrollTop=el.scrollHeight
    else if(last)showJump(true)
  },[last,visible,messages[0]?.seq,waiting.length])
  useLayoutEffect(()=>{
    const el=box.current
    if(!el||!visible)return
    return afterResize(el,()=>{if(atEnd.current)el.scrollTop=el.scrollHeight})
  },[visible])
  useLayoutEffect(()=>{
    if(!field.current||!visible)return
    const el=field.current
    el.style.height='0px'
    el.style.height=Math.min(148,el.scrollHeight)+'px'
  },[body,visible,empty])
  async function earlier(){
    if(!feed?.earlier||!messages.length||previous)return
    older(true)
    const from=messages[0].seq
    try{
      const page=await conversation(-from)
      oldHeight.current=box.current?.scrollHeight??0
      setFeed(old=>mergeFeed(old,page,-from))
    }catch(e){error(e)}finally{older(false)}
  }
  async function review(item:Summary,gate:string){
    if(disabled)return
    lock(true)
    try{
      const {room}=await view(item.id)
      if(!room.assistant||room.gate?.type!=='plan'||room.gate.id!==gate||room.cycle!==item.cycle)throw new Error('分工已更新，请查看最新计划。')
      inspect(room)
    }catch(e){error(e)}finally{lock(false)}
  }
  async function approve(){
    if(!approval||disabled||guard.current)return
    lock(true);guard.current=true
    try{
      await save('assistant',{op:'approve',room:approval.id,rev:approval.rev,gate:approval.gate?.id,cycle:approval.cycle})
      await refresh()
    }catch(e){error(e)}
    finally{inspect(undefined);lock(false);guard.current=false}
  }
  async function send(op='send',id?:string,separate=false){
    if(disabled||guard.current||op==='send'&&(!body.trim()||stale||body.length>maxlength))return
    guard.current=true;lock(true);issue('')
    let sent=draft
    try{
      const data=op!=='send'?{op,id}:focused?{op:'follow',kind,room:focused.id,cycle:focused.cycle,gate:focused.gate,body,files}:
        {op,body,files,guard:!!portal&&!separate&&!brief.structure,parent:target&&'parent' in target?target.parent:undefined,...submission(info,brief)}
      const identifier=op==='send'?(key.current||=requestId()):undefined
      if(portal&&identifier)sent=await drafts.markSending('assistant',draft,identifier)
      await save('assistant',portal&&identifier?{...data,track:true}:data,identifier)
      if(op==='send'){
        drafts.clear('assistant',sent)
        key.current=''
      }
      atEnd.current=true;showJump(false)
      await refresh()
    }catch(e){
      if(e instanceof DuplicateError||e instanceof RequestError){drafts.unsent('assistant',sent);key.current=''}
      if(e instanceof DuplicateError)showSimilar(e)
      else error(e)
    }finally{lock(false);guard.current=false}
  }
  async function add(chosen:FileList|null){
    if(!chosen?.length||frozen)return
    lock(true);issue('')
    try{
      const all=await attachText(files,chosen,!!focused)
      if(drafts.current('assistant')!==draft)throw new Error('草稿已变化，请重新选择。')
      change({files:all})
    }
    catch(e){issue(e instanceof TypeError?'请选择 UTF-8 文本文件。':(e as Error).message)}
    finally{lock(false);if(upload.current)upload.current.value=''}
  }
  return <main className={'personal'+(empty?' empty-thread':'')} hidden={!visible} aria-label="主 Bot 对话">
    <div className="bot-scroll" ref={box} onScroll={e=>{
      const el=e.currentTarget
      atEnd.current=el.scrollHeight-el.scrollTop-el.clientHeight<72
      if(atEnd.current)showJump(false)
    }}>
      {!feed&&!problem&&<Loader text="读取对话…"/>}
      {empty?<section className="bot-hello">
        <span className="bot-symbol" aria-hidden="true"><Bot size={34}/></span>
        <h1>今天想完成什么？</h1>
        <p>我来组建团队、跟进进度，把成果带回这里。</p>
        {!ready&&<button className="outline" onClick={setup}><Settings2 size={16}/>接入第一个 Agent<ChevronRight size={16}/></button>}
      </section>:<section className="bot-stream" aria-label="助理消息">
        {feed?.earlier&&<button className="textbtn earlier" onClick={earlier} disabled={previous}>查看更早的对话</button>}
        {messages.map((m,i)=><div key={m.seq}>
          {(!i||date(m.at)!==date(messages[i-1].at))&&<div className="datediv">{date(m.at)}</div>}
          <Line m={m} room={rooms.find(r=>r.id===m.room)} latest={!!m.room&&m.seq===latest.get(m.room)} open={open} frozen={frozen} onReply={reply} review={(item,gate)=>void review(item,gate)}/>
        </div>)}
        {waiting.map(item=><Pending key={item.id} item={item} busy={disabled} act={op=>void send(op,item.id)}/>)}
      </section>}
    </div>
    <div className="bot-bottom">
      {behind&&<button type="button" className="jump-latest" onClick={()=>{if(box.current)box.current.scrollTop=box.current.scrollHeight;showJump(false)}}><ArrowDown size={16}/>最新消息</button>}
      {problem&&<div role="alert" className="bot-error"><span className="grow">{problem}</span>
        <button className="textbtn" onClick={()=>{issue('');void refresh().catch(error)}}>重试</button></div>}
      {portal&&<DraftNotice drafts={drafts} id="assistant" draft={draft} disabled={working}/>}
      {configurationChanged?<p role="status" className="bot-error">团队、主 Bot 或工作空间已变更。请打开协作设置重新核对。</p>:stale&&!draft.restored&&!draft.pending&&!draft.missing&&<p role="status" className="bot-error">任务状态已变化。请重新选择跟进目标，草稿仍保留。</p>}
      {target&&<div className="bot-target">
        <Reply size={16}/><span className="grow cut">{target.title}</span>
        {focused&&current&&<select disabled={frozen} aria-label="跟进方式" value={kind} onChange={e=>{key.current='';mode(e.target.value as Follow);change({route:routing(target,e.target.value as Follow)})}}>
          {(Object.keys(labels) as Follow[]).filter(v=>v==='resolve'?!!focused.gate:v==='question'||(current.status==='finished'?v==='next':v!=='next')).map(v=><option value={v} key={v}>{labels[v]}</option>)}
        </select>}
        <IconBtn disabled={frozen} title="取消跟进" onClick={()=>reply()}><X size={16}/></IconBtn>
      </div>}
      {!focused&&brief.space&&<div className="bot-target"><Folder size={16}/><span className="grow cut">{brief.space==='new'?brief.name:spaceOptions(rooms).find(s=>s.id===brief.space)?.name}</span>
        <IconBtn disabled={frozen} title="改为自动创建空间" onClick={()=>{const b={...brief,space:''};apply(b);change({route:routing(undefined,kind,b)});key.current=''}}><X size={16}/></IconBtn></div>}
      <form className="bot-compose" onSubmit={e=>{e.preventDefault();void send()}}>
        {!!files.length&&<div className="bot-file-list">{files.map(f=><button type="button" disabled={frozen} key={f.path} onClick={()=>change({files:files.filter(x=>x!==f)})}><span className="cut">{f.path}</span><X size={16}/></button>)}</div>}
        <textarea ref={field} readOnly={frozen} aria-label="发给主 Bot" rows={1} value={body} maxLength={maxlength} placeholder={focused?labels[kind]+'…':target?'继续和主 Bot 对话…':empty?'描述任务，或添加参考文件…':'发给主 Bot…'}
          onChange={e=>change({body:e.target.value})} onKeyDown={e=>{
            if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing&&e.keyCode!==229&&(!handheld&&!matchMedia('(pointer:coarse)').matches||e.metaKey||e.ctrlKey)){
              e.preventDefault();void send()
            }
          }}/>
        <div className="bot-tools">
          <input hidden type="file" ref={upload} multiple onChange={e=>void add(e.target.files)}/>
          {(!focused||!['next','resolve'].includes(kind))&&<IconBtn disabled={frozen} title="添加附件" onClick={()=>upload.current?.click()}><Paperclip size={18}/></IconBtn>}
          {!focused&&<button type="button" disabled={frozen} className="bot-settings" aria-label={'协作设置 · '+briefLabel(info,brief)} title="协作设置" onClick={()=>configure(true)}>
            <SlidersHorizontal size={16}/><span className="cut">{brief.structure==='project'?'多协作室':brief.structure==='compare'?'对比方案':briefLabel(info,brief)}</span></button>}
          {focused&&current&&<button type="button" className="bot-settings" onClick={()=>open(current.id,'board')}>查看看板<ArrowUpRight size={16}/></button>}
          <div className="grow"/>
          {body.length>maxlength-80&&<small>{body.length}/{maxlength}</small>}
          <button className="primary bot-send" aria-label="发送给主 Bot" disabled={disabled||!body.trim()||body.length>maxlength||!!stale} title="发送"><ArrowUp size={20}/></button>
        </div>
      </form>
      {empty&&<div className="bot-intro-links">
        {!body&&!target&&!files.length&&<button type="button" disabled={frozen} title="只填入示例，确认后再发送" onClick={()=>{
          change({body:'请帮我整理一份项目上线清单。按上线前、上线中、上线后三个阶段列出要做的事和验收标准，最后交付一份 Markdown 文档。'})
          field.current?.focus()
        }}><FilePenLine size={16}/>填入示例</button>}
        {suggestTeam&&!body&&!target&&!files.length&&<button type="button" disabled={frozen} title="填入三个独立会话的协作示例，确认后再发送" onClick={()=>{
          change({body:'请用三个 '+providers[firstProvider].replace(' CLI','')+' 会话整理一份旅行清单，附上可复用的行前检查表。'})
          field.current?.focus()
        }}><UsersRound size={16}/>组队示例</button>}
        <button disabled={disabled} onClick={demo}><Play size={16}/>看演示</button>
      </div>}
    </div>
    {similar&&<SameWork matches={similar.matches} close={()=>showSimilar(undefined)} busy={disabled}
      open={id=>{showSimilar(undefined);open(id,'board')}} separate={()=>{showSimilar(undefined);void send('send',undefined,true)}}
      follow={row=>{showSimilar(undefined);if(row.room&&row.cycle)reply({id:row.room,title:row.title,cycle:row.cycle},row.delivered?'next':'update')}}/>}
    {approval&&<Approval room={approval} busy={disabled} approve={()=>void approve()} close={()=>inspect(undefined)}/>}
    {settings&&<Settings saveProfile={saveProfile} initial={brief} info={info} rooms={rooms} close={()=>configure(false)} refresh={refreshModels}
      manual={config=>{configure(false);manual(config)}} apply={(b,profileRev)=>{key.current='';configure(false);apply(b);if(body||files.length)change({route:{...routing(target,kind,b),profileRev}})}}/>}
  </main>
}

/** Static, pre-reviewed transcript. The standalone player has no network,
 * editable prompts, approval actions or access to a host. */
export function AssistantTour({messages,room,visible,open,trial}:{messages:AssistantMessage[];room:Summary;visible:boolean;open:Props['open'];trial:()=>void}){
  const [step,advance]=useState(0)
  const box=useRef<HTMLDivElement>(null)
  const final=step===messages.length
  useLayoutEffect(()=>{
    const el=box.current
    if(!visible||!el)return
    const latest=()=>{el.scrollTop=el.scrollHeight}
    latest()
    return afterResize(el,latest)
  },[step,visible])
  return <main aria-label="主 Bot 演示" className={'personal tour'+(step?'':' empty-thread')} hidden={!visible}>
    <div className="bot-scroll" ref={box}>
      {!step?<section className="bot-hello"><Bot size={32}/><h1>把任务交给主 Bot</h1>
        <p>体验三个 Codex 会话如何分工。使用固定示例，不连接主机或调用模型。</p>
      </section>:<section className="bot-stream" aria-live="polite">
        <div className="datediv">离线模拟 · {date(messages[0].at)}</div>
        {messages.slice(0,step).map(m=><Line key={m.seq} m={m} room={m.room&&final?room:undefined}
          latest={final&&m===messages.at(-1)} open={open} onReply={()=>{}} review={()=>{}}/>)}
      </section>}
    </div>
    <div className="bot-bottom">
      {!step?<div className="bot-compose"><p>{messages[0].body}</p>
        <div className="bot-tools"><span className="hint">模拟 · Codex × 3</span><span className="grow"/>
          <button className="primary" onClick={()=>advance(2)}>发送示例需求<ArrowUp size={16}/></button>
        </div></div>:<div className="tour-footer">
        <button className="textbtn" onClick={()=>advance(0)}>重新体验</button>
        <span className="grow"/>
        {final?<button className="outline" onClick={trial}><UsersRound size={16}/>试配团队</button>:
          <button className="primary" onClick={()=>advance(step+1)}>{step===2?'查看 Leader 分工':'查看交付报告'}<ChevronRight size={16}/></button>}
      </div>}
    </div>
  </main>
}
