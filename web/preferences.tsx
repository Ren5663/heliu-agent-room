import {tr} from './i18n.ts'
import {useState,useSyncExternalStore} from 'react'
import {Check,ChevronRight,KeyRound,Plus,RotateCw} from 'lucide-react'
import {providerIds,providers} from '../shared/types.ts'
import type {Member,Provider} from '../shared/types.ts'
import type {Alerts,Dashboard,Rule,RoutePlan,Routing} from '../shared/studio.ts'
import {stamp} from './format.ts'
import {desk,save} from './api.ts'
import {spaceOptions} from './brief.tsx'
import {ModelFields} from './models.tsx'
import {Confirm,Nothing,Toggle,PickRoom,useAction,useLoad,usePanel} from './panel.tsx'
import type {Panel} from './panel.tsx'
import {Content} from './ui.tsx'

const useData=()=>useLoad<Dashboard>('settings',()=>desk())
const labels={get personal(){return tr('个人偏好')},get project(){return tr('项目')},get cycle(){return tr('仅本轮')}}
const here=()=>Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC'
function AlertsForm({value,refresh}:{value:Alerts;refresh:()=>Promise<void>}){
  const [form,edit]=useState(value)
  const {act,busy,problem}=useAction()
  const patch=(change:Partial<Alerts>)=>edit({...form,...change})
  const dirty=JSON.stringify(form)!==JSON.stringify(value)
  return <form data-unsaved={dirty} onSubmit={e=>{e.preventDefault();void act(()=>save('studio',{...form,op:'alerts'}),refresh)}}>
    <h3>{tr('主机提醒')}</h3>
    <Toggle label={tr('应用内待办提醒')} detail={tr('应用在前台时只显示数量，隐藏正文。每件事只提醒一台在线设备。')} on={form.enabled} change={on=>patch({enabled:on})}/>
    <Toggle label={tr('免打扰')} detail={tr('保留待办事项，结束后再提醒')} on={form.quiet} change={on=>patch({quiet:on})}/>
    {form.quiet&&<div className="st-columns">
      <label>{tr('开始')}<input type="time" required value={form.from} onChange={e=>patch({from:e.target.value})}/></label>
      <label>{tr('结束')}<input type="time" required value={form.to} onChange={e=>patch({to:e.target.value})}/></label>
    </div>}
    <Toggle label={tr('每天发送进展简报')} detail={tr('有变化时汇总给你的助理，不调用模型')} on={form.daily} change={on=>patch({daily:on})}/>
    {form.daily&&<label>{tr('简报时间')}<input type="time" required value={form.start} onChange={e=>patch({start:e.target.value})}/></label>}
    <label>{tr('时区')}<input value={form.zone} maxLength={70} onChange={e=>patch({zone:e.target.value})}/></label>
    {problem}
    <div className="st-actions"><button type="button" className="textbtn" onClick={()=>patch({zone:here()})}>{tr('使用本机时区')}</button>
      <button className="primary" disabled={busy||!dirty}>{tr('保存提醒设置')}</button></div>
  </form>
}
export function Preferences(){
  const {data,status,fetch}=useData()
  const {drafts}=usePanel()
  const [confirm,ask]=useState(false)
  const {act,busy,problem}=useAction()
  const state=useSyncExternalStore(drafts.subscribe,drafts.state)
  return <>{status}
    <h3>{tr('当前设备')}</h3>
    <Toggle label={tr('加密保存草稿')} on={state.enabled} disabled={busy||!state.loaded} change={v=>v?void act(()=>drafts.enable(true)):ask(true)}
      detail={tr('按主机和配对分别保存 72 小时。所有草稿附件合计不超过 512 KiB。')}/>
    {state.saved>0&&<small>{tr('最近保存 {0}{1}',stamp(state.saved),state.received>0?tr(' · 已确认送达 {0} 条',state.received):'')}</small>}
    <small>{tr('系统清理缓存可能导致草稿丢失。可识别出凭据的内容不会保存。重新连接时只核对送达情况，仍需你本人确认审批。')}</small>
    {state.issue&&<div className="st-error">{state.issue}<button className="textbtn" onClick={()=>ask(true)}>{tr('清除本机副本')}</button></div>}
    {problem}
    {confirm&&<Confirm title={tr('清除本机已保存的草稿？')} label={tr('关闭并清除')} disabled={busy} accept={()=>void act(()=>drafts.enable(false),()=>ask(false))} cancel={()=>ask(false)}><p>{tr('当前输入会保留在窗口中。关闭后不再加密保存草稿。')}</p></Confirm>}
    {data&&<AlertsForm key={data.alerts.rev} value={data.alerts} refresh={fetch}/>}
  </>
}
function routeMember(p:Provider):Member{return {id:'backup',name:tr('备用'),role:tr('临时接手'),provider:p,model:''}}
function RouteEditor({value,refresh}:{value:Routing;refresh:()=>Promise<void>}){
  const ctx=usePanel()
  const [form,edit]=useState(value)
  const [authorize,consent]=useState(false)
  const {act,busy,problem}=useAction()
  const change=(p:Provider,patch:Partial<RoutePlan>)=>{
    edit({...form,routes:{...form.routes,[p]:{...form.routes[p],...patch}}})
    if('backup' in patch)consent(false)
  }
  const needs=providerIds.some(p=>form.routes[p].backup&&JSON.stringify(form.routes[p].backup)!==JSON.stringify(value.routes[p].backup))
  const dirty=JSON.stringify(form)!==JSON.stringify(value)
  return <form data-unsaved={dirty} onSubmit={e=>{e.preventDefault();void act(()=>save('studio',{...form,op:'routes',authorize}),refresh)}}>
    <div className="st-columns">
      <label>{tr('重试间隔（分钟）')}<input type="number" required min={1} max={1440} value={form.cooldown} onChange={e=>edit({...form,cooldown:+e.target.value})}/></label>
      <label>{tr('为复核预留回合')}<input type="number" required min={0} max={8} value={form.reserve} onChange={e=>edit({...form,reserve:+e.target.value})}/></label>
    </div>
    {providerIds.map(p=>{
      const plan=form.routes[p],other=providerIds.filter(k=>k!==p&&ctx.info.cli[k].signedIn)
      const replace=(m:Member)=>change(p,{backup:{provider:m.provider,model:m.model,effort:m.effort}})
      return <section className="st-row" key={p}><h3>{providers[p]}</h3>
        <div className="st-columns"><label>{tr('额度组')}<input required maxLength={32} value={plan.group} onChange={e=>change(p,{group:e.target.value})}/></label>
          <label>{tr('同组并发上限')}<input type="number" required min={1} max={6} value={plan.limit} onChange={e=>change(p,{limit:+e.target.value})}/></label></div>
        <label>{tr('限流时的备用智能体')}<select value={plan.backup?.provider??''} onChange={e=>e.target.value?replace(routeMember(e.target.value as Provider)):change(p,{backup:undefined})}>
          <option value="">{tr('等待恢复')}</option>{providerIds.filter(k=>k!==p).map(k=><option key={k} value={k} disabled={!other.includes(k)}>{providers[k]}{!other.includes(k)?tr(' · 未登录'):''}</option>)}
        </select></label>
        {plan.backup&&<ModelFields key={plan.backup.provider} info={ctx.info} member={{...routeMember(plan.backup.provider),...plan.backup}} edit={replace}/>}
      </section>
    })}
    {needs&&<label className="st-consent"><input type="checkbox" checked={authorize} onChange={e=>consent(e.target.checked)}/>{tr('遇到限流时，允许将相关任务、上下文和文件发送给上面选定的备用智能体。适用于这台主机上的协作空间。')}</label>}
    {problem}
    <div className="st-actions"><button className="primary" disabled={busy||needs&&!authorize||!dirty}>{tr('保存额度设置')}</button></div>
  </form>
}
export function Routes(){
  const {data,status,fetch}=useData()
  return <>{status}<p className="st-hint">{tr('同名额度组共享并发上限和等待时间，上限取组内最小值。合流只在识别到限流后等待，无法得知账号实际余额。')}</p>
    <p className="st-hint">{tr('助理接收需求、只读提问和远程检查时不会自动切换服务商。登录过期后，需要你重新登录。')}</p>
    {data?.unavailable.map(v=><p key={v.provider+v.reason} className="st-advice">{providers[v.provider]} · {v.review?tr('已暂停，请前往“登录与会话”核实授权'):v.reason==='login'?tr('请重新登录'):tr('等待至 {0}',stamp(v.until))}</p>)}
    {data&&<RouteEditor key={data.routes.rev} value={data.routes} refresh={fetch}/>}
  </>
}
export function Accounts(){
  const {info,sync,setup,rooms,go}=usePanel()
  const {data,status,fetch}=useData()
  const {busy,act,problem,issue:report}=useAction()
  const [review,ask]=useState<{provider:Provider;review:string}>()
  return <>{status}<p className="st-hint">{tr('请通过 CLI 的官方流程登录。不要把密码、访问令牌或验证码发到聊天里。')}</p>
    {providerIds.map(p=>{
      const state=info.cli[p],issue=data?.unavailable.find(v=>v.provider===p&&v.reason==='login')??data?.unavailable.find(v=>v.provider===p)
      const id=issue?.review
      const label=id?tr('服务商拒绝访问，已暂停'):!state.installed?tr('未安装'):state.issue==='subscription'?tr('需要 API 授权'):!state.signedIn||issue?.reason==='login'?tr('需要本人登录'):issue?.reason==='quota'?tr('等待额度恢复'):tr('已登录')
      return <div key={p} className="st-open"><KeyRound size={18}/><span><b>{providers[p]}</b>
        <small>{state.version?state.version+' · ':''}{label}</small></span>
        {id&&<button type="button" className="textbtn" aria-label={tr('核实 {0} 授权',providers[p])} disabled={busy}
          onClick={()=>{report('');ask({provider:p,review:id})}}>{tr('核实授权')}</button>}
      </div>
    })}
    {review?<Confirm title={tr('恢复给 {0} 分配任务？',providers[review.provider])} label={tr('已核实，恢复分工')} disabled={busy}
      cancel={()=>{if(!busy){report('');ask(undefined);void fetch()}}}
      accept={()=>void act(()=>save('studio',{op:'accountReviewed',...review,confirmed:true}),async()=>{ask(undefined);await fetch()})}>
      <p>{tr('请先查看服务商通知，确认这个账号可以继续使用。登录成功不代表访问限制已解除。')}</p>
      <p className="st-hint">{tr('恢复后，新任务可以使用这个智能体，可能产生费用。仍在等待的任务需单独处理。')}</p>{problem}
    </Confirm>:problem}
    <div className="st-actions"><button type="button" className="textbtn" disabled={busy} onClick={()=>void act(sync,fetch)}><RotateCw size={15}/>{tr('重新检测')}</button>
      <button type="button" className="primary" onClick={setup}>{tr('连接与登录')}<ChevronRight size={16}/></button></div>
    {rooms.filter(r=>r.status==='waiting'||r.decisions?.count).map(r=><button key={r.id} type="button" className="st-open" onClick={()=>go(r.id)}>
      <span><b>{r.title}</b><small>{r.attention?.reason??tr('查看仍等待答复的任务')}</small></span><ChevronRight size={16}/></button>)}
    <small>{tr('登录后请回到对应的协作空间，核对中断的任务后再重试。暂停的工作不会批量恢复。')}</small>
    <details className="st-fold"><summary>{tr('账号使用与费用')}</summary>
      <p className="st-hint">{tr('只给你自己的可信设备控制权。自动协作会消耗额度，请遵守服务商的使用限制，勿共享个人订阅。')}</p>
      <p className="st-hint">{tr('Codex 自动化建议使用 API 密钥，API 用量单独计费。Antigravity 任务通过原版 CLI 执行。')}</p>
      <p className="st-hint">{tr('合流使用 Claude Code 时需要 API 或受支持的云服务授权，费用另计。更换已有 CLI 登录可能影响其他工具。')}</p>
    </details>
  </>
}
function RuleEditor({previous,initial,done}:{previous?:Rule;initial:Panel;done:()=>Promise<void>}){
  const {rooms}=usePanel()
  const [body,set]=useState(previous?.body??initial.body??'')
  const [room,select]=useState(previous?.room??initial.room??'')
  const chosen=rooms.find(v=>v.id===room)
  const spaces=spaceOptions(rooms)
  const [where,space]=useState(previous?.space??chosen?.space?.id??'')
  const [scope,limit]=useState<Rule['scope']>(previous?.scope??(where?'project':room?'cycle':'personal'))
  const [days,expire]=useState(previous?.until?String(Math.max(1,Math.ceil((previous.until-Date.now())/86400000))):'')
  const {act,busy,problem}=useAction()
  const valid=scope==='cycle'?!!chosen&&!chosen.archived:scope==='project'?!!where:true
  return <form className="st-editor" data-unsaved={!!body.trim()&&body!==previous?.body} onSubmit={e=>{
    e.preventDefault()
    void act(()=>save('studio',{op:'rule',action:'save',id:previous?.id,rev:previous?.rev,scope,body,origin:initial.room,seq:initial.seq,
      room:scope==='cycle'?room:undefined,cycle:chosen?.cycle,space:where,until:days?Date.now()+Number(days)*86400000:undefined}),done)
  }}>
    <label>{tr('约定')}<textarea required maxLength={600} rows={3} value={body} onChange={e=>set(e.target.value)} placeholder={tr('例如，底部弹窗最高占屏幕的四分之三')}/></label>
    <div className="st-columns"><label>{tr('适用范围')}<select value={scope} onChange={e=>limit(e.target.value as Rule['scope'])}>
      {Object.entries(labels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      <label>{tr('有效天数')}<input type="number" min={1} max={3659} placeholder={tr('留空表示长期有效')} value={days} onChange={e=>expire(e.target.value)}/></label></div>
    {scope==='project'&&<label>{tr('所属项目')}<select value={where} onChange={e=>space(e.target.value)}><option value="">{tr('请选择')}</option>
      {spaces.map(s=><option key={s.id} value={s.id}>{s.name} · {s.id.slice(0,6)}</option>)}</select></label>}
    {scope==='cycle'&&<PickRoom value={room} set={select}/>}
    {problem}
    <div className="st-actions"><button className="textbtn" type="button" onClick={()=>void done()}>{tr('取消')}</button>
      <button className="primary" disabled={busy||!valid||!body.trim()}><Check size={16}/>{tr('确认保存')}</button></div>
  </form>
}
export function Rules({panel}:{panel:Panel}){
  const {rooms,open,go}=usePanel()
  const {data,status,fetch}=useData()
  const {busy,act,problem}=useAction()
  const [editing,edit]=useState<Rule|'new'|undefined>(panel.body?'new':undefined)
  const [remove,ask]=useState<Rule>()
  const done=async()=>{edit(undefined);await fetch()}
  const all=data?.rules.toSorted((a,b)=>Number(!!b.suggested)-Number(!!a.suggested))??[]
  return <>{status}
    <p className="st-hint">{tr('只有确认过的约定会用于后续模型回合。个人偏好适用于此主机的所有项目，项目约定只适用于所选项目。请勿保存账号信息。')}</p>
    {editing?<RuleEditor previous={editing==='new'?undefined:editing} initial={panel} done={done}/>:<div className="st-actions">
      <button className="primary" onClick={()=>edit('new')}><Plus size={15}/>{tr('添加约定')}</button></div>}
    {problem}
    {!all.length&&!editing&&<Nothing>{tr('在群聊消息中选择“存为约定”，或在这里直接添加。建议经你确认后生效。')}</Nothing>}
    {all.map(v=>{
      const from=rooms.find(r=>r.id===v.origin),where=rooms.find(r=>r.space?.id===v.space&&v.space)
      const old=v.scope==='cycle'&&!rooms.some(r=>r.id===v.room&&r.cycle===v.cycle)
      return <section key={v.id} className="st-row">
        <h3>{v.suggested?tr('待确认 · '):old||v.until&&v.until<=Date.now()?tr('已失效 · '):''}{labels[v.scope]}{where?' · '+where.space!.name:v.cycle?tr(' · 第 {0} 轮',v.cycle):''}</h3>
        <Content text={v.body}/><small>{v.proposedBy&&tr('{0} 提议 · ',v.proposedBy)}{stamp(v.at)}{v.until?tr(' · 到期 {0}',stamp(v.until)):''}</small>
        <div className="flex wrap">
          {from&&<button className="textbtn" onClick={()=>v.seq?open({page:'context',room:from.id,seq:v.seq}):go(from.id,'chat')}>{tr('出处 · {0}',from.title)}</button>}
          <span className="grow"/><button className="textbtn danger" onClick={()=>ask(v)}>{v.suggested?tr('忽略'):tr('移除')}</button>
          <button type="button" disabled={!!editing} className="outline" onClick={()=>edit(v)}>{v.suggested?tr('核对并保存'):tr('编辑')}</button>
        </div>
      </section>
    })}
    {remove&&<Confirm title={tr('移除这条约定？')} cancel={()=>ask(undefined)} disabled={busy} label={tr('移除')} accept={()=>{void act(()=>save('studio',{op:'rule',action:'remove',id:remove.id,rev:remove.rev}),async()=>{ask(undefined);await done()})}}>
      <Content text={remove.body}/><small>{tr('移除只影响后续输入。已经发给模型的历史上下文仍可能保留。')}</small>{problem}</Confirm>}
  </>
}
