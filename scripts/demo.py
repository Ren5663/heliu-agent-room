"""Make a portable, offline guide and demo ZIP only from reviewed artifacts."""
from pathlib import Path
import zipfile
import os
from tempfile import TemporaryDirectory

dist=Path(__file__).resolve().parents[1]/'dist'
folder=dist/'share'
kit=dist/'Heliu-Guide-and-Demo.zip'
files=['Heliu-Guide.html', 'Heliu-Studio.html', 'heliu-preview.html','example-report.md','example-output.zip']
notice="""合流 · 本地导览和演示
请完整解压后，使用浏览器打开 HTML 文件。
Extract this archive and open Heliu-Guide.html. Choose English guide at the top.
Use the palette in heliu-preview.html to switch themes and languages. The assistant
example has English and Chinese recordings. Other archival transcripts are in Chinese.

Heliu-Studio.html    工作台 21 项功能导览，来自隔离测试环境的模拟任务
Heliu-Guide.html     设备安装、使用、验收、权限、迁移和源码构建手册
heliu-preview.html   你的助理脚本演示、团队试配和四份历史演示记录
example-report.md    数值区间示例报告
example-output.zip   对应的示例文件，请检查后再使用

这些页面在本地运行，无需账号或连接服务。手册中的外部参考链接只有点击时才会联网。
"""
with TemporaryDirectory(dir=dist) as tmp:
    archive=Path(tmp)/kit.name
    with zipfile.ZipFile(archive,'x',compression=zipfile.ZIP_DEFLATED,compresslevel=6) as out:
        for name in files:
            src=folder/name
            if not src.is_file() or src.is_symlink():raise ValueError(name)
            out.write(src,'Heliu/'+name)
        out.writestr('Heliu/README.txt',notice)
    with zipfile.ZipFile(archive) as test:
        if test.testzip() is not None:raise ValueError('demo archive')
    archive.chmod(0o644)
    os.replace(archive,kit)
    print(kit.name,'ready')
