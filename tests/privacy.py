"""Offline privacy checks for a Heliu release directory.

Use with share.py, release.py, source-history scanning and human screenshot review.
No network, no installed credentials, no execution or extraction of the payloads.
"""
import argparse
import base64
import hashlib
import io
import json
import re
import stat
import struct
import sys
import tarfile
import zipfile
import zlib
from pathlib import Path, PurePosixPath

LIMIT = 16 * 1024 * 1024
EXAMPLES = ('meeting', 'duration', 'context', 'travel', 'travel-en', 'ranges')
FORBIDDEN = set("""
.git .ssh .aws .config .npmrc .gitconfig .netrc .docker .kube .env .tmp .local
.codex .claude .gemini .antigravity .gnupg .ds_store node_modules __macosx
id_rsa id_ed25519 id_ecdsa credentials credentials.json auth.json control.json
cookies cookies.txt login-data hosts.yml sessions signing password server.crt
connections.bin device.bin writer.lock xcuserdata
""".split())
SUFFIXES = tuple("""
.db .db-wal .db-shm .sqlite .sqlite3 .sqlite-wal .sqlite-shm .log .pem .key
.p12 .pfx .jks .keystore .kdbx .der .p8 .mobileprovision .xcuserstate .idsig
""".split())

# Keep signatures specific. Rules and failures must not embed credential values.
RULES = {
    'private key': rb'-----BEGIN [A-Z0-9 ]{0,35}PRIVATE KEY(?: BLOCK)?-----',
    'pairing / ticket': rb'H[LD]1-[A-Za-z0-9_-]{88}|[#?&]ticket=[A-Za-z0-9_-]{22,}',
    'provider key': rb'(?:sk-(?:proj-|ant-)?|gh[pours]_|github_pat_|AIza|xox[baprs]-)[A-Za-z0-9_-]{30,}',
    'cloud / VPN': rb'(?:AKIA|ASIA)[A-Z0-9]{16}\b|tskey-[a-z]+-[a-zA-Z0-9_-]{14,}',
    'authorization': rb'(?i:bearer[ \t]+[a-z0-9_./+=~-]{20,}|ya29[.][a-z0-9_.-]{24,})',
    'JWT': rb'eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{16,}',
    'stored secret': rb"""(?i:["']?(?:api[_-]?key|password|(?:access|refresh|id)[_-]?token|client[_-]?secret|master)["']?\s*[:=]\s*["'][a-z0-9~+=._/-]{18,}["'])""",
    'personal address': rb'(?i:\b[A-Z0-9._+-]{1,64}@(?!example[.]invalid\b|users[.]noreply[.]github[.]com\b)[A-Z0-9.-]{1,128}[.][A-Z]{2,20}\b)',
    'private host': rb'(?i:\b[a-z0-9-]+[.][a-z0-9-]+[.]ts[.]net\b)',
}
CHECKS = [(key, re.compile(rule)) for key, rule in RULES.items()]
EMBEDDED = re.compile(rb'data:image/png;base64,([A-Za-z0-9+/=]+)')
PNG = b'\x89PNG\r\n\x1a\n'


class Review(ValueError):
    """Only report fixed rule names, never a matched value or a raw path."""


def require(ok, reason):
    if not ok:
        raise Review(reason)


def path_check(name):
    inspect_text(name.encode())
    p = PurePosixPath(name)
    require(name and p.parts and not p.is_absolute() and p.as_posix() == name and '\\' not in name
            and ':' not in name and not any(ord(c) < 32 for c in name), 'ambiguous path')
    for component in p.parts:
        s = component.casefold()
        require(s not in FORBIDDEN and not s.endswith(SUFFIXES)
                and not s.startswith(('.env.', '._', '.env-'))
                and s not in ('.', '..') and not s.endswith(('.', ' ')), 'private or unsafe path')
    return p


