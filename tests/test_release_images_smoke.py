"""Focused regression tests for the release smoke backup-listing parser."""
import os
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import release_smoke


def ident(name, quoted=False):
    return '"' + name.replace('"', '""') + '"' if quoted else name


def toc(schema, table, *, quoted=False, dump_id=3768, oid=0, obj=16570):
    return (f"{dump_id}; {oid} {obj} TABLE DATA {ident(schema, quoted)} "
            f"{ident(table, quoted)} heritage")


def good():
    return toc("public", "Tree", dump_id=3760) + "\n" + toc("public", "Media")


class DumpListingTests(unittest.TestCase):
    def test_unquoted_required_tables(self):
        self.assertTrue(release_smoke.check_dump_listing(good()))

    def test_quoted_and_mixed_required_tables(self):
        self.assertTrue(release_smoke.check_dump_listing(
            toc("public", "Tree", quoted=True, dump_id=3760) + "\n" +
            toc("public", "Media", quoted=True)))
        self.assertTrue(release_smoke.check_dump_listing(
            "3760; 0 16475 TABLE DATA public \"Tree\" heritage\n"
            "3768; 0 16570 TABLE DATA \"public\" Media heritage\n"))
        self.assertTrue(release_smoke.check_dump_listing(
            good() + "\n3769; 0 1 TABLE DATA \"public\" \"Tree\" \"some owner\""))

    def test_required_tables_must_both_be_present(self):
        self.assertFalse(release_smoke.check_dump_listing(""))
        self.assertFalse(release_smoke.check_dump_listing(toc("public", "Tree")))
        self.assertFalse(release_smoke.check_dump_listing(toc("public", "Media")))
        self.assertFalse(release_smoke.check_dump_listing(None))
        self.assertFalse(release_smoke.check_dump_listing(42))

    def test_all_excluded_tables_rejected_quoted_and_unquoted(self):
        for table in ("Session", "PasskeyChallenge", "Invitation"):
            for quoted in (False, True):
                with self.subTest(table=table, quoted=quoted):
                    text = good() + "\n" + toc("public", table, quoted=quoted)
                    self.assertFalse(release_smoke.check_dump_listing(text))

    def test_schema_and_suffix_collisions_do_not_count(self):
        for schema, table in (
            ("other", "Tree"), ("public2", "Tree"), ("Public", "Tree"),
            ("public", "Tree_extra"), ("public", "Tree2"), ("public", "Trees"),
            ("public", "Tree-suffix"),
        ):
            with self.subTest(schema=schema, table=table):
                self.assertFalse(release_smoke.check_dump_listing(
                    toc("public", "Media") + "\n" + toc(schema, table)))
        for schema, table in (
            ("other", "Media"), ("public2", "Media"), ("Public", "Media"),
            ("public", "Media_extra"), ("public", "Media2"), ("public", "Medias"),
            ("public", "Media-suffix"),
        ):
            with self.subTest(schema=schema, table=table):
                self.assertFalse(release_smoke.check_dump_listing(
                    toc("public", "Tree") + "\n" + toc(schema, table)))
        for schema, table in (
            ("other", "Tree"), ("Public", "Tree"), ("public", "Tree_extra"),
            ("other", "Media"), ("Public", "Media"), ("public", "Media_extra"),
        ):
            other = "Media" if table.startswith("Tree") else "Tree"
            with self.subTest(schema=schema, table=table, quoted=True):
                self.assertFalse(release_smoke.check_dump_listing(
                    toc("public", other) + "\n" +
                    toc(schema, table, quoted=True)))

    def test_wrong_schema_and_suffix_do_not_trigger_exclusions(self):
        for table in ("Session", "PasskeyChallenge", "Invitation"):
            with self.subTest(table=table):
                self.assertTrue(release_smoke.check_dump_listing(
                    good() + "\n" + toc("other", table)))
                self.assertTrue(release_smoke.check_dump_listing(
                    good() + "\n" + toc("public2", table)))
                self.assertTrue(release_smoke.check_dump_listing(
                    good() + "\n" + toc("public", table + "_copy")))
                self.assertTrue(release_smoke.check_dump_listing(
                    good() + "\n" + toc("public", "Pre_" + table)))

    def test_quoted_exclusions_with_owner_and_spacing(self):
        for table in ("Session", "PasskeyChallenge", "Invitation"):
            text = (good() + "\n" +
                    f'99; 0 123 TABLE DATA "public" "{table}" "owner name"')
            self.assertFalse(release_smoke.check_dump_listing(text))

    def test_only_anchored_numeric_toc_table_data_lines_count(self):
        comment = "; 1; 0 1 TABLE DATA public Session heritage"
        self.assertTrue(release_smoke.check_dump_listing(good() + "\n" + comment))
        self.assertTrue(release_smoke.check_dump_listing(
            good() + "\n3760; 1259 16385 TABLE public \"Tree\" heritage"))
        self.assertFalse(release_smoke.check_dump_listing(
            "3760; 0 16475 TABLE public Tree heritage\n" + toc("public", "Media")))
        self.assertFalse(release_smoke.check_dump_listing(
            "note 3760; 0 16475 TABLE DATA public Tree heritage\n" +
            toc("public", "Media")))
        self.assertFalse(release_smoke.check_dump_listing(
            "3760; 0 16475 TABLE DATA public.Tree heritage\n" +
            toc("public", "Media")))

    def test_owner_and_line_end_do_not_change_table_boundary(self):
        self.assertTrue(release_smoke.check_dump_listing(
            "3760; 0 16475 TABLE DATA public Tree heritage\n"
            "3768; 0 16570 TABLE DATA public Media\n"))
        self.assertFalse(release_smoke.check_dump_listing(
            "3760; 0 16475 TABLE DATA public \"Tree\"extra heritage\n" +
            toc("public", "Media")))

    def test_upload_fixture_is_valid_1x1_png(self):
        data = release_smoke.UPLOAD_BYTES
        self.assertEqual(data[:8], b"\x89PNG\r\n\x1a\n")
        self.assertEqual(data[12:16], b"IHDR")
        self.assertEqual(struct.unpack(">II", data[16:24]), (1, 1))
        self.assertTrue(data.endswith(b"IEND\xaeB`\x82"))
        self.assertGreater(len(data), 50)


