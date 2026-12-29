import type {Annotation,Mark} from '../shared/studio.ts'
import type {Engine} from './engine.ts'
import {insist,oneOf,num,obj,safePath,str} from './validate.ts'
import {library} from './library.ts'

export function annotations(engine:Engine,data:Record<string,unknown>){
  const s=engine.store,r=s.get(str(data.room,'批注所在的协作室',36,36))
  const book=library<Annotation>(s,'note')
  if(data.action==='resolve'){
    const prev=book.current(data)
    insist(prev.room===r.id,'批注不属于该协作室')
    const index=num(data.index,0,prev.marks.length-1,'批注序号')
    const marks=prev.marks.map((m,i)=>i===index?{...m,done:data.done===true}:m)
    return book.save({...prev,marks},prev)
  }
  insist(!r.archived&&r.engine==='live'&&r.status!=='cancelled'&&r.cycle===data.cycle,'任务已变化，请重新打开批注',409)
  insist(Array.isArray(data.marks)&&data.marks.length&&data.marks.length<=12,'一次请提交 1–12 条批注')
  const lines:string[]=[]
  const marks=data.marks.map((input,i):Mark=>{
    const item=obj(input),kind=oneOf(item.kind,['text','image','pdf'] as const,'批注类型')
    const path=safePath(item.path)
    const hash=str(item.hash,'内容版本',64,64)
    insist(/^[a-f0-9]{64}$/.test(hash),'文件版本错误')
    const text=str(item.text,'批注说明',600)
    const mark:Mark={kind,path,hash,text}
    let label=path
    if(kind==='text'){
      insist(r.files[path]===hash,'原文已更改，请核对旧批注并在新版本重新定位',409)
      const src=s.read(r.id,hash).split('\n')
      mark.line=num(item.line,1,src.length,'起始行')
      mark.end=num(item.end,mark.line,Math.min(src.length,mark.line+49),'结束行')
      mark.quote=src.slice(mark.line-1,mark.end).join('\n').slice(0,800)
      label+=' 第 '+mark.line+'–'+mark.end+' 行 · '+mark.quote.replaceAll('\n',' ').slice(0,120)
    }else if(kind==='image'){
      const a=obj(item.area),x=num(a.x,0,999,'横坐标'),y=num(a.y,0,999,'纵坐标')
      const w=num(a.w,1,1000-x,'宽度'),h=num(a.h,1,1000-y,'高度')
      mark.area={x,y,w,h}
      label+=' 截图区域（左 '+x/10+'%，上 '+y/10+'%，宽 '+w/10+'%，高 '+h/10+'%）'
    }else{
      mark.page=num(item.page,1,50000,'PDF 页码')
      label+=' 第 '+mark.page+' 页'
    }
    lines.push((i+1)+'. '+label+'〔'+hash.slice(0,8)+'〕\n'+text)
    return mark
  })
  const body='请按批注逐条核对并修改。仅提供本地媒体的位置和文字说明，没有发送原始媒体。\n'+lines.join('\n')
  insist(body.length<=4000,'批注合计超过 4000 字，请分批发送')
  const next=r.status==='finished'
  insist(!next||data.confirmNext===true,'交付后发送修改意见会启动下一期，请确认',409)
  insist(next||r.phase!=='done','请等交付后的答复完成')
  const updated=engine.control(r.id,next?{op:'next',body,cycle:r.cycle}:{op:'message',kind:'update',body,cycle:r.cycle})
  const item=book.save({room:r.id,cycle:r.cycle,targetCycle:updated.cycle,marks,supplement:next?undefined:updated.inbox?.at(-1)?.id},undefined,1000)
  return {id:item.id,rev:item.rev}
}
