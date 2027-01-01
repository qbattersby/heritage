"""Synthetic pull-by-digest checks without Docker or the network."""
import copy
from hashlib import sha256
import json
from pathlib import Path
import subprocess as sp
import sys
import unittest
from unittest.mock import patch

TESTS = Path(__file__).resolve().parent
sys.path.insert(0, str(TESTS.parent / 'scripts'))
sys.path.insert(0, str(TESTS))
import image_lock
import images
import pulled_images
import test_image_lock

SOURCE_SHA256 = test_image_lock.SOURCE_SHA256
PLATFORM = 'linux/amd64'
SOURCE_URL = 'https://github.com/qbattersby/heritage'
OCI_MANIFEST = 'application/vnd.oci.image.manifest.v1+json'
DOCKER_MANIFEST = 'application/vnd.docker.distribution.manifest.v2+json'


class FakeDocker:
    def __init__(self, lock, platform=PLATFORM, engine='fixture-engine',
                 info_fail=False, inspect_error=None, pull_fail_after=None,
                 engine_changes_after=None, platform_changes_after=None,
                 style='classic', media_type=OCI_MANIFEST):
        self.lock = lock
        self.platform = platform
        self.engine = engine
        self.style = style
        self.media_type = media_type
        self.images = {}
        self.pulled = []
        self.docker_calls = []
        self.run_calls = []
        self.info_fail = info_fail
        self.inspect_error = inspect_error
        self.pull_fail_after = pull_fail_after
        self.engine_changes_after = engine_changes_after
        self.platform_changes_after = platform_changes_after
        self.pulls = 0

    def expected(self, part, platform=None):
        platform = platform or self.platform
        image = self.lock['images'][part]
        digests = image['platforms'][platform]
        reference = image['repository'] + '@' + digests['manifest']
        info = {
            'Id': digests['config'],
            'RepoDigests': [reference],
            'Os': platform.split('/')[0],
            'Architecture': platform.split('/')[1],
            'Config': {'Labels': {
                'org.heritage.source': self.lock['archive']['sha256'],
                'org.heritage.component': part,
                'org.opencontainers.image.source': SOURCE_URL,
                'org.opencontainers.image.revision': self.lock['commit'],
                'org.opencontainers.image.version': self.lock['tag'][1:],
            }},
        }
        if self.style == 'containerd':
            info['Id'] = digests['manifest']
            info['Descriptor'] = {'mediaType': self.media_type, 'digest': digests['manifest'], 'size': 1024}
        return reference, info

    def __call__(self, *args):
        self.docker_calls.append(args)
        if args[:2] == ('info', '--format'):
            if self.info_fail:
                raise sp.CalledProcessError(1, ['docker', *args])
            if args[2] == '{{.ID}}':
                if self.engine_changes_after is not None and self.pulls >= self.engine_changes_after:
                    return 'other-engine'
                return self.engine
            if args[2] == '{{.OSType}} {{.Architecture}}':
                platform = self.platform
                if self.platform_changes_after is not None and self.pulls >= self.platform_changes_after:
                    platform = 'linux/arm64' if platform == PLATFORM else PLATFORM
                return platform.replace('/', ' ')
            raise AssertionError(args)
        if args[:1] == ('pull',):
            if self.pull_fail_after is not None and self.pulls >= self.pull_fail_after:
                raise sp.CalledProcessError(1, ['docker', *args])
            self.pulled.append(args)
            self.pulls += 1
            if len(args) != 4 or args[1] != '--platform' or args[2] != self.platform:
                raise AssertionError(args)
            part = next((p for p in image_lock.COMPONENTS if self.expected(p)[0] == args[3]), None)
            if part is None:
                raise AssertionError(args)
            reference, info = self.expected(part)
            self.images[reference] = info
            return ''
        raise AssertionError(args)

    def run(self, args, **kwargs):
        self.run_calls.append((args, kwargs))
        if kwargs.get('capture_output') is not True or kwargs.get('text') is not True:
            raise AssertionError(kwargs)
        if args[:3] != ['docker', 'image', 'inspect'] or len(args) != 4:
            raise AssertionError(args)
        if self.info_fail:
            raise OSError('docker is stopped')
        if self.inspect_error is not None:
            return sp.CompletedProcess(args, 1, stdout='', stderr=self.inspect_error)
        info = self.images.get(args[3])
        if info is None:
            return sp.CompletedProcess(
                args, 1, stdout='', stderr=f'Error response from daemon: No such image: {args[3]}')
        return sp.CompletedProcess(args, 0, stdout=json.dumps([info]), stderr='')


