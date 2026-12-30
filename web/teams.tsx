import {tr} from './i18n.ts'
import {useState} from 'react'
import {Bookmark,ChevronDown,Star,UsersRound} from 'lucide-react'
import type {Info,TeamPreset,TeamSetup} from '../shared/types.ts'
import {leaderOf} from '../shared/types.ts'
import {effortLabel} from '../shared/models.ts'

export type SaveTeam=(action:Record<string,unknown>)=>Promise<string>
interface Props {
  info:Info
  draft:TeamSetup
  use?:(value:TeamPreset)=>void
  save:SaveTeam
  source?:string
}
export function TeamShelf({info,draft,use:apply,save,source}:Props){
  const [mode,setMode]=useState<''|'save'|'remove'|'change'>('')
  const [name,type]=useState('')
  const [id,pick]=useState('')
  const [pending,confirm]=useState<TeamPreset>()
  const [busy,lock]=useState(false)
  const [notice,say]=useState('')
  const list=info.presets
  if(!list)return null
  const selected=id?list.find(p=>p.id===id):list[0]
  const reset=()=>{setMode('');type('');confirm(undefined);say('')}
  const select=(value:string)=>{reset();pick(value)}
  const act=async(data:Record<string,unknown>,message:string)=>{
    if(busy)return
    lock(true);say('')
    try{
      const changed=await save(data)
      reset()
      pick(data.op==='remove'?'':changed)
      say(message)
    }catch(e){say(e instanceof Error?e.message:tr('保存失败，请重试。'))}
    finally{lock(false)}
  }
  async function submit(){
    if(mode==='remove'&&pending){
      await act({op:'remove',id:pending.id,rev:pending.rev},tr('已移除常用团队，已有协作空间不受影响。'))
    }else if(mode==='save'||mode==='change'&&pending){
      if(!name.trim())return
      await act({op:'save',name,...draft,id:pending?.id,rev:pending?.rev},mode==='change'?tr('团队设置已更新。'):tr('已保存，其他设备也可以使用。'))
    }
  }
  return <details className="team-shelf">
    <summary><Bookmark size={15}/><b>{tr('常用团队')}</b><span className="count">{list.length}</span><small className="cut">{source?tr('已应用 · {0}',source):list.length?tr('跨设备复用'):tr('保存当前设置')}</small><ChevronDown size={14}/></summary>
    <div>
      <p className="hint">{tr('保存智能体、模型、思考强度、分工和运行设置。新协作空间会开启独立会话，不带入当前任务、文件或聊天记录。')}</p>
      {!!list.length&&<label>{tr('选择常用团队')}<select aria-label={tr('选择常用团队')} value={selected?.id??''} disabled={busy} onChange={e=>select(e.target.value)}>
        {!selected&&<option value="">{tr('请选择团队')}</option>}
        {list.map(p=><option key={p.id} value={p.id}>{tr('{0}{1} · {2} 个智能体',p.preferred?tr('默认 · '):'',p.name,p.team.length)}</option>)}
      </select></label>}
      {selected&&<>
        <div className="saved-members">{selected.team.map(m=><p key={m.id}>
          <b>{leaderOf(selected).id===m.id?tr('负责人 · '):''}{m.name}</b>
          <span>{m.model||tr('{0} 默认',m.provider)} · {effortLabel(m.effort)}</span>
        </p>)}</div>
        {!mode&&<div className="flex wrap">
          {apply&&<button type="button" className="outline" disabled={busy} onClick={()=>{apply(selected);say(tr('已载入分工和设置，目标和资料保持不变。'))}}><UsersRound size={14}/>{tr('使用这个团队')}</button>}
          <button type="button" className="textbtn" disabled={busy} onClick={()=>void act({op:'default',id:selected.id,rev:selected.rev,value:!selected.preferred},selected.preferred?tr('新协作空间会使用初始设置。'):tr('新建协作空间时会自动载入这个团队。'))}>
            <Star size={14}/>{selected.preferred?tr('取消默认'):tr('设为默认')}</button>
          <button type="button" className="textbtn" disabled={busy} onClick={()=>{reset();setMode('change');confirm(selected);type(selected.name)}}>{tr('更新')}</button>
          <button type="button" className="textbtn danger" disabled={busy} onClick={()=>{reset();setMode('remove');confirm(selected)}}>{tr('移除')}</button>
        </div>}
      </>}
      {!mode?<button type="button" className="textbtn" disabled={busy} onClick={()=>{reset();setMode('save')}}><Bookmark size={14}/>{tr('保存当前团队')}</button>:<>
        {mode==='remove'?<p>{tr('移除常用团队“{0}”？已有协作空间会保留。',pending?.name)}</p>:
          <label>{mode==='change'?tr('用当前分工覆盖“{0}”',pending?.name):tr('团队名称')}<input maxLength={42} aria-label={tr('常用团队名称')} placeholder={tr('例如 产品开发与审查')} value={name} onChange={e=>type(e.target.value)} onKeyDown={e=>{
            if(e.key==='Enter'){e.preventDefault();if(!e.nativeEvent.isComposing)void submit()}
          }}/></label>}
        <div className="flex">
          <button type="button" className="outline" onClick={reset} disabled={busy}>{tr('取消操作')}</button>
          <button type="button" className={'primary'+(mode==='remove'?' danger':'')} disabled={busy||mode!=='remove'&&!name.trim()} onClick={()=>void submit()}>
            {mode==='remove'?tr('确认移除'):mode==='change'?tr('确认更新'):tr('保存团队')}</button>
        </div>
      </>}
      {notice&&<p role="status" className="shelf-notice">{notice}</p>}
    </div>
  </details>
}
