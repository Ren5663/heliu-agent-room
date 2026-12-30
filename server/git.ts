import {tr} from './i18n.ts'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { limits, safePath, safeContent, insist } from './validate.ts'
import type { InputFile } from '../shared/types.ts'

// Read committed objects only. No checkout, working-tree filters, symlinks or submodule recursion.
export function gitInput(folder:string, scopes:string[]=[]) {
  const cwd=resolve(folder)
  const git=(args:string[],input?:string)=>{
    const r=spawnSync('git',['--no-pager','--literal-pathspecs',...args],{
      cwd,input,env:{PATH:process.env.PATH,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0',LC_ALL:'C'},
      shell:false,timeout:20000,maxBuffer:Math.max(limits.total*2,33554432)
    })
    insist(!r.error&&r.status===0,tr('无法读取 Git 对象。请检查仓库路径、HEAD 与项目大小'))
    return r.stdout
  }
  const head=git(['rev-parse','--verify','HEAD']).toString().trim()
  const rows=git(['ls-tree','-rlz',head,'--',...scopes]).toString().split('\0')
  const selected:{p:string;sha:string;bytes:number}[]=[]
  const skipped:string[]=[]
  let total=0
  for(const item of rows){
    if(!item)continue
    const split=item.indexOf('\t')
    const [mode,type,sha,size]=item.slice(0,split).trim().split(/\s+/)
    const p=item.slice(split+1)
    if(type!=='blob'||!/^100(644|755)$/.test(mode)||Number(size)>limits.single){
      skipped.push(p);continue
    }
    try { safePath(p) }catch { skipped.push(p);continue }
    total+=Number(size)
    selected.push({p,sha,bytes:Number(size)})
    insist(total<=limits.total*2&&selected.length<=limits.count*2,tr('仓库过大，请用 --scope 指定一个或多个相关目录'))
  }
  const buffer=git(['cat-file','--batch'],selected.map(s=>s.sha+'\n').join(''))
  const files:InputFile[]=[]
  let pos=0
  for(const {p,sha,bytes} of selected){
    const i=buffer.indexOf(10,pos)
    insist(buffer.subarray(pos,i).toString()===sha+' blob '+bytes,tr('Git 快照校验失败'))
    const block=buffer.subarray(i+1,i+1+bytes)
    pos=i+bytes+2
    try {
      const content=safeContent(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(block))
      files.push({path:p,content})
    } catch { skipped.push(p) }
  }
  insist(files.length>0,tr('没有符合条件的已提交文本文件'))
  insist(files.length<=limits.count&&files.reduce((n,f)=>n+Buffer.byteLength(f.content),0)<=limits.total,tr('超过 12 MiB 或文件数限制，请缩小 --scope 范围'))
  return {head,files,skipped}
}
