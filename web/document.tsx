import { Fragment, useMemo } from 'react'
import type { ReactNode } from 'react'
import { marked } from 'marked'
import type { Token } from 'marked'

// Render a strict, non-interactive subset. Raw HTML stays text. Remote images, links,
// scripts, frames and any handler attributes in an agent document never load or execute.
function render(tokens:Token[],depth=0):ReactNode {
  if(depth>16)return tokens.map(t=>t.raw).join('')
  return tokens.map((v,i)=>{
    const child=(ts:Token[]=[])=>render(ts,depth+1)
    switch(v.type){
      case 'space':return null
      case 'hr':return <hr key={i}/>
      case 'heading':{
        const H=(['h2','h2','h3','h4','h5','h6','h6'] as const)[v.depth as number]||'h3'
        return <H key={i}>{child(v.tokens)}</H>
      }
      case 'paragraph':return <p key={i}>{child(v.tokens)}</p>
      case 'blockquote':return <blockquote key={i}>{child(v.tokens)}</blockquote>
      case 'list': {
        const List=v.ordered?'ol':'ul'
        return <List key={i} start={v.ordered?Number(v.start):undefined}>{v.items.map((item:{tokens:Token[];task:boolean;checked?:boolean},index:number)=>
          <li key={index}>{child(item.tokens)}</li>)}</List>
      }
      case 'checkbox':return <span key={i}>{v.checked?'☑ ':'☐ '}</span>
      case 'strong':return <strong key={i}>{child(v.tokens)}</strong>
      case 'em':return <em key={i}>{child(v.tokens)}</em>
      case 'del':return <del key={i}>{child(v.tokens)}</del>
      case 'br':return <br key={i}/>
      case 'code':return <pre key={i}>{v.text}</pre>
      case 'codespan':return <code key={i}>{v.text}</code>
      case 'link':return <span key={i} className="doc-link">{child(v.tokens)} <small>({v.href})</small></span>
      case 'image':return <span className="doc-link" key={i}>[图片 · {v.text||'未命名'}] <small>{v.href}</small></span>
      case 'table':{
        const cells=(row:{tokens:Token[]}[],head=false)=>row.map((cell,index)=>head?<th key={index}>{child(cell.tokens)}</th>:<td key={index}>{child(cell.tokens)}</td>)
        return <div key={i} className="doc-table"><table><thead><tr>{cells(v.header,true)}</tr></thead>
          <tbody>{v.rows.map((row:{tokens:Token[]}[],idx:number)=><tr key={idx}>{cells(row)}</tr>)}</tbody></table></div>
      }
      case 'text':return <Fragment key={i}>{v.tokens?child(v.tokens):v.text}</Fragment>
      case 'escape':return <Fragment key={i}>{v.text}</Fragment>
      default:return <Fragment key={i}>{v.raw}</Fragment>
    }
  })
}
export function Document({source}:{source:string}) {
  const elements=useMemo(()=>{
    try{
      if(source.length>150000)return <pre>{source}</pre>
      return render(marked.lexer(source,{gfm:true,breaks:true}))
    }catch{return <pre>{source}</pre>}
  },[source])
  return <article className="article">{elements}</article>
}
