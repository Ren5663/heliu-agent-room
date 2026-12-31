// Only listed screenshots and release files can be included in the public site.
export const styles=[
  ['glass','液态玻璃','Liquid Glass'],
  ['pixel','像素艺术','Pixel art'],['hills','青绿山水','Ink landscape'],
  ['bau','包豪斯','Bauhaus'],['space','复古未来主义','Retro futurism'],
  ['flora','新艺术运动','Art Nouveau'],['deco','装饰艺术','Art Deco']
]
export const views=[
  ['assistant','你的助理','Your assistant','tour-desktop','tour-phone',
    '同一条对话里发出需求、查看分工、收取成果。图中三个 Codex 会话正在整理旅行清单。',
    'Send the request, review assignments and collect the files in one conversation. This example uses three Codex sessions.'],
  ['board','看板','Board','bot-desktop-board','bot-board-live',
    '打开任务卡，查看执行人、复核人、依赖和剩余时间估计。需要你处理的步骤会单独标出。',
    'Open a task for the assignee, reviewer, dependencies and time estimate. Decisions that need your input are highlighted.'],
  ['chat','群聊','Chat','discussion','bot-chat',
    '看负责人如何分工，按问答和交接筛选消息。引用一条消息，就能把追问交给对应的智能体。',
    'See how the lead assigned each task. Filter handoffs, quote a message and direct questions to a specific agent.'],
  ['team','组队','Agents','member-settings','phone-team',
    '指定模型、思考强度、职责和专长。每个协作空间可以使用 2 到 6 个独立会话。',
    'Choose models, reasoning effort, roles and strengths. Each collaboration space can have two to six independent sessions.'],
  ['studio','工作台','Tools','studio-desktop','studio-mobile',
    '从工作台查找进展简报、待办事项、项目记忆和常用流程。需要时直接搜索功能名。',
    'Open Workspace tools to catch up on decisions, progress, project rules and saved workflows. Search by feature name.'],
  ['decision','待办','Decisions','studio-local','studio-decision',
    '一个步骤需要你答复时，不依赖它的任务仍可继续。打开原文，查看问题和影响范围。',
    'While one step waits for your input, unrelated work can continue. Read the original message to see what is affected.'],
  ['files','交付','Files','diff','studio-annotations',
    '对照版本差异，给文件加批注。把同一版的意见汇总后一次发出，避免重复修改。',
    'Compare versions and annotate the files. Group feedback on the same version into one revision request.'],
  ['compare','对比','Compare','studio-comparison-full','studio-comparison',
    '让两组会话分别尝试，比较结果后再选择。原始文件与其他候选会保留。',
    'Try independent approaches in separate spaces. Compare the results before choosing one. Keep the original and other candidates.'],
  ['theme','外观','Display','theme-1360-settings','theme-390-settings',
    '在手机和电脑上分别选主题、深色模式和语言。改外观不会改动正在执行的任务。',
    'Choose the theme, dark mode and language independently on each device. Running tasks are unaffected.'],
  ['updates','更新','Updates','update-Windows','update-Android',
    '打开「版本与更新」检查 GitHub 上的新版本。核对版本和平台后再下载。图中使用模拟更新。',
    'Check GitHub from Version and updates. Confirm the version and platform before downloading. Screenshots use simulated releases.']
]
export const platforms=version=>[
  ['Windows','电脑端 · Windows 10 及以上','Desktop · Windows 10 or later',[
    ['Heliu-Setup-Windows-x64.exe','x64 安装版','x64 installer'],
    ['Heliu-Setup-Windows-arm64.exe','ARM64 安装版','ARM64 installer'],
    ['Heliu-Windows-x64.zip','x64 免安装','x64 portable'],
    ['Heliu-Windows-arm64.zip','ARM64 免安装','ARM64 portable']
  ]],
  ['macOS','电脑端 · macOS 13 及以上','Desktop · macOS 13 or later',[
    ['Heliu-macOS-arm64.zip','Apple 芯片','Apple silicon'],['Heliu-macOS-x64.zip','Intel 芯片','Intel']
  ]],
  ['Linux','服务端 · 内含运行时','Headless host · Runtime included',[
    ['Heliu-Server-linux-x64.tar.gz','x64 服务端','x64 server'],['Heliu-Server-linux-arm64.tar.gz','ARM64 服务端','ARM64 server']
  ]],
  ['Android','手机端 · Android 8.0 及以上','Client · Android 8.0 or later',[
    ['Heliu-Android.apk','签名 APK','Signed APK']
  ]],
  ['iOS / iPadOS','客户端 · iOS 16 及以上，需自行签名','Client · iOS 16 or later, sign on a Mac',[
    ['Heliu-iOS-Xcode.zip','Xcode 工程','Xcode project']
  ]],
  ['','手册、演示与源码','Guides, demos and source',[
    ['Heliu-Guide-and-Demo.zip','手册和演示合集','Guides and demos'],
    ['Heliu-Source.zip','完整源码','Source code'],
    ['Heliu-'+version+'.zip','全平台完整合集','All platforms'],
    ['Heliu-Studio.pdf','21 项功能图解 PDF','21 features · PDF'],
    ['Heliu-Studio.html','工作台离线导览','Workspace tour'],
    ['Heliu-Checks.html','测试与校验记录','Tests and checksums'],
    ['Heliu-Guide.html','离线手册','Offline manual'],
    ['heliu-preview.html','离线演示','Offline demo'],
    ['Heliu-Update.json','签名更新清单','Signed update manifest']
  ]]
]
