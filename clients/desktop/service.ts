import {startServer} from '../../server/http.ts'
import type {LocalState,PendingInvite} from '../../shared/hosts.ts'
import type {LocalAccess} from './transport.ts'
import type {Overrides,Tool} from '../../server/paths.ts'
import type {SecretIdentity} from './identity.ts'

export type Command=
  | {op:'boot';dir:string;overrides:Overrides}
  | {op:'transfer';mode:'backup'|'restore';dir:string;file:string}
  | {op:'close'|'status'|'detach'|'cancel'|'rescan'}
  | {op:'attach';host:string;port:number;identity:SecretIdentity}
  | {op:'offer';viewer:boolean;ip?:string;scope?:unknown}
  | {op:'revoke';id:string}
  | {op:'cli';tool:Tool;path?:string}
export type Reply={count?:number;status?:LocalState;invite?:PendingInvite;access?:LocalAccess;error?:string}
export interface Service {
  running:boolean
  send:(command:Command)=>Promise<Reply>
  close:()=>Promise<void>
}
export type Instance=Awaited<ReturnType<typeof startServer>>
