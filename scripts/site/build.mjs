// Build a static GitHub Pages branch from reviewed screenshots and release files.
// This directory needs neither application data nor a server account.
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync,lstatSync,readFileSync,writeFileSync,copyFileSync,createReadStream} from 'node:fs'
import {resolve,join} from 'node:path'
import assert from 'node:assert/strict'
import {releaseProject} from '../../shared/updates.ts'
import {cover} from './cover.mjs'
import {artwork} from '../../web/illustrations.mjs'
import {styles,views,platforms} from './data.mjs'

const [output,assets]=process.argv.slice(2)
assert(output&&assets&&process.argv.length===4&&!existsSync(output),'Supply a new output directory and a release directory or --preview')
const preview=assets==='--preview'
const out=resolve(output)
const version=JSON.parse(readFileSync('package.json','utf8')).version
assert(/^\d+\.\d+\.\d+$/.test(version))
assert(/^[\w-]+\/[\w.-]+$/.test(releaseProject))
const repo='https://github.com/'+releaseProject
const url=repo+'/releases/download/v'+version+'/'
const [owner,name]=releaseProject.split('/')
const pages='https://'+owner.toLowerCase()+'.github.io/'+name+'/'
const product=platforms(version)
const expected=product.flatMap(([, , ,rows])=>rows.map(row=>row[0]))
const records=new Map()
if(!preview){
  for(const row of readFileSync(join(assets,'SHA256SUMS.txt'),'utf8').trimEnd().split('\n')){
    const match=/^([a-f0-9]{64})  ([a-zA-Z0-9._-]+)$/.exec(row)
    assert(match&&expected.includes(match[2])&&!records.has(match[2]))
    const [,hash,file]=match,full=join(assets,file)
    const stats=lstatSync(full)
    assert(stats.isFile()&&stats.size>0)
    const digest=createHash('sha256')
    for await(const block of createReadStream(full))digest.update(block)
    assert.equal(hash,digest.digest('hex'),file)
    records.set(file,{hash,size:stats.size})
  }
  assert.equal(records.size,expected.length)
}
const dir=preview?'dist':assets
const file=name=>join(dir,name)
execFileSync(process.execPath,['scripts/site-guide.mjs',file('Heliu-Guide.html'),out])
const copy=(src,to)=>{
  assert(lstatSync(src).isFile())
  copyFileSync(src,join(out,to))
}
const write=(path,body)=>writeFileSync(join(out,path),body,{flag:'wx'})
copy(file('heliu-preview.html'),'demo.html')
copy('web/icon.svg','assets/heliu.svg')
copy('scripts/site/site.js','site.js')
const vars=readFileSync('web/appearance.css','utf8').split('/* Keep pictures')[0]
assert(!vars.includes('url(')&&styles.every(([id])=>vars.includes('[data-art='+id+']')))
write('site.css',vars+readFileSync('scripts/site/site.css','utf8'))
for(const [id] of styles){
  const svg=decodeURIComponent(artwork[id].split(',')[1])
  // Glass uses gradients defined inside this SVG. No external references.
  const local=svg.replace(/url\(#([a-z]+)\)/g,(token,key)=>svg.includes('<linearGradient id="'+key+'"')?'':token)
  assert(svg.startsWith('<svg')&&!/<script|href=|<foreignObject|url\(|\son\w+=/i.test(local))
  write('assets/'+id+'.svg',svg)
}
function screenshot(image,lang) {
  if(lang==='zh')return image==='theme-1360-settings'?'zh-'+image:image
  if(image==='theme-1360-settings')return image
  return image.startsWith('tour-')?image.replace('tour-','tour-en-'):'en-'+image
}
for(const [,,,desk,mobile] of views){
  for(const lang of ['zh','en'])for(const image of [desk,mobile]){
    assert(/^[a-z0-9A-Z-]+$/.test(image))
    const source='.tmp/screens/'+screenshot(image,lang)+'.png'
    const png=readFileSync(source)
    assert.equal(png.readUInt32BE(0),0x89504e47)
    assert.equal(png.readUInt32BE(16)>png.readUInt32BE(20),image===desk,image)
    copy(source,'assets/'+(lang==='en'?'en-':'')+image.toLowerCase()+'.png')
  }
}
const escape=s=>s.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const text=(a,b)=>'<span lang="zh-CN">'+escape(a)+'</span><span lang="en">'+escape(b)+'</span>'
const icon=id=>'<svg aria-hidden="true"><use href="#'+id+'"/></svg>'
const buttons=styles.map(([id,zh,en])=>`<button type="button" data-style="${id}" aria-pressed="${id==='glass'}">
  <img width="160" height="60" src="assets/${id}.svg" alt="">${text(zh,en)}${icon('check')}</button>`).join('')
const tabs=views.map(([id,zh,en,desk,mobile,caption,alt],index)=>`<button id="tab-${id}" type="button" role="tab" aria-selected="${!index}"
 aria-controls="gallery" tabindex="${index?-1:0}" data-desk="${desk.toLowerCase()}" data-phone="${mobile.toLowerCase()}"
 data-zh="${escape(caption)}" data-en="${escape(alt)}">${text(zh,en)}</button>`).join('')
const download=([file,zh,en])=>{
  const record=records.get(file)
  const size=!record?'':record.size>=1048576?(record.size/1048576).toFixed(1)+' MiB':Math.ceil(record.size/1024)+' KiB'
  const verify=!record?'':`<button type="button" class="digest" data-file="${file}" data-sha="${record.hash}" aria-haspopup="dialog">
    ${icon('shield')}<span class="sr">${text('校验','Verify')} ${file}</span></button>`
  return `<div class="package"><a href="${url}${file}">${icon('down')}${text(zh,en)}<small>${size}</small></a>${verify}</div>`
}
const downloads=product.map(([title,zh,en,entries])=>`<section class="platform"><div><h3>${title||text(zh,en)}</h3>${title?'<p>'+text(zh,en)+'</p>':''}</div>
 <div>${entries.map(download).join('')}</div></section>`).join('')
const subs={VERSION:version,REPO:repo,PAGES:pages,FILES:url,THEMES:buttons,TABS:tabs,DOWNLOADS:downloads,CAPTION:text(views[0][5],views[0][6])}
for(const path of ['index.html','404.html','README.md']){
  const markup=readFileSync('scripts/site/'+(path==='README.md'?'branch.md':path),'utf8').replace(/@@([A-Z]+)@@/g,(_,name)=>{assert(Object.hasOwn(subs,name));return subs[name]})
  assert(!markup.includes('@@'))
  write(path,markup)
}
write('.nojekyll','')
await cover(join(out,'assets/cover.png'),version)
console.log('Static site',version,preview?'Preview only':records.size+' release files verified',views.length,'gallery views')
