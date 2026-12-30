import {tr} from './i18n.ts'
import type {Annotation,Mark} from '../shared/studio.ts'
import type {Engine} from './engine.ts'
import {insist,oneOf,num,obj,safePath,str} from './validate.ts'
import {library} from './library.ts'

export function annotations(engine:Engine,data:Record<string,unknown>){
  const s=engine.store,r=s.get(str(data.room,tr('批注所在的协作空间'),36,36))
  const book=library<Annotation>(s,'note')
  if(data.action==='resolve'){
    const prev=book.current(data)
    insist(prev.room===r.id,tr('这条批注不属于当前协作空间'))
    const index=num(data.index,0,prev.marks.length-1,tr('批注序号'))
    const marks=prev.marks.map((m,i)=>i===index?{...m,done:data.done===true}:m)
    return book.save({...prev,marks},prev)
  }
  insist(!r.archived&&r.engine==='live'&&r.status!=='cancelled'&&r.cycle===data.cycle,tr('任务有变化，请重新打开批注'),409)
  insist(Array.isArray(data.marks)&&data.marks.length&&data.marks.length<=12,tr('一次请提交 1–12 条批注'))
  const lines:string[]=[]
  const marks=data.marks.map((input,i):Mark=>{
    const item=obj(input),kind=oneOf(item.kind,['text','image','pdf'] as const,tr('批注类型'))
    const path=safePath(item.path)
    const hash=str(item.hash,tr('内容版本'),64,64)
    insist(/^[a-f0-9]{64}$/.test(hash),tr('文件版本错误'))
    const text=str(item.text,tr('批注说明'),600)
    const mark:Mark={kind,path,hash,text}
    let label=path
    if(kind==='text'){
      insist(r.files[path]===hash,tr('原文有变化，请核对旧批注并在新版本重新定位'),409)
      const src=s.read(r.id,hash).split('\n')
      mark.line=num(item.line,1,src.length,tr('起始行'))
      mark.end=num(item.end,mark.line,Math.min(src.length,mark.line+49),tr('结束行'))
      mark.quote=src.slice(mark.line-1,mark.end).join('\n').slice(0,800)
      label+=tr(' 第 {0}–{1} 行 · {2}',mark.line,mark.end,mark.quote.replaceAll('\n',' ').slice(0,120))
    }else if(kind==='image'){
      const a=obj(item.area),x=num(a.x,0,999,tr('横坐标')),y=num(a.y,0,999,tr('纵坐标'))
      const w=num(a.w,1,1000-x,tr('宽度')),h=num(a.h,1,1000-y,tr('高度'))
      mark.area={x,y,w,h}
      label+=tr(' 截图区域（左 {0}%，上 {1}%，宽 {2}%，高 {3}%）',x/10,y/10,w/10,h/10)
    }else{
      mark.page=num(item.page,1,50000,tr('PDF 页码'))
      label+=tr(' 第 {0} 页',mark.page)
    }
    lines.push((i+1)+'. '+label+'〔'+hash.slice(0,8)+'〕\n'+text)
    return mark
  })
  const body=tr('请逐条核对批注并修改。本机媒体只提供位置和文字说明，未发送原件。\n')+lines.join('\n')
  insist(body.length<=4000,tr('批注合计超过 4,000 字，请分批发送'))
  const next=r.status==='finished'
  insist(!next||data.confirmNext===true,tr('交付后发送修改意见会开始下一轮，请确认'),409)
  insist(next||r.phase!=='done',tr('请等交付后的答复完成'))
  const updated=engine.control(r.id,next?{op:'next',body,cycle:r.cycle}:{op:'message',kind:'update',body,cycle:r.cycle})
  const item=book.save({room:r.id,cycle:r.cycle,targetCycle:updated.cycle,marks,supplement:next?undefined:updated.inbox?.at(-1)?.id},undefined,1000)
  return {id:item.id,rev:item.rev}
}
