# 合流 iOS 客户端

支持 iPhone 和 iPad，最低 iOS / iPadOS 16。工程内已包含 Swift 源码、图标、离线界面和第三方许可，无需再安装 Node.js 或下载远程网页。个人使用需要一台装有 Xcode 的 Mac。手机连接到主机后，可以查看进度、管理任务。智能体在主机上执行任务。

## 安装到自己的设备

1. 解压后在 Mac 上打开 `Heliu.xcodeproj`，选择 Heliu target 的 Signing & Capabilities。
2. 在 Xcode 的 Accounts 设置登录自己的 Apple 账号，选择自己的 Team，保留自动签名。把 Bundle Identifier 换为自己唯一的标识，例如 `net.yourname.heliu.room`。后续升级请保持标识和签名团队一致。
3. 连接并选择自己的 iPhone 或 iPad，按系统提示启用开发者模式，点 Run。用免费 Personal Team 安装的描述文件 7 天后过期，需要重新构建并安装。面向其他人分发请使用自己有资格使用的签名与分发方式，参见 [Apple 账号说明](https://developer.apple.com/help/account/basics/about-your-developer-account)。
4. 在设备与主机上登录同一 Tailscale 私网，确认设备间访问策略允许指定端口。按需允许本地网络权限。只在点“扫一扫”时才需要相机。相机不可用时可选择二维码图片或粘贴配对码。

从 Linux 服务器安装目录执行 `./room pair --qr`，或在电脑“主机与设备 → 共享给手机”中授权并生成配对码。核对地址和证书指纹后再连接。只读设备不能发任务。手机退到后台不影响主机执行，重新进入前台会同步状态。已授权设备和主机列表可分别撤销及移除。

## 在 Mac 上验证

在本目录运行 `./build-simulator.sh` 可在不使用个人签名的情况下编译模拟器版本。安装到模拟器后，连接 Tailscale 私网仍取决于 Mac 和模拟器的网络环境。需要用真机验收扫码、钥匙串和切换 Wi-Fi / 蜂窝网络。

主机凭据保存在本机钥匙串，限定解锁时可用，不同步到其他设备。若丢失设备，请在主机撤销授权。改 Bundle Identifier、换机或签名团队变更都可能需要重新配对。卸载应用不能代替主机端撤销。

工程未包含 Apple 签名、开发者身份、任何人的私网地址或配对凭据。

## 外观与语言

在主机列表点调色板，或在工作台打开「外观与语言」。全新安装默认使用液态玻璃。升级时保留原有主题。七款主题都可单独切换深色模式。中文和英文界面可以跟随系统，也能手动选择。应用只保存当前设备的偏好，已有群聊和文件保留原文。

## Build on a Mac

Open `Heliu.xcodeproj` in Xcode. Choose the Heliu target, use a unique bundle identifier, select your signing team and run on your device running iOS or iPadOS 16 or later. The app includes its web resources. The package contains no Apple signing identity or provisioning profile.

Connect your phone and host through Tailscale. Create a one-time pairing code on the computer or run `./room pair --qr` on the Linux host. Scan or paste it on your device, compare the host address and certificate fingerprint, then pair. The phone manages work on that host. Keep the host running.

Use the palette button to switch between English and Chinese, choose a theme and set dark mode. New installations start with Liquid Glass. Existing installations keep the previous theme. These choices stay on the device.
