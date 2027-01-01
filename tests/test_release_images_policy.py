"""Synthetic policy checks for release publishing, attestation and workflow."""
import re
import sys
import unittest
from pathlib import Path
from subprocess import CompletedProcess
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / 'scripts'), str(ROOT / 'tests')]
import image_lock
import release_attest
import release_publish
import test_image_lock

TAG, COMMIT = 'v1.2.3', 'a' * 40
SHA = '3d3c42e5aac5ba805825da76410c181273ba90b1'


def record(tag, **changes):
    return dict({'id': 7, 'tag_name': tag, 'draft': False, 'prerelease': False,
                 'target_commitish': COMMIT, 'assets': []}, **changes)


class _IndexFile:
    def __init__(self, path):
        self.part = Path(path).parent.name

    def read_bytes(self):
        return b'index-' + self.part.encode()


class NewestTests(unittest.TestCase):
    def test_numeric_stable(self):
        for tag, other, expected in (
                ('v1.2.10', 'v1.2.9', True), ('v1.2.9', 'v1.2.10', False),
                ('v1.9.0', 'v1.10.0', False), ('v1.10.0', 'v1.9.0', True)):
            self.assertIs(release_publish.newest(
                tag, [record(tag), record(other)]), expected)
        self.assertIs(release_publish.newest('v2.0.0', []), False)
        ignored = [record('v9.9.9', draft=True), record('v8.8.8', prerelease=True),
                   record('latest'), record('v9.9.9-rc1'), record('1.2.4')]
        self.assertIs(release_publish.newest(
            'v1.2.3', ignored + [record('v1.2.3')]), True)
        self.assertIs(release_publish.newest(
            'v1.2.3', ignored + [record('v1.2.3'), record('v1.2.4')]), False)
        for kind in ('draft', 'prerelease'):
            self.assertIs(release_publish.newest(
                'v1.2.3', [record('v1.2.3', **{kind: True})]), False)


class CheckVersionTests(unittest.TestCase):
    def check(self, code=0, stdout='', stderr=''):
        lock = test_image_lock.make_lock()
        with patch.object(release_publish.subprocess, 'run', return_value=CompletedProcess(
                ['crane'], code, stdout=stdout, stderr=stderr)) as run:
            result = release_publish.check_version(
                lock['images']['api']['repository'], lock['tag'][1:],
                lock['images']['api']['index'])
            self.assertEqual(run.call_count, 1)
        return result

    def test_same_missing_conflict_and_transport(self):
        digest = test_image_lock.make_lock()['images']['api']['index']
        self.assertIs(self.check(stdout=digest + '\n'), True)
        self.assertIs(self.check(stdout='sha256:' + 'b' * 64 + '\n'), False)
        self.assertIs(self.check(code=1, stderr='MANIFEST_UNKNOWN: manifest unknown'), True)
        self.assertIs(self.check(code=1, stderr='dial tcp timeout'), False)


