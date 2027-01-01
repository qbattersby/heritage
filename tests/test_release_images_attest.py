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

import release_attest
import test_image_lock

ID = 'api-amd64-sbom'


def spdx_document():
    return {
        'spdxVersion': 'SPDX-2.3',
        'dataLicense': 'CC0-1.0',
        'SPDXID': 'SPDXRef-DOCUMENT',
        'name': 'heritage-api',
        'documentNamespace': 'https://example.invalid/spdx/api',
        'creationInfo': {
            'created': '2026-01-01T00:00:00Z',
            'creators': ['Tool: heritage-test'],
        },
        'packages': [{'SPDXID': 'SPDXRef-Package', 'name': 'heritage-api'}],
    }


def statement(lock, *, predicate=None, sha256=None):
    image = lock['images']['api']
    digest = image['platforms']['linux/amd64']['manifest'].split(':', 1)[1]
    return {
        '_type': 'https://in-toto.io/Statement/v0.1',
        'subject': [{
            'name': image['repository'],
            'digest': {'sha256': digest if sha256 is None else sha256},
        }],
        'predicateType': 'https://spdx.dev/Document',
        'predicate': spdx_document() if predicate is None else predicate,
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
        spdx_path = self.root / 'out/amd64/api.spdx.json'
        spdx_path.parent.mkdir(parents=True)
        spdx_path.write_text(json.dumps(spdx_document()), encoding='utf-8')
        self.enterContext(patch.object(release_attest.release_oci, 'load_lock',
                                       return_value=self.lock))
        for target, name in ((subprocess, 'Popen'), (subprocess, 'run'),
                             (os, 'system'), (os, 'popen')):
            self.enterContext(patch.object(target, name,
                                           side_effect=AssertionError('real subprocess')))

    def expected_command(self, bundle):
        image = self.lock['images']['api']
        return [
            'gh', 'attestation', 'verify',
            f"oci://{image['repository']}@{image['platforms']['linux/amd64']['manifest']}",
            '--repo', 'qbattersby/heritage',
            '--signer-workflow', 'qbattersby/heritage/.github/workflows/release-images.yml',
            '--source-ref', f"refs/tags/{self.lock['tag']}",
            '--source-digest', self.lock['commit'],
            '--predicate-type', 'https://spdx.dev/Document',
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

    def test_accepts_single_signed_sbom_bundle(self):
        data = bundle_bytes(statement(self.lock))
        path = self.root / 'bundle.jsonl'
        path.write_bytes(data)
        calls = []
        with self.patch_run(calls):
            release_attest.verify(ID, str(path))
        self.assertEqual(calls, [self.expected_command(path)])
        self.assertEqual((self.root / 'out/bundles/api-amd64-sbom.jsonl').read_bytes(), data)

    def test_rejects_wrong_predicate_contents(self):
        predicate = spdx_document()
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


if __name__ == '__main__':
    unittest.main()
