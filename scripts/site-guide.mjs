// Convert an approved single-file guide into a static, same-origin website.
// Usage: node scripts/site-guide.mjs dist/Heliu-Guide.html dist/web-guide
// Always create a fresh output directory. Do not rewrite an existing site.
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'

const [file,out]=process.argv.slice(2)
assert(file&&out&&process.argv.length===4,'Supply the offline guide and a new output directory')
const guide=readFileSync(file,'utf8')
assert(guide.includes("default-src 'none'; img-src data:;"))
assert(!/<(?:script|iframe|object|embed|form|base)\b/i.test(guide))
const assets=new Map()
const page=guide.replace('img-src data:;', "img-src 'self';")
  .replace(/<img src="data:image\/png;base64,([A-Za-z0-9+/=]+)"/g,(_,encoded)=>{
    const png=Buffer.from(encoded,'base64')
    assert(png.toString('base64')===encoded&&png.readUInt32BE(0)===0x89504e47)
    const name='guide-'+createHash('sha256').update(png).digest('hex')+'.png'
    assets.set(name,png)
    return '<img loading="lazy" decoding="async" src="assets/'+name+'"'
  })
assert(assets.size>0&&!page.includes('data:image/'))
assert.equal((page.match(/<img\b/g)||[]).length,(page.match(/<img loading="lazy"/g)||[]).length)
mkdirSync(out)
mkdirSync(join(out,'assets'))
for(const [name,bytes] of assets)writeFileSync(join(out,'assets',name),bytes,{flag:'wx'})
writeFileSync(join(out,'guide.html'),page,{flag:'wx'})
console.log('Site guide prepared',assets.size,'images',Buffer.byteLength(page),'HTML bytes')
