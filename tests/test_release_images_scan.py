"""Synthetic report-validation checks for release image scanning."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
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


if __name__ == '__main__':
    unittest.main()
