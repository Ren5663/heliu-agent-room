import {useState} from 'react'
import {createPortal} from 'react-dom'
import {Check,Languages,Moon,Palette,Sun} from 'lucide-react'
import {Modal} from './ui.tsx'
import {setDisplay,styles,useDisplay} from './display.ts'
import type {Art} from './display.ts'
import {artwork} from './illustrations.mjs'
import {tr} from './i18n.ts'

const names={
  glass:'液态玻璃',pixel:'像素艺术',hills:'青绿山水',bau:'包豪斯',
  space:'复古未来主义',flora:'新艺术运动',deco:'装饰艺术'
} as const

export function Landscape({place}:{place:'greeting'|'overview'|'host'|'login'|'compact'}){
  const {art}=useDisplay()
  return <img alt="" aria-hidden="true" draggable={false} className={'landscape landscape--'+place} width={720} height={270} src={artwork[art]}/>
}

function Preview({style}:{style:Art}){
  const {art}=useDisplay()
  const name=tr(names[style])
  const label=style==='glass'?name+' '+tr('默认'):name
  return <label className={'style-option style-'+style}>
    {/* Some Android WebViews expose the radio label but omit its checked
        state to assistive tools. Give the visible check mark a name too. */}
    <input type="radio" name="art" value={style} checked={style===art}
      aria-label={style===art?tr('{0}，当前主题',label):undefined} onChange={()=>setDisplay('art',style)}/>
    <img src={artwork[style]} alt="" width={720} height={270}/>
    <span>{name}{style==='glass'&&<small>{tr('默认')}</small>}{style===art&&<Check size={16} aria-hidden/>}</span>
  </label>
}
export function DisplaySettings(){
  const {theme,language,current,saved}=useDisplay()
  return <div className="display-settings">
      <label className="display-field">
        <span><Languages size={18}/>{tr('语言')}</span>
        <select value={language} onChange={e=>setDisplay('language',e.target.value==='zh'?'zh':e.target.value==='en'?'en':'auto')}>
          <option value="auto">{tr('跟随系统 · {0}',current==='en'?'English':'简体中文')}</option>
          <option value="zh" lang="zh-CN">简体中文</option>
          <option value="en" lang="en">English</option>
        </select>
      </label>
      <label className="display-field">
        <span>{theme==='dark'?<Moon size={18}/>:<Sun size={18}/>}{tr('深色模式')}</span>
        <input type="checkbox" role="switch" checked={theme==='dark'} onChange={e=>setDisplay('theme',e.target.checked?'dark':'light')}/>
      </label>
      <fieldset>
        <legend>{tr('艺术主题')}</legend>
        <div className="style-list">{styles.map(id=><Preview key={id} style={id}/>)}</div>
      </fieldset>
      <small role="status">{saved?tr('选择会立即应用，只保存在这台设备上。'):tr('无法保存偏好。本次选择只在当前窗口生效。')}</small>
    </div>
}
export function DisplayButton({icon=false,onOpen}:{icon?:boolean;onOpen?:()=>void}){
  const [show,open]=useState(false)
  const title=tr('外观与语言')
  return <>
    <button type="button" className={icon?'icon display-trigger':'display-trigger'} aria-label={title} title={title}
      aria-haspopup="dialog" onClick={()=>{onOpen?.();open(true)}}><Palette size={17}/>{!icon&&title}</button>
    {show&&createPortal(<Modal title={title} close={()=>open(false)}>
      <div className="padded"><DisplaySettings/></div>
    </Modal>,document.body)}
  </>
}
