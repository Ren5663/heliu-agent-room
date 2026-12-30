"""Audit the local release set. Reads only distribution artifacts and build inputs."""
from pathlib import Path, PurePosixPath
import hashlib
import json
import os
import re
import plistlib
import xml.etree.ElementTree as xml
import subprocess
import tarfile
import tempfile
import zipfile
import stat

base=Path(__file__).resolve().parent.parent
os.chdir(base)
dist=Path('dist')
out=dist/'clients'
version=json.loads(Path('package.json').read_text())['version']
assert json.loads(Path('package-lock.json').read_text())['version']==version
assert f"roomVersion='{version}'" in Path('shared/types.ts').read_text()
assert f'android:versionName="{version}"' in Path('clients/android/AndroidManifest.xml').read_text()
assert json.loads((dist/'desktop/package.json').read_text())['version']==version
assert 'VIProductVersion ${VERSION}.0' in Path('clients/windows/installer.nsi').read_text()
assert json.loads(Path('scripts/update-notes.json').read_text())['version']==version
assert version in Path('scripts/start.html').read_text()
assert {p.stem for p in (base/'docs').glob('*.md')}==set('Agents Appearance English Assistant Build DesignNotes Install Models Operations Orca PLAN Security Studio Verification'.split())
assert set(p.name for p in out.glob('Heliu-*') if not p.name.endswith('.idsig')) == {
   'Heliu-Android.apk','Heliu-iOS-Xcode.zip',
   *('Heliu-'+target+'-'+arch+'.zip' for target in ('macOS','Windows') for arch in ('arm64','x64')),
   *('Heliu-Setup-Windows-'+arch+'.exe' for arch in ('arm64','x64'))
}
def digest(data):
    h=hashlib.sha256()
    while chunk:=data.read(1024*1024):
        h.update(chunk)
    return h.hexdigest()
def check_name(name):
    path=PurePosixPath(name)
    assert not path.is_absolute() and '..' not in path.parts and '\\' not in name, name
    assert not set(path.parts).intersection({'.git','.tmp','node_modules','sessions','.env','signing','control.json','writer.lock','server.crt','device.bin','connections.bin','heliu.p12','password','auth.json'}), name
    assert not name.endswith(('.sqlite','.key','.pem','.p12','.jks','.log','.kbx','.idsig')),name
ip=subprocess.check_output(['node','-e',"const list=require('os').networkInterfaces().tailscale0||[];process.stdout.write(list.find(v=>v.family==='IPv4')?.address||'')"])
def check_content(name,data):
    assert (b'/mnt'+b'/data/heliu-') not in data,name
    if ip:assert ip not in data and ip.decode().encode('utf-16-le') not in data,'local address in '+name
    assert (b'/root'+b'/projects/') not in data,name
    assert not re.search(rb'H[LD]1-[A-Za-z0-9_-]{88}|#ticket=[A-Za-z0-9_-]{24,}|-----BEGIN [^-\n]*PRIVATE KEY-----\r?\n[A-Za-z0-9+/=]{16,}',data),name

def verify_apk():
    tools=Path('.tmp/tools')
    env=dict(os.environ)
    build=Path(env.get('ANDROID_SDK_ROOT',tools/'sdk'))/'build-tools'/env.get('HELIU_BUILD_TOOLS','android-15')
    java=Path(env.get('JAVA_HOME',tools/'jdk'))/'bin/java'
    apk=out/'Heliu-Android.apk'
    subprocess.run([build/'zipalign','-c','-p','4',apk],check=True)
    result=subprocess.check_output([java,'-Xmx256m','-XX:ActiveProcessorCount=2','-jar',build/'lib/apksigner.jar',
        'verify','-v','--print-certs',apk],env=env).decode()
    assert 'Number of signers: 1' in result
    assert re.search(r'Verified using v[23] scheme [^\n]+: true',result)
    signer=re.search(r'certificate SHA-256 digest: ([0-9a-f]{64})',result)
    assert signer
    if env.get('HELIU_EXPECT_SIGNER'):
        assert signer.group(1)==env['HELIU_EXPECT_SIGNER'].lower().replace(':','')
    print('Android signer certificate SHA-256',signer.group(1))

verify_apk()
if (dist/'Heliu-Update.json').exists():
    subprocess.run(['node','scripts/release-manifest.mjs','--verify'],check=True)
    # A Node check cannot detect platform-specific digest encoding differences.
    with tempfile.TemporaryDirectory() as tmp:
        jdk=Path(os.environ.get('JAVA_HOME','.tmp/tools/jdk'))/'bin'
        cp=tmp+os.pathsep+'.tmp/tools/json.jar'
        subprocess.run(['node','scripts/client-profile.mjs',tmp],check=True)
        subprocess.run([jdk/'javac','-J-Xmx224m','-J-XX:ActiveProcessorCount=2','-encoding','UTF-8',
            '-cp',cp,'-d',tmp,Path(tmp)/'Profile.java','clients/android/src/Peer.java',
            'clients/android/src/UiText.java','clients/android/src/UpdateChannel.java','tests/AndroidRelease.java'],check=True)
        subprocess.run([jdk/'java','-Xmx160m','-XX:ActiveProcessorCount=2','-cp',cp,
            'dev.heliu.room.AndroidRelease'],check=True)
