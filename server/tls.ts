import {tr} from './i18n.ts'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { X509Certificate, createPrivateKey } from 'node:crypto'
import { tailRange } from './devices.ts'
import { insist } from './validate.ts'

/** This identity is scoped to one installation. It is not installed in any OS trust store. */
export function identity(dir:string,address:string) {
  insist(tailRange(address),tr('远程地址必须为 tailscale0 上的 IPv4 地址'))
  const folder=join(dir,'tls')
  const keyPath=join(folder,'server.key'),certPath=join(folder,'server.crt')
  mkdirSync(folder,{recursive:true,mode:0o700})
  if(!existsSync(keyPath)&&!existsSync(certPath)){
    const r=spawnSync('/usr/bin/openssl',[
      'req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1','-sha256','-noenc',
      '-keyout',keyPath,'-out',certPath,'-days','730','-subj','/CN=Heliu private room',
      '-addext','subjectAltName=IP:'+address,'-addext','basicConstraints=critical,CA:FALSE',
      '-addext','keyUsage=critical,digitalSignature','-addext','extendedKeyUsage=serverAuth'
    ],{cwd:folder,timeout:8000,env:{PATH:'/usr/bin:/bin'},stdio:'ignore'})
    insist(r.status===0,tr('无法创建合流的独立 TLS 身份，请检查 openssl。'))
    chmodSync(keyPath,0o600)
  }
  insist(existsSync(keyPath)&&existsSync(certPath),tr('TLS 身份不完整，不会自动覆盖。'))
  insist((statSync(keyPath).mode&0o077)===0,tr('私钥权限过宽，需要仅限当前用户'))
  const key=readFileSync(keyPath)
  const cert=readFileSync(certPath)
  const x=new X509Certificate(cert)
  insist(x.checkIP(address)&&x.checkPrivateKey(createPrivateKey(key)),tr('TLS 证书与当前地址或私钥不匹配，请重新签发并为客户端更新固定证书。'))
  insist(Date.now()>=Date.parse(x.validFrom)&&Date.now()<Date.parse(x.validTo),tr('TLS 证书不在有效期内，请检查服务器时钟与证书。'))
  return {cert,key,fingerprint:x.fingerprint256,until:x.validTo}
}
