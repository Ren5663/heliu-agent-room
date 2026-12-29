import assert from 'node:assert/strict'
import {test} from 'node:test'
import {service} from './studio-fixture.ts'
import {until} from './support.ts'
import {snapshot,Publications,watchList,changeWatch,failing} from '../server/publications.ts'
import {feed} from '../server/conversation.ts'
import {library,getLocal} from '../server/library.ts'
import type {Watch} from '../shared/studio.ts'

const repo={pr:17,repo:'example/project',tag:'v1',workflow:'build.yml'}
const old='a'.repeat(40),head='b'.repeat(40),merged='c'.repeat(40)
function fixture(options:{previous?:boolean;tag?:string;failed?:boolean;id?:number;partial?:boolean;next?:boolean}={}){
  let reads=0
  return (path:string)=>{
    if(path.includes('/reviews?'))return {reviews:[]}
    if(path.startsWith('/pulls/'))return {number:17,merged:true,state:'closed',head:{sha:reads++&&options.next?old:head},merge_commit_sha:merged}
    if(path.includes('/check-runs'))return {total_count:options.partial?2:1,check_runs:[
      {head_sha:options.previous?old:path.split('/')[2],conclusion:'success',status:'completed',output:{summary:'不保存日志'}}]}
    if(path.includes('/status?'))return {total_count:0,sha:path.split('/')[2],statuses:[]}
    if(path.includes('/actions/'))return {total_count:1,workflow_runs:[{head_sha:options.previous?old:merged,id:35,path:'.github/workflows/build.yml',run_number:5,conclusion:options.failed?'failure':'success',status:'completed'}]}
    if(path.includes('/releases/tags/v1'))return {tag_name:'v1',published_at:'2025-03-26T00:00:00Z',draft:false,id:2,assets:[{name:'app.apk',id:options.id??5,state:'uploaded',size:42000}]}
    if(path==='/commits/tags%2Fv1')return {sha:options.tag??merged}
    throw new Error('意外调用')
  }
}
test('只按本次提交归集检查，未检查、列表截断、已换标签和查询中途提交均不冒充通过',async()=>{
  const previous=fixture({previous:true,tag:old})
  const stale=await snapshot(repo,async p=>previous(p))
  assert.equal(stale.head.status,'unknown')
  assert.equal(stale.build.status,'unknown')
  assert.equal(stale.merge?.status,'unknown')
  assert.equal(stale.release?.verified,false)
  const partial=fixture({partial:true})
  assert.equal((await snapshot(repo,async p=>partial(p))).head.status,'unknown')
  const moving=fixture({next:true})
  await assert.rejects(snapshot(repo,async p=>moving(p)),/发生变化/)
  const current=fixture()
  const ok=await snapshot(repo,async p=>current(p))
  assert.equal(ok.head.status,'success')
  assert.equal(ok.build.status,'success')
  assert.equal(ok.release?.verified,true)
  assert.equal(JSON.stringify(ok).includes('不保存日志'),false)
})
test('只读 PR 状态跟进不使用本机凭据、不读日志，失败每个版本仅报一次，签名证据绑定具体资产',async t=>{
  const {s,e,start}=service(t)
  const id=start()
  const r=await until(s,id,v=>v.status==='finished')
  const act=(d:Record<string,unknown>)=>s.atomic(()=>changeWatch(e,d))
  const args={...repo,action:'add',confirm:true,room:id,cycle:r.cycle,revision:r.fileRevision}
  assert.throws(()=>act({...args,repo:'http://localhost/project'}))
  assert.throws(()=>act({...args,tag:'../../anything'}))
  act(args)
  const get=()=>watchList(s)[0]
  let result=fixture({failed:true})
  const calls:string[]=[]
  const reader=new Publications(e,(async(url,opts)=>{
    const base='https://api.github.com/repos/example/project'
    const target=String(url)
    calls.push(target)
    assert.equal(opts?.method,'GET')
    assert.equal(opts?.credentials,'omit')
    assert.equal(opts?.redirect,'error')
    assert(!new Headers(opts?.headers).has('Authorization'))
    assert(target.startsWith(base+'/'))
    return Response.json(result(target.slice(base.length)))
  }) as typeof fetch)
  assert.equal(get().automatic,false)
  reader.tick()
  assert.equal(calls.length,0)
  const again=async()=>{
    const w=get(),{automatic,refreshAfter,...entry}=w
    s.atomic(()=>library<Watch>(s,'watch').save({...entry,attempt:0},w))
    await reader.refresh({...get()})
  }
  await reader.refresh({...get()})
  assert.equal(get().last?.build.status,'failure')
  assert.equal(get().last?.head.status,'success')
  assert.equal(get().last?.merged,true)
  assert.equal(get().sign,undefined)
  await again()
  assert.equal(feed(s).messages.filter(m=>m.body.includes('构建失败')).length,1)
  assert.equal(s.get(id).cycle,1)
  assert(!JSON.stringify(s.db.prepare('SELECT data FROM studio').all()).includes('不保存日志'))
  const valid=get()
  act({...valid,action:'sign',notes:'手工核对 Android 证书',confirm:true,checked:valid.last!.at,key:valid.last!.release!.key})
  assert.ok(get().sign)
  result=fixture({id:90,failed:true})
  await again()
  assert.equal(get().sign,undefined)
  const v=get()
  const fix={...v,action:'follow',checked:v.last!.at,sha:merged,roomRev:r.rev,notes:'补上失败用例'}
  assert.throws(()=>act(fix),/确认/)
  act({...fix,confirm:true})
  assert.equal(s.get(id).cycle,2)
  assert.throws(()=>act({...fix,confirm:true}),/更新/)
  reader.close()
})
test('GitHub 限额退避，丢弃响应中的潜在私人内容',async t=>{
  const {s,e,start}=service(t)
  const id=start(),r=await until(s,id,v=>v.status==='finished')
  s.atomic(()=>changeWatch(e,{...repo,action:'add',room:id,cycle:r.cycle,revision:r.fileRevision,confirm:true}))
  const reader=new Publications(e,(async()=>new Response('不能显示这段文字',{status:429,headers:{'retry-after':'120'}})) as typeof fetch)
  await reader.refresh({...watchList(s)[0]})
  assert.match(watchList(s)[0].issue!,/额度/)
  assert(getLocal(s,'github-pause',0)>Date.now()+100000)
  assert(!JSON.stringify(watchList(s)).includes('不能显示'))
  reader.close()
})

