import {inLanguage} from '../../server/language.ts'
import {tr} from './i18n.ts'
import type {Command,Reply,Instance} from './service.ts'
import {backup,restore} from '../../server/maintenance.ts'
import {startServer} from '../../server/http.ts'
import {setToolPath,toolReport,configureTools,tools} from '../../server/paths.ts'
import {ClientError,insist} from '../../server/validate.ts'
import {material} from './identity.ts'
import type {LocalState} from '../../shared/hosts.ts'

let s:Instance|undefined
let paths:LocalState['tools']
function current():LocalState{
  const v=s!.desktop!.status()
  return {...v,devices:v.devices as unknown as LocalState['devices'],tools:paths}
}
async function dispatch(c:Command):Promise<Reply>{
  if(c.op==='transfer'){
    insist(!s,tr('请使用独立的迁移进程'))
    return {count:c.mode==='backup'?backup(c.dir,c.file):restore(c.dir,c.file,true)}
  }
  if(c.op==='boot'){
    insist(!s,tr('本机已在运行'))
    configureTools(c.dir)
    for(const name of tools){
      // Retain a missing override without ever resolving an unrelated binary.
      if(c.overrides[name])setToolPath(name,c.overrides[name],true)
    }
    s=await startServer({dir:c.dir,web:'',port:0,desktop:true})
    paths=toolReport()
    return {status:current(),access:{port:Number(new URL(s.base).port),master:s.desktop!.master}}
  }
  if(c.op==='close'){
    await s?.close()
    return {}
  }
  insist(s?.desktop,tr('请先启动本机服务'))
  const admin=s.desktop
  switch(c.op){
    case 'attach':await admin.attach(c.host,c.port,material(c.identity,c.host));break
    case 'detach':await admin.detach();break
    case 'offer':return {invite:admin.offer(c.viewer,c.ip,c.scope),status:current()}
    case 'cancel':admin.cancelPair();break
    case 'revoke':admin.revoke(c.id);break
    case 'cli':
      insist(!admin.status().running,tr('请先暂停正在运行的本机任务，避免任务中途切换 CLI。'))
      setToolPath(c.tool,c.path)
      paths=toolReport()
      break
    case 'rescan':paths=toolReport();break
    case 'status':break
  }
  return {status:current()}
}
let sequence=Promise.resolve()
process.parentPort.on('message',event=>{
  const {id,cmd,lang}=event.data as {id:number;cmd:Command;lang?:unknown}
  sequence=sequence.then(()=>inLanguage(lang,async()=>{
    try{
      const reply=await dispatch(cmd)
      process.parentPort.postMessage({id,reply})
    }catch(e){
      const code=(e as NodeJS.ErrnoException)?.code
      const error=e instanceof ClientError?e.message:
        code==='EADDRINUSE'?tr('这个端口已在使用，请换一个私网端口。'):
        code==='EADDRNOTAVAIL'?tr('Tailscale 地址已不可用，请重新连接。'):
        cmd.op==='transfer'?tr('迁移失败。请核对备份和所在目录的访问权限、空间及文件完整性。'):
        cmd.op==='cli'?tr('请选择正确的本机 CLI 主程序。'):tr('本机服务操作失败，请检查应用数据目录和运行环境。')
      process.parentPort.postMessage({id,reply:{error}})
    }finally{
      if(cmd.op==='close'||(cmd.op==='boot'||cmd.op==='transfer')&&!s)setImmediate(()=>process.exit(0))
    }
  }))
})