with zipfile.ZipFile(out/'Heliu-Android.apk') as apk:
    assert apk.testzip() is None
    assets=set()
    for name in apk.namelist():
        check_name(name)
        data=apk.read(name)
        check_content(name,data)
        if name.startswith('assets/'):
            assets.add(name)
            if name.endswith('/NOTICE.txt'):
                expected=(dist/'web-NOTICE.txt').read_bytes()+b'\n\nZXing core 3.5.4\n'+Path('.tmp/tools/zxing.LICENSE').read_bytes()
                assert expected==data
            else:
                assert (dist/'web'/PurePosixPath(name).name).read_bytes()==data,name
    assert assets=={'assets/'+n for n in ('app.css','app.js','index.html','icon.svg','NOTICE.txt')},assets
    print('Android verified. Web assets match release.')
with tempfile.TemporaryDirectory() as tmp, zipfile.ZipFile(out/'Heliu-iOS-Xcode.zip') as ios:
    subprocess.run(['node','scripts/client-profile.mjs',tmp],check=True)
    paths=ios.namelist()
    assert ios.testzip() is None and len(set(paths))==len(paths)
    assert all(p.startswith('Heliu-iOS/') for p in paths)
    for entry in ios.infolist():
        name=entry.filename
        check_name(name)
        assert not stat.S_ISLNK(entry.external_attr>>16)
        data=ios.read(name)
        check_content(name,data)
        rel=name.removeprefix('Heliu-iOS/')
        if rel.startswith('Web/'):
            assert data==(dist/'web'/PurePosixPath(rel).name).read_bytes()
        elif rel=='NOTICE.txt':assert data==(dist/'web-NOTICE.txt').read_bytes()
        elif rel=='Heliu/Profile.swift':assert data==(Path(tmp)/'Profile.swift').read_bytes()
        elif rel.endswith('.swift') or rel in ['build-simulator.sh','Info.plist','README.md','en.lproj/InfoPlist.strings','zh-Hans.lproj/InfoPlist.strings']:
            assert data==(Path('clients/ios')/rel).read_bytes()
        elif rel.startswith('Assets.xcassets/'):
            if rel.endswith('.json'):json.loads(data)
            else:assert data==Path('.tmp/icons/ios.png').read_bytes() and data[25]==2
        else:assert rel.startswith('Heliu.xcodeproj/')
    plist=plistlib.loads(ios.read('Heliu-iOS/Info.plist'))
    assert not plist['NSAppTransportSecurity'].get('NSAllowsArbitraryLoads')
    pbx=ios.read('Heliu-iOS/Heliu.xcodeproj/project.pbxproj').decode()
    scheme=xml.fromstring(ios.read('Heliu-iOS/Heliu.xcodeproj/xcshareddata/xcschemes/Heliu.xcscheme'))
    assert pbx.count('MARKETING_VERSION = '+version+';')==2
    assert 'DEVELOPMENT_TEAM' not in pbx and 'IPHONEOS_DEPLOYMENT_TARGET = 16.0;' in pbx
    ids=re.findall(r'^\s*([A-F0-9]{24}) = \{ isa = ',pbx,re.M)
    assert len(set(ids))==len(ids) and set(re.findall(r'\b[A-F0-9]{24}\b',pbx))==set(ids)
    assert all(el.attrib['BlueprintIdentifier']+' = { isa = PBXNativeTarget;' in pbx for el in scheme.iter('BuildableReference'))
    for file in Path('clients/ios/Heliu').glob('*.swift'):
        assert ('Heliu-iOS/Heliu/'+file.name) in paths and ('Heliu/'+file.name) in pbx
    for lang in ('en','zh-Hans'):
        folder=lang+'.lproj'
        assert 'Heliu-iOS/'+folder+'/InfoPlist.strings' in paths and 'path = "'+folder+'"' in pbx
    assert 'Heliu/Profile.swift' in pbx and ios.getinfo('Heliu-iOS/build-simulator.sh').external_attr>>16&0o111
    print('iOS offline Xcode project, Swift, bridge routes, scheme, assets and Info.plist verified.')
for file in (dist/'desktop').rglob('*'):
    if file.is_file():
        check_name(file.as_posix())
        check_content(file.as_posix(),file.read_bytes())