class ReleaseGuardTests(unittest.TestCase):
    def test_draft_and_asset_guards(self):
        good = record(TAG, draft=True)
        self.assertIs(release_publish._find_release(TAG, COMMIT, [good], draft=True), good)
        for change in ({'draft': False}, {'prerelease': True}, {'target_commitish': 'main'},
                       {'tag_name': 'v1.2.4'}, {'id': 0}):
            with self.subTest(change=change), self.assertRaises(SystemExit):
                release_publish._find_release(TAG, COMMIT, [dict(good, **change)], draft=True)
        for releases in ([], [good, good]):
            with self.assertRaises(SystemExit):
                release_publish._find_release(TAG, COMMIT, releases, draft=True)
        release = record(TAG, draft=True)
        with patch.object(release_publish, '_context', return_value=(TAG, COMMIT)), \
                patch.object(release_publish, '_require_token'), \
                patch.object(release_publish, '_load_lock', return_value={}), \
                patch.object(release_publish, '_expected_assets', return_value={}), \
                patch.object(release_publish, '_releases', return_value=[release]), \
                patch.object(release_publish, '_release_assets', return_value=[{'name': 'old'}]), \
                patch.object(release_publish, '_upload_asset') as upload:
            with self.assertRaises(SystemExit):
                release_publish.draft()
            upload.assert_not_called()
        expected = {'heritage.tar.gz': (Path('archive'), 'a' * 64)}
        exact = [{'name': 'heritage.tar.gz', 'digest': 'sha256:' + 'a' * 64}]
        release_publish._verify_assets(exact, expected)
        for assets in ([], exact + [{'name': 'extra', 'digest': 'sha256:' + 'b' * 64}],
                       [{'name': 'heritage.tar.gz', 'digest': 'sha256:' + 'b' * 64}]):
            with self.assertRaises(SystemExit):
                release_publish._verify_assets(assets, expected)

    def test_version_refuses_existing_tag_before_writing(self):
        lock = test_image_lock.make_lock()
        with patch.object(release_publish, '_context', return_value=(TAG, COMMIT)), \
                patch.object(release_publish, '_load_lock', return_value=lock), \
                patch.object(release_publish, '_remote_index'), \
                patch.object(release_publish, '_remote_version',
                             side_effect=[None, lock['images']['backup']['index']]) as remote, \
                patch.object(release_publish, '_crane') as crane:
            with self.assertRaises(SystemExit):
                release_publish.version()
            self.assertEqual(remote.call_count, 2)
            crane.assert_not_called()

    def base_env(self, **changes):
        env = {
            'RELEASE': 'true',
            'GITHUB_REPOSITORY': 'qbattersby/heritage',
            'GITHUB_REF_NAME': TAG,
            'GITHUB_SHA': COMMIT,
            'GITHUB_EVENT_NAME': 'workflow_dispatch',
            'GITHUB_REF_TYPE': 'tag',
            'GITHUB_REF': f'refs/tags/{TAG}',
            'GITHUB_REF_PROTECTED': 'true',
        }
        env.update(changes)
        return env

    def test_dry_run_context_and_rejections(self):
        dry_run = self.base_env(RELEASE='false')
        with patch.dict(release_publish.os.environ, dry_run, clear=True):
            self.assertEqual(release_publish._context(require_release=False), (TAG, COMMIT))
            with self.assertRaises(SystemExit):
                release_publish._context()
        for change in ({'GITHUB_EVENT_NAME': 'pull_request'},
                       {'GITHUB_REPOSITORY': 'fork/heritage'},
                       {'GITHUB_REF_NAME': 'v1.2'},
                       {'GITHUB_REF': 'refs/heads/main'},
                       {'GITHUB_REF_PROTECTED': 'false'}):
            with self.subTest(change=change), patch.dict(
                    release_publish.os.environ, self.base_env(**change), clear=True):
                with self.assertRaises(SystemExit):
                    release_publish._context(require_release=False)


class StagePreflightTests(unittest.TestCase):
    def stage_calls(self, fifth_result):
        lock = test_image_lock.make_lock()
        bare = lock['tag'][1:]
        parts = image_lock.COMPONENTS
        calls = []

        def run(args, **_kwargs):
            calls.append(list(args))
            if args[1] != 'digest':
                raise AssertionError('stage pushed before version preflight completed')
            part = args[2].rsplit(':', 1)[0].rsplit('-', 1)[1]
            if part == parts[-1]:
                return fifth_result(args)
            return CompletedProcess(
                args, 1, stdout='', stderr='MANIFEST_UNKNOWN: manifest unknown\n')

        with patch.object(release_publish, '_context', return_value=(TAG, COMMIT)), \
                patch.object(release_publish, '_load_lock', return_value=lock), \
                patch.object(release_publish, '_dir',
                             side_effect=lambda path, label: Path(path)), \
                patch.object(release_publish, '_file',
                             side_effect=lambda path, label: _IndexFile(path)), \
                patch.object(release_publish.subprocess, 'run', side_effect=run) as process:
            with self.assertRaises(SystemExit):
                release_publish.stage()
            self.assertEqual(process.call_count, len(parts))
        self.assertFalse(any('push' in call for call in calls))
        self.assertEqual(calls, [
            ['crane', 'digest', lock['images'][part]['repository'] + ':' + bare]
            for part in parts])

    def test_conflicting_fifth_version_tag_prevents_all_stage_pushes(self):
        self.stage_calls(lambda args: CompletedProcess(
            args, 0, stdout='sha256:' + 'b' * 64 + '\n', stderr=''))

    def test_unknown_auth_error_on_fifth_version_check_prevents_pushes(self):
        self.stage_calls(lambda args: CompletedProcess(
            args, 1, stdout='', stderr='denied: requested access to the resource is denied\n'))


