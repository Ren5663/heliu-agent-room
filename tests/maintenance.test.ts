import {test} from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {existsSync, readFileSync, statSync, mkdirSync} from 'node:fs'
import {Store} from '../server/store.ts'
import {backup,restore,privateDir} from '../server/maintenance.ts'
import {tempDir} from '../server/process.ts'
import {Devices} from '../server/devices.ts'
import {create} from '../server/flow.ts'
import {hash} from '../server/validate.ts'
test('运行时导出的备份保留对话、历史文件，剔除会话和设备授权，禁止覆盖',t=>{
  const temp=tempDir()
  const source=new Store(temp.dir)
  t.after(()=>{source.close();temp.clean()})
  const devices=new Devices(source)
  const auth=devices.pair(devices.issue(),'私有设备',false)
  const room=create(source,{goal:'示例',files:[{path:'a.md',content:'hello'}]})
  source.update(room.id,tx=>{
    tx.room.sessions.a1={id:'session-marker',started:Date.now(),external:'provider-session-marker',provider:'codex'}
    tx.room.active=[{id:'run-marker',actor:'a1',kind:'draft',startedAt:Date.now(),key:'draft',pid:1}]
    source.snapshot(tx.room)
    tx.note({actor:'a1',kind:'discussion',body:'旧消息'})
  })
  const file=join(temp.dir,'transfer.sqlite')
  const out=join(temp.dir,'other')
  assert.equal(backup(temp.dir,file),1)
  assert.throws(()=>backup(temp.dir,file),/已存在/)
  const text=readFileSync(file)
  assert.equal(statSync(file).mode&0o077,0)
  for(const marker of ['session-marker','run-marker','私有设备',auth.key,hash(auth.key)])assert.equal(text.includes(marker),false)
  assert.equal(source.get(room.id).active.length,1)
  assert.ok(devices.get(auth.key))
  assert.equal(restore(out,file),1)
  assert.throws(()=>restore(out,file),/拒绝覆盖/)
  const target=new Store(out)
  try{
    assert.equal(target.get(room.id).status,'paused')
    assert.equal(target.list()[0].status,'paused')
    assert.equal(target.history(room.id).at(-1)?.body,'旧消息')
    assert.deepEqual(target.get(room.id).sessions,{})
    assert.equal(target.past(room.id,1).active.length,0)
    assert.equal(target.read(room.id,target.get(room.id).files['a.md']),'hello')
    assert.equal(new Devices(target).list().length,0)
    assert(!existsSync(join(out,'control.json')))
  }finally{target.close()}
})
test('服务只使用个人私有数据目录，不调整已有目录权限',t=>{
  const temp=tempDir()
  t.after(temp.clean)
  const dest=join(temp.dir,'shared')
  mkdirSync(dest,{mode:0o755})
  if(statSync(dest).mode&0o077){
    assert.throws(()=>privateDir(dest),/私有路径/)
    assert.notEqual(statSync(dest).mode&0o077,0)
  }
})

test('跨主机迁移不覆盖现有数据，桌面接续只用静态验收，保留原验收和历史快照',t=>{
  const temp=tempDir()
  t.after(temp.clean)
  const source=new Store(join(temp.dir,'source'))
  const file=join(temp.dir,'transfer.sqlite')
  const desktop=join(temp.dir,'desktop')
  let id=''
  try{
    const room=create(source,{goal:'迁入电脑',options:{check:'python'}})
    id=room.id
    source.update(id,tx=>{
      tx.room.checks=[{mode:'python',name:'Python',at:1,duration:5,passed:true,tests:4,exit:0,log:'4 tests',revision:0}]
      source.snapshot(tx.room)
      tx.note({actor:'a1',kind:'discussion',body:'讨论记录'})
    })
    backup(source.dir,file)
  }finally{source.close()}
  const pristine=readFileSync(file)
  assert.equal(restore(desktop,file,true),1)
  assert.deepEqual(readFileSync(file),pristine)
  assert.throws(()=>restore(desktop,file,true),/拒绝覆盖/)
  const installed=new Store(desktop)
  try{
    const room=installed.get(id)
    assert.equal(room.status,'paused')
    assert.equal(room.options.check,'static')
    assert.equal(room.checks[0].tests,4)
    assert.equal(installed.past(id,1).options.check,'python')
    assert.match(installed.history(id).at(-1)!.body,/恢复到桌面主机/)
  }finally{installed.close()}
  const normal=join(temp.dir,'linux')
  restore(normal,file)
  const migrated=new Store(normal)
  try{assert.equal(migrated.get(id).options.check,'python')}finally{migrated.close()}
})
