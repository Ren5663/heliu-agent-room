# 在电脑或自己的 VPS 上部署合流

在部署前先选定**哪台主机执行任务**。主机保管协作空间、文件、模型会话和授权设备。连接它的其他设备会看到同一份进度。可以同时使用多台主机，每台的群聊彼此独立。已有安装的用户请先看[升级和迁移](Operations.md)。

## 只用 Windows 或 Mac

1. 从可信来源取得安装包和校验值。Windows 在「设置 → 系统 → 系统信息」核对处理器类型，Mac 在「关于本机」查看芯片。用 `Get-FileHash -Algorithm SHA256 文件名` 或 `shasum -a 256 文件名` 检查哈希。同源校验文件只帮助检查文件是否完整，不能单独确认发布者身份。
2. Windows 10 或更新系统，Intel / AMD 处理器选 `Heliu-Setup-Windows-x64.exe`，ARM 设备选 `Heliu-Setup-Windows-arm64.exe`。为当前用户安装到 `%LOCALAPPDATA%\Programs\HeliuLocalDesktop`。也可以把对应架构的 `Heliu-Windows-*.zip` 完整解压，再打开里面的 `Heliu.exe`。两种方式共用同一用户的数据。
3. macOS 13 或更新系统，Apple 芯片选 `Heliu-macOS-arm64.zip`，Intel 选 `Heliu-macOS-x64.zip`。使用系统归档工具解压，保留 `Heliu.app` 整体和内部链接。移动到应用程序目录后启动。
4. 这批 Windows 包无 Authenticode 签名，Mac 应用是临时签名，未完成 Developer ID 签名和公证。系统可能拒绝启动。请保留系统安全设置。可直接使用可信源码和[构建说明](Build.md)，或等待带受信任发布者签名的版本。相关流程见 [Electron 签名指南](https://www.electronjs.org/docs/latest/tutorial/code-signing)。
5. 打开合流。**如果要恢复备份，务必在第一次选择本机前**，点「首次使用？从合流备份恢复到本机」。仅选择自己导出的可信 `.sqlite` 文件，确认后再启动本机。已有本机数据时不提供覆盖恢复。
6. 点「在这台电脑上运行」。本机服务启动并自动检测三个 CLI。没有安装或没有登录时，按[接入指南](Agents.md)在设置中操作。设置只影响所选电脑。单机使用无须 VPS 或 Tailscale。模型本身仍需连接其服务商。
7. 桌面主机默认仅本机可用，执行文件级校验和成员复核，不执行模型交付的程序。需要 Node 或 Python 隔离验收时，请用下方 Linux 主机方案。先新建离线演示，确认群聊、任务和文件正常显示。

## 让手机或另一台电脑访问这台电脑

- 主机和客户端登录同一 [Tailscale 私网](https://tailscale.com/download)。访问规则只放行自己的设备。电脑首次共享需要系统安全存储可用，应用会核对 Tailscale 运行状态和本机实际 IPv4 地址。
- 主机选顶部「本机 → 共享给手机 → 开启共享」。私网端口默认 47831，冲突时选另一个端口。应用只绑定已核对的 Tailscale 地址。系统可能要求本地网络权限。
- 默认「只读查看」可查看并下载全部协作空间内容。需要下任务或补充意见，选「查看与控制」。可限制接收设备的 Tailscale IPv4。生成配对码，然后按第 3 节连接。每台设备各发一份。新码会作废上一份未使用的电脑配对码。
- 在「已授权的设备」单独撤销授权。关闭共享会立即切断手机连接、作废未使用的配对码，保留已配对设备，电脑里的工作继续运行。重启合流后如需共享请手动重新开启。
- 关闭窗口会保留已运行的本机服务。需要持续处理本地任务时，可在「运行环境 → 后台运行」选择启动偏好和防止闲置休眠。合盖、主动休眠、关机、断电和退出程序都会影响手机使用。需要持续在线时，可使用独立 VPS。

## 1. 准备 Linux 服务器

建议选择较新的 Debian 或 Ubuntu，x86_64 选择 x64 包，aarch64 选择 ARM64 包。不支持 musl 发行版原生运行本版本预编译 Node。使用普通 Linux 用户和专用数据目录。建议按需要先给团队设置较低并发，观察各 CLI 实际消耗。

| 准备项 | 检查方式 | 作用 |
| --- | --- | --- |
| Tailscale | `tailscale ip -4` 和 `ip -4 addr show tailscale0` | 手机及桌面私网访问，要求 Linux TUN 设备 |
| OpenSSL 3 | `/usr/bin/openssl version` | 首次开启私网时生成本机专用证书 |
| Codex | `codex --version`、`codex login status` | 默认组长和开发会话 |
| Antigravity | `agy --version`、`agy login --status` | 默认独立测试、内容和审阅会话 |
| Claude Code | `claude --version`、`claude auth status` | 可选引擎，参与分析、实施或独立复核 |
| 沙箱 | `/usr/bin/bwrap --version`、`/usr/bin/prlimit --version` | 运行生成的测试时隔离文件和网络 |
| Python 3 | `/usr/bin/python3 --version` | 需要 Python unittest 时提供 |
| Git | `git --version` | 仅导入本机已有仓库的 HEAD 时用 |

登录方式以各官方产品为准。请在将要运行合流的同一 Linux 用户下登录。至少一种引擎可用才可调用模型。均未登录仍可体验演示。可以等解压后通过 `./room setup` 按需安装。若其他版本不支持所需隔离参数，运行会停止并显示诊断，服务不会去改 CLI 配置。

在全新的 Debian 或 Ubuntu 环境，缺少系统依赖时可以由管理员按需安装。已有机器可以先逐项检查，合流不会自动执行这里的系统命令。

```sh
sudo apt-get install ca-certificates openssl bubblewrap util-linux python3 git
```

[安装 Tailscale](https://tailscale.com/kb/1031/install-linux)，在主机与所需客户端加入同一个自己管理的 tailnet。用 [Tailscale 访问控制](https://tailscale.com/docs/features/access-control) 限定只有自己的设备能访问 VPS 的合流端口。检查已有授权规则的实际效果，包括其他允许所有流量的规则。合流不要求更改 Tailscale Serve、Funnel、防火墙、Xray 或现有反向代理。

## 2. 安装发布包

从可信渠道取得包和校验值。Linux 可用 `sha256sum 文件名`，Windows 可以用 `Get-FileHash -Algorithm SHA256 文件名`。如果发布清单与文件来自同一渠道，校验只能帮助发现传输损坏，不能单独证明发布者身份。

```sh
uname -m
tar xzf Heliu-Server-linux-x64.tar.gz
cd heliu
./room doctor --tailscale
./room start --tailscale
./room status
```

ARM64 请将命令中的 x64 换为 arm64。如果尚未接入任何 CLI，`doctor` 会提示相应命令并返回非零状态，仍可启动服务体验演示。首次准备 CLI 见[安装与登录](Agents.md)。源码用户先执行 `npm ci --ignore-scripts` 和 `npm run build`，再使用相同的 `./room` 命令。默认端口 47831。如端口已被占用，在启动前设置下面的环境变量，后续所有管理终端都指向同一数据目录。

```sh
export HELIU_PORT=48120
export HELIU_DATA="$HOME/.local/share/heliu-personal"
export HELIU_CONCURRENCY=2
```

服务会在首次启动时创建私有数据目录。如果使用事先创建的目录，应为当前 Linux 用户独占，权限 0700，不要使用共享目录。启动命令会显示一份具有控制权限的配对码。使用前台进程管理时可用 `./room serve --tailscale`，随后从第二个同用户终端运行 `./room pair`。添加 `--viewer` 可以只发出查看权限。

想在退出 SSH 后继续执行任务，可用 `./room service-file --tailscale` 先预览用户级 systemd 配置。详见[常驻运行与注销策略](Operations.md)。安装包本身不会注册系统服务。

## 3. 安装客户端并配对

**Android**　Android 8.0 或更高版本，使用较新的系统 WebView。校验 `Heliu-Android.apk` 后按系统提示安装。2.3 测试包沿用项目的 Android 发布密钥，可覆盖安装同一签名的 1.4 或 2.0。网络权限用于主机通信和检查或下载更新。只有使用「扫一扫」时才申请相机。拒绝相机权限仍可使用图片或粘贴。打开系统安装器时可能需要授权[安装此来源的应用](https://developer.android.com/reference/android/content/pm/PackageManager#canRequestPackageInstalls())，安装后可以撤回。

**iPhone 和 iPad**　iOS / iPadOS 16 或更高版本。解压 `Heliu-iOS-Xcode.zip`，在 Mac 上打开 `Heliu.xcodeproj`，选择自己的签名团队和唯一的 Bundle Identifier，连接设备后运行。工程内含离线界面，无需安装 Node.js。个人签名与分发限制见工程内 README 及 [Apple 账号说明](https://developer.apple.com/help/account/basics/about-your-developer-account)。

**Windows 与 Mac**　安装步骤见本文开头。电脑选「连接已有主机」即可直接管理远程服务，无需在这台电脑打开本机服务。

1. 确认双方的 Tailscale 在线。手机初次打开直接显示连接页，已有主机从顶部主机名进入「主机列表 → 添加远程主机」。
2. 在主机上生成一份十分钟内有效的配对码。Linux 用 `./room pair --qr`，另可用 `./room pair --viewer --qr` 或 `./room pair --viewer --ip 100.101.102.103` 为指定私网设备生成只读码。请将示例地址改为真实接收设备的 Tailscale IPv4。电脑使用「共享给手机」页面。
3. 手机可扫码，所有客户端均可本地识别二维码图片或粘贴完整的 `HL1-` 码。配对码和图片都等同临时密码，勿分享、上传、发给智能体或存入同步相册。主机别名可填「家里 Mac」「开发 VPS」等。
4. 在手机上输入完整配对码后，应用会先在本机检查格式、校验码和有效期。通过后会收起键盘，等你确认。核对主机端显示的地址、端口和证书 SHA-256 指纹，确认一致再点「配对并连接」。桌面主机可展开「核对本机证书指纹」。如果证书或地址变化，先向主机本人核实，再撤销旧授权并重新配对。不可忽略证书错误。
5. 每台设备可记住最多 12 台远程主机。原生授权最长 30 天，绑定设备的私网来源地址。用顶部主机名切换。切换前先发送或另存草稿。点主机行右边的「…」可改别名、核实指纹、注销并移除。若仅移除本地凭据，仍需在主机上撤销授权。

### 手机弹窗与更新

在弹窗顶部的短横条或标题上往下滑可以关闭。长列表中，先把内容滚到顶部，松开手指后再向下拉。横向移动、轻轻一拉或在输入框中选择文字会保留弹窗。有未保存的任务输入、队列文字或成员编辑时，下拉、按返回键、点弹窗外侧或关闭按钮都会请你确认。选「继续编辑」可保留内容。文件预览可直接滑走。

在配对页或「主机与设备 → 版本与更新」查看本机版本。更新通过当前设备访问公开的 GitHub 发布页，不需要配对、GitHub 账号或主机管理密钥。默认每 12 小时检查一次。关闭开关后，仍可手动检查。若网络不通，请继续正常使用主机连接，稍后重试。操作细节见[更新与迁移](Operations.md)。

## 4. 验证第一次协作

控制设备进入助理首页后点「看演示」，也可以在侧栏点「体验离线演示」。这是固定脚本，走真实的调度、存储和验收逻辑，不需要模型账号。正常会看到三张任务卡和群聊，约半分钟完成。返回你的助理，把下面的小任务直接发给它。使用已有主机时也要升级主机端，详见[助理使用指南](Assistant.md)。

> 用 Python 写一个把 0 到 1439 的整数分钟格式化成 HH:MM 的函数，拒绝非整数、布尔值和越界，附 unittest 和简短使用说明。由一位成员完成，另一位独立复核。

点输入框内的团队名称，可选择多个同引擎会话或使用已有配置。选「逐个设置智能体」后，每位成员的模型和思考强度就在名称下方。第一次建议选择可调的具体模型，给 Codex 设「按阶段调整」，给 Antigravity 设「中」或「高」。展开「分工预览」可在本地查看示例路径，满意后点「常用团队 → 保存当前团队 → 设为默认」。如未看到目录，先点「刷新模型」，再核对服务器环境。详见 [模型操作说明](Models.md)。

若需要大型分工，可以要求负责人划分独立的模块、接口测试和文档，并说明哪些部分应依赖其他成果。查看任务卡里的负责人、复核人、分派依据和可写范围。执行前需要把关时勾选「执行前等我确认计划」。

在助理回复下点「跟进」，也可在群聊输入框选择「补充需求」「提建议」「提问」或「重新规划」。提问也支持 `@成员名 空格 问题`。重新规划会停止当前未完成回合，保留复核通过的文件。任务完成后可下载文件、提问验证结果或发下一项任务。

## 5. 不安装客户端时

可以在可信电脑上通过 SSH 本地转发访问浏览器工作台。用 VPS 真实登录地址替换下方示例，主机密钥应通过可信渠道核对。

```sh
ssh -N -L 127.0.0.1:47831:127.0.0.1:47831 user@your-vps
```

在 VPS 另一个终端执行 `./room link`，用电脑浏览器打开输出的一次性本机链接。浏览器地址包含临时凭据。请勿通过聊天工具转发，不要将该地址发布到公共网络。仅需要浏览器时，可在 VPS 执行 `./room start`，无需 Tailscale 监听器。
