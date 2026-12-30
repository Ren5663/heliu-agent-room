import {tr} from './i18n.ts'
import 'reflect-metadata'
import {createPrivateKey,randomBytes} from 'node:crypto'
import {BasicConstraintsExtension,ExtendedKeyUsageExtension,ExtendedKeyUsage,KeyUsageFlags,KeyUsagesExtension,SubjectAlternativeNameExtension,X509CertificateGenerator} from '@peculiar/x509'
import {tailRange} from '../../server/devices.ts'
import {insist} from '../../server/validate.ts'

export interface SecretIdentity {cert:string;key:string}
import {verifiedLeaf} from '../../server/pinned.ts'
export {verifiedLeaf}
export function material(value:SecretIdentity,address:string){
  const cert=verifiedLeaf(value.cert,address)
  insist(cert.checkPrivateKey(createPrivateKey(value.key)),tr('本机共享密钥与证书不匹配。'))
  return {cert:Buffer.from(value.cert),key:Buffer.from(value.key),fingerprint:cert.fingerprint256,until:cert.validTo}
}
// Desktop has no dependency on a system openssl executable or a global trust store.
export async function createIdentity(host:string):Promise<SecretIdentity>{
  insist(tailRange(host),tr('只允许为 Tailscale 私网地址签发证书'))
  const alg={name:'ECDSA',namedCurve:'P-256',hash:'SHA-256'}
  const keys=await crypto.subtle.generateKey(alg,true,['sign','verify']) as CryptoKeyPair
  const cert=await X509CertificateGenerator.createSelfSigned({
    serialNumber:'01'+randomBytes(15).toString('hex'),
    name:'CN=Heliu private room',
    notBefore:new Date(Date.now()-60_000),
    notAfter:new Date(Date.now()+730*86400000),
    signingAlgorithm:alg,keys,
    extensions:[
      new BasicConstraintsExtension(false,undefined,true),
      new KeyUsagesExtension(KeyUsageFlags.digitalSignature,true),
      new ExtendedKeyUsageExtension([ExtendedKeyUsage.serverAuth]),
      new SubjectAlternativeNameExtension([{type:'ip',value:host}])
    ]
  })
  const key=createPrivateKey({key:Buffer.from(await crypto.subtle.exportKey('pkcs8',keys.privateKey)),format:'der',type:'pkcs8'})
  const result={cert:cert.toString('pem'),key:key.export({type:'pkcs8',format:'pem'}).toString()}
  material(result,host)
  return result
}
