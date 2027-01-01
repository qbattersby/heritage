"""Synthetic checks for the private exact image receipt beside a backup."""
from contextlib import redirect_stdout
from hashlib import sha256
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest

TESTS = Path(__file__).resolve().parent
sys.path.insert(0, str(TESTS.parent / 'scripts'))
sys.path.insert(0, str(TESTS))
import images
import previous_release
import test_image_lock

VERSION = 'a' * 64
REBUILD = 'b' * 32


def make_receipt(**changes):
    receipt = {
        'version': VERSION,
        'images': {
            part: 'sha256:' + sha256(part.encode()).hexdigest()
            for part in images.COMPONENTS
        },
    }
    receipt.update(changes)
    return receipt


def pull_receipt():
    data = test_image_lock.encode(test_image_lock.make_lock())
    return {
        'mode': 'pull',
        'version': test_image_lock.SOURCE_SHA256,
        'platform': 'linux/amd64',
        'lock': data.decode('utf-8'),
        'lock_sha256': sha256(data).hexdigest(),
        'images': {
            part: 'sha256:' + sha256(part.encode()).hexdigest()
            for part in images.COMPONENTS
        },
    }


class RecoveryReceiptTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.backup = self.root / 'heritage-fixture.tar'
        self.backup.write_bytes(b'synthetic backup')

    def sidecar(self, backup):
        return Path(str(backup) + '.receipt.json')

    def save(self, receipt, backup=None):
        backup = backup or self.backup
        with redirect_stdout(io.StringIO()) as output:
            saved = previous_release.save_previous(backup, receipt)
        return saved, output.getvalue()

    def assert_rejected(self, backup, receipt):
        with redirect_stdout(io.StringIO()), self.assertRaises(SystemExit):
            previous_release.save_previous(backup, receipt)
        self.assertFalse(self.sidecar(backup).exists())

    def test_round_trips_ordinary_rebuild_and_pull_receipts(self):
        cases = (make_receipt(), make_receipt(mode='build'), make_receipt(rebuild=REBUILD),
                 make_receipt(rebuild=REBUILD, mode='build'), pull_receipt())
        for index, receipt in enumerate(cases):
            with self.subTest(index=index):
                backup = self.backup if index == 0 else self.root / f'backup-{index}.tar'
                saved, output = self.save(receipt, backup)
                self.assertEqual(saved, self.sidecar(backup))
                self.assertEqual(saved.stat().st_mode & 0o777, 0o600)
                self.assertEqual(json.loads(saved.read_text()), receipt)
                self.assertIs(previous_release.validate(receipt), receipt)
                digest = sha256(saved.read_bytes()).hexdigest()
                self.assertIn(str(saved), output)
                self.assertIn(digest, output)
                self.assertEqual(previous_release.load(saved, digest), receipt)
                if index == 0:
                    with self.assertRaises(SystemExit):
                        previous_release.load(self.backup, digest)

    def test_rejects_wrong_hash_malformed_json_and_duplicates(self):
        saved, _ = self.save(make_receipt(rebuild=REBUILD))
        data = saved.read_bytes()
        good = sha256(data).hexdigest()
        wrong = sha256(b'wrong receipt').hexdigest()
        with self.assertRaisesRegex(SystemExit, 'SHA-256'):
            previous_release.load(saved, wrong)
        malformed = self.root / 'malformed.receipt.json'
        malformed.write_bytes(b'\xff\xfe not JSON')
        with self.assertRaisesRegex(SystemExit, 'SHA-256'):
            previous_release.load(malformed, wrong)
        with self.assertRaisesRegex(SystemExit, 'UTF-8'):
            previous_release.load(malformed, sha256(malformed.read_bytes()).hexdigest())
        for bad in (good.upper(), 'sha256:' + good, good[:-1], good + '0',
                    'g' * 64, '', 1, None, b'f' * 64):
            with self.subTest(expected=bad), self.assertRaises(SystemExit):
                previous_release.load(saved, bad)
        compact = json.dumps(make_receipt(), separators=(',', ':')).encode()
        duplicate = compact.replace(
            b'"version":"' + VERSION.encode(),
            b'"version":"' + VERSION.encode() + b'","version":"' + VERSION.encode(), 1)
        nested = compact.replace(
            b'"db":"', b'"db":"sha256:' + b'0' * 64 + b'","db":"', 1)
        for index, payload in enumerate(
                (duplicate, nested, b'{"version":', b'[]', b'\xef\xbb\xbf' + compact)):
            with self.subTest(payload=payload[:30]):
                path = self.root / f'invalid-{index}.receipt.json'
                path.write_bytes(payload)
                digest = sha256(payload).hexdigest()
                with self.assertRaises(SystemExit):
                    previous_release.load(path, digest)

    def test_rejects_extra_secrets_and_invalid_shapes_without_writing(self):
        receipt = make_receipt()
        bad_receipts = [
            {**receipt, 'secrets': {'HERITAGE_BACKUP_TOKEN': 'secret'}},
            {**receipt, 'storage': {'engine': 'fixture'}},
            {**receipt, 'settings': {'port': 4387}},
            {**receipt, 'extra': 'value'},
            {'project': 'fixture', 'settings': {}, 'secrets': {}, 'storage': {}, 'release': receipt},
            {**pull_receipt(), 'secrets': {}},
        ]
        mutations = (
            lambda r: r.update(version=VERSION.upper()),
            lambda r: r.update(version=VERSION[:-1]),
            lambda r: r['images'].pop('db'),
            lambda r: r['images'].update(extra='sha256:' + 'c' * 64),
            lambda r: r['images'].update(db='sha256:' + 'c' * 63),
            lambda r: r['images'].update(db='SHA256:' + 'c' * 64),
            lambda r: r['images'].update(db=1),
            lambda r: r.update(images=[]),
            lambda r: r.update(rebuild=REBUILD[:-1]),
            lambda r: r.update(rebuild=REBUILD.upper()),
            lambda r: r.update(mode='other'),
            lambda r: r.update(mode=1),
        )
        for mutate in mutations:
            value = make_receipt()
            mutate(value)
            bad_receipts.append(value)
        for part in images.COMPONENTS:
            value = make_receipt()
            del value['images'][part]
            bad_receipts.append(value)
        for index, value in enumerate(bad_receipts):
            with self.subTest(index=index):
                self.assert_rejected(self.root / f'bad-{index}.tar', value)

    def test_never_overwrites_an_existing_receipt(self):
        receipt = make_receipt()
        saved, _ = self.save(receipt)
        before = saved.read_bytes()
        with redirect_stdout(io.StringIO()), self.assertRaises(SystemExit):
            previous_release.save_previous(self.backup, make_receipt(rebuild=REBUILD))
        self.assertEqual(saved.read_bytes(), before)
        self.assertEqual(previous_release.load(saved, sha256(before).hexdigest()), receipt)
        existing_backup = self.root / 'existing.tar'
        existing = self.sidecar(existing_backup)
        existing.write_bytes(b'existing fixture')
        with redirect_stdout(io.StringIO()), self.assertRaises(SystemExit):
            previous_release.save_previous(existing_backup, receipt)
        self.assertEqual(existing.read_bytes(), b'existing fixture')

    def test_load_rejects_links_and_nonordinary_files(self):
        receipt = make_receipt()
        saved, _ = self.save(receipt)
        digest = sha256(saved.read_bytes()).hexdigest()
        hard = self.root / 'hard.receipt.json'
        os.link(saved, hard)
        with self.assertRaises(SystemExit):
            previous_release.load(hard, digest)
        link = self.root / 'link.receipt.json'
        link.symlink_to(saved)
        with self.assertRaises(SystemExit):
            previous_release.load(link, digest)
        folder = self.root / 'folder.receipt.json'
        folder.mkdir()
        with self.assertRaises(SystemExit):
            previous_release.load(folder, digest)


if __name__ == '__main__':
    unittest.main()