test('按提交聚合审查，排除旧意见、折叠重复投票、识别冲突，省略审查者信息和正文',async()=>{
  const vote=(id:number,state:string,commit_id=head)=>({user:{id,login:'不要保留昵称'},body:'不要保留正文',state,commit_id})
  const load=(reviews:object[],mergeable:boolean|null=true)=>snapshot({repo:repo.repo,pr:repo.pr},async path=>{
    if(path.includes('/reviews?'))return {reviews}
    if(path.startsWith('/pulls/'))return {number:17,merged:false,state:'open',mergeable,head:{sha:head}}
    return fixture()(path)
  })
  const reviews=[vote(1,'APPROVED',old),vote(2,'CHANGES_REQUESTED'),vote(2,'APPROVED'),vote(2,'COMMENTED'),vote(3,'APPROVED'),vote(3,'DISMISSED')]
  const ok=await load(reviews)
  assert.deepEqual(ok.review,{changes:0,approved:1,comments:1,previous:1})
  assert(!JSON.stringify(ok).includes('不要保留'))
  assert.equal(failing(ok),undefined)
  assert.equal(failing(await load([...reviews,vote(4,'CHANGES_REQUESTED')])),head)
  assert.equal(failing(await load([],false)),head)
  assert.equal((await load([],null)).conflict,undefined)
  assert.equal((await load(Array(100).fill(vote(3,'APPROVED')))).review,undefined)
})

test('合并字段缺失时只采信本 PR 唯一且时间相符的合并事件，不以旧检查代替',async()=>{
  const time='2026-05-17T13:00:01Z'
  const event={event:'merged',commit_id:merged,created_at:time,commit_url:'https://api.github.com/repos/example/project/commits/'+merged}
  const load=(events:unknown[],truncated=false)=>snapshot(repo,async path=>{
    if(path==='/pulls/17')return {number:17,merged:true,state:'closed',merged_at:time,head:{sha:head}}
    if(path==='/issues/17/events?per_page=100')return {events,truncated}
    if(path.startsWith('/actions/')){
      assert(path.includes('head_sha='+merged))
      assert(path.includes('exclude_pull_requests=true'))
    }
    return fixture()(path)
  })
  const ok=await load([{event:'closed',commit_id:old},event])
  assert.equal(ok.merge?.sha,merged)
  assert.equal(ok.build.sha,merged)
  assert.equal(ok.release?.verified,true)
  assert.equal(failing({...ok,head:{...ok.head,status:'failure'}}),undefined)
  for(const events of [[],[event,event],[{...event,created_at:'2026-05-17T13:00:02Z'}],
    [{...event,commit_id:old}],[{event:'referenced',commit_id:merged}],[{...event,commit_url:'https://example.com'}]]){
    const state=await load(events)
    assert.equal(state.merged,true)
    assert.equal(state.merge,undefined)
    assert.equal(state.build.status,'unknown')
    assert.equal(state.release,undefined)
    assert.equal(failing(state),undefined)
  }
  assert.equal((await load([event],true)).merge,undefined)
})
test('公开接口的事件分页和过大工作流保留未知状态，独立检查仍然可读',async t=>{
  const {e}=service(t)
  const pub=new Publications(e,(async url=>{
    const target=String(url)
    if(target.includes('/events?'))return Response.json([{event:'merged',commit_id:merged}],{headers:{Link:'<https://api.github.com/unused>; rel="next"'}})
    if(target.includes('/actions/'))return new Response('x'.repeat(2*1024*1024+1))
    return Response.json({success:true})
  }) as typeof fetch)
  const signal=new AbortController().signal
  const events=await pub.read(repo.repo,'/issues/17/events?per_page=100',signal,true)
  assert.equal(events?.truncated,true)
  assert.equal(await pub.read(repo.repo,'/actions/runs?per_page=30',signal,true),undefined)
  assert.deepEqual(await pub.read(repo.repo,'/pulls/17',signal),{success:true})
  pub.close()
})
