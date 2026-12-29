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
const labels={personal:'个人偏好',project:'工作空间',cycle:'仅本期'}
const here=()=>Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC'
function AlertsForm({value,refresh}:{value:Alerts;refresh:()=>Promise<void>}){
  const [form,edit]=useState(value)
  const {act,busy,problem}=useAction()
  const patch=(change:Partial<Alerts>)=>edit({...form,...change})
  const dirty=JSON.stringify(form)!==JSON.stringify(value)
  return <form data-unsaved={dirty} onSubmit={e=>{e.preventDefault();void act(()=>save('studio',{...form,op:'alerts'}),refresh)}}>
    <h3>主机提醒</h3>
    <Toggle label="应用内待决定提醒" detail="前台显示数量，不显示正文。同一件事只提醒一台在线设备。" on={form.enabled} change={on=>patch({enabled:on})}/>
    <Toggle label="免打扰" detail="保留待决定事项，结束后再提醒" on={form.quiet} change={on=>patch({quiet:on})}/>
    {form.quiet&&<div className="st-columns">
      <label>开始<input type="time" required value={form.from} onChange={e=>patch({from:e.target.value})}/></label>
      <label>结束<input type="time" required value={form.to} onChange={e=>patch({to:e.target.value})}/></label>
    </div>}
    <Toggle label="每天发送进展简报" detail="有变化时汇总到主 Bot，不调用模型" on={form.daily} change={on=>patch({daily:on})}/>
    {form.daily&&<label>简报时间<input type="time" required value={form.start} onChange={e=>patch({start:e.target.value})}/></label>}
    <label>时区<input value={form.zone} maxLength={70} onChange={e=>patch({zone:e.target.value})}/></label>
    {problem}
    <div className="st-actions"><button type="button" className="textbtn" onClick={()=>patch({zone:here()})}>使用本机时区</button>
      <button className="primary" disabled={busy||!dirty}>保存提醒设置</button></div>
  </form>
}
export function Preferences(){
  const {data,status,fetch}=useData()
  const {drafts}=usePanel()
  const [confirm,ask]=useState(false)
  const {act,busy,problem}=useAction()
  const state=useSyncExternalStore(drafts.subscribe,drafts.state)
  return <>{status}
    <h3>当前设备</h3>
    <Toggle label="加密保存草稿" on={state.enabled} disabled={busy||!state.loaded} change={v=>v?void act(()=>drafts.enable(true)):ask(true)}
      detail="按主机和配对分开，保留最近 72 小时。所有草稿附件合计限 512 KiB。"/>
    {state.saved>0&&<small>最近保存 {stamp(state.saved)}{state.received>0?' · 已核对送达 '+state.received+' 条':''}</small>}
    <small>系统清理缓存可能导致丢失。含可识别凭据的内容跳过保存。重连只核对发送记录，审批仍需本人操作。</small>
    {state.issue&&<div className="st-error">{state.issue}<button className="textbtn" onClick={()=>ask(true)}>清除本地副本</button></div>}
    {problem}
    {confirm&&<Confirm title="清除本机已保存的草稿？" label="关闭并清除" disabled={busy} accept={()=>void act(()=>drafts.enable(false),()=>ask(false))} cancel={()=>ask(false)}><p>当前输入仍保留在窗口中。关闭后不再加密保存。</p></Confirm>}
    {data&&<AlertsForm key={data.alerts.rev} value={data.alerts} refresh={fetch}/>}
  </>
}
function routeMember(p:Provider):Member{return {id:'backup',name:'备用',role:'临时接手',provider:p,model:''}}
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
      <label>冷却分钟数<input type="number" required min={1} max={1440} value={form.cooldown} onChange={e=>edit({...form,cooldown:+e.target.value})}/></label>
      <label>为复核预留回合<input type="number" required min={0} max={8} value={form.reserve} onChange={e=>edit({...form,reserve:+e.target.value})}/></label>
    </div>
    {providerIds.map(p=>{
      const plan=form.routes[p],other=providerIds.filter(k=>k!==p&&ctx.info.cli[k].signedIn)
      const replace=(m:Member)=>change(p,{backup:{provider:m.provider,model:m.model,effort:m.effort}})
      return <section className="st-row" key={p}><h3>{providers[p]}</h3>
        <div className="st-columns"><label>额度组<input required maxLength={32} value={plan.group} onChange={e=>change(p,{group:e.target.value})}/></label>
          <label>同组并发上限<input type="number" required min={1} max={6} value={plan.limit} onChange={e=>change(p,{limit:+e.target.value})}/></label></div>
        <label>限流时的备用引擎<select value={plan.backup?.provider??''} onChange={e=>e.target.value?replace(routeMember(e.target.value as Provider)):change(p,{backup:undefined})}>
          <option value="">等待恢复</option>{providerIds.filter(k=>k!==p).map(k=><option key={k} value={k} disabled={!other.includes(k)}>{providers[k]}{!other.includes(k)?' · 未登录':''}</option>)}
        </select></label>
        {plan.backup&&<ModelFields key={plan.backup.provider} info={ctx.info} member={{...routeMember(plan.backup.provider),...plan.backup}} edit={replace}/>}
      </section>
    })}
    {needs&&<label className="st-consent"><input type="checkbox" checked={authorize} onChange={e=>consent(e.target.checked)}/>允许限流时向上述备用引擎发送相关任务、上下文和文件。适用于这台主机上的协作室。</label>}
    {problem}
    <div className="st-actions"><button className="primary" disabled={busy||needs&&!authorize||!dirty}>保存额度策略</button></div>
  </form>
}
export function Routes(){
  const {data,status,fetch}=useData()
  return <>{status}<p className="st-hint">同名额度组共享并发和冷却时间，同组上限取最小值。仅按可识别的限流信号退避，账号实际余额未知。</p>
    <p className="st-hint">主 Bot 接待、只读旁问和远程检查不自动换服务商。登录过期需本人重新登录。</p>
    {data?.unavailable.map(v=><p key={v.provider+v.reason} className="st-advice">{providers[v.provider]} · {v.review?'已暂停，请前往「登录与会话」核实授权':v.reason==='login'?'请重新登录':'冷却至 '+stamp(v.until)}</p>)}
    {data&&<RouteEditor key={data.routes.rev} value={data.routes} refresh={fetch}/>}
  </>
}
export function Accounts(){
  const {info,sync,setup,rooms,go}=usePanel()
  const {data,status,fetch}=useData()
  const {busy,act,problem,issue:report}=useAction()
  const [review,ask]=useState<{provider:Provider;review:string}>()
  return <>{status}<p className="st-hint">登录在 CLI 的官方流程中完成。请勿把密码、访问令牌或验证码发进聊天。</p>
    {providerIds.map(p=>{
      const state=info.cli[p],issue=data?.unavailable.find(v=>v.provider===p&&v.reason==='login')??data?.unavailable.find(v=>v.provider===p)
      const id=issue?.review
      const label=id?'服务商拒绝访问，已暂停':!state.installed?'未安装':state.issue==='subscription'?'需 API 授权':!state.signedIn||issue?.reason==='login'?'需本人登录':issue?.reason==='quota'?'额度冷却中':'已登录'
      return <div key={p} className="st-open"><KeyRound size={18}/><span><b>{providers[p]}</b>
        <small>{state.version?state.version+' · ':''}{label}</small></span>
        {id&&<button type="button" className="textbtn" aria-label={'核实 '+providers[p]+' 授权'} disabled={busy}
          onClick={()=>{report('');ask({provider:p,review:id})}}>核实授权</button>}
      </div>
    })}
    {review?<Confirm title={'恢复 '+providers[review.provider]+' 派工？'} label="已核实，恢复派工" disabled={busy}
      cancel={()=>{if(!busy){report('');ask(undefined);void fetch()}}}
      accept={()=>void act(()=>save('studio',{op:'accountReviewed',...review,confirmed:true}),async()=>{ask(undefined);await fetch()})}>
      <p>请先查看服务商通知，确认此账号获准继续使用。登录状态不能证明访问限制已解除。</p>
      <p className="st-hint">恢复后，新任务可使用此引擎并产生费用。仍在等待的任务需要单独处理。</p>{problem}
    </Confirm>:problem}
    <div className="st-actions"><button type="button" className="textbtn" disabled={busy} onClick={()=>void act(sync,fetch)}><RotateCw size={15}/>重新检测</button>
      <button type="button" className="primary" onClick={setup}>接入与登录<ChevronRight size={16}/></button></div>
    {rooms.filter(r=>r.status==='waiting'||r.decisions?.count).map(r=><button key={r.id} type="button" className="st-open" onClick={()=>go(r.id)}>
      <span><b>{r.title}</b><small>{r.attention?.reason??'查看仍等待答复的任务'}</small></span><ChevronRight size={16}/></button>)}
    <small>登录后回到对应协作室，核对中断的任务再重试。不会批量恢复暂停的工作。</small>
    <details className="st-fold"><summary>账号使用与费用</summary>
      <p className="st-hint">只给自己的可信设备控制权。自动协作会消耗额度，请遵守各服务商的限制，不要共享个人订阅。</p>
      <p className="st-hint">Codex 自动化建议使用 API 密钥，按 API 用量另行收费。Antigravity 通过原版 CLI 执行分工。</p>
      <p className="st-hint">合流使用 Claude Code 时需要 API 或受支持的云服务授权，费用另计。更换已有 CLI 登录可能影响其他工具。</p>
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
    <label>约定<textarea required maxLength={600} rows={3} value={body} onChange={e=>set(e.target.value)} placeholder="例如，底部弹窗最高占屏幕的四分之三"/></label>
    <div className="st-columns"><label>适用范围<select value={scope} onChange={e=>limit(e.target.value as Rule['scope'])}>
      {Object.entries(labels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      <label>有效天数<input type="number" min={1} max={3659} placeholder="留空表示长期" value={days} onChange={e=>expire(e.target.value)}/></label></div>
    {scope==='project'&&<label>所属空间<select value={where} onChange={e=>space(e.target.value)}><option value="">请选择</option>
      {spaces.map(s=><option key={s.id} value={s.id}>{s.name} · {s.id.slice(0,6)}</option>)}</select></label>}
    {scope==='cycle'&&<PickRoom value={room} set={select}/>}
    {problem}
    <div className="st-actions"><button className="textbtn" type="button" onClick={()=>void done()}>取消</button>
      <button className="primary" disabled={busy||!valid||!body.trim()}><Check size={16}/>确认保存</button></div>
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
    <p className="st-hint">仅确认的约定会用于接下来的模型回合。个人偏好适用于此主机所有项目，项目约定仅限所选空间。不要保存账号信息。</p>
    {editing?<RuleEditor previous={editing==='new'?undefined:editing} initial={panel} done={done}/>:<div className="st-actions">
      <button className="primary" onClick={()=>edit('new')}><Plus size={15}/>添加约定</button></div>}
    {problem}
    {!all.length&&!editing&&<Nothing>在群聊消息中选「存为约定」，或直接在这里添加。建议需你确认后生效。</Nothing>}
    {all.map(v=>{
      const from=rooms.find(r=>r.id===v.origin),where=rooms.find(r=>r.space?.id===v.space&&v.space)
      const old=v.scope==='cycle'&&!rooms.some(r=>r.id===v.room&&r.cycle===v.cycle)
      return <section key={v.id} className="st-row">
        <h3>{v.suggested?'待确认 · ':old||v.until&&v.until<=Date.now()?'已失效 · ':''}{labels[v.scope]}{where?' · '+where.space!.name:v.cycle?' · 第 '+v.cycle+' 期':''}</h3>
        <Content text={v.body}/><small>{v.proposedBy&&v.proposedBy+' 提议 · '}{stamp(v.at)}{v.until?' · 到期 '+stamp(v.until):''}</small>
        <div className="flex wrap">
          {from&&<button className="textbtn" onClick={()=>v.seq?open({page:'context',room:from.id,seq:v.seq}):go(from.id,'chat')}>出处 · {from.title}</button>}
          <span className="grow"/><button className="textbtn danger" onClick={()=>ask(v)}>{v.suggested?'忽略':'移除'}</button>
          <button type="button" disabled={!!editing} className="outline" onClick={()=>edit(v)}>{v.suggested?'核对并保存':'编辑'}</button>
        </div>
      </section>
    })}
    {remove&&<Confirm title="移除这条约定？" cancel={()=>ask(undefined)} disabled={busy} label="移除" accept={()=>{void act(()=>save('studio',{op:'rule',action:'remove',id:remove.id,rev:remove.rev}),async()=>{ask(undefined);await done()})}}>
      <Content text={remove.body}/><small>移除仅影响后续输入。已经提交给模型的历史上下文仍可能保留。</small>{problem}</Confirm>}
  </>
}
