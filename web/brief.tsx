import {tr} from './i18n.ts'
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
  const label=saved?.name??(solo?providers[solo].replace(' CLI','')+' × '+brief.count:tr('自动组队'))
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
  if(!saved&&!solo&&!['auto','default'].includes(b.team))throw new Error(tr('所选团队已被移除，请重新选择。'))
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
    }catch(e){fail(e instanceof Error?e.message:tr('保存失败，请重试。'))}
    finally{lock(false)}
  }
  const patch=(v:Partial<Brief>)=>set(old=>({...old,...v}))
  const spaces=spaceOptions(rooms)
  const {saved,solo,actors,planner}=base(info,b)
  const invalid=!!(b.space==='new'&&!b.name.trim())||!!selectionError(planner,info.cli[planner.provider])||
    !!(b.model&&!info.cli[b.model.provider].signedIn)||(!['default','auto'].includes(b.team)&&!solo&&!saved)
  const member:Member={...planner,id:'assistant',name:tr('你的助理'),role:tr('你的助理')}
  const update=({provider,model,effort}:Member)=>patch({model:{provider,model,effort}})
  const names=solo?tr('{0} · {1} 个独立会话',providers[solo],b.count):saved?actors.map(m=>m.name).join(tr('、')):tr('{0} · 自动选择 2–4 个会话',[...new Set(actors.map(m=>providers[m.provider]))].join(tr('、')))
  return <Modal title={tr('协作设置')} close={close}><form className="brief-form" onSubmit={e=>{e.preventDefault();void commit()}}>
    {!!info.studio&&<label>{tr('任务安排')}<select value={b.structure??''} onChange={e=>patch({structure:e.target.value?e.target.value as Brief['structure']:undefined})}>
      <option value="">{tr('自动安排')}</option><option value="project">{tr('多个协作空间 · 分阶段完成')}</option><option value="compare">{tr('对比方案 · 从相同条件出发')}</option>
    </select></label>}
    {b.structure&&<p className="hint">{tr('你的助理会先起草方案。你可以修改验收标准和各组收到的文件，确认后再创建协作空间。')}</p>}
    <label>{tr('协作团队')}<select value={b.team} onChange={e=>patch({team:e.target.value,confirm:undefined})}>
      <option value="default">{info.presets?.some(p=>p.preferred)?tr('沿用默认团队'):tr('自动组队')}</option>
      {info.presets?.some(p=>p.preferred)&&<option value="auto">{tr('自动组队')}</option>}
      {providerIds.map(p=><option key={p} value={p} disabled={!info.cli[p]?.signedIn}>{tr('仅用 {0}{1}',providers[p],!info.cli[p]?.signedIn?tr(' · 未连接'):'')}</option>)}
      {info.presets?.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
    </select></label>
    {solo&&<label>{tr('会话数量')}<select value={b.count} onChange={e=>patch({count:Number(e.target.value)})}>
      {[2,3,4,5,6].map(n=><option key={n} value={n}>{tr('{0} 个独立会话',n)}</option>)}
    </select></label>}
    <div className="brief-note"><span>{names}</span>
      {!b.structure&&<button type="button" className="textbtn" disabled={saving||!!(b.space==='new'&&!b.name.trim())} onClick={()=>manual(prepareManual(info,b))}><Settings2 size={16}/>{tr('逐个设置智能体')}</button>}</div>
    <label>{tr('项目')}<select value={b.space} onChange={e=>patch({space:e.target.value})}>
      <option value="">{tr('按任务自动新建项目')}</option><option value="new">{tr('为新项目命名')}</option>
      {spaces.map(s=><option key={s.id} value={s.id}>{s.name} · {s.id.slice(0,6)}</option>)}
    </select></label>
    {b.space==='new'&&<label>{tr('新项目名称')}<input value={b.name} required maxLength={60} onChange={e=>patch({name:e.target.value})}/></label>}
    {b.space&&b.space!=='new'&&<small><FolderOpen size={16}/>{tr('同一项目里的协作空间各自使用独立的目录、文件和会话。')}</small>}
    <label className="check"><input role="switch" type="checkbox" checked={b.confirm??saved?.options.askPlan??false} onChange={e=>patch({confirm:e.target.checked})}/>{tr('分工后等我确认')}</label>
    <details><summary>{tr('助理模型 · {0}',providers[planner.provider])}</summary>
      <div className="brief-selection">
        <div className="flex between"><strong>{tr('你的助理')}</strong><RefreshModels refresh={refresh}/></div>
        <label>{tr('助理使用的智能体')}<select value={b.model?.provider??''} onChange={e=>patch({model:e.target.value?{provider:e.target.value as Provider,model:''}:undefined})}>
          <option value="">{tr('跟随团队')}</option>
          {providerIds.map(p=><option value={p} key={p} disabled={!info.cli[p]?.signedIn}>{providers[p]}</option>)}
        </select></label>
        <ModelFields key={planner.provider} member={member} edit={update} info={info}/>
        <small>{tr('助理的模型和思考强度保存在这台主机上，与所有可控制它的设备同步。选择“跟随团队”可恢复自动选择。')}</small>
        <small>{tr('你的助理通常用一个回合分析新需求。这个会话独立运行，不读取其他协作空间的文件。')}</small>
      </div>
    </details>
    {error&&<p role="alert" className="bot-error">{error}</p>}
    <footer><span className="hint">{changed?tr('助理设置会同步到其他设备'):tr('只影响新需求')}</span><button disabled={invalid||saving} className="primary"><Check size={16}/>{saving?tr('保存中'):tr('应用')}</button></footer>
  </form></Modal>
}