def inspect_text(data, personal=True):
    require(len(data) <= LIMIT, 'unexpected text size')
    if b'\0' in data:
        data = data.replace(b'\0', b'')
    for key, pattern in CHECKS:
        if key == 'personal address' and (not personal or b'@' not in data):
            continue
        if key == 'private host' and b'.ts.net' not in data.lower():
            continue
        require(not pattern.search(data), key)


def png(data):
    require(data.startswith(PNG), 'invalid PNG')
    pos = len(PNG)
    while pos < len(data):
        n, kind = struct.unpack_from('>I4s', data, pos)
        require(kind in (b'IHDR', b'IDAT', b'IEND', b'gAMA', b'sRGB', b'sBIT',
                         b'cHRM', b'pHYs', b'PLTE', b'tRNS'), 'PNG metadata')
        stop = pos + 8 + n
        require(stop + 4 <= len(data) and
                zlib.crc32(data[pos+4:stop]) == struct.unpack_from('>I', data, stop)[0], 'PNG CRC')
        pos = stop + 4
        if kind == b'IEND':
            require(not n and pos == len(data), 'data appended to PNG')
            return
    raise Review('incomplete PNG')


def read_zip(source, desktop=False):
    """Return application files. Third-party Electron binaries are validated by release.py."""
    result, names = {}, set()
    total = 0
    with zipfile.ZipFile(source) as archive:
        require(len(archive.filelist) <= 3000, 'too many ZIP members')
        require(not archive.comment or re.fullmatch(b'[0-9a-f]{40}', archive.comment), 'ZIP comment')
        for item in archive.infolist():
            name = item.filename.removesuffix('/')
            p = path_check(name)
            require(name.casefold() not in names and item.orig_filename == item.filename
                    and not item.flag_bits & 1 and not item.comment, 'ambiguous ZIP member')
            names.add(name.casefold())
            require(not item.extra or re.fullmatch(rb'UT\x05\x00\x01.{4}', item.extra, re.S),
                    'unexpected ZIP extra field')
            if item.is_dir():
                require(item.file_size == 0, 'data in directory')
                continue
            mode = item.external_attr >> 16
            if stat.S_ISLNK(mode):
                require(desktop and name.startswith('Heliu.app/Contents/Frameworks/')
                        and item.file_size <= 255, 'unexpected symlink')
                path_check(archive.read(item).decode('utf8'))
                continue
            require(stat.S_IFMT(mode) in (0, stat.S_IFREG), 'unexpected file type')
            if desktop and not name.endswith('/app.asar'):
                continue
            total += item.file_size
            require(item.file_size <= LIMIT and total <= 64 * 1024 * 1024, 'unexpected ZIP size')
            result[str(p)] = archive.read(item)
    return result


def asar(data):
    size, header, payload, length = struct.unpack_from('<IIII', data)
    start = 8 + header
    require(size == 4 and payload + 4 == header and 0 <= payload - length - 4 < 4
            and not any(data[16+length:start]), 'invalid ASAR header')
    table = json.loads(data[16:16+length])
    result = {}
    blocks = []

    def walk(node, prefix):
        for name, item in node['files'].items():
            path = str(path_check(prefix + name))
            require('/' not in name and 'link' not in item and not item.get('unpacked'), 'ASAR link')
            if 'files' in item:
                walk(item, path + '/')
            else:
                begin = start + int(item['offset'])
                end = begin + item['size']
                require(start <= begin <= end <= len(data), 'ASAR range')
                blocks.append((begin, end))
                result[path] = data[begin:end]

    walk(table, '')
    for begin, end in sorted(blocks):
        require(begin == start, 'unlisted ASAR bytes')
        start = end
    require(start == len(data) and set(result) == {
        'main.cjs', 'worker.cjs', 'preload.cjs', 'package.json', 'icon.png', 'NOTICE.txt',
        'web/app.js', 'web/app.css', 'web/index.html', 'web/icon.svg'
    }, 'unexpected desktop payload')
    return result


