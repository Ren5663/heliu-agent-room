import {test} from 'node:test'
import {strict as assert} from 'node:assert'
import {assignmentHints,candidates,planBudget,remainingTurns,reviewer} from '../shared/routing.ts'
import {defaults,teamDefault,summarize} from '../shared/types.ts'
import type {Room,Run,Member} from '../shared/types.ts'
import {Drafts} from '../web/drafts.ts'
import {tempDir} from '../server/process.ts'
import {Store} from '../server/store.ts'
import {buildCard,create} from '../server/flow.ts'

test('按专长推荐人选，排除不接手的人，复核分配兼顾独立性与未完成数量',()=>{
  const team:Member[]=[{...teamDefault[0],avoid:['docs']},teamDefault[1],{...teamDefault[1],name:'复核二',id:'a3'}]
  assert.deepEqual(assignmentHints(team,['docs','architecture']),{docs:['a2','a3'],architecture:['a1','a2','a3']})
  assert.equal(candidates(team,'core')[0].id,'a1')
  assert.equal(candidates(team,'ui')[0].id,'a2')
  assert.equal(reviewer(team,'a1','core').id,'a2')
  assert.equal(reviewer(team,'a1','core',[{reviewer:'a2',state:'review'}]).id,'a3')
  assert.equal(reviewer(team,'a1','core',[{reviewer:'a2',state:'done'}]).id,'a2')
  assert.equal(candidates(team.map(m=>({...m,avoid:['other']})),'other').length,0)
  assert.throws(()=>reviewer(team,'who'),/复核/)
})
test('预演和当前预算不重复计入在途调用、隔离检查或已交付的工作',t=>{
  const d=tempDir(),s=new Store(d.dir)
  t.after(()=>{s.close();d.clean()})
  const r=create(s,{goal:'预算估计'})
  const active=(kind:Run['kind'])=>[{kind,actor:'a1',startedAt:1,key:kind,id:'run'}]
  assert.equal(remainingTurns(r),4)
  assert.deepEqual(planBudget(2,defaults),{single:4,team:6,minimum:4})
  r.options.dispatch='team'
  r.options.discussionRounds=2
  assert.deepEqual(planBudget(2,r.options,2),{single:4,team:10,minimum:10})
  assert.equal(remainingTurns(r),8)
  r.active=active('draft')
  assert.equal(remainingTurns(r),7)
  r.phase='discuss'
  r.active=active('discuss')
  assert.equal(remainingTurns(r),6)
  r.previousProposals=[{draft:'初始想法',advice:{}}]
  assert.equal(remainingTurns(r),4)
  r.phase='plan'
  r.active=active('plan')
  assert.equal(remainingTurns(r),3)
  r.phase='work'
  r.cards=['T1','T2'].map(id=>buildCard(r,{id,title:id,brief:id,owner:'a1',acceptance:id,deps:[],paths:[id+'.md']}))
  r.active=active('work')
  assert.equal(remainingTurns(r),4)
  r.active=[]
  r.cards[0].state='done'
  r.cards[1].state='review'
  assert.equal(remainingTurns(r),2)
  r.cards[1].state='todo'
  r.cards[1].escalation='停滞'
  assert.equal(remainingTurns(r),4)
  r.cards[1].state='done'
  delete r.cards[1].escalation
  r.phase='check'
  r.active=active('check')
  assert.equal(remainingTurns(r),1)
  r.phase='audit'
  r.active=active('audit')
  assert.equal(remainingTurns(r),0)
  r.status='finished'
  r.phase='done'
  r.active=[]
  assert.equal(remainingTurns(r),0)
  assert.equal(summarize(r).progress!.percent,100)
})
test('协作总览只有简短决策上下文，不泄露审批凭证或任务正文，记录最初等待时刻',()=>{
  const d=tempDir(),s=new Store(d.dir)
  try{
    const r=create(s,{goal:'仅限任务详情',title:'测试协作空间'})
    const gate:Room['gate']={at:10,id:'never-expose',type:'decision',reason:'x'.repeat(1000),actor:'a2',task:'T1'}
    const summary=summarize({...r,updatedAt:150,gate,status:'waiting'})
    assert.equal(summary.attention?.at,10)
    assert.equal(summary.attention?.reason.length,160)
    assert.equal(summary.attention?.actor,'Antigravity')
    assert(!JSON.stringify(summary).includes('never-expose'))
    assert(!JSON.stringify(summary).includes('仅限任务详情'))
    assert(!summarize({...r,gate}).attention)
  }finally{s.close();d.clean()}
})
test('草稿随群切换，迟到的回执不清空新输入，退出后旧附件回调不能写入',()=>{
  const drafts=new Drafts()
  let updates=0
  const stop=drafts.subscribe(()=>updates++)
  const keys=drafts.marked()
  drafts.change('one',{body:'接口说明',files:[{path:'test.md',content:'草稿'}],target:'T1'})
  const initial=drafts.current('one')
  assert.deepEqual([...keys],[])
  assert.deepEqual([...drafts.marked()],['one'])
  drafts.change('two',{body:'合同',draftMode:'question'})
  assert.equal(drafts.current('one').files[0].path,'test.md')
  assert.equal(drafts.current('two').files.length,0)
  const two=drafts.current('two')
  drafts.change('two',{body:'合同起止日期'})
  assert.equal(drafts.clear('two',two),false)
  assert.equal(drafts.current('two').body,'合同起止日期')
  assert.equal(drafts.clear('one',initial),true)
  assert.deepEqual([...drafts.marked()],['two'])
  assert.equal(updates,4)
  stop()
  drafts.close()
  drafts.change('one',{body:'回调'})
  assert.equal(drafts.current('two').body,'')
  assert.equal(drafts.marked().size,0)
  assert.equal(updates,4)
})