class PreflightCleanupTests(unittest.TestCase):
    def test_preflight_rejection_never_runs_down_or_removes_volumes(self):
        cases = ("ps_exists", "ps_error", "network_exists",
                 "network_error", "volume_exists", "volume_error")
        for case in cases:
            with self.subTest(case=case), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                (root / "out").mkdir()
                (root / "out" / "heritage-v1.2.3.tar.gz").write_bytes(b"synthetic archive")
                calls, state = [], {"project": "heritage-smoke-test"}

                def fake_run(command, **kwargs):
                    calls.append(list(command))
                    if command[:2] == ["docker", "ps"]:
                        if case == "ps_error":
                            return subprocess.CompletedProcess(command, 1, "", "")
                        if case == "ps_exists":
                            return subprocess.CompletedProcess(command, 0, "abc\n", "")
                        label = next(part for part in command
                                     if part.startswith("label=com.docker.compose.project="))
                        state["project"] = label.split("=", 2)[2]
                        return subprocess.CompletedProcess(command, 0, "", "")
                    if command[:2] == ["docker", "network"]:
                        if case == "network_error":
                            return subprocess.CompletedProcess(command, 1, "", "")
                        if case == "network_exists":
                            return subprocess.CompletedProcess(command, 0, "net\n", "")
                        return subprocess.CompletedProcess(command, 0, "", "")
                    if command[:3] == ["docker", "volume", "ls"]:
                        if case == "volume_error":
                            return subprocess.CompletedProcess(command, 1, "", "")
                        if case == "volume_exists":
                            return subprocess.CompletedProcess(
                                command, 0, state["project"] + "_media\n", "")
                        return subprocess.CompletedProcess(command, 0, "", "")
                    return subprocess.CompletedProcess(command, 0, "", "")

                refs = {part: f"ref-{part}" for part in release_smoke.images.COMPONENTS}
                environment = {"GITHUB_REF_NAME": "v1.2.3", "GITHUB_SHA": "a" * 40}
                with patch.dict(os.environ, environment), \
                        patch.object(release_smoke, "ROOT", root), \
                        patch.object(release_smoke, "local_images", return_value=refs), \
                        patch.object(release_smoke.pulled_images, "_daemon_platform",
                                     return_value="linux/amd64"), \
                        patch.object(release_smoke.subprocess, "run", side_effect=fake_run):
                    with self.assertRaises(SystemExit):
                        release_smoke.main(["local", "amd64"])
                text = "\n".join(" ".join(command) for command in calls)
                self.assertNotIn(" down", text)
                self.assertNotIn(" up", text)
                self.assertNotIn(" rm", text)
                self.assertNotIn(" create", text)


if __name__ == "__main__":
    unittest.main()
