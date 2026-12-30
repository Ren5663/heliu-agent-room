import {tr} from './i18n.ts'
import {existsSync,lstatSync,readFileSync,renameSync,writeFileSync,unlinkSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {ClientError,insist,obj,str} from '../../server/validate.ts'
import type {Overrides} from '../../server/paths.ts'
import type {HostEntry} from '../../shared/hosts.ts'
import type {Credential} from './transport.ts'
import {addressOf,validateTarget,validSecret} from './transport.ts'
import type {SecretIdentity} from './identity.ts'

export type Remote=Credential & {id:string;name:string;viewer:boolean;expires:number}
export interface Settings {
  format:1
  active:string
  hosts:Remote[]
  keepAwake:boolean
  resumeLocal:boolean
  overrides:Overrides
  identity?:SecretIdentity&{host:string}
}
export interface Seal {
  encryptStringAsync:(text:string)=>Promise<Buffer>
  decryptStringAsync:(sealed:Buffer)=>Promise<{result:string;shouldReEncrypt:boolean}>
}
function initial():Settings{
  return {format:1,active:'',hosts:[],keepAwake:false,resumeLocal:false,overrides:{}}
}
function validate(value:unknown):Settings{
  const state=obj(value) as unknown as Settings
  insist(state.format===1&&Array.isArray(state.hosts)&&state.hosts.length<=12,tr('保存的主机记录无效'))
  for(const h of state.hosts){
    validateTarget(h)
    insist(/^[a-f0-9-]{36}$/.test(h.id)&&validSecret(h.secret)&&typeof h.viewer==='boolean'&&Number.isSafeInteger(h.expires),tr('主机凭据无效'))
    label(h.name)
  }
  insist(new Set(state.hosts.map(h=>h.id)).size===state.hosts.length,tr('主机记录重复'))
  insist(typeof state.active==='string'&&['','local',...state.hosts.map(h=>h.id)].includes(state.active),tr('没有找到已保存的主机'))
  insist(typeof state.keepAwake==='boolean'&&typeof state.resumeLocal==='boolean',tr('无效的偏好设置'))
  const overrides=obj(state.overrides)
  for(const [k,v] of Object.entries(overrides))insist((k==='codex'||k==='agy'||k==='claude')&&typeof v==='string'&&v.length<4096,tr('CLI 路径无效'))
  if(state.identity)insist(['host','key','cert'].every(k=>typeof obj(state.identity)[k]==='string'),tr('证书存储无效'))
  return state
}
export function label(value:unknown) {
  const name=str(value,tr('主机名称'),32)
  insist(!/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(name)&&!/^(本机|这台电脑|this computer|local)$/i.test(name),tr('请使用可辨认的远程主机名称'))
  return name
}
export function publicEntry(h:Remote):HostEntry {
  return {id:h.id,name:h.name,address:addressOf(h),pin:h.pin,viewer:h.viewer,expires:h.expires}
}
// DPAPI and Keychain stay in Electron's main process. Missing cryptography never means plaintext.
export class Vault {
  state:Settings=initial()
  #file:string
  #seal?:Seal
  warning=''
  get persistent(){return !!this.#seal}
  #tail:Promise<void>=Promise.resolve()
  private constructor(root:string,seal?:Seal){
    this.#file=join(root,'connections.bin')
    this.#seal=seal
    if(!seal)this.warning=tr('系统安全存储不可用。配对仅在本次运行内保留，本机共享已锁定。')
  }
  static async open(root:string,seal?:Seal){
    const value=new Vault(root,seal)
    if(seal)await value.#load(seal)
    return value
  }
  async #load(seal:Seal){
    if(!existsSync(this.#file))return
    try{
      const st=lstatSync(this.#file)
      if(!st.isFile()||st.size>128*1024||process.platform!=='win32'&&(st.mode&0o077)!==0)throw new Error()
      const {result,shouldReEncrypt}=await seal.decryptStringAsync(readFileSync(this.#file))
      this.state=validate(JSON.parse(result))
      if(shouldReEncrypt)await this.change(()=>{})
    }catch{
      this.warning=tr('无法解锁已保存的连接，原文件保持不变。本次连接只在内存中保存，请检查系统安全存储。')
      this.state=initial()
      this.#seal=undefined
    }
  }
  // Serialize updates, including late 401 responses, so one asynchronously
  // sealed snapshot can never overwrite a more recent credential.
  change(apply:(draft:Settings)=>void){
    const task=this.#tail.then(()=>this.#change(apply))
    this.#tail=task.catch(()=>{})
    return task
  }
  flush(){return this.#tail}
  async #change(apply:(draft:Settings)=>void){
    const value=structuredClone(this.state)
    apply(value)
    validate(value)
    if(this.#seal){
      const temp=this.#file+'-'+randomUUID()
      try{
        const sealed=await this.#seal.encryptStringAsync(JSON.stringify(value))
        if(!sealed.length||sealed.length>128*1024)throw new Error('Invalid encrypted storage size')
        writeFileSync(temp,sealed,{mode:0o600,flag:'wx',flush:true})
        renameSync(temp,this.#file)
      }catch{
        try{unlinkSync(temp)}catch{}
        throw new ClientError(tr('无法加密保存连接，请检查钥匙串权限和可用磁盘空间。'))
      }
    }
    this.state=value
  }
  save(peer:Credential&{expires:number;viewer:boolean},alias:string){
    return this.change(s=>{
      const previous=s.hosts.find(h=>addressOf(h)===addressOf(peer)&&h.pin===peer.pin)
      const name=alias?label(alias):previous?.name||addressOf(peer)
      const id=previous?.id??randomUUID()
      s.hosts=[{...peer,id,name},...s.hosts.filter(h=>h.id!==id)]
      s.active=id
    })
  }
  forget(id:string,secret?:string){
    return this.change(s=>{
      if(secret&&!s.hosts.some(h=>h.id===id&&h.secret===secret))return
      s.hosts=s.hosts.filter(h=>h.id!==id)
      if(s.active===id)s.active=''
    })
  }
}
