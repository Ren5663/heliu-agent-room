import { existsSync } from 'node:fs'
import { probe } from './cli.ts'
import { sandboxAvailable } from './checks.ts'
import { tailAddress } from './devices.ts'
import { providers,binaries } from '../shared/types.ts'

export async function doctor(tailscale=false) {
  const [codex,antigravity,claude,sandbox]=await Promise.all([probe('codex'),probe('antigravity'),probe('claude'),sandboxAvailable()])
  let address=''
  try{address=tailAddress()}catch{}
  const tls=existsSync('/usr/bin/openssl')
  const python=existsSync('/usr/bin/python3')
  const cli={codex,antigravity,claude}
  const ok={runtime:process.platform==='linux'&&Number(process.versions.node.split('.')[0])>=24,
    cli:codex.signedIn||antigravity.signedIn||claude.signedIn,
    network:!tailscale||!!address&&tls}
  const report=['平台 · '+process.platform+' '+process.arch+' / Node.js '+process.versions.node,
    '私网 · '+(address?'已发现 tailscale0 的 IPv4 地址':'未发现 tailscale0，私网模式不会启动'),
    '证书 · '+(tls?'发现 openssl，远程模式需支持 OpenSSL 3 的参数':'未找到 /usr/bin/openssl，私网模式需要 OpenSSL 3'),
    ...(['codex','antigravity','claude'] as const).map(name=>{
      const p=cli[name]
      return providers[name]+' · '+(p.installed?p.version||'版本未知':'未发现')+' · '+(p.issue==='binary'?'程序启动失败，请检查 CLI 安装和权限':p.issue==='subscription'?'检测到个人订阅，合流需 API 或受支持的云服务授权':p.issue==='status'?'登录状态检测失败，请检查版本和网络':p.signedIn?'已登录':(p.installed?'运行 ./room login ':'运行 ./room setup ')+binaries[name])
    }),
    '测试沙箱 · '+(sandbox?'可用':'不可用。请检查 /usr/bin/bwrap、/usr/bin/prlimit 和用户命名空间，支持静态验收'),
    'Python · '+(python?'可用':'未发现，可选'),
    '只有已安装且已登录的 CLI 能参与真实任务。可用同一引擎创建多个独立会话。']
  return {ok:Object.values(ok).every(Boolean),checks:ok,cli,tailscale:!!address,openssl:tls,sandbox,python,report}
}
