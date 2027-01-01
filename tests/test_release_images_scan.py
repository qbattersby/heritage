"""Synthetic report-validation checks for release image scanning."""
import json
import os
from pathlib import Path
from subprocess import CompletedProcess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import release_build
import release_scan

IMAGE_ID = 'sha256:' + 'a' * 64
ARCH = 'amd64'


def report():
    return {
        'SchemaVersion': 2, 'ArtifactType': 'container_image',
        'Metadata': {
            'ImageID': IMAGE_ID,
            'ImageConfig': {'os': 'linux', 'architecture': ARCH},
            'OS': {'Family': 'debian'},
        },
        'Results': [{
            'Target': 'debian', 'Class': 'os-pkgs', 'Type': 'debian',
            'Packages': [{'ID': 'openssl', 'Name': 'openssl', 'Version': '3.0'}],
        }],
    }


class ReleaseScanReportTests(unittest.TestCase):
    def assert_accepted(self, document, image_id=IMAGE_ID, arch=ARCH):
        try:
            result = release_scan.check_report(document, image_id, arch)
        except SystemExit as error:
            self.fail(f'check_report rejected a clean report: {error}')
        self.assertIsNot(result, False)

    def assert_rejected(self, document, image_id=IMAGE_ID, arch=ARCH):
        try:
            result = release_scan.check_report(document, image_id, arch)
        except SystemExit as error:
            self.assertNotIn(error.code, (None, 0))
            return
        except (AssertionError, ValueError):
            return
        rejected = result is False or (isinstance(result, int)
                                       and not isinstance(result, bool) and result)
        self.assertTrue(rejected, f'check_report accepted an invalid report: {result!r}')

    def test_accepts_report_without_findings(self):
        self.assert_accepted(report())

    def test_rejects_blocking_vulnerabilities_and_low_secret(self):
        cases = (
            ('Vulnerabilities', {'VulnerabilityID': 'CVE-2026-0001', 'Severity': 'HIGH'}),
            ('Vulnerabilities', {'VulnerabilityID': 'CVE-2026-0002', 'Severity': 'CRITICAL'}),
            ('Secrets', {'RuleID': 'generic-api-key', 'Severity': 'LOW'}),
        )
        for field, finding in cases:
            with self.subTest(field=field, severity=finding['Severity']):
                document = report()
                document['Results'][0][field] = [finding]
                self.assert_rejected(document)

    def test_rejects_report_without_packages_or_results(self):
        for label, mutate in (
            ('empty packages', lambda d: d['Results'][0].update(Packages=[])),
            ('missing packages', lambda d: d['Results'][0].pop('Packages')),
            ('empty results', lambda d: d.update(Results=[])),
        ):
            with self.subTest(case=label):
                document = report()
                mutate(document)
                self.assert_rejected(document)
        document = report()
        del document['Results']
        self.assert_rejected(document)

    def test_rejects_wrong_image_or_arch(self):
        for label, mutate in (
            ('wrong image', lambda d: d['Metadata'].update(ImageID='sha256:' + 'b' * 64)),
            ('wrong arch', lambda d: d['Metadata']['ImageConfig'].update(architecture='arm64')),
            ('wrong os', lambda d: d['Metadata']['ImageConfig'].update(os='darwin')),
        ):
            with self.subTest(case=label):
                document = report()
                mutate(document)
                self.assert_rejected(document)

    def test_rejects_nonempty_error_indicators_on_report_and_results(self):
        cases = (
            ('report Error', lambda d: d.update(Error='partial scan')),
            ('report Errors', lambda d: d.update(Errors=['partial scan'])),
            ('result Error', lambda d: d['Results'][0].update(Error='unreadable target')),
            ('result Errors', lambda d: d['Results'][0].update(Errors=['unreadable target'])),
        )
        for label, mutate in cases:
            with self.subTest(case=label):
                document = report()
                mutate(document)
                self.assert_rejected(document)
        for empty in (None, '', [], {}):
            with self.subTest(empty=empty):
                document = report()
                document['Error'] = empty
                document['Results'][0]['Errors'] = empty
                self.assert_accepted(document)

    def test_lockfile_reports_reject_error_indicators(self):
        lock = {
            'SchemaVersion': 2,
            'Results': [{
                'Target': 'pnpm-lock.yaml', 'Class': 'lang-pkgs', 'Type': 'pnpm',
                'Packages': [{'Name': 'left-pad', 'Version': '1.3.0',
                              'Identifier': {'PURL': 'pkg:npm/left-pad@1.3.0'}}],
            }],
        }
        self.assertEqual(len(release_scan._npm_packages(lock)), 1)
        for label, mutate in (
            ('report Error', lambda d: d.update(Error='partial scan')),
            ('report Errors', lambda d: d.update(Errors=['partial scan'])),
            ('result Error', lambda d: d['Results'][0].update(Error='partial scan')),
            ('result Errors', lambda d: d['Results'][0].update(Errors=['partial scan'])),
        ):
            with self.subTest(case=label):
                document = json.loads(json.dumps(lock))
                mutate(document)
                with self.assertRaises(SystemExit):
                    release_scan._npm_packages(document)


