"""Behavior checks for pulled-image installation, upgrade, restart and restore."""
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
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import archives
import heritage
import images
import previous_release
import pulled_images
import test_image_lock
import test_installer
import test_pulled_images

OPTIONS = test_installer.OPTIONS
SOURCE = test_image_lock.SOURCE
VERSION = test_image_lock.SOURCE_SHA256


class ImageInstallationTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.state = self.root / 'state'
        self.state.mkdir(mode=0o700)
        self.output = io.StringIO()
        self.enterContext(redirect_stdout(self.output))
        self.enterContext(patch.object(heritage, 'STATE', self.state))
        self.enterContext(patch.object(heritage, 'preflight'))
        self.enterContext(patch.object(heritage.os, 'umask'))
        self.enterContext(patch.object(images, 'local_engine'))
        self.files = {'fixture': b'fixture'}
        self.enterContext(patch.object(heritage, 'snapshot', return_value=self.files))
        self.enterContext(patch.object(heritage, 'source', return_value=SOURCE))
        self.builder = self.enterContext(patch.object(
            images, 'builder', side_effect=AssertionError('unexpected Buildx')))
        self.build = self.enterContext(patch.object(
            images, 'build', side_effect=AssertionError('unexpected local build')))
        self.lock = test_image_lock.make_lock()
        self.lock_data = test_image_lock.encode(self.lock)
        self.lock_path = self.root / 'image-lock.json'
        self.lock_path.write_bytes(self.lock_data)
        self.lock_sha = sha256(self.lock_data).hexdigest()
        self.docker_fixture = test_installer.Docker()
        self.pulled = test_pulled_images.FakeDocker(self.lock)
        expected = self.pulled.expected

        def expected_with_runtime(part, platform=None):
            reference, info = expected(part, platform)
            if part == 'db':
                info['Config']['Labels'][heritage.DATABASE_RUNTIME_LABEL] = heritage.DATABASE_RUNTIME
            return reference, info

        self.pulled.expected = expected_with_runtime
        self.docker_calls = []
        self.image_calls = []
        self.local_images = {}
        self.compose_calls = []
        self.composed = []
        self.up_calls = 0
        self.fail_startup = False
        self.collect_payload = b''
        self.enterContext(patch.object(images, 'docker', side_effect=self.docker))
        self.enterContext(patch.object(images, 'run', side_effect=self.run_image))
        self.enterContext(patch.object(heritage.sp, 'run', side_effect=self.compose))

    def docker(self, *args):
        self.docker_calls.append(args)
        if args[:2] == ('info', '--format') or args[0] == 'pull':
            return self.pulled(*args)
        return self.docker_fixture(*args)

    def run_image(self, args, **kwargs):
        self.image_calls.append(args)
        if (args[:3] == ['docker', 'image', 'inspect'] and len(args) == 4
                and args[3].startswith('local/heritage-')):
            info = self.local_images.get(args[3])
            if info is None:
                return sp.CompletedProcess(args, 1, stdout='')
            return sp.CompletedProcess(args, 0, stdout=json.dumps([info]))
        return self.pulled.run(args, **kwargs)

    def compose(self, command, **kwargs):
        args = command[command.index('--project-name') + 2:]
        while args and args[0] == '-f':
            args = args[2:]
        self.compose_calls.append(args)
        self.composed.append((command, args, kwargs.get('env', {})))
        if args[0] == 'up':
            self.up_calls += 1
            if self.fail_startup:
                raise sp.CalledProcessError(1, command)
        if args[:2] == ['ps', '--status']:
            return sp.CompletedProcess(command, 0, stdout='api\napp\ndb\nbackup\n')
        if args[:4] == ['exec', '-T', 'api', 'node']:
            return sp.CompletedProcess(command, 0, stdout=json.dumps(
                {'setupRequired': False, 'passkeysEnabled': True, 'invitationsEnabled': True}))
        if args[:4] == ['exec', '-T', 'db', 'cat']:
            return sp.CompletedProcess(command, 0, stdout='ID=alpine\nVERSION_ID=3.24\n')
        if 'psql' in args:
            statement = args[args.index('-c') + 1]
            stdout = '0' if 'pg_tables' in statement else '[]' if 'json_agg' in statement else ''
            return sp.CompletedProcess(command, 0, stdout=stdout)
        stdout = kwargs.get('stdout')
        if args[:4] == ['exec', '-T', 'app', 'cat']:
            stdout.write(SOURCE)
        elif args[:4] == ['exec', '-T', 'db', 'pg_dump']:
            stdout.write(b'PGDMP fixture')
        elif args[:4] == ['exec', '-T', 'backup', 'cat'] and stdout is not None:
            stdout.write(self.collect_payload)
        elif args[0] == 'run' and 'tar' in args and stdout is not None:
            with tarfile.open(fileobj=stdout, mode='w|'):
                pass
        return sp.CompletedProcess(command, 0, stdout='')

    def cli(self, *args):
        self.output.seek(0)
        self.output.truncate(0)
        with patch.object(sys, 'argv', ['./heritage', *args]):
            heritage.main()
        return self.output.getvalue()

    def pull_args(self, command):
        return (command, '--instance', 'fixture', '--images', 'pull',
                '--image-lock', str(self.lock_path), '--lock-sha256', self.lock_sha)

    def built_receipt(self, version):
        receipt = {
            'version': version,
            'images': {part: 'sha256:' + sha256(('built-' + part).encode()).hexdigest()
                       for part in images.COMPONENTS},
            'rebuild': 'b' * 32,
        }
        for part in images.COMPONENTS:
            tag = images.tag(part, version, receipt['rebuild'])
            labels = {'org.heritage.source': version, 'org.heritage.component': part,
                      'org.heritage.rebuild': receipt['rebuild']}
            if part == 'db':
                labels[heritage.DATABASE_RUNTIME_LABEL] = heritage.DATABASE_RUNTIME
            self.local_images[tag] = {'Id': receipt['images'][part], 'Config': {'Labels': labels}}
        return receipt

    def create_site(self, name, receipt):
        site = heritage.Installation(name)
        site.create(OPTIONS, receipt)
        return heritage.Installation(name)

    def backups(self, site):
        return sorted((site.folder / 'backups').glob('heritage-*.tar'))

    def test_fresh_pull_failure_on_fifth_leaves_no_site(self):
        self.pulled = test_pulled_images.FakeDocker(self.lock, pull_fail_after=4)
        with self.assertRaisesRegex(SystemExit, 'Docker'):
            self.cli(*self.pull_args('start'))
        self.assertEqual(len(self.pulled.pulled), 4)
        self.assertFalse((self.state / 'fixture').exists())
        self.assertEqual(self.docker_fixture.volumes, {})
        self.builder.assert_not_called()

    def test_offline_restart_verifies_without_acquisition_or_buildx(self):
        self.cli(*self.pull_args('start'))
        site = heritage.Installation('fixture')
        self.assertEqual(site.cfg['release']['mode'], 'pull')
        self.assertEqual(len(self.pulled.pulled), 5)
        self.assertEqual(self.up_calls, 1)
        self.pulled.pull_fail_after = 0
        with patch.object(pulled_images, 'acquire',
                          side_effect=AssertionError('unexpected acquisition')) as acquire:
            self.cli('stop', '--instance', 'fixture')
            self.cli('start', '--instance', 'fixture')
        acquire.assert_not_called()
        self.builder.assert_not_called()
        self.build.assert_not_called()
        self.assertEqual(len(self.pulled.pulled), 5)
        self.assertEqual(self.up_calls, 2)
        self.assertEqual(heritage.Installation('fixture').cfg['release'], site.cfg['release'])

    def test_legacy_rebuild_to_pull_upgrade_preserves_storage_and_repeats_noop(self):
        old = self.built_receipt(VERSION)
        site = self.create_site('fixture', old)
        before = site.cfg
        volumes = {name: dict(labels) for name, labels in self.docker_fixture.volumes.items()}
        self.cli(*self.pull_args('upgrade'))
        after = heritage.Installation('fixture')
        self.assertEqual(after.cfg['release']['mode'], 'pull')
        self.assertEqual(after.cfg['release']['version'], VERSION)
        self.assertEqual(after.cfg['release']['images'],
                         {part: self.pulled.expected(part)[1]['Id'] for part in images.COMPONENTS})
        self.assertEqual(after.cfg['storage'], before['storage'])
        self.assertEqual(after.cfg['settings'], before['settings'])
        self.assertEqual(after.cfg['project'], before['project'])
        self.assertEqual(after.cfg['secrets'], before['secrets'])
        self.assertEqual(self.docker_fixture.volumes, volumes)
        self.builder.assert_not_called()
        self.build.assert_not_called()
        self.assertEqual(len(self.pulled.pulled), 5)
        backup, = self.backups(after)
        self.assertEqual(backup.stat().st_mode & 0o777, 0o600)
        sidecar = Path(str(backup) + '.receipt.json')
        self.assertEqual(sidecar.stat().st_mode & 0o777, 0o600)
        self.assertEqual(previous_release.load(sidecar, sha256(sidecar.read_bytes()).hexdigest()), old)
        with tempfile.TemporaryDirectory(dir=self.root) as staging:
            self.assertEqual(archives.unpack(backup, Path(staging)), {})
            self.assertEqual((Path(staging) / archives.ARCHIVE).read_bytes(), SOURCE)
        pulls, ups = len(self.pulled.pulled), self.up_calls
        text = self.cli(*self.pull_args('upgrade'))
        self.assertIn('Already on this release.', text)
        self.assertEqual(len(self.pulled.pulled), pulls)
        self.assertEqual(self.up_calls, ups)
        self.assertEqual(self.backups(after), [backup])
        self.assertEqual(heritage.Installation('fixture').cfg, after.cfg)

    def test_post_switch_startup_failure_stops_and_retains_volumes(self):
        old = self.built_receipt(VERSION)
        site = self.create_site('fixture', old)
        before = site.cfg
        volumes = {name: dict(labels) for name, labels in self.docker_fixture.volumes.items()}
        self.docker_fixture.active[f"label={heritage.PROJECT_LABEL}={before['project']}"] = 'container-1'
        self.fail_startup = True
        with self.assertRaises(sp.CalledProcessError):
            self.cli(*self.pull_args('upgrade'))
        self.assertIn(('stop', 'container-1'), self.docker_calls)
        self.assertEqual(self.docker_fixture.volumes, volumes)
        self.assertFalse(any(args[:2] == ('volume', 'rm') or 'prune' in args
                             for args in self.docker_calls))
        self.assertNotIn('down', [args[0] for args in self.compose_calls])
        after = heritage.Installation('fixture')
        self.assertEqual(after.cfg['release']['mode'], 'pull')
        self.assertEqual(after.cfg['storage'], before['storage'])
        self.assertEqual(after.cfg['settings'], before['settings'])
        backup, = self.backups(after)
        self.assertTrue(Path(str(backup) + '.receipt.json').is_file())
        self.assertEqual(len(self.docker_fixture.volumes), 3)

    def test_exact_restore_of_sidecar_and_backup_into_fresh_name(self):
        old = self.built_receipt(test_installer.RECEIPT['version'])
        origin = self.create_site('origin', old)
        archive = test_installer.fixture(self.root)
        sidecar = previous_release.save_previous(archive, old)
        digest = sha256(sidecar.read_bytes()).hexdigest()
        self.assertEqual(sidecar.stat().st_mode & 0o777, 0o600)
        self.cli('restore', str(archive), '--instance', 'restored',
                 '--previous-receipt', str(sidecar), '--receipt-sha256', digest)
        restored = heritage.Installation('restored')
        self.assertEqual(restored.cfg['release'], old)
        self.assertEqual(restored.cfg['settings'], OPTIONS)
        self.assertFalse(restored.cfg['restoring'])
        self.assertNotEqual(restored.cfg['project'], origin.cfg['project'])
        for key in heritage.SECRET_KEYS:
            self.assertNotEqual(restored.cfg['secrets'][key], origin.cfg['secrets'][key])
        self.assertTrue(set(restored.cfg['storage']['volumes'].values())
                        .isdisjoint(origin.cfg['storage']['volumes'].values()))
        self.assertEqual(len(self.docker_fixture.volumes), 6)
        expected_tags = [images.tag(part, old['version'], old['rebuild'])
                         for part in images.COMPONENTS]
        inspected = [args[3] for args in self.image_calls
                     if args[:3] == ['docker', 'image', 'inspect']]
        self.assertEqual(set(inspected), set(expected_tags))
        self.assertEqual(self.pulled.pulled, [])
        self.builder.assert_not_called()
        self.build.assert_not_called()

    def test_pulled_backup_restore_lock_env_and_collect(self):
        self.cli(*self.pull_args('start'))
        site = heritage.Installation('fixture')
        self.assertEqual(len(self.pulled.pulled), 5)
        self.cli('backup', '--instance', 'fixture')
        backup, = self.backups(site)
        self.assertEqual(backup.stat().st_mode & 0o777, 0o600)
        self.collect_payload = backup.read_bytes()
        self.cli('collect', '--instance', 'fixture')
        web, = (site.folder / 'backups').glob('heritage-fixture-web-*.tar')
        self.assertEqual(web.stat().st_mode & 0o777, 0o600)
        self.assertEqual(web.read_bytes(), backup.read_bytes())
        self.cli('restore', str(backup), '--instance', 'other', '--port', '4390',
                 '--images', 'pull', '--image-lock', str(self.lock_path),
                 '--lock-sha256', self.lock_sha)
        other = heritage.Installation('other')
        self.assertEqual(other.cfg['settings'],
                         {**OPTIONS, 'port': 4390, 'origin': 'http://localhost:4390'})
        self.assertEqual(other.cfg['release']['mode'], 'pull')
        self.assertEqual(len(self.pulled.pulled), 5)
        refs = {part: image['repository'] + '@' + image['platforms']['linux/amd64']['manifest']
                for part, image in self.lock['images'].items()}
        names = {f'HERITAGE_IMAGE_{part.upper()}': ref for part, ref in refs.items()}
        self.assertEqual(len([1 for _, args, _ in self.composed if args[0] == 'run']), 2)
        for command, args, env in self.composed:
            self.assertEqual([command[i + 1] for i, item in enumerate(command) if item == '-f'],
                             ['compose.yaml', 'deploy/loopback.yaml', 'deploy/prebuilt.yaml'])
            self.assertEqual({key: env[key] for key in names}, names)


if __name__ == '__main__':
    unittest.main()
