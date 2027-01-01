"""Installer recovery checks with a mocked Docker engine and temporary files."""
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
import heritage

SOURCE = b'Synthetic source archive'
RECEIPT = {'version': sha256(SOURCE).hexdigest(), 'images': {}}
OPTIONS = dict(port=4387, mode='local', origin='http://localhost:4387', network='', passkeys='on', invites='on')
SERVICES = {'app', 'api', 'db', 'backup'}


class Docker:
    def __init__(self):
        self.engine = 'fixture-engine'
        self.volumes = {}
        self.active = {}

    def __call__(self, *args):
        if args[0] == 'info':
            return self.engine
        if args[:2] == ('ps', '-q'):
            return self.active.get(args[-1], '')
        if args[:2] == ('volume', 'create'):
            self.volumes[args[-1]] = dict(value.split('=', 1) for flag, value in zip(args, args[1:]) if flag == '--label')
            return args[-1]
        if args[:2] == ('volume', 'inspect'):
            if args[-1] not in self.volumes:
                raise sp.CalledProcessError(1, args)
            return json.dumps(self.volumes[args[-1]])
        return ''


def fixture(directory):
    with tempfile.TemporaryDirectory(dir=directory) as staging:
        work = Path(staging)
        (work / 'database.dump').write_bytes(b'PGDMP fixture')
        (work / archives.ARCHIVE).write_bytes(SOURCE)
        with tarfile.open(work / 'media.tar', 'x'):
            pass
        archive = directory / 'fixture.tar'
        archives.pack(work, archive, '20261229T000000000000Z')
    return archive


class InstallerTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        state = self.root / 'state'
        state.mkdir(mode=0o700)
        self.enterContext(patch.object(heritage, 'STATE', state))
        self.docker = Docker()
        self.run_docker = self.enterContext(patch.object(heritage.images, 'docker', side_effect=self.docker))
        self.enterContext(redirect_stdout(io.StringIO()))
        self.site = heritage.Installation('fixture')

    def create_site(self, restoring=False):
        self.site.create(OPTIONS, RECEIPT, restoring=restoring)
        return heritage.Installation('fixture')

    def command(self, command):
        with patch.object(sys, 'argv', ['./heritage', command, '--instance', 'fixture']), \
                patch.object(heritage.images, 'local_engine'), patch.object(heritage.os, 'umask'):
            heritage.main()

    def prepare_rebuild(self, restoring=False):
        site = self.create_site(restoring)
        site.update(release={**RECEIPT, 'images': {part: 'sha256:' + 'a' * 64 for part in heritage.images.COMPONENTS}})
        files = {name: b'fixture' for name in ('deploy/Dockerfile', 'deploy/init-db.sh', 'deploy/backup.Dockerfile',
                 'scripts/backup_service.py', 'scripts/archives.py', 'scripts/release.py',
                 'heirloom/apps/heirloom-api/Dockerfile', 'heirloom/apps/heirloom-app/Dockerfile')}
        self.enterContext(patch.object(heritage, 'snapshot', return_value=files))
        self.source = self.enterContext(patch.object(heritage, 'source', return_value=SOURCE))
        self.enterContext(patch.object(heritage.images, 'builder', return_value=['docker', 'buildx', 'build', '--load']))
        self.compose = self.enterContext(patch.object(heritage.sp, 'run'))
        self.registry = {}
        self.built = []
        self.builders = set()
        self.enterContext(patch.object(heritage.images, 'run', side_effect=self.image_command))
        return site

    def image_command(self, args, **kwargs):
        if args[:3] == ['docker', 'image', 'inspect']:
            image = self.registry.get(args[-1])
            return sp.CompletedProcess(args, 0 if image else 1, stdout=json.dumps([image]))
        if args[:3] == ['docker', 'buildx', 'create']:
            name = args[args.index('--name') + 1]
            self.assertRegex(name, r'^heritage-[a-f0-9]{24}$')
            self.assertNotIn('--use', args)
            self.assertIn('docker-container', args)
            self.builders.add(name)
            return sp.CompletedProcess(args, 0)
        if args[:3] == ['docker', 'buildx', 'rm']:
            self.assertEqual(len(args), 4)
            self.builders.remove(args[3])
            return sp.CompletedProcess(args, 0)
        self.assertIn(args[args.index('--builder') + 1], self.builders)
        self.assertEqual(args[:4], ['docker', 'buildx', 'build', '--load'])
        self.assertIn('--no-cache', args)
        tag = args[args.index('--tag') + 1]
        labels = dict(value.split('=', 1) for flag, value in zip(args, args[1:]) if flag == '--label')
        with tarfile.open(fileobj=kwargs['stdin'], mode='r:gz') as context:
            self.assertIn(args[args.index('--file') + 1], context.getnames())
            if labels['org.heritage.component'] in ('app', 'backup'):
                self.assertEqual(context.extractfile(archives.ARCHIVE).read(), SOURCE)
        self.built.append(tag)
        self.registry[tag] = {'Id': 'sha256:' + sha256(tag.encode()).hexdigest(), 'Config': {'Labels': labels}}
        return sp.CompletedProcess(args, 0)

    def test_only_owned_builder_is_removed_even_on_failure(self):
        self.prepare_rebuild()
        with self.assertRaisesRegex(RuntimeError, 'interrupted'):
            with heritage.images.installation_builder(heritage.images.builder()) as command:
                self.assertEqual(self.builders, {command[-1]})
                raise RuntimeError('interrupted')
        self.assertFalse(self.builders)

    def test_no_builder_started_for_installed_images(self):
        self.prepare_rebuild()
        with patch.object(heritage.images, 'inspect', return_value='sha256:' + '1' * 64), \
                patch.object(heritage.images, 'installation_builder') as create:
            receipt = heritage.images.build({}, SOURCE)
        create.assert_not_called()
        self.assertEqual(set(receipt['images']), set(heritage.images.COMPONENTS))

    def test_rebuild_replaces_only_the_stopped_instances_receipt(self):
        site = self.prepare_rebuild()
        version = RECEIPT['version']
        # The original tag has the right labels but points to a different image.
        shared = heritage.images.tag('db', version)
        impostor = {'Id': 'sha256:' + 'b' * 64, 'Config': {'Labels': {
            'org.heritage.source': version, 'org.heritage.component': 'db'}}}
        self.registry[shared] = impostor
        for command in ('start', 'backup', 'upgrade'):
            with self.assertRaisesRegex(SystemExit, 'missing or different'):
                self.command(command)
        self.command('rebuild')
        self.compose.assert_not_called()
        self.assertIs(self.registry[shared], impostor)
        repaired = heritage.Installation('fixture').cfg
        receipt = repaired['release']
        self.assertEqual(repaired, {**site.cfg, 'release': receipt})
        self.assertEqual(receipt['version'], version)
        self.assertRegex(receipt['rebuild'], '^[a-f0-9]{32}$')
        self.assertEqual(self.built, [heritage.images.tag(part, version, receipt['rebuild'])
                                      for part in heritage.images.COMPONENTS])
        self.assertEqual(site.path.stat().st_mode & 0o777, 0o600)
        self.command('upgrade')
        self.compose.assert_not_called()
        self.assertEqual(heritage.Installation('fixture').cfg, repaired)
        with patch.object(heritage.Installation, 'status', return_value=True):
            self.command('start')
        env = self.compose.call_args.kwargs['env']
        self.assertEqual(env['HERITAGE_BUILD'], version[:20] + '-' + receipt['rebuild'])
        self.assertEqual(env['HERITAGE_SOURCE'], version)
        del self.registry[self.built[-1]]
        with self.assertRaisesRegex(SystemExit, 'missing or different'):
            self.command('start')

    def test_rebuild_refuses_incomplete_restore_wrong_storage_running_site_and_wrong_source(self):
        site = self.prepare_rebuild(restoring=True)
        with self.assertRaisesRegex(SystemExit, 'Restore did not finish'):
            self.command('rebuild')
        site.update(restoring=False)
        self.docker.engine = 'other'
        with self.assertRaisesRegex(SystemExit, 'different Docker engine'):
            self.command('rebuild')
        self.docker.engine = 'fixture-engine'
        self.docker.active[f"label={heritage.PROJECT_LABEL}={site.cfg['project']}"] = 'abc'
        with self.assertRaisesRegex(SystemExit, 'Stop this installation'):
            self.command('rebuild')
        self.docker.active = {'volume=' + site.volume_name('media'): 'abc'}
        with self.assertRaisesRegex(SystemExit, 'using the media volume'):
            self.command('rebuild')
        self.docker.active.clear()
        self.source.return_value = b'unrelated source'
        with self.assertRaisesRegex(SystemExit, 'Source does not match'):
            self.command('rebuild')
        self.docker.volumes[site.volume_name('backups')][heritage.STORAGE_LABEL] = 'other'
        with self.assertRaisesRegex(SystemExit, 'different identity'):
            self.command('rebuild')
        self.assertFalse(self.builders)
        self.assertEqual(self.built, [])
        self.compose.assert_not_called()
        self.assertEqual(heritage.Installation('fixture').cfg, site.cfg)

    def test_rebuild_rechecks_images_and_site_before_atomic_save(self):
        site = self.prepare_rebuild()
        before = site.path.read_bytes()
        build = heritage.images.build

        def replaced_image(*args, **kwargs):
            result = build(*args, **kwargs)
            del self.registry[self.built[0]]['Config']['Labels']['org.heritage.rebuild']
            return result

        with patch.object(heritage.images, 'build', side_effect=replaced_image):
            with self.assertRaisesRegex(SystemExit, 'Unexpected local db image'):
                self.command('rebuild')
        self.assertEqual(site.path.read_bytes(), before)
        with patch.object(heritage.Installation, 'active_containers', side_effect=['', 'abc']):
            with self.assertRaisesRegex(SystemExit, 'Stop this installation'):
                self.command('rebuild')
        self.assertEqual(site.path.read_bytes(), before)
        with patch.object(heritage.os, 'replace', side_effect=OSError('write failed')):
            with self.assertRaisesRegex(OSError, 'write failed'):
                self.command('rebuild')
        self.assertEqual(site.path.read_bytes(), before)
        self.assertEqual(list(site.folder.iterdir()), [site.path])
        self.compose.assert_not_called()

    def test_restart_checks_persisted_engine_and_volume_identity(self):
        site = self.create_site()
        site.verify_storage()
        self.assertEqual(len(self.docker.volumes), 3)
        self.assertEqual(len(set(site.cfg['storage']['volumes'].values())), 3)
        self.assertRegex(site.cfg['secrets']['HERITAGE_BACKUP_TOKEN'], '[a-f0-9]{64}')
        site.compose = Mock()
        self.docker.engine = 'different-engine'
        with self.assertRaisesRegex(SystemExit, 'different Docker engine'):
            site.up()
        self.docker.engine = 'fixture-engine'
        labels = self.docker.volumes.pop(site.volume_name('database'))
        with self.assertRaisesRegex(SystemExit, 'database Docker volume'):
            site.up()
        self.docker.volumes[site.volume_name('database')] = {**labels, heritage.STORAGE_LABEL: 'different-volume'}
        with self.assertRaisesRegex(SystemExit, 'different identity'):
            site.up()
        site.compose.assert_not_called()

    def test_legacy_receipt_stops_before_docker(self):
        site = self.create_site()
        legacy = dict(site.cfg)
        del legacy['storage']
        heritage.save(site.path, legacy)
        site = heritage.Installation('fixture')
        self.run_docker.reset_mock()
        with self.assertRaisesRegex(SystemExit, 'no verified Docker storage record'):
            site.up()
        self.run_docker.assert_not_called()

    def test_failed_restore_is_quarantined_and_can_be_stopped(self):
        self.site.compose = Mock()
        self.site.sql = Mock(return_value='1')
        archive = fixture(self.root)
        with self.assertRaisesRegex(SystemExit, 'fresh, empty database'):
            archives.restore(self.site, OPTIONS, archive, lambda: RECEIPT)
        site = heritage.Installation('fixture')
        self.assertTrue(site.cfg['restoring'])
        label = f"label={heritage.PROJECT_LABEL}={site.cfg['project']}"
        self.run_docker.assert_any_call('ps', '-q', '--filter', label)
        site.compose = Mock()
        self.assertFalse(site.status())
        site.compose.assert_not_called()
        self.run_docker.side_effect = lambda *args: '0123456789ab' if args[0] == 'ps' else self.docker(*args)
        site.stop()
        self.run_docker.assert_any_call('stop', '0123456789ab')

    def test_setup_instructions_follow_the_installed_origin_and_instance(self):
        site = self.create_site()
        site.running = Mock(return_value=SERVICES)
        site.ready = Mock(return_value=dict(setupRequired=True, passkeysEnabled=True, invitationsEnabled=True))
        for mode, origin in [('local', 'http://localhost:5387'), ('proxy', 'https://tree.example.org'),
                             ('network', 'https://tree.example.org:8443')]:
            site.cfg['settings'] = dict(OPTIONS, mode=mode, port=5387, origin=origin)
            with redirect_stdout(io.StringIO()) as output:
                self.assertTrue(site.status())
            instructions = output.getvalue()
            self.assertIn('./heritage setup-code --instance fixture', instructions)
            self.assertNotIn(site.cfg['secrets']['SETUP_CODE'], instructions)
            self.assertIn(f'Open {origin}/signup', instructions)
            self.assertEqual('127.0.0.1:5387:127.0.0.1:5387 user@server' in instructions, mode == 'local')
        site.ready.return_value['setupRequired'] = False
        with redirect_stdout(io.StringIO()) as output:
            self.assertTrue(site.status())
        self.assertNotIn('setup-code', output.getvalue())
        self.assertIn(f'Sign in at {origin}/login', output.getvalue())

    def test_normal_compose_receives_full_source_and_backup_token(self):
        site = self.create_site()
        with patch.object(heritage.sp, 'run') as run:
            site.compose('ps')
        env = run.call_args.kwargs['env']
        self.assertEqual(env['HERITAGE_SOURCE'], RECEIPT['version'])
        self.assertEqual(env['HERITAGE_BACKUP_TOKEN'], site.cfg['secrets']['HERITAGE_BACKUP_TOKEN'])

    @staticmethod
    def capture(*args, stdout=None, **_):
        if args[:4] == ('exec', '-T', 'app', 'cat'):
            stdout.write(SOURCE)
        elif args[:4] == ('exec', '-T', 'db', 'pg_dump'):
            stdout.write(b'PGDMP fixture')
        elif args[:4] == ('exec', '-T', 'db', 'psql'):
            return sp.CompletedProcess(args, 0, stdout='[]\n')
        elif args[0] == 'run':
            with tarfile.open(fileobj=stdout, mode='w|'):
                pass

    def test_cli_backup_resumes_writers_without_stopping_worker(self):
        site = self.create_site()
        site.running = Mock(return_value=SERVICES)
        site.resume = Mock()
        site.compose = Mock(side_effect=self.capture)
        saved = archives.backup(site)
        site.compose.assert_any_call('stop', 'app', 'api')
        site.resume.assert_called_once_with(('app', 'api'))
        self.assertEqual(saved.stat().st_mode & 0o777, 0o600)

    def test_upgrade_keeps_writes_paused_until_commit(self):
        site = self.create_site()
        site.running = Mock(return_value=SERVICES)
        site.resume = Mock()
        site.compose = Mock(side_effect=self.capture)

        def handoff():
            site.compose.assert_any_call('stop', 'app', 'api', 'backup')
            self.assertEqual(site.compose.call_args.args[0], 'run')
            site.resume.assert_not_called()
            self.assertEqual(len(list((site.folder / 'backups').glob('*.tar'))), 1)
            site.update(release={**RECEIPT, 'version': 'b' * 64})

        archives.backup(site, handoff=handoff)
        site.resume.assert_not_called()
        self.assertEqual(site.cfg['release']['version'], 'b' * 64)

    def test_pre_switch_failure_resumes_old_release(self):
        site = self.create_site()
        site.running = Mock(return_value=SERVICES)
        site.compose = Mock(side_effect=self.capture)
        site.resume = Mock()
        handoff = Mock(side_effect=OSError('test settings write failure'))
        with self.assertRaisesRegex(OSError, 'settings write failure'):
            archives.backup(site, handoff=handoff)
        site.resume.assert_called_once_with(('app', 'api', 'backup'))
        self.assertEqual(heritage.Installation('fixture').cfg['release'], RECEIPT)

    def test_collect_validates_and_writes_only_new_private_archives(self):
        site = self.create_site()
        site.running = Mock(return_value=SERVICES)
        archive = fixture(self.root)

        def copy_latest(*args, stdout, **_):
            self.assertEqual(args, ('exec', '-T', 'backup', 'cat', '/backups/latest.tar'))
            stdout.write(archive.read_bytes())

        site.compose = Mock(side_effect=copy_latest)
        with patch.object(archives, 'datetime') as clock:
            clock.now.return_value.strftime.return_value = '20261229T000000000000Z'
            collected = archives.collect(site)
            with self.assertRaises(FileExistsError):
                archives.collect(site)
        self.assertEqual(collected.read_bytes(), archive.read_bytes())
        self.assertEqual(collected.stat().st_mode & 0o777, 0o600)
        archive.write_bytes(b'malformed')
        with self.assertRaisesRegex(SystemExit, 'damaged or unsupported'):
            archives.collect(site)
        self.assertEqual(list(collected.parent.iterdir()), [collected])

    def test_collect_rejects_linked_target(self):
        site = self.create_site()
        site.running = Mock(return_value=SERVICES)
        site.compose = Mock()
        (site.folder / 'backups').symlink_to(self.root, target_is_directory=True)
        with self.assertRaisesRegex(SystemExit, 'linked backup directory'):
            archives.collect(site)
        site.compose.assert_not_called()


if __name__ == '__main__':
    unittest.main()
