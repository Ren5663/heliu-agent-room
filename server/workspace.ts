import {tr} from './i18n.ts'
import {lstatSync,mkdirSync,mkdtempSync,rmdirSync,rmSync,writeFileSync} from 'node:fs'
import {join,basename,dirname} from 'node:path'
import type {Room} from '../shared/types.ts'
import type {Store} from './store.ts'
import {insist,manifestGuard} from './validate.ts'

const idPattern=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/

function child(parent:string,part:string,created?:string[]){
  const dir=join(parent,part)
  try{mkdirSync(dir,{mode:0o700});created?.push(dir)}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e}
  const s=lstatSync(dir)
  insist(s.isDirectory()&&!s.isSymbolicLink()&&(process.platform==='win32'||
    (!(s.mode&0o077)&&s.uid===process.getuid?.())),tr('工作目录不是当前账号的私有目录，请检查主机数据目录'))
  return dir
}
/** Never derive filesystem paths from project names, prompts or model output.
 * SQLite remains authoritative for accepted files. Each CLI gets its own CWD
 * (only the response schema, no other members' work or unreviewed files). */
export function roomDirectory(root:string,r:Room,created?:string[]){
  const id=r.assistant?.space.id
  insist(id&&idPattern.test(id)&&idPattern.test(r.id),tr('项目标识无效'))
  return child(child(child(root,'workspaces',created),id,created),r.id,created)
}
export function prepareDirectory(store:Store,r:Room){
  const created:string[]=[]
  // A rejected goal, full disk or transaction failure must not leave a
  // half-created project. Remove only empty directories created by this call.
  store.undoOnFailure(()=>{
    for(const part of created.reverse())try{rmdirSync(part)}catch{/* in use */}
  })
  try{roomDirectory(store.dir,r,created)}
  catch{insist(false,tr('无法建立私有工作目录，请检查数据目录、权限与可用空间'))}
}
export function sessionDirectory(root:string,r:Room,session:string) {
  insist(idPattern.test(session),tr('会话标识无效'))
  const base=r.assistant?roomDirectory(root,r):root
  return child(child(base,'sessions'),session)
}

/** An immutable-by-convention copy for the host owner. Never executed or
 * read back as model input. No existing path is replaced, even on retries. */
export function materialize(store:Store,r:Room){
  const base=roomDirectory(store.dir,r)
  manifestGuard(r.files,sha=>store.size(sha))
  const dir=mkdtempSync(join(base,'delivery-'+r.cycle+'-'))
  const cleanup=()=>rmSync(dir,{recursive:true,force:true,maxRetries:2})
  store.undoOnFailure(cleanup)
  try{
    for(const [p,sha] of Object.entries(r.files)){
      const file=join(dir,p)
      mkdirSync(dirname(file),{recursive:true,mode:0o700})
      writeFileSync(file,store.read(r.id,sha),{flag:'wx',mode:0o600})
    }
    return basename(dir)
  }catch(e){
    cleanup()
    throw e
  }
}
