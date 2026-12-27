import {notices} from './notices.mjs'
import {build} from 'esbuild'
import {readFile,mkdir,copyFile,writeFile} from 'node:fs/promises'
import {artwork} from './art.mjs'
const dir='dist/desktop'
const icons=artwork()
await mkdir(dir+'/web',{recursive:true})
const pkg=JSON.parse(await readFile('package.json','utf8'))
await writeFile(dir+'/package.json',JSON.stringify({name:'heliu',productName:'Heliu',version:pkg.version,main:'main.cjs'},null,2))
await copyFile(icons+'/256.png',dir+'/icon.png')
await copyFile('clients/desktop/preload.cjs',dir+'/preload.cjs')
for(const file of ['app.css','app.js','index.html','icon.svg'])await copyFile('dist/web/'+file,dir+'/web/'+file)
const result=await build({bundle:true,platform:'node',target:'node24',keepNames:true,metafile:true,
  legalComments:'eof',external:['electron'],entryPoints:['clients/desktop/main.ts','clients/desktop/worker.ts'],
  outdir:dir,outExtension:{'.js':'.cjs'},format:'cjs',logLevel:'warning'})
const ui=await readFile('dist/web-NOTICE.txt','utf8')
await writeFile(dir+'/NOTICE.txt',ui+'\n---------------\n\n'+await notices(result))
console.log('Desktop core '+pkg.version)
