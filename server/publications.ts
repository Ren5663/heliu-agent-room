import {tr} from './i18n.ts'
import type {Watch,WatchView,Repository,Snapshot,CheckGroup,CheckStatus,Publication} from '../shared/studio.ts'
import {followProblem as failing} from '../shared/studio.ts'
import type {Engine} from './engine.ts'
import type {Store} from './store.ts'
import {post} from './conversation.ts'
import {getLocal,setLocal,library} from './library.ts'
import {hash,str,insist,num,obj,ClientError,reusable} from './validate.ts'

const cadence=60*60_000
const watches=(s:Store)=>library<Watch>(s,'watch')
type Params=Record<string,unknown>
type Api=(path:string,optional?:boolean)=>Promise<Params|undefined>
const repoPattern=/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[a-z0-9_][a-z0-9._-]{0,99}$/i
const versionPattern=/^[0-9a-z][a-z0-9_.+-]{0,90}$/i
const offline=()=>tr('未能核对 GitHub 记录，请核对公开仓库、编号或稍后重试。')
function safePath(input:unknown,max:number,name:string,pattern:RegExp){
  const value=str(input,name,max)
  insist(pattern.test(value)&&!value.includes('..'),tr('请核对{0}',name))
  return value
}
function repository(data:Params):Repository{
  const repo=safePath(data.repo,140,tr('公开仓库名称'),repoPattern)
  const pr=num(data.pr,1,99999999,tr('PR 编号'))
  const tag=data.tag?safePath(data.tag,91,tr('版本标签'),versionPattern):undefined
  const workflow=data.workflow?safePath(data.workflow,100,tr('工作流文件名'),/^[a-z0-9_][a-z0-9_.-]*\.ya?ml$/i):undefined
  return {repo,pr,tag,workflow}
}
const sha=(v:unknown)=>safePath(v,40,tr('提交版本'),/^[a-f0-9]{40}$/)
const count=(x:unknown)=>num(x,0,Number.MAX_SAFE_INTEGER,tr('记录数量'))
const status=(value:Params):CheckStatus=>{
  if(value.status!=='completed')return ['queued','requested','in_progress','pending','waiting'].includes(String(value.status))?'pending':'unknown'
  return value.conclusion==='success'?'success':['failure','cancelled','timed_out','action_required','startup_failure','stale'].includes(String(value.conclusion))?'failure':'unknown'
}
function group(commit:string,runs?:Params,states?:Params):CheckGroup{
  const all:CheckStatus[]=[]
  let incomplete=false
  if(!runs||!states||!Array.isArray(runs.check_runs)||!Array.isArray(states.statuses)||states.sha!==commit)incomplete=true
  if(runs&&Array.isArray(runs.check_runs)){
    if(runs.check_runs.length!==count(runs.total_count))incomplete=true
    for(const raw of runs.check_runs){
      const run=obj(raw)
      if(run.head_sha!==commit){incomplete=true;continue}
      all.push(status(run))
    }
  }
  if(states&&states.sha===commit&&Array.isArray(states.statuses)){
    if(states.statuses.length!==count(states.total_count))incomplete=true
    for(const raw of states.statuses){
      const state=obj(raw)
      if(state.sha&&state.sha!==commit){incomplete=true;continue}
      all.push(state.state==='success'?'success':['failure','error'].includes(String(state.state))?'failure':state.state==='pending'?'pending':'unknown')
    }
  }
  const failed=all.filter(v=>v==='failure').length
  return {sha:commit,count:all.length,failed,incomplete,status:failed?'failure':all.includes('pending')?'pending':
    !incomplete&&all.length&&all.every(c=>c==='success')?'success':'unknown'}
}
async function publication(api:Api,tag:string,target:string,merged:boolean):Promise<Publication|undefined>{
  const key=encodeURIComponent(tag)
  const entry=await api('/releases/tags/'+key,true)
  if(!entry||entry.tag_name!==tag||entry.draft!==false||!entry.published_at)return
  const published=Date.parse(String(entry.published_at))
  insist(Number.isFinite(published)&&Array.isArray(entry.assets),offline())
  // Fully qualify the reference. A branch and a release tag may share a name.
  const tagHead=await api('/commits/tags%2F'+key,true)
  const commit=tagHead?sha(tagHead.sha):''
  const assets=entry.assets.map(obj).filter(a=>a.state==='uploaded'&&typeof a.name==='string'&&/^[\w.+-]{1,200}$/.test(a.name)).map(a=>({
    name:String(a.name),size:count(a.size),id:count(a.id),digest:typeof a.digest==='string'&&/^sha256:[0-9a-f]{64}$/.test(a.digest)?a.digest:undefined
  })).slice(0,100).sort((a,b)=>a.id-b.id)
  const id=count(entry.id)
  // A tag may point at an unrelated or later commit. Require exact attribution.
  const verified=merged&&commit===target
  return {id,published,tag,sha:commit,verified,assets,pre:entry.prerelease===true,key:hash(JSON.stringify([tag,id,commit,published,assets]))}
}
async function build(api:Api,target:string,workflow?:string):Promise<Snapshot['build']>{
  const path=workflow?'/actions/workflows/'+workflow+'/runs':'/actions/runs'
  const data=await api(path+'?head_sha='+target+'&exclude_pull_requests=true&per_page=30',true)
  const unknown:Snapshot['build']={sha:target,status:'unknown'}
  if(!data||!Array.isArray(data.workflow_runs)||count(data.total_count)>data.workflow_runs.length)return unknown
  const runs=data.workflow_runs.map(obj).filter(r=>r.head_sha===target&&
    (workflow?r.path==='.github/workflows/'+workflow:/^\.github\/workflows\/(?:build|release|package|publish)\.ya?ml$/.test(String(r.path))))
  if(!runs.length||new Set(runs.map(x=>x.path)).size>1)return unknown
  const latest=runs.toSorted((a,b)=>count(b.run_number)-count(a.run_number)||Number(b.run_attempt??0)-Number(a.run_attempt??0))[0]
  return {sha:target,run:count(latest.id),status:status(latest)}
}
// GitHub lists submitted reviews in chronological order. A comment is not
// approval. Ignore older commits and refuse to infer a verdict on truncation.
// Never retain a reviewer name, account ID, body, diff or arbitrary link.
function reviewSummary(result:Params|undefined,head:string):Snapshot['review']{
  const items=result?.reviews
  if(!Array.isArray(items)||items.length>=100)return
  const votes=new Map<number,string>()
  let comments=0,previous=0
  for(const item of items){
    if(!item||typeof item!=='object'||!item.commit_id)continue
    if(item.commit_id!==head){previous++;continue}
    if(item.state==='COMMENTED'){comments++;continue}
    const who=item.user?.id
    if(!Number.isSafeInteger(who)||who<1)return
    if(item.state==='DISMISSED')votes.delete(who)
    else if(item.state==='CHANGES_REQUESTED'||item.state==='APPROVED')votes.set(who,item.state)
    else if(item.state!=='PENDING')return
  }
  const approved=[...votes.values()].filter(v=>v==='APPROVED').length
  return {approved,changes:votes.size-approved,previous,comments}
}
// 2026-03-10 no longer promises merge_commit_sha in the PR object.
// Resolve only the merged event for this exact PR and time. An absent,
// inconsistent or truncated event page is not proof of a particular commit.
async function mergeTarget(item:Repository,pull:Params,api:Api):Promise<string|undefined>{
  if(pull.merge_commit_sha)return sha(pull.merge_commit_sha)
  if(typeof pull.merged_at!=='string'||!Number.isFinite(Date.parse(pull.merged_at)))return
  const result=await api('/issues/'+item.pr+'/events?per_page=100',true)
  const events=result?.events
  if(!Array.isArray(events)||events.length>=100||result?.truncated)return
  const merged=events.filter(e=>e&&typeof e==='object'&&e.event==='merged')
  if(merged.length!==1)return
  const event=merged[0]
  if(event.created_at!==pull.merged_at||typeof event.commit_id!=='string'||!/^[0-9a-f]{40}$/.test(event.commit_id))return
  if(event.commit_url&&String(event.commit_url).toLowerCase()!==('https://api.github.com/repos/'+item.repo+'/commits/'+event.commit_id).toLowerCase())return
  return event.commit_id
}
export async function snapshot(item:Repository,api:Api):Promise<Snapshot>{
  const endpoint='/pulls/'+item.pr
  const pull=await api(endpoint)
  insist(pull&&pull.number===item.pr,offline())
  const head=sha(obj(pull.head).sha),merged=pull.merged===true,closed=pull.state==='closed'
  const target=merged?await mergeTarget(item,pull,api):head
  async function checks(commit:string){
    const prefix='/commits/'+commit
    return group(commit,await api(prefix+'/check-runs?filter=latest&per_page=100',true),await api(prefix+'/status?per_page=100',true))
  }
  const review=reviewSummary(await api(endpoint+'/reviews?per_page=100',true),head)
  const headGroup=await checks(head)
  const merge=merged&&target?target===head?headGroup:await checks(target):undefined
  const run:Snapshot['build']=target?await build(api,target,item.workflow):{sha:'',status:'unknown'}
  const release=item.tag&&target?await publication(api,item.tag,target,merged):undefined
  const check=await api(endpoint)
  insist(check&&obj(check.head).sha===head&&check.merged===pull.merged&&check.state===pull.state&&(!merged||check.merged_at===pull.merged_at&&check.merge_commit_sha===pull.merge_commit_sha),
    tr('查询期间 PR 发生变化，请再次刷新。'),409)
  const conflict=merged||closed||typeof check.mergeable!=='boolean'?undefined:!check.mergeable
  return {head:headGroup,merge,closed,merged,build:run,release,review,conflict,at:Date.now()}
}
export {failing}
function permit(s:Store,id:string,enabled?:boolean){
  if(enabled!==undefined)setLocal(s,'watch:'+id,enabled?true:undefined)
  return getLocal(s,'watch:'+id,false)
}
function next(w:Watch){return (w.attempt??0)+cadence}
export function watchList(s:Store):WatchView[]{
  return watches(s).list().map(w=>({...w,automatic:permit(s,w.id),refreshAfter:Math.max(getLocal(s,'github-pause',0),(w.attempt??0)+30000)}))
}
export function changeWatch(e:Engine,data:Params){
  const s=e.store,lib=watches(s)
  if(data.action==='add'){
    const repo=repository(data)
    const r=s.get(str(data.room,tr('协作空间'),36,36))
    insist(data.confirm===true&&r.status==='finished'&&r.engine==='live'&&r.cycle===data.cycle&&r.fileRevision===data.revision,tr('请确认已交付版本和公开 PR'),409)
    insist(!lib.list().some(x=>x.room===r.id&&x.cycle===r.cycle&&x.repo.toLowerCase()===repo.repo.toLowerCase()&&x.pr===repo.pr),tr('该版本已关联此 PR'),409)
    return lib.save({...repo,room:r.id,cycle:r.cycle,revision:r.fileRevision,title:r.title},undefined,40)
  }
  const w=lib.current(data)
  if(data.action==='remove'){permit(s,w.id,false);return lib.remove(data)}
  if(data.action==='auto'){
    if(data.enabled===true){
      insist(data.confirm===true,tr('请确认每小时读取一次公开 PR'))
      insist(watchList(s).filter(x=>x.id!==w.id&&x.automatic).length<4,tr('匿名额度有限，最多同时自动跟进四条 PR'))
    }
    permit(s,w.id,data.enabled===true)
    return lib.save(w,w)
  }
  insist(w.last&&!w.issue&&w.last.at===data.checked,tr('请核实最新状态'),409)
  if(data.action==='sign'){
    const rel=w.last.release
    insist(rel?.verified&&rel.assets.length&&rel.key===data.key&&data.confirm===true,tr('请核对标签和已签名的文件'),409)
    w.sign={key:rel.key,notes:reusable(str(data.notes,tr('签名核验依据'),800)),at:Date.now()}
    return lib.save(w,w)
  }
  if(data.action==='clear'){delete w.sign;return lib.save(w,w)}
  insist(data.action==='follow'&&data.confirm===true,tr('请单独确认是否交给负责人'))
  const failed=failing(w.last)
  const room=s.get(w.room)
  insist(failed&&failed===data.sha&&!w.corrections?.some(c=>c.sha===failed)&&room.rev===data.roomRev&&
    room.cycle===w.cycle&&room.status==='finished'&&!room.archived&&room.fileRevision===w.revision,tr('请核对原协作空间和失败的提交，避免重复分配任务'),409)
  const body=tr('排查已交付版本对应的提交 {0}。只在当前协作空间的文件中排查和修复，不发布，不访问外部服务。用户补充 · {1}',failed,reusable(str(data.notes,tr('问题说明'),3000)))
  const next=e.control(w.room,{op:'next',body,cycle:w.cycle})
  w.corrections=[...(w.corrections??[]),{sha:failed,cycle:next.cycle,at:Date.now()}]
  return lib.save(w,w)
}

