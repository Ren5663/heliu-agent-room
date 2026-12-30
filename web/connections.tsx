import {locale} from '../shared/language.ts'
import {tr} from './i18n.ts'
import {useState} from 'react'
import {ArrowRight,ChevronRight,Clock,CloudCog,Copy,GitPullRequest,KeyRound,Lock,RotateCw,ShieldCheck} from 'lucide-react'
import type {InspectionList,Offer,WatchView} from '../shared/studio.ts'
import {inspectionStatus,checkState,followProblem} from '../shared/studio.ts'
import {providers,providerIds} from '../shared/types.ts'
import type {Member,Room} from '../shared/types.ts'
import {ModelFields} from './models.tsx'
import {ScopeFields} from './scope.tsx'
import type {Grant} from './scope.tsx'
import {Confirm,Files,Nothing,PickRoom,Toggle,useAction,useLoad,usePanel,useRoom} from './panel.tsx'
import type {Panel} from './panel.tsx'
import {Content,short,useTime} from './ui.tsx'
import {stamp} from './format.ts'
import {desk,save} from './api.ts'

const inspect=<T,>(action:string,data?:Record<string,unknown>)=>desk<T>({...data,op:'inspection',action})
function Clipboard({text,label}:{text:string;label:string}){
  const [msg,set]=useState(label)
  return <button type="button" className="textbtn" onClick={async()=>{
    try{await navigator.clipboard.writeText(text);set(tr('已复制'))}catch{set(tr('请选择要复制的文字。'))}
  }}><Copy size={15}/>{msg}</button>
}
export function AccessHelp(){
  const {info,rooms,machine}=usePanel()
  const [grant,change]=useState<Grant>({spaces:[],hours:24,rights:['view']})
  const command=['./room pair',...grant.spaces.map(s=>'--space '+s),'--rights '+grant.rights.join(','),'--hours '+grant.hours].join(' ')
  return <>
    <h3><KeyRound size={16}/>{tr('允许其他设备访问指定项目')}</h3>
    <p>{tr('在 Windows 或 macOS 上，打开“主机与设备”，开启 Tailscale 共享，再选择允许访问的项目。')}</p>
    <button className="outline" onClick={machine}>{tr('主机与设备')}<ChevronRight size={15}/></button>
    {info.hostKind==='Linux'&&<><h3>{tr('Linux 主机的配对命令')}</h3>
      <small>{tr('请由主机所有者在服务端目录执行。配对码只在可信设备之间传递。运行 ./room devices 查看授权，运行 ./room revoke 设备编号 撤销授权。')}</small>
      <ScopeFields rooms={rooms} value={grant} change={change}/>
      {!!grant.spaces.length&&grant.hours>=1&&grant.hours<=720&&<><pre>{command}</pre><Clipboard text={command} label={tr('复制命令')}/></>}
    </>}
    <small>{tr('只授予必要权限。即使关闭下载，聊天内容里仍可能包含代码。撤销授权会断开设备连接，无法删除已保存的离线副本。')}</small>
  </>
}
type Code={id:string;code:string;expires:number}
type Reload=()=>Promise<void>
function GrantCode({offer,hide,revoke}:{offer:Code;hide:()=>void;revoke:()=>void}){
  const time=useTime(1000)
  const left=Math.ceil((offer.expires-time)/1000)
  return <section className="st-editor">
    <h3>{tr('一次性检查码')}</h3>
    {left>0?<><small>{tr('有效期 {0} 秒。请粘贴到发起设备的“跨主机检查”中。不要发到群聊或转给别人。',left)}</small>
      <textarea rows={3} autoComplete="off" spellCheck={false} readOnly aria-label={tr('检查码')} value={offer.code} onFocus={e=>e.currentTarget.select()}/>
      <div className="flex wrap"><Clipboard text={offer.code} label={tr('复制检查码')}/><button className="textbtn danger" onClick={revoke}>{tr('作废')}</button></div></>:<small>{tr('检查码已过期。')}</small>}
    <button type="button" className="outline" onClick={hide}>{tr('隐藏')}</button>
  </section>
}
function Receive({list,reload,display}:{list?:InspectionList;reload:Reload;display:(c:Code)=>void}){
  const {info,machine}=usePanel()
  const [agent,update]=useState<Member>({provider:providerIds.find(k=>info.cli[k].signedIn)??'codex',name:tr('复核'),id:'a1',role:tr('只读检查'),model:''})
  const [allowed,consent]=useState(false)
  const {busy,act,problem}=useAction()
  const allow=()=>act(()=>inspect<Code>('allow',{agent,confirm:allowed}),async c=>{display(c);consent(false);await reload()})
  return <>
    {!info.tailscale?<div className="st-advice">{tr('请先在执行检查的主机上开启合流的 Tailscale 共享。')}<button type="button" className="textbtn" onClick={machine}>{tr('主机设置')}<ArrowRight size={16}/></button></div>:<>
      <h3>{tr('允许另一台合流主机发来一次检查请求')}</h3>
      <label>{tr('本机使用的智能体 CLI')}<select value={agent.provider} onChange={e=>update({...agent,provider:e.target.value as Member['provider'],model:'',effort:''})}>
        {providerIds.map(v=><option key={v} value={v} disabled={!info.cli[v].signedIn}>{providers[v]}{!info.cli[v].signedIn?tr(' · 未登录'):''}</option>)}</select></label>
      <ModelFields member={agent} info={info} edit={update}/>
      <label className="st-consent"><input type="checkbox" checked={allowed} onChange={e=>consent(e.target.checked)}/>{tr('持码主机最多可以发送 60 KiB 文本，由所选 CLI 独立检查一次。限时 120 秒，不共享登录凭据。')}</label>
      {problem}
      <div className="st-actions"><button type="button" className="primary" disabled={!allowed||busy||!info.cli[agent.provider].signedIn} onClick={()=>void allow()}>{tr('生成一次性检查码')}</button></div>
    </>}
    {!!list?.offers.length&&<><h3>{tr('有效授权')}</h3>{list.offers.map(o=><div key={o.id} className="flex wrap">
      <span className="grow">{tr('{0} · {1} · {2} 到期',o.received?tr('仅可查看回执'):tr('尚未使用'),providers[o.provider],stamp(o.expires))}</span>
      <button type="button" className="textbtn danger" disabled={busy} onClick={()=>void act(()=>inspect('revoke',{id:o.id}),reload)}>{tr('作废')}</button>
    </div>)}</>}
  </>
}
function Task({offer:peer,id,done}:{offer:Offer;id:string;done:Reload}){
  const {data,status}=useRoom(id)
  const {act,busy,problem}=useAction()
  const [question,set]=useState(''),[selected,select]=useState<{paths:string[];rev:number;cycle:number}>()
  const [approved,consent]=useState(false)
  const r=data?.room
  if(!r)return status
  const files=selected?.rev===r.fileRevision&&selected.cycle===r.cycle?selected.paths:[]
  const start=()=>act(()=>inspect('send',{job:peer.id,identity:peer.identity,cycle:r.cycle,revision:r.fileRevision,room:id,question,paths:files,confirm:approved}),done)
  return <>{status}
    <label>{tr('只读检查问题')}<textarea rows={3} data-unsaved={!!question.trim()} maxLength={2000} value={question} onChange={e=>{set(e.target.value);consent(false)}}/></label>
    <Files r={r} max={12} all={false} on={files} set={paths=>{select({rev:r.fileRevision,cycle:r.cycle,paths});consent(false)}}/>
    <label className="st-consent"><input type="checkbox" checked={approved} onChange={e=>consent(e.target.checked)}/>{tr('我已核对目标和指纹，允许把问题和上面 {0} 份文件发送给主机 {1} 及其 {2}。',files.length,peer.platform,providers[peer.agent.provider])}</label>
    {problem}
    <div className="st-actions"><button type="button" className="primary" disabled={busy||!approved||!files.length||!question.trim()} onClick={()=>void start()}>{tr('发送只读检查')}</button></div>
  </>
}
function Send({room,reload}:{room?:string;reload:Reload}){
  const {notify}=usePanel()
  const [code,input]=useState('')
  const [peer,connect]=useState<Offer>()
  const [id,pick]=useState(room??'')
  const {act,busy,problem}=useAction()
  async function preview(){
    await act(()=>inspect<Offer>('preview',{code:code.trim()}),async p=>{
      input('');connect(p);await reload()
      if(p.previous)notify(tr('已重新关联原任务，请核对回执。'))
    })
  }
  return <>
    <p className="st-hint">{tr('请先在执行主机生成一次性检查码。核对设备时不上传文件。手机只负责管理，检查由连接的电脑或服务器执行。')}</p>
    {!peer?<><label>{tr('执行主机的检查码')}<input type="password" autoComplete="off" spellCheck={false} placeholder="HD1-…" value={code} maxLength={100} onChange={e=>input(e.target.value)}/></label>
      <div className="st-actions"><button type="button" className="primary" disabled={busy||!code.trim()} onClick={()=>void preview()}><Lock size={16}/>{tr('核对设备')}</button></div></>:<>
      <section className="st-advice">
        <h3><CloudCog size={16}/>{peer.platform} · {peer.arch} · {providers[peer.agent.provider]} · {peer.agent.model||tr('默认模型')}</h3>
        <small>{tr('证书 SHA-256 · {0}',peer.identity)}</small>
        <small>{tr('只复核了文本。程序运行、真机表现和签名身份尚未验证。')}</small>
        <button className="textbtn" type="button" onClick={()=>connect(undefined)}>{tr('更换设备')}</button>
      </section>
      {peer.previous?<p>{tr('已关联原回执。刷新下方记录可查看结果，系统不会重复发送任务。')}</p>:<><PickRoom value={id} set={pick}/>
        {id&&<Task key={id} offer={peer} id={id} done={async()=>{connect(undefined);await reload();notify(tr('已登记检查，请核对下方回执。'))}}/>}</>}
    </>}
    {problem}
  </>
}
function RecordLine({item:v,reload,display}:{item:InspectionList['records'][number];reload:Reload;display:(c:Code)=>void}){
  const {info,go}=usePanel()
  const {act,busy,problem}=useAction()
  const inside=v.direction==='in'
  const done=['done','failed','revoked'].includes(v.state)
  return <details className="st-fold">
    <summary><span><b>{inside?tr('收到'):tr('发出')} · {short(v.question,48)}</b><small>{v.platform} · {providers[v.agent.provider]} · {stamp(v.created)}</small></span><span className="st-status">{inspectionStatus[v.state]}</span></summary>
    <div className="st-stack">
      <small>{tr('编号 {0} · 只读意见，未运行程序或真机测试',v.job.slice(0,8))}</small>
      <Content text={v.question}/>
      {Object.entries(v.files).map(([p,h])=><small key={p}>{p} · {h.slice(0,12)}</small>)}
      {v.report&&<Content text={v.report}/>}
      {v.state==='waiting'&&<p className="st-advice">{tr('无法确认原任务状态。请恢复网络，或在执行主机找回回执。系统不会重复分配任务。')}</p>}
      {v.state==='absent'&&<small>{tr('执行主机确认未收到资料，本次检查已结束。')}</small>}
      {problem}
      <div className="flex wrap">
        {v.room&&<button type="button" className="textbtn" onClick={()=>go(v.room!)}>{tr('返回原协作空间')}</button>}
        {v.report&&v.state==='done'&&<Clipboard text={v.report} label={tr('复制复核意见')}/>}
        {!inside&&!done&&v.state!=='absent'&&<button type="button" disabled={busy||!v.connected} className="outline" onClick={()=>void act(()=>inspect('refresh',{id:v.id,rev:v.rev}),reload)}>{tr('核对回执')}</button>}
        {inside&&v.state!=='revoked'&&info.tailscale&&<button type="button" className="outline" disabled={busy} onClick={()=>void act(()=>inspect<Code>('allow',{id:v.id,rev:v.rev,confirm:true}),async c=>{display(c);await reload()})}>{tr('生成回执查询码')}</button>}
        {inside&&!done&&<button type="button" className="textbtn danger" onClick={()=>void act(()=>inspect('revoke',{id:v.id,rev:v.rev}),reload)}>{tr('停止并撤销')}</button>}
        {(done||v.state==='absent')&&<button type="button" className="textbtn danger" onClick={()=>void act(()=>inspect('remove',{id:v.id,rev:v.rev}),reload)}>{tr('删除本机记录')}</button>}
      </div>
    </div>
  </details>
}
export function Peer({panel}:{panel:Panel}){
  const [mode,choose]=useState<'send'|'receive'>('send')
  const [offer,display]=useState<Code>()
  const {data,status,fetch}=useLoad<InspectionList>('inspection',()=>inspect('list'))
  const {act,problem}=useAction()
  return <>{status}{problem}
    <div className="st-segments"><button aria-pressed={mode==='send'} onClick={()=>choose('send')}>{tr('发起检查')}</button><button aria-pressed={mode==='receive'} onClick={()=>choose('receive')}>{tr('在本机接收')}</button></div>
    {mode==='receive'?<Receive list={data} reload={fetch} display={display}/>:<Send room={panel.room} reload={fetch}/>}
    <div className="flex between"><h3>{tr('检查记录')}</h3><button className="textbtn" onClick={()=>void fetch()}><RotateCw size={15}/>{tr('刷新')}</button></div>
    {data?.records.map(v=><RecordLine key={v.id} item={v} reload={fetch} display={display}/>)}
    {data&&!data.records.length&&<Nothing>{tr('还没有检查记录。检查码 10 分钟内有效。服务重启后，可以在执行主机找回原回执。')}</Nothing>}
    {offer&&<Confirm title={tr('仅限可信主机使用')} label={tr('完成')} accept={()=>display(undefined)} cancel={()=>display(undefined)}>
      <GrantCode offer={offer} hide={()=>display(undefined)} revoke={()=>void act(()=>inspect('revoke',{id:offer.id}),async()=>{display(undefined);await fetch()})}/>{problem}
    </Confirm>}
  </>
}

