"""Assemble the allowlisted, offline Heliu release. No account or deployment state."""
import base64
import json
import hashlib
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile

project = Path(__file__).resolve().parents[1]
dist = project / 'dist'
screens = project / '.tmp' / 'screens'
output = dist / 'share'
windows_shots = [
    ('windows-new', '把需求交给主 Bot'),
    ('windows-settings', '安装 CLI'),
    ('windows-liveboard', '进度与分工'),
    ('windows-finished', '复核与交付'),
    ('windows-files', '查看文件'),
] if os.environ.get('HELIU_WINE_SHOTS')=='1' else []
mobile_shots = [
    ('ios-board','查看进度'), ('ios-chat','跟进群聊'), ('ios-files','交付清单'),
    ('ios-readme','阅读文档'), ('ios-history','查看历史')
] if os.environ.get('HELIU_WEBKIT_SHOTS')=='1' else []
if output.exists():
    sys.exit('dist/share 已存在。请先将原有发布目录移到别处。')
packages = [
    ('Linux x64', 'Intel / AMD 服务器 · 内含 Node.js', 'servers/Heliu-Server-linux-x64.tar.gz'),
    ('Linux ARM64', 'ARM 服务器 · 内含 Node.js', 'servers/Heliu-Server-linux-arm64.tar.gz'),
    ('Android', 'Android 8 或更新版本 · 已签名', 'clients/Heliu-Android.apk'),
    ('Windows x64', '当前用户安装 · 无发布者签名', 'clients/Heliu-Setup-Windows-x64.exe'),
    ('Windows ARM64', '当前用户安装 · 无发布者签名', 'clients/Heliu-Setup-Windows-arm64.exe'),
    ('Windows x64 免安装', '完整解压后启动 Heliu.exe', 'clients/Heliu-Windows-x64.zip'),
    ('Windows ARM64 免安装', '完整解压后启动 Heliu.exe', 'clients/Heliu-Windows-arm64.zip'),
    ('Mac · Apple 芯片', 'macOS 13+ · 临时签名，未公证', 'clients/Heliu-macOS-arm64.zip'),
    ('Mac · Intel', 'macOS 13+ · 临时签名，未公证', 'clients/Heliu-macOS-x64.zip'),
    ('iPhone 与 iPad', 'iOS 16+ · Xcode 工程，需自行签名', 'clients/Heliu-iOS-Xcode.zip'),
    ('项目源代码', '服务端、客户端、测试和示例', 'Heliu-Source.zip'),
]
documents = [
    ('Assistant', '主 Bot 使用指南'), ('Studio', '工作台和 21 项协作功能'), ('Install', '安装与配对'), ('Agents', '安装 CLI 和登录'), ('Operations', '命令行与迁移'), ('Security', '安全边界'),
    ('Models', '模型、分工与常用团队'), ('DesignNotes', '同类产品与设计取舍'),
    ('PLAN', '协作方案'), ('Build', '编译指南'), ('Verification', '验证记录'), ('Orca', 'Orca 群聊入口'),
]
def sha(path):
    digest=hashlib.sha256()
    with path.open('rb') as f:
        while chunk:=f.read(1024*1024):
            digest.update(chunk)
    return digest.hexdigest()

def write(stage, path, data):
    target = stage / path
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(data, encoding='utf8')
    target.chmod(0o644)

def copy(stage, source, dest):
    if source.is_symlink() or not source.is_file():
        raise ValueError('需要普通文件 '+str(source))
    target = stage / dest
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source,target)
    target.chmod(0o644)

manifest = dist/'Heliu-Update.json'
release = {}
if manifest.exists():
    subprocess.run(['node', 'scripts/release-manifest.mjs', '--verify'], check=True)
    release = json.loads(base64.b64decode(json.loads(manifest.read_bytes())['payload'], validate=True))


