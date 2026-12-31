import {useLayoutEffect,useRef,useSyncExternalStore} from 'react'
import type {ReactNode} from 'react'
import {tr} from './i18n.ts'

const narrow=window.matchMedia('(max-width: 1100px)')
function subscribe(change:()=>void){
  narrow.addEventListener('change',change)
  return ()=>narrow.removeEventListener('change',change)
}
export const useFloatingSidebar=()=>useSyncExternalStore(subscribe,()=>narrow.matches)

// The system owns the edge gesture. Only a swipe inside the open panel
// can dismiss it. Vertical pans, text selection and input stay native.
function attachSwipe(panel:HTMLElement,shade:HTMLElement,close:()=>void){
  type Drag={source:'pointer'|'touch';id:number;x:number;y:number;time:number;last:number;speed:number;width:number;offset?:number}
  let drag:Drag|undefined
  let block=0
  function reset(){
    drag=undefined
    delete panel.dataset.sliding
    delete shade.dataset.sliding
    panel.style.removeProperty('--slide')
    shade.style.removeProperty('--shade')
  }
  function start(e:Event,source:Drag['source'],id:number,x:number,y:number){
    if(drag)reset()
    block=0
    if((window.visualViewport?.scale??1)>1.01||
      (e.target instanceof Element&&e.target.closest('input,textarea,select,[contenteditable],[role=slider]'))||
      !window.getSelection()?.isCollapsed)return
    drag={source,id,x,y,last:x,time:e.timeStamp,speed:0,width:panel.offsetWidth}
  }
  function move(g:Drag,e:Event,px:number,py:number){
    const x=g.x-px,y=Math.abs(g.y-py)
    if(g.offset===undefined){
      if(Math.max(Math.abs(x),y)<8)return
      if(x<y*1.32)return reset()
      const value=getComputedStyle(panel).transform
      g.offset=value==='none'?0:-new DOMMatrixReadOnly(value).m41
      if(e.type==='pointermove'&&!panel.hasPointerCapture(g.id)){
        // A WebView can deliver the last coalesced event after the touch
        // has ended. In that case keep listening for the terminal event.
        try{panel.setPointerCapture(g.id)}catch{}
      }
      panel.dataset.sliding=shade.dataset.sliding=''
    }
    const dt=e.timeStamp-g.time
    if(dt>=10){
      g.speed=(g.last-px)/dt
      g.time=e.timeStamp
      g.last=px
    }
    if(e.cancelable)e.preventDefault()
    const distance=Math.min(g.width,Math.max(0,x+g.offset-5))
    panel.style.setProperty('--slide',-distance+'px')
    shade.style.setProperty('--shade',String(1-distance/g.width))
  }
  function finish(g:Drag,e:Event,x:number,y:number){
    move(g,e,x,y)
    if(drag!==g||g.offset===undefined)return reset()
    block=performance.now()+350
    const delta=g.x-x
    if(delta>=g.width*.32||delta>=42&&g.speed>.62&&e.timeStamp-g.time<85)close()
    reset()
  }
  // Android can cancel the pointer stream on a moving list row even while
  // the same finger is still down. Once touchstart arrives, follow just that
  // contact through touchend or a real touchcancel. Retain pointer support
  // for pens and clients without Touch Events.
  function down(e:PointerEvent){
    if(!e.isPrimary)return reset()
    if(e.button!==0||e.pointerType==='mouse'){block=0;return}
    start(e,'pointer',e.pointerId,e.clientX,e.clientY)
  }
  function pointer(e:PointerEvent){
    if(drag?.source!=='pointer'||e.pointerId!==drag.id)return
    if(e.type==='pointercancel')return reset()
    if(e.type==='pointerup')finish(drag,e,e.clientX,e.clientY)
    else move(drag,e,e.clientX,e.clientY)
  }
  function touch(e:TouchEvent){
    if(e.touches.length!==1)return reset()
    const t=e.touches[0]
    start(e,'touch',t.identifier,t.clientX,t.clientY)
  }
  function slide(e:TouchEvent){
    if(drag?.source!=='touch')return
    const end=e.type==='touchend'
    const t=end?e.changedTouches[0]:e.touches[0]
    if(e.touches.length!==(end?0:1)||!t||t.identifier!==drag.id)return reset()
    if(end)finish(drag,e,t.clientX,t.clientY)
    else move(drag,e,t.clientX,t.clientY)
  }
  function click(e:MouseEvent){
    if(e.detail&&performance.now()<block){e.preventDefault();e.stopPropagation()}
  }
  panel.addEventListener('pointerdown',down,true)
  panel.addEventListener('pointermove',pointer)
  panel.addEventListener('pointerup',pointer)
  panel.addEventListener('pointercancel',pointer)
  panel.addEventListener('touchstart',touch,{passive:true,capture:true})
  panel.addEventListener('touchmove',slide,{passive:false})
  panel.addEventListener('touchend',slide,{passive:false})
  panel.addEventListener('touchcancel',reset)
  panel.addEventListener('click',click,true)
  window.addEventListener('resize',reset)
  window.addEventListener('blur',reset)
  return ()=>{
    reset()
    panel.removeEventListener('pointerdown',down,true)
    panel.removeEventListener('pointermove',pointer)
    panel.removeEventListener('pointerup',pointer)
    panel.removeEventListener('pointercancel',pointer)
    panel.removeEventListener('touchstart',touch,true)
    panel.removeEventListener('touchmove',slide)
    panel.removeEventListener('touchend',slide)
    panel.removeEventListener('touchcancel',reset)
    panel.removeEventListener('click',click,true)
    window.removeEventListener('resize',reset)
    window.removeEventListener('blur',reset)
  }
}

export function Sidebar({floating,open,compact,setOpen,children}:{
  floating:boolean;open:boolean;compact:boolean;setOpen:(open:boolean)=>void;children:ReactNode
}){
  const panel=useRef<HTMLElement>(null)
  const shade=useRef<HTMLButtonElement>(null)
  const visible=floating?open:!compact
  const overlay=floating&&open
  useLayoutEffect(()=>{
    if(!floating&&open)setOpen(false)
    if(!overlay)return
    const el=panel.current!
    const trigger=document.querySelector<HTMLElement>('.barhead .hamburger')
    el.querySelector<HTMLButtonElement>('.closeSide')?.focus({preventScroll:true})
    const remove=attachSwipe(el,shade.current!,()=>setOpen(false))
    return ()=>{
      remove()
      // Wait until React removes inert from the content. A newly opened
      // dialog takes precedence over the original menu trigger.
      queueMicrotask(()=>{
        if(!el.classList.contains('expanded')&&!document.querySelector('dialog[open]'))
          trigger?.focus({preventScroll:true})
      })
    }
  },[floating,open,overlay,setOpen])
  return <>
    <button ref={shade} className="scrim" tabIndex={-1} aria-hidden={!overlay} disabled={!overlay}
      aria-label={tr('收起侧栏')} onClick={()=>setOpen(false)}/>
    <aside ref={panel} id="room-sidebar" className={'sidebar'+(overlay?' expanded':'')}
      aria-label={tr('协作空间')} inert={!visible} role={overlay?'dialog':undefined}
      aria-modal={overlay||undefined}>
      {children}
    </aside>
  </>
}
