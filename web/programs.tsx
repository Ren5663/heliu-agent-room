import {tr} from './i18n.ts'
import {useState} from 'react'
import {ArrowDown,ArrowRight,ChevronRight,Copy,FolderKanban,GitCompareArrows,Pause,Play,Plus,Trash2} from 'lucide-react'
import type {Program,ProgramView,ProgramItem,StageReport,Structure,Stage,Checkpoint} from '../shared/studio.ts'
import type {Room} from '../shared/types.ts'
import {states,providers,checkNames} from '../shared/types.ts'
import {methods,proofs,parseCriterion} from '../shared/journal.ts'
import {spaceOptions} from './brief.tsx'
import type {Panel} from './panel.tsx'
import {Confirm,Files,Nothing,PickRoom,useAction,useLoad,usePanel,useRoom} from './panel.tsx'
import {Content} from './ui.tsx'
import {desk,save} from './api.ts'
import {stamp} from './format.ts'
const statuses={get active(){return tr('协作中')},get complete(){return tr('已核对')},get draft(){return tr('等你确认')},get paused(){return tr('已暂停分配')},get error(){return tr('分配中断')},get chosen(){return tr('已选定')}}
const choices={get project(){return tr('拆分总目标')},get compare(){return tr('对比方案')}}
const line=(v:string)=>v.split('\n').map(s=>s.trim()).filter(Boolean)
const print=(c:Checkpoint[])=>c.map(x=>methods[x.method]+' | '+x.body).join('\n')
function checklist(value:string):Checkpoint[]{
  return line(value).map(parseCriterion)
}
const stage=(n?:Stage)=>({title:n?.title??'',goal:n?.goal??'',checklist:print(n?.checklist??[]),shared:n?.shared??[],inputs:n?.inputs??[]})
type FormStage=ReturnType<typeof stage>
function useProgram(id?:string){
  return useLoad<ProgramView|{program:undefined}>('program-'+id,async()=>id?desk<ProgramView>({op:'program',id}):{program:undefined})
}
export function ProgramList({panel:p}:{panel:Panel}){
  const {open,bot}=usePanel()
  const {data,status}=useLoad<ProgramItem[]>('programs',()=>desk({op:'programs'}))
  return <>
    <p className="st-hint">{tr('打开“你的助理”里的协作设置，选择“多个协作空间”或“对比方案”。发出目标后由助理起草，你也可以自己安排。')}</p>
    <div className="st-actions">
      <button className="textbtn" onClick={()=>open({page:'outline',mode:'project',room:p.room})}><FolderKanban size={16}/>{tr('拆分总目标')}</button>
      <button className="outline" onClick={()=>open({page:'outline',mode:'compare',room:p.room})}><GitCompareArrows size={16}/>{tr('对比方案')}</button>
      <button className="primary" onClick={bot}>{tr('打开你的助理')}<ArrowRight size={15}/></button>
    </div>
    {status}
    {data&&!data.length&&<Nothing>{tr('跨空间项目可以等前一组交付，再把指定版本的文件交给下一组。对比方案时，各组使用相同的输入和验收要求。')}</Nothing>}
    {data?.map(v=><button type="button" key={v.id} className="st-open" onClick={()=>open({page:'program',id:v.id})}>
      {v.mode==='compare'?<GitCompareArrows size={18}/>:<FolderKanban size={18}/>}
      <span><b>{v.title}</b><small>{v.status==='active'&&!v.permitted?tr('需要重新授权'):statuses[v.status]} · {v.done}/{v.total} {v.mode==='compare'?tr('个方案可选'):tr('项要求')} · {stamp(v.at)}</small></span><ChevronRight size={16}/></button>)}
  </>
}
function Checks({value,edit}:{value:string;edit:(s:string)=>void}){
  return <label>{tr('验收要求 · 每行一项 ')}<textarea rows={3} value={value} maxLength={7500} onChange={e=>edit(e.target.value)} placeholder={tr('填写可以核对的结果\n人工实测 | 写明需要你核对的条件')}/>
    <small>{tr('可以用“程序测试 | ”“人工实测 | ”或“范围约束 | ”开头，默认使用独立复核。')}</small>
  </label>
}
function StageForm({value,index,previous,update,mode,files}:{value:FormStage;index:number;previous:FormStage[];update:(s:Partial<FormStage>)=>void;mode:Structure;files:string[]}){
  const compare=mode==='compare'
  return <section className="st-row">
    <h3>P{index+1} · {compare?tr('独立方案'):tr('协作空间')}</h3>
    <label>{tr('名称')}<input required maxLength={72} value={value.title} onChange={e=>update({title:e.target.value})}/></label>
    <label>{compare?tr('实现路线'):tr('本组目标和交付路径')}<textarea rows={3} required maxLength={6000} value={value.goal} onChange={e=>update({goal:e.target.value})}
      placeholder={compare?tr('明确这个方案的技术路线和限制'):tr('这组会收到此处的要求。请写明限制和交付路径')}/></label>
    {!compare&&<>
      <Checks value={value.checklist} edit={v=>update({checklist:v})}/>
      {!!files.length&&<details><summary>{tr('给本组的输入文件 · {0} / {1}',value.shared.length,files.length)}</summary>
        <div className="st-checks">{files.map(f=><label key={f}><input type="checkbox" checked={value.shared.includes(f)} onChange={e=>update({shared:e.target.checked?[...value.shared,f]:value.shared.filter(p=>p!==f)})}/>{f}</label>)}</div>
      </details>}
      {!!index&&<><b>{tr('前置协作空间')}</b><small>{tr('不勾选时独立启动。勾选后，等待所选组通过验收。')}</small>
        {previous.map((p,i)=>{
          const from='P'+(i+1),edge=value.inputs.find(v=>v.from===from)
          const other=value.inputs.filter(v=>v.from!==from)
          return <div key={i} className="st-stack">
            <label className="st-consent"><input type="checkbox" checked={!!edge} onChange={e=>update({inputs:e.target.checked?[...other,{from,paths:[]}]:other})}/>{from} · {p.title||tr('未命名')}</label>
            {edge&&<label>{tr('从 {0} 接收哪些文件',from)}<textarea rows={2} value={edge.paths.join('\n')} onChange={e=>update({inputs:[...other,{from,paths:e.target.value.split('\n')}]})} placeholder={tr('每行填写一个完整的相对路径。留空只等待，不接收文件')}/></label>}
          </div>
        })}
      </>}
    </>}
  </section>
}
type Baseline={room:Room;paths:string[]}
function ChooseSource({id,value,set}:{id:string;value?:Baseline;set:(v:Baseline)=>void}){
  const {data,status}=useRoom(id)
  const r=data?.room
  if(!r)return status
  const valid=value?.room.id===r.id&&value.room.fileRevision===r.fileRevision&&value.room.cycle===r.cycle
  return <>{status}<small>{tr('第 {0} 轮 · 文件 v{1}',r.cycle,r.fileRevision)}</small>
    {value&&!valid&&<p className="st-error">{tr('文件版本有变化，请重新选择。')}</p>}
    <Files r={r} on={valid?value!.paths:[]} set={paths=>set({room:r,paths})}/></>
}
function Editor({existing,startMode,room}:{existing?:Program;startMode:Structure;room?:string}){
  const {open,rooms,info}=usePanel()
  // Never send edited fields with a revision that was not used to fill this form.
  const [p]=useState(existing)
  const conflict=p?.rev!==existing?.rev
  const [mode,select]=useState(p?.mode??startMode),[title,name]=useState(p?.title??''),[goal,aim]=useState(p?.goal??'')
  const [layers,arrange]=useState(p?.nodes.map(n=>stage(n))??[stage(),stage()])
  const [base,pick]=useState(rooms.find(r=>r.id===room&&r.status==='finished')?.id??'')
  const [source,attach]=useState<Baseline>()
  const [preset,team]=useState(''),[space,choose]=useState('')
  const [budget,limit]=useState(p?.options.maxTurns??48)
  const [list,checks]=useState(print(p?.checklist??[]))
  const {act,busy,problem}=useAction()
  const compare=mode==='compare'
  const [dirty,changed]=useState(false)
  const files=p?Object.keys(p.files):source?.paths??[]
  const available=spaceOptions(rooms)
  const selected=info.presets?.find(t=>t.id===preset)
  const solo=providerIdsFor(info.cli).find(v=>v===preset)
  const valid=!!title.trim()&&!!goal.trim()&&(!compare||!!list.trim())&&layers.every(n=>n.title.trim()&&n.goal.trim()&&(compare||n.checklist.trim()))&&(!base||source?.paths.length)
  function commit(){
    if(conflict)return
    const nodes=layers.map(n=>({...n,checklist:compare?[]:checklist(n.checklist),
      shared:compare?[]:n.shared.filter(f=>files.includes(f)),inputs:compare?[]:n.inputs.map(e=>({...e,paths:line(e.paths.join('\n'))}))}))
    const prior=p?{team:p.team,leader:p.leader}:{preset:selected?.id,presetRev:selected?.rev,provider:solo,count:solo?2:undefined,space}
    const cmd={op:'plan',action:'save',id:p?.id,rev:p?.rev,mode,title,goal,nodes,checklist:compare?checklist(list):[],
      ...prior,options:{...p?.options,maxTurns:budget},
      source:source?{room:source.room.id,cycle:source.room.cycle,revision:source.room.fileRevision,paths:source.paths}:undefined}
    return act(()=>save('studio',cmd),out=>open({page:'program',id:out.id},true))
  }
  return <form data-unsaved={dirty} onChangeCapture={()=>changed(true)} onSubmit={e=>{e.preventDefault();void commit()}}>
    {!p&&<div className="st-segments">{(['project','compare'] as const).map(m=><button type="button" key={m} aria-pressed={m===mode} onClick={()=>select(m)}>{choices[m]}</button>)}</div>}
    <label>{tr('名称')}<input required value={title} maxLength={60} onChange={e=>name(e.target.value)}/></label>
    <label>{tr('总目标')}<textarea rows={3} required maxLength={9000} value={goal} onChange={e=>aim(e.target.value)}/></label>
    {!p&&<>
      <label>{tr('团队')}<select value={preset} onChange={e=>team(e.target.value)}><option value="">{tr('使用默认团队')}</option>
        {providerIdsFor(info.cli).map(v=><option key={v} value={v}>{providers[v]} × 2</option>)}
        {info.presets?.map(v=><option key={v.id} value={v.id}>{v.name}</option>)}</select></label>
      <label>{tr('项目')}<select value={space} onChange={e=>choose(e.target.value)}><option value="">{tr('新建独立项目')}</option>{available.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <PickRoom value={base} set={v=>{pick(v);attach(undefined)}} label={tr('选填 · 沿用交付版本')} complete/>
      {base&&<ChooseSource id={base} value={source} set={attach}/>}
    </>}
    <label>{tr('每组回合上限')}<input type="number" min={6} max={240} value={budget} required onChange={e=>limit(+e.target.value)}/></label>
    {compare?<><p className="st-hint">{tr('每个方案使用相同的总目标、文件和验收清单，由独立会话完成。')}</p>
      <Checks value={list} edit={checks}/></>:<p className="st-hint">{tr('总目标方便你跟踪进度。各组只收到本组目标、验收条件、适用约定和指定文件。请把共同限制写入每组的要求。')}</p>}
    {layers.map((v,i)=><StageForm key={i} index={i} previous={layers.slice(0,i)} mode={mode} value={v} files={files} update={patch=>arrange(layers.map((n,j)=>i===j?{...n,...patch}:n))}/>)}
    <div className="st-actions">
      {layers.length>2&&<button className="textbtn" type="button" onClick={()=>arrange(layers.slice(0,-1))}>{tr('移除最后一组')}</button>}
      {layers.length<(compare?4:8)&&<button type="button" className="outline" onClick={()=>arrange([...layers,stage()])}><Plus size={15}/>{tr('再加一组')}</button>}
    </div>
    {conflict&&<p role="alert" className="st-error">{tr('另一台设备已修改这份草稿。请复制要保留的文字，返回后重新打开。')}</p>}
    {problem}
    <div className="st-actions"><span className="grow st-hint">{tr('共 {0} 组，初始上限 {1} 个回合',layers.length,budget*layers.length)}</span>
      <button className="primary" disabled={busy||conflict||!valid||compare&&layers.length>4}>{tr('保存草稿')}</button></div>
  </form>
}
function providerIdsFor(cli:import('../shared/types.ts').Info['cli']){
  return (Object.keys(providers) as (keyof typeof providers)[]).filter(p=>cli[p].signedIn)
}
export function Outline({panel}:{panel:Panel}){
  const {data,status}=useProgram(panel.id)
  return <>{status}{data&&<Editor existing={data.program} startMode={panel.mode??'project'} room={panel.room}/>}</>
}
function Matrix({program:p,results}:{program:Program;results:StageReport[]}){
  return <div className="st-table" tabIndex={0} role="region" aria-label={tr('各方案的验收结果')}>
    <table><thead><tr><th>{tr('相同起点')}</th>{p.nodes.map(n=><th key={n.id}>{n.title}</th>)}</tr></thead>
    <tbody>
      <tr><th>{tr('状态')}</th>{results.map(s=><td key={s.node}>{s.status?states[s.status]:tr('待启动')}</td>)}</tr>
      {p.checklist.map((c,i)=><tr key={i}><th>{c.body}</th>{results.map(s=><td key={s.node}>{proofs[s.criteria[i]?.state??'open']}</td>)}</tr>)}
      <tr><th>{tr('版本测试')}</th>{results.map(s=><td key={s.node}>{s.tests?tr('{0} 项{1}',s.tests,(s.verified?tr('通过'):tr('待核对'))):tr('未实测')}</td>)}</tr>
      <tr><th>{tr('已用回合')}</th>{results.map(s=><td key={s.node}>{s.turns} / {s.budget??p.options.maxTurns}{s.budget&&s.budget!==p.options.maxTurns?tr('（已调整）'):''}</td>)}</tr>
      <tr><th>{tr('变更文件')}</th>{results.map(s=><td key={s.node}>{tr('{0} 份',s.changes)}</td>)}</tr>
    </tbody></table>
  </div>
}
export function ProgramPage({panel}:{panel:Panel}){
  const ctx=usePanel()
  const [confirm,ask]=useState<{action:'start'|'choose'|'remove'|'rebuild';rev:number;node?:StageReport}>()
  const [goal,set]=useState('')
  const {data,status,fetch}=useProgram(panel.id)
  const {act,busy,problem}=useAction()
  const p=data?.program
  if(!data||!data.program||!p)return status
  const compare=p.mode==='compare'
  const stale=!!confirm&&confirm.rev!==p.rev
  const update=(action:string,v?:StageReport)=>act(()=>save('studio',{op:'plan',action,id:p.id,rev:confirm?.rev??p.rev,node:v?.node,
    room:v?.room,roomRev:v?.rev,cycle:v?.cycle,revision:v?.revision,goal,confirm:true}),async()=>{
    ask(undefined)
    if(action==='remove')ctx.open({page:'programs'},true)
    else await fetch()
  })
  const ready=['draft','paused','error'].includes(p.status)||p.status==='active'&&!data.permitted
  const files=Object.entries(p.files)
  return <>
    <h3>{p.title}</h3>
    <small>{statuses[p.status]} · {p.space.name} · {stamp(p.at)}</small>
    <Content text={p.goal} max={420}/>
    <p className="st-hint">{p.team.map(m=>m.name+(m.id===p.leader?tr('（负责人）'):'')+(m.model?' · '+m.model:'')).join(' / ')}<br/>{tr('每组最多 {0} 个回合 · {1} · {2} 组',p.options.maxTurns,checkNames[p.options.check],p.nodes.length)}</p>
    {p.issue&&<p role="alert" className="st-error">{p.issue}</p>}
    {!!files.length&&<details><summary>{tr('固定输入 · {0} 份{1}',files.length,p.source?tr(' · 第 {0} 轮 v{1}',p.source.cycle,p.source.revision):'')}</summary>
      {files.map(([f,h])=><p key={f}>{f} · {h.slice(0,10)}</p>)}</details>}
    {compare?<Matrix program={p} results={data.results}/>:<>
      <div className="st-progress"><progress max={data.total||1} value={data.done}/><span>{tr('{0} / {1} 项验收',data.done,data.total)}</span></div>
      <small>{tr('相同要求和方法只计一次，涉及多组时需要全部通过。')}</small>
    </>}
    {p.nodes.map((n,i)=>{
      const result=data.results[i]
      return <article key={n.id} className="st-row">
        <div className="flex wrap"><h3 className="grow">{n.id} · {n.title}</h3><span className="st-status">{result.status?states[result.status]:tr('未启动')}</span></div>
        {n.inputs.map(v=><div key={v.from} className="flex"><ArrowDown size={16}/><span>{tr('等待 {0} · {1}',v.from,v.paths.join(tr('、'))||tr('不接收文件'))}</span></div>)}
        <Content text={n.goal} max={440}/>
        {!compare&&<><details open={p.status==='draft'}><summary>{tr('交付范围 · {0} 份输入 · {1} 条验收要求',n.shared.length,n.checklist.length)}</summary>
          {n.shared.length>0&&<p>{n.shared.join(tr('、'))}</p>}
          {result.criteria.map((c,j)=><p key={j}>{c.body} · {methods[c.method]} · {proofs[c.state]}</p>)}
          {n.sources?.map(pin=><p key={pin.from}>{tr('来自 {0} · 第 {1} 轮 v{2} · ',pin.from,pin.cycle,pin.revision)}{Object.entries(pin.files).map(([f,sha])=>f+' '+sha.slice(0,10)).join(tr('、'))}</p>)}
        </details></>}
        {result.historical&&<p className="st-advice">{tr('对比使用第 {0} 轮交付的 v{1}。原协作空间已有新任务，选用时只复制已锁定版本的文件。',result.cycle,result.revision)}</p>}
        {result.waiting&&<p className={n.stale?'st-error':'st-hint'}>{result.waiting}</p>}
        {!!n.history?.length&&<details><summary>{tr('保留的原记录')}</summary>{n.history.map(r=><button key={r} type="button" className="textbtn" onClick={()=>ctx.go(r)}>{r.slice(0,8)}</button>)}</details>}
        {n.room&&<div className="flex wrap">
          <button type="button" className="textbtn" onClick={()=>ctx.go(n.room!)}>{tr('打开协作空间')}<ArrowRight size={15}/></button>
          <button type="button" className="textbtn" onClick={()=>ctx.open({page:'evidence',room:n.room,cycle:result.historical?result.cycle:undefined})}>{result.pending?tr('待验证 {0}',result.pending):tr('查看依据')}</button>
          {p.status!=='chosen'&&(n.stale||result.status==='cancelled')&&<button type="button" className="outline" onClick={()=>ask({rev:p.rev,action:'rebuild',node:result})}>{tr('重新组队')}</button>}
          {compare&&p.status!=='chosen'&&result.status==='finished'&&!result.pending&&<button type="button" className="outline" onClick={()=>ask({rev:p.rev,action:'choose',node:result})}><Copy size={15}/>{tr('沿用此方案')}</button>}
        </div>}
      </article>
    })}
    {problem}
    {p.winner&&<button type="button" className="outline" onClick={()=>ctx.go(p.winner!.next)}>{tr('已选 ')}{p.nodes.find(n=>n.room===p.winner!.room)?.title}{tr(' · 打开后续任务')}</button>}
    <div className="st-actions">
      <button className="textbtn danger" type="button" onClick={()=>ask({rev:p.rev,action:'remove'})}><Trash2 size={15}/>{tr('移除')}</button>
      {p.status==='draft'&&<button type="button" className="outline" onClick={()=>ctx.open({page:'outline',id:p.id})}>{tr('调整草稿')}</button>}
      {ready?<button className="primary" disabled={busy} onClick={()=>ask({rev:p.rev,action:'start'})}><Play size={15}/>{p.status==='draft'?tr('确认方案'):tr('恢复协作')}</button>:
      p.status==='active'&&<button className="outline" disabled={busy} onClick={()=>void update('pause')}><Pause size={15}/>{tr('暂停后续分工')}</button>}
    </div>
    {confirm&&<Confirm title={{start:tr('核对可用资料和回合上限'),choose:tr('使用这份结果开始新任务'),remove:tr('移除总目标？'),rebuild:tr('保留旧记录并重新组队')}[confirm.action]}
      cancel={()=>ask(undefined)} label={{start:tr('确认并启动'),choose:tr('开始新任务'),remove:tr('移除总目标'),rebuild:tr('重新组队并恢复协作')}[confirm.action]} disabled={busy||stale||confirm.action==='choose'&&!goal.trim()}
      accept={()=>void update(confirm.action,confirm.node)}>
      {stale&&<p role="alert" className="st-error">{tr('方案有更新，请返回核对最新分组、输入和回合上限。')}</p>}
      {confirm.action==='remove'?<p>{tr('后续联动会停止。已创建的协作空间会单独保留，正在进行的任务继续执行。')}</p>:confirm.action==='choose'?<>
        <p>{tr('只复制 {0} 的文件 v{1}。其他方案保留，未结束的方案继续执行。新任务最多 {2} 个回合。',confirm.node?.node,confirm.node?.revision,p.options.maxTurns)}</p>
        <label>{tr('后续目标')}<textarea rows={3} value={goal} maxLength={12000} onChange={e=>set(e.target.value)}/></label>
      </>:<>
        <p>{compare?tr('每个方案使用相同的输入，单独调用模型。'):tr('各组按列出的先后顺序启动，只能接收明确列出的前置文件。')}</p>
        <p>{p.team.map(m=>providers[m.provider]+' · '+(m.model||tr('默认'))).join(' / ')}{tr(' · 每组最多 {0} 个回合',p.options.maxTurns)}</p>
        <b>{tr('本次最多新增 ')}{p.nodes.filter(n=>!n.room).length+(confirm.action==='rebuild'?1:0)}{tr(' 组')}</b>
      </>}{problem}
    </Confirm>}
  </>
}
