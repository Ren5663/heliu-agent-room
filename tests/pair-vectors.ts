import {writeFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {randomBytes,createHash} from 'node:crypto'
import {pairCode} from '../server/pair.ts'

const root=process.argv[2]||'.tmp/vectors'
mkdirSync(root,{recursive:true})
const a=randomBytes(20).toString('base64url')
const b=randomBytes(20).toString('base64url')
const pin=randomBytes(32).toString('hex').toUpperCase()
const now=Date.now()+600000
const first=pairCode('100.75.13.2',47831,pin,a,now)
const second=pairCode('100.120.4.8',54321,pin,b,now)
const expired=pairCode('100.75.13.2',47831,pin,a,now-900000)
const wrong=Buffer.from(first.slice(4),'base64url')
wrong[0]=10
createHash('sha256').update(wrong.subarray(0,62)).digest().copy(wrong,62,0,4)
const publicHost='HL1-'+wrong.toString('base64url')
const key1=randomBytes(32).toString('base64url')
const key2=randomBytes(32).toString('base64url')
const vectors={first,second,expired,publicHost,pin,a,b,key1,key2,corrupt:first.slice(0,25)+(first[25]==='A'?'B':'A')+first.slice(26)}
writeFileSync(join(root,'pairs.json'),JSON.stringify(vectors),{mode:0o600})