class ReleaseScanIsolationTests(unittest.TestCase):
    def test_source_snapshot_scan_uses_isolated_empty_working_directory(self):
        files = {
            'heritage': b'#!/bin/sh\n',
            'application/apps/heritage-app/src/a.ts': b'export const a = 1;\n',
            'nested/data.json': b'{"ok": true}\n',
        }
        seen = {}

        def fake_run(command, **kwargs):
            target = Path(command[-1])
            seen['command'] = command
            seen['kwargs'] = kwargs
            seen['target'] = target
            seen['work'] = Path(kwargs['cwd'])
            seen['work_empty'] = list(Path(kwargs['cwd']).iterdir()) == []
            seen['files'] = {
                str(path.relative_to(target)): path.read_bytes()
                for path in target.rglob('*') if path.is_file()
            }
            return CompletedProcess(command, 0, stdout=b'', stderr=b'')

        with patch.dict(release_scan.os.environ, {
                'TRIVY_IGNOREFILE': '/tmp/ignored', 'trivy_skip_files': 'secret',
                'DOCKER_HOST': 'unix:///var/run/docker.sock',
                'DOCKER_CONFIG': '/home/runner/.docker', 'PATH': '/opt/bin:/usr/bin',
                'HOME': '/home/runner', 'GITHUB_SHA': 'a' * 40}, clear=True), \
                patch.object(release_scan.shutil, 'which', return_value='/opt/bin/trivy'), \
                patch.object(release_scan.subprocess, 'run', side_effect=fake_run):
            release_scan.scan_source(files)

        command = seen['command']
        self.assertEqual(command[0], '/opt/bin/trivy')
        self.assertEqual(command[1], 'fs')
        self.assertEqual(command[command.index('--scanners') + 1], 'secret')
        self.assertEqual(command[command.index('--exit-code') + 1], '1')
        self.assertNotIn('--ignorefile', command)
        for value in (seen['kwargs']['cwd'],
                      command[command.index('--cache-dir') + 1], command[-1]):
            self.assertTrue(os.path.isabs(value), value)
        env = seen['kwargs']['env']
        self.assertFalse(any(key.upper().startswith('TRIVY_') for key in env))
        self.assertEqual(env['DOCKER_HOST'], 'unix:///var/run/docker.sock')
        self.assertEqual(env['DOCKER_CONFIG'], '/home/runner/.docker')
        self.assertEqual(env['PATH'], '/opt/bin:/usr/bin')
        self.assertEqual(env['HOME'], '/home/runner')
        self.assertEqual(env['GITHUB_SHA'], 'a' * 40)
        self.assertTrue(seen['work'].is_absolute())
        self.assertTrue(seen['work_empty'])
        self.assertNotEqual(seen['work'], seen['target'])
        self.assertTrue(seen['target'].is_absolute())
        self.assertEqual(seen['files'], files)

    def test_source_scan_failure_does_not_reveal_scanner_output(self):
        marker = 'SECRET-TOKEN-VALUE'

        def fake_run(command, **kwargs):
            raise release_scan.subprocess.CalledProcessError(
                1, command, output=f'leaked {marker}'.encode(),
                stderr=f'leaked {marker}'.encode())

        with patch.object(release_scan.shutil, 'which', return_value='/opt/bin/trivy'), \
                patch.object(release_scan.subprocess, 'run', side_effect=fake_run), \
                patch('builtins.print') as printed:
            with self.assertRaises(SystemExit) as error:
                release_scan.scan_source({'heritage': b'x'})
        self.assertNotIn(marker, str(error.exception))
        for call in printed.call_args_list:
            self.assertNotIn(marker, str(call))

    def test_source_snapshot_rejects_unsafe_paths_and_symlinks(self):
        with patch.object(release_scan.shutil, 'which', return_value='/opt/bin/trivy'), \
                patch.object(release_scan.subprocess, 'run') as run:
            for name in ('../escape', '/absolute', '', 'a/../b', 'a/./b'):
                with self.subTest(name=name), self.assertRaises(SystemExit):
                    release_scan.scan_source({name: b'x'})
            run.assert_not_called()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'real').mkdir()
            (root / 'link').symlink_to(root / 'real', target_is_directory=True)
            with self.assertRaises(SystemExit):
                release_scan._write_snapshot(root, {'link/file.txt': b'x'})