def inspect_files(items, nested=True):
    for name, data in items.items():
        path = path_check(name)
        if name.endswith('.png'):
            png(data)
        elif name.endswith('.zip'):
            require(nested and path.name in {s + '.zip' for s in EXAMPLES} | {'example-output.zip'},
                    'unexpected nested archive')
            inspect_files(read_zip(io.BytesIO(data)), nested=False)
        else:
            require(not data.startswith((b'SQLite format 3\0', b'PK\x03\x04')), 'disguised file')
            if name.endswith('.html'):
                for match in EMBEDDED.finditer(data):
                    png(base64.b64decode(match[1], validate=True))
                data = EMBEDDED.sub(b'', data)
            # Third-party license files and bundled runtimes can list upstream authors.
            personal = path.name not in ('LICENSE', 'NOTICE.txt', 'app.js', 'worker.cjs', 'main.cjs', 'app.mjs')
            inspect_text(data, personal)


def verify_examples(src, preview):
    require(b"connect-src 'none'" in preview, 'demo network policy')
    data = preview.split(b'window.HELIU_SAMPLES=', 1)[1]
    samples = json.loads(data.split(b';\n', 1)[0])
    require(len(samples) == len(EXAMPLES), 'unexpected demo')
    for name, sample in zip(EXAMPLES, samples):
        stem = 'heliu/examples/' + name + '.'
        contents = json.loads(src[stem + 'json'])
        require(set(sample) == {'view', 'files', 'exports'} and
                contents == {k: sample[k] for k in ('view', 'files')}, 'demo differs from source')
        room = sample['view']['room']
        require(room['sessions'] == {} and room['posts'] == 0 and room['status'] == 'finished',
                'unreviewed demo session')
        files = sample['exports']
        mapping = {'files': 'zip', 'changes': 'zip', 'patch': 'patch', 'report': 'md'}
        require(set(files) == set(mapping) | {'json'}, 'unexpected demo export')
        for kind, ext in mapping.items():
            require(base64.b64decode(files[kind], validate=True) == src[stem + ext], 'demo attachment')
        require(json.loads(base64.b64decode(files['json'], validate=True)) == sample['view'], 'demo JSON')


def server(path):
    result = {}
    expected = {'heliu/README.md', 'heliu/room', 'heliu/dist/app.mjs', 'heliu/dist/NOTICE.txt',
                'heliu/runtime/LICENSE', 'heliu/runtime/bin/node'}
    expected.update('heliu/dist/web/' + name for name in ('index.html', 'app.js', 'app.css', 'icon.svg'))
    expected.update('heliu/docs/' + x + '.md' for x in
                    'Agents Appearance English Assistant Studio Build DesignNotes Install Models Operations Orca PLAN Security Verification'.split())
    with tarfile.open(path, 'r|gz') as tar:
        for member in tar:
            path_check(member.name)
            require(not member.uname and not member.gname and member.uid == member.gid == 0
                    and not member.pax_headers, 'server archive metadata')
            if member.isdir():
                continue
            require(member.isfile() and member.name in expected, 'unexpected server member')
            expected.remove(member.name)
            if member.name == 'heliu/runtime/bin/node':
                require(member.size < 256 * 1024 * 1024, 'server runtime size')
                continue
            require(member.size <= LIMIT, 'server file size')
            result[member.name] = tar.extractfile(member).read()
    require(not expected, 'missing server member')
    return result


def loose(root, website=False):
    require(root.is_dir() and not root.is_symlink(), 'expected a directory')
    result = {}
    for file in root.rglob('*'):
        rel = file.relative_to(root)
        if website and rel.parts[0] == '.git':
            continue
        require(not file.is_symlink(), 'unexpected loose symlink')
        name = str(path_check(rel.as_posix()))
        if not file.is_dir():
            require(file.is_file(), 'unexpected file type')
            result[name] = file
    return result


def small(path):
    require(path.stat().st_size <= LIMIT, 'unexpected size')
    return path.read_bytes()


