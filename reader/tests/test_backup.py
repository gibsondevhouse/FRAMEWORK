"""Backup, verify and restore: consistent snapshots of the data folder, tamper detection,
a safety copy before restoring, and the CLI exit codes. Secrets are never in an archive."""
import hashlib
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

    def test_only_critical_holds_the_small_account_and_workspace_stores(self):
        # A hosted deployment's critical stores; the CFR title and tree must not be included.
        accounts = self.data / "accounts.sqlite3"
        with sqlite3.connect(accounts) as con:
            con.execute("CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT)")
            con.execute(f"PRAGMA user_version = {migrate.latest('accounts')}")
        workspaces = self.data / "workspaces.sqlite3"
        with sqlite3.connect(workspaces) as con:
            con.execute("CREATE TABLE workspaces (id INTEGER PRIMARY KEY, name TEXT)")
            con.execute(f"PRAGMA user_version = {migrate.latest('workspaces')}")
        out = self.tmp / "critical.zip"
        backup.create(out, only="critical")
        with zipfile.ZipFile(out) as zf:
            names = set(zf.namelist())
        self.assertEqual(names, {"manifest.json", "accounts.sqlite3", "workspaces.sqlite3"})
        self.assertEqual(backup.verify(out)["files"], 2)
        with self.assertRaises(backup.BackupError):
            backup.create(out, only="everything")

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

    def write_archive(self, entries: list[dict], name: str = "bad.zip", payload: bytes = b"") -> Path:
        bad = self.tmp / name
        manifest = {"format": backup.FORMAT, "format_version": backup.FORMAT_VERSION, "app_version": "x",
                    "created_at": "2026-01-01T00:00:00Z", "files": entries}
        with zipfile.ZipFile(bad, "w") as zf:
            zf.writestr("manifest.json", json.dumps(manifest))
            for entry in entries:
                zf.writestr(entry["name"], payload)
        return bad

    def test_verify_rejects_a_manifest_with_an_unsafe_name(self):
        bad = self.write_archive([{"name": "../escape.txt", "sha256": "0" * 64, "bytes": 0, "sqlite": False}])
        with self.assertRaises(backup.BackupError):
            backup.read_manifest(bad)

    def test_a_crafted_manifest_cannot_restore_credentials_or_unknown_files(self):
        empty = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"   # sha256 of b""
        for name in ("access-token", ".env", "title-29.xml.tmp", "notes.txt", "tree-x.json", "title-29.sqlite3-wal",
                     "tree-\u0661.json", "tree-1.json\n", "title-\u0662\u0669.sqlite3", "usc-5.sqlite3\n"):
            bad = self.write_archive([{"name": name, "sha256": empty, "bytes": 0, "sqlite": False}])
            with self.assertRaises(backup.BackupError, msg=name):
                backup.restore(bad, confirm=True)
        self.assertEqual((self.data / "access-token").read_text(encoding="utf-8"), "not-in-a-backup")
        for name in ("tree-\u0661.json", "tree-1.json\n", "title-\u0662\u0669.sqlite3", "usc-5.sqlite3\n", "title29.sqlite3\n"):
            self.assertIsNone(backup.store_kind(name), repr(name))

    def test_a_manifest_entry_must_carry_the_kind_its_name_implies(self):
        empty = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        wrong = (
            {"name": "title-29.sqlite3", "sqlite": False},                     # a store passed off as plain bytes
            {"name": "title-29.sqlite3", "sqlite": True, "kind": "usc"},       # the wrong store kind
            {"name": "fr.sqlite3", "sqlite": True},                            # no kind at all
            {"name": "tree-29.json", "sqlite": True, "kind": "cfr"},           # a tree passed off as a store
        )
        for entry in wrong:
            bad = self.write_archive([{**entry, "sha256": empty, "bytes": 0}])
            with self.assertRaises(backup.BackupError, msg=entry):
                backup.read_manifest(bad)
        for name, kind in (("title29.sqlite3", "cfr"), ("usc-105.sqlite3", "usc"), ("workspaces.sqlite3", "workspaces")):
            ok = self.write_archive([{"name": name, "sha256": empty, "bytes": 0, "sqlite": True, "kind": kind}])
            backup.read_manifest(ok)

    def test_a_corrupt_database_is_a_backup_error_not_a_traceback(self):
        payload = b"this is not a SQLite database" * 200
        entry = {"name": "title-29.sqlite3", "sha256": hashlib.sha256(payload).hexdigest(),
                 "bytes": len(payload), "sqlite": True, "kind": "cfr"}
        bad = self.write_archive([entry], payload=payload)
        with self.assertRaisesRegex(backup.BackupError, "title-29.sqlite3"):
            backup.verify(bad)
        err = io.StringIO()
        with redirect_stderr(err):
            self.assertEqual(backup.main(["verify", str(bad)]), 1)
            self.assertEqual(backup.main(["restore", str(bad), "--yes"]), 1)
        self.assertIn("title-29.sqlite3", err.getvalue())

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

    def test_restore_clears_stale_wal_before_replacing_the_database(self):
        out = self.tmp / "snap.zip"
        backup.create(out)
        # A WAL from the old database must not survive the restore and be replayed into the
        # restored file.
        wal = self.data / "title-29.sqlite3-wal"
        wal.write_bytes(b"stale wal bytes")
        backup.restore(out, confirm=True)
        self.assertFalse(wal.exists())
        with sqlite3.connect(self.db) as con:
            self.assertEqual(con.execute("SELECT body FROM notes").fetchone()[0], "original")

    def test_hot_journal_database_is_snapshotted_without_touching_the_live_file(self):
        journal = self.data / "title-29.sqlite3-journal"
        journal.write_bytes(b"x" * 512)
        out = self.tmp / "hot.zip"
        backup.create(out)
        self.assertTrue(journal.exists())                   # live sidecar untouched
        self.assertEqual(backup.verify(out)["files"], 2)   # db + tree


if __name__ == "__main__":
    unittest.main()