def guide(stage):
    links = []
    for title,description,ref in packages:
        if release.get('windowsSigned'):
            description=description.replace('无发布者签名','发布者签名已验证')
        if release.get('macNotarized'):
            description=description.replace('临时签名，未公证','Developer ID 签名，已公证')
        source=dist/ref
        name=source.name
        size=source.stat().st_size
        human='%.1f MB' % (size/1048576) if size>1048576 else '%.0f KB' % (size/1024)
        links.append(f'<article><b>{title}</b><span>{description}</span><a download href="{name}">{name} ↓</a><details><summary>{human}　·　SHA-256</summary><code>{sha(source)}</code></details></article>')
    docs=''.join(f'<a href="docs/{key}.md">{name} ↗</a>' for key,name in documents)
    page=(project/'scripts/start.html').read_text(encoding='utf8')
    page=page.replace('<!--PACKAGES-->','\n'.join(links)).replace('<!--DOCS-->',docs)
    page=page.replace('<!--UPDATE-->','<a href="Heliu-Update.json">签名更新清单 ↗</a>' if release else '')
    if release.get('windowsSigned'):
        page=page.replace('Windows 无发布者签名','Windows 已通过发布者签名验证')
    if release.get('macNotarized'):
        page=page.replace('Mac 应用采用临时签名且未公证','Mac 应用已签名并公证')
    shots=''.join(f'<a href="{name}.png">{label} ↗</a>' for name,label in windows_shots)
    page=page.replace('<!--WINDOWS-->', '<h2>Windows 版操作示例</h2><p>在 Wine 中打开 Windows x64 安装版，使用离线演示任务。图中没有真实账号或工程。</p><div class="links">'+shots+'</div>' if shots else '')
    mobile=''.join(f'<a href="{name}.png">{label} ↗</a>' for name,label in mobile_shots)
    page=page.replace('<!--MOBILE-->', '<h2>手机操作示例</h2><p>用 WebKit 连接隔离的测试服务。下图来自窄屏界面测试，使用模拟的 iOS 通信接口。</p><div class="links">'+mobile+'</div>' if mobile else '')
    if '<!--' in page or '<script' in page.lower() or re.search(r'(?:src|href)="(?:https?:|//)',page):
        raise ValueError('The offline guide must be self-contained')
    write(stage,'START.html',page)

with tempfile.TemporaryDirectory(dir=dist) as tmp:
    stage=Path(tmp)/'share'
    for _,_,ref in packages:
        copy(stage,dist/ref,Path(ref).name)
    if release:
        copy(stage,manifest,manifest.name)
    copy(stage,dist/'heliu-preview.html','heliu-preview.html')
    copy(stage,dist/'Heliu-Guide.html','Heliu-Guide.html')
    copy(stage,dist/'Heliu-Studio.html','Heliu-Studio.html')
    copy(stage,project/'README.md','README.md')
    copy(stage,project/'examples/ranges.md','example-report.md')
    copy(stage,project/'examples/ranges.zip','example-output.zip')
    for key,_ in documents:
        copy(stage,project/'docs'/(key+'.md'),'docs/'+key+'.md')
    for shot in ['bot-mobile-empty','bot-settings','bot-approval','bot-review','bot-board-live','bot-chat','bot-mobile-delivery','tour-desktop','tour-phone',
                 'desktop','w390','night','leader','handoff','discussion','diff','adaptive','model-setup',
                 'desktop-home','desktop-settings','desktop-login','mobile-install','pair-phone','member-settings','member-add','phone-model','phone-attention','phone-team','team-trial','trial-phone','attention','phone-sheet','update-Android']:
        copy(stage,screens/(shot+'.png'),shot+'.png')
    for shot in '''studio-mobile studio-drafts studio-recovery studio-decision studio-board studio-proof studio-receipts studio-aside studio-duplicates studio-original studio-memory studio-digest studio-accounts studio-routing studio-peer studio-publish studio-grant studio-goals studio-desktop studio-workflow studio-annotations studio-comparison-draft studio-comparison-full studio-comparison studio-project-edit studio-scoped studio-local studio-handover studio-thread'''.split():
        copy(stage,screens/(shot+'.png'),shot+'.png')
    for shot,_ in windows_shots:
        copy(stage,screens/(shot+'.png'),shot+'.png')
    for shot,_ in mobile_shots:
        copy(stage,project/'.tmp'/'webkit-screens'/(shot+'.png'),shot+'.png')
    guide(stage)
    entries=sorted(p.relative_to(stage).as_posix() for p in stage.rglob('*') if p.is_file())
    manifest=''.join(sha(stage/n)+'  '+n+'\n' for n in entries)
    write(stage,'SHA256SUMS.txt',manifest)
    bundle=stage/('Heliu-'+json.loads((project/'package.json').read_text())['version']+'.zip')
    with zipfile.ZipFile(bundle,'x',compression=zipfile.ZIP_DEFLATED,compresslevel=5) as z:
        for name in entries+['SHA256SUMS.txt']:
            mode=zipfile.ZIP_DEFLATED if name.endswith(('.txt','.md','.html')) else zipfile.ZIP_STORED
            z.write(stage/name,'Heliu/'+name,compress_type=mode)
    with zipfile.ZipFile(bundle,'r') as z:
        if z.testzip() is not None or len(z.namelist())!=len(entries)+1:
            raise ValueError('发布合集校验失败')
    bundle.chmod(0o644)
    write(stage,'SHA256SUMS.txt',manifest+sha(bundle)+'  '+bundle.name+'\n')
    subprocess.run([sys.executable, '-B', project / 'tests/privacy.py', stage], check=True)
    stage.rename(output)
    print('本地发布合集已生成',len(entries),'份资料',sha(output/bundle.name))