for family in ['macOS','Windows']:
    for cpu in ['x64','arm64']:
        with zipfile.ZipFile(out/('Heliu-'+family+'-'+cpu+'.zip')) as z:
            assert len(z.namelist())==len(set(z.namelist()))
            for name in z.namelist():
                check_name(name)
                assert name.startswith('Heliu.app/' if family=='macOS' else 'Heliu/')
            if family=='macOS':
                info=plistlib.loads(z.read('Heliu.app/Contents/Info.plist'))
                assert info['CFBundleShortVersionString']==version and info['CFBundleIdentifier']=='dev.heliu.room'
            assert z.read('Heliu.app/Contents/Resources/NOTICE.txt' if family=='macOS' else 'Heliu/resources/NOTICE.txt')==(dist/'desktop/NOTICE.txt').read_bytes()
subprocess.run(['node','tests/desktop-archive.mjs'],check=True)
for target in ['x64','arm64']:
    with tarfile.open(dist/'servers'/('Heliu-Server-linux-'+target+'.tar.gz'),'r:gz') as server:
        items=set()
        for member in server:
            name=member.name
            check_name(name)
            assert member.isfile() or member.isdir(),name
            assert name=='heliu' or name.startswith('heliu/'),name
            if member.isdir():continue
            items.add(name)
            if name in ['heliu/room','heliu/runtime/bin/node']:assert member.mode&0o111,name
            if name.startswith('heliu/runtime/'):
                ref=Path('.tmp/tools/node-v24.24.0-linux-'+target)/name.removeprefix('heliu/runtime/')
                with ref.open('rb') as f:assert digest(f)==digest(server.extractfile(member)),name
                continue
            ref=Path(name.removeprefix('heliu/'))
            assert ref.name=='room' or ref.suffix=='.md' or ref.as_posix() in {'dist/app.mjs','dist/NOTICE.txt','dist/web/app.css','dist/web/app.js','dist/web/index.html','dist/web/icon.svg'},name
            data=server.extractfile(member).read()
            assert ref.read_bytes()==data,name
            check_content(name,data)
        assert {'heliu/room','heliu/runtime/bin/node','heliu/runtime/LICENSE','heliu/dist/app.mjs','heliu/dist/web/app.js','heliu/docs/Security.md','heliu/docs/Studio.md'}<=items
        print(target,'verified.',len(items),'regular files.')
with zipfile.ZipFile(dist/'Heliu-Source.zip') as src:
    assert src.testzip() is None
    actual=set()
    for entry in src.infolist():
        name=entry.filename
        check_name(name)
        assert name.startswith('heliu/'),name
        if entry.is_dir():continue
        assert not stat.S_ISLNK(entry.external_attr>>16),name
        data=src.read(name)
        check_content(name,data)
        ref=name.removeprefix('heliu/')
        assert Path(ref).read_bytes()==data,ref
        actual.add(ref)
    tracked=set(subprocess.check_output(['git','ls-files','-z']).decode().strip('\0').split('\0'))
    assert tracked==actual,tracked^actual
    print('Source verified.',len(actual),'tracked files.')
for example in Path('examples').glob('*.zip'):
    with zipfile.ZipFile(example) as exported:
        assert exported.testzip() is None
        assert len(exported.namelist())==len(set(exported.namelist()))
        assert sum(entry.file_size for entry in exported.infolist()) <= 12*1024*1024
        for entry in exported.infolist():
            check_name(entry.filename)
            assert not stat.S_ISLNK(entry.external_attr>>16)
            check_content(str(example)+'/'+entry.filename,exported.read(entry))
        if example.stem=='ranges':
            assert set(exported.namelist())=={'ranges.mjs','ranges.test.mjs','README.md'}
print('Nested example exports checked.')
preview=(dist/'heliu-preview.html').read_bytes()
assert b"connect-src 'none'" in preview
assert b'window.HELIU_SAMPLES=' in preview and b'window.HELIU_EXAMPLE_SETUP=' in preview
check_content('preview',preview)
manual=(dist/'Heliu-Guide.html').read_bytes()
assert b"default-src 'none'" in manual and b'<script' not in manual.lower()
assert manual.count(b'<article id=')==15 and manual.count(b'data:image/png;base64,')>=20
assert version.encode() in manual
check_content('manual',manual)
tour=(dist/'Heliu-Studio.html').read_bytes()
assert b"default-src 'none'" in tour and b'<script' not in tour.lower()
assert tour.count(b'<section class="step"')==tour.count(b'data:image/png;base64,')==42
assert version.encode() in tour
check_content('tour',tour)
for path in ('desktop','desktop-home','desktop-login','desktop-settings','mobile-install','pair-phone','w390'):
    png=Path('.tmp/screens/'+path+'.png').read_bytes()
    assert png.startswith(b'\x89PNG\r\n\x1a\n')
    assert b'iTXt' not in png[:50] and b'eXIf' not in png[:50]
print('Local package checks passed.')
