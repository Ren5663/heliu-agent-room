import { createServer } from 'node:http'
import { createServer as createTLS } from 'node:https'
import type { Duplex } from 'node:stream'
import { identity } from './tls.ts'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import { once } from 'node:events'
import { Store } from './store.ts'
import { Engine } from './engine.ts'
import type { EngineConfig } from './engine.ts'
import { probe } from './cli.ts'
import { sandboxAvailable } from './checks.ts'
import type { Info } from '../shared/types.ts'
import { availableTeam,roomVersion } from '../shared/types.ts'
import { selectionError } from '../shared/models.ts'
import { ClientError, hash, insist, limits, obj, str } from './validate.ts'
import { download, publicRoom } from './export.ts'
import { redact } from './process.ts'
import {AssistedSetup} from './assisted.ts'
import type {installTool} from './installer.ts'
import { Devices, tailAddress, tailRange } from './devices.ts'
import { pairCode } from './pair.ts'
import { privateDir } from './maintenance.ts'
import {feed} from './conversation.ts'
import {readProfile} from './dispatch.ts'
import { listTeams,changeTeam } from './teams.ts'

const random=()=>randomBytes(32).toString('base64url')
const types:Record<string,string>={'index.html':'text/html; charset=utf-8','app.css':'text/css; charset=utf-8','app.js':'text/javascript; charset=utf-8','icon.svg':'image/svg+xml'}
export const version=roomVersion
function json(res:ServerResponse,value:unknown,status=200) {
  const data=JSON.stringify(value)
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Content-Length':Buffer.byteLength(data)})
  res.end(data)
}
async function body(req:IncomingMessage,max=limits.body) {
  insist(req.headers['content-type']?.split(';')[0]==='application/json','仅接受 JSON 请求',415)
  const data:Buffer[]=[]
  let size=0
  for await(const chunk of req) {
    size+=chunk.length
    insist(size<=max,'请求体过大',413)
    data.push(chunk)
  }
  let value:unknown
  try{value=JSON.parse(Buffer.concat(data).toString('utf8'))}catch {throw new ClientError('请求体格式错误')}
  return obj(value)
}
function headers(res:ServerResponse){
  res.setHeader('Cache-Control','no-store, max-age=0')
  res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'self'")
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Referrer-Policy','no-referrer')
  res.setHeader('X-Frame-Options','DENY')
  res.setHeader('Cross-Origin-Resource-Policy','same-origin')
  res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()')
}
type ServiceConfig=EngineConfig & {dir:string;web:string;port:number;info?:Info;tailscale?:boolean;desktop?:boolean;install?:typeof installTool}
type Identity=ReturnType<typeof identity>
interface Sharing {
  peer:ReturnType<typeof createTLS>
  sockets:Set<Duplex>
  host:string
  port:number
  tls:Identity
}
export async function startServer(cfg:ServiceConfig) {
  privateDir(cfg.dir)
  let pending:Promise<Info>|undefined
  let info:Info|undefined=cfg.info
  const inspect=async()=>{
    if(cfg.info)return cfg.info
    if(!pending) pending=Promise.all([probe('codex',true),probe('antigravity',true),probe('claude',true),cfg.desktop?false:sandboxAvailable()]).then(([codex,antigravity,claude,sandbox])=>{
      info={cli:{codex,antigravity,claude},cliSetup:true,sandbox,version,concurrency:cfg.concurrency??2,now:Date.now()}
      return info
    }).finally(()=>{pending=undefined})
    return pending
  }
  const capabilities=await inspect()
  const {dir,web}=cfg
  const assets=new Map((cfg.desktop?[]:Object.keys(types)).map(name=>[name,readFileSync(resolve(web,name))]))
  const tail=!cfg.desktop&&cfg.tailscale?tailAddress():undefined
  const store=new Store(dir)
  let sharing:Sharing|undefined
  let closing=false
  const master=random()
  const devices=new Devices(store)
  const assisted=!cfg.desktop&&process.platform==='linux'&&['x64','arm64'].includes(process.arch)?new AssistedSetup(devices,async probe=>{
    if(probe&&!closing)await inspect()
    if(!closing)store.events.emit('change','')
  },cfg.install):undefined
  if(assisted)store.events.on('revoked',id=>assisted.revoke(id))
  const clients=new Set<ServerResponse>()
  let engine:Engine
  const boot=random()
  let change=0
  let preferences=0
  store.events.on('change',(id:string)=>{change++;if(!id)preferences++})
  const stamp=()=>boot+'.'+change
  const listener=(req:IncomingMessage,res:ServerResponse,binding?:Sharing)=>{
    headers(res)
    handle(req,res,binding).catch(e=>{
      if(res.headersSent){res.end();return}
      if(e instanceof ClientError)json(res,{error:e.message},e.status)
      else{
        console.error('处理请求失败',redact(e instanceof Error?e.message:'未知错误').slice(0,160))
        json(res,{error:'服务内部错误，请检查服务日志'},500)
      }
    })
  }
  async function handle(req:IncomingMessage,res:ServerResponse,binding?:Sharing) {
    const host=req.headers.host||''
    const remote=!!binding
    // A request that began on a retired listener must never become a local request.
    const current=()=>!closing&&(!binding||binding===sharing)
    insist(current(),'连接已关闭',403)
    const source=remote?req.socket.remoteAddress!:'local'
    if(binding) insist(req.socket.localAddress===binding.host&&host===binding.host+':'+binding.port&&tailRange(req.socket.remoteAddress??''),'仅允许已连接的 Tailscale 客户端',403)
    else insist(/^(127\.0\.0\.1|localhost)(:\d{1,5})?$/.test(host),'仅支持回环地址',403)
    if(req.headers.origin)insist(req.headers.origin==='http://'+host,'禁止跨站请求',403)
    if(req.headers['sec-fetch-site']==='cross-site' && req.headers['sec-fetch-mode']!=='navigate')throw new ClientError('禁止跨站请求',403)
    insist(req.url?.startsWith('/')&&!req.url.startsWith('//')&&!req.url.includes('\\'),'请求路径无效')
    const url=new URL(req.url!,'http://'+host)
    const path=url.pathname
    const method=req.method
    if(remote){
      insist(!req.headers.origin&&req.headers['x-heliu-client']==='1'&&path.startsWith('/api/'),'仅允许固定证书的应用接口',403)
      if(method==='POST'&&path==='/api/session')insist(Number(req.headers['content-length'])<=2048,'配对请求过大',413)
    }
    if(method==='GET'&&path==='/health')return json(res,{ok:true,version})
    if(!cfg.desktop&&method==='GET'&&(path==='/'||assets.has(path.slice(1)))) {
      const name=path==='/'?'index.html':path.slice(1)
      res.writeHead(200,{'Content-Type':types[name]})
      res.end(assets.get(name))
      return
    }
    insist(path.startsWith('/api/'),'路径不存在',404)
    if(cfg.desktop&&!remote)insist(!req.headers.origin&&req.headers['x-heliu-client']==='1'&&!['/api/link','/api/stop','/api/devices','/api/session'].includes(path),'仅允许本机应用访问',403)
    if(path==='/api/session'&&method==='POST'){
      const data=await body(req,2048)
      insist(current(),'配对已关闭',403)
      return json(res,devices.pair(data.ticket,data.name,remote&&data.persist===true,source))
    }
    const auth=req.headers.authorization
    const token=auth?.startsWith('Bearer ')?auth.slice(7):''
    const owner=!remote&&token===master
    const device=owner?null:devices.get(token,source)
    insist(owner||device,remote?'授权已失效，请从主机获取新的配对码':'请通过服务器生成的登录链接打开',401)
    if(path==='/api/link'&&method==='POST') {
      insist(owner,'请在服务端生成登录链接',403)
      const data=await body(req)
      insist(data.remote!==true||sharing,'当前未开启 Tailscale 访问',409)
      insist(data.setup!==true||assisted,'此主机不支持临时安装授权')
      const ticket=devices.issue(data.viewer===true,data.remote===true,data.ip?str(data.ip,'IP',16):undefined,data.setup===true)
      const expires=devices.tickets.get(ticket)!.expires
      const code=data.remote===true&&sharing?pairCode(sharing.host,sharing.port,sharing.tls.fingerprint,ticket,expires):undefined
      return json(res,{ticket,code,expires,setup:data.setup===true})
    }
    if(path==='/api/stop'&&method==='POST') {
      insist(owner,'请在服务端停止服务',403)
      json(res,{ok:true})
      setImmediate(()=>void close())
      return
    }
    if(path==='/api/logout'&&method==='POST'){
      if(device)devices.drop(String(device.id))
      return json(res,{ok:true})
    }
    if(path==='/api/devices'){
      insist(owner,'仅服务器管理命令可查看或撤销设备',403)
      if(method==='GET')return json(res,devices.list().map(v=>({...v,setupUntil:devices.setupUntil(String(v.id))||undefined})))
      if(method==='POST')return json(res,{revoked:devices.drop(str((await body(req)).id,'设备 ID',60))})
    }
    if(method!=='GET')insist(!device?.viewer,'此设备仅可查看',403)
    const currentInfo=()=>({...info,assistant:!device?.viewer&&info?.assistant!==false,now:Date.now(),tailscale:!!sharing,viewer:!!device?.viewer,
      hostKind:process.platform==='win32'?'Windows':process.platform==='darwin'?'macOS':'Linux',
      setup:device&&!device.viewer?assisted?.view(String(device.id)):undefined,
      deviceExpires:device?.expires,endpoint:remote?host:undefined,certificate:binding?.tls.fingerprint,
      assistantProfile:device?.viewer||info?.assistant===false?undefined:readProfile(store),
      presets:device?.viewer?undefined:listTeams(store)})
    if(method==='GET') {
      if(path==='/api/sync'){
        const cursor=url.searchParams.get('cursor')
        if(cursor!==stamp())return json(res,{cursor:stamp(),changed:true,preferences})
        insist(clients.size<40,'连接过多，请稍后重试',429)
        clients.add(res)
        const done=()=>{
          clearTimeout(timer)
          if(res.writableEnded||res.destroyed)return
          if(!owner&&!devices.get(token,source))return json(res,{error:'此设备已撤销'},401)
          json(res,{cursor:stamp(),changed:cursor!==stamp(),preferences})
        }
        const revoked=(id:string)=>{if(id===device?.id)done()}
        const timer=setTimeout(done,device?Math.min(19000,Math.max(1,Number(device.expires)-Date.now())):19000)
        store.events.once('change',done)
        store.events.on('revoked',revoked)
        res.on('close',()=>{clearTimeout(timer);store.events.off('change',done);store.events.off('revoked',revoked);clients.delete(res)})
        return
      }
      if(path==='/api/info')return json(res,currentInfo())
      if(path==='/api/rooms')return json(res,store.list())
      if(path==='/api/assistant'){
        insist(!device?.viewer,'只读设备无法访问个人助理',403)
        const key=url.searchParams.has('before')?'before':'after'
        const cursor=url.searchParams.get(key)??'0'
        insist(/^[0-9]{1,15}$/.test(cursor)&&[...url.searchParams.keys()].every(k=>k===key),'对话游标无效')
        return json(res,feed(store,Number(cursor)*(key==='before'?-1:1)))
      }
      if(path==='/api/events'){
        insist(clients.size<40,'打开的页面太多',429)
        res.writeHead(200,{'Content-Type':'text/event-stream','Connection':'keep-alive','X-Accel-Buffering':'no'})
        res.write('event: ready\ndata: {}\n\n')
        clients.add(res)
        const notify=(id:string)=>{
          if(res.writableEnded||res.destroyed)return
          if(!owner&&!devices.get(token,source)){res.end();return}
          if(res.writableLength>65536){res.end();return}
          res.write('data: '+JSON.stringify(id?{id,rev:store.get(id).rev}:{id:'preferences'})+'\n\n')
        }
        const revoked=(id:string)=>{if(device?.id===id&&!res.writableEnded)res.end()}
        store.events.on('revoked',revoked)
        store.events.on('change',notify)
        const tick=setInterval(()=>{
          if(!owner&&!devices.get(token,source))res.end()
          else res.write(': ping\n\n')
        },15000)
        res.on('close',()=>{clearInterval(tick);clients.delete(res);store.events.off('revoked',revoked);store.events.off('change',notify)})
        return
      }
      const found=path.match(/^\/api\/rooms\/([a-f0-9-]{36})(?:\/(file|download))?$/)
      insist(found,'未找到接口',404)
      const cycle=url.searchParams.get('cycle')
      const r=cycle?store.past(found[1],Number(cycle)):store.get(found[1])
      if(found[2]==='file')return json(res,{content:store.read(r.id,str(url.searchParams.get('v'),'版本号',64,64))})
      if(found[2]==='download'){
        const kind=str(url.searchParams.get('type'),'导出类型',16)
        const file=download(store,r,kind)
        res.writeHead(200,{'Content-Type':file.mime,'Content-Disposition':`attachment; filename="heliu-${r.id.slice(0,8)}-${kind}.${file.ext}"`})
        res.end(file.data)
        return
      }
      if(!cycle&&(url.searchParams.has('after')||url.searchParams.has('before'))){
        const key=url.searchParams.has('before')?'before':'after'
        const value=url.searchParams.get(key)
        insist(value&&/^[0-9]{1,15}$/.test(value),'消息游标无效')
        return json(res,{room:publicRoom(r),...store.page(r.id,key,Number(value))})
      }
      return json(res,{room:publicRoom(r),messages:store.history(r.id).filter(m=>m.cycle<=r.cycle)})
    }
    insist(method==='POST','方法不可用',405)
    if(path==='/api/cli-setup'){
      insist(assisted&&device&&!device.viewer&&!cfg.desktop,'只能由获临时安装授权的设备执行。',403)
      const data=await body(req,512)
      insist(current()&&devices.get(token,source)?.id===device.id,'设备授权已失效',401)
      return json(res,assisted.run(String(device.id),String(req.headers['idempotency-key']??''),data))
    }
    if(path==='/api/probe') {
      const latest=await inspect()
      engine.config.sandbox=latest.sandbox
      insist(current()&&(owner||devices.get(token,source)),'设备授权已失效',401)
      store.events.emit('change','')
      return json(res,currentInfo())
    }
    const data=await body(req,path==='/api/teams'?32768:limits.body)
    insist(current()&&(owner||devices.get(token,source)),'设备授权已失效',401)
    const key=String(req.headers['idempotency-key']??'')
    let preferencesChanged=false
    const result=store.once(key,hash(path+'\n'+JSON.stringify(data)),()=>{
      if(path==='/api/assistant')return engine.assistant(data)
      if(path==='/api/teams'){
        preferencesChanged=true
        return changeTeam(store,data,info!.cli)
      }
      let target
      if(path==='/api/rooms') {
        target=engine.create(data.team===undefined?{...data,team:availableTeam(info!.cli)}:data)
        if(target.engine==='live'&&!cfg.invoke) {
          if(['node','python'].includes(target.options.check))insist(info!.sandbox,'当前主机无法隔离执行测试',409)
          if(cfg.desktop&&target.options.check!=='static')insist(false,'桌面主机只接受静态验收，请在运行设置选择静态检查。',409)
        }
      } else {
        const found=path.match(/^\/api\/rooms\/([a-f0-9-]{36})\/actions$/)
        insist(found,'未找到接口',404)
        target=engine.control(found[1],data)
      }
      if(target.engine==='live'&&(path==='/api/rooms'||data.op==='engine'||data.op==='add')){
        const changed=path==='/api/rooms'?target.team:data.op==='add'?target.team.slice(-1):target.team.filter(m=>m.id===data.actor)
        for(const agent of changed){
          const capability=info!.cli[agent.provider]
          if(!cfg.invoke)insist(capability.signedIn,agent.name+' 未登录或未安装，请先登录再刷新检测。',409)
          const problem=selectionError(agent,capability)
          insist(!problem,agent.name+' · '+problem,409)
        }
      }
      return {id:target.id,rev:target.rev}
    })
    if(preferencesChanged)store.events.emit('change','')
    return json(res,result)
  }
  const authfile=resolve(dir,'control.json')
  const server=createServer({requestTimeout:30000,headersTimeout:12000},listener)
  let base=''
  let acquiring=false
  let desktopTicket=''
  async function attach(host:string,port:number,tls:Identity){
    insist(!closing&&!sharing&&!acquiring,'请关闭现有共享后再更改地址')
    insist(tailRange(host)&&Number.isInteger(port)&&port>=1024&&port<=65535,'只允许在 Tailscale IPv4 高端口上共享')
    acquiring=true
    try{
      const peer=createTLS({key:tls.key,cert:tls.cert,minVersion:'TLSv1.2',handshakeTimeout:8000,requestTimeout:30000,headersTimeout:12000})
      const state:Sharing={peer,sockets:new Set(),host,port,tls}
      peer.on('request',(req,res)=>listener(req,res,state))
      peer.on('connection',socket=>{
        if(sharing!==state){socket.destroy();return}
        state.sockets.add(socket)
        socket.once('close',()=>state.sockets.delete(socket))
      })
      peer.maxConnections=64
      peer.listen({host,port,exclusive:true})
      await once(peer,'listening')
      if(closing){peer.close();throw new Error('服务正在关闭')}
      sharing=state
      peer.on('error',()=>{if(sharing===state)void detach()})
      store.events.emit('change','')
    }finally{acquiring=false}
  }
  function cancelPair(){
    if(desktopTicket)devices.tickets.delete(desktopTicket)
    desktopTicket=''
  }
  async function detach(){
    const state=sharing
    if(!state)return
    sharing=undefined
    desktopTicket=''
    for(const [id,t] of devices.tickets)if(t.remote)devices.tickets.delete(id)
    const stopped=new Promise<void>(done=>state.peer.close(()=>done()))
    for(const socket of state.sockets)socket.destroy()
    state.peer.closeAllConnections()
    if(!closing)store.events.emit('change','')
    await stopped
  }
  function offer(viewer:boolean,ip?:string){
    insist(sharing&&!closing,'请先打开 Tailscale 共享')
    cancelPair()
    desktopTicket=devices.issue(viewer,true,ip)
    const expires=devices.tickets.get(desktopTicket)!.expires
    return {code:pairCode(sharing.host,sharing.port,sharing.tls.fingerprint,desktopTicket,expires),expires,viewer,ip}
  }
  function status(){
    const state=sharing
    const ticket=devices.tickets.get(desktopTicket)
    const rooms=store.list()
    return {
      running:rooms.filter(s=>s.status==='running').length,
      waiting:rooms.filter(s=>s.status==='waiting').length,
      devices:devices.list(),
      ticket:ticket&&ticket.expires>Date.now()?ticket.expires:undefined,
      share:state?{host:state.host,port:state.port,fingerprint:state.tls.fingerprint,until:state.tls.until}:undefined
    }
  }
  try{
    server.listen({host:'127.0.0.1',port:cfg.desktop?0:cfg.port,exclusive:true})
    await once(server,'listening')
    const addr=server.address()
    if(!addr||typeof addr==='string')throw new Error('无法启动本地服务')
    base='http://127.0.0.1:'+addr.port
    const tls=tail?identity(dir,tail):undefined
    if(tail&&tls)await attach(tail,addr.port,tls)
    if(!cfg.desktop){
      const tmpfile=authfile+'.'+process.pid
      writeFileSync(tmpfile,JSON.stringify({master,port:addr.port,pid:process.pid,tail,fingerprint:tls?.fingerprint,expires:tls?.until}),{mode:0o600,flag:'wx'})
      renameSync(tmpfile,authfile)
    }
    engine=new Engine(store,{...cfg,sandbox:capabilities.sandbox,capabilities:()=>info!.cli})
  }catch(e){
    closing=true
    await detach()
    if(server.listening)server.close()
    store.close()
    throw e
  }
  let termination:Promise<void>|undefined
  async function shutdown(){
    closing=true
    const peer=detach()
    const stopped=new Promise<void>(done=>server.close(()=>done()))
    for(const r of clients)r.end()
    server.closeAllConnections()
    await Promise.all([stopped,peer,assisted?.close()])
    await engine.shutdown()
    if(!cfg.desktop)try{unlinkSync(authfile)}catch{}
    store.close()
  }
  function close(){return termination??=shutdown()}
  // The owner key never goes to the renderer or the filesystem on desktop.
  const desktop=cfg.desktop?{master,attach,detach,status,offer,cancelPair,revoke:(id:string)=>devices.drop(id)}:undefined
  return {store,engine,base,tail,link:()=>base+'/#ticket='+devices.issue(),close,desktop}
}
