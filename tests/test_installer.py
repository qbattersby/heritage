"""Installer recovery checks with a mocked Docker engine and temporary files."""
from contextlib import contextmanager, redirect_stdout
from hashlib import sha256
import io
import json
from pathlib import Path
import subprocess as sp
import sys
import tarfile
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import archives
import heritage
import test_image_lock

SOURCE = b'Synthetic source archive'
NEW_SOURCE = b'New synthetic source archive'
NEW_FILES = {'fixture': b'new fixture'}
RECEIPT = {
    'version': sha256(SOURCE).hexdigest(),
    'images': {part: 'sha256:' + sha256(('fixture-' + part).encode()).hexdigest()
               for part in heritage.images.COMPONENTS},
}
OPTIONS = dict(port=4387, mode='local', origin='http://localhost:4387', network='', passkeys='on', invites='on')
SERVICES = {'app', 'api', 'db', 'backup'}


class Docker:
    def __init__(self):
        self.engine = 'fixture-engine'
        self.volumes = {}
        self.active = {}
        self.container_images = {}

    def __call__(self, *args):
        if args[0] == 'info':
            return self.engine
        if args[:2] == ('ps', '-q'):
            return self.active.get(args[-1], '')
        if args[:1] == ('inspect',) and len(args) == 4 and args[1:3] == ('--format', '{{.Image}}'):
            return self.container_images.get(args[3], '')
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
        self.image_labels = {}
        self.enterContext(patch.object(heritage.images, 'run', side_effect=self.image_run))
        self.live_runtime = 'alpine'
        real_live = heritage.live_database_os_id

        def live(site):
            if self.live_runtime == 'REAL':
                return real_live(site)
            return self.live_runtime

        self.enterContext(patch.object(heritage, 'live_database_os_id', side_effect=live))
        self.enterContext(redirect_stdout(io.StringIO()))
        self.site = heritage.Installation('fixture')

    def image_run(self, args, **kwargs):
        self.assertEqual(args[:3], ['docker', 'image', 'inspect'])
        self.assertEqual(len(args), 4)
        self.assertEqual(kwargs, {'capture_output': True, 'text': True})
        reference = args[3]
        if reference in self.image_labels:
            labels = self.image_labels[reference]
        elif 'heritage-db' in reference or reference.startswith('sha256:'):
            labels = {heritage.DATABASE_RUNTIME_LABEL: heritage.DATABASE_RUNTIME}
        else:
            labels = {}
        info = {'Id': 'sha256:' + sha256(reference.encode()).hexdigest(),
                'Config': {'Labels': labels}}
        return sp.CompletedProcess(args, 0, stdout=json.dumps([info]))

    def create_site(self, restoring=False):
        self.site.create(OPTIONS, RECEIPT, restoring=restoring)
        return heritage.Installation('fixture')

    def command(self, command):
        with patch.object(sys, 'argv', ['./heritage', command, '--instance', 'fixture']), \
                patch.object(heritage.images, 'local_engine'), patch.object(heritage.os, 'umask'):
            heritage.main()

    def invoke(self, *args):
        with patch.object(sys, 'argv', ['./heritage', *args]), \
                patch.object(heritage.images, 'local_engine'), patch.object(heritage.os, 'umask'):
            heritage.main()

    @contextmanager
    def interactive(self, enabled=True):
        with patch.object(sys, 'stdin', SimpleNamespace(isatty=lambda: enabled)), \
                patch.object(sys, 'stdout', SimpleNamespace(isatty=lambda: enabled)):
            yield

    def lock_file(self, name='image-lock.json', data=b'{"fixture":"lock"}'):
        path = self.root / name
        path.write_bytes(data)
        return path, data, sha256(data).hexdigest()

    def pull_receipt(self, version=None):
        version = version or RECEIPT['version']
        return {
            'mode': 'pull', 'version': version, 'platform': 'linux/amd64',
            'lock': '{"fixture":"lock"}', 'lock_sha256': 'a' * 64,
            'images': {part: 'sha256:' + sha256(('pull-' + part).encode()).hexdigest()
                       for part in heritage.images.COMPONENTS},
        }

    def new_receipt(self):
        version = sha256(NEW_SOURCE).hexdigest()
        return {
            'version': version,
            'images': {part: 'sha256:' + sha256(('new-' + part + version).encode()).hexdigest()
                       for part in heritage.images.COMPONENTS},
        }

    def new_pull_receipt(self, version=None):
        lock = test_image_lock.make_lock()
        version = version or sha256(NEW_SOURCE).hexdigest()
        lock['archive']['sha256'] = version
        data = test_image_lock.encode(lock)
        return {
            'mode': 'pull', 'version': version, 'platform': 'linux/amd64',
            'lock': data.decode('utf-8'), 'lock_sha256': sha256(data).hexdigest(),
            'images': {part: 'sha256:' + sha256(('new-pull-' + part).encode()).hexdigest()
                       for part in heritage.images.COMPONENTS},
        }

    def prepare_migration_source(self, os_output='ID=debian\nVERSION_ID=13\n', live='debian',
                                 name='fixture', receipt=None):
        if name == 'fixture' and receipt is None:
            site = self.create_site()
        else:
            base = heritage.Installation(name)
            base.create(OPTIONS, receipt or RECEIPT)
            site = heritage.Installation(name)
        site.running = Mock(return_value=SERVICES)
        site.ready = Mock(return_value=dict(setupRequired=False, passkeysEnabled=True, invitationsEnabled=True))
        site.sql = Mock(return_value='1')
        self.docker.container_images['db-container'] = site.cfg['release']['images']['db']

        def compose(*args, **kwargs):
            if args[:3] == ('ps', '-q', 'db'):
                return sp.CompletedProcess(args, 0, stdout='db-container\n')
            if args[:4] == ('exec', '-T', 'db', 'cat'):
                return sp.CompletedProcess(args, 0, stdout=os_output)
            raise AssertionError(args)

        site.compose = Mock(side_effect=compose)
        self.live_runtime = live
        return site

    def prepare_rebuild(self, restoring=False):
        site = self.create_site(restoring)
        site.update(release={**RECEIPT, 'images': {part: 'sha256:' + 'a' * 64 for part in heritage.images.COMPONENTS}})
        files = {name: b'fixture' for name in ('deploy/Dockerfile', 'deploy/init-db.sh', 'deploy/backup.Dockerfile',
                 'scripts/backup_service.py', 'scripts/archives.py', 'scripts/release.py',
                 'application/apps/heritage-api/Dockerfile', 'application/apps/heritage-app/Dockerfile')}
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
        if labels['org.heritage.component'] == 'db':
            labels[heritage.DATABASE_RUNTIME_LABEL] = heritage.DATABASE_RUNTIME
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

        def handoff(path):
            self.assertIsInstance(path, Path)
            self.assertTrue(path.is_file())
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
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

    def test_saved_pull_receipt_and_duplicate_settings_checked_on_read(self):
        site = self.create_site()
        base = dict(site.cfg)
        for bad, fragment in (
            ({'mode': 'other', 'version': RECEIPT['version'], 'images': RECEIPT['images']}, 'mode'),
            ({'version': RECEIPT['version'], 'images': RECEIPT['images'], 'platform': 'linux/amd64'}, 'fields'),
            ({'mode': 'pull', 'version': RECEIPT['version'], 'images': {}, 'rebuild': 'a' * 32}, 'pull receipt'),
            ({'version': RECEIPT['version'], 'images': {}}, 'components'),
        ):
            with self.subTest(fragment=fragment):
                heritage.save(site.path, {**base, 'release': bad})
                with self.assertRaisesRegex(SystemExit, fragment):
                    heritage.Installation('fixture')
        bad_pull = self.pull_receipt()
        heritage.save(site.path, {**base, 'release': bad_pull})
        with patch.object(heritage.pulled_images, 'validate', side_effect=SystemExit('bad saved pull')) as validate:
            with self.assertRaisesRegex(SystemExit, 'bad saved pull'):
                heritage.Installation('fixture')
        validate.assert_called_once_with(bad_pull)
        heritage.save(site.path, base)
        text = site.path.read_text()
        duplicate = text.replace('"project":', '"project": "duplicate", "project":', 1)
        self.assertNotEqual(text, duplicate)
        site.path.write_text(duplicate)
        with self.assertRaisesRegex(SystemExit, 'duplicate'):
            heritage.Installation('fixture')

    def test_pull_compose_uses_prebuilt_overlay_and_validated_references(self):
        receipt = self.pull_receipt()
        refs = {part: f'ghcr.io/qbattersby/heritage-{part}@sha256:' + 'b' * 64
                for part in heritage.images.COMPONENTS}
        with patch.object(heritage.pulled_images, 'validate', return_value={'tag': 'v1.2.3'}) as validate, \
                patch.object(heritage.pulled_images, 'references', return_value=refs) as references:
            self.site.create(OPTIONS, receipt)
            site = heritage.Installation('fixture')
            validate.reset_mock()
            references.reset_mock()
            with patch.dict(heritage.os.environ, {'HERITAGE_IMAGE_DB': 'evil', 'COMPOSE_PROJECT_NAME': 'evil'}):
                with patch.object(heritage.sp, 'run') as run:
                    site.compose('ps')
            cmd = run.call_args.args[0]
            env = run.call_args.kwargs['env']
        self.assertEqual(cmd[:4], ['docker', 'compose', '--env-file', heritage.os.devnull])
        self.assertEqual([cmd[i + 1] for i, item in enumerate(cmd) if item == '-f'],
                         ['compose.yaml', 'deploy/loopback.yaml', 'deploy/prebuilt.yaml'])
        validate.assert_not_called()
        references.assert_called_once_with(receipt)
        for part, ref in refs.items():
            self.assertEqual(env[f'HERITAGE_IMAGE_{part.upper()}'], ref)
        self.assertEqual(env['HERITAGE_BUILD'], receipt['version'][:20])
        self.assertEqual(env['HERITAGE_SOURCE'], receipt['version'])
        self.assertEqual(env['HERITAGE_ORIGIN'], OPTIONS['origin'])
        self.assertNotIn('evil', env.values())
        built = heritage.Installation('built')
        built.create(OPTIONS, RECEIPT)
        with patch.object(heritage.sp, 'run') as run:
            built.compose('ps')
        cmd = run.call_args.args[0]
        env = run.call_args.kwargs['env']
        self.assertNotIn('deploy/prebuilt.yaml', cmd)
        self.assertFalse(any(key.startswith('HERITAGE_IMAGE_') for key in env))
        self.assertEqual(env['HERITAGE_BUILD'], RECEIPT['version'][:20])

    def test_status_shows_pull_mode_source_and_tag(self):
        receipt = self.pull_receipt()
        with patch.object(heritage.pulled_images, 'validate', return_value={'tag': 'v9.8.7'}) as validate:
            self.site.create(OPTIONS, receipt)
            site = heritage.Installation('fixture')
            site.running = Mock(return_value=SERVICES)
            site.ready = Mock(return_value=dict(setupRequired=False, passkeysEnabled=True, invitationsEnabled=True))
            with redirect_stdout(io.StringIO()) as output:
                self.assertTrue(site.status())
        text = output.getvalue()
        self.assertIn('pull', text)
        self.assertIn(receipt['version'][:20], text)
        self.assertIn('v9.8.7', text)
        validate.assert_called_with(receipt)

    def test_check_pull_plans_without_builder_and_build_rejects_lock_options(self):
        lock, data, digest = self.lock_file()
        files = {'fixture': b'fixture'}
        with patch.object(heritage, 'snapshot', return_value=files), \
                patch.object(heritage, 'source', return_value=SOURCE), \
                patch.object(heritage.images, 'builder') as builder, \
                patch.object(heritage.pulled_images, 'plan', return_value={'mode': 'pull'}) as plan:
            self.invoke('check', '--images', 'pull', '--image-lock', str(lock), '--lock-sha256', digest)
            plan.assert_called_once_with(data, digest, sha256(SOURCE).hexdigest())
            builder.assert_not_called()
            with self.assertRaisesRegex(SystemExit, 'requires both'):
                self.invoke('check', '--images', 'pull', '--image-lock', str(lock))
            with self.assertRaisesRegex(SystemExit, 'require --images pull'):
                self.invoke('check', '--image-lock', str(lock), '--lock-sha256', digest)
            with self.assertRaisesRegex(SystemExit, 'require --images pull'):
                self.invoke('check', '--images', 'build', '--image-lock', str(lock), '--lock-sha256', digest)
            self.invoke('check')
            builder.assert_called_once_with()

    def test_new_pull_start_acquires_and_existing_start_rejects_selection(self):
        lock, data, digest = self.lock_file()
        receipt = self.pull_receipt()
        files = {'fixture': b'fixture'}
        plan = {'mode': 'pull', 'version': receipt['version'], 'platform': 'linux/amd64',
                'lock': data.decode(), 'lock_sha256': digest, 'images': {}}
        with patch.object(heritage, 'snapshot', return_value=files), \
                patch.object(heritage, 'source', return_value=SOURCE), \
                patch.object(heritage, 'preflight'), \
                patch.object(heritage.images, 'builder') as builder, \
                patch.object(heritage.pulled_images, 'plan', return_value=plan) as planned, \
                patch.object(heritage.pulled_images, 'acquire', return_value=receipt) as acquire, \
                patch.object(heritage.pulled_images, 'verify') as verify, \
                patch.object(heritage.pulled_images, 'validate', return_value={'tag': 'v1.2.3'}), \
                patch.object(heritage.Installation, 'up') as up:
            self.invoke('start', '--instance', 'fixture', '--images', 'pull',
                        '--image-lock', str(lock), '--lock-sha256', digest)
            self.assertEqual(heritage.Installation('fixture').cfg['release'], receipt)
        planned.assert_called_once_with(data, digest, sha256(SOURCE).hexdigest())
        acquire.assert_called_once_with(plan)
        verify.assert_called()
        builder.assert_not_called()
        up.assert_called_once_with()

    def test_existing_start_rejects_selection_and_never_pulls(self):
        self.create_site()
        lock, _, digest = self.lock_file()
        with patch.object(heritage.pulled_images, 'acquire') as acquire:
            with self.assertRaisesRegex(SystemExit, 'only for a new installation'):
                self.invoke('start', '--instance', 'fixture', '--images', 'build')
            with self.assertRaisesRegex(SystemExit, 'only for a new installation'):
                self.invoke('start', '--instance', 'fixture', '--images', 'pull',
                            '--image-lock', str(lock), '--lock-sha256', digest)
            acquire.assert_not_called()

    def test_existing_pull_start_never_acquires(self):
        receipt = self.pull_receipt()
        with patch.object(heritage.pulled_images, 'validate', return_value={'tag': 'v1.2.3'}):
            self.site.create(OPTIONS, receipt)
            with patch.object(heritage.pulled_images, 'acquire') as acquire, \
                    patch.object(heritage.pulled_images, 'verify') as verify, \
                    patch.object(heritage.Installation, 'up') as up:
                self.invoke('start', '--instance', 'fixture')
        acquire.assert_not_called()
        verify.assert_called()
        up.assert_called_once_with()

    def test_upgrade_inherits_pull_mode_and_requires_lock_pair(self):
        receipt = self.pull_receipt()
        with patch.object(heritage.pulled_images, 'validate', return_value={'tag': 'v1.2.3'}):
            self.site.create(OPTIONS, receipt)
            site = heritage.Installation('fixture')
        with patch.object(heritage.pulled_images, 'references',
                          return_value={'db': 'ghcr.io/qbattersby/heritage-db@sha256:' + 'a' * 64}):
            with self.assertRaisesRegex(SystemExit, 'requires both'):
                heritage.upgrade(site, SimpleNamespace(images=None, image_lock=None, lock_sha256=None))

    def test_upgrade_build_to_pull_same_source_saves_previous_then_switches(self):
        site = self.create_site()
        old = site.cfg['release']
        lock, data, digest = self.lock_file()
        receipt = self.pull_receipt()
        files = {'fixture': b'fixture'}
        published = self.root / 'backup.tar'
        events = []

        def backup(target, *, handoff):
            self.assertIs(target, site)
            handoff(published)
            return published

        def save_previous(path, saved):
            self.assertEqual(site.cfg['release'], old)
            events.append((path, saved))

        with patch.object(heritage, 'snapshot', return_value=files), \
                patch.object(heritage, 'source', return_value=SOURCE), \
                patch.object(heritage.pulled_images, 'plan', return_value={'mode': 'pull'}) as plan, \
                patch.object(heritage.pulled_images, 'acquire', return_value=receipt), \
                patch.object(heritage.pulled_images, 'references',
                             return_value={'db': 'ghcr.io/qbattersby/heritage-db@sha256:' + 'a' * 64}), \
                patch.object(heritage, 'verify_images') as verify_images, \
                patch.object(archives, 'backup', side_effect=backup), \
                patch.object(heritage.previous_release, 'save_previous', side_effect=save_previous) as save, \
                patch.object(site, 'up') as up:
            heritage.upgrade(site, SimpleNamespace(images='pull', image_lock=lock, lock_sha256=digest))
        plan.assert_called_once_with(data, digest, sha256(SOURCE).hexdigest())
        verify_images.assert_any_call(old)
        verify_images.assert_any_call(receipt)
        save.assert_called_once_with(published, old)
        self.assertEqual(events, [(published, old)])
        up.assert_called_once_with()
        self.assertEqual(json.loads(site.path.read_text())['release'], receipt)

    def test_upgrade_pull_to_build_same_source_builds_and_switches(self):
        old = self.pull_receipt()
        with patch.object(heritage.pulled_images, 'validate', return_value={'tag': 'v1.2.3'}):
            self.site.create(OPTIONS, old)
            site = heritage.Installation('fixture')
        built = dict(RECEIPT)
        files = {'fixture': b'fixture'}
        published = self.root / 'backup.tar'

        def backup(target, *, handoff):
            handoff(published)
            return published

        with patch.object(heritage, 'snapshot', return_value=files), \
                patch.object(heritage, 'source', return_value=SOURCE), \
                patch.object(heritage.pulled_images, 'validate', return_value={'tag': 'v1.2.3'}), \
                patch.object(heritage.pulled_images, 'references',
                             return_value={'db': 'ghcr.io/qbattersby/heritage-db@sha256:' + 'a' * 64}), \
                patch.object(heritage.images, 'build', return_value=built) as build, \
                patch.object(heritage, 'verify_images'), \
                patch.object(archives, 'backup', side_effect=backup), \
                patch.object(heritage.previous_release, 'save_previous') as save, \
                patch.object(site, 'up') as up:
            heritage.upgrade(site, SimpleNamespace(images='build', image_lock=None, lock_sha256=None))
        build.assert_called_once_with(files, SOURCE)
        save.assert_called_once_with(published, old)
        up.assert_called_once_with()
        self.assertEqual(json.loads(site.path.read_text())['release'], built)

    def test_upgrade_preserves_unchanged_build_rebuild_token(self):
        old = {**RECEIPT, 'rebuild': 'a' * 32}
        self.site.create(OPTIONS, old)
        site = heritage.Installation('fixture')
        with patch.object(heritage, 'snapshot', return_value={'fixture': b'fixture'}), \
                patch.object(heritage, 'source', return_value=SOURCE), \
                patch.object(heritage.images, 'build') as build, \
                patch.object(heritage, 'verify_images') as verify, \
                patch.object(archives, 'backup') as backup, \
                patch.object(site, 'up') as up, \
                redirect_stdout(io.StringIO()) as output:
            heritage.upgrade(site, SimpleNamespace(images=None, image_lock=None, lock_sha256=None))
        build.assert_not_called()
        backup.assert_not_called()
        up.assert_not_called()
        verify.assert_called_with(old)
        self.assertEqual(site.cfg['release'], old)
        self.assertIn('Already on this release', output.getvalue())

    def test_restore_previous_receipt_is_exclusive_and_verifies_exact_images(self):
        archive = self.root / 'restore.tar'
        archive.write_bytes(b'backup')
        receipt = dict(RECEIPT)
        digest = 'b' * 64
        with patch.object(heritage, 'preflight'):
            with self.assertRaisesRegex(SystemExit, 'both --previous-receipt'):
                self.invoke('restore', str(archive), '--instance', 'fixture',
                            '--previous-receipt', str(archive))
            with self.assertRaisesRegex(SystemExit, 'both --previous-receipt'):
                self.invoke('restore', str(archive), '--instance', 'fixture',
                            '--receipt-sha256', digest)
            with self.assertRaisesRegex(SystemExit, 'cannot be combined'):
                self.invoke('restore', str(archive), '--instance', 'fixture',
                            '--previous-receipt', str(archive), '--receipt-sha256', digest,
                            '--images', 'build')
        captured = {}

        def fake_restore(site, config, path, callback, *, exact_source=None):
            captured.update(site=site, config=config, path=path, exact_source=exact_source)
            self.assertEqual(callback(), receipt)
            captured['verified'] = True

        with patch.object(heritage.previous_release, 'load', return_value=receipt) as load, \
                patch.object(heritage, 'verify_images') as verify, \
                patch.object(heritage, 'preflight'), \
                patch.object(archives, 'restore', side_effect=fake_restore):
            self.invoke('restore', str(archive), '--instance', 'fixture',
                        '--previous-receipt', str(archive), '--receipt-sha256', digest)
        load.assert_called_once_with(archive, digest)
        verify.assert_called_once_with(receipt)
        self.assertEqual(captured['exact_source'], receipt['version'])
        self.assertEqual(captured['config'], OPTIONS)
        self.assertTrue(captured['verified'])

    def test_normal_restore_supplies_zero_argument_build_and_pull_closures(self):
        archive = self.root / 'restore.tar'
        archive.write_bytes(b'backup')
        build_results = []

        def restore_build(site, config, path, callback, *, exact_source=None):
            self.assertIsNone(exact_source)
            build_results.append(callback())

        with patch.object(heritage, 'release', return_value=RECEIPT) as release, \
                patch.object(heritage, 'preflight'), \
                patch.object(archives, 'restore', side_effect=restore_build):
            self.invoke('restore', str(archive), '--instance', 'fixture')
        release.assert_called_once_with()
        self.assertEqual(build_results, [RECEIPT])

        lock, data, digest = self.lock_file()
        pull = self.pull_receipt()
        plan = {'mode': 'pull', 'version': pull['version'], 'platform': 'linux/amd64',
                'lock': data.decode(), 'lock_sha256': digest, 'images': {}}
        pull_results = []

        def restore_pull(site, config, path, callback, *, exact_source=None):
            self.assertIsNone(exact_source)
            pull_results.append(callback())

        with patch.object(heritage, 'snapshot', return_value={'fixture': b'fixture'}), \
                patch.object(heritage, 'source', return_value=SOURCE), \
                patch.object(heritage.pulled_images, 'plan', return_value=plan) as planned, \
                patch.object(heritage.pulled_images, 'acquire', return_value=pull) as acquire, \
                patch.object(heritage.pulled_images, 'verify') as verify, \
                patch.object(heritage, 'preflight'), \
                patch.object(archives, 'restore', side_effect=restore_pull):
            self.invoke('restore', str(archive), '--instance', 'fixture', '--images', 'pull',
                        '--image-lock', str(lock), '--lock-sha256', digest)
        planned.assert_called_once_with(data, digest, sha256(SOURCE).hexdigest())
        acquire.assert_called_once_with(plan)
        verify.assert_called_once_with(pull)
        self.assertEqual(pull_results, [pull])

    def test_rebuild_rejects_pull_and_repull_guards_use_only_saved_ids(self):
        pull = self.pull_receipt()
        files = {'fixture': b'fixture'}
        with patch.object(heritage.pulled_images, 'validate', return_value={'tag': 'v1.2.3'}):
            self.site.create(OPTIONS, pull)
            site = heritage.Installation('fixture')
        self.run_docker.reset_mock()
        with self.assertRaisesRegex(SystemExit, 'repull.*restore.*upgrade --images build'):
            site.rebuild()
        self.run_docker.assert_not_called()
        built = heritage.Installation('built')
        built.create(OPTIONS, RECEIPT)
        with self.assertRaisesRegex(SystemExit, 'locally built images'):
            built.repull()
        with patch.object(heritage, 'snapshot', return_value=files), \
                patch.object(heritage, 'source', return_value=SOURCE), \
                patch.object(heritage.pulled_images, 'acquire') as acquire:
            self.docker.engine = 'other'
            with self.assertRaisesRegex(SystemExit, 'different Docker engine'):
                site.repull()
            self.docker.engine = 'fixture-engine'
            self.docker.active[f"label={heritage.PROJECT_LABEL}={site.cfg['project']}"] = 'abc'
            with self.assertRaisesRegex(SystemExit, 'Stop this installation'):
                site.repull()
            self.docker.active = {'volume=' + site.volume_name('media'): 'abc'}
            with self.assertRaisesRegex(SystemExit, 'using the media volume'):
                site.repull()
            self.docker.active.clear()
            with patch.object(heritage, 'source', return_value=b'unrelated'):
                with self.assertRaisesRegex(SystemExit, 'Source does not match'):
                    site.repull()
            acquire.assert_not_called()
        changed = {**pull, 'images': {**pull['images'], 'db': 'sha256:' + '0' * 64}}
        with patch.object(heritage, 'snapshot', return_value=files), \
                patch.object(heritage, 'source', return_value=SOURCE), \
                patch.object(heritage.pulled_images, 'validate', return_value={'tag': 'v1.2.3'}), \
                patch.object(heritage.pulled_images, 'acquire', return_value=changed), \
                patch.object(heritage.pulled_images, 'verify') as verify, \
                redirect_stdout(io.StringIO()):
            with self.assertRaisesRegex(SystemExit, 'Unexpected repull receipt'):
                site.repull()
            verify.assert_not_called()
        with patch.object(heritage, 'snapshot', return_value=files), \
                patch.object(heritage, 'source', return_value=SOURCE), \
                patch.object(heritage.pulled_images, 'validate', return_value={'tag': 'v1.2.3'}), \
                patch.object(heritage.pulled_images, 'acquire', return_value=pull) as acquire, \
                patch.object(heritage.pulled_images, 'verify') as verify, \
                redirect_stdout(io.StringIO()) as output:
            site.repull()
        acquire.assert_called_once_with(pull)
        verify.assert_called_once_with(pull)
        self.assertIn('Verified pulled images', output.getvalue())

    def test_upgrade_treats_semantically_equal_pull_locks_as_unchanged(self):
        lock = test_image_lock.make_lock()
        lock['archive']['sha256'] = RECEIPT['version']
        pretty = json.dumps(lock, indent=2).encode()
        reordered = {key: lock[key] for key in reversed(list(lock))}
        compact = json.dumps(reordered, separators=(',', ':')).encode()
        self.assertNotEqual(pretty, compact)
        self.assertNotEqual(sha256(pretty).hexdigest(), sha256(compact).hexdigest())
        old = self.pull_receipt()
        old.update(lock=pretty.decode(), lock_sha256=sha256(pretty).hexdigest())
        new = {**old, 'lock': compact.decode(), 'lock_sha256': sha256(compact).hexdigest()}
        compact_path = self.root / 'compact.lock'
        compact_path.write_bytes(compact)
        site = heritage.Installation('semantic')
        site.create(OPTIONS, old)
        site = heritage.Installation('semantic')
        files = {'fixture': b'fixture'}
        with patch.object(heritage, 'snapshot', return_value=files), \
                patch.object(heritage, 'source', return_value=SOURCE), \
                patch.object(heritage.pulled_images, 'plan', return_value={'mode': 'pull'}), \
                patch.object(heritage.pulled_images, 'acquire', return_value=new), \
                patch.object(heritage, 'verify_images'), \
                patch.object(archives, 'backup') as backup, \
                redirect_stdout(io.StringIO()) as output:
            heritage.upgrade(site, SimpleNamespace(images=None, image_lock=compact_path,
                                                   lock_sha256=sha256(compact).hexdigest()))
        backup.assert_not_called()
        self.assertEqual(site.cfg['release'], old)
        self.assertIn('Already on this release', output.getvalue())
        changed = json.loads(json.dumps(lock))
        changed['images']['db']['platforms']['linux/amd64']['manifest'] = 'sha256:' + 'c' * 64
        changed_bytes = json.dumps(changed, indent=2).encode()
        changed_path = self.root / 'changed.lock'
        changed_path.write_bytes(changed_bytes)
        changed_receipt = {**old, 'lock': changed_bytes.decode(),
                           'lock_sha256': sha256(changed_bytes).hexdigest()}
        published = self.root / 'backup.tar'

        def backup_fake(target, *, handoff):
            handoff(published)
            return published

        with patch.object(heritage, 'snapshot', return_value=files), \
                patch.object(heritage, 'source', return_value=SOURCE), \
                patch.object(heritage.pulled_images, 'plan', return_value={'mode': 'pull'}), \
                patch.object(heritage.pulled_images, 'acquire', return_value=changed_receipt), \
                patch.object(heritage, 'verify_images'), \
                patch.object(archives, 'backup', side_effect=backup_fake) as backup, \
                patch.object(heritage.previous_release, 'save_previous') as save, \
                patch.object(site, 'up') as up:
            heritage.upgrade(site, SimpleNamespace(images=None, image_lock=changed_path,
                                                   lock_sha256=sha256(changed_bytes).hexdigest()))
        backup.assert_called_once()
        save.assert_called_once_with(published, old)
        up.assert_called_once_with()
        self.assertEqual(site.cfg['release'], changed_receipt)
        self.assertEqual(json.loads(site.path.read_text())['release'], changed_receipt)

    def test_create_refuses_changed_engine_without_any_mutation(self):
        site = heritage.Installation('guard')
        site.expected_engine = site.engine_id()
        self.docker.engine = 'changed-engine'
        with self.assertRaisesRegex(SystemExit, 'engine changed'):
            site.create(OPTIONS, RECEIPT)
        self.assertFalse(site.folder.exists())
        self.assertFalse(site.path.exists())
        self.assertEqual(self.docker.volumes, {})
        self.docker.engine = 'fixture-engine'
        site = heritage.Installation('during')
        site.expected_engine = site.engine_id()
        original = self.docker

        def drifting(*args):
            value = original(*args)
            if args[:2] == ('volume', 'ls'):
                original.engine = 'changed-engine'
            return value

        with patch.object(heritage.images, 'docker', side_effect=drifting):
            with self.assertRaisesRegex(SystemExit, 'engine changed'):
                site.create(OPTIONS, RECEIPT)
        self.assertFalse(site.folder.exists())
        self.assertFalse(site.path.exists())
        self.assertEqual(original.volumes, {})

    def test_configure_handoff_accepts_backup_path_and_updates_settings(self):
        self.create_site()
        published = self.root / 'backup.tar'
        seen = []

        def backup(target, *, handoff):
            seen.append(target.name)
            handoff(published)
            return published

        with patch.object(heritage, 'verify_images'), \
                patch.object(heritage.Installation, 'sql') as sql, \
                patch.object(heritage.Installation, 'up') as up, \
                patch.object(archives, 'backup', side_effect=backup):
            self.invoke('configure', '--instance', 'fixture', '--invites', 'off')
        self.assertEqual(seen, ['fixture'])
        sql.assert_called_once_with('TRUNCATE "Session", "PasskeyChallenge", "Invitation"')
        up.assert_called_once_with()
        saved = json.loads((self.root / 'state' / 'fixture' / 'settings.json').read_text())
        self.assertEqual(saved['settings']['invites'], 'off')
        self.assertEqual(saved['settings']['passkeys'], 'on')

    def test_configure_handoff_rechecks_settings_before_revocation(self):
        site = self.create_site()
        published = self.root / 'backup.tar'

        def backup(target, *, handoff):
            heritage.save(site.path, {**site.cfg, 'settings': {**site.cfg['settings'], 'passkeys': 'off'}})
            handoff(published)
            return published

        with patch.object(heritage, 'verify_images'), \
                patch.object(heritage.Installation, 'sql') as sql, \
                patch.object(heritage.Installation, 'up') as up, \
                patch.object(archives, 'backup', side_effect=backup), \
                redirect_stdout(io.StringIO()):
            with self.assertRaisesRegex(SystemExit, 'Settings changed'):
                self.invoke('configure', '--instance', 'fixture', '--invites', 'off')
        sql.assert_not_called()
        up.assert_not_called()
        saved = json.loads((self.root / 'state' / 'fixture' / 'settings.json').read_text())
        self.assertEqual(saved['settings']['passkeys'], 'off')
        self.assertEqual(saved['settings']['invites'], 'on')

    def test_upgrade_rechecks_storage_settings_source_and_exact_images(self):
        lock, _, digest = self.lock_file()
        files = {'fixture': b'fixture'}
        published = self.root / 'backup.tar'
        receipt = self.pull_receipt()
        cases = (
            (False, 'engine', None, 'different Docker engine'),
            (False, 'settings', None, 'Settings changed'),
            (False, 'source', None, 'Source changed'),
            (False, 'old image', 2, 'image replaced'),
            (False, 'new image', 3, 'image replaced'),
            (True, 'engine', None, 'different Docker engine'),
            (True, 'settings', None, 'Settings changed'),
            (True, 'source', None, 'Source changed'),
            (True, 'old image', 4, 'image replaced'),
            (True, 'new image', 5, 'image replaced'),
        )
        for index, (during_handoff, kind, fail_at, fragment) in enumerate(cases):
            with self.subTest(phase='handoff' if during_handoff else 'before', kind=kind):
                self.docker.engine = 'fixture-engine'
                site = heritage.Installation(f'upgrade-{index}')
                site.create(OPTIONS, RECEIPT)
                site = heritage.Installation(f'upgrade-{index}')
                current_files = [files]
                calls = []

                def mutate():
                    if kind == 'engine':
                        self.docker.engine = 'other'
                    elif kind == 'settings':
                        heritage.save(site.path, {**site.cfg, 'settings': {**site.cfg['settings'], 'invites': 'off'}})
                    elif kind == 'source':
                        current_files[0] = {'fixture': b'changed'}

                def acquire_value(_selection):
                    if not during_handoff:
                        mutate()
                    return receipt

                def backup(_target, *, handoff):
                    if during_handoff:
                        mutate()
                        handoff(published)
                    return published

                def verify_value(saved):
                    calls.append(saved)
                    if fail_at is not None and len(calls) == fail_at:
                        raise SystemExit('image replaced')

                with patch.object(heritage, 'snapshot', side_effect=lambda: current_files[0]), \
                        patch.object(heritage, 'source', return_value=SOURCE), \
                        patch.object(heritage.pulled_images, 'plan', return_value={'mode': 'pull'}), \
                        patch.object(heritage.pulled_images, 'acquire', side_effect=acquire_value), \
                        patch.object(heritage.pulled_images, 'references',
                                     return_value={'db': 'ghcr.io/qbattersby/heritage-db@sha256:' + 'a' * 64}), \
                        patch.object(heritage, 'verify_images', side_effect=verify_value), \
                        patch.object(archives, 'backup', side_effect=backup) as backup_mock, \
                        patch.object(heritage.previous_release, 'save_previous') as save, \
                        patch.object(site, 'up') as up:
                    with self.assertRaisesRegex(SystemExit, fragment):
                        heritage.upgrade(site, SimpleNamespace(images='pull', image_lock=lock, lock_sha256=digest))
                if during_handoff:
                    backup_mock.assert_called_once()
                else:
                    backup_mock.assert_not_called()
                save.assert_not_called()
                up.assert_not_called()
                self.assertEqual(json.loads(site.path.read_text())['release'], RECEIPT)
                if fail_at is not None:
                    self.assertGreaterEqual(len(calls), fail_at)

    def test_migrate_database_build_uses_fresh_target_and_preverifies_images(self):
        site = self.prepare_migration_source()
        before = site.cfg
        new = self.new_receipt()
        self.assertNotEqual(new['images']['db'], before['release']['images']['db'])
        calls = []

        def migrate(source, target, receipt):
            calls.append((source, target, receipt))
            self.assertIs(source, site)
            self.assertIsInstance(target, heritage.Installation)
            self.assertEqual(target.name, 'migrated')
            self.assertIsNone(target.cfg)
            self.assertFalse(target.folder.exists())
            self.assertEqual(target.expected_engine, 'fixture-engine')

        with patch.object(heritage, 'snapshot', return_value=NEW_FILES), \
                patch.object(heritage, 'source', return_value=NEW_SOURCE), \
                patch.object(heritage.images, 'build', return_value=new) as build, \
                patch.object(heritage, 'verify_images') as verify_images, \
                patch.object(archives, 'migrate_database', create=True, side_effect=migrate) as migrate_mock:
            heritage.migrate_database(site, SimpleNamespace(to='migrated', images=None,
                                                            image_lock=None, lock_sha256=None))
        build.assert_called_once_with(NEW_FILES, NEW_SOURCE)
        migrate_mock.assert_called_once()
        self.assertEqual(calls, [(site, calls[0][1], new)])
        verify_images.assert_any_call(before['release'])
        verify_images.assert_any_call(new)
        self.assertEqual(json.loads(site.path.read_text()), before)
        self.assertEqual(len(self.docker.volumes), 3)
        self.assertFalse((self.root / 'state' / 'migrated').exists())

    def test_migrate_database_pull_is_explicit_and_default_build_ignores_source_mode(self):
        site = self.prepare_migration_source()
        new = self.new_pull_receipt()
        lock, _, digest = self.lock_file()
        args = SimpleNamespace(to='migrated', images='pull', image_lock=lock, lock_sha256=digest)
        with patch.object(heritage, 'snapshot', return_value=NEW_FILES), \
                patch.object(heritage, 'source', return_value=NEW_SOURCE), \
                patch.object(heritage, 'pull_images', return_value=new) as pull_images, \
                patch.object(heritage.images, 'build') as build, \
                patch.object(heritage, 'verify_images'), \
                patch.object(archives, 'migrate_database', create=True) as migrate:
            heritage.migrate_database(site, args)
        pull_images.assert_called_once_with(NEW_SOURCE, lock, digest)
        build.assert_not_called()
        migrate.assert_called_once()
        self.assertIs(migrate.call_args.args[2], new)

        lock_doc = test_image_lock.make_lock()
        lock_doc['archive']['sha256'] = before_version = site.cfg['release']['version']
        data = test_image_lock.encode(lock_doc)
        old_pull = {
            'mode': 'pull', 'version': before_version, 'platform': 'linux/amd64',
            'lock': data.decode('utf-8'), 'lock_sha256': sha256(data).hexdigest(),
            'images': {part: 'sha256:' + sha256(('old-pull-' + part).encode()).hexdigest()
                       for part in heritage.images.COMPONENTS},
        }
        site = self.prepare_migration_source(name='pullsource', receipt=old_pull)
        self.docker.container_images['db-container'] = old_pull['images']['db']
        new_build = self.new_receipt()
        with patch.object(heritage, 'snapshot', return_value=NEW_FILES), \
                patch.object(heritage, 'source', return_value=NEW_SOURCE), \
                patch.object(heritage, 'pull_images') as pull_images, \
                patch.object(heritage.images, 'build', return_value=new_build) as build, \
                patch.object(heritage, 'verify_images'), \
                patch.object(archives, 'migrate_database', create=True) as migrate:
            heritage.migrate_database(site, SimpleNamespace(to='migrated-pull', images=None,
                                                            image_lock=None, lock_sha256=None))
        pull_images.assert_not_called()
        build.assert_called_once_with(NEW_FILES, NEW_SOURCE)
        migrate.assert_called_once()

    def test_migrate_database_requires_fresh_target(self):
        site = self.prepare_migration_source()
        (self.root / 'state' / 'taken').mkdir(mode=0o700)
        with patch.object(heritage.images, 'build') as build, \
                patch.object(heritage, 'pull_images') as pull, \
                patch.object(archives, 'migrate_database', create=True) as migrate:
            for target in ('taken', 'fixture'):
                with self.subTest(target=target):
                    with self.assertRaisesRegex(SystemExit, 'fresh --to'):
                        heritage.migrate_database(site, SimpleNamespace(
                            to=target, images=None, image_lock=None, lock_sha256=None))
        build.assert_not_called()
        pull.assert_not_called()
        migrate.assert_not_called()

    def test_migrate_database_requires_verified_live_legacy_runtime(self):
        cases = (
            ('alpine', 'debian fixture', False, 'already uses the current database runtime'),
            ('REAL', '', False, 'Could not verify'),
            ('REAL', 'NAME="Unknown"\nID=unknown\n', False, 'Unrecognized database runtime'),
            ('REAL', '', True, 'Could not verify'),
        )
        for index, (live, output, fail, fragment) in enumerate(cases):
            with self.subTest(index=index):
                site = self.prepare_migration_source(os_output=output, live=live,
                                                     name=f'runtime-case-{index}')
                if fail:
                    fallback = site.compose.side_effect

                    def compose(*args, _fallback=fallback, **kwargs):
                        if args[:4] == ('exec', '-T', 'db', 'cat'):
                            raise sp.CalledProcessError(1, args)
                        return _fallback(*args, **kwargs)

                    site.compose = Mock(side_effect=compose)
                with patch.object(heritage, 'snapshot') as snapshot, \
                        patch.object(heritage, 'source') as source, \
                        patch.object(heritage.images, 'build') as build, \
                        patch.object(heritage, 'pull_images') as pull, \
                        patch.object(heritage, 'verify_images'), \
                        patch.object(archives, 'migrate_database', create=True) as migrate:
                    with self.assertRaisesRegex(SystemExit, fragment):
                        heritage.migrate_database(site, SimpleNamespace(
                            to='migrated', images=None, image_lock=None, lock_sha256=None))
                snapshot.assert_not_called()
                source.assert_not_called()
                build.assert_not_called()
                pull.assert_not_called()
                migrate.assert_not_called()

    def test_migrate_database_requires_healthy_matching_source(self):
        site = self.prepare_migration_source()
        args = SimpleNamespace(to='migrated', images=None, image_lock=None, lock_sha256=None)
        self.docker.container_images['db-container'] = 'sha256:' + 'f' * 64
        with patch.object(heritage, 'snapshot') as snapshot, \
                patch.object(heritage.images, 'build') as build, \
                patch.object(heritage, 'verify_images'), \
                patch.object(archives, 'migrate_database', create=True) as migrate:
            with self.assertRaisesRegex(SystemExit, 'does not match the saved image receipt'):
                heritage.migrate_database(site, args)
        snapshot.assert_not_called()
        build.assert_not_called()
        migrate.assert_not_called()
        self.docker.container_images['db-container'] = site.cfg['release']['images']['db']
        checks = (
            (lambda target: setattr(target, 'running', Mock(return_value={'api', 'app', 'db'})),
             'Start this installation'),
            (lambda target: setattr(target, 'ready', Mock(side_effect=sp.CalledProcessError(1, ['ready']))),
             'not healthy'),
            (lambda target: setattr(target, 'ready', Mock(return_value=None)), 'not healthy'),
            (lambda target: setattr(target, 'sql', Mock(return_value='')), 'database is not healthy'),
        )
        for index, (mutate, fragment) in enumerate(checks):
            with self.subTest(index=index):
                fresh = self.prepare_migration_source(name=f'health-{index}')
                fresh.running = Mock(return_value=SERVICES)
                fresh.ready = Mock(return_value=dict(setupRequired=False))
                fresh.sql = Mock(return_value='1')
                mutate(fresh)
                with patch.object(heritage, 'snapshot') as snapshot, \
                        patch.object(heritage.images, 'build') as build, \
                        patch.object(heritage, 'verify_images'), \
                        patch.object(archives, 'migrate_database', create=True) as migrate:
                    with self.assertRaisesRegex(SystemExit, fragment):
                        heritage.migrate_database(fresh, SimpleNamespace(
                            to='migrated', images=None, image_lock=None, lock_sha256=None))
                snapshot.assert_not_called()
                build.assert_not_called()
                migrate.assert_not_called()
        with patch.object(heritage, 'verify_images', side_effect=SystemExit('missing or different')), \
                patch.object(heritage, 'snapshot') as snapshot, \
                patch.object(heritage.images, 'build') as build, \
                patch.object(archives, 'migrate_database', create=True) as migrate:
            with self.assertRaisesRegex(SystemExit, 'missing or different'):
                heritage.migrate_database(site, args)
        snapshot.assert_not_called()
        build.assert_not_called()
        migrate.assert_not_called()

    def test_migrate_database_rejects_bad_destination_runtime_or_unchanged_db_image(self):
        site = self.prepare_migration_source()
        args = SimpleNamespace(to='migrated', images=None, image_lock=None, lock_sha256=None)
        new = self.new_receipt()
        tag = heritage.images.tag('db', new['version'], new.get('rebuild', ''))
        for labels in ({}, {heritage.DATABASE_RUNTIME_LABEL: 'legacy'}, None):
            with self.subTest(labels=labels):
                if labels is None:
                    self.image_labels.pop(tag, None)
                    replacement = {**new, 'images': {**new['images'],
                                                     'db': site.cfg['release']['images']['db']}}
                    fragment = 'does not change the database runtime'
                else:
                    self.image_labels[tag] = labels
                    replacement = new
                    fragment = 'database image is not the verified'
                with patch.object(heritage, 'snapshot', return_value=NEW_FILES), \
                        patch.object(heritage, 'source', return_value=NEW_SOURCE), \
                        patch.object(heritage.images, 'build', return_value=replacement), \
                        patch.object(heritage, 'verify_images'), \
                        patch.object(archives, 'migrate_database', create=True) as migrate:
                    with self.assertRaisesRegex(SystemExit, fragment):
                        heritage.migrate_database(site, args)
                migrate.assert_not_called()
                self.assertFalse((self.root / 'state' / 'migrated').exists())
        self.assertEqual(json.loads(site.path.read_text()), site.cfg)

    def test_migrate_database_rejects_missing_or_mismatching_locks(self):
        site = self.prepare_migration_source()
        lock, _, _ = self.lock_file()
        with patch.object(heritage, 'snapshot', return_value=NEW_FILES), \
                patch.object(heritage, 'source', return_value=NEW_SOURCE), \
                patch.object(heritage, 'verify_images'), \
                patch.object(heritage.images, 'build') as build, \
                patch.object(archives, 'migrate_database', create=True) as migrate:
            with self.assertRaisesRegex(SystemExit, 'SHA-256'):
                heritage.migrate_database(site, SimpleNamespace(
                    to='migrated', images='pull', image_lock=lock, lock_sha256='0' * 64))
            with self.assertRaisesRegex(SystemExit, 'requires both'):
                heritage.migrate_database(site, SimpleNamespace(
                    to='migrated', images='pull', image_lock=lock, lock_sha256=None))
        build.assert_not_called()
        migrate.assert_not_called()
        data = test_image_lock.encode(test_image_lock.make_lock())
        other = self.root / 'other.lock'
        other.write_bytes(data)
        with patch.object(heritage, 'snapshot', return_value=NEW_FILES), \
                patch.object(heritage, 'source', return_value=NEW_SOURCE), \
                patch.object(heritage, 'verify_images'), \
                patch.object(heritage.images, 'build') as build, \
                patch.object(archives, 'migrate_database', create=True) as migrate:
            with self.assertRaisesRegex(SystemExit, 'current source'):
                heritage.migrate_database(site, SimpleNamespace(
                    to='migrated', images='pull', image_lock=other,
                    lock_sha256=sha256(data).hexdigest()))
        build.assert_not_called()
        migrate.assert_not_called()

    def test_upgrade_routes_live_legacy_to_migration_before_any_work(self):
        site = self.create_site()
        before = site.cfg
        self.live_runtime = 'debian'
        args = SimpleNamespace(images='pull', image_lock=Path('unused'), lock_sha256='a' * 64)
        with patch.object(heritage, 'snapshot') as snapshot, \
                patch.object(heritage, 'source') as source, \
                patch.object(heritage.images, 'build') as build, \
                patch.object(heritage.pulled_images, 'plan') as plan, \
                patch.object(heritage.pulled_images, 'acquire') as acquire, \
                patch.object(archives, 'backup') as backup, \
                patch.object(site, 'up') as up, redirect_stdout(io.StringIO()):
            with self.assertRaisesRegex(SystemExit, 'migrate-database --instance fixture --to NEW'):
                heritage.upgrade(site, args)
        for untouched in (snapshot, source, build, plan, acquire, backup, up):
            untouched.assert_not_called()
        self.assertEqual(site.cfg, before)
        self.assertEqual(json.loads(site.path.read_text()), before)

    def test_upgrade_requires_live_alpine_os_and_current_runtime_label(self):
        cases = (
            ('REAL', '', None, 'Could not verify'),
            ('REAL', 'ID=debian\n', None, 'migrate-database'),
            ('REAL', 'ID=unknown\n', None, 'Unrecognized database runtime'),
            ('REAL', 'ID=alpine\n', {}, 'current database image is not the verified'),
            ('REAL', 'ID=alpine\n', {heritage.DATABASE_RUNTIME_LABEL: 'other'},
             'current database image is not the verified'),
        )
        for index, (live, output, labels, fragment) in enumerate(cases):
            with self.subTest(index=index):
                name = f'upgrade-runtime-{index}'
                base = heritage.Installation(name)
                base.create(OPTIONS, RECEIPT)
                site = heritage.Installation(name)
                site.compose = Mock(return_value=sp.CompletedProcess([], 0, stdout=output))
                self.live_runtime = live
                tag = heritage.images.tag('db', RECEIPT['version'])
                if labels is None:
                    self.image_labels.pop(tag, None)
                else:
                    self.image_labels[tag] = labels
                with patch.object(heritage, 'snapshot') as snapshot, \
                        patch.object(heritage, 'source') as source, \
                        patch.object(heritage.images, 'build') as build, \
                        patch.object(archives, 'backup') as backup, \
                        patch.object(site, 'up') as up:
                    with self.assertRaisesRegex(SystemExit, fragment):
                        heritage.upgrade(site, SimpleNamespace(images=None, image_lock=None,
                                                               lock_sha256=None))
                snapshot.assert_not_called()
                source.assert_not_called()
                build.assert_not_called()
                backup.assert_not_called()
                up.assert_not_called()

    def test_upgrade_same_runtime_allows_ordinary_verified_switch(self):
        site = self.create_site()
        old = site.cfg['release']
        new = self.new_receipt()
        published = self.root / 'backup.tar'
        published.write_bytes(b'backup')
        self.live_runtime = 'REAL'
        site.compose = Mock(return_value=sp.CompletedProcess([], 0, stdout='ID=alpine\n'))

        def backup(target, *, handoff):
            self.assertIs(target, site)
            handoff(published)
            return published

        with patch.object(heritage, 'snapshot', return_value=NEW_FILES), \
                patch.object(heritage, 'source', return_value=NEW_SOURCE), \
                patch.object(heritage.images, 'build', return_value=new) as build, \
                patch.object(heritage, 'verify_images'), \
                patch.object(archives, 'backup', side_effect=backup) as backup_mock, \
                patch.object(heritage.previous_release, 'save_previous') as save, \
                patch.object(site, 'up') as up:
            heritage.upgrade(site, SimpleNamespace(images=None, image_lock=None, lock_sha256=None))
        build.assert_called_once_with(NEW_FILES, NEW_SOURCE)
        backup_mock.assert_called_once()
        save.assert_called_once_with(published, old)
        up.assert_called_once_with()
        self.assertEqual(site.cfg['release'], new)
        self.assertEqual(site.cfg['settings'], OPTIONS)

    def test_upgrade_rejects_missing_destination_runtime_label_before_backup(self):
        site = self.create_site()
        before = site.cfg
        new = self.new_receipt()
        self.live_runtime = 'alpine'
        self.image_labels[heritage.images.tag('db', new['version'], new.get('rebuild', ''))] = {}
        with patch.object(heritage, 'snapshot', return_value=NEW_FILES), \
                patch.object(heritage, 'source', return_value=NEW_SOURCE), \
                patch.object(heritage.images, 'build', return_value=new), \
                patch.object(heritage, 'verify_images'), \
                patch.object(archives, 'backup') as backup, \
                patch.object(heritage.previous_release, 'save_previous') as save, \
                patch.object(site, 'up') as up:
            with self.assertRaisesRegex(SystemExit, 'database image is not the verified'):
                heritage.upgrade(site, SimpleNamespace(images=None, image_lock=None, lock_sha256=None))
        backup.assert_not_called()
        save.assert_not_called()
        up.assert_not_called()
        self.assertEqual(site.cfg, before)
        self.assertEqual(json.loads(site.path.read_text()), before)

    def test_archive_commands_route_to_the_existing_installation(self):
        self.create_site()
        preview = '11111111-1111-4111-8111-111111111111'
        cases = (
            (('setup',), ('exec', 'api', 'node', 'dist/archive-owner.js', 'setup')),
            (('find',), ('exec', 'api', 'node', 'dist/archive-owner.js', 'find')),
            (('revoke',), ('exec', 'api', 'node', 'dist/archive-owner.js', 'revoke')),
            (('approve', preview), ('exec', 'api', 'node', 'dist/archive-owner.js', 'approve', preview)),
        )
        for args, expected in cases:
            with self.subTest(action=args[0]):
                with patch.object(heritage, 'verify_images'), \
                        patch.object(heritage.Installation, 'compose') as compose, \
                        self.interactive():
                    self.invoke('archive', *args, '--instance', 'fixture')
                compose.assert_called_once_with(*expected)
                self.assertNotIn('-T', compose.call_args.args)

    def test_archive_commands_guard_installation_terminal_and_preview_id(self):
        with self.assertRaisesRegex(SystemExit, 'No installation'):
            self.invoke('archive', 'setup', '--instance', 'missing')
        site = self.create_site()
        with patch.object(heritage, 'verify_images'), \
                patch.object(heritage.Installation, 'compose') as compose:
            with self.interactive(False):
                with self.assertRaisesRegex(SystemExit, 'private interactive terminal'):
                    self.invoke('archive', 'setup', '--instance', 'fixture')
            with self.interactive():
                for bad in ('', 'has space', '../not-a-preview'):
                    with self.subTest(preview=bad):
                        with self.assertRaisesRegex(SystemExit, 'preview ID'):
                            self.invoke('archive', 'approve', bad, '--instance', 'fixture')
            compose.assert_not_called()
        site.update(restoring=True)
        with patch.object(heritage, 'verify_images'), \
                patch.object(heritage.Installation, 'compose') as compose, \
                self.interactive():
            with self.assertRaisesRegex(SystemExit, 'Restore did not finish'):
                self.invoke('archive', 'find', '--instance', 'fixture')
        compose.assert_not_called()

    def test_archive_reports_declined_interactive_process_without_docker_detail(self):
        self.create_site()
        with patch.object(heritage, 'verify_images'), \
                patch.object(heritage.Installation, 'compose',
                             side_effect=sp.CalledProcessError(1, ['docker'])), \
                self.interactive():
            with self.assertRaisesRegex(SystemExit, 'Archive command did not complete'):
                self.invoke('archive', 'revoke', '--instance', 'fixture')


if __name__ == '__main__':
    unittest.main()
