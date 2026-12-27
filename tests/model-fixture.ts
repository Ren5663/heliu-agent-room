import {info} from './support.ts'
import {teamDefault} from '../shared/types.ts'
import type {Info,Member,Run} from '../shared/types.ts'

// Static examples used by offline tests. In production every item comes from the user's CLI.
export function catalogInfo():Info{
  return {...info,now:Date.now(),cli:{
    claude:info.cli.claude,
    codex:{...info.cli.codex,catalogAt:Date.now(),models:[
      {id:'gpt-6.3-astra',label:'GPT-6.3-Astra',levels:['low','medium','high','xhigh','persistent'],defaultEffort:'medium'},
      {id:'codex-lite',label:'Codex Lite',levels:['none','minimal','low']},
      {id:'codex-fixed',label:'Codex Fixed',levels:[]}
    ]},
    antigravity:{...info.cli.antigravity,catalogAt:Date.now(),models:[
      {id:'gemini-4-neon',label:'Gemini Neon',levels:['low','medium','high','xhigh']},
      {id:'gemini-4-carbon',label:'Gemini Carbon',levels:['low','medium','high']},
      {id:'fixed',label:'Fixed',levels:[]}
    ]}
  }}
}
export const configured:Member[]=[
  {...teamDefault[0],model:'gpt-6.3-astra',effort:'auto'},
  {...teamDefault[1],model:'gemini-4-neon',effort:'high'}
]
export function answer(run:Run){
  if(run.kind==='draft')return {route:'single',message:'由 Codex 负责接口说明，交给另一位成员检查边界。',tasks:[
    {id:'T1',owner:'a1',title:'补充接口示例',brief:'补充完整示例',category:'core',reason:'熟悉接口',acceptance:'包括异常处理',paths:['README.md'],deps:[]}
  ]}
  if(run.kind==='work')return {action:'submit',message:'已补充异常情况的接口示例。',edits:[{op:'write',path:'README.md',content:'# 接口示例\n\n非法输入会得到 400 响应。\n'}]}
  if(run.kind==='triage')return {action:'respond',message:'可以从验收页查看证据。'}
  return {decision:'pass',message:'示例和边界符合验收要求。'}
}
