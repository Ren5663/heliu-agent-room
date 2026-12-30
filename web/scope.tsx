import {tr} from './i18n.ts'
import type {Summary} from '../shared/types.ts'
import type {WorkspaceGrant} from '../shared/studio.ts'
import {spaceOptions} from './brief.tsx'
export type Grant={spaces:string[];rights:WorkspaceGrant[];hours:number}
export const grants={get view(){return tr('查看')},get download(){return tr('下载')},get comment(){return tr('评论')},get approve(){return tr('答复与批准')},get delegate(){return tr('调整分工')}}
export function ScopeFields({rooms,value,change}:{rooms:Summary[];value:Grant;change:(next:Grant)=>void}){
  const spaces=spaceOptions(rooms)
  return <section className="st-stack">
    <b>{tr('允许访问的项目')}</b>
    {!spaces.length&&<small>{tr('请先让你的助理创建一个项目。')}</small>}
    <div className="st-checks">{spaces.map(s=><label key={s.id}><input type="checkbox" checked={value.spaces.includes(s.id)}
      onChange={e=>change({...value,spaces:e.target.checked?[...value.spaces,s.id]:value.spaces.filter(v=>v!==s.id)})}/>{s.name} · {s.id.slice(0,6)}</label>)}</div>
    <b>{tr('允许的操作')}</b>
    <div className="st-checks">{(Object.keys(grants) as WorkspaceGrant[]).map(v=><label key={v}><input type="checkbox" disabled={v==='view'}
      checked={value.rights.includes(v)} onChange={e=>change({...value,rights:e.target.checked?[...value.rights,v]:value.rights.filter(k=>k!==v)})}/>{grants[v]}</label>)}</div>
    <label>{tr('有效小时数')}<input type="number" value={value.hours} min={1} max={720} onChange={e=>change({...value,hours:+e.target.value})}/></label>
    <small>{tr('授权覆盖所选项目当前和以后的协作空间。群聊可能引用文件内容，下载权限包括完整导出。已保存的副本无法远程收回。')}</small>
  </section>
}
