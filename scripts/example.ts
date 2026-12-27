// Export one *reviewed, synthetic* test run into the example directory. Never run this
// against a personal workspace. This tool writes local files, nothing is published.
import { Store } from '../server/store.ts'
import { download, publicRoom } from '../server/export.ts'
import { writeFileSync,existsSync,mkdirSync } from 'node:fs'
import { join } from 'node:path'

const [directory,slug,id]=process.argv.slice(2)
if(!directory||!slug||!/^[a-z]+$/.test(slug)||!existsSync(join(directory,'rooms.sqlite')))throw new Error('用法 node scripts/example.ts 合成任务测试目录 样例名 [房间ID]')
const s=new Store(directory)
try{
  const selected=id||s.list().find(t=>t.status==='finished')?.id
  if(!selected)throw new Error('找不到已完成的示例')
  const room=publicRoom(s.get(selected))
  if(room.status!=='finished'||room.cycle!==1||Object.keys(room.files).some(p=>room.files[p]===room.original[p]))throw new Error('回放只接受一期完整合成任务，且所有文件应有变更')
  room.sessions={}
  room.posts=0
  const view={room,messages:s.history(room.id)}
  const files=Object.fromEntries(s.db.prepare('SELECT hash FROM versions WHERE room=?').all(room.id).map(v=>[String(v.hash),s.read(room.id,String(v.hash))]))
  mkdirSync('examples',{recursive:true})
  writeFileSync('examples/'+slug+'.json',JSON.stringify({view,files},null,2)+'\n')
  for(const kind of ['files','report','patch']) {
    const item=download(s,room,kind)
    writeFileSync('examples/'+slug+'.'+item.ext,item.data)
  }
}finally{s.close()}
