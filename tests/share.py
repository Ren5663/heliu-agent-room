"""Compare every loose artifact and every member of the offline distribution.
An outer SHA-256 received independently can also be supplied as the second argument.
No files are extracted, modified or executed.
"""
from contextlib import closing
from hashlib import sha256
from pathlib import Path, PurePosixPath
from zipfile import ZipFile
import re
import json
import stat
import sys

def ensure(ok, why):
    if not ok:
        raise ValueError(why)

def digest(source):
    result=sha256()
    with closing(source):
        while chunk:=source.read(1024*1024):
            result.update(chunk)
    return result.hexdigest()

def checked_name(s):
    p=PurePosixPath(s)
    ensure(re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]*(?:/[A-Za-z0-9][A-Za-z0-9_.-]*)*',s)
           and p.as_posix()==s and not p.is_absolute() and not any(t.endswith('.') for t in p.parts), 'Unsafe file path')
    return s

def check(folder,expected=None):
    manifest='SHA256SUMS.txt'
    ensure(folder.is_dir() and not folder.is_symlink(),'Expected an unpacked release directory')
    files={}
    for p in folder.rglob('*'):
        ensure(not p.is_symlink(), 'Unexpected symlink')
        if p.is_dir():
            continue
        ensure(p.is_file(),'Unexpected non-regular file')
        files[checked_name(p.relative_to(folder).as_posix())]=p
    ensure(manifest in files and files[manifest].stat().st_size<1024*1024,'Missing or invalid checksum file')
    lines=files[manifest].read_bytes().splitlines(keepends=True)
    hashes={}
    for line in lines:
        parts=re.fullmatch(rb'([0-9a-f]{64})  ([!-~]+)\n',line)
        ensure(parts is not None,'Invalid manifest line')
        name=checked_name(parts[2].decode('ascii'))
        ensure(name not in hashes,'Duplicate manifest name')
        hashes[name]=parts[1].decode('ascii')
    ensure(set(files)==set(hashes)|{manifest} and manifest not in hashes,'Mismatch between the manifest and directory')
    ensure(len(set(k.casefold() for k in files))==len(files),'Ambiguous file names')
    bundles=[n for n in files if re.fullmatch(r'Heliu-\d+\.\d+\.\d+\.zip',n)]
    ensure(len(bundles)==1 and bundles[0]==list(hashes)[-1],'Invalid bundle')
    bundle=bundles[0]
    if expected is not None:
        ensure(expected.lower()==hashes[bundle],'Bundle checksum differs from the supplied value')
    required={'START.html','heliu-preview.html','Heliu-Guide.html','Heliu-Source.zip','Heliu-Android.apk','Heliu-iOS-Xcode.zip'}
    if int(bundle[len('Heliu-'):].split('.')[0])>=2:
        required.update({'Heliu-Studio.html','docs/Studio.md'})
    for cpu in ('x64','arm64'):
        required.update({'Heliu-Setup-Windows-'+cpu+'.exe','Heliu-Windows-'+cpu+'.zip',
                         'Heliu-macOS-'+cpu+'.zip','Heliu-Server-linux-'+cpu+'.tar.gz'})
    ensure(required<=files.keys(),'Missing distribution components')
    for name,claimed in hashes.items():
        ensure(digest(files[name].open('rb'))==claimed,'File changed: '+name)
    with ZipFile(files['Heliu-Source.zip']) as source:
        info=source.getinfo('heliu/package.json')
        ensure(info.file_size<100000,'Invalid source package metadata')
        version=json.loads(source.read(info))['version']
        ensure(bundle=='Heliu-'+version+'.zip','Version does not match the source')
    print(len(hashes),'loose files verified, bundle SHA-256',hashes[bundle],flush=True)
    with ZipFile(files[bundle]) as z:
        members=z.infolist()
        ensure(len(members)==len(hashes),'Wrong number of bundle entries')
        ensure({i.filename for i in members}=={'Heliu/'+n for n in files if n!=bundle},'Unexpected entries in bundle')
        for entry in members:
            name=entry.filename.removeprefix('Heliu/')
            ensure(stat.S_ISREG(entry.external_attr>>16) and not entry.flag_bits&1,'Unsupported file type')
            if name==manifest:
                inner=b''.join(lines[:-1])
                ensure(entry.file_size==len(inner) and z.read(entry)==inner,'Inner checksum file differs')
            else:
                ensure(entry.file_size==files[name].stat().st_size,'Size mismatch: '+name)
                ensure(digest(z.open(entry))==hashes[name],'Bundle file changed: '+name)
        print(len(members),'ZIP members verified, including the internal checksum file')

if __name__=='__main__':
    ensure(len(sys.argv)<=3,'Usage: python3 tests/share.py [release_directory [trusted_sha256]]')
    check(Path(sys.argv[1] if len(sys.argv)>1 else 'dist/share'),sys.argv[2] if len(sys.argv)==3 else None)
