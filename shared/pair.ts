import {tr} from './i18n.ts'
import {sha256} from '@noble/hashes/sha2.js'
// The trusted transfer is from the owner's host. The checksum only detects copy errors.
// 4 IPv4 octets | 2 port | 4 expiry | 32 certificate digest | 20 single-use ticket | 4 checksum
export function decodePair(input:string) {
  const code=input.replace(/\s+/g,'')
  if(!/^HL1-[a-zA-Z0-9_-]{88}$/.test(code))throw new Error(tr('请粘贴以 HL1- 开头的完整配对码。'))
  const data=Uint8Array.from(atob(code.slice(4).replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0))
  const view=new DataView(data.buffer)
  const host=Array.from(data.slice(0,4)).join('.')
  const port=view.getUint16(4)
  const expires=view.getUint32(6)*1000
  if(data[0]!==100||data[1]<64||data[1]>127||port<1024)throw new Error(tr('配对目标不在允许的 Tailscale 地址范围内。'))
  const pin=Array.from(data.slice(10,42),b=>b.toString(16).padStart(2,'0')).join(':').toUpperCase()
  return {host,port,pin,expires,code,data}
}

export async function checkedPair(value:string,now=Date.now()){
  const p=decodePair(value)
  const expected=sha256(p.data.slice(0,62))
  if(expected.subarray(0,4).some((b,i)=>b!==p.data[62+i]))throw new Error(tr('配对码校验失败，请重新复制完整配对码。'))
  if(p.expires<now-15000)throw new Error(tr('配对码已过期，请核对设备时间并重新生成。'))
  return p
}
