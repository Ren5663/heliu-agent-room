import {tr} from './i18n.ts'
import { DatabaseSync } from 'node:sqlite'
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { chmodSync, constants, copyFileSync, existsSync, lstatSync, mkdirSync } from 'node:fs'
import { insist, hash } from './validate.ts'
import { tempDir } from './process.ts'
import { summarize } from '../shared/types.ts'
import type { Room } from '../shared/types.ts'

export function privateDir(folder:string){
  const created=mkdirSync(folder,{recursive:true,mode:0o700})
  const s=lstatSync(folder)
  const message=tr('合流数据目录必须是仅当前用户可访问的独立目录，请为 HELIU_DATA 选择新的私有路径。')
  insist(s.isDirectory()&&!s.isSymbolicLink(),message)
  if(process.platform==='win32'){
    // Only initial app-owned folders under the user's local profile. No recursive ACL edits.
    const root=resolve(process.env.LOCALAPPDATA??'','HeliuAgentRoom')
    insist(process.env.LOCALAPPDATA&&[root,join(root,'host')].includes(resolve(folder)),message)
    if(created){
      const tools=join(process.env.SystemRoot??'C:\\Windows','System32')
      const opts={windowsHide:true,shell:false,timeout:5000,encoding:'utf8' as const}
      const sid=spawnSync(join(tools,'whoami.exe'),['/user','/fo','csv','/nh'],opts).stdout?.match(/S-1-[0-9-]+/)?.[0]
      insist(sid&&spawnSync(join(tools,'icacls.exe'),[folder,'/inheritance:r','/grant:r','*'+sid+':(OI)(CI)F'],opts).status===0,message)
    }
  }else insist(!(s.mode&0o077)&&s.uid===process.getuid?.(),message)
}
function scrub(room:Room){
  // A backup is a transfer of work, never of authority to a provider or device.
  room.sessions={}
  if(room.assistant?.report)delete room.assistant.report.directory
  if(room.status==='running'){
    room.status='paused'
    room.rev++
  }
  room.active=[]
  return room
}
const signature=0x484c5531
function openCopy(filename:string){
  insist(existsSync(filename)&&lstatSync(filename).isFile(),tr('备份不存在或文件类型无效'))
  const db=new DatabaseSync(filename,{readOnly:true})
  try{
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON')
    insist(db.prepare('PRAGMA application_id').get()?.application_id===signature&&db.prepare('PRAGMA user_version').get()?.user_version===1,tr('请使用由合流导出的兼容备份文件'))
    insist(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type IN ('view','trigger') OR (type='table' AND name NOT IN ('rooms','events','blobs','versions','requests','past','teams','intake','conversation','assistant_profile','studio'))").get(),tr('备份包含非预期的数据结构'))
    insist(db.prepare('PRAGMA integrity_check').get()?.integrity_check==='ok'&&!db.prepare('PRAGMA foreign_key_check').get(),tr('数据库完整性检查未通过'))
    insist(!db.prepare('SELECT 1 FROM requests LIMIT 1').get(),tr('备份不允许携带客户端请求'))
    if(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='intake'").get()){
      insist(!db.prepare("SELECT 1 FROM intake WHERE state!='failed' LIMIT 1").get(),tr('备份不能包含待执行的助理请求'))
    }
    for(const row of db.prepare('SELECT hash,value,bytes FROM blobs').iterate())insist(Buffer.byteLength(String(row.value))===row.bytes&&hash(String(row.value))===row.hash,tr('备份内容校验未通过'))
    for(const row of db.prepare('SELECT data FROM rooms UNION ALL SELECT data FROM past').iterate()){
      const r=JSON.parse(String(row.data)) as Room
      insist(!Object.keys(r.sessions??{}).length&&!r.active.length&&r.status!=='running',tr('备份不允许携带活动会话'))
    }
    return Number(db.prepare('SELECT count(*) AS n FROM rooms').get()?.n)
  }finally{db.close()}
}
export function backup(dir:string,destination:string) {
  const name=resolve(destination)
  insist(!existsSync(name),tr('备份目标已存在，请换用新文件名'))
  insist(existsSync(join(dir,'rooms.sqlite')),tr('没有找到本机协作记录'))
  // Raw temporary copies must never land on a shared export drive.
  const tmp=tempDir(dir)
  try{
    const raw=join(tmp.dir,'copy.sqlite'),final=join(tmp.dir,'clean.sqlite')
    const database=new DatabaseSync(join(dir,'rooms.sqlite'),{readOnly:true,timeout:3000})
    try{database.prepare('VACUUM INTO ?').run(raw)}finally{database.close()}
    const copy=new DatabaseSync(raw)
    try{
      copy.exec('PRAGMA journal_mode=DELETE; PRAGMA application_id='+signature+'; BEGIN IMMEDIATE; DROP TABLE IF EXISTS device_scopes; DROP TABLE IF EXISTS devices; DROP TABLE IF EXISTS local_state; DELETE FROM requests')
      if(copy.prepare("SELECT 1 FROM sqlite_schema WHERE name='intake'").get()){
        const paused=copy.prepare("UPDATE intake SET state='failed',data=? WHERE id=?")
        for(const row of copy.prepare('SELECT id,data FROM intake').all()){
          const item=JSON.parse(String(row.data))
          delete item.pid
          item.reason=tr('从备份恢复的请求已暂停，请核对后重新提交。')
          paused.run(JSON.stringify(item),row.id)
        }
      }
      const rooms=copy.prepare('SELECT id,data FROM rooms').all()
      for(const item of rooms){
        const r=scrub(JSON.parse(String(item.data)))
        copy.prepare('UPDATE rooms SET summary=?,data=? WHERE id=?').run(JSON.stringify(summarize(r)),JSON.stringify(r),item.id)
      }
      for(const row of copy.prepare('SELECT rowid,data FROM past').all()){
        const r=scrub(JSON.parse(String(row.data)))
        copy.prepare('UPDATE past SET data=? WHERE rowid=?').run(JSON.stringify(r),row.rowid)
      }
      copy.exec('COMMIT')
      copy.prepare('VACUUM INTO ?').run(final)
    }finally{copy.close()}
    const count=openCopy(final)
    chmodSync(final,0o600)
    copyFileSync(final,name,constants.COPYFILE_EXCL)
    return count
  }finally{tmp.clean()}
}
export function canRestore(dir:string){
  return !['rooms.sqlite','rooms.sqlite-shm','rooms.sqlite-wal','rooms.sqlite-journal','control.json','writer.lock'].some(x=>existsSync(join(dir,x)))
}
function prepareDesktop(file:string){
  const db=new DatabaseSync(file)
  try{
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA journal_mode=DELETE; BEGIN IMMEDIATE')
    const update=db.prepare('UPDATE rooms SET data=?,summary=? WHERE id=?')
    const record=db.prepare('INSERT INTO events(room,data) VALUES(?,?)')
    // Past releases and captured evidence retain their original checks. Only the
    // current room's future turns use the policy that the owner confirmed.
    for(const row of db.prepare('SELECT id,data FROM rooms').all()){
      const room=JSON.parse(String(row.data)) as Room
      insist(row.id===room.id&&room.status!=='running',tr('备份中有无效的协作空间'))
      const changed=room.options.check!=='static'
      room.options.check='static'
      room.rev++
      update.run(JSON.stringify(room),JSON.stringify(summarize(room)),room.id)
      const body=tr('从可信备份恢复到桌面主机。已清除原 CLI 会话授权。{0}',(changed?tr('后续交付使用文件静态检查与独立复核，不运行程序测试。原有验收记录保留。'):''))
      record.run(room.id,JSON.stringify({actor:'system',kind:'system',room:room.id,cycle:room.cycle,at:Date.now(),body}))
    }
    db.exec('COMMIT')
  }finally{db.close()}
}
export function restore(dir:string,source:string,desktop=false){
  privateDir(dir)
  const live=join(dir,'rooms.sqlite')
  insist(canRestore(dir),tr('拒绝覆盖数据。请另选全新的 HELIU_DATA 目录进行恢复'))
  insist(existsSync(source)&&lstatSync(source).isFile(),tr('请选择可信的合流备份文件。'))
  const tmp=tempDir(dir)
  try{
    const file=join(tmp.dir,'restore.sqlite')
    copyFileSync(resolve(source),file,constants.COPYFILE_EXCL)
    chmodSync(file,0o600)
    const count=openCopy(file)
    if(desktop){prepareDesktop(file);openCopy(file)}
    insist(canRestore(dir),tr('此主机已初始化，已停止恢复。'))
    copyFileSync(file,live,constants.COPYFILE_EXCL)
    return count
  }finally{tmp.clean()}
}
