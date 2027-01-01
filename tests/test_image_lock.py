"""Synthetic trusted and malformed checks for the detached image lock."""
from hashlib import sha256
import inspect
import json
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import image_lock

SOURCE = b'synthetic heritage source archive\n'
SOURCE_SHA256 = sha256(SOURCE).hexdigest()
_MISSING = object()


def hex64(seed):
    return sha256(seed.encode()).hexdigest()


def digest(seed):
    return 'sha256:' + hex64(seed)


def make_lock(tag='v1.2.3'):
    return {
        'schema_version': 1,
        'tag': tag,
        'commit': hex64('commit')[:40],
        'archive': {
            'name': f'heritage-{tag}.tar.gz',
            'sha256': SOURCE_SHA256,
        },
        'images': {
            part: {
                'repository': f'ghcr.io/qbattersby/heritage-{part}',
                'index': digest('index-' + part),
                'platforms': {
                    platform: {
                        'manifest': digest(f'manifest-{part}-{platform}'),
                        'config': digest(f'config-{part}-{platform}'),
                    } for platform in image_lock.PLATFORMS
                },
            } for part in image_lock.COMPONENTS
        },
    }


def encode(lock):
    return json.dumps(lock, indent=2).encode('utf-8')


class ImageLockTests(unittest.TestCase):
    def load_lock(self, lock):
        data = encode(lock)
        return image_lock.load(data, sha256(data).hexdigest(), SOURCE_SHA256)

    def assert_lock_rejected(self, lock, fragment=None):
        data = encode(lock)
        with self.assertRaises(image_lock.LockError) as caught:
            image_lock.load(data, sha256(data).hexdigest(), SOURCE_SHA256)
        if fragment is not None:
            self.assertIn(fragment, str(caught.exception))

    def assert_data_rejected(self, data, fragment=None, *, expected=_MISSING,
                             source=SOURCE_SHA256):
        if expected is _MISSING:
            expected = sha256(data).hexdigest()
        with self.assertRaises(image_lock.LockError) as caught:
            image_lock.load(data, expected, source)
        if fragment is not None:
            self.assertIn(fragment, str(caught.exception))

    def test_loads_trusted_lock(self):
        lock = make_lock()
        loaded = self.load_lock(lock)
        self.assertEqual(loaded, lock)
        self.assertEqual(set(loaded), {'schema_version', 'tag', 'commit', 'archive', 'images'})
        self.assertEqual(set(loaded['images']), set(image_lock.COMPONENTS))
        self.assertEqual(set(loaded['images']['db']), {'repository', 'index', 'platforms'})
        for part in image_lock.COMPONENTS:
            image = loaded['images'][part]
            self.assertEqual(image['repository'], f'ghcr.io/qbattersby/heritage-{part}')
            self.assertEqual(set(image['platforms']), set(image_lock.PLATFORMS))
            for platform in image_lock.PLATFORMS:
                self.assertEqual(set(image['platforms'][platform]), {'manifest', 'config'})

    def test_loads_with_reordered_keys_and_larger_tag(self):
        lock = make_lock('v10.20.30')
        reordered = {key: lock[key] for key in reversed(list(lock))}
        data = json.dumps(reordered, separators=(',', ':')).encode('utf-8')
        loaded = image_lock.load(data, sha256(data).hexdigest(), SOURCE_SHA256)
        self.assertEqual(loaded, reordered)

    def test_requires_all_arguments_and_no_defaults(self):
        parameters = inspect.signature(image_lock.load).parameters
        self.assertEqual(list(parameters), ['data', 'expected_sha256', 'source_sha256'])
        for parameter in parameters.values():
            self.assertIs(parameter.default, inspect.Parameter.empty)
        data = encode(make_lock())
        with self.assertRaises(TypeError):
            image_lock.load(data)
        with self.assertRaises(TypeError):
            image_lock.load(data, sha256(data).hexdigest())

    def test_checks_expected_hash_before_parsing(self):
        malformed = b'\xff\xfe not json'
        expected = sha256(b'a different lock').hexdigest()
        self.assert_data_rejected(malformed, 'SHA-256', expected=expected)
        self.assert_data_rejected(malformed, 'UTF-8')

    def test_hash_covers_exact_bytes(self):
        lock = make_lock()
        pretty = encode(lock)
        compact = json.dumps(lock, separators=(',', ':')).encode('utf-8')
        self.assertNotEqual(pretty, compact)
        self.assert_data_rejected(pretty, 'SHA-256', expected=sha256(compact).hexdigest())
        loaded = image_lock.load(compact, sha256(compact).hexdigest(), SOURCE_SHA256)
        self.assertEqual(loaded, lock)

    def test_rejects_malformed_digest_arguments(self):
        data = encode(make_lock())
        good = sha256(data).hexdigest()
        for bad in (good.upper(), 'sha256:' + good, good[:-1], good + '0', 'f' * 63,
                    'g' * 64, '', 1, None, b'f' * 64):
            with self.subTest(expected=bad):
                self.assert_data_rejected(data, 'Expected lock SHA-256', expected=bad)
        for bad in (SOURCE_SHA256.upper(), 'sha256:' + SOURCE_SHA256,
                    SOURCE_SHA256[:-1], 'g' * 64, 1, None):
            with self.subTest(source=bad):
                self.assert_data_rejected(data, 'Current source SHA-256', source=bad)

    def test_requires_bytes(self):
        data = encode(make_lock())
        good = sha256(data).hexdigest()
        for wrong in (data.decode('utf-8'), bytearray(data), memoryview(data), None, 1):
            with self.subTest(kind=type(wrong).__name__):
                with self.assertRaises(image_lock.LockError):
                    image_lock.load(wrong, good, SOURCE_SHA256)

    def test_rejects_source_hash_mismatch(self):
        lock = make_lock()
        self.assert_data_rejected(encode(lock), 'current source', source='f' * 64)

    def test_rejects_malformed_bytes(self):
        good = encode(make_lock())
        cases = (
            b'',
            b'   \n\t',
            b'\xff\xfe\xfd',
            b'{"schema_version": 1,',
            good + b'trailing',
            b'\xef\xbb\xbf' + good,
            b"{}",
            b'[]',
            b'null',
            b'"text"',
            b'123',
            b'NaN',
            b'{"schema_version": NaN}',
            b"{'schema_version': 1}",
            good.replace(b'"schema_version": 1', b'"schema_version": Infinity'),
            good.replace(b'"tag": "v1.2.3"', b'"tag": "v1.2.3\\ud800"'),
        )
        for data in cases:
            with self.subTest(data=data[:40]):
                self.assert_data_rejected(data)

    def test_rejects_duplicate_keys(self):
        lock = make_lock()
        compact = json.dumps(lock, separators=(',', ':')).encode('utf-8')
        config = lock['images']['db']['platforms']['linux/amd64']['config']
        cases = (
            compact.replace(b'"schema_version":1',
                            b'"schema_version":1,"schema_version":1', 1),
            compact.replace(b'"tag":"v1.2.3"',
                            b'"tag":"v1.2.3","tag":"v1.2.3"', 1),
            compact.replace(b'"archive":{"name":"heritage-v1.2.3.tar.gz"',
                            b'"archive":{"name":"heritage-v1.2.3.tar.gz","name":"heritage-v1.2.3.tar.gz"', 1),
            compact.replace(b'"repository":"ghcr.io/qbattersby/heritage-db"',
                            b'"repository":"ghcr.io/qbattersby/heritage-db",'
                            b'"repository":"ghcr.io/qbattersby/heritage-db"', 1),
            compact.replace(f'"config":"{config}"'.encode(),
                            f'"config":"{config}","config":"{config}"'.encode(), 1),
            compact.replace(b'"linux/amd64":{',
                            b'"linux/amd64":{"manifest":"sha256:' + b'0' * 64 + b'"},'
                            b'"linux/amd64":{', 1),
        )
        for data in cases:
            with self.subTest(data=data[:60]):
                self.assert_data_rejected(data, 'Duplicate')

    def test_rejects_wrong_schema_version_and_root_keys(self):
        cases = (
            ('bool true', lambda l: l.update(schema_version=True)),
            ('bool false', lambda l: l.update(schema_version=False)),
            ('string', lambda l: l.update(schema_version='1')),
            ('float', lambda l: l.update(schema_version=1.0)),
            ('zero', lambda l: l.update(schema_version=0)),
            ('two', lambda l: l.update(schema_version=2)),
            ('null', lambda l: l.update(schema_version=None)),
            ('missing', lambda l: l.pop('schema_version')),
            ('extra root', lambda l: l.update(extra='value')),
            ('extra archive', lambda l: l['archive'].update(extra='value')),
            ('extra image', lambda l: l['images']['db'].update(extra='value')),
            ('extra platform entry',
             lambda l: l['images']['db']['platforms']['linux/amd64'].update(extra='value')),
            ('missing archive key', lambda l: l['archive'].pop('name')),
            ('missing root key', lambda l: l.pop('images')),
        )
        for label, mutate in cases:
            with self.subTest(case=label):
                lock = make_lock()
                mutate(lock)
                self.assert_lock_rejected(lock)

    def test_rejects_invalid_tags_and_commits(self):
        for tag in ('1.2.3', 'v01.2.3', 'v1.02.3', 'v1.2.03', 'v1.2', 'v1.2.3.4',
                    'v1.2.3-rc1', 'v1.2.3+build', 'V1.2.3', 'v1.2.3\n', 'v1.2.3 ',
                    '', 123, None):
            with self.subTest(tag=tag):
                lock = make_lock(tag) if isinstance(tag, str) and tag.startswith('v') else make_lock()
                lock['tag'] = tag
                if isinstance(tag, str) and tag.startswith('v'):
                    lock['archive']['name'] = f'heritage-{tag}.tar.gz'
                self.assert_lock_rejected(lock)
        for commit in (hex64('commit')[:39], hex64('commit'), hex64('commit').upper(),
                       'g' * 40, '', 1, None):
            with self.subTest(commit=commit):
                lock = make_lock()
                lock['commit'] = commit
                self.assert_lock_rejected(lock, 'commit')

    def test_rejects_invalid_archive(self):
        cases = (
            ('name tag mismatch', lambda l: l['archive'].update(name='heritage-v1.2.4.tar.gz')),
            ('name missing v', lambda l: l['archive'].update(name='heritage-1.2.3.tar.gz')),
            ('name not str', lambda l: l['archive'].update(name=1)),
            ('archive list', lambda l: l.update(archive=[])),
            ('sha mismatch', lambda l: l['archive'].update(sha256='f' * 64)),
            ('sha uppercase', lambda l: l['archive'].update(sha256=SOURCE_SHA256.upper())),
            ('sha prefixed', lambda l: l['archive'].update(sha256='sha256:' + SOURCE_SHA256)),
            ('sha short', lambda l: l['archive'].update(sha256=SOURCE_SHA256[:-1])),
            ('sha long', lambda l: l['archive'].update(sha256=SOURCE_SHA256 + '0')),
            ('sha nonhex', lambda l: l['archive'].update(sha256='g' * 64)),
            ('sha int', lambda l: l['archive'].update(sha256=1)),
        )
        for label, mutate in cases:
            with self.subTest(case=label):
                lock = make_lock()
                mutate(lock)
                self.assert_lock_rejected(lock)

    def test_rejects_invalid_images_and_platforms(self):
        for part in image_lock.COMPONENTS:
            with self.subTest(part=part, field='repository'):
                lock = make_lock()
                lock['images'][part]['repository'] = f'ghcr.io/qbattersby/heritage-{part}x'
                self.assert_lock_rejected(lock)
            with self.subTest(part=part, field='repository uppercase'):
                lock = make_lock()
                lock['images'][part]['repository'] = f'ghcr.io/Qbattersby/heritage-{part}'
                self.assert_lock_rejected(lock)
            with self.subTest(part=part, field='index'):
                lock = make_lock()
                lock['images'][part]['index'] = digest('index-' + part)[:-1]
                self.assert_lock_rejected(lock)
            for platform in image_lock.PLATFORMS:
                with self.subTest(part=part, platform=platform, field='manifest'):
                    lock = make_lock()
                    lock['images'][part]['platforms'][platform]['manifest'] = 'f' * 64
                    self.assert_lock_rejected(lock)
                with self.subTest(part=part, platform=platform, field='config'):
                    lock = make_lock()
                    lock['images'][part]['platforms'][platform]['config'] = \
                        'SHA256:' + 'f' * 64
                    self.assert_lock_rejected(lock)

        cases = (
            ('missing component', lambda l: l['images'].pop('db')),
            ('extra component', lambda l: l['images'].update(worker=l['images']['db'])),
            ('images list', lambda l: l.update(images=[])),
            ('image not object', lambda l: l['images'].update(db='sha256:' + 'f' * 64)),
            ('wrong repo', lambda l: l['images']['db'].update(
                repository='ghcr.io/qbattersby/heritage-api')),
            ('index no prefix', lambda l: l['images']['db'].update(index=hex64('index-db'))),
            ('index uppercase hex', lambda l: l['images']['db'].update(
                index='sha256:' + hex64('index-db').upper())),
            ('index short', lambda l: l['images']['db'].update(
                index='sha256:' + hex64('index-db')[:-1])),
            ('index extra', lambda l: l['images']['db'].update(
                index='sha256:' + hex64('index-db') + '0')),
            ('index int', lambda l: l['images']['db'].update(index=1)),
            ('platforms list', lambda l: l['images']['db'].update(platforms=[])),
            ('platforms missing arm', lambda l: l['images']['db']['platforms'].pop('linux/arm64')),
            ('platforms missing amd', lambda l: l['images']['db']['platforms'].pop('linux/amd64')),
            ('platforms extra', lambda l: l['images']['db']['platforms'].__setitem__(
                'linux/386', l['images']['db']['platforms']['linux/amd64'])),
            ('platform entry list', lambda l: l['images']['db']['platforms'].__setitem__(
                'linux/amd64', [])),
            ('platform entry missing config', lambda l: l['images']['db']['platforms'][
                'linux/amd64'].pop('config')),
            ('platform entry missing manifest', lambda l: l['images']['db']['platforms'][
                'linux/arm64'].pop('manifest')),
        )
        for label, mutate in cases:
            with self.subTest(case=label):
                lock = make_lock()
                mutate(lock)
                self.assert_lock_rejected(lock)

    def test_normalize_platform(self):
        supported = {
            ('linux', 'amd64'): 'linux/amd64',
            ('linux', 'x86_64'): 'linux/amd64',
            ('linux', 'arm64'): 'linux/arm64',
            ('linux', 'aarch64'): 'linux/arm64',
        }
        for (os_name, cpu), expected in supported.items():
            with self.subTest(os=os_name, cpu=cpu):
                self.assertEqual(image_lock.normalize_platform(os_name, cpu), expected)
                self.assertIn(expected, image_lock.PLATFORMS)

        unsupported = [
            ('darwin', 'arm64'), ('windows', 'amd64'), ('Linux', 'amd64'),
            ('linux', '386'), ('linux', 'armv7'), ('linux', 'arm/v7'),
            ('linux', 'ppc64le'), ('linux', 'riscv64'), ('linux', 's390x'),
            ('linux', 'AMD64'), ('linux', 'x86-64'), ('linux', ''),
            (None, 'amd64'), ('linux', None), (1, 'amd64'), ('linux', 1),
            (b'linux', b'amd64'),
        ]
        for os_name, cpu in unsupported:
            with self.subTest(os=os_name, cpu=cpu):
                with self.assertRaises(image_lock.LockError):
                    image_lock.normalize_platform(os_name, cpu)


if __name__ == '__main__':
    unittest.main()