const rate=()=>tr('公开查询额度有限，已暂停查询，请稍后再试。')
export class Publications {
  e:Engine
  stop=new AbortController()
  busy=false
  fetcher:typeof fetch
  constructor(e:Engine,fetcher=fetch){this.e=e;this.fetcher=fetcher}
  alive(){return !this.stop.signal.aborted&&!this.e.closed}
  limit(){
    const s=this.e.store,now=Date.now()
    insist(getLocal(s,'github-pause',0)<=now,rate(),429)
    const times=getLocal<number[]>(s,'github-budget',[]).filter(v=>v>now-cadence)
    insist(times.length<45,rate(),429)
    s.atomic(()=>setLocal(s,'github-budget',[...times,now],true))
  }
  async read(repo:string,path:string,signal:AbortSignal,optional?:boolean){
    signal.throwIfAborted()
    this.limit()
    const response=await this.fetcher('https://api.github.com/repos/'+repo+path,{
      method:'GET',credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal,
      headers:{'User-Agent':'Heliu-Release-Reader','Accept':'application/vnd.github+json','X-GitHub-Api-Version':'2026-03-10'}})
    signal.throwIfAborted()
    if(response.status===403||response.status===429||response.headers.get('x-ratelimit-remaining')==='0'){
      const now=Date.now()
      const until=Math.min(now+86400000,Math.max(now+60000,Number(response.headers.get('x-ratelimit-reset'))*1000||now+cadence,now+1000*Number(response.headers.get('retry-after')||0)||0))
      this.e.store.atomic(()=>setLocal(this.e.store,'github-pause',until,true))
    }
    if(!response.ok){
      await response.body?.cancel()
      if(response.status===404&&optional)return
      throw new ClientError([403,429].includes(response.status)?rate():offline())
    }
    const reader=response.body?.getReader()
    insist(reader,offline())
    let len=0
    const chunks:Buffer[]=[]
    try{
      while(true){
        const {done,value}=await reader.read()
        if(done)break
        len+=value.length
        // Keep the main PR and other independent evidence when one optional
        // provider includes a long review thread or oversized run metadata.
        if(optional&&len>2*1024*1024)return
        insist(len<=2*1024*1024,tr('GitHub 元数据过大，请稍后重试'))
        chunks.push(Buffer.from(value))
      }
    }finally{await reader.cancel().catch(()=>{})}
    const decoded=JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if(path.endsWith('/events?per_page=100'))return {events:decoded,truncated:/rel="next"/i.test(response.headers.get('link')??'')}
    if(path.endsWith('/reviews?per_page=100'))return /rel="next"/i.test(response.headers.get('link')??'')?undefined:{reviews:decoded}
    return obj(decoded)
  }
  async refresh(data:Params,allowed=()=>true){
    const s=this.e.store,lib=watches(s)
    const w=lib.current(data)
    insist(this.alive()&&allowed()&&!this.busy&&Date.now()-(w.attempt??0)>=30000,tr('正在检查或刚检查过，请稍后刷新'),409)
    const source=repository({...w})
    const signal=AbortSignal.any([this.stop.signal,AbortSignal.timeout(19500)])
    let result:Snapshot|undefined,issue:string|undefined
    this.busy=true
    try{result=await snapshot(source,(path,optional)=>this.read(source.repo,path,signal,optional))}
    catch(err){issue=err instanceof ClientError&&[offline(),rate(),tr('查询期间 PR 发生变化，请再次刷新。')].includes(err.message)?err.message:offline()}
    finally{this.busy=false}
    insist(this.alive()&&allowed(),tr('已停止查询'),403)
    return s.atomic(()=>{
      const latest=lib.current(data)
      if(result){
        if(latest.sign?.key!==result.release?.key||!result.release?.verified)delete latest.sign
        latest.last=result
        const failed=failing(result)
        if(failed&&!latest.alerted?.includes(failed)){
          latest.alerted=[...(latest.alerted??[]),failed].slice(-512)
          const notice=result.merged&&result.build.status==='failure'?tr('已合并，构建失败，本次构建没有可确认的新安装包。'):
            result.conflict?tr('检测到合并冲突，请核对当前提交。'):!result.merged&&!result.closed&&result.review?.changes?tr('本版有审查者请求修改。'):tr('检查未通过，请核对该提交。')
          post(s,{actor:'assistant',kind:'status',room:w.room,cycle:w.cycle,body:tr('“{0}”PR #{1} · {2} · {3}可在“发布跟进”中补充问题说明，交给负责人排查。',w.title,w.pr,failed.slice(0,9),notice)})
        }
      }
      const current=lib.save({...latest,attempt:Date.now(),issue},latest)
      return {id:current.id,rev:current.rev}
    })
  }
  tick(){
    if(!this.alive()||this.busy)return
    const s=this.e.store,now=Date.now()
    if(getLocal(s,'github-pause',0)>now)return
    const current=watches(s).list().filter(w=>next(w)<=now&&permit(s,w.id)).sort((a,b)=>next(a)-next(b))[0]
    if(current)void this.refresh({...current},()=>permit(s,current.id)).catch(()=>{})
  }
  close(){this.stop.abort()}
}
