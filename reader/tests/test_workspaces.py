"""`/api/workspaces` and `app.workspaces_store`: durable Workspaces with versioned clips.

The store round-trips the frontend's record shape (pinned sections, notes, JSON auxiliary
fields) and keeps clips as structured, versioned objects. `PUT` **merges per record** by
`updated_at` and honours `deleted` as explicit tombstones, so two tabs or devices saving
their own edits cannot silently overwrite each other, and a stale full-list save cannot
resurrect a deleted workspace. A workspace store is picked up by `app.backup` once it exists.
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
            "edition": "2026-01-02", "fetched_at": "2026-01-03T00:00:00Z",
            "source_status": "synced", "ecfr_url": "https://www.ecfr.gov/current/title-29/section-1910.134",
            "clips": [_clip()],
        }],
        "cases": [], "projects": [], "tab_groups": [],
    }
    w.update(over)
    return w


def _put(client: TestClient, *args, **kwargs):
    return client.put("/api/workspaces", *args, **kwargs)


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

    def test_merge_round_trips_versioned_clips_and_provenance(self):
        workspaces_store.merge([_workspace()])
        rows = workspaces_store.load()
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["name"], "Research clips")
        self.assertEqual(rows[0]["tags"], ["osh"])
        sec = rows[0]["sections"][0]
        self.assertEqual(sec["title"], 29)
        self.assertEqual(sec["tier"], "federal-reg")
        self.assertEqual(sec["edition"], "2026-01-02")
        self.assertEqual(sec["fetched_at"], "2026-01-03T00:00:00Z")
        self.assertEqual(sec["source_status"], "synced")
        self.assertEqual(sec["ecfr_url"], "https://www.ecfr.gov/current/title-29/section-1910.134")
        clip = sec["clips"][0]
        self.assertEqual(clip["urri"], "reg://federal/cfr/29/1910.134")
        self.assertEqual(clip["excerpt"], "The full, untruncated clause text.")
        self.assertEqual(clip["footnotes"], ["Footnote 1 text."])
        self.assertEqual(clip["edition"], "2026-01-02")
        self.assertEqual(clip["fetched_at"], "2026-01-03T00:00:00Z")

    def test_merge_sanitizes_and_drops_invalid_records(self):
        saved, count = workspaces_store.merge([{"id": "", "name": ""}, _workspace(), "not-a-record"])
        self.assertEqual((saved, count), (1, 1))

    def test_merge_keeps_work_from_two_tabs(self):
        workspaces_store.merge([_workspace()])
        workspaces_store.merge([_workspace(id="proj_2", name="Second")])
        self.assertEqual({w["id"] for w in workspaces_store.load()}, {"proj_1", "proj_2"})

    def test_merge_does_not_clobber_newer_data_with_a_stale_record(self):
        workspaces_store.merge([_workspace()])
        workspaces_store.merge([_workspace(updated_at="2026-01-02T00:00:00Z", name="Stale edit")])
        rows = workspaces_store.load()
        self.assertEqual(rows[0]["name"], "Research clips")     # the newer server copy won

    def test_a_deletion_tombstone_wins_over_a_stale_save(self):
        workspaces_store.merge([_workspace()])
        workspaces_store.merge([], deleted=["proj_1"])
        self.assertEqual(workspaces_store.load(), [])
        # A stale full-list save from another tab still carries the workspace...
        workspaces_store.merge([_workspace()])
        self.assertEqual(workspaces_store.load(), [])          # ...and must not resurrect it

    def test_a_newer_save_clears_the_tombstone(self):
        workspaces_store.merge([_workspace()])
        workspaces_store.merge([], deleted=["proj_1"])
        workspaces_store.merge([_workspace(updated_at="2099-01-01T00:00:00Z", name="Recreated")])
        rows = workspaces_store.load()
        self.assertEqual([w["name"] for w in rows], ["Recreated"])

    def test_cfr_and_usc_sections_share_title_numbers_without_colliding(self):
        w = _workspace(sections=[
            {"title": 26, "id": "1", "tier": "federal-reg", "pinned_at": "x", "note": ""},
            {"title": 26, "id": "1", "tier": "federal-statute", "pinned_at": "y", "note": ""},
        ])
        saved, count = workspaces_store.merge([w])
        self.assertEqual((saved, count), (1, 1))
        secs = workspaces_store.load()[0]["sections"]
        self.assertEqual(sorted((s["tier"], s["note"]) for s in secs),
                         [("federal-reg", ""), ("federal-statute", "")])

    def test_the_same_clip_id_in_two_workspaces_is_kept_and_duplicates_are_deduped(self):
        workspaces_store.merge([_workspace(), _workspace(id="proj_2", name="Second")])   # same clip id in both
        rows = workspaces_store.load()
        self.assertEqual([len(r["sections"][0]["clips"]) for r in rows], [1, 1])
        # Two clips with the same id inside one section: the first wins, no IntegrityError.
        w = _workspace(sections=[{
            "title": 29, "id": "1910.134", "tier": "federal-reg", "pinned_at": "x", "note": "",
            "clips": [_clip(), _clip(cite="29 CFR 1910.134(e)")],
        }])
        workspaces_store.merge([w])
        self.assertEqual(len(workspaces_store.load()[0]["sections"][0]["clips"]), 1)

    def test_clear_empties(self):
        workspaces_store.merge([_workspace()])
        workspaces_store.clear()
        self.assertEqual(workspaces_store.count(), 0)
        self.assertEqual(workspaces_store.merge([_workspace()])[1], 1)   # clear() also clears tombstones

    def test_fresh_store_is_stamped_at_latest_version(self):
        workspaces_store.merge([_workspace()])
        self.assertEqual(migrate.read_version(workspaces_store.db_path()), migrate.latest("workspaces"))
        self.assertEqual(migrate.latest("workspaces"), workspaces_store.SCHEMA_VERSION)

    def test_backup_includes_the_workspace_store(self):
        workspaces_store.merge([_workspace()])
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

    def test_put_merges_so_edits_from_two_tabs_both_survive(self):
        self.client.put("/api/workspaces", json=[_workspace()])
        self.client.put("/api/workspaces", json=[_workspace(id="proj_2", name="Second")])
        body = self.client.get("/api/workspaces").json()
        self.assertEqual(sorted(w["id"] for w in body["workspaces"]), ["proj_1", "proj_2"])
        self.assertEqual(body["count"], 2)

    def test_put_accepts_items_and_deleted_and_the_delete_wins(self):
        self.client.put("/api/workspaces", json=[_workspace()])
        res = self.client.put("/api/workspaces", json={"items": [], "deleted": ["proj_1"]})
        self.assertEqual(res.status_code, 200)
        self.assertEqual(self.client.get("/api/workspaces").json()["count"], 0)
        # A stale full-list PUT from the other tab cannot resurrect the delete.
        self.client.put("/api/workspaces", json=[_workspace()])
        self.assertEqual(self.client.get("/api/workspaces").json()["count"], 0)

    def test_put_rejects_malformed_payloads_with_422(self):
        self.assertEqual(_put(self.client, json="not-a-list").status_code, 422)
        self.assertEqual(_put(self.client, json={"items": "no"}).status_code, 422)
        self.assertEqual(_put(self.client, json={"items": [], "deleted": 3}).status_code, 422)

    def test_delete_clears(self):
        self.client.put("/api/workspaces", json=[_workspace()])
        self.assertEqual(self.client.delete("/api/workspaces").json(), {"count": 0})
        self.assertEqual(self.client.get("/api/workspaces").json()["count"], 0)


if __name__ == "__main__":
    unittest.main()
