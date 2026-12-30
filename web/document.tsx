import {language} from '../shared/language.ts'
import {tr} from './i18n.ts'
import {money,moneyColumn} from './format.ts'
import {Square,SquareCheck} from 'lucide-react'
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
      case 'checkbox':return <span className="doc-checkbox" key={i}>{v.checked?<SquareCheck aria-label={tr('已选')} size={16}/>:<Square aria-label={tr('未选')} size={16}/>}</span>
      case 'strong':return <strong key={i}>{child(v.tokens)}</strong>
      case 'em':return <em key={i}>{child(v.tokens)}</em>
      case 'del':return <del key={i}>{child(v.tokens)}</del>
      case 'br':return <br key={i}/>
      case 'code':return <pre key={i}>{v.text}</pre>
      case 'codespan':return <code key={i}>{v.text}</code>
      case 'link':return <span key={i} className="doc-link">{child(v.tokens)} <small>({v.href})</small></span>
      case 'image':return <span className="doc-link" key={i}>{tr('[图片 · {0}] ',v.text||tr('未命名'))}<small>{v.href}</small></span>
      case 'table':{
        const amounts=v.header.map((h:{text:string})=>moneyColumn(h.text))
        const cells=(row:{tokens:Token[];text?:string}[],head=false)=>row.map((cell,index)=>{
          const Item=head?'th':'td'
          const plain=amounts[index]&&!head&&cell.tokens.length===1&&cell.tokens[0].type==='text'&&typeof cell.text==='string'
          return <Item key={index} className={amounts[index]?'amount':undefined}>{plain?money(cell.text!):child(cell.tokens)}</Item>
        })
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
  },[source,language()])
  return <article className="article">{elements}</article>
}
