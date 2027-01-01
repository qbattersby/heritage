"""Offline checks for the one-time v0.7.1 recovery."""
from base64 import b64encode
from hashlib import sha256
from io import BytesIO
import json
import os
from pathlib import Path
import stat
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import recover_inputs as inputs
import release_publish as p
import test_image_lock

COMMIT = "710d408c2d2ef729f3ddefc6847567e480362957"


class RecoveryGuards(unittest.TestCase):
    def test_wrong_context_stops_every_phase_before_network(self):
        import recover_071 as recovery
        context = dict(GITHUB_REPOSITORY="qbattersby/heritage", GITHUB_ACTOR="qbattersby",
                       GITHUB_TRIGGERING_ACTOR="qbattersby", GITHUB_EVENT_NAME="workflow_dispatch",
                       GITHUB_REF="refs/heads/main", GITHUB_SHA="a" * 40, GH_TOKEN="offline")
        with patch.object(inputs.subprocess, "run", side_effect=AssertionError("network")):
            for phase in ("verify", "draft", "version", "publish", "latest"):
                for key in ("GITHUB_REPOSITORY", "GITHUB_ACTOR", "GITHUB_TRIGGERING_ACTOR",
                            "GITHUB_EVENT_NAME", "GITHUB_REF"):
                    with self.subTest(phase=phase, key=key), patch.dict(
                            os.environ, {**context, key: "invalid"}, clear=True):
                        with self.assertRaises(SystemExit):
                            recovery.main([phase])


class RecoveryInputs(unittest.TestCase):
    def test_original_attempt_and_all_nine_gates(self):
        run = dict(id=53185562317, run_attempt=3, event="workflow_dispatch",
                   path=".github/workflows/release-images.yml", head_branch="v0.7.1",
                   head_sha=COMMIT, status="completed", conclusion="failure")
        jobs = [dict(name=name, status="completed", conclusion="success") for name in inputs.JOBS]
        self.assertEqual(len(jobs), 9)
        with patch.object(p, "_gh_json", side_effect=[run, {"jobs": jobs}]):
            inputs.check_run()
        with patch.object(p, "_gh_json", return_value=dict(run, run_attempt=2)):
            with self.assertRaises(SystemExit):
                inputs.check_run()
        for job in jobs:
            with patch.dict(job, conclusion="skipped"), patch.object(
                    p, "_gh_json", side_effect=[run, {"jobs": jobs}]):
                with self.assertRaises(SystemExit):
                    inputs.check_run()

    def test_zip_digest_paths_and_file_type(self):
        for name, mode, corrupt in (("../file", stat.S_IFREG, False),
                                    ("file", stat.S_IFLNK, False),
                                    ("file", stat.S_IFREG, True),
                                    ("file", stat.S_IFREG, False)):
            buf = BytesIO()
            with zipfile.ZipFile(buf, "w") as archive:
                entry = zipfile.ZipInfo(name)
                entry.external_attr = mode << 16
                archive.writestr(entry, b"verified")
            data = buf.getvalue()
            digest = "sha256:" + sha256(data).hexdigest()
            with tempfile.TemporaryDirectory() as root, patch.object(
                    inputs.subprocess, "run") as run:
                run.return_value.stdout = data
                folder = Path(root) / "out"
                if corrupt or name != "file" or mode != stat.S_IFREG:
                    with self.assertRaises(SystemExit):
                        inputs.download(1, "bad" if corrupt else digest, {"file"}, folder)
                    self.assertFalse(list(Path(root).iterdir()))
                else:
                    inputs.download(1, digest, {"file"}, folder)
                    self.assertEqual((folder / "file").read_bytes(), b"verified")

    def test_sbom_unique_and_preserves_serialization(self):
        def record(predicate):
            payload = json.dumps({"predicateType": predicate}).encode()
            return {"bundle": {"z": 1, "dsseEnvelope": {"payload": b64encode(payload).decode()}}}

        signed = record("https://spdx.dev/Document/v2.3")
        records = [record("https://spdx.dev/Document")]
        with patch.object(p, "_gh_json", return_value={"attestations": records}):
            with self.assertRaises(SystemExit):
                inputs.signed_sbom("sha256:abc")
            records.append(signed)
            self.assertEqual(inputs.signed_sbom("sha256:abc"),
                             (json.dumps(signed["bundle"], separators=(",", ":")) + "\n").encode())
            records.append(signed)
            with self.assertRaises(SystemExit):
                inputs.signed_sbom("sha256:abc")

    def test_collection_verifies_all_original_subjects(self):
        lock = test_image_lock.make_lock("v0.7.1")
        entries = inputs.a.subjects(lock)
        artifacts = [dict(name="bundle-" + entry["id"], id=i, expired=False, digest="sha256:test")
                     for i, entry in enumerate(entries, 1) if not entry["sbom"]]
        with tempfile.TemporaryDirectory() as root, patch.object(inputs, "check_run"), \
                patch.object(p, "_gh_json", return_value={"artifacts": artifacts}), \
                patch.object(inputs, "download") as download, \
                patch.object(inputs, "signed_sbom", return_value=b"bundle") as signed, \
                patch.object(inputs.a, "verify_subject") as verify:
            cwd = Path.cwd()
            try:
                os.chdir(root)
                inputs.collect(lambda: lock)
            finally:
                os.chdir(cwd)
        self.assertEqual(len(download.call_args_list[0].args[2]), 13)
        self.assertEqual(download.call_count, 18)
        self.assertEqual(signed.call_count, 10)
        self.assertEqual([call.args[1] for call in verify.call_args_list],
                         [entry["id"] for entry in entries])
