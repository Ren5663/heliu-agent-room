// Rebuild the offline viewer from reviewed, synthetic examples in the source tarball.
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import {defaults} from '../shared/types.ts'
import type {Info} from '../shared/types.ts'

const examples=['meeting','duration','context','travel','travel-en','ranges'].map(name=>{
  const source=(ext:string)=>readFileSync('examples/'+name+'.'+ext)
  const {view,files}=JSON.parse(source('json').toString('utf8'))
  const b64=(v:Buffer)=>v.toString('base64')
  const exports={files:b64(source('zip')),changes:b64(source('zip')),json:b64(Buffer.from(JSON.stringify(view,null,2))),patch:b64(source('patch')),report:b64(source('md'))}
  return {view,files,exports}
})
// Illustrative subset only. The connected app always reads the current server catalog.
const sample={installed:true,signedIn:true,help:'',version:''}
const playground:Info={version:'2.2.0',now:0,sandbox:true,concurrency:2,cli:{
  claude:{...sample,models:[{id:'sonnet',label:'Sonnet',levels:['low','medium','high']}]},
  codex:{...sample,models:[
    {id:'gpt-6.3-astra',label:'GPT-6.3-Astra',levels:['low','medium','high','xhigh','max','ultra','persistent'],defaultEffort:'low'},
    {id:'gpt-6.2-astra',label:'GPT-6.2-Astra',levels:['low','medium','high','xhigh','max','ultra'],defaultEffort:'low'},
    {id:'gpt-6.2-sol',label:'GPT-6.2-Sol',levels:['low','medium','high','xhigh','max','ultra'],defaultEffort:'medium'}
  ]},
  antigravity:{...sample,models:[
    {id:'gemini-4-neon',label:'Gemini Neon',levels:['low','medium','high','xhigh']},
    {id:'gemini-4-carbon',label:'Gemini Carbon',levels:['low','medium','high']},
    {id:'gemini-helium',label:'Gemini Helium',levels:['low','medium','high','xhigh']}
  ]}
},presets:[{id:'offline',rev:1,name:'Demo',leader:'a1',team:examples.at(-1)!.view.room.team,options:defaults,updatedAt:0,preferred:true}]}
const source=(name:string)=>readFileSync(join('dist/web',name),'utf8')
const css=source('app.css')
const inline='window.HELIU_EXAMPLE_SETUP='+JSON.stringify(playground).replaceAll('<','\\u003c')+';\nwindow.HELIU_SAMPLES='+JSON.stringify(examples).replaceAll('<','\\u003c')+';\n'+source('app.js').replace(/<\/script/gi,'<\\/script')
const digest=createHash('sha256').update(inline).digest('base64')
const icon='data:image/svg+xml;base64,'+Buffer.from(source('icon.svg')).toString('base64')
const html=source('index.html')
  .replace('<head>',()=>`<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${digest}'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'">`)
  .replace('/icon.svg',()=>icon)
  .replace('<link rel="stylesheet" href="/app.css">',()=>'<style>'+css+'</style>')
  .replace('<script src="/app.js" defer></script>',()=>'<script>'+inline+'</script>')
writeFileSync('dist/heliu-preview.html',html)