def verify_illustrations(guide, approved):
    """Bind every embedded PNG to an independently reviewed release asset."""
    frames = [base64.b64decode(m[1], validate=True) for m in EMBEDDED.finditer(guide)]
    require(frames and len(frames) == guide.count(b'<img ') == guide.count(b'data:image/'),
            'manual image source')
    for frame in frames:
        png(frame)
        require(frame in approved, 'unlisted manual image')


def verify_site_guide(offline, files):
    """The website can serve the same images lazily. No other edits are allowed."""
    page = small(files['guide.html'])
    images = {name for name in files if name.startswith('assets/guide-')}
    if page == offline:
        require(not images, 'orphaned website images')
        return
    expected = set()

    def reference(match):
        frame = base64.b64decode(match[1], validate=True)
        name = 'assets/guide-' + hashlib.sha256(frame).hexdigest() + '.png'
        require(name in files and small(files[name]) == frame, 'website illustration mismatch')
        expected.add(name)
        return b'<img loading="lazy" decoding="async" src="' + name.encode() + b'"'

    template = offline.replace(b'img-src data:;', b"img-src 'self';", 1)
    template = re.sub(rb'<img src="data:image/png;base64,([A-Za-z0-9+/=]+)"', reference, template)
    require(expected and images == expected, 'unexpected website images')
    require(page == template, 'website guide mismatch')


def check_update(data, source, local, version):
    # Signature authenticity is checked separately by release-manifest.mjs.
    # Decode the wrapper here to apply privacy rules to the actual payload.
    require(len(data) <= 32768, 'update size')
    inspect_text(data)
    envelope = json.loads(data)
    require(set(envelope) == {'payload', 'signature'}, 'update envelope fields')
    raw = base64.b64decode(envelope['payload'], validate=True)
    signature = base64.b64decode(envelope['signature'], validate=True)
    require(64 <= len(signature) <= 72, 'update signature length')
    inspect_text(raw)
    record = json.loads(raw)
    require(set(record) == {'schema', 'project', 'version', 'notes', 'notesEn', 'files', 'windowsSigned', 'macNotarized'},
            'update payload fields')
    require(record['schema'] == 1 and record['version'] == version and
            isinstance(record['windowsSigned'], bool) and isinstance(record['macNotarized'], bool),
            'update schema and version')
    require(re.fullmatch(r'[A-Za-z0-9-]+/[A-Za-z0-9_.-]+', record['project']) and
            ("releaseProject='" + record['project'] + "'").encode() in source['heliu/shared/updates.ts'],
            'update source repository')
    require({'version': version, 'notes': record['notes'], 'notesEn': record['notesEn']} ==
            json.loads(source['heliu/scripts/update-notes.json']), 'update notes')
    names = {'Heliu-Android.apk', 'Heliu-iOS-Xcode.zip'}
    for cpu in ('x64', 'arm64'):
        names.update({'Heliu-Setup-Windows-' + cpu + '.exe', 'Heliu-Windows-' + cpu + '.zip',
                      'Heliu-macOS-' + cpu + '.zip', 'Heliu-Server-linux-' + cpu + '.tar.gz'})
    require(set(record['files']) == names, 'update file list')
    for name in names:
        digest = hashlib.sha256()
        with local[name].open('rb') as f:
            while block := f.read(1024 * 1024):
                digest.update(block)
        require(record['files'][name] == {'size': local[name].stat().st_size, 'sha256': digest.hexdigest()},
                'update package mismatch')


