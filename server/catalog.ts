import {tr} from './i18n.ts'
import {execute,tempDir} from './process.ts'
import {binaries} from '../shared/types.ts'
import {allowedModel,isEffort,levels} from '../shared/models.ts'
import type {Capability,Effort,ModelChoice,Provider} from '../shared/types.ts'

const label=(raw:unknown,fallback:string)=>{
  if(typeof raw!=='string'||!raw.trim()||!/^[\p{L}\p{M}\d ._()\/:+-]{1,100}$/u.test(raw)||/\b(?:sk|HL1|ghp)[-_]/i.test(raw))return fallback
  return raw.trim()
}
const idOk=(value:unknown):value is string=>typeof value==='string'&&allowedModel.test(value)
const object=(v:unknown):Record<string,unknown>=>typeof v==='object'&&v&&!Array.isArray(v)?v as Record<string,unknown>:{}
const known=(xs:unknown)=>Array.isArray(xs)?xs.slice(0,256):[]
function ready(list:ModelChoice[],adjustable:boolean) {
  return list.slice(0,96).map(v=>adjustable?v:{id:v.id,label:v.label,levels:[]})
}

// Codex may include prompts, pricing and account-specific metadata. Carry only
// the public picker fields. Never store or send raw CLI catalog responses.
export function codexCatalog(raw:unknown,adjustable=true):ModelChoice[]{
  const root=object(raw)
  const map=new Map<string,ModelChoice>()
  for(const row of known(root.models??root.data??raw)){
    const v=object(row)
    const id=v.slug??v.id
    if(!idOk(id)||v.hidden===true||v.visibility!==undefined&&v.visibility!=='list'||map.has(id))continue
    const current=v.default_reasoning_level??v.defaultReasoningEffort
    const options=known(v.supported_reasoning_levels??v.supportedReasoningEfforts).map(x=>typeof x==='string'?x:object(x).effort??object(x).reasoningEffort)
    const supported=levels.filter(e=>options.includes(e))
    map.set(id,{id,label:label(v.display_name??v.displayName,id),levels:supported,
      ...(isEffort(current)&&supported.includes(current)?{defaultEffort:current}:{})})
  }
  return ready([...map.values()],adjustable)
}

export function antigravityCatalog(raw:unknown,adjustable=true):ModelChoice[]{
  const root=object(raw)
  if(root.status!==undefined&&root.status!=='SUCCESS')return []
  const command=object(root.command)
  if(command.name!==undefined&&command.name!=='models')return []
  let rows=known(object(command.data).models??root.models??raw)
  if(!rows.length&&typeof root.response==='string')rows=root.response.split('\n').slice(0,256).map(v=>{
    const [id,label]=v.split('\t')
    return {id,label}
  })
  const map=new Map<string,ModelChoice>()
  for(const row of rows){
    const v=object(row)
    if(!idOk(v.id)||v.hidden===true)continue
    const title=label(v.label??v.name,v.id)
    const suffix=v.id.slice(v.id.lastIndexOf('-')+1)
    const base=v.id.slice(0,-suffix.length-1)
    const variant=title.match(/\s*\(([\w-]+)\)$/u)?.[1]?.toLowerCase()
    if(adjustable&&idOk(base)&&isEffort(suffix)&&suffix===variant){
      const item=map.get(base)??{id:base,label:title.replace(/\s*\([\w-]+\)$/u,'')||base,levels:[] as Effort[]}
      if(!item.levels.includes(suffix))item.levels.push(suffix)
      map.set(base,item)
    }else if(!map.has(v.id)){
      map.set(v.id,{id:v.id,label:title,levels:[]})
    }
  }
  return ready([...map.values()].map(v=>({...v,levels:levels.filter(e=>v.levels.includes(e))})),adjustable)
}

type Catalog=Pick<Capability,'catalogAt'|'models'|'catalogNote'>
export async function discover(provider:Provider):Promise<Catalog> {
  const dir=tempDir()
  const codex=provider==='codex'
  const file=binaries[provider]
  const run=(args:string[],timeout=8000)=>execute({file,args,cwd:dir.dir,timeout,signal:new AbortController().signal,maxOutput:6*1024*1024})
  const result:Catalog={catalogAt:Date.now(),models:[]}
  try{
    if(provider==='claude'){
      const r=await run(['--help'])
      const flags=r.out+'\n'+r.err
      if(r.code!==0||!flags.includes('--model'))throw new Error('no-metadata')
      const levels:Effort[]=flags.includes('--effort')?['low','medium','high']:[]
      result.models=[
        {id:'sonnet',label:'Sonnet',levels},
        {id:'opus',label:'Opus',levels},
        {id:'haiku',label:'Haiku',levels:[]}
      ]
      result.catalogNote=tr('Claude Code 提供模型别名，可用模型和思考强度受版本及账号限制。你也可以手动输入完整型号。')
      return result
    }
    const response=await run(codex?['debug','models']:['--no-server','--output-format','json','models'])
    if(response.code!==0)throw new Error('catalog')
    let raw:unknown
    try{raw=JSON.parse(response.out)}
    catch{
      if(codex)throw new Error('catalog')
      raw={response:response.out.split('\n').filter(row=>row.includes('\t')).join('\n')}
    }
    const supports=async(args:string[])=>{
      try{const r=await run(args,3500);return r.code===0&&/(?:^|\s)--effort(?:\s|=|$)/m.test(r.out+'\n'+r.err)}
      catch{return false}
    }
    const capable=codex?await supports(['exec','--help'])&&await supports(['exec','resume','--help']):await supports(['--no-server','--help'])
    result.models=codex?codexCatalog(raw,capable):antigravityCatalog(raw,capable)
    if(!result.models.length)throw new Error('empty')
    if(!capable)result.catalogNote=tr('当前 CLI 没有提供单回合思考强度参数，只能选择模型。')
  }catch{
    result.catalogNote=tr('暂时无法读取模型列表。你可以刷新，或手动输入模型标识并使用默认强度。')
  }finally{dir.clean()}
  return result
}
