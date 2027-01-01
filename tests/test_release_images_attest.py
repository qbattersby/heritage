"""Synthetic checks for verifying one release attestation bundle."""
import base64
from contextlib import chdir
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

TESTS = Path(__file__).resolve().parent
sys.path.insert(0, str(TESTS.parent / 'scripts'))
sys.path.insert(0, str(TESTS))

import image_lock
import release_attest
import test_image_lock

ID = 'api-amd64-sbom'
PART = 'api'
ARCH = 'amd64'


def annotation(text):
    return {
        'annotationDate': '2026-01-01T00:00:00Z',
        'annotationType': 'OTHER',
        'annotator': 'Tool: trivy',
        'comment': text,
    }


def container(document):
    return next(package for package in document['packages']
                if package.get('primaryPackagePurpose') == 'CONTAINER')


def spdx_document(lock, *, part=PART, arch=ARCH, image_id=None, component=None,
                  source=None, purpose='CONTAINER'):
    platform = f'linux/{arch}'
    digests = lock['images'][part]['platforms'][platform]
    if image_id is None:
        image_id = digests['config']
    if component is None:
        component = part
    if source is None:
        source = lock['archive']['sha256']
    return {
        'spdxVersion': 'SPDX-2.3',
        'dataLicense': 'CC0-1.0',
        'SPDXID': 'SPDXRef-DOCUMENT',
        'name': f'heritage-{part}',
        'documentNamespace': f'https://example.invalid/spdx/{part}-{arch}',
        'creationInfo': {
            'created': '2026-01-01T00:00:00Z',
            'creators': ['Tool: heritage-test'],
        },
        'packages': [
            {
                'SPDXID': 'SPDXRef-Container',
                'name': f'heritage-{part}',
                'primaryPackagePurpose': purpose,
                'annotations': [
                    annotation(f'ImageID: {image_id}'),
                    annotation(f'Labels:org.heritage.component: {component}'),
                    annotation(f'Labels:org.heritage.source: {source}'),
                    annotation('Labels:org.opencontainers.image.source: '
                               'https://github.com/qbattersby/heritage'),
                    annotation('RepoDigests: ghcr.io/qbattersby/heritage-api@sha256:'
                               + '0' * 64),
                ],
            },
            {
                'SPDXID': 'SPDXRef-OperatingSystem',
                'name': 'debian',
                'primaryPackagePurpose': 'OPERATING-SYSTEM',
            },
        ],
        'relationships': [
            {
                'spdxElementId': 'SPDXRef-DOCUMENT',
                'relationshipType': 'DESCRIBES',
                'relatedSpdxElement': 'SPDXRef-Container',
            },
            {
                'spdxElementId': 'SPDXRef-Container',
                'relationshipType': 'CONTAINS',
                'relatedSpdxElement': 'SPDXRef-OperatingSystem',
            },
        ],
    }


def statement(lock, *, predicate=None, sha256=None,
              predicate_type='https://spdx.dev/Document/v2.3'):
    image = lock['images'][PART]
    digest = image['platforms'][f'linux/{ARCH}']['manifest'].split(':', 1)[1]
    return {
        '_type': 'https://in-toto.io/Statement/v0.1',
        'subject': [{
            'name': image['repository'],
            'digest': {'sha256': digest if sha256 is None else sha256},
        }],
        'predicateType': predicate_type,
        'predicate': spdx_document(lock) if predicate is None else predicate,
    }


def bundle_bytes(document):
    payload = json.dumps(document, separators=(',', ':')).encode('utf-8')
    return json.dumps({
        'mediaType': 'application/vnd.dev.sigstore.bundle+json;version=0.2',
        'dsseEnvelope': {
            'payloadType': 'application/vnd.in-toto+json',
            'payload': base64.b64encode(payload).decode('ascii'),
            'signatures': [{'sig': 'synthetic-signature'}],
        },
    }, separators=(',', ':')).encode('utf-8') + b'\n'


class ReleaseAttestVerifyTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(chdir(self.root))
        self.lock = test_image_lock.make_lock()
        self.write_sbom(spdx_document(self.lock))
        self.enterContext(patch.object(release_attest.release_oci, 'load_lock',
                                       return_value=self.lock))
        for target, name in ((subprocess, 'Popen'), (subprocess, 'run'),
                             (os, 'system'), (os, 'popen')):
            self.enterContext(patch.object(target, name,
                                           side_effect=AssertionError('real subprocess')))

    def sbom_path(self, arch=ARCH, part=PART):
        return self.root / f'out/{arch}/{part}.spdx.json'

    def write_sbom(self, document, arch=ARCH, part=PART):
        path = self.sbom_path(arch, part)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(document), encoding='utf-8')
        return path

    def write_all_sboms(self):
        for part in image_lock.COMPONENTS:
            for platform in image_lock.PLATFORMS:
                arch = platform.split('/', 1)[1]
                self.write_sbom(spdx_document(self.lock, part=part, arch=arch),
                                arch=arch, part=part)

    def expected_command(self, bundle):
        image = self.lock['images']['api']
        return [
            'gh', 'attestation', 'verify',
            f"oci://{image['repository']}@{image['platforms']['linux/amd64']['manifest']}",
            '--repo', 'qbattersby/heritage',
            '--signer-workflow', 'qbattersby/heritage/.github/workflows/release-images.yml',
            '--source-ref', f"refs/tags/{self.lock['tag']}",
            '--source-digest', self.lock['commit'],
            '--predicate-type', 'https://spdx.dev/Document/v2.3',
            '--bundle', str(bundle),
        ]

    def patch_run(self, calls, *, fail=False):
        def run(command, *args, **kwargs):
            calls.append(command)
            if fail and kwargs.get('check'):
                raise subprocess.CalledProcessError(1, command, stderr=b'boom\n')
            return subprocess.CompletedProcess(
                command, 1 if fail else 0, b'', b'boom\n' if fail else b'')
        return patch.object(release_attest.subprocess, 'run', side_effect=run)

    def assert_rejected(self, data, *, fail=False):
        path = self.root / 'bundle.jsonl'
        path.write_bytes(data)
        calls = []
        with self.assertRaises(SystemExit):
            with self.patch_run(calls, fail=fail):
                release_attest.verify(ID, str(path))
        return calls

    def assert_sbom_rejected(self, document):
        self.write_sbom(document)
        calls = self.assert_rejected(bundle_bytes(statement(self.lock, predicate=document)))
        self.assertEqual(calls, [])

    def test_accepts_single_signed_sbom_bundle(self):
        data = bundle_bytes(statement(self.lock))
        path = self.root / 'bundle.jsonl'
        path.write_bytes(data)
        calls = []
        with self.patch_run(calls):
            release_attest.verify(ID, str(path))
        self.assertEqual(calls, [self.expected_command(path)])
        self.assertEqual((self.root / 'out/bundles/api-amd64-sbom.jsonl').read_bytes(), data)

    def test_accepts_manifest_digest_as_image_id(self):
        manifest = self.lock['images'][PART]['platforms'][f'linux/{ARCH}']['manifest']
        document = spdx_document(self.lock, image_id=manifest)
        self.write_sbom(document)
        data = bundle_bytes(statement(self.lock, predicate=document))
        path = self.root / 'bundle.jsonl'
        path.write_bytes(data)
        calls = []
        with self.patch_run(calls):
            release_attest.verify(ID, str(path))
        self.assertEqual(calls, [self.expected_command(path)])
        self.assertEqual((self.root / 'out/bundles/api-amd64-sbom.jsonl').read_bytes(), data)

    def test_accepts_supplied_lock_in_verify_subject(self):
        data = bundle_bytes(statement(self.lock))
        path = self.root / 'bundle.jsonl'
        path.write_bytes(data)
        calls = []
        with patch.object(release_attest.release_oci, 'load_lock',
                          side_effect=AssertionError('unexpected load_lock')):
            with self.patch_run(calls):
                release_attest.verify_subject(self.lock, ID, str(path))
        self.assertEqual(calls, [self.expected_command(path)])

    def test_rejects_unversioned_sbom_predicate(self):
        path = self.root / 'bundle.jsonl'
        path.write_bytes(bundle_bytes(
            statement(self.lock, predicate_type='https://spdx.dev/Document')))
        calls = []
        with self.assertRaises(SystemExit):
            with self.patch_run(calls):
                release_attest.verify(ID, str(path))
        self.assertEqual(calls, [self.expected_command(path)])
        self.assertFalse((self.root / 'out/bundles/api-amd64-sbom.jsonl').exists())

    def test_rejects_wrong_version_sbom_predicate(self):
        path = self.root / 'bundle.jsonl'
        path.write_bytes(bundle_bytes(
            statement(self.lock, predicate_type='https://spdx.dev/Document/v2.2')))
        calls = []
        with self.assertRaises(SystemExit):
            with self.patch_run(calls):
                release_attest.verify(ID, str(path))
        self.assertEqual(calls, [self.expected_command(path)])
        self.assertFalse((self.root / 'out/bundles/api-amd64-sbom.jsonl').exists())

    def test_rejects_non_spdx_2_3_document_version(self):
        for version in ('SPDX', 'SPDX-2.2', 'SPDX-3.0'):
            with self.subTest(version=version):
                self.root.joinpath('out/bundles/api-amd64-sbom.jsonl').unlink(
                    missing_ok=True)
                document = spdx_document(self.lock)
                document['spdxVersion'] = version
                self.assert_sbom_rejected(document)

    def test_rejects_wrong_predicate_contents(self):
        predicate = spdx_document(self.lock)
        predicate['packages'][0]['name'] = 'different-package'
        self.assert_rejected(bundle_bytes(statement(self.lock, predicate=predicate)))

    def test_rejects_wrong_subject_digest(self):
        self.assert_rejected(bundle_bytes(statement(self.lock, sha256='0' * 64)))

    def test_rejects_appended_unsigned_second_json(self):
        unsigned = json.dumps(statement(self.lock), separators=(',', ':')).encode('utf-8')
        self.assert_rejected(bundle_bytes(statement(self.lock)) + unsigned + b'\n')

    def test_rejects_failed_gh_verification(self):
        calls = self.assert_rejected(bundle_bytes(statement(self.lock)), fail=True)
        self.assertEqual(calls, [self.expected_command(self.root / 'bundle.jsonl')])
        self.assertFalse((self.root / 'out/bundles/api-amd64-sbom.jsonl').exists())

    def test_rejects_swapped_arch_sbom(self):
        self.assert_sbom_rejected(spdx_document(self.lock, arch='arm64'))

    def test_rejects_swapped_component_sbom(self):
        self.assert_sbom_rejected(spdx_document(self.lock, part='db'))

    def test_rejects_stale_image_id(self):
        self.assert_sbom_rejected(spdx_document(self.lock, image_id='sha256:' + 'a' * 64))

    def test_rejects_missing_image_id(self):
        document = spdx_document(self.lock)
        container(document)['annotations'] = [
            item for item in container(document)['annotations']
            if not item['comment'].startswith('ImageID:')]
        self.assert_sbom_rejected(document)

    def test_rejects_ambiguous_image_id(self):
        document = spdx_document(self.lock)
        manifest = self.lock['images'][PART]['platforms'][f'linux/{ARCH}']['manifest']
        container(document)['annotations'].append(annotation(f'ImageID: {manifest}'))
        self.assert_sbom_rejected(document)

    def test_rejects_missing_component_label(self):
        document = spdx_document(self.lock)
        container(document)['annotations'] = [
            item for item in container(document)['annotations']
            if not item['comment'].startswith('Labels:org.heritage.component:')]
        self.assert_sbom_rejected(document)

    def test_rejects_wrong_source_label(self):
        self.assert_sbom_rejected(spdx_document(self.lock, source='f' * 64))

    def test_rejects_missing_describes_relationship(self):
        document = spdx_document(self.lock)
        document['relationships'] = [item for item in document['relationships']
                                     if item['relationshipType'] != 'DESCRIBES']
        self.assert_sbom_rejected(document)

    def test_rejects_duplicate_describes_relationship(self):
        document = spdx_document(self.lock)
        document['relationships'].append(dict(document['relationships'][0]))
        self.assert_sbom_rejected(document)

    def test_rejects_multiple_container_packages(self):
        document = spdx_document(self.lock)
        duplicate = dict(container(document))
        duplicate['SPDXID'] = 'SPDXRef-OtherContainer'
        document['packages'].append(duplicate)
        self.assert_sbom_rejected(document)

    def test_matrix_accepts_matching_sboms(self):
        self.write_all_sboms()
        manifest = self.lock['images']['app']['platforms']['linux/arm64']['manifest']
        self.write_sbom(spdx_document(self.lock, part='app', arch='arm64', image_id=manifest),
                        arch='arm64', part='app')
        output = self.root / 'github-output'
        with patch.dict(os.environ, {'GITHUB_OUTPUT': str(output)}):
            release_attest.matrix()
        line, = output.read_text(encoding='utf-8').splitlines()
        self.assertTrue(line.startswith('matrix='))
        self.assertEqual(json.loads(line[len('matrix='):]),
                         {'include': release_attest.subjects(self.lock)})

    def test_matrix_rejects_swapped_arch_sbom(self):
        self.write_all_sboms()
        self.write_sbom(spdx_document(self.lock, arch='amd64'), arch='arm64')
        output = self.root / 'github-output'
        with self.assertRaises(SystemExit):
            with patch.dict(os.environ, {'GITHUB_OUTPUT': str(output)}):
                release_attest.matrix()
        self.assertFalse(output.exists())

    def test_matrix_rejects_stale_image_id(self):
        self.write_all_sboms()
        self.write_sbom(spdx_document(self.lock, image_id='sha256:' + 'a' * 64))
        output = self.root / 'github-output'
        with self.assertRaises(SystemExit):
            with patch.dict(os.environ, {'GITHUB_OUTPUT': str(output)}):
                release_attest.matrix()
        self.assertFalse(output.exists())

    def test_matrix_rejects_missing_image_id(self):
        self.write_all_sboms()
        document = spdx_document(self.lock)
        container(document)['annotations'] = [
            item for item in container(document)['annotations']
            if not item['comment'].startswith('ImageID:')]
        self.write_sbom(document)
        output = self.root / 'github-output'
        with self.assertRaises(SystemExit):
            with patch.dict(os.environ, {'GITHUB_OUTPUT': str(output)}):
                release_attest.matrix()
        self.assertFalse(output.exists())


if __name__ == '__main__':
    unittest.main()
