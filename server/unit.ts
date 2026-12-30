import {tr} from './i18n.ts'
import {dirname,isAbsolute,join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {tailAddress} from './devices.ts'
import {insist} from './validate.ts'

interface HostSpec {
  home:string
  runtime:string
  entry:string
  data:string
  port:number
  concurrency:number
  tailscale:boolean
}

// Generate only. Never register a service, alter login policy, contact systemd
// or copy in the interactive shell's PATH, proxy, or authentication variables.
export function userService({home,runtime,entry,data,port,concurrency,tailscale}:HostSpec) {
  insist(Number.isInteger(port)&&port>=1024&&port<=65535,tr('端口范围应为 1024–65535'))
  insist(Number.isInteger(concurrency)&&concurrency>=1&&concurrency<=6,tr('全局并发范围应为 1–6'))
  for(const p of [home,runtime,entry,data]){
    insist(isAbsolute(p)&&p!=='/'&&!/[\x00-\x1f\x7f\\":$\u2028\u2029]/.test(p),
      tr('生成服务文件需要普通绝对路径。请避免换行、反斜杠、双引号、冒号和美元符号。'))
  }
  const param=(value:string)=>'"'+value.replaceAll('%','%%')+'"'
  const path=[...new Set([dirname(runtime),join(home,'.local/bin'),'/usr/local/bin','/usr/bin','/bin'])].join(':')
  return [
    '[Unit]',
    'Description=Heliu Agent Room (personal host)',
    'StartLimitIntervalSec=300',
    'StartLimitBurst=5',
    '',
    '[Service]',
    'Type=exec',
    'WorkingDirectory=%h',
    'Environment='+param('PATH='+path),
    'Environment='+param('HELIU_DATA='+data),
    'Environment=HELIU_PORT='+port,
    'Environment=HELIU_CONCURRENCY='+concurrency,
    'UnsetEnvironment=NODE_OPTIONS NODE_PATH',
    'UMask=0077',
    'NoNewPrivileges=yes',
    'LimitCORE=0',
    'Nice=8',
    'ExecStart='+param(runtime)+' '+param(entry)+' serve'+(tailscale?' --tailscale --wait-network':''),
    'Restart=on-failure',
    'RestartSec=20s',
    'TimeoutStopSec=90s',
    'KillMode=mixed',
    '',
    '[Install]',
    'WantedBy=default.target',
    ''
  ].join('\n')
}

// A booting user manager does not order its jobs after the system Tailscale
// service. Wait without starting a model CLI, opening a port or creating state.
export async function waitForNetwork(address=tailAddress,pause=()=>delay(5000),notify=()=>console.log(tr('等待 tailscale0 私网地址。尚未启动合流服务。'))){
  let told=false
  for(;;){
    try{if(address())return}catch{ /* No interface during early boot. */ }
    if(!told){notify();told=true}
    await pause()
  }
}
