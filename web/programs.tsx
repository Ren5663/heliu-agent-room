import {useState} from 'react'
import {ArrowDown,ArrowRight,ChevronRight,Copy,FolderKanban,GitCompareArrows,Pause,Play,Plus,Trash2} from 'lucide-react'
import type {Program,ProgramView,ProgramItem,StageReport,Structure,Stage,Checkpoint} from '../shared/studio.ts'
import type {Room} from '../shared/types.ts'
import {states,providers,checkNames} from '../shared/types.ts'
import {methods,proofs} from '../shared/journal.ts'
import {spaceOptions} from './brief.tsx'
import type {Panel} from './panel.tsx'
import {Confirm,Files,Nothing,PickRoom,useAction,useLoad,usePanel,useRoom} from './panel.tsx'
import {Content} from './ui.tsx'
import {desk,save} from './api.ts'
import {stamp} from './format.ts'
const statuses={active:'联动中',complete:'已核对',draft:'待确认',paused:'暂停派工',error:'派工中断',chosen:'已选定'}
const choices={project:'拆分总目标',compare:'对比方案'}
const line=(v:string)=>v.split('\n').map(s=>s.trim()).filter(Boolean)
const print=(c:Checkpoint[])=>c.map(x=>methods[x.method]+' | '+x.body).join('\n')
function checklist(value:string):Checkpoint[]{
  return line(value).map(body=>{
    const tag=(Object.keys(methods) as Checkpoint['method'][]).find(k=>body.startsWith(methods[k]+' | '))
    return {method:tag??(/自动测试|单元测试|用例/.test(body)?'test':'review'),body:tag?body.slice(methods[tag].length+3).trim():body}
  })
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
    <p className="st-hint">在主 Bot 的协作设置里选择多协作室或方案对比，发出目标后由助理起草，也可以自己编排。</p>
    <div className="st-actions">
      <button className="textbtn" onClick={()=>open({page:'outline',mode:'project',room:p.room})}><FolderKanban size={16}/>拆分总目标</button>
      <button className="outline" onClick={()=>open({page:'outline',mode:'compare',room:p.room})}><GitCompareArrows size={16}/>对比方案</button>
      <button className="primary" onClick={bot}>去主 Bot<ArrowRight size={15}/></button>
    </div>
    {status}
    {data&&!data.length&&<Nothing>多室项目可以等待前一组交付，再把指定版本的文件交给下一组。方案对比固定相同的输入和验收要求。</Nothing>}
    {data?.map(v=><button type="button" key={v.id} className="st-open" onClick={()=>open({page:'program',id:v.id})}>
      {v.mode==='compare'?<GitCompareArrows size={18}/>:<FolderKanban size={18}/>}
      <span><b>{v.title}</b><small>{v.status==='active'&&!v.permitted?'需重新授权':statuses[v.status]} · {v.done}/{v.total} {v.mode==='compare'?'个方案可选':'项要求'} · {stamp(v.at)}</small></span><ChevronRight size={16}/></button>)}
  </>
}
function Checks({value,edit}:{value:string;edit:(s:string)=>void}){
  return <label>验收要求 · 每行一项
    <textarea rows={3} value={value} maxLength={7500} onChange={e=>edit(e.target.value)} placeholder={'填写能核对的结果\n人工实测 | 写明必须由人核对的条件'}/>
    <small>可在开头写「程序测试 | 」「人工实测 | 」或「范围约束 | 」，默认独立复核。</small>
  </label>
}
function StageForm({value,index,previous,update,mode,files}:{value:FormStage;index:number;previous:FormStage[];update:(s:Partial<FormStage>)=>void;mode:Structure;files:string[]}){
  const compare=mode==='compare'
  return <section className="st-row">
    <h3>P{index+1} · {compare?'独立方案':'协作室'}</h3>
    <label>名称<input required maxLength={72} value={value.title} onChange={e=>update({title:e.target.value})}/></label>
    <label>{compare?'实现路线':'本组目标和交付路径'}<textarea rows={3} required maxLength={6000} value={value.goal} onChange={e=>update({goal:e.target.value})}
      placeholder={compare?'明确本方案的技术路线和限制':'这一组将收到此处的要求，请写明禁区与交付路径'}/></label>
    {!compare&&<>
      <Checks value={value.checklist} edit={v=>update({checklist:v})}/>
      {!!files.length&&<details><summary>给本组的输入文件 · {value.shared.length} / {files.length}</summary>
        <div className="st-checks">{files.map(f=><label key={f}><input type="checkbox" checked={value.shared.includes(f)} onChange={e=>update({shared:e.target.checked?[...value.shared,f]:value.shared.filter(p=>p!==f)})}/>{f}</label>)}</div>
      </details>}
      {!!index&&<><b>前置协作室</b><small>未勾选时独立启动。勾选后等待该组验收完成。</small>
        {previous.map((p,i)=>{
          const from='P'+(i+1),edge=value.inputs.find(v=>v.from===from)
          const other=value.inputs.filter(v=>v.from!==from)
          return <div key={i} className="st-stack">
            <label className="st-consent"><input type="checkbox" checked={!!edge} onChange={e=>update({inputs:e.target.checked?[...other,{from,paths:[]}]:other})}/>{from} · {p.title||'未命名'}</label>
            {edge&&<label>从 {from} 接收哪些文件<textarea rows={2} value={edge.paths.join('\n')} onChange={e=>update({inputs:[...other,{from,paths:e.target.value.split('\n')}]})} placeholder="每行一个精确相对路径，留空只等待，不取文件"/></label>}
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
  return <>{status}<small>第 {r.cycle} 期 · 文件 v{r.fileRevision}</small>
    {value&&!valid&&<p className="st-error">文件版本变化，请重新选择。</p>}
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
    <label>名称<input required value={title} maxLength={60} onChange={e=>name(e.target.value)}/></label>
    <label>总目标<textarea rows={3} required maxLength={9000} value={goal} onChange={e=>aim(e.target.value)}/></label>
    {!p&&<>
      <label>团队<select value={preset} onChange={e=>team(e.target.value)}><option value="">使用默认团队</option>
        {providerIdsFor(info.cli).map(v=><option key={v} value={v}>{providers[v]} × 2</option>)}
        {info.presets?.map(v=><option key={v.id} value={v.id}>{v.name}</option>)}</select></label>
      <label>工作空间<select value={space} onChange={e=>choose(e.target.value)}><option value="">新建独立空间</option>{available.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <PickRoom value={base} set={v=>{pick(v);attach(undefined)}} label="可选 · 沿用交付版本" complete/>
      {base&&<ChooseSource id={base} value={source} set={attach}/>}
    </>}
    <label>每组回合上限<input type="number" min={6} max={240} value={budget} required onChange={e=>limit(+e.target.value)}/></label>
    {compare?<><p className="st-hint">所有方案收到同一总目标、同一批文件和同一张验收表。每种路线由独立会话完成。</p>
      <Checks value={list} edit={checks}/></>:<p className="st-hint">总目标供你追踪进度。各组只收到本组目标、验收条件、适用约定和指定文件。请把共同限制写到每组。</p>}
    {layers.map((v,i)=><StageForm key={i} index={i} previous={layers.slice(0,i)} mode={mode} value={v} files={files} update={patch=>arrange(layers.map((n,j)=>i===j?{...n,...patch}:n))}/>)}
    <div className="st-actions">
      {layers.length>2&&<button className="textbtn" type="button" onClick={()=>arrange(layers.slice(0,-1))}>移除最后一组</button>}
      {layers.length<(compare?4:8)&&<button type="button" className="outline" onClick={()=>arrange([...layers,stage()])}><Plus size={15}/>再加一组</button>}
    </div>
    {conflict&&<p role="alert" className="st-error">其他设备已经修改这份草案。请复制要保留的文字，返回后重新打开。</p>}
    {problem}
    <div className="st-actions"><span className="grow st-hint">共 {layers.length} 组，初始上限 {budget*layers.length} 回合</span>
      <button className="primary" disabled={busy||conflict||!valid||compare&&layers.length>4}>保存草案</button></div>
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
  return <div className="st-table" tabIndex={0} role="region" aria-label="各方案的验收结果">
    <table><thead><tr><th>同一基线</th>{p.nodes.map(n=><th key={n.id}>{n.title}</th>)}</tr></thead>
    <tbody>
      <tr><th>状态</th>{results.map(s=><td key={s.node}>{s.status?states[s.status]:'待启动'}</td>)}</tr>
      {p.checklist.map((c,i)=><tr key={i}><th>{c.body}</th>{results.map(s=><td key={s.node}>{proofs[s.criteria[i]?.state??'open']}</td>)}</tr>)}
      <tr><th>版本测试</th>{results.map(s=><td key={s.node}>{s.tests?s.tests+' 项'+(s.verified?'通过':'待核对'):'未实测'}</td>)}</tr>
      <tr><th>回合用量</th>{results.map(s=><td key={s.node}>{s.turns} / {s.budget??p.options.maxTurns}{s.budget&&s.budget!==p.options.maxTurns?'（已调整）':''}</td>)}</tr>
      <tr><th>变更文件</th>{results.map(s=><td key={s.node}>{s.changes} 份</td>)}</tr>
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
    <p className="st-hint">{p.team.map(m=>m.name+(m.id===p.leader?'（Leader）':'')+(m.model?' · '+m.model:'')).join(' / ')}<br/>
      每组最多 {p.options.maxTurns} 回合 · {checkNames[p.options.check]} · {p.nodes.length} 组</p>
    {p.issue&&<p role="alert" className="st-error">{p.issue}</p>}
    {!!files.length&&<details><summary>锁定输入 · {files.length} 份{p.source?' · 第 '+p.source.cycle+' 期 v'+p.source.revision:''}</summary>
      {files.map(([f,h])=><p key={f}>{f} · {h.slice(0,10)}</p>)}</details>}
    {compare?<Matrix program={p} results={data.results}/>:<>
      <div className="st-progress"><progress max={data.total||1} value={data.done}/><span>{data.done} / {data.total} 项验收</span></div>
      <small>相同要求及方法只计一次，涉及多组时要全部通过。</small>
    </>}
    {p.nodes.map((n,i)=>{
      const result=data.results[i]
      return <article key={n.id} className="st-row">
        <div className="flex wrap"><h3 className="grow">{n.id} · {n.title}</h3><span className="st-status">{result.status?states[result.status]:'未启动'}</span></div>
        {n.inputs.map(v=><div key={v.from} className="flex"><ArrowDown size={16}/><span>等待 {v.from} · {v.paths.join('、')||'不接收文件'}</span></div>)}
        <Content text={n.goal} max={440}/>
        {!compare&&<><details open={p.status==='draft'}><summary>交付范围 · {n.shared.length} 份输入 · {n.checklist.length} 条验收</summary>
          {n.shared.length>0&&<p>{n.shared.join('、')}</p>}
          {result.criteria.map((c,j)=><p key={j}>{c.body} · {methods[c.method]} · {proofs[c.state]}</p>)}
          {n.sources?.map(pin=><p key={pin.from}>来自 {pin.from} · 第 {pin.cycle} 期 v{pin.revision} · {Object.entries(pin.files).map(([f,sha])=>f+' '+sha.slice(0,10)).join('、')}</p>)}
        </details></>}
        {result.historical&&<p className="st-advice">对比锁定第 {result.cycle} 期交付的版本 v{result.revision}。原群有新任务，选用时只带走锁定版本的文件。</p>}
        {result.waiting&&<p className={n.stale?'st-error':'st-hint'}>{result.waiting}</p>}
        {!!n.history?.length&&<details><summary>保留的原记录</summary>{n.history.map(r=><button key={r} type="button" className="textbtn" onClick={()=>ctx.go(r)}>{r.slice(0,8)}</button>)}</details>}
        {n.room&&<div className="flex wrap">
          <button type="button" className="textbtn" onClick={()=>ctx.go(n.room!)}>打开协作室<ArrowRight size={15}/></button>
          <button type="button" className="textbtn" onClick={()=>ctx.open({page:'evidence',room:n.room,cycle:result.historical?result.cycle:undefined})}>{result.pending?'待验证 '+result.pending:'查看证据'}</button>
          {p.status!=='chosen'&&(n.stale||result.status==='cancelled')&&<button type="button" className="outline" onClick={()=>ask({rev:p.rev,action:'rebuild',node:result})}>重新建组</button>}
          {compare&&p.status!=='chosen'&&result.status==='finished'&&!result.pending&&<button type="button" className="outline" onClick={()=>ask({rev:p.rev,action:'choose',node:result})}><Copy size={15}/>沿用此方案</button>}
        </div>}
      </article>
    })}
    {problem}
    {p.winner&&<button type="button" className="outline" onClick={()=>ctx.go(p.winner!.next)}>已选 {p.nodes.find(n=>n.room===p.winner!.room)?.title} · 打开后续任务</button>}
    <div className="st-actions">
      <button className="textbtn danger" type="button" onClick={()=>ask({rev:p.rev,action:'remove'})}><Trash2 size={15}/>移除</button>
      {p.status==='draft'&&<button type="button" className="outline" onClick={()=>ctx.open({page:'outline',id:p.id})}>调整草案</button>}
      {ready?<button className="primary" disabled={busy} onClick={()=>ask({rev:p.rev,action:'start'})}><Play size={15}/>{p.status==='draft'?'确认方案':'恢复联动'}</button>:
      p.status==='active'&&<button className="outline" disabled={busy} onClick={()=>void update('pause')}><Pause size={15}/>暂停后续派工</button>}
    </div>
    {confirm&&<Confirm title={{start:'核对可用资料和预算',choose:'使用这份结果开始新任务',remove:'移除总目标？',rebuild:'保留旧记录并重新建组'}[confirm.action]}
      cancel={()=>ask(undefined)} label={{start:'确认并启动',choose:'开始新任务',remove:'移除总目标',rebuild:'重建并恢复联动'}[confirm.action]} disabled={busy||stale||confirm.action==='choose'&&!goal.trim()}
      accept={()=>void update(confirm.action,confirm.node)}>
      {stale&&<p role="alert" className="st-error">方案已更新，请返回核对最新分组、输入和预算。</p>}
      {confirm.action==='remove'?<p>将停止后续联动。已创建的协作室单独保留，正在进行的工作继续执行。</p>:confirm.action==='choose'?<>
        <p>仅复制 {confirm.node?.node} 的文件 v{confirm.node?.revision}。其他方案保留，未结束的方案继续执行。新任务最多 {p.options.maxTurns} 回合。</p>
        <label>后续目标<textarea rows={3} value={goal} maxLength={12000} onChange={e=>set(e.target.value)}/></label>
      </>:<>
        <p>{compare?'每个方案使用同一份输入，单独调用模型。':'各组按已列前置关系启动，只允许从上游接收明确列出的文件。'}</p>
        <p>{p.team.map(m=>providers[m.provider]+' · '+(m.model||'默认')).join(' / ')} · 每组上限 {p.options.maxTurns} 回合</p>
        <b>本次至多新增 {p.nodes.filter(n=>!n.room).length+(confirm.action==='rebuild'?1:0)} 组</b>
      </>}{problem}
    </Confirm>}
  </>
}
