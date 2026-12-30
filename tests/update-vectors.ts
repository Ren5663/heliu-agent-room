import {createHash,generateKeyPairSync,sign} from 'node:crypto'
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {packages,releaseProject} from '../shared/updates.ts'
import type {Release} from '../shared/updates.ts'
import {pathToFileURL} from 'node:url'

export const sample=Buffer.from('Example release package\n')
export function record():Release{
  const asset={size:sample.length,sha256:createHash('sha256').update(sample).digest('hex')}
  return {schema:1,project:releaseProject,version:'27.10.1',notes:['更新测试'],notesEn:['Sample release'],windowsSigned:false,macNotarized:false,
    files:Object.fromEntries(packages.map(file=>[file,{...asset}]))}
}
export function fixture(post:unknown=record()){
  const pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'})
  const data=Buffer.from(JSON.stringify(post))
  const payload=data.toString('base64'),signature=sign('sha256',data,pair.privateKey).toString('base64')
  return {key:pair.publicKey,bytes:Buffer.from(JSON.stringify({payload,signature}))}
}
if(pathToFileURL(process.argv[1]).href===import.meta.url){
  const f=fixture()
  writeFileSync(join(process.argv[2],'release.json'),f.bytes)
  writeFileSync(join(process.argv[2],'release.sample'),sample)
  writeFileSync(join(process.argv[2],'release.pub'),f.key.export({format:'der',type:'spki'}))
}
