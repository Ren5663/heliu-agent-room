import {chromium} from 'playwright-core'
import {readFileSync} from 'node:fs'
import {artwork} from '../../web/illustrations.mjs'
import {styles} from './data.mjs'

export async function cover(path,version) {
  // Render local artwork and fixed text only. No app sessions or profile data.
  const browser=await chromium.launch({
    executablePath:process.env.CHROMIUM||'/usr/bin/chromium',
    args:['--disable-dev-shm-usage','--disable-gpu','--disable-background-networking']
  })
  try {
    const page=await browser.newPage({viewport:{width:1200,height:630},offline:true,locale:'zh-CN'})
    const icon='data:image/svg+xml;base64,'+readFileSync('web/icon.svg').toString('base64')
    const samples=styles.map(([id])=>'<img alt="" src="'+artwork[id]+'">').join('')
    await page.setContent(`<!doctype html>
<html lang="zh-CN"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<style>
*{box-sizing:border-box}
body{margin:0;background:#f5f9ff;color:#132541;font-family:"Noto Sans CJK SC","Microsoft YaHei",system-ui,sans-serif}
header,main,footer{display:flex;align-items:center;justify-content:space-between}
header{margin:42px 56px;font-size:36px;font-weight:720}header img{vertical-align:middle;margin-right:14px}
small{color:#075abd;font-size:24px}
main{margin:64px 56px 72px}
h1{font-size:60px;line-height:1.25;margin:0 0 28px}em{font-style:normal;color:#075abd}
p{font-size:26px;color:#344867;margin:0}
main img{border-radius:22px;width:642px;height:241px}
footer{margin:0 56px;gap:14px}footer img{width:143px;height:65px;object-fit:cover;border-radius:6px}
</style><header><span><img width="58" height="58" alt="" src="${icon}">合流 Heliu</span><small>v${version}</small></header>
<main><div><h1>把任务交给<br><em>你的助理</em></h1><p>自托管的智能体协作平台</p></div>
<img src="${artwork.glass}" alt=""></main><footer>${samples}</footer></html>`)
    await page.evaluate(async()=>{
      await document.fonts.ready
      await Promise.all([...document.images].map(img=>img.decode()))
      if(document.documentElement.scrollHeight>630||document.documentElement.scrollWidth>1200)throw Error('Cover overflow')
    })
    await page.screenshot({path})
  } finally {await browser.close()}
}
