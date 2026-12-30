import {releaseNotes} from '../shared/updates.ts'
import {inLanguage,terminalLanguage} from './language.ts'
import {locale} from '../shared/language.ts'
import {tr} from './i18n.ts'
import { resolve, join } from 'node:path'
import { readFileSync, writeFileSync, openSync, closeSync, lstatSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { checkRelease,downloadRelease } from './updates.ts'
import { roomVersion } from '../shared/types.ts'
import { selectOffer,newer } from '../shared/updates.ts'
import { startServer } from './http.ts'
import { qr } from './pair.ts'
import { reportTime } from './export.ts'
import { gitInput } from './git.ts'
import { doctor } from './doctor.ts'
import { backup, restore, privateDir } from './maintenance.ts'
import { probe } from './cli.ts'
import { configureTools,tools,locate } from './paths.ts'
import { launchLogin } from './login.ts'
import { userService, waitForNetwork } from './unit.ts'
import { installTool,release } from './installer.ts'
import { agentEnv } from './process.ts'
import { insist } from './validate.ts'
import { states, phases, nameOf,availableTeam,providers } from '../shared/types.ts'
import type { AssistantFeed } from '../shared/assistant.ts'
import type { Summary, CreateInput, View, Options,Info,Thinking } from '../shared/types.ts'

process.umask(0o077)
const usage=()=>tr('合流 · 智能体协作\n  ./room updates [--download 目录]     检查 GitHub 更新，可验证并保存 Linux 包，不更改运行实例\n  ./room setup codex|agy|claude         仅为当前合流实例安装缺失的 CLI，并引导登录\n  ./room login codex|agy|claude         在本机终端完成登录\n  ./room doctor [--tailscale] [--json] 检查独立运行条件\n  ./room start                         独立后台运行并打印一次性登录链接\n  ./room start --tailscale [--setup]   同时只在 tailscale0 上提供私网访问\n  ./room pair [--qr] [--viewer|--setup] [--ip 100.x.x.x]   为通用客户端生成独立配对码\n  ./room spaces                        列出项目编号\n  ./room pair --space 编号 --rights view,comment --hours 12  限项目、限时配对，可用 link\n  --rights                             view、download、comment、approve、delegate，以逗号分隔\n  --setup                              仅限本人设备。配对后 10 分钟内可安装缺失的官方 CLI\n  ./room devices | revoke 设备ID         查看已配对设备或撤销其权限\n  ./room serve [--tailscale [--wait-network]]  前台运行，私网模式可等待 tailscale0\n  ./room service-file [--tailscale] [文件.service]  生成用户级 systemd 配置，不注册或启动\n  ./room link [--setup]                生成新链接，十分钟内有效\n  ./room status | stop                 查看或停止本服务\n  ./room models [--refresh] [--json]  查看当前模型及支持的思考强度\n  ./room teams [--json]               查看已保存的常用团队\n  ./room backup 路径                   导出可迁移的对话和文件备份\n  ./room restore 路径                  在新建数据目录中恢复可信备份\n  ./room ask "给助理的消息" [--agent codex|antigravity|claude --count 3] [--team 名称] [--confirm-plan] [--space-name 名称]\n  ./room ask "继续提问" --reply-to 消息编号\n  ./room ask "补充内容" --room ID [--kind update|question|suggestion|next]\n  ./room inbox [--before 消息编号] [--json]   查看你的助理 回复、待处理请求和交付报告\n  ./room intake retry|cancel 请求ID           重试或撤回未分配的请求\n  ./room ls                            列出协作空间\n  ./room demo                          新建离线演示\n  ./room new "目标" [--title "标题"] [--check node|python|auto|static] [--confirm-plan]\n                      [--dispatch auto|single|team] [--team 名称] [--leader 智能体名]\n                      [--codex-model 标识] [--codex-effort auto|low|medium|high|…]\n                      [--antigravity-model 标识] [--antigravity-effort auto|low|medium|high|…]\n                      [--claude-model 标识] [--claude-effort auto|low|medium|high|…]\n  ./room preview --git 仓库 [--scope 目录]   列出本次 Git 导入的文件\n  ./room new "目标" --git 仓库 [--scope 目录] --include-files\n  ./room show ID [--json]              展示任务和最近消息\n  ./room say ID "消息" [--to a1|all]    发给智能体或补充任务说明\n  ./room queue ID "后续任务" [--auto]   在本轮交付后接续，默认手动开始\n  ./room pause|resume|cancel ID         控制协作\n  ./room resolve ID [答复]              处理当前决策\n  ./room export ID files|changes|patch|report|json 保存路径\n可选环境变量 HELIU_LANG（zh 或 en）、HELIU_DATA、HELIU_PORT（默认 47831）、HELIU_CONCURRENCY（默认 2）。\nID 支持无歧义的前缀。真实运行会使用所选 CLI 的账号额度。')

const dir=resolve(process.env.HELIU_DATA||join(homedir(),'.local','share','heliu'))
configureTools(dir)
const port=Number(process.env.HELIU_PORT||47831)
const concurrency=Number(process.env.HELIU_CONCURRENCY||2)
const web=resolve(import.meta.dirname,'../dist/web')
const config=()=>{
  const path=resolve(dir,'control.json')
  const st=lstatSync(path)
  insist(st.isFile()&&st.size<=8192&&(process.platform==='win32'||st.uid===process.getuid?.()&&!(st.mode&0o077)),tr('请核对本机控制文件的归属和访问权限。'))
  const value=JSON.parse(readFileSync(path,'utf8')) as {port:number;master:string;pid:number;tail?:string;fingerprint?:string}
  insist(Number.isInteger(value.pid)&&value.pid>0&&Number.isInteger(value.port)&&value.port>=1024&&value.port<=65535&&
    typeof value.master==='string'&&/^[\w-]{43}$/.test(value.master),tr('本机控制记录不完整。'))
  // Signal zero only tests existence/permission. Avoid sending the local
  // credential to a reused port after an unclean stop.
  try{process.kill(value.pid,0)}catch{throw new Error(tr('本地服务已停止，请核对运行状态。'))}
  return value
}
const flags=parseArgs({allowPositionals:true,options:{
  space:{type:'string',multiple:true},rights:{type:'string'},hours:{type:'string'},download:{type:'string'},setup:{type:'boolean'},tailscale:{type:'boolean'},'wait-network':{type:'boolean'},viewer:{type:'boolean'},ip:{type:'string'},qr:{type:'boolean'},auto:{type:'boolean'},
  title:{type:'string'},to:{type:'string'},check:{type:'string'},dispatch:{type:'string'},json:{type:'boolean'},git:{type:'string'},
  agent:{type:'string'},count:{type:'string'},room:{type:'string'},kind:{type:'string'},
  before:{type:'string'},'reply-to':{type:'string'},'space-name':{type:'string'},
  team:{type:'string'},leader:{type:'string'},refresh:{type:'boolean'},
  'claude-model':{type:'string'},'claude-effort':{type:'string'},
  'codex-model':{type:'string'},'codex-effort':{type:'string'},'antigravity-model':{type:'string'},'antigravity-effort':{type:'string'},
  scope:{type:'string',multiple:true},'confirm-plan':{type:'boolean'},'include-files':{type:'boolean'},help:{type:'boolean',short:'h'}
}})
const [command='serve',first,second,third]=flags.positionals
const opt=flags.values
async function req(path:string,data?:unknown) {
  const c=config()
  const reply=await fetch('http://127.0.0.1:'+c.port+'/api/'+path,{
    redirect:'error',signal:AbortSignal.timeout(path==='probe'?35000:20000),headers:{'Accept-Language':locale(),Authorization:'Bearer '+c.master,'Idempotency-Key':randomUUID(),'Content-Type':'application/json'},
    method:data===undefined?'GET':'POST',body:data===undefined?undefined:JSON.stringify(data)
  })
  if(!reply.ok)throw new Error((await reply.json() as {error:string}).error)
  return reply
}
async function api<T>(path:string,data?:unknown):Promise<T>{return (await req(path,data)).json() as Promise<T>}
async function running(){
  try{await req('info');return true}catch{return false}
}
async function printLink(remote=false){
  const host=remote?config().tail:'127.0.0.1'
  insist(host,tr('此服务仅在本机监听。需要私网访问时执行 ./room stop 再执行 ./room start --tailscale'))
  const scope=opt.space?.length?{spaces:opt.space,rights:opt.rights?.split(',')??['view'],hours:Number(opt.hours??24)}:undefined
  const {ticket,code,setup,restricted}=await api<{ticket:string;code?:string;setup?:boolean;restricted?:boolean}>('link',{viewer:!!scope||opt.viewer,remote,ip:opt.ip,setup:opt.setup,scope})
  if(scope)insist(restricted,tr('服务未确认项目限制，请先升级主机。'))
  if(opt.setup){
    insist(setup,tr('当前服务没有确认安装授权。请检查是否已升级。'))
    console.log(tr('仅限自己的设备。配对后的 10 分钟内，可以安装缺失的官方 CLI。授权不会允许远程登录账号。'))
  }
  if(remote){
    insist(code,tr('请升级服务端后重新生成配对码'))
    console.log(tr('配对服务器 · https://{0}:{1}',host,config().port))
    console.log(tr('证书 SHA-256 · {0}',config().fingerprint))
    console.log(tr('请在十分钟内将下方配对码填入一个客户端，只能使用一次。{0}',(scope?tr('（项目授权 · {0}）',scope.rights.join(',')):opt.viewer?tr('（只读）'):tr('（控制权限）'))))
    console.log(tr('配对码包含登录凭据，请勿分享、上传或发到群聊。'))
    if(opt.qr)console.log(qr(code).createASCII(1,4))
    console.log(code)
    return
  }
  console.log(`http://${host}:${config().port}/#ticket=${ticket}`)
  console.log(tr('登录链接仅供本人使用，十分钟内有效一次。'))
}
async function main(){
  if(opt.help||command==='help'){console.log(usage());return}
  insist(opt.download===undefined||command==='updates',tr('--download 仅用于 updates。'))
  if(command==='updates'){
    insist(!first&&Object.keys(opt).every(k=>['json','download'].includes(k))&&opt.download!=='',tr('用法 ./room updates [--download 目录] [--json]'))
    const r=await checkRelease()
    const available=newer(r.version,roomVersion)
    const pkg=selectOffer(r,process.platform,process.arch)
    const path=available&&opt.download?await downloadRelease(r,pkg.file,resolve(opt.download)):undefined
    if(opt.json)console.log(JSON.stringify({current:roomVersion,available,...pkg,path}))
    else{
      console.log(tr('本机 v{0} · GitHub v{1} · 更新清单签名已验证',roomVersion,r.version))
      if(available){
        console.log(releaseNotes(r).join('\n'))
        console.log(path?tr('已校验并保存到 {0}。未更改运行实例。',path):tr('可用 ./room updates --download 目录 保存 {0}',pkg.file))
      }else console.log(tr('暂无更新。'))
    }
    return
  }
  if(opt['wait-network'])insist(command==='serve'&&opt.tailscale,tr('--wait-network 只适用于 serve --tailscale。'))
  if(command==='service-file'){
    insist(process.platform==='linux',tr('生成 systemd 配置需要在 Linux 主机上运行。'))
    insist(flags.positionals.length<=2&&Object.keys(opt).every(k=>k==='tailscale'),tr('请使用 ./room service-file [--tailscale] [文件.service]'))
    const text=userService({home:homedir(),runtime:process.execPath,entry:resolve(process.argv[1]),data:dir,port,concurrency,tailscale:!!opt.tailscale})
    if(first===undefined){process.stdout.write(text);return}
    insist(/(?:^|\/)[A-Za-z0-9][A-Za-z0-9_.-]*\.service$/.test(first),tr('请选择以 .service 结尾的新文件。'))
    try{writeFileSync(first,text,{mode:0o600,flag:'wx'})}
    catch(e){
      if((e as NodeJS.ErrnoException).code==='EEXIST')throw new Error(tr('服务文件已存在，不会覆盖。请换一个路径，手动核对差异。'))
      throw e
    }
    console.log(tr('已生成用户级服务配置。尚未注册或启动服务。'))
    return
  }
  if(opt.space||opt.rights||opt.hours)insist(opt.space?.length&&['pair','link'].includes(command)&&!opt.setup&&!opt.viewer,tr('项目授权仅在 pair 或 link 中与 --space 一起使用，不兼容 --viewer 或 --setup'))
  if(command==='spaces'){
    const rooms=await api<Summary[]>('rooms')
    console.log([...new Map(rooms.filter(x=>x.space).map(x=>[x.space!.id,x.space!])).values()])
    return
  }
  if(opt.setup)insist(!opt.viewer&&['start','link','pair'].includes(command),tr('--setup 只能用于 start、link 或 pair，且不能与 --viewer 同用。'))
  if(command==='setup'||command==='login'){
    const tool=tools.find(v=>v===first||(v==='agy'&&first==='antigravity'))
    insist(tool&&!second,tr('请指定 codex、agy 或 claude'))
    insist(process.stdin.isTTY&&process.stdout.isTTY,tr('仅允许在运行服务的主机交互终端内操作。'))
    privateDir(dir)
    const existing=locate(tool)
    if(command==='login')insist(existing,tr('未检测到程序。请运行 ./room setup {0}',tool))
    if(await running()){
      const rooms=await api<Summary[]>('rooms')
      insist(!rooms.some(r=>r.engine==='live'&&r.status==='running'),tr('当前有真实任务正在运行，请先暂停，避免中途更换账号。'))
    }
    const provider=tool==='agy'?'antigravity':tool
    if(existing){
      const current=await probe(provider)
      insist(current.issue!=='binary',tr('已有 CLI 无法正常启动，请检查版本、文件权限和系统兼容性。不会覆盖该程序。'))
      console.log(tr('已检测到 {0} {1}，不会重复安装。',providers[provider],current.version))
      if(current.signedIn&&command==='setup'){
        console.log(tr('当前已登录。可直接在运行环境中重新检测。'))
        if(await running())await api('probe',{})
        return
      }
      if(command==='setup'){
        console.log(tr('登录已有程序可能更改此用户的 CLI 账号。请确认后运行 ./room login {0}',tool))
        return
      }
    }else if(command==='setup'){
      const spec=release(tool)
      console.log(tr('为合流独立安装 {0} {1}，来源 {2}。不会覆盖已有 CLI。',tool,spec.version,new URL(spec.url).hostname))
      let phase='',last=0
      await installTool(tool,new AbortController().signal,p=>{
        if(phase!==p.phase||Date.now()-last>2500){
          phase=p.phase;last=Date.now()
          console.log(p.phase==='download'?tr('已下载 {0} MiB',Math.ceil(p.bytes/1048576)):p.phase==='check'?tr('校验下载文件…'):tr('准备程序文件…'))
        }
      })
      console.log(tr('安装成功，接下来由官方 CLI 在这个终端完成登录。取消后可执行 ./room login {0}',tool))
    }
    if(tool==='claude')console.log(tr('将通过官方 Anthropic Console 登录 API，按用量单独计费。请勿用个人订阅替他人提供服务。'))
    launchLogin(tool)
    const authenticated=(await running())?(await api<Info>('probe',{})).cli[provider]?.signedIn:(await probe(provider)).signedIn
    insist(authenticated,tr('尚未检测到登录授权。请稍后重试 ./room login {0}',tool))
    console.log(tr('已确认 {0} 登录成功。可以在客户端中添加会话。',providers[provider]))
    return
  }
  if(command==='doctor'){
    const result=await doctor(!!opt.tailscale)
    console.log(opt.json?JSON.stringify(result,null,2):result.report.join('\n'))
    if(!result.ok)process.exitCode=1
    return
  }
  if(command==='backup'||command==='restore'){
    insist(first,tr('请指定备份文件路径'))
    if(command==='backup')console.log(tr('已备份 {0} 个协作空间。文件含明文资料，请加密保管，不含设备令牌或 CLI 会话。',backup(dir,first)))
    else console.log(tr('已恢复 {0} 个协作空间。请启动服务重新配对，再手动继续未完成的任务。',restore(dir,first)))
    return
  }
  if(command==='serve'){
    insist(Number.isInteger(port)&&port>=1024&&port<=65535,tr('端口范围应为 1024–65535'))
    insist(Number.isInteger(concurrency)&&concurrency>=1&&concurrency<=6,tr('全局并发范围应为 1–6'))
    if(opt['wait-network'])await waitForNetwork()
    const server=await startServer({dir,port,web,concurrency,tailscale:opt.tailscale})
    console.log(tr('合流已运行 · {0}',server.base))
    if(process.stdout.isTTY)console.log(tr('一次性登录链接 · {0}',server.link()))
    else console.log(tr('运行 ./room link 获取一次性登录链接。'))
    for(const sig of ['SIGINT','SIGTERM'] as const)process.once(sig,()=>void server.close())
    return
  }
  if(command==='start'){
    if(!await running()){
      privateDir(dir)
      const fd=openSync(join(dir,'service.log'),'a',0o600)
      const child=spawn(process.execPath,[process.argv[1],'serve',...(opt.tailscale?['--tailscale']:[])],{
        detached:true,cwd:homedir(),stdio:['ignore',fd,fd],
        env:{...agentEnv(),HELIU_DATA:dir,HELIU_PORT:String(port),HELIU_CONCURRENCY:String(concurrency)}
      })
      closeSync(fd)
      child.unref()
      for(let i=0;i<160;i++){
        await delay(180)
        if(await running())break
        if(child.exitCode!==null)break
      }
      insist(await running(),tr('无法启动，请检查 {0}',join(dir,'service.log')))
    }
    await printLink(opt.tailscale)
    return
  }
  if(command==='status'){
    if(!await running()){console.log(tr('合流未运行。'));return}
    const {master:_,...location}=config()
    const {presets,cli,...latest}=await api<Info>('info')
    const compact=Object.fromEntries(Object.entries(cli).map(([engine,{models,...state}])=>[engine,{...state,modelCount:models?.length??0}]))
    console.log(JSON.stringify({...location,dir,...latest,cli:compact,teams:presets?.length??0},null,2))
    return
  }
  if(command==='preview'){
    insist(opt.git,tr('请指定 --git 仓库目录'))
    const {files,head,skipped}=gitInput(opt.git,opt.scope)
    console.log(JSON.stringify({head,files:files.map(v=>v.path),skipped},null,2))
    return
  }
  insist(await running(),tr('合流未运行，请先执行 ./room start'))
  if(command==='link'){await printLink();return}
  if(command==='pair'){await printLink(true);return}
  if(command==='devices'){console.log(await api('devices'));return}
  if(command==='models'||command==='teams'){
    const info=await api<Info>(opt.refresh?'probe':'info',opt.refresh?{}:undefined)
    if(command==='teams'){
      if(opt.json)console.log(JSON.stringify(info.presets??[],null,2))
      else for(const t of info.presets??[])console.log(t.preferred?tr('默认'):'·',t.name,t.team.map(a=>a.name+' / '+(a.model||a.provider)+' · '+(a.effort||tr('默认'))).join(tr('，')))
    }else if(opt.json)console.log(JSON.stringify(info.cli,null,2))
    else for(const engine of ['codex','antigravity','claude'] as const){
      const c=info.cli[engine]
      if(!c)continue
      console.log(providers[engine],c.version,c.signedIn?'':tr('未登录'))
      for(const m of c.models??[])console.log(' ',m.id,'·',m.label,'·',m.levels.join(' / ')||tr('固定强度'))
      if(c.catalogNote)console.log(c.catalogNote)
    }
    return
  }
  if(command==='revoke'){insist(first,tr('请指定设备 ID'));console.log(await api('devices',{id:first}));return}
  if(command==='stop'){
    await api('stop',{})
    for(let i=0;i<50;i++){if(!(await running()))break;await delay(100)}
    console.log(tr('已向当前服务发送停止请求。'))
    return
  }
  if(['ask','inbox','intake'].includes(command)){
    const allowed=command==='inbox'?['before']:command==='ask'?
      ['agent','count','team','confirm-plan','space-name','room','kind','reply-to']:[]
    for(const [key,value] of Object.entries(opt)){
      insist((key==='json'||allowed.includes(key))&&value!=='',tr('请核对 ./room {0} 的选项 --{1}',command,key))
    }
  }
  if(command==='inbox'){
    insist(!first&&(!opt.before||/^[1-9]\d{0,14}$/.test(opt.before)),tr('用法 ./room inbox [--before 消息编号] [--json]'))
    const page=await api<AssistantFeed>('assistant'+(opt.before?'?before='+opt.before:''))
    if(opt.json){console.log(JSON.stringify(page,null,2));return}
    const plain=(v:string)=>v.replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/gu,'')
    for(const m of page.messages)console.log('#'+m.seq,reportTime(m.at)+' UTC',m.actor==='user'?tr('我'):tr('你的助理'),
      m.room?'['+m.room.slice(0,8)+' · '+plain(m.title??'')+']':'',plain(m.body))
    for(const item of page.pending)console.log(item.id,item.state,plain(item.title),plain(item.reason??''))
    if(page.earlier)console.log(tr('查看更早的消息 · ./room inbox --before {0}',page.messages[0].seq))
    return
  }
  if(command==='ask'||command==='intake'){
    let data:Record<string,unknown>
    if(command==='intake'){
      insist((first==='retry'||first==='cancel')&&second&&!third,tr('用法 ./room intake retry|cancel 请求ID'))
      data={op:first,id:second}
    }else{
      insist(first&&!second,tr('请先输入要发给助理的消息'))
      if(opt.room){
        insist(!opt.team&&!opt.agent&&!opt.count&&!opt['reply-to']&&!opt['space-name']&&!opt['confirm-plan'],tr('跟进任务时请沿用原有团队，与新需求分开发送。'))
        const matches=(await api<Summary[]>('rooms')).filter(r=>r.id.startsWith(opt.room!))
        insist(matches.length===1,tr('请用 ./room ls 核对唯一的协作空间 ID'))
        data={op:'follow',body:first,room:matches[0].id,cycle:matches[0].cycle,kind:opt.kind??'update'}
      }else{
        insist(!opt.kind&&(!opt.count||opt.agent)&&!(opt.team&&opt.agent),tr('跟进已有任务时请指定 --room。--agent 与 --team 只能选一个，--count 需要同时指定 --agent。'))
        const team=opt.team?(await api<Info>('info')).presets?.find(t=>t.name===opt.team):undefined
        insist(!opt.team||team,tr('请用 ./room teams 核对团队名称'))
        data={op:'send',body:first,provider:opt.agent==='agy'?'antigravity':opt.agent,count:opt.count?Number(opt.count):undefined,
          preset:team?.id,presetRev:team?.rev,spaceName:opt['space-name'],parent:opt['reply-to']?Number(opt['reply-to']):undefined,
          options:opt['confirm-plan']?{askPlan:true}:undefined}
      }
    }
    const result=await api<{id:string;rev:number}>('assistant',data)
    console.log(opt.json?JSON.stringify(result):tr('已提交 {0}，用 ./room inbox 查看回复。',result.id))
    return
  }
  if(command==='demo'||command==='new'){
    const data:CreateInput={title:opt.title,goal:first,engine:command==='demo'?'demo':'live'}
    const info=await api<Info>('info')
    if(command==='new'){
      const selected=info.presets?.find(t=>opt.team?t.name===opt.team:t.preferred)
      insist(!opt.team||selected,tr('找不到该常用团队，先用 ./room teams 核对名称'))
      const team=selected?.team??availableTeam(info.cli)
      for(const provider of ['codex','antigravity','claude'] as const){
        const model=opt[provider+'-model' as 'codex-model'|'antigravity-model'|'claude-model']
        const effort=opt[provider+'-effort' as 'codex-effort'|'antigravity-effort'|'claude-effort']
        if(model===undefined&&effort===undefined)continue
        const matches=team.filter(m=>m.provider===provider)
        insist(matches.length===1,tr('请为团队里的 {0} 保留一个智能体，或在客户端分别设置多个会话',providers[provider]))
        if(model!==undefined){matches[0].model=model;matches[0].effort=''}
        if(effort!==undefined)matches[0].effort=effort as Thinking
      }
      data.team=team
      data.leader=opt.leader?(team.find(m=>m.name===opt.leader)??team.find(m=>m.id===opt.leader))?.id:selected?.leader
      insist(!opt.leader||data.leader,tr('找不到指定的负责人'))
      data.options={...selected?.options,...(opt['confirm-plan']?{askPlan:true}:{}),
        ...(opt.check?{check:opt.check as Options['check']}:{}),...(opt.dispatch?{dispatch:opt.dispatch as Options['dispatch']}:{})}
    }
    if(opt.git){
      insist(command==='new'&&opt['include-files'],tr('先用 ./room preview 查看会交给模型的文件，然后显式添加 --include-files'))
      const input=gitInput(opt.git,opt.scope)
      data.files=input.files
      console.log(tr('已选取 {0} 个文件，跳过 {1} 个。基线 {2}',input.files.length,input.skipped.length,input.head))
    }
    console.log(info.assistant?await api('assistant',{...data,op:command==='demo'?'demo':'create'}):await api('rooms',data))
    return
  }
  const rooms=await api<Summary[]>('rooms')
  if(command==='ls'){
    if(opt.json)console.log(JSON.stringify(rooms,null,2))
    else for(const r of rooms) console.log(r.id.slice(0,8),states[r.status],r.done+'/'+r.count,phases[r.phase],r.title)
    return
  }
  const matches=rooms.filter(r=>r.id.startsWith(first??''))
  insist(first&&matches.length===1,tr('请用 ./room ls 查看任务并提供唯一的协作空间 ID'))
  const path='rooms/'+matches[0].id
  const view=await api<View>(path)
  if(command==='show'){
    if(opt.json){console.log(JSON.stringify(view,null,2));return}
    const r=view.room
    console.log(r.title,states[r.status],phases[r.phase],r.turns+'/'+r.options.maxTurns)
    for(const c of r.cards)console.log(c.id,c.state,nameOf(r,c.owner),c.title)
    for(const m of view.messages.slice(-10))console.log(nameOf(r,m.actor),m.body)
    if(r.gate)console.log(r.gate.reason)
    for(const t of r.queue??[])console.log(t.auto?tr('自动接续'):tr('待开始'),t.body.slice(0,80))
    return
  }
  if(command==='export'){
    insist(second&&third,tr('请提供导出类型与目标路径'))
    const data=await req(path+'/download?type='+encodeURIComponent(second))
    writeFileSync(third,new Uint8Array(await data.arrayBuffer()),{flag:'wx'})
    console.log(tr('已保存 {0}',third))
    return
  }
  insist(['say','pause','resume','cancel','resolve','queue'].includes(command),tr('请运行 ./room help 查看用法'))
  const action={op:command==='say'?'message':command,action:command==='queue'?'add':undefined,auto:opt.auto,
    body:second,gate:view.room.gate?.id,to:opt.to,cycle:view.room.cycle,kind:opt.to?'question':undefined}
  console.log(await api(path+'/actions',action))
}
inLanguage(terminalLanguage(process.env),()=>main().catch(error=>{console.error(tr('合流 · {0}',error.message));process.exitCode=1}))
