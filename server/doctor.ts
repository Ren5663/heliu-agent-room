import {tr} from './i18n.ts'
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
  const report=[tr('平台 · {0} {1} / Node.js {2}',process.platform,process.arch,process.versions.node),
    tr('私网 · {0}',(address?tr('已发现 tailscale0 的 IPv4 地址'):tr('未发现 tailscale0，私网模式不会启动'))),
    tr('证书 · {0}',(tls?tr('发现 openssl，远程模式需支持 OpenSSL 3 的参数'):tr('未找到 /usr/bin/openssl，私网模式需要 OpenSSL 3'))),
    ...(['codex','antigravity','claude'] as const).map(name=>{
      const p=cli[name]
      return providers[name]+' · '+(p.installed?p.version||tr('版本未知'):tr('未发现'))+' · '+(p.issue==='binary'?tr('程序启动失败，请检查 CLI 安装和权限'):p.issue==='subscription'?tr('检测到个人订阅，合流需 API 或受支持的云服务授权'):p.issue==='status'?tr('登录状态检测失败，请检查版本和网络'):p.signedIn?tr('已登录'):(p.installed?tr('运行 ./room login '):tr('运行 ./room setup '))+binaries[name])
    }),
    tr('测试沙箱 · {0}',(sandbox?tr('可用'):tr('不可用。请检查 /usr/bin/bwrap、/usr/bin/prlimit 和用户命名空间，支持静态验收'))),
    'Python · '+(python?tr('可用'):tr('未发现，可选')),
    tr('只有已安装且已登录的 CLI 能参与真实任务。一个 CLI 可以创建多个独立的智能体会话。')]
  return {ok:Object.values(ok).every(Boolean),checks:ok,cli,tailscale:!!address,openssl:tls,sandbox,python,report}
}
