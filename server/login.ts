import {tr} from './i18n.ts'
import {spawnSync} from 'node:child_process'
import {writeFileSync,renameSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {randomUUID} from 'node:crypto'
import type {Tool} from './paths.ts'
import {tools,locate,managedEnvironment} from './paths.ts'
import {agentEnv,tempDir} from './process.ts'
import {insist} from './validate.ts'

// Login runs in an operator-controlled terminal. Credentials, browser challenges and OTPs
// never cross the WebView, a group conversation, device API or a child output pipe.
export function loginArgs(tool:Tool,headless:boolean){
  insist(tools.includes(tool),tr('不支持的 CLI'))
  return tool==='claude'?['auth','login','--console']:['login',...(headless?[tool==='codex'?'--device-auth':'--no-browser']:[])]
}
export function launchLogin(tool:Tool){
  const file=locate(tool)
  insist(file,tr('请先安装需要登录的 CLI。'))
  const dir=tempDir()
  try{
    const result=spawnSync(file,loginArgs(tool,true),{
      cwd:dir.dir,stdio:'inherit',shell:false,env:{...agentEnv(),...managedEnvironment(tool,file),
        TERM:process.env.TERM||'xterm',DISABLE_AUTOUPDATER:'1'}
    })
    insist(result.status===0,tr('CLI 登录没有完成。可稍后重试。'))
  }finally{dir.clean()}
}
export function commandText(tool:Tool,file:string,env:NodeJS.ProcessEnv,win:boolean){
  const vars=Object.entries({...env,DISABLE_AUTOUPDATER:'1'})
  const args=loginArgs(tool,false).join(' ')
  insist(!/[\r\n\0]/.test(file)&&vars.every(([k,v])=>/^[A-Z_]+$/.test(k)&&typeof v==='string'&&!/[\r\n\0]/.test(v)),tr('登录路径无效'))
  if(win){
    const quote=(s:string)=>{
      insist(!s.includes('"'),tr('路径包含受限字符'))
      return s.replaceAll('%','%%')
    }
    return ['@echo off','setlocal DisableDelayedExpansion','chcp 65001 >nul','cd /d "%~dp0"',
      ...vars.map(([k,v])=>'set "'+k+'='+quote(v!)+'"'),
      '"'+quote(file)+'" '+args,'echo.','echo Return to Heliu to refresh the sign-in status.','pause',''].join('\r\n')
  }
  const q=(v:string)=>"'"+v.replaceAll("'","'\\''")+"'"
  return ['#!/bin/sh','cd -- "$(dirname -- "$0")" || exit 1',
    ...vars.map(([k,v])=>'export '+k+'='+q(v!)),'export PATH='+q(dirname(file))+':"$PATH"',
    q(file)+' '+args,'printf "\\nReturn to Heliu to refresh the sign-in status.\\n"',''].join('\n')
}
export function desktopLoginFile(root:string,tool:Tool,file:string){
  insist(tools.includes(tool)&&!!file,tr('请确认要登录的程序。'))
  const win=process.platform==='win32'
  const output=join(root,'heliu-login-'+tool+(win?'.cmd':'.command'))
  const tmp=output+'.'+randomUUID()
  writeFileSync(tmp,commandText(tool,file,managedEnvironment(tool,file),win),{mode:0o700,flag:'wx'})
  renameSync(tmp,output)
  return output
}
