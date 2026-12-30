#!/usr/bin/env python3
"""Prepare Electron and its helpers for the same executable layout as electron-packager."""
import pathlib, plistlib, re, shutil, struct, sys

base, version, digest = pathlib.Path(sys.argv[1]), sys.argv[2], sys.argv[3]
assert re.fullmatch(r'\d+\.\d+\.\d+',version) and re.fullmatch('[0-9a-f]{64}',digest)
app=base/'Heliu.app'
(base/'Electron.app').rename(app)
contents=app/'Contents'
resources=contents/'Resources'
mac=contents/'MacOS'
(mac/'Electron').rename(mac/'Heliu')
(resources/'default_app.asar').unlink()
(resources/'electron.icns').unlink()
for license in ['LICENSE','LICENSES.chromium.html']:
    shutil.copyfile(base/license,resources/license)
icons=[]
for tag,size in [('icp4',16),('icp5',32),('icp6',64),('ic07',128),('ic08',256),('ic09',512),('ic10',1024),
                 ('ic11',32),('ic12',64),('ic13',256),('ic14',512)]:
    png=pathlib.Path('.tmp/icons',str(size)+'.png').read_bytes()
    assert png.startswith(b'\x89PNG') and struct.unpack('>II',png[16:24])==(size,size)
    icons.append(tag.encode()+struct.pack('>I',len(png)+8)+png)
icons=b''.join(icons)
(resources/'Heliu.icns').write_bytes(b'icns'+struct.pack('>I',len(icons)+8)+icons)
def describe(contents,name,identifier,main=False):
    path=contents/'Info.plist'
    info=plistlib.loads(path.read_bytes())
    info.update(CFBundleName=name,CFBundleIdentifier=identifier,CFBundleDisplayName='合流' if main else name,
                CFBundleExecutable=name,CFBundleShortVersionString=version,CFBundleVersion=version)
    if main:
        info['CFBundleIconFile']='Heliu.icns'
        info['ElectronAsarIntegrity']={'Resources/app.asar':{'algorithm':'SHA256','hash':digest}}
        for key in list(info):
            if key.endswith('UsageDescription') or key=='NSAppTransportSecurity':
                del info[key]
        info['NSLocalNetworkUsageDescription']='连接你选择的协作主机，或通过 Tailscale 把本机服务共享给自己的其他设备。'
    assert (contents/'MacOS'/name).is_file()
    path.write_bytes(plistlib.dumps(info,fmt=plistlib.FMT_XML))
describe(contents,'Heliu','dev.heliu.room',True)
for lang,display,detail in [
        ('en','Heliu','Connect to your chosen host or share this computer with your devices over Tailscale.'),
        ('zh-Hans','合流','连接所选主机，或通过 Tailscale 与自己的其他设备共享这台电脑。')]:
    folder=resources/(lang+'.lproj')
    folder.mkdir(exist_ok=True)
    (folder/'InfoPlist.strings').write_text(f'"CFBundleDisplayName" = "{display}";\n"NSLocalNetworkUsageDescription" = "{detail}";\n',encoding='utf-8')
frameworks=contents/'Frameworks'
helpers=list(frameworks.glob('Electron Helper*.app'))
assert len(helpers)==4
for bundle in helpers:
    old=bundle.stem
    name=old.replace('Electron','Heliu',1)
    helper=bundle/'Contents'
    (helper/'MacOS'/old).rename(helper/'MacOS'/name)
    suffix=name.replace('Heliu Helper','').strip(' ()').lower()
    describe(helper,name,'dev.heliu.room.helper'+('.'+suffix if suffix else ''))
    bundle.rename(frameworks/(name+'.app'))
