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
    try{await navigator.clipboard.writeText(text);set('已复制')}catch{set('请选择文字复制')}
  }}><Copy size={15}/>{msg}</button>
}
export function AccessHelp(){
  const {info,rooms,machine}=usePanel()
  const [grant,change]=useState<Grant>({spaces:[],hours:24,rights:['view']})
  const command=['./room pair',...grant.spaces.map(s=>'--space '+s),'--rights '+grant.rights.join(','),'--hours '+grant.hours].join(' ')
  return <>
    <h3><KeyRound size={16}/>允许其他设备访问指定项目</h3>
    <p>Windows 或 macOS 自带主机可在本机的「主机与设备」打开 Tailscale 共享，再勾选限定工作空间。</p>
    <button className="outline" onClick={machine}>主机与设备<ChevronRight size={15}/></button>
    {info.hostKind==='Linux'&&<><h3>Linux 主机的配对命令</h3>
      <small>由主机本人在服务端目录执行，配对码仅在受信设备之间传递。查看和撤销授权使用 ./room devices 和 ./room revoke 设备编号。</small>
      <ScopeFields rooms={rooms} value={grant} change={change}/>
      {!!grant.spaces.length&&grant.hours>=1&&grant.hours<=720&&<><pre>{command}</pre><Clipboard text={command} label="复制命令"/></>}
    </>}
    <small>仅授予所需操作。禁用下载仍可能从发言中读到代码。撤销配对会断开连接，无法清除已经离线保存的材料。</small>
  </>
}
type Code={id:string;code:string;expires:number}
type Reload=()=>Promise<void>
function GrantCode({offer,hide,revoke}:{offer:Code;hide:()=>void;revoke:()=>void}){
  const time=useTime(1000)
  const left=Math.ceil((offer.expires-time)/1000)
  return <section className="st-editor">
    <h3>单次检查码</h3>
    {left>0?<><small>{left} 秒内有效。请在发起方「跨主机检查」中粘贴，切勿输入群聊或转发给其他人。</small>
      <textarea rows={3} autoComplete="off" spellCheck={false} readOnly aria-label="检查码" value={offer.code} onFocus={e=>e.currentTarget.select()}/>
      <div className="flex wrap"><Clipboard text={offer.code} label="复制检查码"/><button className="textbtn danger" onClick={revoke}>作废</button></div></>:<small>此码已过期。</small>}
    <button type="button" className="outline" onClick={hide}>隐藏</button>
  </section>
}
function Receive({list,reload,display}:{list?:InspectionList;reload:Reload;display:(c:Code)=>void}){
  const {info,machine}=usePanel()
  const [agent,update]=useState<Member>({provider:providerIds.find(k=>info.cli[k].signedIn)??'codex',name:'复核',id:'a1',role:'只读检查',model:''})
  const [allowed,consent]=useState(false)
  const {busy,act,problem}=useAction()
  const allow=()=>act(()=>inspect<Code>('allow',{agent,confirm:allowed}),async c=>{display(c);consent(false);await reload()})
  return <>
    {!info.tailscale?<div className="st-advice">请先在执行主机开启合流的 Tailscale 共享。<button type="button" className="textbtn" onClick={machine}>主机设置<ArrowRight size={16}/></button></div>:<>
      <h3>允许另一台合流主机送来一份检查</h3>
      <label>本机执行引擎<select value={agent.provider} onChange={e=>update({...agent,provider:e.target.value as Member['provider'],model:'',effort:''})}>
        {providerIds.map(v=><option key={v} value={v} disabled={!info.cli[v].signedIn}>{providers[v]}{!info.cli[v].signedIn?' · 未登录':''}</option>)}</select></label>
      <ModelFields member={agent} info={info} edit={update}/>
      <label className="st-consent"><input type="checkbox" checked={allowed} onChange={e=>consent(e.target.checked)}/>允许持码主机发送最多 60 KiB 文本，由所选 CLI 独立检查一次。执行限时 120 秒，不共享登录。</label>
      {problem}
      <div className="st-actions"><button type="button" className="primary" disabled={!allowed||busy||!info.cli[agent.provider].signedIn} onClick={()=>void allow()}>生成单次检查码</button></div>
    </>}
    {!!list?.offers.length&&<><h3>有效授权</h3>{list.offers.map(o=><div key={o.id} className="flex wrap">
      <span className="grow">{o.received?'仅可查回执':'尚未使用'} · {providers[o.provider]} · {stamp(o.expires)} 到期</span>
      <button type="button" className="textbtn danger" disabled={busy} onClick={()=>void act(()=>inspect('revoke',{id:o.id}),reload)}>作废</button>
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
    <label>只读检查问题<textarea rows={3} data-unsaved={!!question.trim()} maxLength={2000} value={question} onChange={e=>{set(e.target.value);consent(false)}}/></label>
    <Files r={r} max={12} all={false} on={files} set={paths=>{select({rev:r.fileRevision,cycle:r.cycle,paths});consent(false)}}/>
    <label className="st-consent"><input type="checkbox" checked={approved} onChange={e=>consent(e.target.checked)}/>已核对目标和指纹，允许将问题及以上 {files.length} 份文件发送到 {peer.platform} 主机和它的 {providers[peer.agent.provider]}。</label>
    {problem}
    <div className="st-actions"><button type="button" className="primary" disabled={busy||!approved||!files.length||!question.trim()} onClick={()=>void start()}>发送只读检查</button></div>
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
      if(p.previous)notify('已重新关联原任务，请核对回执。')
    })
  }
  return <>
    <p className="st-hint">先在执行主机生成单次检查码。仅核对设备时不上传文件。手机用于管理，检查由连接的电脑或服务器执行。</p>
    {!peer?<><label>来自执行主机的检查码<input type="password" autoComplete="off" spellCheck={false} placeholder="HD1-…" value={code} maxLength={100} onChange={e=>input(e.target.value)}/></label>
      <div className="st-actions"><button type="button" className="primary" disabled={busy||!code.trim()} onClick={()=>void preview()}><Lock size={16}/>核对设备</button></div></>:<>
      <section className="st-advice">
        <h3><CloudCog size={16}/>{peer.platform} · {peer.arch} · {providers[peer.agent.provider]} · {peer.agent.model||'默认模型'}</h3>
        <small>证书 SHA-256 · {peer.identity}</small>
        <small>仅文本复核。未验证程序运行、真机表现和签名身份。</small>
        <button className="textbtn" type="button" onClick={()=>connect(undefined)}>更换设备</button>
      </section>
      {peer.previous?<p>已关联原回执，可到下方记录刷新结果。不会再次发出工作。</p>:<><PickRoom value={id} set={pick}/>
        {id&&<Task key={id} offer={peer} id={id} done={async()=>{connect(undefined);await reload();notify('已登记检查，请核对下方回执')}}/>}</>}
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
    <summary><span><b>{inside?'收到':'发出'} · {short(v.question,48)}</b><small>{v.platform} · {providers[v.agent.provider]} · {stamp(v.created)}</small></span><span className="st-status">{inspectionStatus[v.state]}</span></summary>
    <div className="st-stack">
      <small>编号 {v.job.slice(0,8)} · 只读意见，未执行程序或真机验收</small>
      <Content text={v.question}/>
      {Object.entries(v.files).map(([p,h])=><small key={p}>{p} · {h.slice(0,12)}</small>)}
      {v.report&&<Content text={v.report}/>}
      {v.state==='waiting'&&<p className="st-advice">无法确认原任务状态。请先恢复网络或在执行主机找回回执。系统不会重新派工。</p>}
      {v.state==='absent'&&<small>执行主机确认没有接收材料，本次检查已关闭。</small>}
      {problem}
      <div className="flex wrap">
        {v.room&&<button type="button" className="textbtn" onClick={()=>go(v.room!)}>返回原群</button>}
        {v.report&&v.state==='done'&&<Clipboard text={v.report} label="复制复核意见"/>}
        {!inside&&!done&&v.state!=='absent'&&<button type="button" disabled={busy||!v.connected} className="outline" onClick={()=>void act(()=>inspect('refresh',{id:v.id,rev:v.rev}),reload)}>核对回执</button>}
        {inside&&v.state!=='revoked'&&info.tailscale&&<button type="button" className="outline" disabled={busy} onClick={()=>void act(()=>inspect<Code>('allow',{id:v.id,rev:v.rev,confirm:true}),async c=>{display(c);await reload()})}>生成回执查询码</button>}
        {inside&&!done&&<button type="button" className="textbtn danger" onClick={()=>void act(()=>inspect('revoke',{id:v.id,rev:v.rev}),reload)}>停止并撤销</button>}
        {(done||v.state==='absent')&&<button type="button" className="textbtn danger" onClick={()=>void act(()=>inspect('remove',{id:v.id,rev:v.rev}),reload)}>删除本机记录</button>}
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
    <div className="st-segments"><button aria-pressed={mode==='send'} onClick={()=>choose('send')}>发起检查</button><button aria-pressed={mode==='receive'} onClick={()=>choose('receive')}>在本机接收</button></div>
    {mode==='receive'?<Receive list={data} reload={fetch} display={display}/>:<Send room={panel.room} reload={fetch}/>}
    <div className="flex between"><h3>检查记录</h3><button className="textbtn" onClick={()=>void fetch()}><RotateCw size={15}/>刷新</button></div>
    {data?.records.map(v=><RecordLine key={v.id} item={v} reload={fetch} display={display}/>)}
    {data&&!data.records.length&&<Nothing>尚无检查。检查码 10 分钟内有效，服务重启后可通过执行主机找回原回执。</Nothing>}
    {offer&&<Confirm title="仅限受信主机使用" label="完成" accept={()=>display(undefined)} cancel={()=>display(undefined)}>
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
    <div className="st-columns"><label>公开仓库<input required placeholder="owner/repository" value={repo} onChange={e=>{set(e.target.value);allow(false)}}/></label>
      <label>PR 编号<input required type="number" min={1} value={pr} onChange={e=>{number(e.target.value);allow(false)}}/></label></div>
    <div className="st-columns">
      <label>标签 · 可选<input placeholder="v1.0.0" value={tag} onChange={e=>version(e.target.value)}/></label>
      <label>构建工作流 · 可选<input placeholder="release.yml" value={workflow} onChange={e=>pick(e.target.value)}/></label></div>
    <label className="st-consent"><input type="checkbox" checked={confirm} onChange={e=>allow(e.target.checked)}/>将第 {r.cycle} 期交付 v{r.fileRevision} 与此公开 PR 关联。刷新只读取 GitHub 公开元数据，不使用本机账号或上传日志。</label>
    {problem}
    <div className="st-actions"><button className="primary" disabled={busy||!confirm}>添加跟进</button></div>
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
      <button type="button" className="outline" disabled={busy||wait>0} onClick={()=>void run('refresh')}><RotateCw size={15}/>{busy?'核对中':wait>0?wait+' 秒后可刷新':'刷新'}</button></div>
    <button type="button" className="textbtn" onClick={()=>go(w.room,'files')}>{w.title} · 第 {w.cycle} 期 · 交付 v{w.revision}<ChevronRight size={16}/></button>
    {w.issue&&<p className="st-error" role="alert">{w.issue}{last?' 下方为之前的结果。':''}</p>}
    {last?<>
      <small>{stamp(last.at)} · 当前提交 {last.head.sha.slice(0,10)}</small>
      <Row name="合并" value={last.merged?'已合并':last.closed?'已关闭，未合并':'未合并'}/>
      {!last.closed&&!last.merged&&<Row name="合并冲突" value={last.conflict===undefined?'待核对':last.conflict?'存在冲突':'暂未发现'}/>}
      <Row name="本版审查" value={last.review?last.review.approved+' 人同意 · '+last.review.changes+' 人要求修改 · '+last.review.comments+' 条评论':'未核实或列表过长'}/>
      {!!last.review?.previous&&<small>已排除其他提交的 {last.review.previous} 条审查记录。只统计本版意见。</small>}
      <Row name="PR 检查" value={checkState[last.head.status]+' · '+last.head.count+' 项'}/>
      {last.merged&&!last.merge&&<p className="st-advice">合并提交还未核实。暂不关联后续构建、签名和发布。</p>}
      {last.merge&&<Row name={'合并检查 · '+last.merge.sha.slice(0,9)} value={checkState[last.merge.status]}/>}
      <Row name="构建" value={checkState[last.build.status]+(last.build.run?' · #'+last.build.run:'')}/>
      <Row name="签名" value={w.sign&&rel?.verified&&rel.key===w.sign.key?'用户已登记验证':'未核验'}/>
      <Row name="发布" value={!w.tag?'未指定标签':last.merged&&!last.merge?'未核实':rel?.verified?rel.tag+(rel.pre?' · 预发布':' · 已发布'):rel?'标签与合并提交无法对应':'未查到公开版本'}/>
      {last.merged&&last.build.status==='failure'&&<p className="st-advice">已合并，构建失败。本次构建还没有可确认的新安装包。</p>}
      {rel?.verified&&<><details><summary>发布资产 · {rel.assets.length} 份</summary>
        {rel.assets.map(a=><div key={a.id}><b>{a.name}</b> · {a.size.toLocaleString('zh-CN')} 字节{a.digest&&<small>{a.digest}</small>}</div>)}
      </details>
      {!!rel.assets.length&&<div className="flex wrap">
        {w.sign?<><Content text={w.sign.notes} small/><button type="button" className="textbtn" onClick={()=>void run('clear')}>撤回登记</button></>:
          <button className="textbtn" disabled={!!w.issue} onClick={()=>set('sign')}><ShieldCheck size={15}/>登记签名证据</button>}
      </div>}</>}
      {failure&&!w.issue&&!w.corrections?.some(c=>c.sha===failure)&&rooms.some(v=>v.id===w.room&&v.cycle===w.cycle&&v.status==='finished')&&
        <button type="button" className="outline" onClick={()=>set('follow')}>交给 Leader 排查</button>}
    </>:<p className="st-hint">尚未查询。点刷新可以读取一次当前公开状态。</p>}
    {problem}
    <Toggle label="每小时自动跟进" on={w.automatic} disabled={busy} change={v=>v?set('auto'):void run('auto',false)} detail="每个有问题的提交只提醒一次，修复需单独确认。"/>
    <div className="st-actions"><button className="textbtn danger" disabled={busy} onClick={()=>set('remove')}>停止并移除</button></div>
    {modal&&<Confirm title={{auto:'开启定时只读查询？',remove:'移除此关联？',sign:'登记人工核验',follow:'开始下一期排查？'}[modal]} label={modal==='follow'?'授权本群修复':'确认'}
      disabled={busy||changed||['sign','follow'].includes(modal)&&!notes.trim()} cancel={()=>{set(undefined);edit('')}} accept={()=>void run(modal,modal==='auto')}>
      <b>{label}</b>
      {changed&&<p className="st-error" role="alert">跟进记录或任务有变化，请返回核对提交和发布资产。</p>}
      {modal==='auto'?<p>服务在线时每小时读取公开状态，遇到限额会等待。不会创建 PR、合并或发布。</p>:
        modal==='remove'?<p>移除本地跟进记录。原交付和 GitHub 仓库保留。</p>:<>
          <p>{modal==='follow'?'将使用原群的文件和成员开启新一期。只发送提交编号和下面的说明。':'请记录具体文件、签名身份与核验过程。发布资产有变化时需重新登记。'}</p>
          <label>{modal==='sign'?'签名验证依据':'问题说明与修复要求'}<textarea rows={4} value={notes} maxLength={modal==='sign'?800:3000} onChange={e=>edit(e.target.value)}/></label></>}
      {problem}
    </Confirm>}
  </section>
}
export function Publications({panel:p}:{panel:Panel}){
  const {rooms}=usePanel()
  const {data,status,fetch}=useLoad<WatchView[]>('watches',()=>desk({op:'watches'}))
  const [room,choose]=useState(rooms.find(r=>r.id===p.room&&r.status==='finished')?.id??'')
  return <>
    <p className="st-hint">按提交跟进 GitHub 公开仓库。构建与发布独立核对。仅标签指向合并提交时关联发布资产，签名由本人核验。</p>
    <PickRoom complete value={room} set={choose} label="关联已交付的协作室"/>
    {room&&<SelectWatch key={room} id={room} reload={async()=>{choose('');await fetch()}}/>}
    {status}
    {data&&!data.length&&!room&&<Nothing>选一次交付，填写公开仓库和 PR 编号。此处不会变更外部仓库。</Nothing>}
    {data?.map(v=><WatchRecord key={v.id} item={v} reload={fetch}/>)}
  </>
}
