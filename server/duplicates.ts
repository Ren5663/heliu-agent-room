import {tr} from './i18n.ts'
import {ClientError,hash} from './validate.ts'
import type {InputFile} from '../shared/types.ts'
import type {Duplicate} from '../shared/studio.ts'
import type {Store} from './store.ts'

const normalize=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]+/gu,'')
const concepts=(s:string)=>normalize(s)
  .replace(/安卓|android/gu,'安卓').replace(/苹果手机|iphone|ios/gu,'苹果')
  .replace(/(?:自动更新|更新检测|新版本检测|检查更新|升级提醒|版本更新)(?:功能)?/gu,'更新功能')
  .replace(/(?:请帮我|帮我|请|这个项目|增加|开发|实现|写一个|添加|做一下|一下|功能吧|把|给)/gu,'')
function shingles(s:string){
  const set=new Set<string>()
  for(let i=1;i<s.length;i++)set.add(s.slice(i-1,i+1))
  return set
}
function similar(a:string,b:string){
  if(a.length<4||b.length<4)return false
  const x=concepts(a),y=concepts(b)
  for(const pair of [['安卓','苹果'],['windows','mac'],['macos','linux']])
    if(pair.some((s,i)=>x.includes(s)&&!y.includes(s)&&y.includes(pair[1-i])&&!x.includes(pair[1-i])))return false
  if(x.length>=4&&y.length>=4&&(x.includes(y)||y.includes(x)))return true
  const left=shingles(x),right=shingles(y)
  const same=[...left].filter(k=>right.has(k)).length
  return same>=3&&same/Math.min(left.size,right.size)>=.68&&same/(left.size+right.size-same)>=.35
}
export class DuplicateRequest extends ClientError {
  matches:Duplicate[]
  constructor(matches:Duplicate[]){super(tr('发现相似任务。请选择继续原任务或单独执行'),409);this.matches=matches}
}
export function duplicates(s:Store,goal:string,files:InputFile[],space?:string){
  const found:Duplicate[]=[]
  const normalized=normalize(goal),versions=files.map(f=>f.path+'='+hash(f.content)).sort().join('\n')
  if(normalized.length<2)return found
  function consider(item:Omit<Duplicate,'reason'>,other:string,manifest:Record<string,string>,existing?:string){
    if(space&&existing&&space!==existing)return
    const same=normalize(other)===normalized
    if(!same&&(item.delivered||!similar(other,goal)))return
    const otherFiles=Object.keys(manifest).map(path=>path+'='+manifest[path]).sort().join('\n')
    const reason=(same?tr('目标文字相同'):tr('任务内容相近'))+(otherFiles===versions?(versions?tr('，附件相同'):''):tr('，附件版本不同'))
    const paths=[...new Set([...Object.keys(manifest),...files.map(f=>f.path)])]
    const changes=otherFiles===versions?[]:paths.filter(p=>{const file=files.find(f=>f.path===p);return !file||manifest[p]!==hash(file.content)}).slice(0,3)
    found.push({...item,reason,...(!same?{previous:other.slice(0,240)}:{}),changes})
  }
  // Never attach another room's text or transcript to an agent prompt.
  for(const x of s.db.prepare('SELECT id,state,data FROM intake').iterate()){
    const p=JSON.parse(String(x.data))
    const list:InputFile[]=p.input.files
    consider({id:String(x.id),title:p.title,state:tr('等待分配'),updated:p.at},p.input.goal,
      Object.fromEntries(list.map(f=>[f.path,hash(f.content)])),p.space?.id)
  }
  for(const summary of s.list()){
    if(summary.archived||summary.engine==='demo'||summary.status==='cancelled'||found.length>=5)continue
    const r=s.get(summary.id)
    consider({id:r.id,room:r.id,title:r.title,cycle:r.cycle,state:r.status==='finished'?tr('已交付'):tr('协作空间'),delivered:r.status==='finished',updated:r.updatedAt},r.goal,r.original,r.assistant?.space.id)
    for(const queued of r.queue??[])consider({id:queued.id,room:r.id,title:r.title,cycle:r.cycle,state:tr('后续任务队列'),updated:queued.at},queued.body,{},r.assistant?.space.id)
  }
  return found.slice(0,5)
}