class AttestTests(unittest.TestCase):
    def test_exact_27_subjects(self):
        lock = test_image_lock.make_lock()
        tag = lock['tag']
        blank = {'path': '', 'name': '', 'digest': '', 'sbom': ''}
        expected = [dict(blank, id='archive', path=f'out/heritage-{tag}.tar.gz'),
                    dict(blank, id='image-lock', path=f'out/heritage-{tag}-images.json')]
        for part in image_lock.COMPONENTS:
            image = lock['images'][part]
            repository = image['repository']
            expected.append(dict(blank, id=f'{part}-index', name=repository,
                                 digest=image['index']))
            for platform, entry in image['platforms'].items():
                arch = platform.split('/', 1)[1]
                manifest = entry['manifest']
                expected += [
                    dict(blank, id=f'{part}-{arch}', name=repository, digest=manifest),
                    dict(blank, id=f'{part}-{arch}-sbom', name=repository, digest=manifest,
                         sbom=f'out/{arch}/{part}.spdx.json')]
        self.assertEqual(len(expected), 27)
        self.assertEqual({item['id']: item for item in release_attest.subjects(lock)},
                         {item['id']: item for item in expected})


class WorkflowTests(unittest.TestCase):
    def setUp(self):
        self.code = '\n'.join(line.split('#', 1)[0].rstrip() for line in (
            ROOT / '.github/workflows/release-images.yml').read_text().splitlines())

    def test_manual_dry_run_guards_and_pins(self):
        on_block = re.search(r'(?ms)^on:\s*\n(.*?)(?=^\S)', self.code).group(1)
        self.assertEqual(set(re.findall(r'(?m)^  ([A-Za-z0-9_-]+):', on_block)),
                         {'workflow_dispatch'})
        self.assertIn('default: false', on_block)
        self.assertNotIn('default: true', on_block)
        self.assertNotIn('pull_request', self.code)
        body = self.code.split('\njobs:\n', 1)[1]
        jobs = {m.group(1): m.group(2) for m in re.finditer(
            r'(?ms)^  ([A-Za-z0-9_-]+):\s*\n(.*?)(?=^  [A-Za-z0-9_-]+:\s*$|\Z)', body)}
        writes = {name: block for name, block in jobs.items()
                  if re.search(r'(?m)^\s+[A-Za-z0-9_-]+:\s*write\s*$', block)
                  or 'permissions: write-all' in block}
        self.assertTrue(writes)
        for name, block in writes.items():
            with self.subTest(job=name):
                guard = re.search(r'(?m)^    if:\s*(.+)$', block).group(1)
                self.assertIn('inputs.release == true', guard)
                self.assertIn("github.repository == 'qbattersby/heritage'", guard)
                self.assertNotIn('pull_request', guard)
                self.assertRegex(block, r'(?m)^    environment:\s*release\s*$')
        for action in re.findall(
                r'(?m)^\s*(?:-\s+)?(?:&\w+\s+)?uses:\s*(?:&\w+\s+)?(\S+)', self.code):
            if not action.startswith(('*', './')):
                self.assertRegex(action, r'^[A-Za-z0-9_.-]+/[A-Za-z0-9_./-]+@[0-9a-f]{40}$')
        steps = re.split(r'(?m)^(?=\s*- )', self.code)
        checkouts = [step for step in steps if re.search(
            r'uses:\s*(?:&\w+\s+)?actions/checkout@', step)]
        self.assertTrue(checkouts)
        for step in checkouts:
            self.assertRegex(step, r'actions/checkout@' + SHA + r'\b')
            self.assertRegex(step, r'persist-credentials:\s*false')


class SourcePolicyTests(unittest.TestCase):
    def test_crane_push_index_does_not_use_by_digest(self):
        source = (ROOT / 'scripts/release_publish.py').read_text()
        self.assertIn('"push", "--index"', source)
        self.assertNotIn('--by-digest', source)


if __name__ == '__main__':
    unittest.main()
