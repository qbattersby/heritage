"""Synthetic checks for restoring a backup made by a previous release."""
from contextlib import redirect_stdout
from hashlib import sha256
import io
import json
from pathlib import Path
import subprocess as sp
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import archives
import images

SOURCE = b'Synthetic previous release source'
OTHER = b'Another release source'
VERSION = sha256(SOURCE).hexdigest()
IDS = {part: 'sha256:' + sha256(part.encode()).hexdigest() for part in images.COMPONENTS}
REBUILD = 'a' * 32
OPTIONS = dict(port=4387, mode='local', origin='http://localhost:4387', network='',
               passkeys='on', invites='on')


class PreviousReleaseTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(redirect_stdout(io.StringIO()))

    @staticmethod
    def local_engine(receipt):
        rebuild = receipt.get('rebuild', '')
        stored = {
            images.tag(part, receipt['version'], rebuild): (receipt['images'][part], {
                'org.heritage.source': receipt['version'],
                'org.heritage.component': part,
                'org.heritage.rebuild': rebuild,
            }) for part in images.COMPONENTS
        }

        def run(args, **kwargs):
            if args[-1] not in stored:
                return sp.CompletedProcess(args, 1, stdout='')
            ident, labels = stored[args[-1]]
            return sp.CompletedProcess(args, 0, stdout=json.dumps([{
                'Id': ident, 'Config': {'Labels': labels}}]))
        return run

    def restore_fixture(self, label):
        folder = self.root / label
        work = folder / 'staging'
        work.mkdir(parents=True)
        (work / archives.ARCHIVE).write_bytes(SOURCE)
        (work / 'database.dump').write_bytes(b'PGDMP fixture')
        with tarfile.open(work / 'media.tar', 'x'):
            pass
        archive = folder / 'backup.tar'
        archives.pack(work, archive, '20261229T000000000000Z')
        return Mock(folder=folder / 'new', cfg=None), archive

    def test_matching_source_verifies_ordinary_and_rebuild_images_before_creation(self):
        for extra in ({}, {'rebuild': REBUILD}):
            with self.subTest(rebuild=extra.get('rebuild', '')):
                site, archive = self.restore_fixture('matching-' + (extra.get('rebuild') or 'ordinary'))
                receipt = {'version': VERSION, 'images': dict(IDS), **extra}
                tags = [images.tag(p, VERSION, extra.get('rebuild', '')) for p in images.COMPONENTS]

                def callback():
                    images.verify(receipt)
                    return receipt

                with patch.object(images, 'run', side_effect=self.local_engine(receipt)) as run:
                    site.create.side_effect = RuntimeError('stop after creation')
                    with self.assertRaisesRegex(RuntimeError, 'stop after creation'):
                        archives.restore(site, OPTIONS, archive, callback, exact_source=VERSION)
                self.assertEqual(run.call_count, 5)
                self.assertEqual([call.args[0] for call in run.call_args_list],
                                 [['docker', 'image', 'inspect', tag] for tag in tags])
                site.create.assert_called_once_with(OPTIONS, receipt, restoring=True)
                site.compose.assert_not_called()

    def test_verify_rejects_wrong_image_id(self):
        receipt = {'version': VERSION, 'images': dict(IDS)}
        claimed = {**receipt, 'images': {**IDS, 'api': 'sha256:' + 'b' * 64}}
        with patch.object(images, 'run', side_effect=self.local_engine(receipt)):
            with self.assertRaisesRegex(SystemExit, 'missing or different'):
                images.verify(claimed)

    def test_mismatched_backup_skips_callback_and_creation(self):
        site, archive = self.restore_fixture('mismatched-backup')
        callback = Mock(return_value={'version': VERSION, 'images': dict(IDS)})
        with self.assertRaisesRegex(SystemExit, 'backup source does not match'):
            archives.restore(site, OPTIONS, archive, callback, exact_source=sha256(OTHER).hexdigest())
        callback.assert_not_called()
        site.create.assert_not_called()
        site.compose.assert_not_called()

    def test_mismatched_receipt_skips_creation(self):
        site, archive = self.restore_fixture('mismatched-receipt')
        callback = Mock(return_value={'version': sha256(OTHER).hexdigest(), 'images': dict(IDS)})
        with self.assertRaisesRegex(SystemExit, 'current source does not match'):
            archives.restore(site, OPTIONS, archive, callback, exact_source=VERSION)
        callback.assert_called_once_with()
        site.create.assert_not_called()
        site.compose.assert_not_called()


if __name__ == '__main__':
    unittest.main()
