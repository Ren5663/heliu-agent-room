import {tr} from './i18n.ts'
import {createHash} from 'node:crypto'
import qrcode from 'qrcode-generator'
import {tailRange} from './devices.ts'
import {insist} from './validate.ts'
export function pairCode(host:string,port:number,fingerprint:string,ticket:string,expires:number){
  insist(tailRange(host)&&Number.isInteger(port)&&port>=1024&&port<=65535,tr('仅允许 Tailscale 上的独立服务端口'))
  const pin=Buffer.from(fingerprint.replaceAll(':',''),'hex')
  const secret=Buffer.from(ticket,'base64url')
  insist(pin.length===32&&secret.length===20,tr('无法生成有效的配对码'))
  const bytes=Buffer.alloc(66)
  bytes.set(host.split('.').map(Number))
  bytes.writeUInt16BE(port,4)
  bytes.writeUInt32BE(Math.floor(expires/1000),6)
  pin.copy(bytes,10)
  secret.copy(bytes,42)
  createHash('sha256').update(bytes.subarray(0,62)).digest().copy(bytes,62,0,4)
  return 'HL1-'+bytes.toString('base64url')
}
export function qr(code:string){
  const matrix=qrcode(0,'M')
  matrix.addData(code,'Byte')
  matrix.make()
  return matrix
}
