import {effortNames} from './types.ts'
import type {Member,Effort,Thinking,ModelChoice,ModelRequest,Capability,Job,Room} from './types.ts'

export const levels=Object.keys(effortNames) as Effort[]
export const allowedModel=/^(?!sk-|hl1-|ghp_|github_pat_|.*:\/\/|.*\.\.)[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,95}$/i
export function isEffort(value:unknown):value is Effort {
  return typeof value==='string'&&Object.hasOwn(effortNames,value)
}
export function effortLabel(effort:Thinking|undefined){
  return !effort?'跟随默认':effort==='auto'?'按阶段调整':effortNames[effort]+' · '+effort
}
export function requestLabel(request:ModelRequest){
  return (request.model||'CLI 默认模型')+' · '+effortLabel(request.effort)+(request.adaptive?'（自动）':'')
}
const regular:Effort[]=['minimal','low','medium','high']
export function adaptiveLevels(choice?:ModelChoice) {
  return regular.filter(level=>choice?.levels.includes(level))
}
export function locateModel(agent:Pick<Member,'model'|'provider'>,capability?:Capability){
  const all=capability?.models??[]
  const exact=all.find(m=>m.id===agent.model)
  if(exact||agent.provider!=='antigravity')return {choice:exact}
  // Retain old rooms using a complete, variant-specific CLI identifier.
  for(const m of all){
    const variant=m.levels.find(l=>agent.model===m.id+'-'+l)
    if(variant)return {choice:m,variant}
  }
  return {}
}
export function selectionError(agent:Pick<Member,'model'|'effort'|'provider'>,capability?:Capability) {
  const {model,effort}=agent
  if(model&&!allowedModel.test(model))return '模型标识格式无效'
  if(!effort)return ''
  if(!model)return '请先选择具体模型，再设置思考强度'
  if(effort!=='auto'&&!isEffort(effort))return '不支持这种思考强度'
  const {choice,variant}=locateModel(agent,capability)
  if(!choice)return '目录中找不到此模型。请刷新目录或选择跟随默认强度'
  if(variant&&effort!==variant)return '完整模型标识已指定强度，请改用模型列表中的基础型号'
  if(effort==='auto'&&adaptiveLevels(choice).length<2)return '该模型没有足够的可调档位，请选固定强度'
  if(effort!=='auto'&&!choice.levels.includes(effort))return '该模型未提供 '+effort+' 档位，请重新选择'
  return ''
}

// Explicit settings always win. Adaptive mode deliberately avoids the highest
// tiers and never requests a level absent from the CLI's own catalog.
export function chooseRequest(room:Pick<Room,'repairs'>&{cards:Pick<Room['cards'][number],'id'|'category'|'rounds'|'feedback'>[]},job:Job,agent:Member,capability?:Capability):ModelRequest {
  const problem=selectionError(agent,capability)
  if(problem)throw new Error(agent.name+' · '+problem)
  const request:ModelRequest={model:agent.model,provider:agent.provider}
  if(!agent.effort)return request
  if(agent.effort!=='auto')return {...request,effort:agent.effort}
  const {choice}=locateModel(agent,capability)
  const available=adaptiveLevels(choice)
  const card=room.cards.find(c=>c.id===job.task)
  let target:Effort='medium',reason='常规协作'
  if(job.kind==='answer'||job.kind==='triage'){
    target='low';reason='答疑与接收补充'
  }
  if(['plan','audit','review'].includes(job.kind)){
    target='high';reason=job.kind==='plan'?'整合方案与依赖':'复核与验收'
  }
  if(job.kind==='work'&&card){
    if(card.category==='core'||card.category==='architecture'){
      target='high';reason='核心实现与架构'
    }
    if(card.rounds>0||card.feedback||room.repairs>0){
      target='high';reason='返工与修复'
    }
  }
  if(job.kind==='mediate'){target='high';reason='协调分歧与分工'}
  const rank=regular.indexOf(target)
  const effort=available.reduce((a,b)=>Math.abs(regular.indexOf(b)-rank)<Math.abs(regular.indexOf(a)-rank)?b:a)
  return {...request,adaptive:true,effort,reason}
}
