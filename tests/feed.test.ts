import {test} from 'node:test'
import assert from 'node:assert/strict'
import {newer,previous} from '../shared/feed.ts'
import {testService} from './support.ts'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import type {View} from '../shared/types.ts'

test('历史分页只补新消息，跨房间游标不串记录，长时间离线后能恢复所有消息',async t=>{
  const s=await testService()
  t.after(()=>s.cleanup())
  const r=s.engine.create({engine:'demo'})
  s.engine.control(r.id,{op:'pause'})
  const post=(count:number)=>s.store.update(r.id,tx=>{
    for(let i=0;i<count;i++)tx.note({actor:'user',kind:'note',body:'消息 '+i})
  })
  const admin=JSON.parse(readFileSync(join(s.dir,'control.json'),'utf8'))
  const page=async(query:string):Promise<View>=>{
    const data=await fetch(s.base+'/api/rooms/'+r.id+'?'+query,{headers:{Authorization:'Bearer '+admin.master}})
    assert.equal(data.status,200)
    return data.json() as Promise<View>
  }
  post(450)
  const initial=await page('after=0')
  assert.equal(initial.messages.length,300)
  assert.equal(initial.earlier,true)
  const cursor=initial.messages.at(-1)!.seq
  post(2)
  const addition=await page('after='+cursor)
  assert.equal(addition.messages.length,2)
  const merged=newer(initial,addition,cursor)
  assert.equal(merged.messages.length,302)
  assert.deepEqual(newer(merged,addition,cursor),merged)
  const marker=initial.messages[0].seq
  const saved=await page('before='+marker)
  assert.deepEqual(previous(merged,saved,marker)?.messages,s.store.history(r.id))
  assert.equal(previous(merged,{...saved,room:{...saved.room,id:'another'}},marker),merged)
  post(601)
  const catchup=await page('after='+cursor)
  let stream=newer(merged,catchup,cursor)
  assert.equal(stream.messages.length,300)
  let n=0
  while(stream.earlier){
    const first=stream.messages[0].seq
    stream=previous(stream,await page('before='+first),first)!
    assert(++n<6)
  }
  assert.deepEqual(stream.messages,s.store.history(r.id))
  assert.equal(stream.room.posts,1054)
  assert.equal(s.store.list()[0].posts,1054)
})
