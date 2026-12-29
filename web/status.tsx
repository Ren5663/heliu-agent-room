import {stamp} from './format.ts'
import { useRef, useState } from 'react'
import { ScanLine, Check, ChevronRight, CircleAlert, Cpu, FileCheck2, QrCode, KeyRound, LockKeyhole, LogOut, RefreshCw, Server, ShieldCheck } from 'lucide-react'
import { decodePair, checkedPair } from '../shared/pair.ts'
import decoder from 'jsqr'
import type {ReactNode} from 'react'
import {UpdateButton} from './updates.tsx'
import {SetupHelp} from './setup.tsx'
import type { Info,Provider } from '../shared/types.ts'
import { providers, agentChoices, roomVersion } from '../shared/types.ts'
import { Avatar, Brand, Modal } from './ui.tsx'
import { native,managed,handheld,operation } from './native.ts'
async function scan(file:File){
  if(file.size>8*1024*1024||!['image/png','image/jpeg','image/webp'].includes(file.type))throw new Error('请使用 8 MiB 内的二维码截图')
  const image=await createImageBitmap(file)
  try{
    const scale=Math.min(1,1600/Math.max(image.width,image.height))
    const canvas=document.createElement('canvas')
    canvas.width=Math.round(image.width*scale);canvas.height=Math.round(image.height*scale)
    const ctx=canvas.getContext('2d')!
    ctx.drawImage(image,0,0,canvas.width,canvas.height)
    const pixels=ctx.getImageData(0,0,canvas.width,canvas.height)
    const read=decoder as unknown as (data:Uint8ClampedArray,w:number,h:number)=>{data:string}|null
    const code=read(pixels.data,pixels.width,pixels.height)?.data
    if(!code)throw new Error('未能识别二维码，请选用清晰的截图或直接粘贴配对码')
    return (await checkedPair(code)).code
  }finally{image.close()}
}
export function Access({error,enter,busy,back}:{error:string;enter:(s:string,alias:string)=>Promise<void>;busy:boolean;back?:()=>void}){
  const [ticket,type]=useState('')
  const [alias,label]=useState('')
  const [scanning,reading]=useState(false)
  async function camera(){
    reading(true);set('')
    try{const result=await operation<{code:string}>('local/scan',{})
      type((await checkedPair(result.code)).code)
    }catch(e){set((e as Error).message)}
    finally{reading(false)}
  }
  const [problem,set]=useState('')
  const file=useRef<HTMLInputElement>(null)
  const profile=(()=>{if(native&&ticket)try{return decodePair(ticket)}catch{} })()
  const submit=async()=>{
    // Keep the certificate and any connection error visible above the soft keyboard.
    if(document.activeElement instanceof HTMLInputElement)document.activeElement.blur()
    if(native&&!profile){set('请完整复制自己主机生成的 HL1- 配对码');return}
    if(native)try{await checkedPair(ticket)}catch(e){set((e as Error).message);return}
    set('')
    await enter(profile?.code??ticket,alias.trim())
  }
  return <main className={profile?'login pair-ready':'login'}>
    <section>
      {back?<button className="textbtn pair-back" type="button" disabled={busy} onClick={back}>‹ 返回主机列表</button>:<Brand/>}
      <div className="login-mark"><LockKeyhole size={26}/></div>
      <h1>{profile?'核对主机身份':native?'连接你的主机':'打开协作工作台'}</h1>
      {!profile&&<><p>{native?'两台设备先连入同一 Tailscale 私网，再从运行任务的主机获取配对码。':'在运行服务的主机上获取一次性登录链接。'}</p>
      {native?<div className="pair-where"><div><b>电脑</b>本机 → 主机与设备 → 手机共享</div><div><b>VPS</b>在安装目录执行 <code>./room pair --qr</code></div></div> :<pre>./room link</pre>}</>}
      <form onSubmit={e=>{e.preventDefault();void submit()}}>
        <label>{native?'一次性配对码':'登录链接或一次性登录码'}<input value={ticket} type="password" autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck="false" placeholder={native?'粘贴以 HL1- 开头的配对码':'粘贴链接或登录码'} onChange={e=>{type(e.target.value);set('')}} maxLength={300}/></label>
        {native&&<>
          <input type="file" accept="image/png,image/jpeg,image/webp" hidden ref={file} onChange={async e=>{
            const image=e.target.files?.[0]
            if(!image)return
            e.target.value=''
            try{type(await scan(image));set('')}catch(err){set((err as Error).message)}
          }}/>
          <div className="pair-methods">
            {handheld&&<button className="textbtn readqr" type="button" disabled={scanning||busy} onClick={()=>void camera()}><ScanLine size={16}/>{scanning?'扫码中…':'扫一扫'}</button>}
            <button className="textbtn readqr" type="button" onClick={()=>file.current?.click()}><QrCode size={16}/>从图片识别配对码</button>
          </div>
          {managed&&<label>主机别名 <small>可选</small><input value={alias} onChange={e=>label(e.target.value)} placeholder="例如 家里的 Mac、开发 VPS" maxLength={32} autoComplete="off"/></label>}
        </>}
        {profile&&<div className="peer">
          <strong><Server size={15}/>{profile.host}:{profile.port}</strong>
          <small>请与自己的主机核对地址和证书指纹</small>
          <code>{profile.pin}</code>
          <small>本次配对码有效至 {stamp(profile.expires)}</small>
        </div>}
        {(problem||error)&&<div className="warning" role="alert"><CircleAlert size={17}/>{problem||error}</div>}
        <button className="primary pair-submit" disabled={busy||!ticket.trim()}>{busy?'正在连接…':native?'配对并连接':'进入工作台'}<ChevronRight size={16}/></button>
      </form>
      <div className="connection"><ShieldCheck size={14}/>{native?'首次连接校验证书 · 授权有效期 30 天':'仅限本机或 SSH 隧道 · 链接仅能使用一次'}</div>
      <UpdateButton/>
    </section>
  </main>
}
export function Environment({info,refresh,local=false,actions}:{info:Info;refresh:()=>Promise<void>;local?:boolean;actions?:(p:Provider)=>ReactNode}){
  const [busy,set]=useState(false)
  return <>
    <div className="flex between"><h3><Server size={17}/>{info.hostKind||'主机'} 运行环境</h3>{!info.viewer&&<button className="textbtn" disabled={busy} onClick={async()=>{set(true);try{await refresh()}finally{set(false)}}}><RefreshCw size={14} className={busy?'spin':''}/>重新检测</button>}</div>
    {local&&<div className="cli-intro"><h3><KeyRound size={16}/>CLI 安装与登录</h3><p>只装了桌面应用？在这里安装对应 CLI。合流将使用独立目录，不会更改系统 PATH。已有 CLI 可直接使用。</p></div>}
    {!local&&!info.viewer&&info.cliSetup&&info.hostKind==='Linux'&&<div className="cli-intro">
      <h3><KeyRound size={16}/>CLI 安装与登录</h3>
      {info.setup?<p>本设备可在所选主机安装缺失的 CLI。{info.setup.until?'本次安装授权截至 '+stamp(info.setup.until)+'。':''}请在主机终端授权登录。</p>:
        <p>使用下方终端命令安装。要在这里一键安装，可在主机执行 <code>{native?'./room pair --setup':'./room link --setup'}</code>，用新配对码或链接连接。临时授权有效期 10 分钟。</p>}
    </div>}
    {agentChoices.filter(a=>info.cli[a.provider]).map(m=>{
      const c=info.cli[m.provider]
      return <section className="member-card" key={m.id}>
        <div className="flex"><Avatar a={m} size={35}/><div className="grow"><b>{providers[m.provider]}</b> <p>{c.version?'版本 '+c.version:c.installed?'版本未知':'未检测到'}</p></div>
        <span className={c.signedIn?'green':'amber'}>{c.signedIn?'已登录':c.issue==='subscription'?'需 API 授权':c.issue?'检测异常':c.installed?'待登录':'未安装 CLI'}</span></div>
        {c.issue&&<p className="amber" role="status">{c.issue==='subscription'?'当前是 Claude 个人订阅登录，合流不会使用它派工。重新登录可能影响该账号的其他工具，建议使用独立环境。':c.issue==='binary'?'找到了 CLI，但程序没有正常启动。请检查程序来源、执行权限和系统兼容性。':'暂时无法确认登录状态。请检查 CLI 版本、网络和账号授权，再重新检测。'}</p>}
        {c.signedIn&&c.models&&<p className="hint">{c.models.length} 个模型 · {c.models.filter(m=>m.levels.length).length} 个支持指定强度{c.catalogAt?' · '+stamp(c.catalogAt)+' 读取':''}</p>}
        {c.catalogNote&&<p className="hint">{c.catalogNote}</p>}
        {m.provider==='codex'&&<p className="hint">自动化任务建议使用 API 密钥，按 API 用量另行收费。</p>}
        {m.provider==='antigravity'&&<p className="hint">使用原版 CLI 执行分工。请本人使用，不要共享订阅。</p>}
        {m.provider==='claude'&&<p className="hint">自动协作使用 Anthropic Console API 或受支持的云服务，费用单独结算。</p>}
        {actions?actions(m.provider):<SetupHelp info={info} provider={m.provider}/>}
      </section>
    })}
    <div className="detail-grid">
      <b><Cpu size={15}/>并发上限</b><span>{info.concurrency} 个回合</span>
      <b><FileCheck2 size={15}/>隔离验收</b><span>{info.sandbox?'可用 · Node.js / Python':'不可用，无法执行程序测试'}</span>
      <b><ShieldCheck size={15}/>连接方式</b><span>{local?'本机独立服务':native?'Tailscale · 固定证书 HTTPS':'回环地址 · 本机浏览器'}</span>
      {info.endpoint&&<><b>私网服务</b><span>{info.endpoint}</span></>}
      {info.certificate&&<><b>证书指纹</b><code>{info.certificate}</code></>}
      {info.deviceExpires&&<><b>授权到期</b><span>{stamp(info.deviceExpires)}</span></>}
      <b><KeyRound size={15}/>本机权限</b><span>{info.viewer?'只读观察':'查看与控制'}</span>
    </div>
    <small className="hint">客户端 {roomVersion} · 服务端 {info.version}</small>
  </>
}
export function Machine({info,close,refresh,logout}:{info:Info;close:()=>void;refresh:()=>Promise<void>;logout:()=>void}){
  return <Modal close={close} title="运行环境与设备"><div className="padded">
    <Environment info={info} refresh={refresh}/>
    <h3>配对另一台设备</h3>
    <p className="hint">{info.tailscale?'手机和电脑连接同一 Tailscale 网络后，在 VPS 运行下方命令。每台设备各自生成一次配对码。':'本服务当前仅在回环地址监听。在服务端启用私网访问后，可连接手机与电脑。'}</p>
    <pre>./room pair{'\n'}./room pair --viewer</pre>
    <p className="hint">本机登录有效期由服务器管理。可用 ./room devices 查看设备，./room revoke 设备ID 撤销访问。</p>
    <div className="flex end"><button className="outline" onClick={logout}><LogOut size={15}/>退出或更换服务器</button></div>
  </div></Modal>
}
