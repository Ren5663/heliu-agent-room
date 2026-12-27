import { invoke } from '../server/cli.ts'
import { teamDefault } from '../shared/types.ts'
import { randomUUID } from 'node:crypto'
import { tempDir } from '../server/process.ts'
import assert from 'node:assert/strict'
import { discover } from '../server/catalog.ts'

if(process.env.HELIU_LIVE!=='yes')throw new Error('请设置 HELIU_LIVE=yes，本测试使用真实回合')
for(const agent of teamDefault.filter(a=>!process.env.TEST_AGENT||a.provider===process.env.TEST_AGENT)) {
  const dir=tempDir()
  const marker=randomUUID().slice(0,8)
  try{
    const vary=process.argv.includes('--effort')
    const model=vary?(await discover(agent.provider)).models?.find(m=>m.levels.includes('low')&&m.levels.includes('medium'))?.id:undefined
    if(vary)assert.ok(model,'找不到同时提供 low 和 medium 的模型')
    const call={agent:model?{...agent,model,effort:'low' as const}:agent,timeout:120000,signal:new AbortController().signal}
    const first=await invoke({...call,kind:'answer',session:{dir:dir.dir},prompt:'会话连续性测试。只记住本轮编号 '+marker+'。请只在 message 字段回答 OK，不要调用任何工具或读写文件。'})
    assert(first.thread)
    console.log(agent.provider,model??'CLI 默认',model?'low':'','创建自己的会话成功')
    const second=await invoke({...call,agent:model?{...agent,model,effort:'medium'}:agent,kind:'review',session:{dir:dir.dir,thread:first.thread},prompt:'会话连续性测试。上一轮指定的编号是什么？只在 message 中写该编号，decision 选 pass，read 用空数组。禁止工具、文件、网络。'})
    assert(second.thread===first.thread)
    assert(JSON.stringify(second.data).includes(marker))
    console.log(agent.provider,model?'medium':'','复用编号成功，已确认同一会话的记忆')
  }catch(e){console.error(agent.name,(e as Error).message);process.exitCode=1}
  finally{dir.clean()}
}
