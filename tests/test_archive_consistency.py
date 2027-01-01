"""Check media consistency with synthetic tar files and no Docker or database."""
from contextlib import redirect_stdout
from hashlib import sha256
import io
import json
from pathlib import Path
import shutil
import subprocess as sp
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import archives
import heritage

SOURCE = b'fixture source'
RELEASE = {'version': sha256(SOURCE).hexdigest()}
TREE = '11111111-1111-4111-8111-111111111111'
PHOTO = TREE + '/22222222-2222-4222-8222-222222222222.jpg'
OTHER = TREE + '/33333333-3333-4333-8333-333333333333'
DATA = b'fixture photo'


def media_tar(stream, entries):
    with tarfile.open(fileobj=stream, mode='w|') as media:
        for name, kind in entries:
            item = tarfile.TarInfo(name)
            item.type = kind
            if item.isfile():
                item.size = len(DATA)
            media.addfile(item, io.BytesIO(DATA))


class ConsistencyTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(redirect_stdout(io.StringIO()))

    def running_site(self, references, entries, worker=True):
        site = Mock(folder=self.root, cfg={'release': RELEASE})
        site.name = 'fixture'
        site.running.return_value = {'app', 'api', 'db'} | ({'backup'} if worker else set())

        def query(statement):
            self.assertIn('DISTINCT "filePath"', statement)
            self.assertIn('FROM "Media"', statement)
            self.assertEqual(site.compose.call_args.args[:4], ('exec', '-T', 'db', 'pg_dump'))
            site.resume.assert_not_called()
            return json.dumps(references)

        def capture(*args, stdout=None):
            if args[:4] == ('exec', '-T', 'app', 'cat'):
                stdout.write(SOURCE)
            elif args[:4] == ('exec', '-T', 'db', 'pg_dump'):
                stdout.write(b'PGDMP fixture')
            elif args[0] == 'run':
                site.resume.assert_not_called()
                media_tar(stdout, entries)

        site.sql.side_effect = query
        site.compose.side_effect = capture
        return site

    def test_cli_checks_references_before_resuming_and_allows_unreferenced_files(self):
        entries = [('.', tarfile.DIRTYPE), ('./' + TREE, tarfile.DIRTYPE),
                   ('./' + PHOTO, tarfile.REGTYPE), ('./' + OTHER, tarfile.REGTYPE)]
        site = self.running_site([PHOTO], entries)

        def compare(required, files):
            site.compose.assert_any_call('stop', 'app', 'api')
            site.resume.assert_not_called()
            self.assertEqual(required, {PHOTO})
            self.assertEqual(files, {PHOTO: len(DATA), OTHER: len(DATA)})

        with patch.object(archives, 'check_references', side_effect=compare) as check:
            archive = archives.backup(site)
        check.assert_called_once()
        site.resume.assert_called_once_with(('app', 'api'))
        self.assertTrue(archive.is_file())

    def test_handoff_receives_published_archive_then_switches_without_resuming(self):
        site = self.running_site([PHOTO], [('./' + PHOTO, tarfile.REGTYPE)])
        events = []

        def handoff(name):
            events.append(('handoff', name))
            self.assertEqual(name.parent, self.root / 'backups')
            site.compose.assert_any_call('stop', 'app', 'api', 'backup')
            site.resume.assert_not_called()
            with tempfile.TemporaryDirectory() as staging:
                self.assertEqual(archives.unpack(name, Path(staging)), {PHOTO: len(DATA)})
            site.cfg = {'restoring': True}

        with patch.object(archives, 'report', side_effect=lambda name: events.append(('report', name))):
            archive = archives.backup(site, handoff=handoff)
        self.assertEqual(events, [('report', archive), ('handoff', archive)])
        self.assertTrue(archive.is_file())
        site.resume.assert_not_called()
        self.assertEqual(list((self.root / 'backups').iterdir()), [archive])

    def test_handoff_failure_resumes_old_services_and_keeps_published_archive(self):
        site = self.running_site([PHOTO], [('./' + PHOTO, tarfile.REGTYPE)])
        handoff = Mock(side_effect=RuntimeError('handoff failed'))
        with patch.object(archives, 'report'):
            with self.assertRaisesRegex(RuntimeError, 'handoff failed'):
                archives.backup(site, handoff=handoff)
        handoff.assert_called_once()
        site.compose.assert_any_call('stop', 'app', 'api', 'backup')
        site.resume.assert_called_once_with(('app', 'api', 'backup'))
        name = handoff.call_args.args[0]
        with tempfile.TemporaryDirectory() as staging:
            self.assertEqual(archives.unpack(name, Path(staging)), {PHOTO: len(DATA)})
        self.assertEqual(list((self.root / 'backups').iterdir()), [name])

    def test_missing_file_never_publishes_or_switches_release(self):
        for switching, worker in ((False, True), (True, False), (True, True)):
            with self.subTest(switching=switching, worker=worker):
                site = self.running_site([PHOTO, OTHER], [(PHOTO, tarfile.REGTYPE)], worker)
                handoff = Mock()
                with self.assertRaisesRegex(SystemExit, 'missing media'):
                    archives.backup(site, handoff=handoff if switching else None)
                handoff.assert_not_called()
                expected = ('app', 'api', 'backup') if switching and worker else ('app', 'api')
                site.resume.assert_called_once_with(expected)
                self.assertEqual(list((self.root / 'backups').iterdir()), [])

    def test_invalid_media_rows_fail_closed_without_exposing_paths(self):
        for row in (None, '', '../private', './' + PHOTO, PHOTO + '\n', PHOTO + '/extra'):
            with self.subTest(row=row):
                site = self.running_site([row], [])
                with self.assertRaisesRegex(SystemExit, 'invalid media path') as error:
                    archives.backup(site)
                self.assertNotIn(TREE, str(error.exception))
                site.resume.assert_called_once_with(('app', 'api'))
                self.assertEqual(list((self.root / 'backups').iterdir()), [])

    def test_links_directories_and_duplicate_entries_cannot_satisfy_a_reference(self):
        for kind in (tarfile.SYMTYPE, tarfile.LNKTYPE, tarfile.DIRTYPE, tarfile.FIFOTYPE, tarfile.REGTYPE):
            with self.subTest(kind=kind):
                entries = [(PHOTO, kind)]
                if kind == tarfile.REGTYPE:
                    entries.append(('./' + PHOTO, kind))
                site = self.running_site([PHOTO], entries)
                with self.assertRaisesRegex(SystemExit, 'media'):
                    archives.backup(site)
                site.resume.assert_called_once_with(('app', 'api'))
                self.assertEqual(list((self.root / 'backups').iterdir()), [])

    def test_truncated_payload_or_end_marker_blocks_handoff(self):
        stream = io.BytesIO()
        media_tar(stream, [(PHOTO, tarfile.REGTYPE)])
        for length in (512, 1024, 1536):
            with self.subTest(length=length):
                site = self.running_site([PHOTO], [])
                handoff = Mock()
                with patch(__name__ + '.media_tar', side_effect=lambda output, _: output.write(stream.getvalue()[:length])):
                    with self.assertRaisesRegex(SystemExit, 'media archive'):
                        archives.backup(site, handoff=handoff)
                handoff.assert_not_called()
                site.resume.assert_called_once_with(('app', 'api', 'backup'))
                self.assertEqual(list((self.root / 'backups').iterdir()), [])

    def test_invalid_database_response_cannot_be_treated_as_an_empty_tree(self):
        for result in ('', 'null', '{}', '["bad'):
            with self.subTest(result=result):
                site = self.running_site([], [])
                site.sql.side_effect = None
                site.sql.return_value = result
                with self.assertRaisesRegex(SystemExit, 'database'):
                    archives.backup(site)
                site.resume.assert_called_once_with(('app', 'api'))
                self.assertEqual(list((self.root / 'backups').iterdir()), [])

    def restore_fixture(self, references):
        work = self.root / 'staging'
        work.mkdir()
        (work / archives.ARCHIVE).write_bytes(SOURCE)
        (work / 'database.dump').write_bytes(b'PGDMP fixture')
        with (work / 'media.tar').open('xb') as output:
            media_tar(output, [(PHOTO, tarfile.REGTYPE)])
        archive = self.root / 'web.tar'
        archives.pack(work, archive, '20261229T000000000000Z')
        site = Mock(folder=self.root / 'new', cfg=None)
        site.stop_on_failure.side_effect = lambda: heritage.Installation.stop_on_failure(site)
        site.sql.side_effect = ['0', json.dumps(references), '']
        return site, archive

    def test_restore_rejects_incomplete_media_even_with_matching_manifest(self):
        site, archive = self.restore_fixture([PHOTO, OTHER])
        with self.assertRaisesRegex(SystemExit, 'missing media'):
            archives.restore(site, {}, archive, lambda: RELEASE)
        self.assertEqual(site.compose.call_args.args[:4], ('exec', '-T', 'db', 'pg_restore'))
        site.stop.assert_called_once()
        site.up.assert_not_called()
        site.update.assert_not_called()

    def test_failed_post_extraction_check_keeps_restore_quarantined(self):
        site, archive = self.restore_fixture([PHOTO])
        site.compose.side_effect = [None, None, None, sp.CalledProcessError(1, 'node')]
        with self.assertRaisesRegex(SystemExit, 'verify the restored media'):
            archives.restore(site, {}, archive, lambda: RELEASE)
        self.assertIn('node', site.compose.call_args.args)
        self.assertNotIn(PHOTO, repr(site.compose.call_args.args))
        self.assertEqual(json.loads(site.compose.call_args.kwargs['input']), {PHOTO: len(DATA)})
        site.stop.assert_called_once()
        site.up.assert_not_called()
        site.update.assert_not_called()

    def test_complete_restore_checks_files_before_starting(self):
        site, archive = self.restore_fixture([PHOTO])

        def start(*, restoring):
            self.assertTrue(restoring)
            self.assertIn('node', site.compose.call_args.args)
            self.assertEqual(json.loads(site.compose.call_args.kwargs['input']), {PHOTO: len(DATA)})

        site.up.side_effect = start
        archives.restore(site, {}, archive, lambda: RELEASE)
        site.up.assert_called_once()
        site.update.assert_called_once_with(restoring=False)
        site.stop.assert_not_called()

    @unittest.skipUnless(shutil.which('node'), 'Requires Node to exercise the API-side check locally')
    def test_volume_check_rejects_missing_truncated_and_linked_files(self):
        def verify():
            result = sp.run(['node', '-e', archives.CHECK_RESTORED_MEDIA, str(self.root)],
                            input=json.dumps({PHOTO: len(DATA)}).encode(), capture_output=True)
            self.assertEqual(result.stderr, b'')
            return result.returncode

        file = self.root / PHOTO
        file.parent.mkdir()
        self.assertEqual(verify(), 1)
        file.write_bytes(DATA)
        self.assertEqual(verify(), 0)
        file.write_bytes(DATA[:-1])
        self.assertEqual(verify(), 1)
        file.unlink()
        other = self.root / OTHER
        other.write_bytes(DATA)
        file.symlink_to(other)
        self.assertEqual(verify(), 1)
        file.unlink()
        file.hardlink_to(other)
        self.assertEqual(verify(), 1)


if __name__ == '__main__':
    unittest.main()
