"""Backup, verify and restore: consistent snapshots of the data folder, tamper detection,
a safety copy before restoring, and the CLI exit codes. Secrets are never in an archive."""
import io
import json
import shutil
import sqlite3
import tempfile
import unittest
import zipfile
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest import mock

from app import __version__, backup, config, migrate, store
from tests.base import HermeticTestCase


class BackupTests(HermeticTestCase):
    def setUp(self):
        super().setUp()
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.data = self.tmp / "data"
        self.data.mkdir()
        self.patches = [mock.patch.object(config, "DATA_DIR", self.data)]
        for p in self.patches:
            p.start()
            self.addCleanup(p.stop)
        store.reset_connections()
        self.addCleanup(store.reset_connections)
        self.db = self.data / "title-29.sqlite3"
        with sqlite3.connect(self.db) as con:
            con.execute("CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)")
            con.execute("INSERT INTO notes (body) VALUES ('original')")
            con.execute(f"PRAGMA user_version = {migrate.latest('cfr')}")
        (self.data / "tree-29.json").write_text('{"t": "title"}', encoding="utf-8")
        (self.data / ".env").write_text("DOL_API_KEY=not-in-a-backup\n", encoding="utf-8")
        (self.data / "access-token").write_text("not-in-a-backup", encoding="utf-8")
        (self.data / "title-29.xml.tmp").write_text("scratch", encoding="utf-8")

    def make_backup(self, name: str = "backup.zip") -> Path:
        out = self.tmp / name
        backup.create(out)
        return out

    def test_archive_holds_stores_trees_and_manifest_but_no_secrets_or_scratch(self):
        out = self.make_backup()
        with zipfile.ZipFile(out) as zf:
            names = set(zf.namelist())
            manifest = json.loads(zf.read("manifest.json"))
        self.assertEqual(names, {"manifest.json", "title-29.sqlite3", "tree-29.json"})
        self.assertEqual(manifest["format"], backup.FORMAT)
        self.assertEqual(manifest["app_version"], __version__)
        files = {entry["name"]: entry for entry in manifest["files"]}
        self.assertEqual(files["title-29.sqlite3"]["kind"], "cfr")
        self.assertEqual(files["title-29.sqlite3"]["schema_version"], migrate.latest("cfr"))
        self.assertEqual(files["tree-29.json"]["sqlite"], False)
        self.assertEqual(backup.verify(out)["files"], 2)

    def test_create_refuses_to_overwrite_an_existing_archive(self):
        out = self.make_backup()
        with self.assertRaises(backup.BackupError):
            backup.create(out)

    def test_verify_detects_a_tampered_file(self):
        out = self.make_backup()
        tampered = self.tmp / "tampered.zip"
        with zipfile.ZipFile(out) as src, zipfile.ZipFile(tampered, "w") as dst:
            for info in src.infolist():
                data = src.read(info.filename)
                if info.filename == "tree-29.json":
                    data = b'{"t": "titlf"}'                  # same size, different bytes
                dst.writestr(info, data)
        with self.assertRaises(backup.BackupError) as raised:
            backup.verify(tampered)
        self.assertIn("sha-256", str(raised.exception).lower())

    def test_restore_needs_confirmation_and_replaces_files_after_a_safety_copy(self):
        out = self.make_backup()
        with sqlite3.connect(self.db) as con:
            con.execute("UPDATE notes SET body = 'changed'")
        (self.data / "tree-29.json").write_text('{"t": "changed"}', encoding="utf-8")
        with self.assertRaises(backup.BackupError):
            backup.restore(out)
        result = backup.restore(out, confirm=True)
        self.assertEqual(result["restored"], 2)
        safety = Path(result["safety_backup"])
        self.assertTrue(safety.exists())
        self.assertTrue(backup.verify(safety)["ok"])
        with sqlite3.connect(self.db) as con:
            self.assertEqual(con.execute("SELECT body FROM notes").fetchone()[0], "original")
        self.assertEqual((self.data / "tree-29.json").read_text(encoding="utf-8"), '{"t": "title"}')
        self.assertTrue((self.data / ".env").exists())          # untouched, not in the archive

    def test_verify_rejects_a_manifest_with_an_unsafe_name(self):
        bad = self.tmp / "bad.zip"
        manifest = {"format": backup.FORMAT, "format_version": backup.FORMAT_VERSION, "app_version": "x",
                    "created_at": "2026-01-01T00:00:00Z", "files": [
                        {"name": "../escape.txt", "sha256": "0" * 64, "bytes": 0, "sqlite": False}]}
        with zipfile.ZipFile(bad, "w") as zf:
            zf.writestr("manifest.json", json.dumps(manifest))
        with self.assertRaises(backup.BackupError):
            backup.read_manifest(bad)

    def test_cli_exit_codes(self):
        out = self.tmp / "cli.zip"
        out_io = io.StringIO()
        with redirect_stdout(out_io):
            self.assertEqual(backup.main(["create", "--out", str(out)]), 0)
        self.assertIn("Wrote", out_io.getvalue())
        with redirect_stdout(io.StringIO()):
            self.assertEqual(backup.main(["list", str(out)]), 0)
            self.assertEqual(backup.main(["verify", str(out)]), 0)
        err = io.StringIO()
        with redirect_stderr(err):
            self.assertEqual(backup.main(["restore", str(out)]), 1)
        self.assertIn("--yes", err.getvalue())
        with redirect_stdout(io.StringIO()):
            self.assertEqual(backup.main(["restore", str(out), "--yes"]), 0)


if __name__ == "__main__":
    unittest.main()
