import {tr} from './i18n.ts'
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
    const action=role==='draft'?(repeat?tr('负责人提案'):tr('负责人先回应')):role==='work'?tr('建议执行人'):roles[role]
    const request=problem?undefined:chooseRequest({cards:[{id:'T1',category,rounds:0,feedback:''}],repairs:0},{key:role,kind:role,actor:member.id,task},member,cap)
    return <div key={role+member.id} className="projected-step">
      <small>{action}{repeat&&' ×'+options.discussionRounds}</small>
      <b><Avatar size={22} a={member}/>{member.name||tr('未命名')}</b>
      <span title={request?.effort}>{request?(request.adaptive?tr('自动 · {0}',effortLabel(request.effort).split(' · ')[0]):effortLabel(request.effort)):tr('检查设置')}</span>
    </div>
  }
  return <>
    <details className="projection" open={expanded||undefined}>
      <summary><GitPullRequestArrow size={15}/>{tr('分工预览')}<span>{tr('{0} 至少 {1} 个回合',group?tr('协商'):tr('单项任务'),expected)}</span><ChevronDown size={14}/></summary>
      <div>
        <div className="projection-select">
          <label>{tr('示例工作类型')}<select value={category} onChange={e=>pick(e.target.value as Skill)}>
            {categories.map(k=><option value={k} key={k}>{skillNames[k]}</option>)}
          </select></label>
          {options.dispatch==='auto'&&<label>{tr('预览方式')}<select value={group?'team':'single'} onChange={e=>set(e.target.value==='team')}>
            <option value="single">{tr('一个智能体执行')}</option><option value="team">{tr('先由团队协商')}</option>
          </select></label>}
        </div>
        {owner&&peer?<div className="projection-steps">
          {step(lead,'draft')}
          {group&&team.filter(m=>m.id!==lead.id).map(m=>step(m,'discuss'))}
          {group&&step(lead,'plan')}
          {step(owner,'work')}
          {step(peer,'review')}
          {step(peer,'audit')}
        </div>:<p className="amber">{tr('没有智能体接手这类任务。请展开智能体，调整工作偏好。')}</p>}
        {owner&&peer&&<>
          <strong>{tr('示例至少需要 {0} 个模型回合，当前上限为 {1} 个。',expected,options.maxTurns||'—')}</strong>
          <p className="hint">{tr('{0}自动测试不占模型回合。提问、查阅和重试会额外占用。',group?tr('按 {0} 轮全员讨论和一项任务估算。每增加一项任务，至少多用两个回合。',options.discussionRounds):tr('按一项任务、一个智能体执行、另一个复核和最终复核估算。'))}{exceeds&&tr('当前回合上限不足以完成这个方案。')}</p>
        </>}
        <p className="hint">{tr('预览依据工作偏好和思考强度在本机生成，不调用模型。正式分工由负责人根据任务和你的要求决定。')}</p>
      </div>
    </details>
    {unstaffed.length>0&&<p className="budget-alert"><TriangleAlert size={15}/>{tr('暂无智能体接手 ')}{unstaffed.map(k=>skillNames[k]).join(tr('、'))}{tr('，可按需调整工作偏好。')}</p>}
    {numbers.minimum>options.maxTurns&&<p className="budget-alert"><TriangleAlert size={15}/>{tr('当前方案至少需要 {0} 个回合，中途可能要等你追加回合。',numbers.minimum)}</p>}
  </>
}
