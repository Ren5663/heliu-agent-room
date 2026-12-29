# 合流 · Agent Room 2.1

[项目官网](https://ren5663.github.io/heliu-agent-room/) · [下载客户端与服务端](https://github.com/Ren5663/heliu-agent-room/releases/latest) · [在线演示](https://ren5663.github.io/heliu-agent-room/demo.html) · [图文手册](https://ren5663.github.io/heliu-agent-room/guide.html) · [报告问题](https://github.com/Ren5663/heliu-agent-room/issues)

把需求发给主 Bot。它会建立工作空间、准备目录、组建协作室并指定 Leader。Leader 决定如何分工，负责协调和最终汇报。你在同一条对话里看进度、补要求、收文件。只有一种 CLI 也能用，例如让三个 Codex 会话分工合作。

**[体验主 Bot](https://ren5663.github.io/heliu-agent-room/demo.html#assistant)**　跟着旅行清单示例走一遍派工、分工和交付，点进群聊和文件查看详情。这是固定脚本回放，不消耗模型额度。详见[主 Bot 使用指南](docs/Assistant.md)。

合流是独立的个人协作系统。每个安装者自己持有主机、模型账号、数据和设备授权。没有公共中转服务器、预设连接地址、默认密码或 Orca 依赖。发布包不包含任何人的 CLI 或配对凭据。

**更多演示**　打开[团队试配](https://ren5663.github.io/heliu-agent-room/demo.html#team)，更换模型和思考强度，预演一张任务卡的流转。也可以[回看四个示例](https://ren5663.github.io/heliu-agent-room/demo.html)，直接查看聊天、文件和验收结果。演示不需要账号，也不会连接你的主机。

**v2.1.0 测试版**　各端使用莫兰迪浅色和深色主题。手机顶部的工作台支持按功能搜索。群聊中点击搜索会暂时取消分类限制，退出后恢复。只要还有一个步骤需要你答复，就能从「等我处理」找到它，即使其他成员正在工作。发送中断时可先核对回执，减少重复派工。

手机和桌面从主 Bot 对话开始，打开[工作台](docs/Studio.md)查看待决定事项、证据、跨群搜索、常用流程和多组方案。主 Bot 先提拆分或对比草案，确认后按批准的资料范围启动。工作台需要 2.0 及以上的主机和客户端。建议两端都升级到 2.1，以使用本次修复。旧主机保留原有界面能力。只读设备和项目受限设备从协作室进入。手机底部弹窗最高占屏幕的四分之三。在标题栏下滑即可关闭，长列表先滚回顶部，再下拉。填写任务时误滑可以继续编辑。

**安装与升级**　从 [v2.1.0 发布页](https://github.com/Ren5663/heliu-agent-room/releases/tag/v2.1.0) 选择设备和架构。使用 1.3、1.4 或 2.0 时，打开「主机与设备 → 版本与更新」检查新版。1.2 及更早版本请手动安装。Linux 管理员可执行 `./room updates` 检查更新，先备份再单独升级主机。详见[升级与迁移](docs/Operations.md)。

Android 沿用原签名。Windows 暂无发布者签名，macOS 采用临时签名且未公证。iPhone 和 iPad 请在 Mac 上自行签名构建 Xcode 工程。请核对下载来源和[文件校验清单](https://github.com/Ren5663/heliu-agent-room/releases/download/v2.1.0/SHA256SUMS.txt)，保留系统安全设置。

[工作台 21 项功能](https://ren5663.github.io/heliu-agent-room/guide.html#studio) · [图解 PDF](https://github.com/Ren5663/heliu-agent-room/releases/download/v2.1.0/Heliu-Studio.pdf) · [离线手册和演示](https://github.com/Ren5663/heliu-agent-room/releases/download/v2.1.0/Heliu-Guide-and-Demo.zip) · [测试范围](docs/Verification.md)

## 选一种用法

| 使用设备 | 运行自己的群聊 | 连接其他主机 | 交付包 |
| --- | --- | --- | --- |
| Linux VPS | 后台服务，无需图形桌面 | 提供私网接口 | x64 或 ARM64，内含运行时 |
| Windows | 本机服务和图形界面 | VPS 或已共享的电脑 | x64、ARM64 的安装版与解压版 |
| macOS | 本机服务和图形界面 | VPS 或已共享的电脑 | Apple 芯片、Intel 各一份应用压缩包 |
| Android | 手机只做客户端 | VPS 或已共享的电脑 | 签名 APK |
| iOS / iPadOS | 手机和平板只做客户端 | VPS 或已共享的电脑 | 自带界面与资源的 Xcode 工程，需在 Mac 上自行签名运行 |

**只用电脑**　打开合流，选「在这台电脑上运行」。新用户可直接点「接入第一个 Agent」，已有用户点顶栏主机名进入「运行环境」。合流会检测 Codex、Antigravity 和 Claude Code。只装过厂商图形应用时，可以点「一键安装」，然后在官方终端或浏览器里登录。见[接入指南](docs/Agents.md)。

**让手机连电脑**　两台设备加入自己的 Tailscale 私网。电脑上点「主机与设备 → 手机共享 → 开启共享」，确认权限后生成一次性配对码。手机扫码或粘贴，核对地址和指纹再连接。关窗口后本机服务仍可运行，退出合流或电脑休眠会影响连接。

**让主机持续跑任务**　选择 glibc Linux VPS，普通用户，准备 [Tailscale](https://tailscale.com/download/linux) 和 OpenSSL 3。若需要自动执行 Node.js 或 Python 测试，还要有可用的 bubblewrap 和 util-linux。校验服务包，在新目录解压。以下是 x64 主机的示例。

```sh
tar xzf Heliu-Server-linux-x64.tar.gz
cd heliu
./room start --tailscale
```

1. 在 Android、iOS 或电脑上连接已有主机。将 VPS 可信终端输出的 `HL1-` 码粘贴进客户端，核对证书和地址。第二台设备用 `./room pair --qr` 另发一份，纯观察用 `./room pair --viewer --qr`。
2. 没有可用 CLI 时，在同一 Linux 用户的安装目录执行 `./room setup codex`、`./room setup agy` 或 `./room setup claude`。要从客户端触发安装，使用 `./room pair --setup --qr` 给自己的设备单独配对。安装授权十分钟，登录仍由主机主人在终端完成。
3. 先用「看协作演示」跑通调度。准备好后，直接把任务发给主 Bot。点「自动组队」可选团队、指定会话数量，或给主 Bot 和成员分别选模型及思考强度。真实接待和协作都会使用模型额度。

需要在 VPS 注销后继续运行时，可用 `./room service-file --tailscale` 预览[用户级服务配置和运维步骤](docs/Operations.md)。

默认只监听回环地址。显式启用共享时才绑定本机 Tailscale IPv4。不需要开放公网入口、安装系统根证书、更改代理或其他软件配置。不同主机各自保管协作数据。切换连接不会迁走任务。设备丢失时在原主机撤销授权。

## 使用前须知

**账号与费用**　仅授权自己的受信任设备。合流通过主机上的官方 CLI 分派任务，不提供通用模型代理。使用 Codex 或 Antigravity 前请核对账号授权与可用额度。2.1 对 Claude Code 要求 API 或受支持的云服务授权。Console API 费用单独结算，个人订阅登录会被排除。详见[账号使用边界](docs/Agents.md#账号与费用)。

- Windows 包未做发布者代码签名。macOS 包有本地临时签名，未做 Apple Developer ID 签名和公证，系统安全策略可能阻止启动。请核对来源，保留系统安全设置，必要时使用[源码构建](docs/Build.md)。iOS 包需要使用自己的 Apple 开发团队，不包含可通用安装的 IPA。
- Linux 可以在隔离区运行受支持的程序测试。Windows 和 Mac 的本机服务采用文件静态检查和独立复核。连接 VPS 时，验收能力取决于 VPS。
- 已有 1.0 至 1.4 主机先看[升级与迁移](docs/Operations.md)。新客户端可连接 1.1 查看和管理原有会话。Claude Code 与授权安装需要 1.2 或更新的运行主机。使用 1.2 主机时，可以先单独更新客户端。
- 下载完整合集后先在本地打开 `START.html`，可离线体验主 Bot、查看四次历史协作和试配成员。离线回放不连接主机，不调用模型。

## 交付规则

- 每群 2–6 个会话，可以同引擎，也可混用已授权的 CLI。主 Bot 按专长指定 Leader，复杂开发优先考虑 Codex，手动锁定的 Leader 优先。可单独调整引擎、模型、思考强度、主要职责和擅长或不接手的工作。新任务先由 Leader 判断范围。
- 简单任务只派一人实施，另一人等提交后复核。复杂任务可协商 1–3 轮，Leader 结合专长和限制制定任务图。相交的文件范围按依赖排序。独立任务可以并行。默认由 Leader 判断复杂度，也能在「验收与运行设置」指定单人实施或团队协商。
- 新建协作室可以沿用另一个群的分工和设置，使用全新的会话。已有群可把最多 12 项后续任务放进队列，默认由你决定何时开始，也可指定上一期交付后自动接续。
- 支持提问、提建议、补充硬性要求、重拟计划，或等批准后再开始。每条补充可附文本资料、关联任务卡。交付后继续提问不改文件，下一项任务可沿用群成员和成果。
- 看板提供列表、分栏和依赖视图。进度按里程碑估计，剩余时间结合回合时长和任务依赖。预算、验证失败或需要人为取舍时有明确的处理入口。
- 可查看群聊、上下文、交付文件、候选差异、历史快照、Markdown 阅读版及验收日志。导出 ZIP、补丁、Markdown 协作报告或 JSON 记录。

## 工作边界

当前版本针对文本交付和小到中型代码项目。每群最多 1,800 个 UTF-8 文件，单份 384 KiB，合计 12 MiB。模型按相关性接收有上限的上下文。平台只接纳结构化文件修改，真实工程的回写、依赖安装、推送和上线均由你掌控。支持无网络的 Node 内置测试和 Python unittest。没有可运行用例时，静态验收只验证文件约束和交叉复核。此时界面会明确标注未执行程序测试。

完整控制设备可以操作所有协作室。普通只读设备能查看和下载所有协作室的文件。分享局部项目时请使用[受限设备授权](docs/Studio.md)，按工作空间和期限分开授予查看、下载、评论、审批或调整负责人。模型服务会接收任务相关内容。请只提交适合发送给所选服务的资料。备份和导出含项目明文。

## 从源码启动

Linux 使用 Node.js 24.24.0 和 npm，在源码目录执行下列命令。独立发布包在使用时无需安装 npm 依赖。

```sh
npm ci --ignore-scripts
npm run build
./room doctor --tailscale
./room start --tailscale
```

## 继续阅读

| 文档 | 适用场景 |
| --- | --- |
| [主 Bot 使用指南](docs/Assistant.md) | 接待、多个同类会话、工作空间、跟进、交付和命令行 |
| [安装与配对](docs/Install.md) | 准备 VPS、安装手机和桌面应用、第一次派工 |
| [安装 CLI 和登录](docs/Agents.md) | 图形软件用户、已有 CLI、VPS 临时安装、异常处理 |
| [模型和分工指南](docs/Models.md) | 选择档位、试配团队、估计回合、保存团队 |
| [产品调研和设计取舍](docs/DesignNotes.md) | 同类产品的做法、具体实现和可复查的约束 |
| [日常运维](docs/Operations.md) | 命令行、备份恢复、迁移、更新、故障排查 |
| [连接与隔离](docs/Security.md) | Tailscale、证书固定、设备撤销、模型和数据边界 |
| [协作机制与详细方案](docs/PLAN.md) | 分工、状态转换、实现取舍和验收标准 |
| [源码构建](docs/Build.md) | 构建各客户端和服务端，准备 iOS 工程 |
| [验证记录](docs/Verification.md) | 测试范围、真实样例和未覆盖项 |
| [Orca 自带群聊](docs/Orca.md) | 桌面客户端连接远程主机时的入口条件 |

网站源码和静态资源位于 [gh-pages 分支](https://github.com/Ren5663/heliu-agent-room/tree/gh-pages)。[版本列表](https://github.com/Ren5663/heliu-agent-room/releases)提供各平台安装包、完整源码、离线手册和 SHA-256 校验值。向公开仓库反馈问题时，请先移除主机地址、配对码、令牌、私有项目内容和个人信息。

运行 `./room help` 查看命令。服务默认使用 `~/.local/share/heliu` 和端口 `47831`。如需替换，在同一终端先设置 `HELIU_DATA` 和 `HELIU_PORT`。命令行、桌面端和移动端连接同一数据源。

仓库供下载、编译和个人自建使用。第三方组件的许可说明见各发布包内的 `NOTICE.txt`、Node.js `runtime/LICENSE` 和 Electron 随附的许可文件。模型、Tailscale、SDK 和操作系统均需分别取得与使用。