class ReleaseBuildSourceGateTests(unittest.TestCase):
    def test_build_release_scans_source_once_per_platform(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        out = root / 'out'
        out.mkdir()
        (out / 'heritage-v1.2.3.tar.gz').write_bytes(b'archive')
        (out / 'SHA256SUMS').write_bytes(b'sums')
        files = {'heritage': b'source'}
        events = []
        source_calls = []

        class Builder:
            def __enter__(self):
                return ['docker', 'buildx', 'build', '--load']

            def __exit__(self, *args):
                return False

        def build_component(args, work, part, source, oci=None):
            events.append(('build', part))
            (out / 'amd64' / part).mkdir(parents=True, exist_ok=True)

        with patch.object(release_build, 'ROOT', root), \
                patch.dict(release_build.os.environ, {
                    'GITHUB_REF_NAME': 'v1.2.3', 'GITHUB_SHA': 'a' * 40}, clear=True), \
                patch.object(release_build.release, 'snapshot', return_value=files), \
                patch.object(release_build.release, 'workspace'), \
                patch.object(release_build, '_verify_archive'), \
                patch.object(release_build, '_verify_sums'), \
                patch.object(release_build, '_native'), \
                patch.object(release_build, '_pinned_images', return_value=[]), \
                patch.object(release_build, '_preflight_indexes'), \
                patch.object(release_build.images, 'installation_builder', return_value=Builder()), \
                patch.object(release_build.images, 'build_component', side_effect=build_component), \
                patch.object(release_build.images, 'tag', return_value='local/ref'), \
                patch.object(release_build.release_oci, 'child', return_value={}), \
                patch.object(release_build, '_load_child',
                             return_value=('sha256:' + 'a' * 64, 'sha256:' + 'b' * 64)), \
                patch.object(release_build.release_scan, 'scan_source',
                             side_effect=lambda value: (source_calls.append(value),
                                                         events.append('source'))[1]), \
                patch.object(release_build.release_scan, 'scan',
                             side_effect=lambda *args: events.append(('scan', args[0]))):
            release_build.build_release('amd64')
        self.assertEqual(source_calls, [files])
        self.assertEqual(events.count('source'), 1)
        self.assertLess(events.index('source'), events.index(('build', 'db')))
        self.assertEqual([event for event in events
                          if isinstance(event, tuple) and event[0] == 'build'],
                         [('build', part) for part in release_build.images.COMPONENTS])


if __name__ == '__main__':
    unittest.main()
