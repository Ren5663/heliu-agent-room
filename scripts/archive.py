#!/usr/bin/env python3
"""Stable, portable ZIP including macOS framework symlinks and executable permissions."""
import sys,os,pathlib,stat,zipfile,shutil
root=pathlib.Path(sys.argv[1]).resolve()
bundle=pathlib.Path(sys.argv[2])
def archive(path,zip):
    mode=path.lstat().st_mode
    is_dir=stat.S_ISDIR(mode)
    item=zipfile.ZipInfo(path.relative_to(root.parent).as_posix()+('/' if is_dir else ''),(2026,1,1,0,0,0))
    item.create_system=3
    if stat.S_ISLNK(mode):
        assert path.resolve(strict=True).is_relative_to(root)
        target=os.readlink(path)
        assert not os.path.isabs(target)
        item.external_attr=(stat.S_IFLNK|0o777)<<16
        zip.writestr(item,target)
    elif is_dir:
        item.external_attr=((stat.S_IFDIR|0o755)<<16)|16
        zip.writestr(item,b'')
        for f in sorted(path.iterdir()): archive(f,zip)
    else:
        assert stat.S_ISREG(mode)
        item.external_attr=(stat.S_IFREG|(0o755 if mode&0o111 else 0o644))<<16
        item.compress_type=zipfile.ZIP_DEFLATED
        item._compresslevel=5
        item.file_size=path.stat().st_size
        with zip.open(item,'w') as out,path.open('rb') as inp:
            shutil.copyfileobj(inp,out,1024*1024)
with zipfile.ZipFile(bundle,'w') as z:
    archive(root,z)
with zipfile.ZipFile(bundle) as z:
    assert z.testzip() is None
    assert len(z.namelist())==len(set(z.namelist()))
print(bundle,bundle.stat().st_size,'bytes')
