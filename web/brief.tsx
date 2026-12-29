import {useState} from 'react'
import {Check,FolderOpen,Settings2} from 'lucide-react'
import type {Info,Member,Provider,Summary} from '../shared/types.ts'
import {availableTeam,providerIds,providers,defaults} from '../shared/types.ts'
import {sessions} from '../shared/assistant.ts'
import type {AssistantModel} from '../shared/assistant.ts'
import {selectionError} from '../shared/models.ts'
import {Modal} from './ui.tsx'
import {ModelFields,RefreshModels} from './models.tsx'

export interface Brief {
  team:string
  count:number
  space:string
  name:string
  model?:AssistantModel
  confirm?:boolean
  structure?:'compare'|'project'
}
export const initialBrief:Brief={team:'default',count:2,space:'',name:''}

export function spaceOptions(rooms:Summary[]){
  return [...new Map(rooms.flatMap(r=>r.space?[[r.space.id,r.space] as const]:[])).values()]
}
const base=(info:Info,brief:Brief)=>{
  const saved=info.presets?.find(p=>brief.team==='default'?p.preferred:p.id===brief.team)
  const solo=providerIds.find(p=>p===brief.team)
  const actors=saved?.team??availableTeam(info.cli)
  const lead=saved?.team.find(m=>m.id===saved.leader)
  const planner=brief.model??lead??(solo?{provider:solo,model:''}:actors[0])
  const label=saved?.name??(solo?providers[solo].replace(' CLI','')+' × '+brief.count:'自动组队')
  return {saved,solo,actors,planner,label}
}
export function prepareManual(info:Info,b:Brief){
  const {saved,solo,actors}=base(info,b)
  const team=solo?sessions(Array<Provider>(b.count).fill(solo)):actors
  const options={...defaults,...saved?.options,...(b.confirm===undefined?{}:{askPlan:b.confirm})}
  return {name:saved?.name,team,options,leader:saved?.leader??team[0].id,
    space:b.space==='new'?undefined:b.space||undefined,spaceName:b.space==='new'?b.name.trim():undefined}
}
export type ManualSetup=ReturnType<typeof prepareManual>
export function briefRevisions(info:Info,b:Brief){
  const {saved,solo}=base(info,b)
  return {presetRev:saved?.rev,presetId:saved?.id,profileRev:info.assistantProfile?.rev,
    invalid:!saved&&!solo&&!['auto','default'].includes(b.team)}
}
export function submission(info:Info,b:Brief){
  const {saved,solo}=base(info,b)
  if(!saved&&!solo&&!['auto','default'].includes(b.team))throw new Error('已选择的常用团队已移除，请重新选择。')
  return {structure:b.structure,preset:b.team==='auto'?'':b.team==='default'?undefined:saved?.id,presetRev:saved?.rev,
    provider:solo,count:solo?b.count:undefined,profileRev:info.assistantProfile?.rev,
    space:b.space==='new'?undefined:b.space||undefined,spaceName:b.space==='new'?b.name.trim():undefined,
    options:b.confirm===undefined?undefined:{askPlan:b.confirm}}
}
export function briefLabel(info:Info,b:Brief){return base(info,b).label}
export type SaveProfile=(rev:number,model?:AssistantModel)=>Promise<void>
export function Settings({initial,info,rooms,close,apply,manual,refresh,saveProfile}:{initial:Brief;info:Info;rooms:Summary[];
  close:()=>void;apply:(b:Brief,rev?:number)=>void;saveProfile:SaveProfile;manual:(b:ManualSetup)=>void;refresh:()=>Promise<void>}){
  const [profile]=useState(info.assistantProfile??{rev:0})
  const [b,set]=useState({...initial,model:profile.model})
  const [saving,lock]=useState(false)
  const [error,fail]=useState('')
  const changed=profile.model?.provider!==b.model?.provider||profile.model?.model!==b.model?.model||profile.model?.effort!==b.model?.effort
  async function commit(){
    if(invalid||saving)return
    lock(true);fail('')
    try{
      if(changed)await saveProfile(profile.rev,b.model)
      apply({...b,model:undefined},changed?profile.rev+1:info.assistantProfile?.rev)
    }catch(e){fail(e instanceof Error?e.message:'保存失败，请重试。')}
    finally{lock(false)}
  }
  const patch=(v:Partial<Brief>)=>set(old=>({...old,...v}))
  const spaces=spaceOptions(rooms)
  const {saved,solo,actors,planner}=base(info,b)
  const invalid=!!(b.space==='new'&&!b.name.trim())||!!selectionError(planner,info.cli[planner.provider])||
    !!(b.model&&!info.cli[b.model.provider].signedIn)||(!['default','auto'].includes(b.team)&&!solo&&!saved)
  const member:Member={...planner,id:'assistant',name:'主 Bot',role:'个人助理'}
  const update=({provider,model,effort}:Member)=>patch({model:{provider,model,effort}})
  const names=solo?providers[solo]+' · '+b.count+' 个独立会话':saved?actors.map(m=>m.name).join('、'):[...new Set(actors.map(m=>providers[m.provider]))].join('、')+' · 自动选 2–4 个会话'
  return <Modal title="协作设置" close={close}><form className="brief-form" onSubmit={e=>{e.preventDefault();void commit()}}>
    {!!info.studio&&<label>任务组织<select value={b.structure??''} onChange={e=>patch({structure:e.target.value?e.target.value as Brief['structure']:undefined})}>
      <option value="">自动处理</option><option value="project">多协作室 · 前后衔接</option><option value="compare">对比方案 · 同一起点</option>
    </select></label>}
    {b.structure&&<p className="hint">主 Bot 先出草案，你可以修改验收标准和每组收到的文件。确认后才建组。</p>}
    <label>协作团队<select value={b.team} onChange={e=>patch({team:e.target.value,confirm:undefined})}>
      <option value="default">{info.presets?.some(p=>p.preferred)?'沿用默认团队':'自动组队'}</option>
      {info.presets?.some(p=>p.preferred)&&<option value="auto">自动组队</option>}
      {providerIds.map(p=><option key={p} value={p} disabled={!info.cli[p]?.signedIn}>仅用 {providers[p]}{!info.cli[p]?.signedIn?' · 未接入':''}</option>)}
      {info.presets?.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
    </select></label>
    {solo&&<label>会话数量<select value={b.count} onChange={e=>patch({count:Number(e.target.value)})}>
      {[2,3,4,5,6].map(n=><option key={n} value={n}>{n} 个独立会话</option>)}
    </select></label>}
    <div className="brief-note"><span>{names}</span>
      {!b.structure&&<button type="button" className="textbtn" disabled={saving||!!(b.space==='new'&&!b.name.trim())} onClick={()=>manual(prepareManual(info,b))}><Settings2 size={16}/>逐个配置成员</button>}</div>
    <label>工作空间<select value={b.space} onChange={e=>patch({space:e.target.value})}>
      <option value="">按任务自动新建</option><option value="new">自己命名新空间</option>
      {spaces.map(s=><option key={s.id} value={s.id}>{s.name} · {s.id.slice(0,6)}</option>)}
    </select></label>
    {b.space==='new'&&<label>新空间名称<input value={b.name} required maxLength={60} onChange={e=>patch({name:e.target.value})}/></label>}
    {b.space&&b.space!=='new'&&<small><FolderOpen size={16}/>只复用空间，每个协作室的目录、文件和会话彼此独立。</small>}
    <label className="check"><input role="switch" type="checkbox" checked={b.confirm??saved?.options.askPlan??false} onChange={e=>patch({confirm:e.target.checked})}/>分工完成后等我确认</label>
    <details><summary>主 Bot 模型 · {providers[planner.provider]}</summary>
      <div className="brief-selection">
        <div className="flex between"><strong>个人助理</strong><RefreshModels refresh={refresh}/></div>
        <label>接收需求的引擎<select value={b.model?.provider??''} onChange={e=>patch({model:e.target.value?{provider:e.target.value as Provider,model:''}:undefined})}>
          <option value="">跟随团队</option>
          {providerIds.map(p=><option value={p} key={p} disabled={!info.cli[p]?.signedIn}>{providers[p]}</option>)}
        </select></label>
        <ModelFields key={planner.provider} member={member} edit={update} info={info}/>
        <small>仅主 Bot 的模型和思考强度会保存在此主机，所有控制设备同步。选择「跟随团队」可恢复自动选择。</small>
        <small>新需求通常使用一个接待回合。接待会话单独运行，不读取其他协作室的文件。</small>
      </div>
    </details>
    {error&&<p role="alert" className="bot-error">{error}</p>}
    <footer><span className="hint">{changed?'主 Bot 选择将同步到其他设备':'仅影响接下来的新需求'}</span><button disabled={invalid||saving} className="primary"><Check size={16}/>{saving?'保存中':'应用'}</button></footer>
  </form></Modal>
}
