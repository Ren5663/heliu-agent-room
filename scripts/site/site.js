'use strict'
const root=document.documentElement
const select=selector=>document.querySelector(selector)
const all=selector=>Array.from(document.querySelectorAll(selector))
const tabs=all('#views button')
const options=all('button[data-style]')
const selected=()=>tabs.find(el=>el.getAttribute('aria-selected')==='true')??tabs[0]
const zh=()=>root.lang==='zh-CN'
const read=key=>{try{return localStorage.getItem('heliu.'+key)}catch{return null}}
const save=(key,value)=>{try{localStorage.setItem('heliu.'+key,value)}catch{}}
const system=()=>((navigator.languages?.length?navigator.languages:[navigator.language])
  .find(name=>/^(en|zh)(-|$)/i.test(name))||'en').slice(0,2).toLowerCase()
const syncColor=()=>{
  select('meta[name=theme-color]').content=getComputedStyle(root).getPropertyValue('--surface').trim()
}
function applyTheme(id,mode){
  const active=options.find(el=>el.dataset.style===id)??options[0]
  for(const option of options)option.setAttribute('aria-pressed',String(option===active))
  root.dataset.art=active.dataset.style
  select('#art').src=active.querySelector('img').src
  const dark=mode==='dark'
  root.dataset.theme=dark?'dark':'light'
  select('#mode').setAttribute('aria-pressed',String(dark))
  select('#mode use').setAttribute('href',dark?'#sun':'#moon')
  syncColor()
}
function show(tab,focus=false){
  for(const el of tabs){
    el.setAttribute('aria-selected',String(el===tab))
    el.tabIndex=el===tab?0:-1
  }
  select('#gallery').setAttribute('aria-labelledby',tab.id)
  select('#caption').textContent=zh()?tab.dataset.zh:tab.dataset.en
  const name=tab.querySelector(zh()?'[lang=zh-CN]':'[lang=en]').textContent
  function screenshot(image,link,src,label){
    const target='assets/'+(zh()?'':'en-')+src+'.png'
    if(select(image).getAttribute('src')!==target)select(image).src=target
    select(link).href=target
    select(image).alt=name+' · '+label
  }
  screenshot('#screen','#desktop-view',tab.dataset.desk,zh()?'电脑端':'desktop')
  screenshot('#mobile','#phone-view',tab.dataset.phone,zh()?'手机端':'mobile')
  if(focus)tab.focus()
}
function language(lang){
  root.lang=lang==='zh'?'zh-CN':'en'
  const toggle=select('#language')
  toggle.textContent=zh()?'English':'简体中文'
  toggle.setAttribute('aria-label',toggle.textContent)
  toggle.lang=zh()?'en-US':'zh-Hans'
  document.title=zh()?'合流 · 你的助理与协作空间':'Heliu · Your assistant and collaboration spaces'
  select('#views').setAttribute('aria-label',zh()?'使用演示':'Product tour')
  for(const link of all('a.guide'))link.href=zh()?'guide.html':'guide.html#english'
  show(selected())
}
function init(){
  const lang=read('language')
  language(lang==='zh'||lang==='en'?lang:system())
  const theme=read('theme')
  const art=read('art')||(lang||theme?'pixel':'glass')
  applyTheme(art,theme)
  if(!read('art'))save('art',root.dataset.art)
}
for(const el of options)el.addEventListener('click',()=>{
  applyTheme(el.dataset.style,root.dataset.theme)
  save('art',el.dataset.style)
})
select('#mode').addEventListener('click',()=>{
  applyTheme(root.dataset.art,root.dataset.theme==='dark'?'light':'dark')
  save('theme',root.dataset.theme)
})
select('#language').addEventListener('click',()=>{
  const lang=zh()?'en':'zh'
  language(lang)
  save('language',lang)
})
for(const item of tabs)item.addEventListener('click',()=>show(item))
select('#views').addEventListener('keydown',event=>{
  const i=tabs.indexOf(selected()),n=tabs.length
  const directions={ArrowRight:(i+1)%n,ArrowLeft:(i+n-1)%n,Home:0,End:n-1}
  if(!Object.hasOwn(directions,event.key))return
  event.preventDefault()
  show(tabs[directions[event.key]],true)
})
const verify=select('#verify')
for(const button of all('button.digest'))button.addEventListener('click',()=>{
  // A pointer click in WebKit can leave focus on an earlier link. Give the
  // native dialog the correct return target when Escape or Close is used.
  button.focus({preventScroll:true})
  select('#filename').textContent=button.dataset.file
  select('#sum').textContent=button.dataset.sha
  select('#status').textContent=''
  verify.showModal()
})
select('#dismiss').addEventListener('click',()=>verify.close())
select('#copy').addEventListener('click',async()=>{
  const hash=select('#sum').textContent
  let msg=''
  try{
    await navigator.clipboard.writeText(hash)
    msg=zh()?'已复制':'Copied'
  }catch{
    const range=document.createRange()
    range.selectNodeContents(select('#sum'))
    document.getSelection()?.removeAllRanges()
    document.getSelection()?.addRange(range)
    msg=zh()?'请手动复制上方校验值':'Select and copy the value above'
  }
  if(select('#sum').textContent===hash)select('#status').textContent=msg
})
window.addEventListener('storage',event=>{
  if(event.key===null||['heliu.art','heliu.theme','heliu.language'].includes(event.key))init()
})
window.addEventListener('pageshow',event=>{if(event.persisted)init()})
window.addEventListener('languagechange',()=>{
  if(!['zh','en'].includes(read('language')))language(system())
})
init()
