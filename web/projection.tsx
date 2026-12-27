import {useState} from 'react'
import {ChevronDown,GitPullRequestArrow,TriangleAlert} from 'lucide-react'
import {chooseRequest,selectionError,effortLabel} from '../shared/models.ts'
import {candidates,reviewer,planBudget} from '../shared/routing.ts'
import {skillNames,leaderOf,roles} from '../shared/types.ts'
import type {Info,Member,Role,Skill,TeamSetup} from '../shared/types.ts'
import {Avatar} from './ui.tsx'

const categories=Object.keys(skillNames) as Skill[]
export function Projection({setup,info,expanded=false}:{setup:TeamSetup;info:Info;expanded?:boolean}){
  const {options}=setup
  // The server assigns consecutive member IDs after any local reordering.
  const team=setup.team.map((m,i)=>({...m,id:'a'+(i+1)}))
  const lead=leaderOf({...setup,team})
  const [category,pick]=useState<Skill>('core')
  const [showTeam,set]=useState(false)
  const group=options.dispatch==='team'||(options.dispatch!=='single'&&showTeam)
  const owner=candidates(team,category).at(0)
  const peer=owner?reviewer(team,owner.id,category):undefined
  const numbers=planBudget(team.length,options)
  const expected=group?numbers.team:numbers.single
  const exceeds=expected>options.maxTurns
  const unstaffed=categories.filter(k=>!candidates(team,k).length)
  function step(member:Member,role:Role){
    const cap=info.cli[member.provider]
    const problem=selectionError(member,cap)
    const task=role==='work'||role==='review'?'T1':undefined
    const repeat=group&&options.discussionRounds>1&&(role==='draft'||role==='discuss')
    const action=role==='draft'?(repeat?'Leader 提案':'Leader 首轮'):role==='work'?'推荐实施':roles[role]
    const request=problem?undefined:chooseRequest({cards:[{id:'T1',category,rounds:0,feedback:''}],repairs:0},{key:role,kind:role,actor:member.id,task},member,cap)
    return <div key={role+member.id} className="projected-step">
      <small>{action}{repeat&&' ×'+options.discussionRounds}</small>
      <b><Avatar size={22} a={member}/>{member.name||'未命名'}</b>
      <span title={request?.effort}>{request?(request.adaptive?'自动 · '+effortLabel(request.effort).split(' · ')[0]:effortLabel(request.effort)):'检查设置'}</span>
    </div>
  }
  return <>
    <details className="projection" open={expanded||undefined}>
      <summary><GitPullRequestArrow size={15}/>分工预演<span>{group?'协商':'单卡'} {expected} 轮起</span><ChevronDown size={14}/></summary>
      <div>
        <div className="projection-select">
          <label>示例工作类型<select value={category} onChange={e=>pick(e.target.value as Skill)}>
            {categories.map(k=><option value={k} key={k}>{skillNames[k]}</option>)}
          </select></label>
          {options.dispatch==='auto'&&<label>预演路径<select value={group?'team':'single'} onChange={e=>set(e.target.value==='team')}>
            <option value="single">单人实施</option><option value="team">先团队协商</option>
          </select></label>}
        </div>
        {owner&&peer?<div className="projection-steps">
          {step(lead,'draft')}
          {group&&team.filter(m=>m.id!==lead.id).map(m=>step(m,'discuss'))}
          {group&&step(lead,'plan')}
          {step(owner,'work')}
          {step(peer,'review')}
          {step(peer,'audit')}
        </div>:<p className="amber">没有成员接手此类实施。请展开成员，调整工作偏好。</p>}
        {owner&&peer&&<>
          <strong>示例至少用 {expected} 个模型回合，当前上限 {options.maxTurns||'—'} 轮</strong>
          <p className="hint">{group?'按 '+options.discussionRounds+' 轮全员讨论和 1 张卡估算，每多一张卡至少加 2 轮。':'按 1 张卡、一人实施、另一人复核和终审估算。'}自动测试不占模型回合，提问、查阅和重试会额外占用。{exceeds&&'当前预算不足以跑完这条路径。'}</p>
        </>}
        <p className="hint">按工作偏好和档位规则本地预演，不调用模型。正式分工由 Leader 根据任务和你的要求确定。</p>
      </div>
    </details>
    {unstaffed.length>0&&<p className="budget-alert"><TriangleAlert size={15}/>无人接手 {unstaffed.map(k=>skillNames[k]).join('、')}，如有需要请调整工作偏好。</p>}
    {numbers.minimum>options.maxTurns&&<p className="budget-alert"><TriangleAlert size={15}/>当前方案至少需要 {numbers.minimum} 轮，可能中途等待追加预算。</p>}
  </>
}
