# 从协作产品到可验证的功能

这份记录解释截至 2.0 的几个设计决定。外部资料用于核对公开功能和交互方式。合流独立实现服务、客户端、工作流和存储，运行时无需连接这些协作产品。

## 按任务创建项目

[Mira 的 Bot 与助手](https://mira.pro/docs/bots)把提需求、派工和查看结果放在一条对话里。[Cindy 的团队与跨端用法](https://cindy.cn/docs/zh-cn/reference/faq/)展示主智能体、多个 Worker 以及工作区隔离的思路。

合流采用两层分工。你的助理是控制设备共享的入口，主机在接待阶段只给它任务、附件名、显式引用的对话和允许使用的会话。普通问题直接答复，项目任务交给专门的协作空间。接待回合没有成员写权限。房间里的负责人先决定范围，安排人选和复核，验收结束后向你的助理汇报。交付消息同时给出可核对的验收结论和文件入口。

引擎、账号和会话是三个概念。每个成员有独立标识、工作目录和线程。同一 CLI 可以承担多个角色。共用的服务商账号仍可能有共同额度。项目的名称由人或模型确定，实际路径只由合流生成。新群默认不带入其他群的代码和对话。

手机首屏保留目标、附件和组队入口。详细分工、审批、费用相关档位和文档预览按需展开。界面用线性图标、统一日期、可滚动区预留和简化的文字层级。绿色圆点只表示在线或活动状态。金额表格按列右对齐，预览保留原有小数精度，不改源文件。

## 把运行主机放在入口处

从 [Orca 的几种运行方式](https://orca.dev/docs/ways-to-run)、[远程服务器](https://orca.dev/docs/remote-servers)和[手机端](https://orca.dev/docs/mobile)可以看到，拥有 VPS 和只使用本机的用户都需要一个能长时间保留任务的主机。[指定 Bot 的运行主机](https://github.com/stablyai/orca/blob/v1.4.323/src/renderer/src/components/bots/create/bot-create-hosts.ts)和[查找 CLI](https://github.com/stablyai/orca/blob/v1.4.323/src/main/command-path/agent-detection-shell-path.ts)也是两件不同的事。

合流让用户先选择主机，再根据这台主机上可用的 CLI 展示会话。桌面内置服务可以单独使用。同一台电脑也可以连接另一台电脑或 VPS。手机只连接主机。添加远程主机不会启动本机模型。每次切换都替换工作台的连接标识，来自旧页面的写入请求在目标主机执行前即被拒绝。群和文件不随设备漫游。

已有桌面应用的用户常以为模型已经可以调用。安装状态分为「未安装 CLI」「待登录」「已登录」，另列执行文件或探测异常。用户可选择已有程序或把官方 CLI 安装到该实例目录。优先展示已经授权的账号，检测到异常时保留手选路径，不自动换账号。手机端临时安装权限与日常控制权限分开，登录终端由主机主人操作。详见[安装与登录](Agents.md)。

## 让用户决定每个会话的能力和成本

[OpenCode 的模型变体](https://opencode.ai/docs/models/#variants)把一组可选参数与具体型号放在一起。[Codex App Server 的模型列表](https://learn.chatgpt.com/docs/app-server#list-models)提供可用模型、默认值和支持的推理等级。[Antigravity 的强度说明](https://antigravity.google/docs/cli/commands/effort/)区分交互式设置与一次调用的参数。

合流在选定模型后再列出实际支持的档位。可选的「按阶段调整」只使用普通档位。新建、恢复会话、补充意见以及完成后的追问都走同一个参数选择器。模型调用记录保留发出的请求和策略原因，避免把默认档位或服务商内部行为当作已验证事实。

### 数据来自哪里

| 引擎 | 读取与兼容处理 |
| --- | --- |
| Codex | 直接调用安装在服务账号下的 `codex debug models`。仅解析可显示的型号、标签、受支持档位和有效默认值。检查 `exec` 和 `exec resume` 两条路径是否都报告 `--effort` |
| Antigravity | 使用 `agy --no-server --output-format json models`。只有在型号后缀与显示标签中的强度吻合且支持单次覆盖时，才合并为基础型号和档位。旧 CLI 保留完整型号 |
| 没有目录 | 可刷新、跟随 CLI 或手填受限格式的标识。无法确认支持的组合不能带指定强度发出。已保存的型号在执行前仍要校验 |

具体命令依赖 CLI 版本，特别是诊断子命令。公开协议是设计参考。这里没有启动常驻的模型目录服务，也不会保存 CLI 输出里的说明词、账号字段、价格和完整原始 JSON。运行时从当前服务的目录取值，发布包内的静态型号只用于离线试配。新会话和恢复会话使用独立参数数组，不经 Shell 拼接。详见 [模型操作说明](Models.md)。

[Claude Code 的型号与别名](https://code.claude.com/docs/en/model-config)可能受组织策略和账号约束。合流在 CLI 提供对应参数时显示可用别名和保守档位，允许输入明确型号。默认只加入两名成员。第三种引擎已经登录时，添加第三位会先选它，用户仍可改用同一引擎的另一个独立会话。

## 让协作有明确归属

[Claude Code 的 Agent Teams](https://code.claude.com/docs/en/agent-teams)展示了组长、共享任务列表、成员间通信和计划确认。合流将每项实施工作约束在一张有明确负责人的卡片里，协商不授予写权限。服务端按成员偏好生成实施候选，并将这些提示和用户要求一起交给负责人。指定「不接手」的类别会在分配、交接和返工时校验。

复核人必须与当前执行人不同。有多名候选时，优先考虑对该领域或验证工作的专长，也考虑引擎和模型差异、已安排的复核量。两人群的非作者仍负责复核。多人协作不能让任意两张卡同时提交有交集的文件范围。组长可以自己接手一张卡，也必须接受其他人检查。

## 发现停滞后再协调

[Microsoft Magentic-One 的工作流](https://microsoft.github.io/autogen/0.5.1/user-guide/agentchat-user-guide/magentic-one.html)记录进展，在缺少有效推进时重新考虑路径。合流用可复查的事件触发协调。

1. 阻止转回上一任负责人的来回交接。同一成员向同一人重复已回答的问题时，不再把问题发给对方。连续三次交流后仍要继续询问或交接时，也先交给组长。相同问题按大小写、全半角、空白和标点归一，语义不同的问法不做昂贵的模型判重。
2. 同一张卡连续二次返工且仍在上限内，负责人检查已经提交的候选、退回意见、验收条件和同伴答复。计划外的新要求先由负责人消化。处于执行中的并行调用先收尾，协调时不派其他新工作。
3. 每张卡最多有一次成功的协调决定。负责人可以给出可验证的新做法，让唯一的原负责人继续，或将卡转给另一位可接手的成员。缺少必要信息时向用户提问。协调不允许写文件、直接通过、重置返工次数或增加预算。无效的结构化回复沿用有界重试。
4. 再次出现相互转交、重复提问等交流停滞时，会请求用户处理。后续返工仍受原上限限制。看板卡片、公开群聊和导出报告可以核对协调原因和决定。

## 让用户只处理有必要的事情

[Paperclip 的阻塞收件箱](https://docs.paperclip.ing/guides/day-to-day/blocked-inbox/)和[统一决策队列](https://docs.paperclip.ing/guides/day-to-day/decisions/)启发了「协作概览」。打开后先看等待最久的请求，区分确认计划、成员提问、错误、预算、返工和恢复。每项只有摘要，进入原群才确认，提交携带对应的任务周期和决策编号。另一台设备已经处理过的旧请求会被拒绝。

常用团队由控制端共享。新版客户端编辑成员时会记录当时的成员版本和编辑目的。服务端在同一次写入事务中检查版本、保存修改。如果某台设备已添加第三位成员，另一台仍在填写的入群表单可以按更新后的名单调整序号，不能变成修改第三位成员的表单。草稿和未上传的附件默认保留在当前窗口。开启持久化后按设备配对分开加密保存，切换协作空间不会交给另一群。需要优先关注某项任务时，可以把它移到后续任务队首，自动执行仍需用户显式选择。

## 可核对的实现

| 范围 | 代码 | 验证 |
| --- | --- | --- |
| 多主机选择、凭据和备份 | `clients/desktop/controller.ts`、`clients/desktop/vault.ts`、`web/hosts.tsx` | `tests/desktop-ui.ts`、`tests/upgrade.mjs` |
| 引擎查找、安装与登录 | `server/paths.ts`、`server/installer.ts`、`server/login.ts`、`server/assisted.ts`、`web/setup.tsx` | `tests/installer.test.ts`、`tests/login.test.ts`、`tests/assisted.test.ts`、`tests/setup-ui.ts` |
| 移动端接口和配对 | `shared/bridge.ts`、`clients/android/src`、`clients/ios/Heliu` | `tests/android.ts`、`tests/IOSCheck.swift`、`tests/pair-ui.ts` |
| 模型目录和参数 | `server/catalog.ts`、`shared/models.ts`、`server/cli.ts` | `tests/models.test.ts`、`tests/session-live.ts`、`tests/effort-live.ts` |
| 分工和停滞协调 | `shared/routing.ts`、`server/flow.ts`、`server/prompt.ts` | `tests/leader.test.ts`、`tests/routing.test.ts` |
| 团队和跨端通知 | `server/teams.ts`、`server/http.ts`、`web/teams.tsx`、`web/attention.tsx` | `tests/teams.test.ts`、`tests/models-ui.ts` |
| 前端预演和草稿 | `web/projection.tsx`、`web/drafts.ts` | `tests/screens.ts`、`tests/models-ui.ts`、`tests/routing.test.ts` |

真实调用测试必须显式开启，使用自建者的模型额度。其余测试可使用固定响应和独立临时数据库。

## 2.3 的材质与动效

新设备使用液态玻璃。参考 [Apple 的 Liquid Glass 介绍](https://developer.apple.com/videos/play/wwdc2025/219/)，把半透明材质集中在导航、输入栏和前景面板。正文使用稳定的底色。插画是随客户端分发的原创矢量图。各端共用同一套网页材质，模糊不可用或需要增强对比时改用实色。

Android 按[边到边布局](https://developer.android.com/develop/ui/views/layout/edge-to-edge)处理系统栏、刘海和键盘。原生层把安全边距交给界面，状态栏下方也由同一个窗口绘制。这样拖动弹窗时只有一个遮罩。桌面端和手机端共用开合逻辑，关闭时先确认未保存的编辑，再让面板离开。用户可在过渡中接手拖动。

设计复查参考 [Impeccable](https://github.com/pbakaus/impeccable)、[UI UX Pro Max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) 和 [Vercel 的界面审查清单](https://github.com/vercel-labs/agent-skills)。检查按钮层级、触摸目标、焦点归还、可读性和减少动态效果。项目没有随包引入这些工具。

## 2.2 的界面与语言

个人选择和团队共享决定分开存放。艺术主题、浅色或深色、界面语言只属于当前设备。任务的原始语言随请求保存，两个设备同时查看同一主机时可以使用不同语言。保留用户原话、代码、文件名、智能体的真实回复和历史记录，避免因翻译产生新的任务指令。

六幅风景由本地矢量图绘制，主色和操作反馈随主题变化。主题预览和问候区可以展示细节，正在处理的卡片和群聊保留可阅读的留白。图标、选中标记和状态文字有独立含义，完成状态与在线状态分别显示。

## 2.0 的协作工作台

参考 [Mira 的协作与多机](https://mira.pro/docs/team)、[Cindy 的项目任务](https://cindy.cn/docs/zh-cn/work/tasks/)和[常见问题](https://github.com/makecindy/cindy/blob/main/docs/faq.zh-CN.md)。将多机使用、任务选择、确认和持续跟进落实为可检查的授权。完整交互见[工作台指南](Studio.md)。

- 一次任务始终只有一个有效负责人。只有明确选择对比时才对同一起点发出多份独立任务。
- 用设备、项目、协作空间、轮次、任务和交付版本区分上下文。默认在前台提示数量，原文由设备主动打开。
- 交件、验收、构建、签名和发布各自有证据。发布跟进参考 GitHub 的[拉取请求状态](https://docs.github.com/en/rest/pulls/pulls#get-a-pull-request)、[审查意见](https://docs.github.com/en/rest/pulls/reviews#list-reviews-for-a-pull-request)和[按标签查提交](https://docs.github.com/en/rest/commits/commits#get-a-commit)接口。审查按当前提交去重，评论不能代替批准，审批统计不代表仓库分支保护规则已满足。GitHub 的 [REST API 变更记录](https://docs.github.com/en/rest/about-the-rest-api/breaking-changes)说明部分响应已移除合并提交字段。合流会核对该 PR 的[合并事件](https://docs.github.com/en/rest/using-the-rest-api/issue-event-types#merged)及时间，缺少唯一依据时保留未核实。
