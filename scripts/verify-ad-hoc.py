#!/usr/bin/env python3
"""Validate the local development seal on cross-built thin Mach-O binaries.

Checks page and resource hashes, not publisher authenticity or Gatekeeper acceptance.
Release builds must still be signed and notarized on macOS for public distribution.
Structure definitions: Apple xnu osfmk/kern/cs_blobs.h and mach-o/loader.h.
"""
from pathlib import Path
import hashlib,mmap,plistlib,struct,sys
root=Path(sys.argv[1])
arch=sys.argv[2]
assert sys.argv[3:] in ([], ['--developer-id'])
production=bool(sys.argv[3:])
assert arch in ('x64','arm64')
def unsigned32(data,start):
    return struct.unpack_from('>I',data,start)[0]
def verify(path,buf):
    cpu,=struct.unpack_from('<I',buf,4)
    assert cpu=={'x64':0x1000007,'arm64':0x100000c}[arch],path
    off=32
    count,=struct.unpack_from('<I',buf,16)
    for i in range(count):
        cmd,length=struct.unpack_from('<II',buf,off)
        if cmd==0x1D:
            start,size=struct.unpack_from('<II',buf,off+8)
            break
        off+=length
    else: raise AssertionError(('missing signature',path))
    magic,size2,num=struct.unpack_from('>III',buf,start)
    assert magic==0xfade0cc0 and size2<=size
    blobs={}
    for i in range(num):
        tag,offset=struct.unpack_from('>II',buf,start+12+8*i)
        pos=start+offset
        blobs[tag]=buf[pos:pos+unsigned32(buf,pos+4)]
    data=blobs[0]
    magic,_length,version,flags,slot,ident,special,pages,limit=struct.unpack_from('>9I',data,0)
    hsize,algorithm,_,pagebits=struct.unpack_from('>4B',data,36)
    assert magic==0xfade0c02 and limit==start and hsize==32 and algorithm==2,path
    if production:
        # Structure and seal only. Authenticity and stapling require the native Mac checks.
        cms=blobs[0x10000]
        assert not flags&2 and flags&0x10000 and unsigned32(cms,0)==0xfade0b01 and len(cms)>8,path
    else:
        assert flags&2,path
    block=(1<<pagebits) if pagebits else limit
    assert pages==(limit+block-1)//block
    for i in range(pages):
        actual=hashlib.sha256(buf[block*i:min(limit,block*(i+1))]).digest()
        assert data[slot+hsize*i:slot+hsize*(i+1)]==actual,(path,i)
    signed={tag:blob for tag,blob in blobs.items() if 1<=tag<=special}
    if path.parent.name=='MacOS':
        base=path.parents[1]
        signed[1]=(base/'Info.plist').read_bytes()
        signed[3]=(base/'_CodeSignature'/'CodeResources').read_bytes()
        plist=plistlib.loads(signed[1])
        assert plist['CFBundleIdentifier']==data[ident:].split(b'\0',1)[0].decode(),path
        assert plist['CFBundleExecutable']==path.name
    if path.parent.name=='A' and (path.parent/'Resources'/'Info.plist').is_file():
        signed[1]=(path.parent/'Resources'/'Info.plist').read_bytes()
        signed[3]=(path.parent/'_CodeSignature'/'CodeResources').read_bytes()
    for index,payload in signed.items():
        anchor=slot-index*hsize
        assert data[anchor:anchor+hsize]==hashlib.sha256(payload).digest(),(path,'special',index)
    return pages
files=pages=0
for path in sorted(root.rglob('*')):
    if path.is_symlink():
        assert path.resolve(strict=True).is_relative_to(root.resolve())
        continue
    if not path.is_file():continue
    with path.open('rb') as f:
        if f.read(4)!=b'\xcf\xfa\xed\xfe':continue
        with mmap.mmap(f.fileno(),0,access=mmap.ACCESS_READ) as buf:
            pages+=verify(path,buf)
            files+=1
assert files>=12,(files,pages)
contents=root/'Contents'
resource=plistlib.loads((contents/'_CodeSignature'/'CodeResources').read_bytes())
for entry in ('app.asar','Heliu.icns','NOTICE.txt'):
    key='Resources/'+entry
    assert resource['files2'][key]['hash2']==hashlib.sha256((contents/key).read_bytes()).digest()
print('Developer ID package structure checked:' if production else 'ad-hoc seal verified:',files,'Mach-O files,',pages,'pages, resources')
