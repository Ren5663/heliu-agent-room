import {tr} from './i18n.ts'
import {useState} from 'react'
import {BrainCircuit,Cpu,RefreshCw,InfoIcon} from 'lucide-react'
import {adaptiveLevels,effortLabel,locateModel,selectionError} from '../shared/models.ts'
import type {Info,Member,Thinking} from '../shared/types.ts'

export interface ModelProps {
  info:Info
  refreshModels:()=>Promise<void>
}
export function RefreshModels({refresh}:{refresh:()=>Promise<void>}){
  const [busy,set]=useState(false)
  return <button type="button" className="textbtn refresh-models" disabled={busy}
    title={tr('通过所选主机的 CLI 重新读取模型列表，不会调用模型生成内容')}
    onClick={async()=>{set(true);try{await refresh()}finally{set(false)}}}>
    <RefreshCw className={busy?'spin':''} size={13}/>{busy?tr('正在读取…'):tr('刷新模型')}</button>
}
type Props={info:Info;member:Member;edit:(next:Member)=>void}
export function ModelFields({info,member:m,edit}:Props){
  const capability=info.cli[m.provider]
  const catalog=capability.models
  const current=locateModel(m,capability)
  const [manual,setManual]=useState(false)
  const entry=manual||!!m.model&&!current.choice
  const problem=selectionError(m,capability)
  const selected=entry?'!manual':current.choice?.id??''
  const adjustable=current.choice?.levels??[]
  const adaptive=adaptiveLevels(current.choice)
  const effort=m.effort||current.variant||''
  const change=(value:string)=>{
    setManual(value==='!manual')
    const model=value==='!manual'?'':value
    const next={...m,model,effort:model?m.effort:'' as const}
    if(selectionError(next,capability))next.effort=''
    edit(next)
  }
  const setEffort=(selected:Thinking)=>edit({...m,model:current.choice?.id??m.model,effort:selected})
  const disabled=!adjustable.length
  const placeholder=!m.model?tr('请先选择模型'):current.choice&&!adjustable.length?tr('固定强度'):!current.choice?tr('跟随 CLI'):current.choice.defaultEffort?tr('默认 · {0}',current.choice.defaultEffort):tr('跟随默认')
  return <div className="model-fields">
    <div className="model-pair">
      <label><span><Cpu size={13}/>{tr('模型')}</span>
        <select aria-label={m.id==='assistant'?tr('助理使用的模型'):tr('{0} 的模型',m.name)} value={selected} title={m.model||tr('跟随 CLI 默认模型')} onChange={e=>change(e.target.value)}>
          <option value="">{tr('跟随 CLI')}</option>
          {catalog?.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}
          <option value="!manual">{tr('手动输入模型标识…')}</option>
        </select>
      </label>
      <label><span><BrainCircuit size={13}/>{tr('思考强度')}</span>
        <select aria-label={m.id==='assistant'?tr('助理的思考强度'):tr('{0} 的思考强度',m.name)} value={effort} disabled={disabled&&!effort}
          onChange={e=>setEffort(e.target.value as Thinking)}>
          <option value="">{placeholder}</option>
          {adaptive.length>=2&&<option value="auto">{tr('按阶段调整')}</option>}
          {adjustable.map(e=><option key={e} value={e}>{effortLabel(e)}</option>)}
          {problem&&effort&&<option disabled value={effort}>{tr('{0} · 不可用',effortLabel(effort))}</option>}
        </select>
      </label>
    </div>
    {entry&&<label className="model-manual">{tr('模型标识')}<input maxLength={96} autoCapitalize="off" spellCheck="false" autoComplete="off"
      placeholder={tr('输入完整的 CLI 模型标识')} aria-label={m.id==='assistant'?tr('助理的模型标识'):tr('{0} 的模型标识',m.name)} value={m.model} onChange={e=>edit({...m,model:e.target.value,effort:''})}/></label>}
    {problem?<p role="alert" className="model-invalid">{problem}</p>:
      capability.catalogNote?<p className="muted">{capability.catalogNote}</p>:
      entry&&!current.choice?<p className="muted">{tr('手动输入的标识由 CLI 验证。列表之外的模型使用默认思考强度。')}</p>:
      effort==='auto'?<p className="model-auto"><InfoIcon size={13}/>{tr('答疑用低档，常规任务用中档，核心开发、复核和修改优先用高档。最高用 {0}。',adaptive.at(-1))}</p>:
      ['xhigh','max','ultra','persistent'].includes(effort)?<p className="effort-warning">{tr('思考强度越高，耗时和额度消耗可能越多。每个回合仍受超时限制。')}</p>:null}
  </div>
}