class PulledImagesTests(unittest.TestCase):
    def setUp(self):
        self.lock = test_image_lock.make_lock()
        self.data = test_image_lock.encode(self.lock)
        self.sha = sha256(self.data).hexdigest()
        self.docker = FakeDocker(self.lock)
        self.enterContext(patch.object(images, 'docker', side_effect=self.docker_command))
        self.enterContext(patch.object(images, 'run', side_effect=self.docker_run))

    def docker_command(self, *args):
        return self.docker(*args)

    def docker_run(self, *args, **kwargs):
        return self.docker.run(*args, **kwargs)

    def reset(self, **kwargs):
        self.docker = FakeDocker(self.lock, **kwargs)
        return self.docker

    def make_plan(self):
        return pulled_images.plan(self.data, self.sha, SOURCE_SHA256)

    def test_plan_authenticates_before_daemon_and_selects_platform(self):
        for expected, source in (('0' * 64, SOURCE_SHA256), (self.sha, 'f' * 64)):
            with self.subTest(expected=expected, source=source):
                with self.assertRaises(SystemExit):
                    pulled_images.plan(self.data, expected, source)
        self.assertEqual(self.docker.docker_calls, [])
        self.assertEqual(self.docker.run_calls, [])
        plan = self.make_plan()
        self.assertEqual(plan, {
            'mode': 'pull',
            'version': SOURCE_SHA256,
            'platform': PLATFORM,
            'lock': self.data.decode('utf-8'),
            'lock_sha256': self.sha,
            'images': {},
        })
        self.assertEqual(set(plan), {'mode', 'version', 'platform', 'lock', 'lock_sha256', 'images'})
        self.assertEqual(self.docker.run_calls, [])
        self.reset(platform='linux/arm64')
        self.assertEqual(self.make_plan()['platform'], 'linux/arm64')
        self.reset(platform='darwin/arm64')
        with self.assertRaisesRegex(SystemExit, 'platform'):
            self.make_plan()

    def test_acquire_pulls_exact_digests_and_returns_completed_receipt(self):
        selection = self.make_plan()
        original = copy.deepcopy(selection)
        receipt = pulled_images.acquire(selection)
        self.assertEqual(selection, original)
        self.assertEqual(set(receipt), set(selection))
        self.assertEqual(receipt['mode'], 'pull')
        self.assertEqual(receipt['version'], SOURCE_SHA256)
        self.assertEqual(receipt['platform'], PLATFORM)
        self.assertEqual(receipt['lock'], self.data.decode('utf-8'))
        self.assertEqual(receipt['lock_sha256'], self.sha)
        self.assertEqual(set(receipt['images']), set(image_lock.COMPONENTS))
        self.assertEqual(len(self.docker.pulled), len(image_lock.COMPONENTS))
        expected_references = {}
        for part in image_lock.COMPONENTS:
            reference, info = self.docker.expected(part)
            expected_references[part] = reference
            self.assertEqual(receipt['images'][part], info['Id'])
            self.assertIn(('pull', '--platform', PLATFORM, reference), self.docker.pulled)
        self.assertEqual(pulled_images.references(receipt), expected_references)
        self.assertTrue(all(kwargs == {'capture_output': True, 'text': True}
                            for _, kwargs in self.docker.run_calls))
        self.assertEqual(pulled_images.validate(receipt), self.lock)
        before = len(self.docker.pulled)
        pulled_images.verify(receipt)
        self.assertEqual(len(self.docker.pulled), before)
        tampered = copy.deepcopy(receipt)
        tampered['images']['app'] = 'sha256:' + 'c' * 64
        with self.assertRaisesRegex(SystemExit, 'saved pull receipt'):
            pulled_images.verify(tampered)
        self.assertEqual(len(self.docker.pulled), before)
        self.reset(platform='linux/arm64')
        arm = pulled_images.acquire(self.make_plan())
        self.assertEqual(arm['platform'], 'linux/arm64')
        for part in image_lock.COMPONENTS:
            _, info = self.docker.expected(part, 'linux/arm64')
            self.assertEqual(arm['images'][part], info['Id'])

    def test_acquire_rejects_present_wrong_image_without_pulling(self):
        reference, info = self.docker.expected('db')
        info['Config']['Labels']['org.heritage.component'] = 'wrong'
        self.docker.images[reference] = info
        with self.assertRaisesRegex(SystemExit, 'label'):
            pulled_images.acquire(self.make_plan())
        self.assertEqual(self.docker.pulled, [])

    def test_repull_only_pulls_missing_and_matches_saved_ids(self):
        receipt = pulled_images.acquire(self.make_plan())
        saved = copy.deepcopy(receipt)
        reference, _ = self.docker.expected('backup')
        del self.docker.images[reference]
        count = len(self.docker.pulled)
        again = pulled_images.acquire(receipt)
        self.assertEqual(receipt, saved)
        self.assertEqual(again, receipt)
        self.assertEqual(len(self.docker.pulled), count + 1)
        self.assertEqual(self.docker.pulled[-1], ('pull', '--platform', PLATFORM, reference))
        tampered = copy.deepcopy(receipt)
        tampered['images']['db'] = 'sha256:' + 'a' * 64
        count = len(self.docker.pulled)
        with self.assertRaisesRegex(SystemExit, 'saved pull receipt'):
            pulled_images.acquire(tampered)
        self.assertEqual(len(self.docker.pulled), count)
        self.assertEqual(receipt, saved)

    def test_stopped_repull_selection_never_pulls(self):
        receipt = pulled_images.acquire(self.make_plan())
        saved = copy.deepcopy(receipt)
        self.reset(pull_fail_after=4)
        with self.assertRaisesRegex(SystemExit, 'Docker'):
            pulled_images.acquire(receipt)
        self.assertEqual(receipt, saved)
        self.assertEqual(len(self.docker.pulled), 4)
        self.reset(info_fail=True)
        with self.assertRaisesRegex(SystemExit, 'Docker'):
            pulled_images.acquire(receipt)
        self.assertEqual(self.docker.pulled, [])

    def test_inspect_failures_other_than_missing_fail_closed(self):
        for message in ('permission denied', '', 'Error response from daemon: access denied'):
            with self.subTest(message=message):
                self.reset(inspect_error=message)
                with self.assertRaisesRegex(SystemExit, 'inspect'):
                    pulled_images.acquire(self.make_plan())
                self.assertEqual(self.docker.pulled, [])
        self.reset()
        receipt = pulled_images.acquire(self.make_plan())
        self.docker.inspect_error = 'permission denied'
        pulled = list(self.docker.pulled)
        with self.assertRaisesRegex(SystemExit, 'inspect'):
            pulled_images.verify(receipt)
        self.assertEqual(self.docker.pulled, pulled)

    def test_daemon_identity_and_platform_must_stay_stable(self):
        plan = self.make_plan()
        original = copy.deepcopy(plan)
        self.reset(engine_changes_after=2)
        with self.assertRaisesRegex(SystemExit, 'changed'):
            pulled_images.acquire(plan)
        self.assertEqual(plan, original)
        self.reset()
        plan = self.make_plan()
        original = copy.deepcopy(plan)
        self.reset(platform_changes_after=2)
        with self.assertRaisesRegex(SystemExit, 'changed'):
            pulled_images.acquire(plan)
        self.assertEqual(plan, original)
        self.reset(platform='linux/arm64')
        with self.assertRaisesRegex(SystemExit, 'does not match'):
            pulled_images.acquire(plan)
        self.assertEqual(self.docker.pulled, [])

    def test_verify_rejects_bad_labels_references_ids_and_platform(self):
        cases = {
            'component label': lambda info: info['Config']['Labels'].update(
                {'org.heritage.component': 'wrong'}),
            'source label': lambda info: info['Config']['Labels'].update(
                {'org.heritage.source': 'f' * 64}),
            'oci source label': lambda info: info['Config']['Labels'].update(
                {'org.opencontainers.image.source': 'https://example.invalid'}),
            'oci revision label': lambda info: info['Config']['Labels'].update(
                {'org.opencontainers.image.revision': '0' * 40}),
            'oci version label': lambda info: info['Config']['Labels'].update(
                {'org.opencontainers.image.version': 'v1.2.3'}),
            'missing labels': lambda info: info['Config'].pop('Labels'),
            'missing repo digest': lambda info: info.update(RepoDigests=[]),
            'other repo digest': lambda info: info.update(RepoDigests=[
                'ghcr.io/qbattersby/heritage-other@' + info['RepoDigests'][0].split('@')[1]]),
            'invalid id': lambda info: info.update(Id='sha256:short'),
            'wrong config id': lambda info: info.update(Id='sha256:' + 'b' * 64),
            'darwin os': lambda info: info.update(Os='darwin'),
            'missing os': lambda info: info.pop('Os'),
            'wrong arch': lambda info: info.update(Architecture='arm64'),
        }
        for style in ('classic', 'containerd'):
            for label, mutate in cases.items():
                with self.subTest(style=style, case=label):
                    self.reset(style=style)
                    receipt = pulled_images.acquire(self.make_plan())
                    reference, _ = self.docker.expected('api')
                    mutate(self.docker.images[reference])
                    pulled = list(self.docker.pulled)
                    with self.assertRaises(SystemExit):
                        pulled_images.verify(receipt)
                    self.assertEqual(self.docker.pulled, pulled)

    def test_manifest_ids_accept_matching_descriptor_and_offline_verify(self):
        for platform, media_type in (('linux/arm64', OCI_MANIFEST), (PLATFORM, DOCKER_MANIFEST)):
            with self.subTest(platform=platform, media_type=media_type):
                self.reset(platform=platform, style='containerd', media_type=media_type)
                receipt = pulled_images.acquire(self.make_plan())
                expected_references = {}
                for part in image_lock.COMPONENTS:
                    reference, info = self.docker.expected(part)
                    locked = self.lock['images'][part]['platforms'][platform]
                    expected_references[part] = reference
                    self.assertEqual(info['Id'], locked['manifest'])
                    self.assertEqual(info['Descriptor']['digest'], locked['manifest'])
                    self.assertEqual(receipt['images'][part], locked['manifest'])
                self.assertEqual(pulled_images.references(receipt), expected_references)
                self.assertEqual(pulled_images.validate(receipt), self.lock)
                pulls = list(self.docker.pulled)
                pulled_images.verify(receipt)
                self.assertEqual(self.docker.pulled, pulls)
                reference, _ = self.docker.expected('backup')
                del self.docker.images[reference]
                self.assertEqual(pulled_images.acquire(receipt), receipt)
                self.assertEqual(self.docker.pulled, pulls + [
                    ('pull', '--platform', platform, reference)])

    def test_manifest_descriptor_id_and_config_checks(self):
        api = self.lock['images']['api']['platforms'][PLATFORM]
        db = self.lock['images']['db']['platforms'][PLATFORM]
        unknown = 'sha256:' + 'b' * 64
        oci_index = 'application/vnd.oci.image.index.v1+json'
        docker_list = 'application/vnd.docker.distribution.manifest.list.v2+json'
        cases = [
            ('containerd', 'missing descriptor', lambda i: i.pop('Descriptor'), 'descriptor'),
            ('containerd', 'null descriptor', lambda i: i.update(Descriptor=None), 'descriptor'),
            ('containerd', 'not object', lambda i: i.update(Descriptor='bad'), 'descriptor'),
            ('containerd', 'missing media type', lambda i: i['Descriptor'].pop('mediaType'), 'descriptor'),
            ('containerd', 'oci index', lambda i: i['Descriptor'].update(mediaType=oci_index), 'descriptor'),
            ('containerd', 'docker list', lambda i: i['Descriptor'].update(mediaType=docker_list), 'descriptor'),
            ('containerd', 'mismatched digest', lambda i: i['Descriptor'].update(
                digest='sha256:' + 'a' * 64), 'descriptor'),
            ('classic', 'classic oci index', lambda i: i.update(
                Descriptor={'mediaType': oci_index, 'digest': api['manifest']}), 'descriptor'),
            ('classic', 'classic docker list', lambda i: i.update(
                Descriptor={'mediaType': docker_list, 'digest': api['manifest']}), 'descriptor'),
            ('classic', 'classic bad digest', lambda i: i.update(
                Descriptor={'mediaType': OCI_MANIFEST, 'digest': 'sha256:short'}), 'descriptor'),
            ('containerd', 'other manifest id', lambda i: i.update(Id=db['manifest']), 'Could not verify'),
            ('containerd', 'other config id', lambda i: i.update(Id=db['config']), 'Could not verify'),
            ('classic', 'wrong classic config', lambda i: i.update(Id=db['config']), 'Could not verify'),
            ('classic', 'classic unknown id', lambda i: i.update(Id=unknown), 'Could not verify'),
            ('classic', 'manifest id needs descriptor', lambda i: i.update(Id=api['manifest']), 'descriptor'),
            ('containerd', 'substituted descriptor', lambda i: (
                i.update(Id=db['manifest']),
                i['Descriptor'].update(digest=db['manifest'])), 'descriptor'),
        ]
        for style in ('classic', 'containerd'):
            for field in ('ConfigID', 'ConfigId'):
                for value in (unknown, api['manifest'], 'sha256:short', None):
                    cases.append((style, f'{field} {value}', lambda i, f=field, v=value: i.update(
                        {f: v}), field))
        for style, label, mutate, fragment in cases:
            with self.subTest(style=style, case=label):
                self.reset(style=style)
                receipt = pulled_images.acquire(self.make_plan())
                reference, _ = self.docker.expected('api')
                mutate(self.docker.images[reference])
                # Align the saved ID so only image verification can reject.
                receipt['images']['api'] = self.docker.images[reference]['Id']
                pulls = list(self.docker.pulled)
                with self.assertRaisesRegex(SystemExit, fragment):
                    pulled_images.verify(receipt)
                self.assertEqual(self.docker.pulled, pulls)

    def test_validate_requires_completed_authenticated_receipt(self):
        selection = self.make_plan()
        receipt = pulled_images.acquire(selection)
        with self.assertRaises(SystemExit):
            pulled_images.validate(selection)
        with self.assertRaises(SystemExit):
            pulled_images.references(selection)
        calls = (len(self.docker.docker_calls), len(self.docker.run_calls))
        cases = {
            'missing fifth': lambda r: r['images'].pop('backup'),
            'extra image': lambda r: r['images'].update(extra='sha256:' + 'a' * 64),
            'empty images': lambda r: r['images'].clear(),
            'extra field': lambda r: r.update(extra='value'),
            'missing field': lambda r: r.pop('lock_sha256'),
            'mode': lambda r: r.update(mode='build'),
            'platform': lambda r: r.update(platform='linux/386'),
            'bad id': lambda r: r['images'].update(db='sha256:short'),
            'uppercase id': lambda r: r['images'].update(api='sha256:' + 'A' * 64),
            'non-string id': lambda r: r['images'].update(app=1),
            'list images': lambda r: r.update(images=[]),
            'stale hash': lambda r: r.update(lock_sha256='0' * 64),
            'stale lock': lambda r: r.update(lock=r['lock'] + '\n'),
            'wrong version': lambda r: r.update(version='f' * 64),
            'non-string version': lambda r: r.update(version=1),
            'non-string lock': lambda r: r.update(lock=1),
            'surrogate lock': lambda r: r.update(lock='\ud800'),
        }
        for label, mutate in cases.items():
            with self.subTest(case=label):
                bad = copy.deepcopy(receipt)
                mutate(bad)
                with self.assertRaises(SystemExit):
                    pulled_images.validate(bad)
        for part in image_lock.COMPONENTS:
            with self.subTest(part=part):
                bad = copy.deepcopy(receipt)
                bad['images'][part] = 'sha256:' + '0' * 63
                with self.assertRaises(SystemExit):
                    pulled_images.validate(bad)
        self.assertEqual((len(self.docker.docker_calls), len(self.docker.run_calls)), calls)
        incomplete = copy.deepcopy(receipt)
        incomplete['images'].pop('migrate')
        self.reset()
        with self.assertRaisesRegex(SystemExit, 'Incomplete'):
            pulled_images.acquire(incomplete)
        self.assertEqual(self.docker.docker_calls, [])
        self.assertEqual(self.docker.run_calls, [])


if __name__ == '__main__':
    unittest.main()
