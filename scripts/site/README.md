# 合流项目网站 · Heliu website

网站是静态 HTML。主机运行、客户端配对、智能体调度均不依赖 GitHub Pages。安装自用系统时可以跳过本站的构建。

在仓库根目录使用与应用相同的 Node.js 和锁定依赖，另需 Chromium、简体中文字体和可用的 Playwright WebKit。Linux 上可用 `CHROMIUM` 和 `HELIU_WEBKIT` 指定可执行文件路径。测试使用隔离的示例任务。不要将实际工作目录、配对信息、主机资料或浏览器用户目录放进构建目录。

## 本地预览

1. 按 `docs/Build.md` 配好构建环境。生成所有界面截图及手册所需的素材。发布机额外使用可选的 Windows 和 WebKit 截图。
2. 执行下面的命令。预览使用新的输出目录，只有正式构建才会显示每个文件的实际大小和单独的校验按钮。

```sh
npm run test:ui
npm run test:desktop
npm run test:sheets
npm run screens
npm run manual
node scripts/site/build.mjs dist/site-preview --preview
node tests/site.mjs dist/site-preview --preview
node tests/site.mjs dist/site-preview --preview --webkit
```

## 正式构建

准备一个包含 19 个发行文件和 `SHA256SUMS.txt` 的平铺目录。先验证清单和待发布的文件，再生成网站。测试在浏览器里拦截静态文件请求，不访问线上主机。

```sh
node scripts/site/build.mjs dist/site dist/assets
node tests/site.mjs dist/site
node tests/site.mjs dist/site --webkit
python3 -B tests/privacy.py dist/share --kit dist/Heliu-Guide-and-Demo.zip --site dist/site
```

脚本从 `package.json` 读取版本，从 `shared/updates.ts` 读取项目标识。发布到其他项目时需先完成文档及更新服务的相应配置。仅将审查通过的输出目录作为 Pages 内容发布。网页使用同源资源，读取浏览器上的语言、主题和深色偏好。将站点部署到独立受信任的域名，避免与不可信网页共享同一个来源。

## Building a personal copy

The static website is optional. The host and clients work independently. Use the commands above from the repository root with the build environment described in `docs/Build.md`. The preview uses synthetic screenshots, the offline guide and the offline demo. The release build additionally verifies every file against the checksums. Use a **new** output directory each time. Inspect all screenshots and run the privacy checks before publishing. Only publish the generated static directory, never the repository checkout, host state or build workspace.
