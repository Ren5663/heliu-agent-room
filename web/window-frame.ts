// The Android shell owns keyboard resizing. The UI owns the cutout, system bars
// and every animated layer, so changes of shade never need a native round trip.
type Edge='left'|'top'|'right'|'bottom'
const edges:Edge[]=['left','top','right','bottom']
let ready:((upgraded:boolean)=>void)|undefined
export const firstFrame=new Promise<boolean>(resolve=>{ready=resolve})
let send:MessagePort|undefined
let tone=''
let lastDark:boolean|undefined

export function framePort(port:MessagePort,modern:boolean){
  if(!modern){ready?.(false);ready=undefined;return}
  send=port
  if(lastDark!==undefined)setBarIcons(lastDark)
}
export function acceptFrame(data:Record<string,unknown>){
  if(!send||data.type!=='frame')return false
  const ok=edges.every(key=>{
    const n=data[key]
    return typeof n==='number'&&Number.isSafeInteger(n)&&n>=0&&n<=4096
  })
  if(!ok||typeof data.upgraded!=='boolean'||typeof data.reduceMotion!=='boolean')return true
  const root=document.documentElement
  // Use only local, coarse WebView hints. Never send device capabilities to a
  // host. Live blur behind an entire moving panel is expensive on small GPUs.
  const memory=(navigator as Navigator&{deviceMemory?:number}).deviceMemory
  root.toggleAttribute('data-lightweight',navigator.hardwareConcurrency<=2||!!memory&&memory<=2)
  const scale=window.devicePixelRatio||1
  for(const edge of edges)root.style.setProperty('--frame-'+edge,((data[edge] as number)/scale)+'px')
  root.toggleAttribute('data-still',data.reduceMotion)
  ready?.(data.upgraded)
  ready=undefined
  return true
}
export function setBarIcons(dark:boolean){
  lastDark=dark
  const value=dark?'bars:dark':'bars:light'
  if(!send||tone===value)return
  send.postMessage(value)
  tone=value
}
export async function priorInstall(){
  if(location.origin==='https://appassets.androidplatform.net'){
    let timer:number|undefined
    // A slow WebView is not evidence of a clean install. Show the loading
    // screen after three seconds, but leave the upgrade decision pending.
    const timeout=new Promise<undefined>(resolve=>{timer=window.setTimeout(()=>resolve(undefined),3000)})
    try{return await Promise.race([firstFrame,timeout])}
    finally{clearTimeout(timer)}
  }
  if(location.protocol==='heliu:'&&location.hostname==='app'){
    const host=window as Window&{heliu?:{priorProfile?:boolean}}
    return host.heliu?.priorProfile===true
  }
  return false
}

export const reducedMotion=()=>document.documentElement.hasAttribute('data-still')||
  window.matchMedia('(prefers-reduced-motion: reduce)').matches
