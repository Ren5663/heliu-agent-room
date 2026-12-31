# 从源码构建

同一套源码可部署到不同用户的电脑或 VPS。安装包不含预置主机、配对码或个人签名密钥。每台主机首次启动时创建自己的服务身份。只用下载包的用户请看[安装与配对](Install.md)和[接入指南](Agents.md)。

## 直接运行源代码

准备 Node.js 24.24.0 和 npm。用新目录解压源码包，在包含 `package.json` 的目录执行下列命令。依赖版本和完整性值记录在 `package-lock.json`。请保留 npm 对当前系统原生依赖的安装，勿加 `--omit=optional`。

```sh
npm ci --ignore-scripts
npm run typecheck
```

**在 Windows 或 Mac 使用桌面端**　执行 `npm run desktop`。命令先构建共享组件，再由本地 Electron 启动 `dist/desktop`。当前版本的 Electron 包首次运行会下载对应系统的运行时，需要网络。应用图标已经放在 `clients/art`，无需另装浏览器。开发模式用于本地验证，发布包还会封装 ASAR、限制启动参数和校验内嵌资源。

**在 Linux 使用命令行**　执行 `npm run build`，再用 `./room doctor` 检查依赖，或 `./room start --tailscale` 启动私网服务。解压器若丢失可执行权限，先在源码根目录执行 `chmod u+x room scripts/*.sh clients/ios/build-simulator.sh`。开发测试和正式使用请分别指定 `HELIU_DATA` 与 `HELIU_PORT`。不要对已有数据启动两个版本的写入进程。

## 检查和构建环境

以下完整发布流程在 Linux x64 上执行。准备 Bash、Python 3、GNU coreutils、tar、xz、gzip、unzip、curl、dpkg-deb、OpenSSL 3，验包用 7-Zip。浏览器测试需要 Chromium，默认路径 `/usr/bin/chromium`，可用 `CHROMIUM` 指定。需要中文字体才能生成中文截图。隔离执行检查使用 bubblewrap、util-linux 的 prlimit、Python 3 和 Node.js，交互登录替身测试还使用 `script`。依赖不满足时要核对跳过和失败的项目。

```sh
npm run check
npm run screens
```

`check` 包含严格类型检查、单元和集成测试、带 API 的浏览器测试，以及 Android、iOS、桌面的本地配对界面和 CLI 安装交互测试。普通测试用模拟响应或专门的替身程序，不向模型提交任务。`screens` 先构建可交互的离线回放，再验证分工预览、切换引擎和不同屏幕宽度。更新和下拉手势也可用 `npm run test:updates` 与 `npm run test:sheets` 分别复验。前者只访问本地的测试接口。后者通过 Chromium 的触摸输入验证收起、回弹、反向滑动、滑动中断、内容滚动和草稿保护。

SDK 和工具的选装脚本只下载、校验、解压到当前源码的 `.tmp/tools`。使用专用构建用户和私有可写目录。不要复用来源不明的缓存。生成目录为 `dist/`，不会扫描个人协作实例。电脑端和服务器打包脚本会自行获取所需工具。移动端如有签名需求，使用自己的密钥并单独备份。

### 可选的 WebKit 界面回归

有可用 Playwright WebKit 的测试机上可运行 `npm run test:webkit`，另存截图到 `.tmp/webkit-screens/`。可用 `HELIU_WEBKIT` 指定兼容的 WebKit 启动程序。若需下载浏览器，在专用测试目录运行 `npx --no-install playwright-core install webkit`。浏览器需要可用的系统运行库。此测试只覆盖应用页面和模拟的原生接口，不需要模型账号。它不编译 iOS 原生部分。

## Linux 服务端

```sh
npm run pack:server
node tests/portable.ts
```

