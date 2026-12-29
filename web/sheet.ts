// A scroll that started inside a list never turns into a dismissal when the
// list reaches its top halfway through a flick. Keep text selection and inputs native.
function atTop(target:Element,root:Element){
  for(let el:Element|null=target;el&&el!==root;el=el.parentElement){
    if(el.scrollTop>1&&el.scrollHeight>el.clientHeight&&/auto|scroll/.test(getComputedStyle(el).overflowY))return false
  }
  return true
}
type Drag={id:number;handle:boolean;x:number;y:number;lastY:number;lastTime:number;speed:number;height:number;dy:number}
export function attachSheet(dialog:HTMLDialogElement,dismiss:()=>void){
  const sheet=dialog.querySelector<HTMLElement>('.sheet')!
  const header=sheet.querySelector('header')!
  const viewport=window.visualViewport
  const reduced=window.matchMedia('(prefers-reduced-motion: reduce)')
  let gesture:Drag|undefined
  let timer:number|undefined
  let blockedClick=0
  function reset(){
    gesture=undefined
    dialog.removeAttribute('data-moving')
    dialog.style.removeProperty('--pull')
    dialog.style.removeProperty('--shade')
  }
  function resize(){
    if(gesture&&(Math.abs(gesture.height-dialog.offsetHeight)>3||viewport&&viewport.scale>1.01))reset()
    // Some WebViews pan the visual viewport over the layout when typing.
    if(viewport&&viewport.scale===1){
      const gap=Math.max(0,innerHeight-viewport.height-viewport.offsetTop)
      dialog.style.setProperty('--ime',gap+'px')
      dialog.style.setProperty('--visible',Math.max(120,viewport.height-8)+'px')
    }else{
      dialog.style.removeProperty('--ime')
      dialog.style.removeProperty('--visible')
    }
  }
  function start(id:number,handle:boolean,x:number,y:number,time:number){
    if(timer!==undefined||getComputedStyle(dialog).getPropertyValue('--bottom-sheet').trim()!=='1'||
      (viewport&&viewport.scale>1.01))return
    gesture={id,handle,x,y,lastY:y,lastTime:time,speed:0,dy:0,height:dialog.offsetHeight}
  }
  function move(g:Drag,x:number,y:number,e:Event){
    const dx=Math.abs(x-g.x),dy=y-g.y
    if(!dialog.hasAttribute('data-moving')){
      if(Math.max(dx,Math.abs(dy))<7)return
      if(dy<dx*1.25)return reset()
      dialog.dataset.moving='true'
    }
    if(e.cancelable)e.preventDefault()
    const dt=e.timeStamp-g.lastTime
    if(dt>=10){
      g.speed=(y-g.lastY)/dt
      g.lastTime=e.timeStamp
      g.lastY=y
    }
    g.dy=Math.min(g.height,Math.max(0,dy-5))
    dialog.style.setProperty('--pull',g.dy+'px')
    dialog.style.setProperty('--shade',String(.33*(1-g.dy/g.height)))
  }
  function finish(e:Event,x:number,y:number){
    // Android may coalesce most movement frames under load. Always use the
    // final coordinate, also handling a drag that reverses before release.
    if(gesture)move(gesture,x,y,e)
    const g=gesture
    if(!g||!dialog.hasAttribute('data-moving'))return reset()
    const fast=g.speed>.68&&e.timeStamp-g.lastTime<90&&g.dy>=46
    blockedClick=performance.now()+300
    if(g.dy<Math.max(56,Math.min(132,g.height*.23))&&!fast)return reset()
    if(e.cancelable)e.preventDefault()
    gesture=undefined
    dialog.removeAttribute('data-moving')
    dialog.style.setProperty('--pull','102%')
    dialog.style.setProperty('--shade','0')
    const done=()=>{timer=undefined;reset();dismiss()}
    if(reduced.matches)done()
    else timer=window.setTimeout(done,175)
  }
  // The header owns its pointer stream. Native WebViews may mark touch moves
  // non-cancelable, even though scrolling is disabled on a dedicated drag handle.
  function down(e:PointerEvent){
    if(!e.isPrimary)return reset()
    if(e.button!==0||e.pointerType==='mouse'||(e.target instanceof Element&&e.target.closest('button')))return
    start(e.pointerId,true,e.clientX,e.clientY,e.timeStamp)
    if(gesture)header.setPointerCapture(e.pointerId)
  }
  function track(e:PointerEvent){
    if(gesture?.handle&&gesture.id===e.pointerId)move(gesture,e.clientX,e.clientY,e)
  }
  function up(e:PointerEvent){
    if(gesture?.handle&&gesture.id===e.pointerId)finish(e,e.clientX,e.clientY)
  }
  function touch(e:TouchEvent){
    if(e.touches.length!==1)return reset()
    const target=e.target
    if(!(target instanceof Element)||header.contains(target)||target.closest('input,textarea,select,[contenteditable],video,[role=slider]'))return
    if(!atTop(target,sheet)||!document.getSelection()?.isCollapsed)return
    const t=e.touches[0]
    start(t.identifier,false,t.clientX,t.clientY,e.timeStamp)
  }
  function slide(e:TouchEvent){
    if(!gesture)return
    // A header drag uses pointer capture. Also consume its native touch
    // stream, or Chrome can treat the next deliberate tap as a fling stop.
    if(gesture.handle){
      if(e.cancelable&&dialog.hasAttribute('data-moving'))e.preventDefault()
      return
    }
    const t=e.touches[0]
    if(e.touches.length!==1||t.identifier!==gesture.id||
       !e.cancelable&&e.target instanceof Element&&!atTop(e.target,sheet))return reset()
    move(gesture,t.clientX,t.clientY,e)
  }
  function end(e:TouchEvent){
    // pointerup can precede touchend, including on a snap back.
    if(e.target instanceof Node&&header.contains(e.target)&&blockedClick&&e.cancelable)e.preventDefault()
    if(gesture&&!gesture.handle){
      const t=e.changedTouches[0]
      if(e.touches.length||!t||t.identifier!==gesture.id)reset()
      else finish(e,t.clientX,t.clientY)
    }
  }
  // Suppress only the compatibility click from the completed swipe. A fresh
  // pointer down (e.g. after cancelling a discard) is a deliberate new tap.
  function nextPress(){blockedClick=0}
  function click(e:MouseEvent){
    if(e.detail&&performance.now()<blockedClick){e.preventDefault();e.stopPropagation()}
  }
  resize()
  viewport?.addEventListener('resize',resize)
  viewport?.addEventListener('scroll',resize)
  header.addEventListener('pointerdown',down)
  header.addEventListener('pointermove',track)
  header.addEventListener('pointerup',up)
  header.addEventListener('pointercancel',reset)
  sheet.addEventListener('pointerdown',nextPress,true)
  sheet.addEventListener('click',click,true)
  sheet.addEventListener('touchstart',touch,{passive:true})
  sheet.addEventListener('touchmove',slide,{passive:false})
  sheet.addEventListener('touchend',end,{passive:false})
  sheet.addEventListener('touchcancel',reset)
  return ()=>{
    clearTimeout(timer)
    viewport?.removeEventListener('resize',resize)
    viewport?.removeEventListener('scroll',resize)
    header.removeEventListener('pointerdown',down)
    header.removeEventListener('pointermove',track)
    header.removeEventListener('pointerup',up)
    header.removeEventListener('pointercancel',reset)
    sheet.removeEventListener('pointerdown',nextPress,true)
    sheet.removeEventListener('click',click,true)
    sheet.removeEventListener('touchstart',touch)
    sheet.removeEventListener('touchmove',slide)
    sheet.removeEventListener('touchend',end)
    sheet.removeEventListener('touchcancel',reset)
  }
}