function AddWatch({r,reload}:{r:Room;reload:Reload}){
  const [repo,set]=useState(''),[pr,number]=useState(''),[tag,version]=useState(''),[workflow,pick]=useState('')
  const [confirm,allow]=useState(false)
  const {act,busy,problem}=useAction()
  return <form onSubmit={e=>{e.preventDefault();void act(()=>save('studio',{op:'watch',action:'add',room:r.id,cycle:r.cycle,revision:r.fileRevision,
    repo,pr:Number(pr),tag,workflow,confirm}),reload)}}>
    <div className="st-columns"><label>{tr('公开仓库')}<input required placeholder="owner/repository" value={repo} onChange={e=>{set(e.target.value);allow(false)}}/></label>
      <label>{tr('PR 编号')}<input required type="number" min={1} value={pr} onChange={e=>{number(e.target.value);allow(false)}}/></label></div>
    <div className="st-columns">
      <label>{tr('标签（选填）')}<input placeholder="v1.0.0" value={tag} onChange={e=>version(e.target.value)}/></label>
      <label>{tr('构建工作流（选填）')}<input placeholder="release.yml" value={workflow} onChange={e=>pick(e.target.value)}/></label></div>
    <label className="st-consent"><input type="checkbox" checked={confirm} onChange={e=>allow(e.target.checked)}/>{tr('将第 {0} 轮交付的 v{1} 关联到这个公开 PR。刷新时只读取 GitHub 公开信息，不使用本机账号，也不上传日志。',r.cycle,r.fileRevision)}</label>
    {problem}
    <div className="st-actions"><button className="primary" disabled={busy||!confirm}>{tr('添加跟进')}</button></div>
  </form>
}
function SelectWatch({id,reload}:{id:string;reload:Reload}){
  const {data,status}=useRoom(id)
  return <>{status}{data&&data.room.status==='finished'&&<AddWatch r={data.room} reload={reload}/>}</>
}
function Row({name,value}:{name:string;value:string}){return <div className="st-meta"><span>{name}</span><b>{value}</b></div>}
function WatchRecord({item:w,reload}:{item:WatchView;reload:Reload}){
  const {busy,act,problem}=useAction()
  const {go,rooms}=usePanel()
  const [notes,edit]=useState('')
  type Operation='sign'|'follow'|'remove'|'auto'
  const [lock,remember]=useState<{op:Operation;rev:number;roomRev?:number}>()
  const roomRev=rooms.find(r=>r.id===w.room)?.rev
  const set=(op?:Operation)=>remember(op?{op,rev:w.rev,roomRev}:undefined)
  const modal=lock?.op
  const changed=lock&&(lock.rev!==w.rev||modal==='follow'&&lock.roomRev!==roomRev)
  const now=useTime(4000)
  const last=w.last,rel=last?.release
  const failure=last&&followProblem(last)
  const run=async(action:string,enabled?:boolean)=>act(async()=>{
    const req={op:'watch',action,id:w.id,rev:lock?.rev??w.rev,confirm:true,checked:last?.at,sha:failure,key:rel?.key,notes,roomRev:action==='follow'?lock?.roomRev:undefined,enabled}
    return action==='refresh'?desk(req):save('studio',req)
  },async()=>{set(undefined);edit('');if(action==='follow')go(w.room);else await reload()})
  const wait=Math.ceil((w.refreshAfter-now)/1000)
  const label=w.repo+' #'+w.pr
  return <section className="st-row">
    <div className="flex between wrap"><h3><GitPullRequest size={16}/>{label}</h3>
      <button type="button" className="outline" disabled={busy||wait>0} onClick={()=>void run('refresh')}><RotateCw size={15}/>{busy?tr('核对中'):wait>0?tr('{0} 秒后可刷新',wait):tr('刷新')}</button></div>
    <button type="button" className="textbtn" onClick={()=>go(w.room,'files')}>{tr('{0} · 第 {1} 轮 · 交付 v{2}',w.title,w.cycle,w.revision)}<ChevronRight size={16}/></button>
    {w.issue&&<p className="st-error" role="alert">{w.issue}{last?tr('下方是上次的结果。'):''}</p>}
    {last?<>
      <small>{tr('{0} · 当前提交 {1}',stamp(last.at),last.head.sha.slice(0,10))}</small>
      <Row name={tr('合并')} value={last.merged?tr('已合并'):last.closed?tr('已关闭，未合并'):tr('未合并')}/>
      {!last.closed&&!last.merged&&<Row name={tr('合并冲突')} value={last.conflict===undefined?tr('待核对'):last.conflict?tr('存在冲突'):tr('暂未发现')}/>}
      <Row name={tr('本次提交的审查')} value={last.review?tr('{0} 人同意 · {1} 人要求修改 · {2} 条评论',last.review.approved,last.review.changes,last.review.comments):tr('尚未核实或列表过长')}/>
      {!!last.review?.previous&&<small>{tr('已排除其他提交的 {0} 条审查记录，只统计本次提交的意见。',last.review.previous)}</small>}
      <Row name={tr('PR 检查')} value={tr('{0} · {1} 项',checkState[last.head.status],last.head.count)}/>
      {last.merged&&!last.merge&&<p className="st-advice">{tr('尚未核实合并提交，暂未关联后续构建、签名和发布。')}</p>}
      {last.merge&&<Row name={tr('合并检查 · {0}',last.merge.sha.slice(0,9))} value={checkState[last.merge.status]}/>}
      <Row name={tr('构建')} value={checkState[last.build.status]+(last.build.run?' · #'+last.build.run:'')}/>
      <Row name={tr('签名')} value={w.sign&&rel?.verified&&rel.key===w.sign.key?tr('已登记人工验证'):tr('未核验')}/>
      <Row name={tr('发布')} value={!w.tag?tr('未指定标签'):last.merged&&!last.merge?tr('未核实'):rel?.verified?rel.tag+(rel.pre?tr(' · 预发布'):tr(' · 已发布')):rel?tr('无法确认标签对应的合并提交'):tr('未查到公开版本')}/>
      {last.merged&&last.build.status==='failure'&&<p className="st-advice">{tr('已合并，但构建失败。这次构建还没有可确认的新安装包。')}</p>}
      {rel?.verified&&<><details><summary>{tr('发布文件 · {0} 份',rel.assets.length)}</summary>
        {rel.assets.map(a=><div key={a.id}><b>{a.name}</b>{tr(' · {0} 字节',a.size.toLocaleString(locale()))}{a.digest&&<small>{a.digest}</small>}</div>)}
      </details>
      {!!rel.assets.length&&<div className="flex wrap">
        {w.sign?<><Content text={w.sign.notes} small/><button type="button" className="textbtn" onClick={()=>void run('clear')}>{tr('撤回登记')}</button></>:
          <button className="textbtn" disabled={!!w.issue} onClick={()=>set('sign')}><ShieldCheck size={15}/>{tr('登记签名依据')}</button>}
      </div>}</>}
      {failure&&!w.issue&&!w.corrections?.some(c=>c.sha===failure)&&rooms.some(v=>v.id===w.room&&v.cycle===w.cycle&&v.status==='finished')&&
        <button type="button" className="outline" onClick={()=>set('follow')}>{tr('请负责人排查')}</button>}
    </>:<p className="st-hint">{tr('尚未查询。刷新可查看当前公开状态。')}</p>}
    {problem}
    <Toggle label={tr('每小时自动跟进')} on={w.automatic} disabled={busy} change={v=>v?set('auto'):void run('auto',false)} detail={tr('每个有问题的提交只提醒一次。修复需单独确认。')}/>
    <div className="st-actions"><button className="textbtn danger" disabled={busy} onClick={()=>set('remove')}>{tr('停止并移除')}</button></div>
    {modal&&<Confirm title={{auto:tr('开启定时只读查询？'),remove:tr('移除此关联？'),sign:tr('登记人工核验'),follow:tr('开始下一轮排查？')}[modal]} label={modal==='follow'?tr('授权当前协作空间修复'):tr('确认')}
      disabled={busy||changed||['sign','follow'].includes(modal)&&!notes.trim()} cancel={()=>{set(undefined);edit('')}} accept={()=>void run(modal,modal==='auto')}>
      <b>{label}</b>
      {changed&&<p className="st-error" role="alert">{tr('跟进记录或任务有变化，请返回核对提交和发布文件。')}</p>}
      {modal==='auto'?<p>{tr('服务在线时每小时查询一次公开状态，遇到限额会等待。不会创建 PR、合并或发布。')}</p>:
        modal==='remove'?<p>{tr('移除本地跟进记录。原交付和 GitHub 仓库会保留。')}</p>:<>
          <p>{modal==='follow'?tr('下一轮将沿用原协作空间的文件和智能体。只发送提交编号和下方说明。'):tr('请记录具体文件、签名身份和核验步骤。发布文件有变化时，需要重新登记。')}</p>
          <label>{modal==='sign'?tr('签名核验依据'):tr('问题说明和修复要求')}<textarea rows={4} value={notes} maxLength={modal==='sign'?800:3000} onChange={e=>edit(e.target.value)}/></label></>}
      {problem}
    </Confirm>}
  </section>
}
export function Publications({panel:p}:{panel:Panel}){
  const {rooms}=usePanel()
  const {data,status,fetch}=useLoad<WatchView[]>('watches',()=>desk({op:'watches'}))
  const [room,choose]=useState(rooms.find(r=>r.id===p.room&&r.status==='finished')?.id??'')
  return <>
    <p className="st-hint">{tr('按提交跟进 GitHub 公开仓库。构建和发布分开核对。只有标签指向合并提交时，才关联发布文件。签名需由你核验。')}</p>
    <PickRoom complete value={room} set={choose} label={tr('关联已交付的协作空间')}/>
    {room&&<SelectWatch key={room} id={room} reload={async()=>{choose('');await fetch()}}/>}
    {status}
    {data&&!data.length&&!room&&<Nothing>{tr('选择一次交付，填写公开仓库和 PR 编号。这里不会修改外部仓库。')}</Nothing>}
    {data?.map(v=><WatchRecord key={v.id} item={v} reload={fetch}/>)}
  </>
}
