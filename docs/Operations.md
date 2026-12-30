# 日常运维

命令在服务端目录运行。同一实例的命令应使用同一 Linux 用户和相同的 `HELIU_DATA`。守护进程、SQLite、运行日志和 TLS 身份都归属于该实例。请勿在已有服务或共享数据目录中运行。

## 运行与管理

合流 2.2 的终端会参考 `LC_ALL`、`LC_MESSAGES` 和 `LANG`。也可以只为一次调用指定语言，如 `HELIU_LANG=en ./room help` 或 `HELIU_LANG=zh ./room help`。终端偏好与客户端各自独立，原有命令、环境变量、文件路径和 JSON 字段保持兼容。

| 操作 | 命令 |
| --- | --- |
| 安装所选 CLI 并引导登录 | `./room setup codex`、`./room setup agy`、`./room setup claude` |
| 登录已有程序 | `./room login codex`、`./room login agy`、`./room login claude` |
| 临时授予安装权限 | `./room pair --setup --qr` 或 `./room link --setup`，仅限可信控制设备 |
| 检查运行条件 | `./room doctor --tailscale` |
| 本机或 SSH 隧道模式 | `./room start` |
| 本机和私网模式 | `./room start --tailscale` |
| 前台模式 | `./room serve --tailscale`，启动时等待私网可以加 `--wait-network` |
| 预览常驻服务文件 | `./room service-file --tailscale`，只输出文本 |
| 查看版本、监听、CLI 和沙箱 | `./room status` |
| 从 1.3 起检查合流版本 | `./room updates` 或 `./room updates --json` |
| 仅下载更新并验证完整性 | `./room updates --download "$HOME/Downloads"` |
| 获取本机登录链接 | `./room link` 或 `./room link --viewer` |
| 签发设备配对码 | `./room pair`、`./room pair --qr`、`./room pair --viewer --ip 100.101.102.103` |
| 列出或撤销配对 | `./room devices`、`./room revoke 设备ID` |
| 查看支持的模型与思考强度 | `./room models`、`./room models --refresh`、`./room models --json` |
| 查看常用团队 | `./room teams`、`./room teams --json` |
| 停止当前合流实例 | `./room stop` |

使用 `./room start` 启动的后台进程不注册开机自启。会话退出后是否仍在运行取决于主机对登录会话的管理。VPS 重启后，可使用同一数据目录再次启动。请为自己的进程管理器配置前台命令，按需设置工作目录、普通用户、PATH、HOME、并发和资源限制。等待私网就绪后再启动。不要记录配对码。合流不会接管系统服务。

默认数据目录为 `~/.local/share/heliu`，可在启动前设置 `HELIU_DATA`。`HELIU_PORT` 取 1024–65535，默认 47831。`HELIU_CONCURRENCY` 为整个实例的并发上限，取 1–6，默认 2。同一个房间还受成员和房间并发限制。修改这些值或切换监听模式前，先暂停任务并停止对应合流进程。

### 已有服务较多的 VPS

先在登录 CLI 的终端运行 `./room doctor --tailscale`，再在启动后运行 `./room status`。核对所需引擎的 `signedIn` 及测试执行器的 `sandbox`。如果终端已登录，独立的系统服务却显示未登录，先核对运行用户、HOME、PATH 和登录会话。即使用户名相同，服务管理器也可能创建不同的凭据环境。不要复制令牌、重置已有登录或更改其他服务。某些挂载隔离选项还可能使 bubblewrap 无法启动。

可选做法是在可信登录会话里，给合流和它启动的进程设置独立资源上限。以下是具有系统级 scope 创建权限、支持相应资源控制器的 Linux 主机示例。普通用户有相应用户管理器时可用 `systemd-run --user --scope`。保持与 CLI 登录时相同的用户身份。先确认没有已启动的合流实例。并发较多时应按机器容量、模型客户端和实际任务调整内存与 CPU 上限。

```sh
systemd-run --scope --collect --quiet --unit=heliu-room \
  -p CPUQuota=115% -p MemoryMax=1664M -p TasksMax=256 -p IOWeight=20 \
  /usr/bin/nice -n 9 /usr/bin/setpriv --no-new-privs "$PWD/room" start --tailscale
./room status
```

