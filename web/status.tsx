import {DisplayButton,Landscape} from './appearance.tsx'
import {tr} from './i18n.ts'
import {stamp} from './format.ts'
import { useEffect, useRef, useState } from 'react'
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
  if(file.size>8*1024*1024||!['image/png','image/jpeg','image/webp'].includes(file.type))throw new Error(tr('请选择不超过 8 MiB 的二维码截图。'))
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
    if(!code)throw new Error(tr('未能识别二维码。请用清晰的截图，或直接粘贴配对码。'))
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
  const field=useRef<HTMLInputElement>(null)
  const confirm=useRef<HTMLButtonElement>(null)
  const profile=(()=>{if(native&&ticket)try{return decodePair(ticket)}catch{} })()
  // A complete code replaces the instructions with a fingerprint. Keep both
  // the fingerprint and the action in view, without granting a connection.
  // Leave focus alone while typing or correcting an invalid or expired code.
  useEffect(()=>{
    const input=field.current
    if(!handheld||!profile?.code||!input||document.activeElement!==input)return
    let cancelled=false
    void checkedPair(ticket).then(()=>{
      if(cancelled||input.value!==ticket||document.activeElement!==input)return
      input.blur()
      confirm.current?.scrollIntoView({block:'nearest'})
    },()=>{})
    return ()=>{cancelled=true}
  },[ticket,profile?.code])
  const submit=async()=>{
    // Keep the certificate and any connection error visible above the soft keyboard.
    if(document.activeElement instanceof HTMLInputElement)document.activeElement.blur()
    if(native&&!profile){set(tr('请完整复制自己主机生成的 HL1- 配对码。'));return}
    if(native)try{await checkedPair(ticket)}catch(e){set((e as Error).message);return}
    set('')
    await enter(profile?.code??ticket,alias.trim())
  }
  return <main className={profile?'login pair-ready':'login'}>
    <section>
      <div className="identity-row">{back?<button className="textbtn pair-back" type="button" disabled={busy} onClick={back}>{tr('返回主机列表')}</button>:<Brand/>}<DisplayButton icon/></div>
      {!profile&&<Landscape place="login"/>}
      <h1>{profile?tr('核对主机身份'):native?tr('连接你的主机'):tr('打开协作工作台')}</h1>
      {!profile&&<><p>{native?tr('先让两台设备加入同一个 Tailscale 私网，再从执行任务的主机获取配对码。'):tr('在运行服务的主机上获取一次性登录链接。')}</p>
      {native?<div className="pair-where"><div><b>{tr('电脑')}</b>{tr('这台电脑 → 主机与设备 → 共享给手机')}</div><div><b>VPS</b>{tr('在安装目录执行 ')}<code>./room pair --qr</code></div></div> :<pre>./room link</pre>}</>}
      <form onSubmit={e=>{e.preventDefault();void submit()}}>
        <label>{native?tr('一次性配对码'):tr('登录链接或一次性登录码')}<input ref={field} value={ticket} type="password" autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck="false" placeholder={native?tr('粘贴以 HL1- 开头的配对码'):tr('粘贴链接或登录码')} onChange={e=>{type(e.target.value);set('')}} maxLength={300}/></label>
        {native&&<>
          <input type="file" accept="image/png,image/jpeg,image/webp" hidden ref={file} onChange={async e=>{
            const image=e.target.files?.[0]
            if(!image)return
            e.target.value=''
            try{type(await scan(image));set('')}catch(err){set((err as Error).message)}
          }}/>
          <div className="pair-methods">
            {handheld&&<button className="textbtn readqr" type="button" disabled={scanning||busy} onClick={()=>void camera()}><ScanLine size={16}/>{scanning?tr('扫码中…'):tr('扫一扫')}</button>}
            <button className="textbtn readqr" type="button" onClick={()=>file.current?.click()}><QrCode size={16}/>{tr('从图片识别配对码')}</button>
          </div>
          {managed&&<label>{tr('主机别名 ')}<small>{tr('可选')}</small><input value={alias} onChange={e=>label(e.target.value)} placeholder={tr('例如 家里的 Mac、开发 VPS')} maxLength={32} autoComplete="off"/></label>}
        </>}
        {profile&&<div className="peer">
          <strong><Server size={15}/>{profile.host}:{profile.port}</strong>
          <small>{tr('请与自己的主机核对地址和证书指纹')}</small>
          <code>{profile.pin}</code>
          <small>{tr('本次配对码有效至 {0}',stamp(profile.expires))}</small>
        </div>}
        {(problem||error)&&<div className="warning" role="alert"><CircleAlert size={17}/>{problem||error}</div>}
        <button ref={confirm} className="primary pair-submit" disabled={busy||!ticket.trim()}>{busy?tr('正在连接…'):native?tr('配对并连接'):tr('进入工作台')}<ChevronRight size={16}/></button>
      </form>
      <div className="connection"><ShieldCheck size={14}/>{native?tr('首次连接核验证书 · 授权有效期 30 天'):tr('仅限本机或 SSH 隧道 · 链接只能使用一次')}</div>
      <UpdateButton/>
    </section>
  </main>
}
export function Environment({info,refresh,local=false,actions}:{info:Info;refresh:()=>Promise<void>;local?:boolean;actions?:(p:Provider)=>ReactNode}){
  const [busy,set]=useState(false)
  return <>
    <div className="flex between"><h3><Server size={17}/>{tr('{0} 运行环境',info.hostKind||tr('主机'))}</h3>{!info.viewer&&<button className="textbtn" disabled={busy} onClick={async()=>{set(true);try{await refresh()}finally{set(false)}}}><RefreshCw size={14} className={busy?'spin':''}/>{tr('重新检测')}</button>}</div>
    {local&&<div className="cli-intro"><h3><KeyRound size={16}/>{tr('安装 CLI 并登录')}</h3><p>{tr('只装了桌面应用？可以在这里安装对应的 CLI。合流使用独立目录，不会修改系统 PATH。已有 CLI 可直接使用。')}</p></div>}
    {!local&&!info.viewer&&info.cliSetup&&info.hostKind==='Linux'&&<div className="cli-intro">
      <h3><KeyRound size={16}/>{tr('安装 CLI 并登录')}</h3>
      {info.setup?<p>{tr('此设备可以在所选主机安装缺少的 CLI。{0}请在主机终端登录并授权。',info.setup.until?tr('本次安装授权截至 {0}。',stamp(info.setup.until)):'')}</p>:
        <p>{tr('可用下方的终端命令安装。如需在这里一键安装，请在主机执行 ')}<code>{native?'./room pair --setup':'./room link --setup'}</code>{tr('，再用新配对码或链接连接。临时授权有效期为 10 分钟。')}</p>}
    </div>}
    {agentChoices.filter(a=>info.cli[a.provider]).map(m=>{
      const c=info.cli[m.provider]
      return <section className="member-card" key={m.id}>
        <div className="flex"><Avatar a={m} size={35}/><div className="grow"><b>{providers[m.provider]}</b> <p>{c.version?tr('版本 {0}',c.version):c.installed?tr('版本未知'):tr('未检测到')}</p></div>
        <span className={c.signedIn?'green':'amber'}>{c.signedIn?tr('已登录'):c.issue==='subscription'?tr('需要 API 授权'):c.issue?tr('检测异常'):c.installed?tr('待登录'):tr('未安装 CLI')}</span></div>
        {c.issue&&<p className="amber" role="status">{c.issue==='subscription'?tr('当前 Claude 使用个人订阅登录，合流不会给它分配任务。重新登录可能影响其他工具，建议使用独立环境。'):c.issue==='binary'?tr('已找到 CLI，但无法正常启动。请检查程序来源、执行权限和系统兼容性。'):tr('暂时无法确认登录状态。请检查 CLI 版本、网络和账号授权，再重新检测。')}</p>}
        {c.signedIn&&c.models&&<p className="hint">{tr('{0} 个模型 · ',c.models.length)}{c.models.filter(m=>m.levels.length).length}{tr(' 个支持调整思考强度{0}',c.catalogAt?tr(' · 读取时间 {0}',stamp(c.catalogAt)):'')}</p>}
        {c.catalogNote&&<p className="hint">{c.catalogNote}</p>}
        {m.provider==='codex'&&<p className="hint">{tr('自动化任务建议使用 API 密钥，API 用量单独计费。')}</p>}
        {m.provider==='antigravity'&&<p className="hint">{tr('通过原版 CLI 执行任务。请限本人使用，勿共享订阅。')}</p>}
        {m.provider==='claude'&&<p className="hint">{tr('自动协作使用 Anthropic Console API 或受支持的云服务，费用单独结算。')}</p>}
        {actions?actions(m.provider):<SetupHelp info={info} provider={m.provider}/>}
      </section>
    })}
    <div className="detail-grid">
      <b><Cpu size={15}/>{tr('同时执行的任务上限')}</b><span>{tr('{0} 个回合',info.concurrency)}</span>
      <b><FileCheck2 size={15}/>{tr('隔离验收')}</b><span>{info.sandbox?tr('可用 · Node.js / Python'):tr('暂不可用，无法运行程序测试')}</span>
      <b><ShieldCheck size={15}/>{tr('连接方式')}</b><span>{local?tr('本机独立服务'):native?tr('Tailscale · 固定证书 HTTPS'):tr('回环地址 · 本机浏览器')}</span>
      {info.endpoint&&<><b>{tr('私网服务')}</b><span>{info.endpoint}</span></>}
      {info.certificate&&<><b>{tr('证书指纹')}</b><code>{info.certificate}</code></>}
      {info.deviceExpires&&<><b>{tr('授权到期')}</b><span>{stamp(info.deviceExpires)}</span></>}
      <b><KeyRound size={15}/>{tr('本机权限')}</b><span>{info.viewer?tr('只读查看'):tr('查看与控制')}</span>
    </div>
    <small className="hint">{tr('客户端 {0} · 服务端 {1}',roomVersion,info.version)}</small>
  </>
}
export function Machine({info,close,refresh,logout}:{info:Info;close:()=>void;refresh:()=>Promise<void>;logout:()=>void}){
  return <Modal close={close} title={tr('运行环境与设备')}><div className="padded">
    <DisplayButton/>
    <Environment info={info} refresh={refresh}/>
    <h3>{tr('配对另一台设备')}</h3>
    <p className="hint">{info.tailscale?tr('手机和电脑加入同一个 Tailscale 网络后，在 VPS 上运行下方命令。请为每台设备分别生成配对码。'):tr('当前服务只在回环地址上监听。请在服务端开启私网访问，再连接手机和电脑。')}</p>
    <pre>./room pair{'\n'}./room pair --viewer</pre>
    <p className="hint">{tr('本机登录有效期由服务器管理。可用 ./room devices 查看设备，用 ./room revoke 设备编号 撤销访问。')}</p>
    <div className="flex end"><button className="outline" onClick={logout}><LogOut size={15}/>{tr('退出或更换服务器')}</button></div>
  </div></Modal>
}
