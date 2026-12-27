# 在现有 Orca 上找到群聊

核对日期为 2026 年 12 月 26 日。依据是 v1.4.323 运行端、同版本公开源码和官方文档。客户端可能是另一个版本。本文只讲 Orca 自带的功能，独立平台「合流」无需执行这里的步骤。

## 为什么普通会话里没有建群

- CLI 是执行引擎。Bot 是具备名称、角色、记忆、工作位置和成员身份的对象。已经打开的两条 CLI 会话不会自动成为两个 Bot，也不自动把旧上下文交给群。
- 可通过只读的 Bot 列表核对当前所选主机的成员。只安装 CLI 仍可能得到零名可用的 Bot。这个数字仅代表该次查询范围。
- [桌面代码](https://github.com/stablyai/orca/blob/v1.4.323/src/renderer/src/components/bots/SidebarBotsSectionContent.tsx#L243)以列表至少两名为条件。[主侧栏和独立窗口](https://github.com/stablyai/orca/blob/v1.4.323/src/renderer/src/components/bots/BotSidebarSectionHeader.tsx#L104-L124)处理不同。收起后没有加号，主侧栏展开时选项可能置灰，独立窗口会隐藏不可用的建群项。[移动端](https://github.com/stablyai/orca/blob/v1.4.323/mobile/src/bots/bot-group-menu-actions.ts#L10-L18)在主机不支持群或成员不足两人时隐藏建群选项。
- 如果整个 Bots 区域都缺失，检查侧栏是否收起、是否隐藏该区、[Settings → Bots → Enable bots](https://orca.dev/docs/bots) 及所选主机。远端主机有[自己的开关](https://github.com/stablyai/orca/blob/v1.4.323/src/renderer/src/components/settings/bots/use-server-bots-enabled.ts)，还可能受[团队策略](https://github.com/stablyai/orca/blob/v1.4.323/src/renderer/src/lib/bots-enabled.ts)影响。仅凭服务器结果无法确定客户端本地开关。无需为找入口重置配置、升级服务器或重装 CLI。

## 桌面端连接远程服务器时

1. 先看桌面端 Settings → Bots 的 Enable bots。如果之前在首次引导选过 [Skip 或 Hide](https://github.com/stablyai/orca/blob/v1.4.323/src/renderer/src/components/bots/SidebarBotsEmptyState.tsx#L18-L29)，该操作会关闭 Bots。主开关开启后，继续向下看 [Enable bots on 〈服务器名〉](https://github.com/stablyai/orca/blob/v1.4.323/src/renderer/src/components/settings/bots/BotSettingsGroups.tsx#L217-L241)。如果显示团队限制或无法连接，先区分权限问题和连通性问题。
2. 从桌面主窗口左侧的 Bots 展开操作。在新建 Bot 的 Computer 里选择同一台已配对的 Orca Server。[普通 SSH 目标](https://github.com/stablyai/orca/blob/v1.4.323/src/renderer/src/components/bots/create/bot-create-hosts.ts#L57-L115)只提供 SSH 连接时不可选作 Bot 主机。服务器能跑 CLI 不保证客户端已经打开两处开关。
3. 当两名成员都在这台服务器，群就[归这台服务器](https://github.com/stablyai/orca/blob/v1.4.323/src/renderer/src/components/bots/BotGroupMembersDialog.tsx#L182-L197)，无需电脑本地再建一个 Bot。若跨多台主机选人，群由创建它的电脑托管，该电脑也要有成员。远程服务器并不等同于群的远程成员。

## 最短试用路径

1. 在桌面主侧栏展开 Bots，点击旁边的 ＋ → New bot → Start from scratch。把第一个命名为 Builder，在 Change 里选执行主机和 Codex。再用同样方法建名为 Reviewer 的 Bot，选择同一主机和 Antigravity。[该版本允许两种引擎作为 Bot](https://github.com/stablyai/orca/blob/v1.4.323/src/shared/bots/bot-agents.ts)。在手机上从首页 Bots 或主机的 Bots 页操作，先在同一主机创建两名 Bot。
2. 回到 Bots 的 ＋，选择 New group chat 或 New group，勾选两名 Bot。群名随意。跨机群有发言和附件限制，建议首次选在同一台主机，避免额外配对。
3. 在群里投放下面的试验任务。点名时使用界面显示的成员名。不要把凭据写进群里。观察群的 Items、成员卡片和需要处理的决策。
4. 验证两位成员轮流发言且最后停下。要测试开发，可换成一个已获授权的测试仓库，并补充验收命令和可写目录。原生 Bot 的工作会消耗各 CLI 的使用额度，创建前可先了解默认的建议和记忆维护设置。

> @Builder 请整理一份命令行单位换算器的交付计划，包含零值、负数和输入错误。写清验收例子后，在回复中用 @ 加成员名点名 Reviewer 让他找反例。Reviewer 只挑一个最重要的遗漏，在回复中点名 Builder 并给出修正建议。Builder 收到建议后定稿，列出最终验收清单，结束时不再点名任何人。此次只需文字，禁止改动文件和外部服务。

如果只想先唤醒一位，在首条消息中仅实际点名 Builder，后续在正文以普通名字描述另一位，请 Builder 在它的回复中使用 @ 加成员名交接。首条同时带两个有效提及可能让两位一起启动。

## 能力边界

| 需求 | 原生路径 | 需要留意 |
| --- | --- | --- |
| 共享讨论 | Bots 群、成员提及、子话题 | [接力发生在成员一轮回复后](https://github.com/stablyai/orca/blob/v1.4.323/src/main/bots/bot-group-mention-handoffs.ts)，忙时可能排队 |
| 查看进度 | [群内 Items](https://github.com/stablyai/orca/blob/v1.4.323/src/renderer/src/components/bots/BotGroupItemsPanel.tsx)，按成员及 Needs you 筛选 | 群里的事项与某个编排 Run 的依赖图是两种记录 |
| 自动分工 | [Bot 工作流](https://orca.dev/docs/bots/use-cases)、[Orchestration](https://orca.dev/docs/cli/orchestration) 的任务依赖、消息、派工、决策门 | Run 保存状态，具体何时派工和复查由协调者决定。官方文档所说的实验编排面板与 Bots 群入口分开 |
| 多人唤醒 | 群聊里用 @everyone 或点名，在编排命令里用 Run 的 @all | 二者的收件人范围不同。普通进度消息也不一定唤醒 Bot |
| 验收 | 可以要求协调者跑测试并返工 | worker 报告任务执行结束时，实际检查仍可能失败。应读取测试证据，明确完成条件与退出条件 |

**结论**　只需讨论、接力和事项列表，可直接使用 Orca。需要强制独立审查、可重复运行的验收、失败后按预算修复、全程单独留痕时，可用本项目。两边完全分开，没有同步已有会话或转接现有终端。
