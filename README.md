# 合流官网

[官网首页](https://ren5663.github.io/heliu-agent-room/) · [应用源码](https://github.com/Ren5663/heliu-agent-room/tree/main) · [下载发行版](https://github.com/Ren5663/heliu-agent-room/releases)

这个分支是 GitHub Pages 的静态站点。发布源为 `gh-pages` 分支根目录。无需 npm、站点服务器、私钥或额外的构建工作流。站点不包含任何用户的配对数据。

[工作台 21 项功能](https://ren5663.github.io/heliu-agent-room/guide.html#studio) · [体验主 Bot 协调三个 Codex 会话的示例](https://ren5663.github.io/heliu-agent-room/demo.html#assistant)

![合流的任务派工与复核示例](assets/cover.png)

## 本地预览

只在本地回环上启动静态服务器，然后访问本机端口 8077。

```sh
python3 -m http.server 8077 --bind 127.0.0.1
```

## 维护发行版

1. 在应用分支构建并验证各平台发行包。先核对源代码、版本、签名和 SHA-256。
2. 从已批准公开的示例生成产品图。保留图标和 `assets` 中的产品图，勿发布带有真实账号、主机地址、令牌或私有项目资料的截图。
3. 在应用源码目录执行 `node scripts/site-guide.mjs dist/Heliu-Guide.html dist/web-guide`。请使用新的输出目录。把其中的 `guide.html` 和 `assets/guide-*.png` 一同发布，移除旧版手册已不用的图片。网页手册仅加载同源图片，按需下载。离线手册仍包含全部图片。把 `heliu-preview.html` 复制成 `demo.html`。核对手册内锚点和演示模式的网络限制，用 `tests/privacy.py` 的 `--site` 选项核对两版正文和所有插图。
4. 在 `index.html` 同步更新发行版本、文件名、大小、下载链接和 `data-sha`。大文件保留在 Release。更新适用条件、构建限制和签名信息。核对 `Heliu-Update.json` 的下载地址与签名，当前版本只有 GitHub 的 Latest 发行版进入自动更新通道。
5. 预览手机、平板与桌面宽度。确认静态页面只加载同源资源。检查下载、校验对话框、键盘操作、截图、复制指令、手册和演示。再将网站分支提交到 GitHub Pages。

跨仓库部署时还需更新项目地址、分享图链接、404 页面的路径和应用 README 中的网站入口。
