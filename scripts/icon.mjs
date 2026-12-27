import { chromium } from 'playwright-core'
import { readFileSync,writeFileSync } from 'node:fs'
const input='data:image/svg+xml;base64,'+readFileSync('web/icon.svg').toString('base64')
const sizes=[16,24,32,48,64,128,256]
const extra=[512,1024]
const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--disable-background-networking']})
const data=[]
try{
  const page=await browser.newPage({viewport:{width:1030,height:1030}})
  await page.setContent('<style>*{margin:0}img{display:block}</style><img alt="" src="'+input+'">')
  for(const i of [...sizes,...extra]) {
    await page.locator('img').evaluate((img,i)=>{img.width=i;img.height=i},i)
    const png=await page.locator('img').screenshot({type:'png',omitBackground:true})
    if(sizes.includes(i))data.push(png)
    if(process.argv[3])writeFileSync(process.argv[3]+'/'+i+'.png',png)
  }
  if(process.argv[3]){
    await page.locator('img').evaluate(img=>{img.style.background='#106754';img.width=img.height=1024})
    writeFileSync(process.argv[3]+'/ios.png',await page.locator('img').screenshot({type:'png'}))
  }
}finally{await browser.close()}
let offset=6+16*data.length
const header=Buffer.alloc(offset)
header.writeUInt16LE(1,2)
header.writeUInt16LE(data.length,4)
for(const [i,file] of data.entries()){
  const p=6+i*16
  header[p]=header[p+1]=sizes[i]%256
  header.writeUInt16LE(1,p+4)
  header.writeUInt16LE(32,p+6)
  header.writeUInt32LE(file.length,p+8)
  header.writeUInt32LE(offset,p+12)
  offset+=file.length
}
writeFileSync(process.argv[2],Buffer.concat([header,...data]))
