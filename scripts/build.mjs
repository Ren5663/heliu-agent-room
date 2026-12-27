import {notices} from './notices.mjs'
import { build } from 'esbuild'
import { readFile, mkdir, copyFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
const dest='dist/web'
await mkdir(dest,{recursive:true})
const prod={bundle:true,metafile:true,minify:true,legalComments:'eof',logLevel:'warning'}
const [server,web]=await Promise.all([
  build({...prod,entryPoints:['server/main.ts'],outfile:'dist/app.mjs',platform:'node',target:'node24',format:'esm',minify:false,banner:{js:"import {createRequire as makeRequire} from 'node:module';const require=makeRequire(import.meta.url)"}}),
  build({...prod,entryPoints:['web/app.tsx'],outfile:dest+'/app.js',platform:'browser',target:'es2022',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}}),
  copyFile('web/index.html',dest+'/index.html'),
  copyFile('web/icon.svg',dest+'/icon.svg')
])
const ui=await notices(web)
await writeFile('dist/web-NOTICE.txt',ui)
await writeFile('dist/NOTICE.txt',await notices(server,web))
console.log('已构建 '+resolve('dist'))
