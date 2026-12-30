import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes,createHash} from 'node:crypto'
import decoder from 'jsqr'
import {decodePair, checkedPair} from '../shared/pair.ts'
import {pairCode,qr} from '../server/pair.ts'
import {str,safeContent} from '../server/validate.ts'
import {redact} from '../server/process.ts'
test('不同服务器的配对码和二维码可由客户端完整读取，目标限定私网',async()=>{
  for(const [host,port] of [['100.64.0.8',1024],['100.127.255.254',65535]] as const){
    const expiry=Date.now()+600_000, pin=randomBytes(32),password=randomBytes(20)
    const code=pairCode(host,port,pin.toString('hex'),password.toString('base64url'),expiry)
    const matrix=qr(code)
    const size=matrix.getModuleCount(),scale=6
    const n=(size+8)*scale
    const pixels=new Uint8ClampedArray(n*n*4).fill(255)
    for(let r=0;r<size;r++)for(let c=0;c<size;c++)if(matrix.isDark(r,c)){
      for(let y=0;y<scale;y++)for(let x=0;x<scale;x++){
        const index=(((r+4)*scale+y)*n+(c+4)*scale+x)*4
        pixels.fill(0,index,index+3)
      }
    }
    const decode=decoder as unknown as (d:Uint8ClampedArray,w:number,h:number)=>{data:string}
    const read=decode(pixels,n,n)
    assert.equal(read.data,code)
    const result=decodePair(' '+read.data+'\n')
    assert.equal((await checkedPair(code)).host,host)
    await assert.rejects(checkedPair(code,expiry+20000),/过期/)
    await assert.rejects(checkedPair(code.slice(0,-1)+(code.endsWith('A')?'B':'A')),/校验失败/)
    assert.equal(result.host,host)
    assert.equal(result.port,port)
    assert.equal(result.pin.replaceAll(':','').toLowerCase(),pin.toString('hex'))
    assert.equal(result.expires,Math.floor(expiry/1000)*1000)
    assert.equal(Buffer.compare(password,result.data.slice(42,62)),0)
    assert.equal(Buffer.compare(createHash('sha256').update(result.data.slice(0,62)).digest().subarray(0,4),result.data.slice(62)),0)
    const outside=Uint8Array.from(result.data)
    outside[0]=127
    assert.throws(()=>decodePair('HL1-'+Buffer.from(outside).toString('base64url')),/Tailscale/)
    assert.throws(()=>decodePair(code.slice(0,-1)),/完整/)
    for(const secret of [code,'http://localhost:47831/#ticket='+password.toString('base64url'),'Bearer '+randomBytes(32).toString('base64url')]){
      assert.throws(()=>safeContent(secret),/凭据/)
      assert.throws(()=>str('请检查 '+secret,'目标'),/密钥/)
      assert.ok(!redact(secret).includes(secret.slice(-16)))
    }
  }
})
