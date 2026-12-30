import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {join} from 'node:path'
import {writeFileSync} from 'node:fs'
import {networkInterfaces} from 'node:os'
import {once} from 'node:events'
import {createServer} from 'node:net'
import {promisify} from 'node:util'
import {execFile} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {startServer} from '../server/http.ts'
import {tempDir} from '../server/process.ts'
import {tailAddress} from '../server/devices.ts'
import {pairCode} from '../server/pair.ts'
import {info} from './support.ts'
import {createIdentity,material} from '../clients/desktop/identity.ts'
const tmp=tempDir()
const t='.tmp/tools/'
const cp=[tmp.dir,t+'json.jar',t+'zxing.jar'].join(':')
function run(command:string,args:string[]){
  const p=spawnSync(command,args,{stdio:'inherit'})
  if(p.status!==0)throw new Error('Test tool failed '+command)
}
try{
  run(process.execPath,['tests/pair-vectors.ts',tmp.dir])
  run(process.execPath,['tests/update-vectors.ts',tmp.dir])
  run(process.execPath,['scripts/client-profile.mjs',tmp.dir])
  run(t+'jdk/bin/javac',['-J-Xmx250m','-J-XX:ActiveProcessorCount=2','-encoding','UTF-8','-cp',cp,'-d',tmp.dir,join(tmp.dir,'Profile.java'),
    ...['Peer','HostBook','Network','UpdateChannel','UiText'].map(n=>'clients/android/src/'+n+'.java'),'tests/AndroidCheck.java'])
  const args=['-Xmx150m','-XX:ActiveProcessorCount=2','-cp',cp,'dev.heliu.room.AndroidCheck',join(tmp.dir,'pairs.json')]
  const server=await startServer({dir:tmp.dir,web:'',port:0,desktop:true,info})
  try{
    if(networkInterfaces().tailscale0){
      const host=tailAddress()
      const socket=createServer().listen({host,port:0,exclusive:true})
      await once(socket,'listening')
      const port=(socket.address() as {port:number}).port
      socket.close()
      const admin=server.desktop!
      await admin.attach(host,port,material(await createIdentity(host),host))
      const wrongPin=pairCode(host,port,randomBytes(32).toString('hex'),randomBytes(20).toString('base64url'),Date.now()+60000)
      const input=join(tmp.dir,'temporary.json')
      writeFileSync(input,JSON.stringify({invite:admin.offer(true).code,wrongPin}),{mode:0o600})
      const failed=await promisify(execFile)(t+'jdk/bin/java',[...args,input,'fail'],{timeout:30000})
      console.log(failed.stdout.trim().split('\n').at(-1))
      assert.equal(admin.status().devices.length,0)
      writeFileSync(input,JSON.stringify({invite:admin.offer(true).code,wrongPin}),{mode:0o600})
      args.push(input)
    }
    const r=await promisify(execFile)(t+'jdk/bin/java',args,{timeout:39000})
    console.log(r.stdout.trim())
    assert.equal(server.desktop!.status().devices.length,0)
  }finally{await server.close()}
}finally{tmp.clean()}
