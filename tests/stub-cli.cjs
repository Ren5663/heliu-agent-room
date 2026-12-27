#!/usr/bin/env node
// Only the model replies are fixtures. This file is copied under disposable HOME/bin for the process tests.
const {readFileSync,appendFileSync,existsSync}=require('node:fs')
const {basename,join}=require('node:path')
const name=basename(process.argv[1]),codex=name==='codex',claude=name==='claude'
const args=process.argv.slice(2)
const send=obj=>console.log(JSON.stringify(obj))
if(process.env.HELIU_SECRET_TEST)process.exit(51)
if(args.includes('--version'))console.log(claude?'2.1.358-fixture':codex?'codex-cli 0.180.0-fixture':'1.6.4-fixture')
else if(args.includes('login')||claude&&args.join(' ')==='auth status'){
  if(existsSync(join(process.env.HOME,'signed-out-'+name)))process.exit(1)
  console.log('fixture-private-account-id')
}
else if(args.includes('--help'))console.log(' --model MODEL --effort EFFORT')
else if(args.includes('models')){
  send({models:codex?[{slug:'codex-test',display_name:'Codex Test',supported_reasoning_levels:['low','medium','high'],default_reasoning_level:'medium'}]:
    [{id:'agy-test-low',label:'Agy Test (Low)'},{id:'agy-test-high',label:'Agy Test (High)'}]})
}else{
  const input=readFileSync(0,'utf8')
  const schemaArg=args[args.indexOf(codex?'--output-schema':'--json-schema')+1]
  const schema=JSON.parse(claude?schemaArg:readFileSync(schemaArg,'utf8')).properties
  if(!input||(!claude&&!args.includes('--sandbox')))process.exit(2)
  if(claude&&(!args.includes('--safe-mode')||!args.includes('--strict-mcp-config')||args[args.indexOf('--tools')+1]!==''||!args.includes('dontAsk')||process.env.DISABLE_AUTOUPDATER!=='1'))process.exit(3)
  const type=schema.route?'draft':schema.edits?'work':schema.decision?'review':'other'
  const val=k=>args.includes(k)?args[args.indexOf(k)+1]:''
  appendFileSync(join(process.env.HOME,'activity.ndjson'),JSON.stringify({name,type,model:val('--model'),effort:val('--effort'),resume:args.includes('resume')||args.includes('--conversation')||args.includes('--resume'),isolated:args.includes('--no-session-persistence')})+'\n')
  const answer=schema.route?{route:'single',message:'分给 Codex 完成说明，Antigravity 复核。',read:[],tasks:[
    {id:'T1',owner:'a1',title:'完成部署说明',brief:'写好安装步骤',category:'core',reason:'准备一份可复核的说明',acceptance:'包含流程',paths:['README.md'],deps:[]}]}:
    schema.edits?{action:'submit',message:'部署步骤已整理为一份文档。',read:[],to:'',edits:[{op:'write',path:'README.md',content:'# 本机部署\n\n启动应用并选择本机，等待检测完成。\n',find:''}]}:
    schema.decision?{decision:'pass',message:'已复核部署步骤，内容完整。',read:[]}:{message:'检查通过'}
  const id=claude?'33333333-3333-4333-8333-333333333333':codex?'11111111-1111-4111-8111-111111111111':'22222222-2222-4222-8222-222222222222'
  const usage={input_tokens:471,output_tokens:200}
  setTimeout(()=>{
    if(codex){
      send({type:'thread.started',thread_id:id})
      send({type:'item.completed',item:{type:'agent_message',text:JSON.stringify(answer)}})
      send({type:'turn.completed',usage})
    }else if(claude)console.log(JSON.stringify({type:'result',is_error:false,subtype:'success',session_id:id,structured_output:answer,usage},null,2))
    else send({event:'result',result:{status:'SUCCESS',conversation_id:id,structured_output:answer,usage}})
  },type==='work'?1300:420)
}