def check(root, kit=None, site=None):
    local = loose(root)
    source = read_zip(local['Heliu-Source.zip'])
    roots = {'clients', 'docs', 'examples', 'scripts', 'server', 'shared', 'tests', 'web'}
    tops = {'.gitattributes', '.gitignore', 'README.md', 'package.json', 'package-lock.json', 'room', 'tsconfig.json'}
    for name in source:
        parts = path_check(name).parts
        require(len(parts) >= 2 and parts[0] == 'heliu' and
                (parts[1] in tops if len(parts) == 2 else parts[1] in roots), 'unexpected source root')
    inspect_files(source)
    print('Source and embedded examples checked.')
    preview = small(local['heliu-preview.html'])
    verify_examples(source, preview)
    guide = small(local['Heliu-Guide.html'])
    require(b"default-src 'none'" in guide and b'<script' not in guide.lower(), 'manual active content')
    expected = {'README.md', 'START.html', 'Heliu-Guide.html', 'Heliu-Studio.html', 'heliu-preview.html',
                'example-output.zip', 'example-report.md', 'SHA256SUMS.txt'}
    for key, data in source.items():
        name = key.removeprefix('heliu/')
        if name.startswith('docs/') or name == 'README.md':
            require(small(local[name]) == data, 'manual differs from source')
            expected.add(name)
    require(small(local['example-output.zip']) == source['heliu/examples/ranges.zip'] and
            small(local['example-report.md']) == source['heliu/examples/ranges.md'], 'loose demo mismatch')
    photos = set('''bot-mobile-empty bot-settings bot-approval bot-review bot-board-live bot-chat
        zh-theme-1360-settings en-theme-390-settings en-phone-team tour-en-desktop en-member-settings en-update-Android en-bot-chat en-bot-board-live en-studio-mobile en-studio-desktop en-studio-comparison en-diff en-discussion
        theme-390-settings theme-390-pixel theme-1360-settings theme-1360-pixel english-board tour-en-phone
        bot-mobile-delivery tour-desktop tour-phone adaptive attention desktop-home desktop-login desktop-settings desktop diff discussion
        handoff ios-board ios-chat ios-files ios-history ios-readme leader member-add member-settings
        mobile-install model-setup night pair-phone phone-attention phone-model phone-team team-trial
        trial-phone w390 phone-sheet update-Android windows-files windows-finished windows-liveboard windows-new windows-settings'''.split())
    studio = '''en-studio-proof en-studio-local en-studio-decision en-studio-duplicates en-studio-receipts en-studio-digest en-studio-memory en-studio-aside en-studio-annotations en-studio-routing en-studio-handover en-studio-thread en-studio-original en-studio-recovery en-studio-workflow en-studio-project-edit en-studio-scoped en-studio-accounts en-studio-comparison-full en-studio-peer en-studio-publish studio-mobile studio-drafts studio-recovery studio-decision studio-board studio-proof studio-receipts studio-aside studio-duplicates studio-original studio-memory studio-digest studio-accounts studio-routing studio-peer studio-publish studio-grant studio-goals studio-desktop studio-workflow studio-annotations studio-comparison-draft studio-comparison-full studio-comparison studio-project-edit studio-scoped studio-local studio-handover studio-thread'''.split()
    expected.update(name + '.png' for name in studio)
    expected.update(name + '.png' for name in photos if name + '.png' in local)
    approved = {small(local[k]) for k in expected if k.endswith('.png')}
    approved.add(source['heliu/clients/art/128.png'])
    verify_illustrations(guide, approved)
    tour = small(local['Heliu-Studio.html'])
    require(b"connect-src 'none'" in tour and not re.search(rb'<(?:script|iframe|form|object|embed)\b', tour, re.I)
            and tour.count(b'<section class="step"') == tour.count(b'<img ') == 42, 'tour active content or unexpected scene count')
    verify_illustrations(tour, {small(local[key + '.png']) for key in studio})
    inspect_files({k: small(local[k]) for k in expected})
    print('Manual illustrations, demo attachments and PNG metadata checked.')
    expected.update(('Heliu-Source.zip', 'Heliu-iOS-Xcode.zip', 'Heliu-Android.apk'))
    android = read_zip(local['Heliu-Android.apk'])
    require(set(android) == {
        'AndroidManifest.xml', 'res/drawable/heliu.xml', 'resources.arsc', 'classes.dex',
        'assets/NOTICE.txt', 'assets/app.css', 'assets/app.js', 'assets/icon.svg', 'assets/index.html',
        'META-INF/HELIU.SF', 'META-INF/HELIU.RSA', 'META-INF/MANIFEST.MF'
    }, 'APK file list')
    inspect_files(android)
    ios = read_zip(local['Heliu-iOS-Xcode.zip'])
    pbx = ios['Heliu-iOS/Heliu.xcodeproj/project.pbxproj']
    require(b'DEVELOPMENT_TEAM' not in pbx and b'PROVISIONING_PROFILE' not in pbx, 'iOS signing profile')
    inspect_files(ios)
    print('APK resources, DEX and Xcode project checked.')
    desktop = None
    service = None
    for cpu in ('x64', 'arm64'):
        pkg = 'Heliu-Server-linux-' + cpu + '.tar.gz'
        expected.update((pkg, 'Heliu-Setup-Windows-' + cpu + '.exe'))
        contents = server(local[pkg])
        if service is None:
            inspect_files(contents)
            service = contents
        require(contents == service, 'server payload differs between architectures')
        for os_name in ('Windows', 'macOS'):
            pkg = 'Heliu-' + os_name + '-' + cpu + '.zip'
            expected.add(pkg)
            items = read_zip(local[pkg], desktop=True)
            require(len(items) == 1, 'desktop application count')
            app = asar(next(iter(items.values())))
            if desktop is None:
                inspect_files(app)
                desktop = app
            require(app == desktop, 'desktop code mismatch')
    for name in ('app.css', 'app.js', 'index.html', 'icon.svg'):
        require(ios['Heliu-iOS/Web/' + name] == android['assets/' + name] ==
                desktop['web/' + name] == service['heliu/dist/web/' + name], 'web resource mismatch')
    print('Linux and desktop application files checked. Native runtimes and NSIS need release.py.')
    version = json.loads(source['heliu/package.json'])['version']
    manifest = 'Heliu-Update.json'
    if manifest in local:
        check_update(small(local[manifest]), source, local, version)
        expected.add(manifest)
        print('Decoded update record and all matching package digests checked.')
    bundle = 'Heliu-' + version + '.zip'
    if bundle in local:
        from share import check as verify_distribution
        expected.add(bundle)
        verify_distribution(root)
    require(set(local) == expected, 'unexpected distribution files')
    if kit:
        require(kit.is_file() and not kit.is_symlink(), 'invalid demo kit')
        items = read_zip(kit)
        require(set(items) == {'Heliu/' + n for n in (
            'Heliu-Guide.html', 'Heliu-Studio.html', 'heliu-preview.html', 'example-output.zip', 'example-report.md', 'README.txt'
        )}, 'unexpected demo kit files')
        inspect_text(items.pop('Heliu/README.txt'))
        for name, data in items.items():
            require(data == small(local[name.removeprefix('Heliu/')]), 'demo kit mismatch')
    if site:
        files = loose(site, True)
        require(all(name in {'.nojekyll', 'README.md', 'index.html', '404.html', 'demo.html',
                             'guide.html', 'site.css', 'site.js'} or
                    re.fullmatch(r'assets/[0-9a-z-]+\.(png|svg)', name) for name in files),
                'unexpected website file')
        require(small(files['demo.html']) == preview, 'website demo mismatch')
        verify_site_guide(guide, files)
        inspect_files({k: small(v) for k, v in files.items() if k not in ('demo.html', 'guide.html')})
    print('No privacy rules triggered. Review visible text, images and Git history before publishing.')


if __name__ == '__main__':
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument('directory', type=Path, nargs='?', default=Path('dist/share'))
    args.add_argument('--kit', type=Path, help='optional guide and demo ZIP')
    args.add_argument('--site', type=Path, help='optional GitHub Pages working tree')
    options = args.parse_args()
    try:
        check(options.directory, options.kit, options.site)
    except Review as err:
        sys.exit('Review required: ' + str(err))
    except Exception as err:
        sys.exit('Malformed or missing release input (' + type(err).__name__ + ')')
