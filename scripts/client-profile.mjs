// Generate the same route policy in both native clients. Pairing supplies the server identity at runtime.
import { writeFileSync,mkdirSync } from 'node:fs'
import { join,resolve } from 'node:path'
import {get,post,csp} from '../shared/bridge.ts'
import {releaseProject,releaseRoot,updateKey,manifestName,versionPattern} from '../shared/updates.ts'
import {roomVersion} from '../shared/types.ts'
const strings={GET:get,POST:post,CSP:csp,PROJECT:releaseProject,RELEASES:releaseRoot,UPDATE_KEY:updateKey,MANIFEST:manifestName,VERSION_PATTERN:versionPattern,VERSION:roomVersion}
const out=resolve(process.argv[2]||'.tmp/profile')
mkdirSync(out,{recursive:true})
const swift='enum Profile {\n'+Object.entries(strings).map(([k,v])=>'    static let '+k+' = '+JSON.stringify(v)).join('\n')+'\n}\n'
writeFileSync(join(out,'Profile.swift'),swift)
let java='package dev.heliu.room;\nfinal class Profile {\n'
for(const [k,v] of Object.entries(strings))java+='    static final String '+k+' = '+JSON.stringify(v)+';\n'
writeFileSync(join(out,'Profile.java'),java+'}\n')
