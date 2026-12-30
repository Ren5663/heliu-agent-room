import {tr} from './i18n.ts'
export type Platform='macOS'|'Windows'|'Android'|'iOS'|'Linux'
export type HostEntry={id:string;name:string;address:string;pin:string;viewer?:boolean;expires?:number}
export interface PairedDevice {
  scope?:import('./studio.ts').Scope
  id:string
  name:string
  peer:string
  viewer:number
  created:number
  expires:number
}
export interface PendingInvite {code:string;expires:number;viewer:boolean;ip?:string;restricted?:boolean}
export type ToolName='codex'|'agy'|'claude'
export type Software={version:string;site:string;size?:number}
export type SetupProgress={
  id:string;tool:ToolName;phase:'download'|'check'|'unpack'|'done'|'failed';bytes:number;total?:number;error?:string
}
export interface SetupAccess {
  until:number
  software:Partial<Record<ToolName,Software>>
  installing?:SetupProgress
  occupied?:boolean
}
export interface LocalState {
  running:number
  waiting:number
  share?:{host:string;port:number;fingerprint:string;until:string}
  ticket?:number
  devices:PairedDevice[]
  tools:Record<'codex'|'agy'|'claude',{path:string;custom:boolean;managed?:boolean}>
  warning?:string
}
export interface HostDirectory {
  platform:Platform
  updates?:boolean
  active:string
  scope:string
  hosts:HostEntry[]
  vault:boolean
  warning?:string
  local?:LocalState
  software?:Partial<Record<ToolName,Software>>
  installing?:SetupProgress
  keepAwake?:boolean
  resumeLocal?:boolean
  canRestore?:boolean
}
export function activeLabel(d:HostDirectory){
  return d.active==='local'?tr('本机 · {0}',d.platform):d.hosts.find(h=>h.id===d.active)?.name||tr('选择主机')
}
export const desktopOps=['local/share','local/unshare','local/offer','local/cancel','local/revoke','local/preferences','local/stop','local/cli',
  'local/install','local/cancel-install','local/login','local/backup','local/restore'] as const
export const commonOps=['local/select','local/rename','local/forget'] as const
export type LocalPath='local/drafts'|'local/update'|'local/hosts'|'local/scan'|typeof desktopOps[number]|typeof commonOps[number]
