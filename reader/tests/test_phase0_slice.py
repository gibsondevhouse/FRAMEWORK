"""Phase 0 — proof-of-truth vertical slice, one end-to-end automated pass.

Ties the six phases into the slice the spec names: import & verify, resolve an exact citation
with its edition, clip a clause (with a footnote) into a versioned workspace clip, rebuild to a
newer edition, and prove the clip still shows the exact original wording and v1 provenance while
the local corpus is now v2. The mid-update crash gate is pinned in `test_build_verification.py`;
backup/restore inclusion of workspaces is pinned in `test_workspaces.py`.
"""
from __future__ import annotations

import json
from unittest import mock

from app import build, config, store, workspaces_store
from app.build import verify_staged_store
from app.routers import resolve as resolve_routes
from tests import fake_titles
from tests.base import HermeticTestCase


class ProofOfTruthSliceTests(HermeticTestCase):
    def setUp(self):
        self.titles = fake_titles.FakeTitles()
        self.titles.install()
        self.addCleanup(self.titles.remove)

    def test_import_resolve_clip_and_v2_rebuild_keep_v1_provenance(self):
        # 1. Import & verify: the fake title already passed verify_staged_store inside
        #    build(); assert the gate would accept the installed pair too.
        tree = json.loads(config.tree_path(29).read_text(encoding="utf-8"))
        verify_staged_store(config.db_path(29), tree, corpus="cfr")

        # 2. Resolve an exact citation.
        r = resolve_routes.outcome("29 CFR 1910.134")
        self.assertEqual(r["outcome"], "resolved")
        self.assertEqual(r["urri"], "reg://federal/cfr/29/1910.134")
        self.assertTrue(r["installed"])
        self.assertEqual(r["edition"], "2026-01-02")

        # 3. Clip a clause, with a footnote, into a versioned workspace clip (v1 edition).
        workspaces_store.replace([{
            "id": "ws1", "name": "OSHA", "description": "", "tags": [], "cases": [],
            "projects": [], "tab_groups": [], "created_at": "", "updated_at": "",
            "sections": [{
                "title": 29, "id": "1910.134", "label": "§ 1910.134",
                "heading": "Respiratory protection.", "part": "1910", "tier": "",
                "jurisdiction": "", "pinned_at": "", "note": "",
                "clips": [{
                    "id": "clip1", "urri": "reg://federal/cfr/29/1910.134",
                    "cite": "29 CFR § 1910.134(a)",
                    "excerpt": "Respirators shall be provided.",
                    "footnotes": ["A note qualifying respirators."],
                    "edition": "2026-01-02", "fetched_at": r["fetched_at"] or "",
                    "source_url": "", "clipped_at": "2026-01-03T00:00:00Z",
                }],
            }],
        }])

        # 4. Rebuild to a newer edition (v2).
        with mock.patch.object(fake_titles, "EDITION", "2026-02-01"):
            build.build(29, force=True)

        # 5. The corpus is now v2, but the clip still shows v1 wording + v1 provenance.
        self.assertEqual(store.edition(29), "2026-02-01")
        loaded = workspaces_store.load()
        self.assertEqual(len(loaded), 1)
        clip = loaded[0]["sections"][0]["clips"][0]
        self.assertEqual(clip["excerpt"], "Respirators shall be provided.")
        self.assertEqual(clip["footnotes"], ["A note qualifying respirators."])
        self.assertEqual(clip["edition"], "2026-01-02")
        self.assertEqual(clip["urri"], "reg://federal/cfr/29/1910.134")


if __name__ == "__main__":
    import unittest
    unittest.main()