输出 `dist/servers/Heliu-Server-linux-x64.tar.gz` 与 `dist/servers/Heliu-Server-linux-arm64.tar.gz`。脚本从 [Node.js 24.24.0](https://nodejs.org/dist/v24.24.0/) 获取对应的运行时并核对锁定的 SHA-256。包内含 Node、许可、说明、命令入口和 Web 资源。运行服务端无需 npm。

测试在空白 HOME、随机端口和临时数据目录中解压并启动发布包。如果具备本机 Tailscale IPv4，会验证私网 TLS，结束时关闭临时实例。x64 构建机可以再运行以下测试。ARM64 模拟环境仅做静态验收。

```sh
QEMU_AARCH64=/path/to/qemu-aarch64 QEMU_ARM_LIBS=/path/to/aarch64-linux-gnu node tests/portable.ts --arm
```

## 打包 Windows 和 Mac

```sh
npm run pack:windows
npm run pack:mac
node tests/desktop-archive.mjs
```

- 使用 Electron 45.8.2。Windows 输出 x64、ARM64 各一个 NSIS 安装程序和一个免安装 ZIP。macOS 输出 Apple 芯片和 Intel 的应用 ZIP。成品位于 `dist/clients/`。两种桌面系统内置本机服务进程，无需安装 Node 或 .NET SDK。
- 单一目标可在 `npm run build:desktop` 后运行 `node scripts/package-desktop.mjs win32 x64` 或 `node scripts/package-desktop.mjs darwin arm64`。校验程序也可指定 `node tests/desktop-archive.mjs Windows-x64 macOS-arm64`。7-Zip 的路径用 `SEVENZIP` 指定。
- Windows 校验项目包括可执行文件架构、图标和版本资源、ASAR 摘要、启动限制、NSIS 解包内容与 ZIP 的逐文件比对。Mac 归档保留框架链接。校验程序检查主应用和框架的 Mach-O 架构、临时签名的代码页摘要、资源和内嵌 ASAR。
- 构建脚本只为 Mac 生成本地临时签名，Windows 无 Authenticode 签名。公开分发前应由发布者使用自己的可信证书签名，在 Mac 上完成公证并在目标机器验证。Apple、Microsoft 和各商店的签名材料都应保存在构建目录外。参见 [Electron 签名流程](https://www.electronjs.org/docs/latest/tutorial/code-signing)和[资源完整性说明](https://www.electronjs.org/docs/latest/tutorial/asar-integrity)。请保留系统安全策略。
- 如需更新图标，在装有 Chromium 的环境设置 `HELIU_NEW_ICONS=1` 后构建。检查 `.tmp/icons/` 并有选择地更新 `clients/art/`。不要把缓存目录整体纳入发布。

在 Linux x64 验证桌面交互还需要 Electron 所需的图形、字体和系统动态库。在隔离的本地测试环境中运行以下命令。

```sh
./scripts/fetch-build-tools.sh desktop-test
npm run test:desktop
```

测试通过 Playwright 启动独立的无界面 Electron 和 ASAR，只使用替身 CLI 和临时用户目录。系统选择器、打开终端和安装确认使用测试替身。测试启动参数限定在此进程，请勿用于生产。

还可以执行三项独立验收。请先完成桌面构建。第一项使用本机 C 编译器 `cc` 构建一个只有版本、状态和模拟登录的本地程序。第二项需要 Android 工具和一张已连接的 Tailscale 接口，使用测试替身模拟系统加密存储和 Tailscale 命令状态。第三项支持此前发布的 1.1、1.2、1.3、1.4、2.0、2.1 和 2.2 版 Linux x64 原始归档。先运行 `npm run pack:server`，下载任一旧版 `Heliu-Server-linux-x64.tar.gz`，按下例指定归档路径。测试会先校验固定摘要，在全新目录和临时端口启动旧服务，用桌面客户端配对，升级后检查原设备授权、证书和内容能否继续使用。后两项只使用已有的私网地址，不改动网络配置。

```sh
npm run test:desktop-install
npm run test:share
HELIU_PREVIOUS_SERVER=/path/to/v2.2.0/Heliu-Server-linux-x64.tar.gz npm run test:upgrade
```

### 在有正式身份的电脑上签名

v2.3.0 测试包的 Windows 版本没有发布者签名，Mac 版本只有临时签名，未经 Apple 公证。以下步骤供后续发行使用。所有签名机都需要可信源码、Node.js 24 和干净的工作目录。先在构建机完成四个桌面 ZIP 的验包，再锁定输入。

```sh
npm run test:signing
node scripts/desktop-signing.mjs prepare
```

把 `dist/desktop-inputs.json` 和对应平台的两个原始 ZIP 按原目录结构放在签名机的同一份源码下，保留 `dist/clients/` 路径。Windows 还需将 `clients/art/heliu.ico` 复制到 `.tmp/icons/heliu.ico`。通过独立可信渠道核对准备命令输出的 64 位十六进制 SHA-256，作为后面命令中的输入清单摘要。请先核实源码和签名脚本的提交。不要运行其他人提供的未审查签名脚本。

**Windows**　准备 PowerShell 7.2 以上版本、带 [SignTool](https://learn.microsoft.com/en-us/windows/win32/seccrypto/signtool) 的 Windows SDK、NSIS 3 和组织可用的[代码签名身份](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options)。此脚本使用当前用户 `Cert:\CurrentUser\My` 证书存储区中具备代码签名用途的有效证书。关联的密钥提供程序必须可被 SignTool 使用。硬件介质可能要求机主在本机确认。私钥无需导出。

```powershell
$certId = Read-Host "证书指纹，40 位十六进制，不含空格"
$inputHash = Read-Host "输入清单 SHA-256"
pwsh -NoProfile -File scripts/sign-windows.ps1 -Thumbprint $certId -InputSha256 $inputHash
```

如果程序不在 PATH，可加 `-SignTool` 和 `-MakeNSIS` 指定可执行文件的完整路径。证书指纹只用于选择证书。签名和 RFC 3161 时间戳都使用 SHA-256。流程会重建两个 CPU 版本的安装包和免安装版，签署主程序、卸载程序和安装程序，检查签名链、预期证书和时间戳。请在全新 Windows 用户环境试装和卸载并再次核对签名。

**Mac**　准备受支持的 Xcode 命令行工具、Python 3、钥匙串中的 [Developer ID Application 身份](https://developer.apple.com/help/account/certificates/create-developer-id-certificates/)和 [Apple 公证服务](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)访问权限。在自己的 Mac 交互式创建并验证钥匙串配置。配置已存在时跳过第一行。

```sh
xcrun notarytool store-credentials heliu-release
export HELIU_NOTARY_PROFILE=heliu-release
export HELIU_MAC_IDENTITY='Developer ID Application: 发布主体 (ABCDEFGHIJ)'
export HELIU_INPUT_SHA256='替换为已独立核对的输入清单摘要'
./scripts/sign-macos.sh
```

脚本核对包标识、版本与 CPU 架构，从内部组件开始签名，启用加固运行时和可信时间戳。两个架构分别提交，必须收到 `Accepted`，随后附加公证票据、验证系统评估结果，再解压最终 ZIP 重验。超时或拒绝时，使用同一钥匙串配置查看 `xcrun notarytool history` 和 `log`。请勿将公证日志放入发布资料。

**交回成品**　在签名机上审核结果。将 `dist/signed-windows/` 或 `dist/signed-macos/` 中的 ZIP 与 EXE 送回受信任构建机的 `dist/clients/`，对应的 `windows-verified.json` 和 `macos-verified.json` 放入 `dist/`。保留之前的原件和独立的哈希记录。每次都在新目录内构建。重新执行 `node tests/desktop-archive.mjs`，不要重新生成已签名程序。记录只用于比对文件和签名机已检查的成品，不能单凭这些 JSON 证明发布者身份。切勿手工伪造记录。脚本的本地模拟测试不使用正式身份，也不会提交公证。

## Android

先阅读并确认适用的 [Android SDK 条款](https://developer.android.com/studio/terms)。以下方式下载项目锁定的 Temurin JDK 21、Android SDK Platform 35、Build Tools 35、ZXing Core 3.5.4 和测试依赖。使用自己的私有签名目录。

```sh
./scripts/fetch-build-tools.sh android
export HELIU_SIGNING="$HOME/.local/share/heliu-apk-signing"
npm run pack:android
npm run test:android
```

需要使用已有 SDK 时仍要取得上面的 ZXing、许可和测试依赖。打包前指定 `JAVA_HOME`、`ANDROID_SDK_ROOT` 和 `HELIU_BUILD_TOOLS=35.0.0`。JVM 集成测试使用 `.tmp/tools/jdk`。

生成 `dist/clients/Heliu-Android.apk`，并校验签名和对齐。未指定 `HELIU_SIGNING` 时，私有密钥默认保存在 `$HELIU_DATA/signing` 或 `~/.local/share/heliu/signing`。首次构建生成密码和 PKCS#12 文件。两者必须分开保护且不能公开。后续升级需使用同一签名密钥和应用 ID，并增加 `android:versionCode`。自行签名的包无法直接覆盖另一位签名者的安装。另见 [Android 应用签名](https://developer.android.com/studio/publish/app-signing)。

## iOS 和 iPadOS

```sh
npm run pack:ios
npm run test:ios
```

第一条命令输出 `dist/clients/Heliu-iOS-Xcode.zip`，含工程、共享 scheme、资源、Swift、图标及第三方许可，不依赖远程网页。第二条需要 Swift 工具链。用 Swift 6.3.2 的 Swift 5 模式对配对协议和原生接口策略执行可移植测试，解析全部 iOS 源码。Linux 没有 UIKit、Security 和 WebKit 的 iOS SDK。

在有 Xcode 的 Mac 解压工程，执行 `./build-simulator.sh` 编译模拟器目标。要安装在 iPhone 或 iPad 上，在工程的 Signing & Capabilities 选择自己的 Team，使用唯一 Bundle Identifier，再选择设备运行。最低部署版本为 16。详见压缩包内的 README 和 [Apple 账号说明](https://developer.apple.com/help/account/basics/about-your-developer-account)。请勿在项目中提交 Team、描述文件或私钥。

有 Linux WPE WebKit 2.0 无头显示与带回复的脚本消息接口时，可在打包 iOS 后运行 `python3 tests/wpe-scheme.py`。它直接从 Xcode 压缩包读取资源，注册与 iOS 相同的应用地址，检查内容安全策略下的界面加载和主机列表请求。测试机需能找到 `libWPEWebKit-2.0.so.1` 和配套的 WebProcess、网络、图形和 GObject 运行库。它不签名或安装 iOS 应用。

## 更新受支持的 CLI

普通构建使用 `server/releases.ts` 内经过审核的版本和摘要，用户安装只允许固定的厂商地址。只在维护新版时运行 `node scripts/cli-lock.mjs` 读取厂商清单并生成候选版本。审查源地址、平台、版本、体积、哈希、压缩结构及参数变化，再决定是否纳入发布。

以下是可选联网验证，完整运行会下载约 2 GB。使用新建隔离目录，测试结束后清理下载。第二、三条仅在 Linux 按目标文件格式校验，不启动异平台程序。

```sh
node tests/downloads.ts --download --check-help
node tests/cross-download.mjs --download win32-x64 codex agy claude
node tests/cross-download.mjs --download darwin-arm64 codex agy claude
```

首条把当前 Linux 架构的官方文件放在临时目录。只在有 bubblewrap 和 prlimit 的主机加 `--check-help`。它会在无网络、空账号目录的沙箱内检查版本、帮助、登录子命令、参数和未登录状态。还会分别用帮助模式解析逐轮隔离、新会话、续聊三组派工参数。把该选项换成 `--check-offline` 还会在同一断网沙箱内用合成输入确认 Codex 和 Antigravity 对无登录与不存在的会话会返回明确错误。Claude 走登录状态检查，未通过就停止。检查不会请求在线推理，也不能替代真实模型和账号验证。请在每个正式支持的系统和架构上另做原生安装、授权、运行及卸载验收。

## 离线回放和可选模型验证

你的助理示例的中文版位于 `examples/travel.*`，英文版位于 `examples/travel-en.*`。回放入口为 `heliu-preview.html#assistant`。`npm run screens` 检查示例派工、交付物、聊天入口、移动布局与零联网。执行 `node scripts/assistant-example.ts` 可以在全新的 `.tmp/assistant-example/` 生成待审阅的样本。该脚本使用固定回应和临时数据库，不调用外部模型。它不会覆盖已存在的目录或公开示例。仅在审阅后更新示例文件。

`npm run test:ui` 和 `npm run test:webkit` 包含两个独立客户端的同类会话测试。`npm run test:portable` 用临时 HOME 下的模拟 CLI 检查接待、独立会话、命令行收件箱和交付。

```sh
npm run preview
npm run screens
```

`dist/heliu-preview.html` 使用仓库内四份合成任务的真实协作记录，可从「试试组队」交互预演成员分工，资源就地嵌入，内容安全策略禁止网络连接。可以在浏览器中切换房间、查阅对话、查看交付物和比对文件。样例不携带模型外部会话 ID、设备令牌或服务器身份。

以下测试会消耗已登录模型账号的真实额度。它们专门处理公开的合成材料。运行前请取消 `HELIU_DATA` 环境变量或选择全新测试目录，避免指向个人实例。

```sh
HELIU_LIVE=yes node tests/session-live.ts
HELIU_LIVE=yes node tests/session-live.ts --effort
HELIU_LIVE=yes node tests/effort-live.ts
HELIU_LIVE=yes node tests/live.ts
HELIU_LIVE=yes node tests/leader-live.ts
HELIU_LIVE=yes node tests/context-live.ts
```

`session-live.ts --effort` 为两个引擎分别选择可用的低、中档型号，先创建会话，再改档续接。`effort-live.ts` 要求先执行 `npm run build`，使用新的临时目录和随机回环端口验证登录、读目录、单人实施、自动调档、固定档复核、运行 Node 测试、交付后追问，最多使用 8 个模型回合。测试不会向个人部署中的协作空间发送任何任务。

结果会受模型响应、版本、登录状态、网络和套餐变化影响。测试数据库只供本机构建与验证。请勿将个人实例数据库交给 `scripts/example.ts`，它会输出完整输入与文件内容。

## 发布 GitHub 更新

下载源码自用时无需签发更新。默认客户端检查上游的公开 GitHub Releases。希望维护自己的更新通道时，先修改 `shared/updates.ts` 里的 `releaseProject` 和 `updateKey`，再重新构建所有平台。不同发行方的应用标识、更新私钥和 Android 签名身份应独立管理。自行编译的 Android 客户端也会拒绝与当前证书不同的 APK。仅在新建通道时生成一次更新密钥。

```sh
umask 077
mkdir -m 700 "$HOME/heliu-release-secrets"
export HELIU_UPDATE_KEY_FILE="$HOME/heliu-release-secrets/update.pem"
node scripts/release-manifest.mjs --keygen
```

只把命令显示的公钥写入源码。私钥文件必须位于仓库外的私有目录中并限制读取权限。与 Android 签名材料分别加密离线备份。丢失密钥后旧客户端无法自行信任新密钥，需要重新建立可信安装途径。发现泄露时停止发布，通知使用者暂时关闭自动检查，经其他可信渠道分发内含新公钥的版本。

1. 同步 `package.json`、锁文件、`shared/types.ts`、移动应用内部版本号、文档和打包脚本。更新 `scripts/update-notes.json` 中的版本、中文说明 `notes` 和英文说明 `notesEn`。版本格式为三段数字。Android 的 `versionCode` 和 iOS 的构建号都要增加。
2. 构建所有客户端和 Linux 服务包。如有正式签名，完成前面的原生签名、验证、归档与回传。审核文件后再签更新清单。所有包均需为本次发行的最终字节。
3. 安全地指向同一份更新密钥，执行下列命令。验签无需私钥。清单覆盖十个安装或工程包的大小、SHA-256、版本说明和桌面签名状态。它使用 ECDSA P-256 与 SHA-256。清单签名不能替代 Windows 发布者签名、Apple 公证或 Android 签名。

```sh
HELIU_UPDATE_KEY_FILE="$HOME/heliu-release-secrets/update.pem" node scripts/release-manifest.mjs --sign
node scripts/release-manifest.mjs --verify
```

4. 执行下方打包检查。在同一个 GitHub Release 草稿中上传全部十个原名文件、`Heliu-Update.json`、校验清单、源码和说明资料。标签必须为小写 `v` 加版本号。先校验上传后的每个文件摘要，再公开并设为 Latest。预发行版和草稿不会进入这个通道。更新入口使用 [GitHub 的最新版本附件地址](https://docs.github.com/en/repositories/releasing-projects-on-github/linking-to-releases)。
5. 用当前源码执行 `node scripts/release-manifest.mjs --verify /path/to/downloads`，目录内应平铺下载的十个文件和清单。另用 `./room updates --json` 验证公开通道。发布后不要在原版本覆盖成品，任何改动都要使用递增的新版本号。

不运行签发步骤也可打包供自己使用，离线合集将省略更新清单。构建脚本不会上传任何文件。不要把 GitHub 凭据、签名机输入清单、回执、证书库或其他密钥复制到发行目录。

## 打包检查

源码包只使用已审阅的 Git 跟踪文件。从下载的源码 ZIP 重建时，可先在本地建立自己的 Git 仓库并审查跟踪清单。不要压缩整个工作目录，尤其不要包含 `.tmp`、设备凭据、会话目录、SQLite、运行日志、签名材料、证书和开发用 SDK。

完成所有客户端和服务端打包、`npm run check`、`npm run screens` 及 `npm run test:desktop` 后，核对 `.tmp/screens/` 中的发布截图都是合成数据。手册根据仓库内文档和指定的本地截图生成。所有文档修改都应在打包服务器、手册和 Git 归档之前完成。

自行打包时默认只用常规测试截图，不需要 Wine。如需收录自己的 Windows 兼容性测试截图，请在 `.tmp/screens/` 下放置 `windows-new.png`、`windows-settings.png`、`windows-liveboard.png`、`windows-finished.png`、`windows-files.png`，核对不含隐私且符合图注后，在运行下列命令前设置 `export HELIU_WINE_SHOTS=1`。如已运行 WebKit 测试且核对了 `ios-board`、`ios-chat`、`ios-files`、`ios-readme`、`ios-history` 五张合成截图，可同时设置 `export HELIU_WEBKIT_SHOTS=1`。

```sh
npm run manual
git archive --format=zip --prefix=heliu/ --output=dist/Heliu-Source.zip HEAD
python3 -B tests/test_privacy.py
python3 tests/release.py
python3 scripts/distribute.py
npm run demo
python3 -B tests/privacy.py dist/share --kit dist/Heliu-Guide-and-Demo.zip
node tests/studio-tour.mjs dist/share/Heliu-Studio.html
node tests/guide.mjs
node tests/manual.mjs dist/share/Heliu-Guide.html
python3 tests/share.py
cd dist/share
sha256sum -c SHA256SUMS.txt
```

离线工作台导览带打印版式。使用浏览器的打印功能可一次保存中英文各 21 个场景和两页目录，共 44 页。也可执行 `HELIU_TOUR_PDF=1 node tests/studio-tour.mjs dist/share/Heliu-Studio.html` 生成 `dist/Heliu-Studio.pdf`。脚本核对目录和 21 个场景的页数，检查 PDF 外部链接。PDF 单独保管，未加入自动更新清单。

可在另一台有 Python 3.10 或更新版本的机器运行 `python3 tests/share.py 发布目录 已从其他渠道核对的合集摘要`。这个检查针对同时包含合集 ZIP、各独立安装包和外层校验清单的完整目录。它逐项比对目录与合集里的文件，拒绝丢失、额外或同名文件，不解压或运行成品。若只下载了一个安装包，请直接对照它的 SHA-256。

`tests/release.py` 会校对跨端版本、图标、许可、应用资源和源码，试解压成品并检查是否误带本机信息。`distribute.py` 只在 `dist/share/` 不存在时创建新目录。需要再次运行时，先将原有目录移到别处。它生成逐文件清单、起始页、安装包、源代码和 `Heliu-2.1.0.zip`。合集内含逐文件清单，合集自身的 SHA-256 在外层另存。公开分发时，使用独立可信渠道核对发布者和摘要。

### 发布前的隐私检查

从本版源码构建时，`scripts/distribute.py` 在移交最终目录前执行 `tests/privacy.py`。遇到敏感文件、已知凭证格式、异常截图元数据、未清空的 CLI 会话、示例附件不一致等情况会停止打包。错误只报告检查类别。脚本只读本次提供的文件，不联网，不读取本机账号或密钥。v1.2.0 已发布的标签未收录这个后续检查工具，可用主分支的工具复查原始发布包。

下载完整合集并解压后，可从对应版本的源码根目录运行下列命令。第一个参数指向包含 `START.html` 的目录。单独的手册演示包和官网目录都是可选的，官网目录应为同一次发布的静态文件。

```sh
python3 -B tests/privacy.py /path/to/Heliu
python3 -B tests/privacy.py /path/to/Heliu --kit /path/to/Heliu-Guide-and-Demo.zip --site /path/to/site
```

如目录还包括外层合集 ZIP，检查器会同时核对清单和全部合集条目。请另用独立来源的摘要确认下载文件。对于 Windows 安装程序、Electron 框架、Node 运行时、Android 签名等，应保留前面的 `tests/release.py` 和各平台验证流程。

发布前仍需核对 Git 历史和提交者邮箱，逐张查看截图和二维码，检查回放文字、生成文件及网址。示例只使用隔离测试资料。规则扫描无法识别所有私人内容。不要把出错的文件、匹配到的原文或扫描器的完整调试输出贴到公开工单。

## 构建静态网站

网站和主机独立部署。可在命令行构建含双语演示、手册和校验信息的静态网站。命令、发布目录格式和测试入口见源码中的 `scripts/site/README.md`。正式构建会逐个复算下载文件的 SHA-256。预览使用 `--preview`，不会伪造文件大小和校验值。

网站只公开经过审查的静态文件。不要把主机资料、配对截图、签名证书、个人项目或整个构建工作目录上传到 Pages。