这条命令不会注册开机自启。资源上限过低可能导致进程被终止。若管理器或权限不足，可直接用 `./room start --tailscale`，同时降低并发。详见 [systemd-run 的 scope 执行方式](https://man7.org/linux/man-pages/man1/systemd-run.1.html) 和 [systemd.exec 中的 KeyringMode](https://man7.org/linux/man-pages/man5/systemd.exec.5.html)。

### SSH 退出后继续协作

在自己的 Linux 主机上，可以让 [systemd 用户服务](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html)管理合流。建议使用单独的非特权账号和稳定的安装路径。只想临时使用可略过本节。

**第一步，预览。** 在准备长期使用的安装目录，先指定所需的 `HELIU_DATA`、`HELIU_PORT` 和 `HELIU_CONCURRENCY`，再执行下面的命令。省略 `--tailscale` 就只允许本机访问。

```sh
./room service-file --tailscale
```

核对程序、数据目录和端口。生成器只输出用户服务配置，不会自动注册、启动、停止或改变登录策略。文件使用绝对路径和前台模式，优先包含随包的运行时目录，以及用户的 `~/.local/bin`、`/usr/local/bin`、`/usr/bin`、`/bin`。不会从当前终端复制代理、登录密钥或自定义 PATH。用户管理器本身可能继承其他环境变量。请勿把账号和配对码写进配置文件。若特殊路径被拒绝，先选用普通的可信路径。

**第二步，保存并核对。** 只有在你管理的主机上才执行下面的步骤。生成器会拒绝覆盖现有文件或符号链接。文件已存在时请换一个文件名在其他目录核对差异。

```sh
mkdir -p "$HOME/.config/systemd/user"
unit="$HOME/.config/systemd/user/heliu-room.service"
./room service-file --tailscale "$unit"
systemd-analyze --user --man=no --generators=no verify "$unit"
loginctl show-user "$USER" -p Linger
```

[loginctl 的 Linger](https://www.freedesktop.org/software/systemd/man/latest/loginctl.html) 决定用户管理器能否在开机时启动并在该用户完全注销后保留。若为 `no`，仅启用用户服务不保证 SSH 退出后继续运行。需要这项能力时，先与管理员确认是否允许对专用账号执行 `loginctl enable-linger "$USER"`。这会影响该账号下的全部用户服务。请勿随意更改共享账号或既有账号的设置。

**第三步，自行启用。** 确认没有其他合流进程占用同一数据目录或端口。若之前由你用 `./room start` 启动，先暂停自己的任务、备份并在对应实例执行 `./room stop`。以下命令会改变当前用户的服务配置。

```sh
systemctl --user daemon-reload
systemctl --user enable --now heliu-room.service
systemctl --user status heliu-room.service
./room status
```

私网模式会等待 `tailscale0` 的私网 IPv4，等待期间不启动 CLI、不创建合流数据目录、不开端口。systemd 的 `active` 仅表示进程在运行。等 `./room status` 显示当前实例、监听地址和所需的 CLI 后，再用 `./room pair --qr` 单独配对。临时安装仍需要显式授权。若终端有 CLI 而服务中不可见，请先核对命令路径与登录用户，按需参考[独立安装](Agents.md)。

用 `journalctl --user-unit=heliu-room.service -n 50` 排查启动问题。运行时用 `systemctl --user stop heliu-room.service` 和 `systemctl --user start heliu-room.service` 管理该实例，不同时用 `./room start`。系统只会在运行进程异常退出时按限制重启。中断的任务可能需要手动核对并恢复，避免重复执行。升级时要核对配置内的绝对路径，重载用户配置。要停止并取消自启，可用 `systemctl --user disable --now heliu-room.service`。该命令保留服务文件和项目数据。

## 终端操作

```sh
./room demo
./room ask "起草一份发布检查表" --agent codex --count 3 --confirm-plan
./room inbox
./room ls
./room new "设计可复用的项目复盘模板，交付 Markdown 和填写示例" --title "复盘模板" --confirm-plan
./room new "写一份简短的发布说明模板" --dispatch single
./room new "完成会议预约模块、测试与文档" --dispatch team --check node
./room show 协作空间ID
./room say 协作空间ID "补充一个成本分析段落"
./room say 协作空间ID "这一步如何验收" --to a1
./room queue 协作空间ID "为试行后的复盘提供一个反馈表"
./room queue 协作空间ID "在现有成果上补充英语版" --auto
./room resolve 协作空间ID "已核对，请继续"
./room pause 协作空间ID
./room resume 协作空间ID
./room export 协作空间ID report ./report.md
./room export 协作空间ID files ./files.zip
```

`ls` 和 `show` 支持 `--json`，ID 可使用唯一前缀。`cancel` 会取消未完成任务，保留记录。`export` 支持 files、changes、patch、json 和 report，不覆盖已有文件。任务文字可能留在 shell 历史里，敏感内容请通过客户端处理。

`./room new` 可指定 `--team`、`--leader`、`--codex-model`、`--codex-effort`、`--antigravity-model`、`--antigravity-effort`、`--claude-model`、`--claude-effort`。新建任务前可以先在客户端本地演算最低回合数。详见 [模型和团队说明](Models.md)。

## 选择沟通方式

| 想做的事 | 建议操作 |
| --- | --- |
| 了解取舍、追问结果 | 在群聊里选提问，可指定成员。已交付的文件保持不变 |
| 提醒一个细节 | 用建议，可带参考资料并关联任务卡。正在生成的回合不会被实时改写 |
| 变更验收条件 | 用需求补充并重新规划。已接纳的交付保留，旧计划的迟到结果不再合入 |
| 继续扩展同一项目 | 添加后续任务，复用上一轮已交付的文件。可编辑、排序、移除，队首需手动启动时后项不会越过它 |
| 只沿用团队 | 在目标群打开新建协作空间，选「沿用这个空间的分工和设置」。不继承它的文件和对话 |

一个群最多排队 12 项。开启自动接续会在你离线时继续消耗模型额度。需要你决策或遇到未解决的验收失败时，对应任务先等你处理。

## 导入代码

```sh
./room preview --git /path/to/trusted-repository --scope src --scope test
./room new "修复边界错误并补充测试" --git /path/to/trusted-repository --scope src --scope test --include-files --check node
./room export 协作空间ID patch ./change.patch
```

务必先核对清单和被跳过的文件。传入的代码会进入模型上下文。在独立检查用的仓库副本中审阅补丁，使用 `git apply --check /path/to/change.patch` 检查适用性。补丁表示文本增删改，不承诺保留可执行位、子模块、符号链接或 Git 的提交历史。变更 ZIP 只含仍存在的变更文件，删除动作请查阅报告或补丁。

## 升级到 2.2

你的助理在主机上运行，桌面本机模式随桌面应用一起更新。远程使用时请分别更新合流主机和客户端。旧协作空间仍能打开，保留当时的聊天和验收流程，不会重新派工。新任务可从[你的助理](Assistant.md) 发送。升级后请检查助理接待队列是否有中断的请求，核对后再决定重试或撤回。

### 保留旧版，先并行试用

建议先在单独的设备或测试账号试用。若想在同一台 Linux 主机上并行体验，请把新版解压到新目录，在该目录的独立 Bash 终端使用下方示例。先确认示例端口 47832 空闲，且主机有余量。系统仍会从当前账号探测可用的 CLI。使用离线协作演示即可检查界面与配对，无需运行模型。

```bash
(
  set -eu
  umask 077
  HELIU_DATA=$(mktemp -d "$HOME/heliu-trial.XXXXXXXX")
  export HELIU_DATA HELIU_PORT=47832 HELIU_CONCURRENCY=1
  printf '本次试用数据保存在 %s\n' "$HELIU_DATA"
  trap './room stop >/dev/null 2>&1 || printf "请核实试用服务是否已停止\n"' EXIT
  ./room start --tailscale --qr
  printf '用新版客户端添加这台主机。试用结束后在此按回车。\n'
  read -r unused
)
```

括号内的设置限于本次试用。配对码仅供本人使用，不要转发或截图。用客户端的「添加主机」连接新端口，保留原有连接。关闭试用后，数据留在上方打印的私有目录。若终端意外断开，在新版目录用 `HELIU_DATA="记录的试用目录绝对路径" HELIU_PORT=47832 ./room status` 核对，再将同一条命令的 `status` 改为 `stop` 停止试用服务。不要省略数据目录。切换主机前确认本机草稿已保存。

### 更新客户端

1.2 和更早的客户端需要先从 [GitHub 发布页](https://github.com/Ren5663/heliu-agent-room/releases/latest) 手动安装一次。Android 使用原发布者的 APK 覆盖安装，保留应用数据。Windows 用户请先退出托盘程序。Mac 用户请退出合流后替换整份应用，保留用户数据目录。iOS 用户需要原开发团队、相同 Bundle Identifier 和可用的签名配置。

1.3 起，客户端启动或返回前台时会检查是否到期。保持打开时也会检查。通常每 12 小时一次，失败后至少间隔 1 小时再自动尝试。新版本不会抢走输入焦点。点提示查看更新内容和安装包大小。选择「明天再提醒」会推迟 24 小时，选择「跳过此版本」只影响这一个版本。手动检查不受这两个选项限制。从「主机与设备 → 版本与更新」可恢复提醒或关闭自动检查。

| 平台 | 发现新版本后 |
| --- | --- |
| Android | 下载并校验 APK。点「打开系统安装器」后，如 Android 要求，请只允许合流安装本次来源，返回后再点一次。系统内确认后才会更新，完成后可撤回权限。若签名不同，请找原签名版本，避免直接卸载而丢失配对 |
| Windows | 选择安装版或免安装版，用系统对话框选择本地下载文件夹。下载成功后可定位文件，等本机任务完成再退出托盘安装 |
| Mac | 匹配电脑当前应用架构下载 ZIP。解压后替换整份应用。系统提示无法确认发布者时请保留安全设置，改用可信源码构建，或等待公证版 |
| iPhone 和 iPad | 从发布页在 Mac 上取得新的 Xcode 工程，按原签名设置构建。iOS 应用不会安装 IPA 或执行下载的代码 |
| Linux | 由管理者执行下方命令。下载后手动安排停机窗口，远程客户端没有替换服务器程序的权限 |

下载时可以收起更新面板。保留应用运行，回到面板可以查看进度或取消。桌面端用带版本号的新文件名，目标已存在时会提示选择其他目录。请使用有写入权限且支持硬链接的本地磁盘。网络中断或文件校验失败时请重试，不要运行残留文件。安装手机更新、手动打开桌面安装包和升级 VPS 是相互独立的操作。

### 升级 Linux 主机

1.3 及以后可先运行下列命令。没有更新时只显示检查结果。已有 1.2 或更早的主机请先手动下载一次对应架构的压缩包。Linux 服务不会自行替换文件、注册后台任务或重启进程。

```sh
./room updates
mkdir -p "$HOME/Downloads"
./room updates --download "$HOME/Downloads"
```

按下面的步骤迁移。若由 systemd 管理，请通过原有的用户服务停止和启动合流，并保留该实例的环境变量。

1. 在旧版合流的安装目录中用 `./room status` 核对数据路径、端口和版本，用 `./room ls` 确认当前任务已完成或处于合适的暂停点。请保留服务使用的账号、数据目录、端口和私网地址。
2. 在原目录执行 `./room backup "$HOME/heliu-before-2.2.sqlite"`，目标文件必须尚不存在。另存旧服务端安装包。迁移备份剔除设备、证书和活跃 CLI 会话，仅在需要时向全新目录恢复。
3. 解压新版服务端到旁边的空目录，切勿覆盖数据目录。只停止合流旧进程 `./room stop`。在新目录用原来的启动方式启动，例如 `./room start --tailscale`。继续指向原数据目录才能保留设备授权、证书和会话。新版兼容原协作空间。若希望暂时保留旧进程，在专用目录使用另外一份数据和未占用的端口做独立验证。新目录不会自动连接旧库。
4. 核对 `./room status`、`./room models` 和协作空间列表。同一签名的 Android 2.2 支持从 2.1 覆盖安装，保留原应用数据。Windows 1.2 至 2.2 共用同一桌面安装目录。来自 Windows 1.1 的用户需要重新配对，旧版不会被卸载。免安装包应解压到新目录。客户端内置界面，单独升级服务端无法显示新版控件。浏览器请重新加载。
5. 同一数据目录、相同网络身份及未过期授权通常无需重新配对。更换签名密钥、服务器地址或证书时，请先撤销旧设备再配对。新版客户端可连接 1.1 主机查看和管理 Codex 与 Antigravity。Claude Code 及 CLI 远程安装需要 1.2 或更新的主机。请勿用无法识别第三种引擎的旧版客户端编辑新版团队。

需要回退时，先停止新进程并保留它的新数据。旧版不了解新版模型设置与协调状态。使用升级前的可信备份恢复到独立空目录，通过原版服务启动后重新配对。回退到备份时间点后的改动不会出现在恢复的系统中。

## Windows 与 Mac 日常维护

关闭窗口与退出应用的行为不同。如果本机服务已启动，关窗口后可以从托盘或菜单栏重新打开，切换到远程主机也不会停止本机工作。从托盘可以立即关闭共享。主动退出前请先处理运行中的任务，退出会停止本机服务和手机访问。远程主机独立运行。下次启动本机后，如需让手机访问，应重新开启共享。

- 运行环境中可选择防止空闲休眠、恢复本机后台运行，或停止本机服务。停止前需要先暂停本机任务并等待安装完成或取消。停止后仍保留数据库和授权设备。
- 设备和 CLI 路径偏好由系统安全存储保护。安全存储不可用时，仅在本次运行保留连接，并禁止本机共享。原加密记录不会被未解锁会话覆盖。
- Windows 数据根目录是 `%LOCALAPPDATA%\HeliuAgentRoom`，macOS 是 `~/Library/Application Support/HeliuAgentRoom`。其中 `host` 存储本机服务数据。卸载程序不会主动销毁项目、登录和备份。请先撤销所有设备授权，按各厂商的方式处理账号，并妥善保存或销毁个人数据。

## 备份、升级和迁移

2.0 至 2.2 的备份包含助理对话、偏好、项目标识、请求材料和工作台记录，可能含敏感业务数据。备份时未派工的请求在恢复后处于待处理状态，不会自行发送给 CLI。已验收的内容仍可从数据库导出。原主机上的会话目录与交付副本目录不随迁移备份复制。升级前保留旧版备份，新备份请使用同一版本或支持工作台的新版本恢复。定时派工、跨主机检查和 GitHub 自动查询的授权不随备份转移。恢复时先检查各组任务状态、流程和项目，再决定是否重新授权。设备本地草稿不在主机备份中。

**电脑与 VPS 互迁**　桌面端切到「本机 → 运行环境 → 本机数据 → 备份本机协作空间」。使用系统文件选择器另存到受信位置。导出的 `.sqlite` 文件和 Linux 的 `./room backup` 通用。新电脑应在首次选择「在这台电脑上运行」之前，从首页点「首次使用？从合流备份恢复到本机」。只允许空的新安装，不能合并和覆盖旧记录。恢复到电脑后，历史验收证据保留，当前协作空间后续只做静态检查与成员复核，并产生一条迁移记录。备份文件本身不会改变。恢复到 Linux 时保留备份内的验收设置。

```sh
./room backup "$HOME/heliu-transfer.sqlite"
```

备份会导出协作空间、版本、历史记录和输入材料，支持服务运行时执行。为保持一致性使用 [SQLite VACUUM INTO](https://www.sqlite.org/lang_vacuum.html#vacuuminto)。导出过程需要临时磁盘空间。文件含明文项目数据，建议在可信的加密存储中保管。不会打包服务器证书、密钥、授权设备、CLI 会话目录、账号凭据或 Android 签名密钥。只恢复自己生成的可信备份。

**升级同一台服务器**　完成或暂停任务，执行备份，停止旧版本，在新目录解压新程序，保持数据目录不变，再执行 `./room start --tailscale`。在确认新版本之前保留旧程序。不要同时启用两个数据目录指向同一项目的自动执行器。

**换一台服务器或做恢复演练**　在新的主机和目录准备好 CLI、Tailscale 和软件包。安全传输备份文件。下列命令会拒绝覆盖已有数据。

```sh
export HELIU_DATA="$HOME/.local/share/heliu-restored"
./room restore "$HOME/heliu-transfer.sqlite"
./room start --tailscale
./room ls
```

恢复时，原来运行中的任务转为暂停，原来等待决策的任务保留决策点。新调用会使用新会话，先核对状态再继续。若旧机仍有运行中的任务，先暂停旧实例，避免重复工作。移动设备和电脑需对新实例分别配对。

**更换证书或 Tailscale 地址**　在地址变化、私钥泄露或证书到期前，撤销旧设备，停止自己的合流进程。将数据目录中的 `tls` 子目录移至私有备份位置，确保原路径不存在。以 `--tailscale` 重新启动，确认新指纹再逐台配对。应用不会自动接受不匹配的服务器证书。

## 常见情况

| 现象 | 处理办法 |
| --- | --- |
| 找不到 tailscale0 或证书错误 | 核对 IPv4、设备时钟、Tailscale 连接和 `./room status` 的指纹。不要绕过证书校验 |
| 浏览器无法直接打开私网地址 | 私网只向原生客户端提供 HTTPS API。浏览器使用回环或 SSH 本地转发 |
| 提示未登录 | 检查运行服务的用户和可执行文件路径，在对应用户终端自行登录，点「运行环境 → 重新检测」 |
| 额度不足或协议不兼容 | 共享账号遇到限流时，先查看工作台中的冷却时间和预先授权的备用模型。如为协议不兼容，在成员管理里换引擎或模型，核对后再重试。隔离参数保持不变 |
| 等待确认、卡片不动 | 查看等待提示、依赖、待回答的问题和运行记录。暂停或审批期间发送的消息会进入队列 |
| 验收不支持 | 先检查沙箱、用户命名空间和可执行文件。无法提供隔离时可为纯文档选择静态验收，不要取消系统防护 |
| 服务异常停止 | 检查本实例 `service.log` 或独立进程日志。核实旧调用是否停止，再确认恢复。请勿全局终止 codex 或 agy |
| 本地设备遗失 | 在 VPS 当前实例执行 `./room devices` 和 `./room revoke 设备ID`。旧的已下载内容不会被删除 |
