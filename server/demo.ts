import {tr} from './i18n.ts'
import { setTimeout as wait } from 'node:timers/promises'
import type { Run, Room } from '../shared/types.ts'
import type { Output } from './cli.ts'

// A fixed, visible dry run. It uses the same scheduler, review gates and file store as live rooms.
export async function simulate(r:Room,run:Run,signal:AbortSignal,ms=1550):Promise<Output> {
  await wait(ms,null,{signal})
  const c=r.cards.find(t=>t.id===run.task)
  const message=(message:string)=>({data:{message}})
  const write=(path:string,content:string)=>({path,op:'write',find:'',content})
  switch(run.kind){
    case 'draft':return message(tr('建议用两个纯函数做双向换算，把公式、边界测试和使用说明分开交付。先对齐无效输入的处理方式。'))
    case 'discuss':return message(tr('我来写独立测试。除了冰点和沸点，我会覆盖 −40° 这个交点，还要验证字符串和无穷值不会被隐式转换。'))
    case 'plan':return {data:{message:tr('已确定三个交付项。实现和测试可以并行，文档等两者都通过复核后再写。'),tasks:[
      {id:'T1',title:tr('实现温度换算模块'),owner:'a1',deps:[],brief:tr('编写摄氏与华氏双向换算函数。'),paths:['temperature.mjs'],acceptance:tr('导出 toCelsius 和 toFahrenheit，拒绝非法数值。')},
      {id:'T2',title:tr('补齐边界测试'),owner:'a2',deps:[],brief:tr('用 node:test 验证正确性和错误输入。'),paths:['temperature.test.mjs'],acceptance:tr('覆盖冰点、沸点、−40° 交点与非法参数。')},
      {id:'T3',title:tr('整理使用文档'),owner:'a1',deps:['T1','T2'],brief:tr('把 API 调用方式和测试命令写入说明。'),paths:['README.md'],acceptance:tr('独立读者能复现实例，了解异常。')}
    ]}}
    case 'work': {
      if(c?.id==='T2'&&!c.exchanges&&!c.attempts)return {data:{action:'ask',to:'a1',message:tr('错误输入统一抛 TypeError 吗？我按这个契约写断言。')}}
      const test=tr('import test from \'node:test\'\nimport assert from \'node:assert/strict\'\nimport { toCelsius, toFahrenheit } from \'./temperature.mjs\'\ntest(\'冰点\', () => assert.equal(toCelsius(32), 0))\ntest(\'沸点\', () => assert.equal(toFahrenheit(100), 212))\ntest(\'交点\', () => assert.equal(toFahrenheit(-40), -40))\ntest(\'非法输入\', () => {\n  for (const input of [\'3\', NaN, Infinity, null]) {\n    assert.throws(() => toCelsius(input), TypeError)\n    assert.throws(() => toFahrenheit(input), TypeError)\n  }\n})\n')
      const module=tr('function number(value) {\n  if (!Number.isFinite(value)) throw new TypeError(\'请输入有限数字\')\n  return value\n}\nexport const toFahrenheit = value => number(value) * 9 / 5 + 32\nexport const toCelsius = value => (number(value) - 32) * 5 / 9\n')
      const docs=tr('# 温度换算\n\nNode.js 24 下引入 temperature.mjs。toCelsius(32) 返回 0，toFahrenheit(100) 返回 212。\n\n传入非有限数字时抛出 TypeError。运行 node --test 执行验证。\n')
      const [body,edit]=c?.id==='T1'?[tr('已实现两个转换函数，统一用 Number.isFinite 校验。'),write('temperature.mjs',module)]
        :c?.id==='T2'?[c.rounds?tr('已加入 −40° 交点测试，保留异常分支。'):tr('冰点、沸点和非法输入已覆盖，提交第一版测试。'),write('temperature.test.mjs',c.rounds?test:test.replace(/^test\('(?:交点|crossover)'.*\n/m,''))]
        :[tr('已写入调用示例、异常行为和复现命令。'),write('README.md',docs)]
      return {data:{action:'submit',message:body,edits:[edit]}}
    }
    case 'answer':return message(run.task?tr('是的。两种转换都只接受有限数字，其他参数统一抛 TypeError。'):tr('这是固定演示。我会按示例计划完成模块、测试和文档。要处理自定义任务，请新建协作空间。'))
    case 'review': {
      if(c?.id==='T2'&&!c.rounds)return {data:{decision:'revise',message:tr('还缺少负值路径。请把 −40°C 与 −40°F 相等写成单独的断言。')}}
      return {data:{decision:'pass',message:c?.id==='T1'?tr('公式与异常类型都符合约定，可以进入集成。'):c?.id==='T2'?tr('四组边界用例齐全，覆盖了双方约定的异常类型。'):tr('文档中的导出名、数值和命令与实际文件一致。')}}
    }
    case 'audit':return {data:{decision:'pass',message:tr('模块、测试与使用说明已交付。{0}下载文件后可用 node --test 复现。',r.checks.at(-1)?.tests?tr('隔离环境的四个用例全部通过。'):tr('本次只完成了静态和人工规则检查。'))}}
    case 'report':return message(tr('演示已完成。转换模块、测试和使用说明已放在交付物中。下载后可运行 node --test 复现。'))
    default: throw new Error(tr('未知的演示回合'))
  }
}
