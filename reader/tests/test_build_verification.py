"""Phase 4: pre-swap verification gate and paired-swap rollback (Risk Area 5).

The build stages a new title into `*.sqlite3.tmp` + `*.json.tmp` and used to swap them into
the live paths with no verification and no rollback. These tests pin the new guarantees:
- a staged DB/tree that fails verification aborts before the live files are touched, and
- a crash between the DB swap and the tree swap restores the previous DB instead of leaving
  a mixed pair.
"""
from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from app import build, config
from app.build import StagedBuildError, _swap_paired, verify_staged_store
from tests import fake_titles
from tests.base import HermeticTestCase


class VerifyStagedStoreTests(HermeticTestCase):
    def setUp(self):
        self.titles = fake_titles.FakeTitles()
        self.titles.install()

    def tearDown(self):
        self.titles.remove()

    def _db(self) -> Path:
        return config.db_path(29)

    def _tree(self) -> dict:
        return json.loads(config.tree_path(29).read_text(encoding="utf-8"))

    def test_a_fresh_build_passes_verification(self):
        verify_staged_store(self._db(), self._tree(), corpus="cfr")  # no raise

    def test_corrupt_db_fails_verification(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "corrupt.sqlite3"
            p.write_bytes(b"not a sqlite file")
            with self.assertRaises(StagedBuildError):
                verify_staged_store(p, self._tree(), corpus="cfr")

    def test_empty_tree_fails_verification(self):
        empty = {"t": "title", "id": "29", "l": "", "d": "", "c": []}
        with self.assertRaises(StagedBuildError):
            verify_staged_store(self._db(), empty, corpus="cfr")

    def test_tree_with_fewer_leaves_fails_verification(self):
        tiny = {"t": "title", "id": "29", "l": "", "d": "",
                "c": [{"t": "section", "id": "one", "l": "", "d": "", "c": []}]}
        with self.assertRaises(StagedBuildError):
            verify_staged_store(self._db(), tiny, corpus="cfr")

    def test_missing_title_graph_fails_cfr_verification(self):
        # Build a fresh title then drop its graph table to simulate a partial build.
        import sqlite3
        src = self._db()
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "no-graph.sqlite3"
            p.write_bytes(src.read_bytes())
            con = sqlite3.connect(p)
            con.execute("DROP TABLE title_graph")
            con.commit()
            con.close()
            with self.assertRaises(StagedBuildError):
                verify_staged_store(p, self._tree(), corpus="cfr")


class PairedSwapRollbackTests(HermeticTestCase):
    def test_tree_failure_rolls_back_the_db(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            target_db = d / "title-29.sqlite3"
            tmp_db = d / "title-29.sqlite3.tmp"
            target_tree = d / "tree-29.json"
            tmp_tree = d / "tree-29.json.tmp"
            target_db.write_bytes(b"OLD_DB")
            tmp_db.write_bytes(b"NEW_DB")
            target_tree.write_text('{"old": true}')
            tmp_tree.write_text('{"new": true}')

            def fake_replace(src: Path, dest: Path, before=None):
                if dest == target_tree:            # the tree swap is the one that dies
                    raise OSError("simulated tree failure")
                src.replace(dest)

            with mock.patch.object(build, "_replace_with_retry", side_effect=fake_replace):
                with self.assertRaises(OSError):
                    _swap_paired(tmp_db, target_db, tmp_tree, target_tree)

            # DB was swapped then rolled back to the previous bytes; no orphan .prev remains.
            self.assertEqual(target_db.read_bytes(), b"OLD_DB")
            self.assertEqual(target_tree.read_text(), '{"old": true}')
            self.assertFalse((d / "title-29.sqlite3.prev").exists())


class BuildAbortTests(HermeticTestCase):
    def test_build_aborts_before_swap_when_verification_fails(self):
        titles = fake_titles.FakeTitles()
        titles.install()
        try:
            db = config.db_path(29)
            before = db.read_bytes()
            with mock.patch.object(build, "verify_staged_store",
                                   side_effect=StagedBuildError("injected failure")):
                with self.assertRaises(StagedBuildError):
                    build.build(29, force=True)
            self.assertEqual(db.read_bytes(), before)          # live DB untouched
            self.assertFalse(config.db_path(29).with_suffix(".sqlite3.tmp").exists())
        finally:
            titles.remove()

    def test_cli_requires_title(self):
        from app import build
        with mock.patch("sys.argv", ["app.build"]), self.assertRaises(SystemExit) as ctx:
            build.main()
        self.assertNotEqual(ctx.exception.code, 0)


if __name__ == "__main__":
    unittest.main()
