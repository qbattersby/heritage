"""Synthetic checks for release OCI index and image lock assembly."""
from contextlib import contextmanager, chdir, redirect_stderr, redirect_stdout
from hashlib import sha256
import io
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import image_lock
import images
import release_build
import release_oci

TAG = 'v1.2.3'
VERSION = TAG[1:]
COMMIT = sha256(b'heritage release commit').hexdigest()[:40]
SOURCE_URL = 'https://github.com/qbattersby/heritage'
LICENSE = 'AGPL-3.0-only'
ARCHIVE = b'plain synthetic heritage release archive\n'
PLATFORMS = image_lock.PLATFORMS
COMPONENTS = image_lock.COMPONENTS
PLATFORM_DIRS = {'linux/amd64': 'amd64', 'linux/arm64': 'arm64'}
MT_MANIFEST = 'application/vnd.oci.image.manifest.v1+json'
MT_INDEX = 'application/vnd.oci.image.index.v1+json'
MT_CONFIG = 'application/vnd.oci.image.config.v1+json'


def compact(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode('utf-8')


class ReleaseFixture:
    def __init__(self, root, *, tag=TAG, commit=COMMIT):
        self.root = Path(root)
        self.out = self.root / 'out'
        if self.out.exists():
            shutil.rmtree(self.out)
        self.out.mkdir(parents=True)
        self.tag = tag
        self.version = tag[1:]
        self.commit = commit
        self.source_sha = sha256(ARCHIVE).hexdigest()
        self.archive_path = self.out / f'heritage-{tag}.tar.gz'
        self.archive_path.write_bytes(ARCHIVE)
        (self.out / 'SHA256SUMS').write_text(f'{self.source_sha}  heritage-{tag}.tar.gz\n')
        self.layouts = {}
        for platform in PLATFORMS:
            for part in COMPONENTS:
                self.write(platform, part)

    def labels(self, part):
        args = images.build_arguments(part, self.source_sha, oci={
            'source': SOURCE_URL,
            'revision': self.commit,
            'version': self.version,
        })
        labels = {}
        for flag, value in zip(args, args[1:]):
            if flag == '--label':
                key, label = value.split('=', 1)
                labels[key] = label
        labels['org.opencontainers.image.licenses'] = LICENSE
        return labels

    def blob(self, blobs, data):
        descriptor = {'digest': 'sha256:' + sha256(data).hexdigest(), 'size': len(data)}
        (blobs / descriptor['digest'].split(':', 1)[1]).write_bytes(data)
        return descriptor

    def write(self, platform, part, *, labels=None, config_arch=None, descriptor_arch=None):
        arch = platform.split('/', 1)[1]
        folder = self.out / PLATFORM_DIRS[platform] / part
        if folder.exists():
            shutil.rmtree(folder)
        blobs = folder / 'blobs' / 'sha256'
        blobs.mkdir(parents=True)
        labels = self.labels(part) if labels is None else dict(labels)
        config = compact({
            'architecture': config_arch or arch,
            'os': 'linux',
            'config': {'Labels': labels},
        })
        config_desc = self.blob(blobs, config)
        layer_desc = self.blob(blobs, f'synthetic layer {part} {platform}'.encode())
        manifest = compact({
            'schemaVersion': 2,
            'mediaType': MT_MANIFEST,
            'config': {'mediaType': MT_CONFIG, **config_desc},
            'layers': [{'mediaType': 'application/vnd.oci.image.layer.v1.tar+gzip', **layer_desc}],
        })
        manifest_desc = self.blob(blobs, manifest)
        statement = compact({
            '_type': 'https://in-toto.io/Statement/v0.1',
            'subject': [{
                'name': f'ghcr.io/qbattersby/heritage-{part}',
                'digest': {'sha256': manifest_desc['digest'].split(':', 1)[1]},
            }],
            'predicateType': 'https://slsa.dev/provenance/v1',
            'predicate': {'mode': 'min'},
        })
        statement_desc = self.blob(blobs, statement)
        attestation = compact({
            'schemaVersion': 2,
            'mediaType': MT_MANIFEST,
            'config': {'mediaType': MT_CONFIG, **self.blob(blobs, b'{}')},
            'layers': [{'mediaType': 'application/vnd.in-toto+json', **statement_desc}],
        })
        attestation_desc = self.blob(blobs, attestation)
        index = {
            'schemaVersion': 2,
            'mediaType': MT_INDEX,
            'manifests': [
                {
                    'mediaType': MT_MANIFEST,
                    **manifest_desc,
                    'platform': {'architecture': descriptor_arch or arch, 'os': 'linux'},
                    'annotations': {
                        'org.opencontainers.image.ref.name':
                            f'ghcr.io/qbattersby/heritage-{part}:{self.tag}',
                    },
                },
                {
                    'mediaType': MT_MANIFEST,
                    **attestation_desc,
                    'platform': {'architecture': 'unknown', 'os': 'unknown'},
                    'annotations': {
                        'vnd.docker.reference.digest': manifest_desc['digest'],
                        'vnd.docker.reference.type': 'attestation-manifest',
                    },
                },
            ],
        }
        index_path = folder / 'index.json'
        index_path.write_bytes(compact(index))
        (folder / 'oci-layout').write_bytes(compact({'imageLayoutVersion': '1.0.0'}))
        (folder.parent / f'{part}.spdx.json').write_text('{"spdxVersion":"SPDX-2.3"}\n')
        info = {
            'dir': folder,
            'index': index_path,
            'blobs': blobs,
            'manifest_desc': manifest_desc,
            'config_desc': config_desc,
            'attestation_desc': attestation_desc,
        }
        self.layouts[(platform, part)] = info
        return info


class ReleaseImagesOciTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.fixture = ReleaseFixture(self.root)

    @contextmanager
    def environment(self):
        with patch.dict(os.environ, {
            'GITHUB_REF_NAME': self.fixture.tag,
            'GITHUB_SHA': self.fixture.commit,
        }):
            with chdir(self.root):
                yield

    def run_script(self):
        with patch.object(sys, 'argv', ['release_oci.py']):
            with self.environment(), redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
                return release_oci.main()

    def load_lock(self):
        with self.environment():
            return release_oci.load_lock()

    def assert_success(self):
        try:
            result = self.run_script()
        except SystemExit as error:
            if error.code not in (None, 0):
                self.fail(f'release_oci exited with failure: {error.code!r}')
            return
        if isinstance(result, int) and result:
            self.fail(f'release_oci main returned failure status: {result!r}')

    def assert_rejected(self):
        try:
            result = self.run_script()
        except SystemExit as error:
            if error.code in (None, 0):
                self.fail('release_oci exited successfully for invalid input')
            self.assertNotIn('takes no arguments', str(error.code))
            return
        except ValueError:
            return
        if isinstance(result, int) and result:
            return
        self.fail('release_oci accepted invalid input')

    def reject_with(self, mutate):
        mutate(self.fixture)
        self.assert_rejected()

    def blob_path(self, info, descriptor):
        return info['blobs'] / descriptor['digest'].split(':', 1)[1]

    def test_successful_matrix_produces_indexes_and_valid_lock(self):
        self.assert_success()
        for part in COMPONENTS:
            index_path = self.fixture.out / 'index' / part / 'index.json'
            self.assertTrue(index_path.is_file())
            index = json.loads(index_path.read_bytes())
            self.assertEqual(index.get('schemaVersion'), 2)
            self.assertEqual(index.get('mediaType'), MT_INDEX)
            self.assertEqual(len(index['manifests']), 4)
            self.assertTrue(all(item.get('mediaType') == MT_MANIFEST
                                for item in index['manifests']))
            by_platform = {}
            for descriptor in index['manifests']:
                platform = descriptor.get('platform') or {}
                key = f"{platform.get('os')}/{platform.get('architecture')}"
                if key in PLATFORMS:
                    self.assertNotIn(key, by_platform)
                    by_platform[key] = descriptor
            self.assertEqual(set(by_platform), set(PLATFORMS))
            for platform in PLATFORMS:
                source = self.fixture.layouts[(platform, part)]
                expected = source['manifest_desc']
                descriptor = by_platform[platform]
                self.assertEqual(descriptor.get('mediaType'), MT_MANIFEST)
                self.assertEqual(descriptor.get('digest'), expected['digest'])
                self.assertEqual(descriptor.get('size'), expected['size'])
                self.assertEqual(descriptor['platform']['os'], 'linux')
                self.assertEqual(descriptor['platform']['architecture'], platform.split('/', 1)[1])

        lock_path = self.fixture.out / f'heritage-{TAG}-images.json'
        self.assertTrue(lock_path.is_file())
        data = lock_path.read_bytes()
        lock = json.loads(data)
        self.assertEqual(lock, image_lock.load(data, sha256(data).hexdigest(), self.fixture.source_sha))
        self.assertEqual(lock['schema_version'], 1)
        self.assertEqual(lock['tag'], TAG)
        self.assertEqual(lock['commit'], self.fixture.commit)
        self.assertEqual(lock['archive'], {
            'name': f'heritage-{TAG}.tar.gz',
            'sha256': self.fixture.source_sha,
        })
        for part in COMPONENTS:
            image = lock['images'][part]
            self.assertEqual(image['repository'], f'ghcr.io/qbattersby/heritage-{part}')
            index_bytes = (self.fixture.out / 'index' / part / 'index.json').read_bytes()
            self.assertEqual(image['index'], 'sha256:' + sha256(index_bytes).hexdigest())
            for platform in PLATFORMS:
                source = self.fixture.layouts[(platform, part)]
                self.assertEqual(image['platforms'][platform], {
                    'manifest': source['manifest_desc']['digest'],
                    'config': source['config_desc']['digest'],
                })
        result = self.load_lock()
        if isinstance(result, dict):
            self.assertEqual(result, lock)

    def test_release_build_verify_local_checks_local_image_identity(self):
        manifest = 'sha256:' + '1' * 64
        config = 'sha256:' + '2' * 64
        base = {
            'Id': config,
            'Os': 'linux',
            'Architecture': 'amd64',
            'Config': {'Labels': {}},
        }
        descriptor = {'mediaType': MT_MANIFEST, 'digest': manifest}
        release_build.verify_local(base, manifest, config)
        containerd = {**base, 'Id': manifest, 'Descriptor': descriptor}
        release_build.verify_local(containerd, manifest, config)
        invalid = (
            {**base, 'Id': manifest},
            {**containerd, 'Descriptor': {**descriptor, 'digest': 'sha256:' + '3' * 64}},
            {**containerd, 'Descriptor': {**descriptor, 'mediaType': MT_INDEX}},
            {**base, 'ConfigID': 'sha256:' + '4' * 64},
            {**base, 'Id': 'sha256:' + '5' * 64},
        )
        for info in invalid:
            with self.subTest(info=info), self.assertRaises(SystemExit):
                release_build.verify_local(info, manifest, config)

    def test_rejects_missing_archive(self):
        self.reject_with(lambda f: f.archive_path.unlink())

    def test_rejects_missing_component_layout(self):
        self.reject_with(lambda f: shutil.rmtree(f.layouts[('linux/arm64', 'api')]['dir']))

    def test_rejects_missing_layout_index(self):
        self.reject_with(lambda f: f.layouts[('linux/amd64', 'db')]['index'].unlink())

    def test_rejects_missing_blob(self):
        self.reject_with(lambda f: self.blob_path(
            f.layouts[('linux/amd64', 'app')],
            f.layouts[('linux/amd64', 'app')]['config_desc']).unlink())

    def test_rejects_extra_component_layout(self):
        self.reject_with(lambda f: shutil.copytree(
            f.layouts[('linux/amd64', 'db')]['dir'],
            f.out / 'amd64' / 'unexpected-component'))

    def test_rejects_extra_platform_layout(self):
        def mutate(fixture):
            destination = fixture.out / 'riscv64' / 'db'
            destination.parent.mkdir(parents=True)
            shutil.copytree(fixture.layouts[('linux/amd64', 'db')]['dir'], destination)
        self.reject_with(mutate)

    def test_rejects_extra_index_descriptor(self):
        def mutate(fixture):
            info = fixture.layouts[('linux/arm64', 'backup')]
            index = json.loads(info['index'].read_bytes())
            index['manifests'].append(dict(index['manifests'][0]))
            info['index'].write_bytes(compact(index))
        self.reject_with(mutate)

    def test_rejects_invalid_layout_index_json(self):
        self.reject_with(lambda f: f.layouts[('linux/amd64', 'db')]['index'].write_bytes(b'{'))

    def test_rejects_corrupted_manifest_blob(self):
        def mutate(fixture):
            info = fixture.layouts[('linux/amd64', 'api')]
            path = self.blob_path(info, info['manifest_desc'])
            path.write_bytes(path.read_bytes() + b'\ncorrupt')
        self.reject_with(mutate)

    def test_rejects_corrupted_config_blob(self):
        def mutate(fixture):
            info = fixture.layouts[('linux/arm64', 'app')]
            path = self.blob_path(info, info['config_desc'])
            path.write_bytes(path.read_bytes() + b'\ncorrupt')
        self.reject_with(mutate)

    def test_rejects_corrupted_attestation_blob(self):
        def mutate(fixture):
            info = fixture.layouts[('linux/arm64', 'migrate')]
            path = self.blob_path(info, info['attestation_desc'])
            path.write_bytes(path.read_bytes() + b'\ncorrupt')
        self.reject_with(mutate)

    def test_rejects_index_descriptor_platform_mismatch(self):
        self.reject_with(lambda f: f.write('linux/amd64', 'db', descriptor_arch='arm64'))

    def test_rejects_config_platform_mismatch(self):
        self.reject_with(lambda f: f.write('linux/arm64', 'app', config_arch='amd64'))

    def reject_label(self, key, value=None, missing=False):
        labels = self.fixture.labels('api')
        if missing:
            labels.pop(key)
        else:
            labels[key] = value
        self.fixture.write('linux/amd64', 'api', labels=labels)
        self.assert_rejected()

    def test_rejects_changed_archive_source_label(self):
        self.reject_label('org.heritage.source', 'f' * 64)

    def test_rejects_missing_archive_source_label(self):
        self.reject_label('org.heritage.source', missing=True)

    def test_rejects_changed_component_label(self):
        self.reject_label('org.heritage.component', 'unexpected-component')

    def test_rejects_missing_component_label(self):
        self.reject_label('org.heritage.component', missing=True)

    def test_rejects_changed_image_source_label(self):
        self.reject_label('org.opencontainers.image.source', 'https://example.invalid/heritage')

    def test_rejects_missing_image_source_label(self):
        self.reject_label('org.opencontainers.image.source', missing=True)

    def test_rejects_changed_revision_label(self):
        self.reject_label('org.opencontainers.image.revision', 'b' * 40)

    def test_rejects_missing_revision_label(self):
        self.reject_label('org.opencontainers.image.revision', missing=True)

    def test_rejects_changed_version_label(self):
        self.reject_label('org.opencontainers.image.version', TAG)

    def test_rejects_missing_version_label(self):
        self.reject_label('org.opencontainers.image.version', missing=True)


if __name__ == '__main__':
    unittest.main()
