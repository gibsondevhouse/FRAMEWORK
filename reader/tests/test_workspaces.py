"""`/api/workspaces` and `app.workspaces_store`: durable Workspaces with versioned clips.

The store round-trips the frontend's record shape (pinned sections, notes, JSON auxiliary
fields) and keeps clips as structured, versioned objects; the API reads/replaces the whole
list; and a workspace store is picked up by `app.backup` once it exists.
"""
from __future__ import annotations

import shutil
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from app import backup, config, migrate, store, workspaces_store
from app.main import app
from tests.base import HermeticTestCase


def _clip(**over):
    c = {
        "id": "clip_1", "urri": "reg://federal/cfr/29/1910.134", "cite": "29 CFR 1910.134(d)",
        "excerpt": "The full, untruncated clause text.", "footnotes": ["Footnote 1 text."],
        "edition": "2026-01-02", "fetched_at": "2026-01-03T00:00:00Z",
        "source_url": "https://www.ecfr.gov/current/title-29/section-1910.134",
        "clipped_at": "2026-01-04T00:00:00Z",
    }
    c.update(over)
    return c


def _workspace(**over):
    w = {
        "id": "proj_1", "name": "Research clips", "description": "", "tags": ["osh"],
        "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-04T00:00:00Z",
        "sections": [{
            "title": 29, "id": "1910.134", "label": "§ 1910.134", "heading": "Respiratory protection.",
            "part": "1910", "tier": "federal-reg", "jurisdiction": "US",
            "pinned_at": "2026-01-02T00:00:00Z", "note": "",
            "clips": [_clip()],
        }],
        "cases": [], "projects": [], "tab_groups": [],
    }
    w.update(over)
    return w


class WorkspacesStoreTests(HermeticTestCase):
    def setUp(self):
        super().setUp()
        self.tmp = Path(tempfile.mkdtemp(prefix="ws-"))
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.p = mock.patch.object(config, "DATA_DIR", self.tmp)
        self.p.start()
        self.addCleanup(self.p.stop)
        store.reset_connections()
        self.addCleanup(store.reset_connections)

    def test_load_empty_does_not_create_the_store(self):
        self.assertEqual(workspaces_store.load(), [])
        self.assertFalse(workspaces_store.db_path().exists())

    def test_replace_round_trips_versioned_clips(self):
        workspaces_store.replace([_workspace()])
        rows = workspaces_store.load()
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["name"], "Research clips")
        self.assertEqual(rows[0]["tags"], ["osh"])
        sec = rows[0]["sections"][0]
        self.assertEqual(sec["title"], 29)
        clip = sec["clips"][0]
        self.assertEqual(clip["urri"], "reg://federal/cfr/29/1910.134")
        self.assertEqual(clip["excerpt"], "The full, untruncated clause text.")
        self.assertEqual(clip["footnotes"], ["Footnote 1 text."])
        self.assertEqual(clip["edition"], "2026-01-02")
        self.assertEqual(clip["fetched_at"], "2026-01-03T00:00:00Z")

    def test_replace_sanitizes_and_drops_invalid_records(self):
        workspaces_store.replace([{"id": "", "name": ""}, _workspace(), "not-a-record"])
        self.assertEqual(workspaces_store.count(), 1)

    def test_clear_empties(self):
        workspaces_store.replace([_workspace()])
        workspaces_store.clear()
        self.assertEqual(workspaces_store.count(), 0)

    def test_fresh_store_is_stamped_at_latest_version(self):
        workspaces_store.replace([_workspace()])
        self.assertEqual(migrate.read_version(workspaces_store.db_path()), migrate.latest("workspaces"))

    def test_backup_includes_the_workspace_store(self):
        workspaces_store.replace([_workspace()])
        out = self.tmp / "backup.zip"
        backup.create(out)
        with zipfile.ZipFile(out) as zf:
            self.assertIn("workspaces.sqlite3", zf.namelist())


class WorkspacesApiTests(HermeticTestCase):
    def setUp(self):
        super().setUp()
        self.tmp = Path(tempfile.mkdtemp(prefix="ws-api-"))
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.p = mock.patch.object(config, "DATA_DIR", self.tmp)
        self.p.start()
        self.addCleanup(self.p.stop)
        store.reset_connections()
        self.addCleanup(store.reset_connections)
        self.client = TestClient(app)

    def test_get_empty_then_put_then_get(self):
        self.assertEqual(self.client.get("/api/workspaces").json(),
                         {"workspaces": [], "count": 0})
        res = self.client.put("/api/workspaces", json=[_workspace()])
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json(), {"saved": 1, "count": 1})
        body = self.client.get("/api/workspaces").json()
        self.assertEqual(body["count"], 1)
        self.assertEqual(body["workspaces"][0]["sections"][0]["clips"][0]["edition"], "2026-01-02")

    def test_put_replaces_whole_list(self):
        self.client.put("/api/workspaces", json=[_workspace()])
        self.client.put("/api/workspaces", json=[_workspace(id="proj_2", name="Second")])
        body = self.client.get("/api/workspaces").json()
        self.assertEqual([w["id"] for w in body["workspaces"]], ["proj_2"])

    def test_delete_clears(self):
        self.client.put("/api/workspaces", json=[_workspace()])
        self.assertEqual(self.client.delete("/api/workspaces").json(), {"count": 0})
        self.assertEqual(self.client.get("/api/workspaces").json()["count"], 0)


if __name__ == "__main__":
    unittest.main()
