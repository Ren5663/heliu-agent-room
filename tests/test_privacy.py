"""Regression tests use short-lived, invented inputs and never read a user profile."""
import base64
import hashlib
import tempfile
import io
import json
import struct
import unittest
import zipfile
import zlib
from pathlib import Path

import privacy as audit


def package(name, payload=b'example', comment=b''):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w') as z:
        z.writestr(name, payload)
        z.comment = comment
    return io.BytesIO(buf.getvalue())


class TestPrivacy(unittest.TestCase):
    def test_paths_and_sidecars(self):
        for name in ('../escape', 'home/.env.production', 'tmp/.ssh/id_rsa', 'nested/Auth.JSON',
                     'folder/rooms.sqlite-wal', 'keys/mobile.p12', 'logs/worker.log', 'data/control.json',
                     'app/xcuserdata/record', 'app/credentials.json', 'data/server.key', 'node_modules/a.js'):
            with self.subTest(name=name), self.assertRaises(audit.Review):
                audit.read_zip(package(name))

    def test_nested_and_disguised_files(self):
        room = package('nested/rooms.sqlite')
        with self.assertRaises(audit.Review):
            audit.inspect_files({'examples/ranges.zip': room.getvalue()})
        with self.assertRaises(audit.Review):
            audit.inspect_files({'notes.md': room.getvalue()})
        with self.assertRaises(audit.Review):
            audit.inspect_files({'sample.txt': b'SQLite format 3\0' + bytes(110)})
        with self.assertRaises(audit.Review):
            audit.read_zip(package('ok.txt', comment=b'private'))

    def test_signatures_and_redaction(self):
        dummy = b'Q' * 89
        for prefix in (b'HL1-', b'HD1-', b'gh' + b'o_', b'sk-' + b'proj-', b'tskey-' + b'auth-',
                       b'Bearer ', b'#ticket=', b'ya29.', b'github_' + b'pat_'):
            for blob in (prefix + dummy, (prefix + dummy).decode().encode('utf-16-le')):
                with self.assertRaises(audit.Review) as caught:
                    audit.inspect_text(blob)
                self.assertNotIn('QQQ', str(caught.exception))
        for blob in (b'-----BEGIN ' + b'PRIVATE KEY-----', b'{"refresh_token":"' + dummy + b'"}',
                     b'name' + b'@private.test', b'host' + b'.domain.ts.net'):
            with self.assertRaises(audit.Review):
                audit.inspect_text(blob)

    def test_unit_canary_is_not_a_blanket_exception(self):
        field = b"CODEX_API_KEY:"
        placeholder = field + b"'fixture-not-in-unit'"
        audit.inspect_files({'heliu/tests/unit.test.ts': placeholder})
        with self.assertRaises(audit.Review):
            audit.inspect_files({'heliu/tests/unit.test.ts': placeholder + b'\n' + field + b"'" + b'x'*26 + b"'"})

    def test_metadata_in_manual_and_trailing_bytes(self):
        png = (Path(__file__).resolve().parents[1] / 'clients/art/16.png').read_bytes()
        audit.png(png)
        text = b'tEXt' + b'Comment\0synthetic'
        record = struct.pack('>I', len(text) - 4) + text + struct.pack('>I', zlib.crc32(text))
        for bad in (png[:-12] + record + png[-12:], png + b'unlisted data'):
            with self.assertRaises(audit.Review):
                audit.inspect_files({'guide.html': b'data:image/png;base64,' + base64.b64encode(bad)})

    def test_illustrations_match_the_reviewed_screenshots(self):
        images = Path(__file__).resolve().parents[1] / 'clients/art'
        frame = (images / '16.png').read_bytes()
        other = (images / '128.png').read_bytes()
        html = b'<img src="data:image/png;base64,' + base64.b64encode(frame) + b'">'
        audit.verify_illustrations(html, {frame})
        with self.assertRaisesRegex(audit.Review, 'unlisted manual image'):
            audit.verify_illustrations(html, {other})
        with self.assertRaisesRegex(audit.Review, 'manual image source'):
            audit.verify_illustrations(html + b'<img src="foreign.png">', {frame})

    def test_lazy_site_guide_requires_exact_text_and_image(self):
        frame = (Path(__file__).resolve().parents[1] / 'clients/art/16.png').read_bytes()
        src = 'assets/guide-' + hashlib.sha256(frame).hexdigest() + '.png'
        original = b'img-src data:;<img src="data:image/png;base64,' + base64.b64encode(frame) + b'">'
        lazy = b"img-src 'self';" + b'<img loading="lazy" decoding="async" src="' + src.encode() + b'">'
        with tempfile.TemporaryDirectory() as tmp:
            page, image = (Path(tmp) / name for name in ('guide.html', 'frame.png'))
            files = {'guide.html': page, src: image}
            image.write_bytes(frame)
            page.write_bytes(lazy)
            audit.verify_site_guide(original, files)
            with self.assertRaisesRegex(audit.Review, 'unexpected website images'):
                audit.verify_site_guide(original, {**files, 'assets/guide-extra.png': image})
            page.write_bytes(lazy + b'<script></script>')
            with self.assertRaisesRegex(audit.Review, 'website guide mismatch'):
                audit.verify_site_guide(original, files)
            page.write_bytes(lazy)
            image.write_bytes(b'different')
            with self.assertRaisesRegex(audit.Review, 'website illustration mismatch'):
                audit.verify_site_guide(original, files)

    def test_update_record(self):
        # A secret hidden behind the transport encoding must be rejected.
        token = b'gh' + b'o_' + b'Q' * 40
        outer = {'payload': base64.b64encode(token).decode(), 'signature': base64.b64encode(bytes(70)).decode()}
        with self.assertRaisesRegex(audit.Review, 'provider key'):
            audit.check_update(json.dumps(outer).encode(), {}, {}, '1.3.0')
        outer['comment'] = 'not allowed'
        with self.assertRaisesRegex(audit.Review, 'envelope fields'):
            audit.check_update(json.dumps(outer).encode(), {}, {}, '1.3.0')

    def test_session_in_replay(self):
        sample = {'files': {}, 'view': {'room': {'sessions': {'a1': {'id': 'mock'}}}}}
        source = {'heliu/examples/meeting.json': json.dumps(sample).encode()}
        data = json.dumps([{**sample, 'exports': {}}] * len(audit.EXAMPLES)).encode()
        preview = b"connect-src 'none' window.HELIU_SAMPLES=" + data + b';\n'
        with self.assertRaisesRegex(audit.Review, 'session'):
            audit.verify_examples(source, preview)


if __name__ == '__main__':
    unittest.main()
