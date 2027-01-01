"""Check media consistency with synthetic tar files and no Docker or database."""
from contextlib import redirect_stderr, redirect_stdout
import copy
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
import previous_release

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
                self.assertIn('--exclude-table-data=public."ArchiveGrant"', args)
                self.assertIn('--exclude-table-data=public."ArchivePreview"', args)
                self.assertNotIn('--exclude-table-data=public."ArchiveKey"', args)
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


def valid_receipt(version):
    return {'version': version,
            'images': {part: 'sha256:' + sha256((part + version).encode()).hexdigest()
                       for part in heritage.images.COMPONENTS}}


OLD_RECEIPT = valid_receipt(sha256(SOURCE).hexdigest())
NEW_RECEIPT = valid_receipt(sha256(b'newer source').hexdigest())
MIGRATION_OPTIONS = dict(port=4387, mode='local', origin='http://localhost:4387', network='',
                         passkeys='on', invites='on')
OLD_PROJECT = 'heritage-old-0000000000'
NEW_PROJECT = 'heritage-new-1111111111'


class MigrationTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.output = io.StringIO()
        self.errors = io.StringIO()
        self.enterContext(redirect_stdout(self.output))
        self.enterContext(redirect_stderr(self.errors))
        self.events = []
        self.old_counts = {'Tree': 2, 'Media': 1}
        self.new_counts = {'Tree': 2, 'Media': 1}
        self.target_role = 'heritage|t|f|f|f'
        self.engine = 'fixture-engine'
        self.collide_project = False
        self.collide_volume = False
        self.old_stop_failure = False
        self.update_failure = False
        self.old_folder = self.root / 'old'
        self.old_folder.mkdir(mode=0o700)
        self.old_cfg = {
            'project': OLD_PROJECT,
            'settings': copy.deepcopy(MIGRATION_OPTIONS),
            'release': copy.deepcopy(OLD_RECEIPT),
            'secrets': {key: 'a' * 64 for key in heritage.SECRET_KEYS},
            'restoring': False,
            'storage': {'engine': self.engine,
                        'volumes': {'database': '1' * 64, 'media': '2' * 64, 'backups': '3' * 64}},
        }
        self.target_tokens = {'database': '4' * 64, 'media': '5' * 64, 'backups': '6' * 64}
        self.site = self.make_old_site()
        self.target = self.make_target()

    def make_old_site(self):
        site = Mock(folder=self.old_folder, cfg=copy.deepcopy(self.old_cfg))
        site.name = 'old'
        self.original_cfg = site.cfg
        site.running.return_value = {'app', 'api', 'db', 'backup'}
        site.sql.side_effect = self.old_sql
        site.compose.side_effect = self.old_compose
        site.stop.side_effect = self.old_stop
        site.check_stopped.side_effect = lambda: self.events.append('old-check')
        return site

    def make_target(self):
        target = Mock(folder=self.root / 'target', cfg=None)
        target.name = 'new'
        target.expected_engine = None
        target.create.side_effect = self.target_create
        target.stop_on_failure.side_effect = lambda: heritage.Installation.stop_on_failure(target)
        target.sql.side_effect = self.target_sql
        target.compose.side_effect = self.target_compose
        target.up.side_effect = self.target_up
        target.update.side_effect = self.target_update
        target.stop.side_effect = lambda: self.events.append('target-stop')
        target.check_stopped.side_effect = lambda: self.events.append('target-check')
        return target

    def old_sql(self, statement):
        if 'json_agg(tablename)' in statement:
            return json.dumps(list(self.old_counts))
        if 'UNION ALL' in statement:
            self.events.append('old-counts')
            return '\n'.join(f'{index}|{count}' for index, count in enumerate(self.old_counts.values()))
        if 'DISTINCT "filePath"' in statement:
            return json.dumps([PHOTO])
        raise AssertionError(statement)

    def old_compose(self, *args, stdout=None, **kwargs):
        if args[:4] == ('exec', '-T', 'app', 'cat'):
            stdout.write(SOURCE)
        elif args[:4] == ('exec', '-T', 'db', 'pg_dump'):
            stdout.write(b'PGDMP fixture')
        elif args[0] == 'run':
            media_tar(stdout, [('./' + PHOTO, tarfile.REGTYPE)])
        elif args[0] == 'stop':
            self.events.append('old-pause')
        else:
            raise AssertionError(args)

    def old_stop(self):
        if self.old_stop_failure:
            raise OSError('old stop failed')
        self.events.append('old-stop')

    def target_sql(self, statement):
        if 'json_agg(tablename)' in statement:
            return json.dumps(list(self.new_counts))
        if 'UNION ALL' in statement:
            self.events.append('target-counts')
            return '\n'.join(f'{index}|{count}' for index, count in enumerate(self.new_counts.values()))
        if 'pg_roles' in statement:
            self.events.append('target-role')
            return self.target_role
        if 'SELECT count(*) FROM pg_tables' in statement:
            self.events.append('target-empty-check')
            return '0'
        if 'DISTINCT "filePath"' in statement:
            return json.dumps([PHOTO])
        if 'TRUNCATE' in statement:
            self.events.append('target-truncate')
            return ''
        raise AssertionError(statement)

    def target_compose(self, *args, **kwargs):
        if args[:4] == ('exec', '-T', 'db', 'pg_restore'):
            self.events.append('target-restore')
        elif args[0] == 'run' and 'tar' in args:
            self.events.append('target-media')
        elif args[0] == 'run' and 'node' in args:
            self.events.append('target-media-check')
        elif args[:2] == ('up', '-d'):
            self.events.append('target-db')
        return None

    def target_create(self, options, receipt, restoring=False):
        self.assertEqual(options, self.old_cfg['settings'])
        self.assertEqual(receipt, NEW_RECEIPT)
        self.assertTrue(restoring)
        self.assertEqual(self.target.expected_engine, self.engine)
        self.events.append('target-create')
        volumes = dict(self.target_tokens)
        if self.collide_volume:
            volumes['database'] = self.old_cfg['storage']['volumes']['database']
        self.target.cfg = {
            'project': OLD_PROJECT if self.collide_project else NEW_PROJECT,
            'settings': copy.deepcopy(options),
            'release': copy.deepcopy(receipt),
            'secrets': {key: 'f' * 64 for key in heritage.SECRET_KEYS},
            'restoring': restoring,
            'storage': {'engine': self.engine, 'volumes': volumes},
        }

    def target_up(self, *, restoring):
        self.assertTrue(restoring)
        self.events.append('target-up')

    def target_update(self, **changes):
        self.events.append('target-update')
        if self.update_failure and changes.get('restoring') is False:
            raise RuntimeError('update failed')
        self.target.cfg = {**self.target.cfg, **changes}

    def backups(self):
        return list((self.old_folder / 'backups').glob('heritage-*.tar'))

    def test_migration_backs_up_restores_compares_and_keeps_original(self):
        self.assertNotEqual(OLD_RECEIPT['version'], NEW_RECEIPT['version'])
        archive = archives.migrate_database(self.site, self.target, NEW_RECEIPT)
        self.assertEqual(archive, self.backups()[0])
        self.assertEqual(archive.stat().st_mode & 0o777, 0o600)
        sidecar = Path(str(archive) + '.receipt.json')
        self.assertEqual(sidecar.stat().st_mode & 0o777, 0o600)
        self.assertEqual(previous_release.load(sidecar, sha256(sidecar.read_bytes()).hexdigest()), OLD_RECEIPT)
        self.assertIs(self.site.cfg, self.original_cfg)
        self.assertEqual(self.site.cfg, self.old_cfg)
        self.site.resume.assert_not_called()
        self.site.stop.assert_called_once()
        self.site.check_stopped.assert_called_once()
        self.site.update.assert_not_called()
        self.target.create.assert_called_once_with(MIGRATION_OPTIONS, NEW_RECEIPT, restoring=True)
        self.target.up.assert_called_once_with(restoring=True)
        self.target.update.assert_called_once_with(restoring=False)
        self.target.stop.assert_not_called()
        self.assertFalse(self.target.cfg['restoring'])
        self.assertLess(self.events.index('old-stop'), self.events.index('target-create'))
        self.assertLess(self.events.index('old-counts'), self.events.index('target-create'))
        self.assertLess(self.events.index('target-counts'), self.events.index('target-up'))
        self.assertLess(self.events.index('target-role'), self.events.index('target-up'))
        self.assertLess(self.events.index('target-media-check'), self.events.index('target-counts'))
        self.assertLess(self.events.index('target-up'), self.events.index('target-update'))
        self.assertNotIn('Rollback', self.output.getvalue())
        self.assertNotIn('a' * 64, self.output.getvalue())
        self.assertNotIn('f' * 64, self.output.getvalue())

    def test_restored_data_difference_fails_closed_and_stops_target(self):
        self.new_counts = {'Tree': 1, 'Media': 1}
        with self.assertRaisesRegex(SystemExit, 'restored database does not match'):
            archives.migrate_database(self.site, self.target, NEW_RECEIPT)
        target = self.target
        target.up.assert_not_called()
        target.update.assert_not_called()
        target.stop.assert_called_once()
        self.site.resume.assert_not_called()
        self.assertEqual(self.site.cfg, self.old_cfg)
        archive = self.backups()[0]
        sidecar = Path(str(archive) + '.receipt.json')
        output = self.output.getvalue()
        self.assertIn('Rollback:', output)
        self.assertIn(f'./heritage stop --instance new', output)
        self.assertIn(f'./heritage start --instance old', output)
        self.assertIn(str(archive), output)
        self.assertIn(str(sidecar), output)
        self.assertTrue(sidecar.is_file())

    def test_unsafe_restored_role_fails_closed_before_start(self):
        for role in ('heritage|t|t|f|f', 'heritage|t|f|t|f', 'heritage|t|f|f|t',
                     'other|t|f|f|f', 'heritage|f|f|f|f', '', 'heritage|t|f|f|f|x'):
            with self.subTest(role=role):
                site = Mock(sql=Mock(return_value=role))
                with self.assertRaisesRegex(SystemExit, 'restored database role'):
                    archives.check_restored_role(site)
        site = Mock()
        site.sql.return_value = 'heritage|t|f|f|f'
        archives.check_restored_role(site)
        self.target_role = 'heritage|t|t|f|f'
        with self.assertRaisesRegex(SystemExit, 'restored database role'):
            archives.migrate_database(self.site, self.target, NEW_RECEIPT)
        self.target.up.assert_not_called()
        self.target.update.assert_not_called()
        self.target.stop.assert_called_once()
        self.site.resume.assert_not_called()
        self.assertIn('target-role', self.events)
        self.assertIn('Rollback:', self.output.getvalue())

    def test_failure_updating_after_target_up_stops_new_instance(self):
        self.update_failure = True
        with self.assertRaisesRegex(RuntimeError, 'update failed'):
            archives.migrate_database(self.site, self.target, NEW_RECEIPT)
        self.target.up.assert_called_once_with(restoring=True)
        self.target.stop.assert_called_once()
        self.assertLess(self.events.index('target-up'), self.events.index('target-stop'))
        self.site.resume.assert_not_called()
        output = self.output.getvalue()
        self.assertIn('./heritage stop --instance new', output)
        self.assertIn('./heritage start --instance old', output)

    def test_destination_must_use_distinct_storage(self):
        self.collide_volume = True
        with self.assertRaisesRegex(SystemExit, 'distinct storage'):
            archives.migrate_database(self.site, self.target, NEW_RECEIPT)
        self.target.up.assert_not_called()
        self.target.update.assert_not_called()
        self.target.stop.assert_called_once()
        self.site.resume.assert_not_called()
        self.assertEqual(self.site.cfg, self.old_cfg)
        self.assertIn('Rollback:', self.output.getvalue())

    def test_destination_must_use_distinct_project(self):
        self.collide_project = True
        with self.assertRaisesRegex(SystemExit, 'distinct storage'):
            archives.migrate_database(self.site, self.target, NEW_RECEIPT)
        self.target.up.assert_not_called()
        self.target.update.assert_not_called()
        self.target.stop.assert_called_once()
        self.site.resume.assert_not_called()
        self.assertEqual(self.site.cfg, self.old_cfg)
        self.assertIn('Rollback:', self.output.getvalue())

    def test_handoff_failure_retains_old_resume_semantics(self):
        with patch.object(previous_release, 'save_previous', side_effect=RuntimeError('handoff failed')):
            with self.assertRaisesRegex(RuntimeError, 'handoff failed'):
                archives.migrate_database(self.site, self.target, NEW_RECEIPT)
        self.site.resume.assert_called_once_with(('app', 'api', 'backup'))
        self.target.create.assert_not_called()
        self.target.stop.assert_not_called()
        self.assertIs(self.site.cfg, self.original_cfg)
        self.assertEqual(len(self.backups()), 1)
        self.assertNotIn('Rollback', self.output.getvalue())

    def test_backup_source_must_match_old_receipt_even_with_new_receipt(self):
        base = self.root / 'wrong-source'
        base.mkdir(mode=0o700)
        work = base / 'work'
        work.mkdir(mode=0o700)
        (work / archives.ARCHIVE).write_bytes(b'other source')
        (work / 'database.dump').write_bytes(b'PGDMP fixture')
        with (work / 'media.tar').open('xb') as output:
            media_tar(output, [('./' + PHOTO, tarfile.REGTYPE)])
        published = base / 'wrong-source.tar'
        archives.pack(work, published, '20261229T000000000000Z')

        def fake_backup(_site, *, handoff):
            handoff(published)
            return published

        with patch.object(archives, 'backup', side_effect=fake_backup):
            with self.assertRaisesRegex(SystemExit, 'backup source does not match'):
                archives.migrate_database(self.site, self.target, NEW_RECEIPT)
        self.target.create.assert_not_called()
        self.target.stop.assert_not_called()
        self.site.stop.assert_called_once()
        self.site.resume.assert_not_called()
        output = self.output.getvalue()
        self.assertIn(str(published), output)
        self.assertIn('./heritage start --instance old', output)
        self.assertNotIn('./heritage stop --instance new', output)

    def test_failed_old_stop_never_claims_original_is_stopped(self):
        self.old_stop_failure = True
        with self.assertRaises(OSError):
            archives.migrate_database(self.site, self.target, NEW_RECEIPT)
        self.target.create.assert_not_called()
        self.site.resume.assert_not_called()
        output = self.output.getvalue()
        self.assertNotIn('is stopped with its storage', output)
        self.assertNotIn('./heritage start --instance old', output)
        self.assertIn('./heritage stop --instance old', output)
        self.assertIn('could not be confirmed stopped', output)
        self.assertIn('Rollback:', output)
        self.assertIn(str(self.backups()[0]), output)

    def test_table_counts_quotes_identifiers_and_validates_responses(self):
        site = Mock()
        site.sql.side_effect = ['["Tree","Weird\\"Name"]', '0|2\n1|1']
        self.assertEqual(archives.table_counts(site), {'Tree': 2, 'Weird"Name': 1})
        first, second = [call.args[0] for call in site.sql.call_args_list]
        self.assertIn('json_agg(tablename)', first)
        self.assertNotIn('xpath', first)
        self.assertNotIn(')[1]', first)
        self.assertIn('UNION ALL', second)
        self.assertIn('public."Weird""Name"', second)
        self.assertNotIn('xpath', second)
        self.assertNotIn(')[1]', second)
        self.assertIn("NOT IN ('Session', 'PasskeyChallenge', 'Invitation')", archives.TABLE_NAMES)
        for bad in ('', 'null', '{}', '[]', '"Tree"', '[1]', '[""]', '["Tree","Tree"]'):
            with self.subTest(list=bad):
                site = Mock()
                site.sql.return_value = bad
                with self.assertRaisesRegex(SystemExit, 'table counts'):
                    archives.table_counts(site)
        for bad in ('', '0', '0|x', '0|-1', '0|1', '0|1\n0|2', '0|1|2', '00|1'):
            with self.subTest(rows=bad):
                site = Mock()
                site.sql.side_effect = ['["Tree","Media"]', bad]
                with self.assertRaisesRegex(SystemExit, 'table counts'):
                    archives.table_counts(site)


if __name__ == '__main__':
    unittest.main()
