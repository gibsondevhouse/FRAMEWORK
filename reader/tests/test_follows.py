"""Campaign 018 — whole-title follows, subscriber feed and daily digest (`follows.sqlite3`).

Hermetic: temp DATA_DIR, mocked served-title lists, direct `changes_store` fixtures and the
hosted `HostedCase` helpers for per-account scoping / CSRF / cascade coverage.
"""
from __future__ import annotations

import shutil
import tempfile
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

from app import (
    accounts,
    backup,
    changes,
    changes_store,
    config,
    constitution,
    follows,
    follows_store,
    usc_store,
)
from tests.base import HermeticTestCase
from tests.test_hosted import HostedCase

NOW = datetime(2026, 12, 25, 15, 0, tzinfo=timezone.utc)


def _sec(sid: str, text: str, part: str = "1910", label: str | None = None) -> dict:
    return {"id": sid, "label": label or f"§ {sid}", "text": text, "part": part}


class FollowsTestCase(HermeticTestCase):
    def setUp(self):
        super().setUp()
        self.tmp = Path(tempfile.mkdtemp(prefix="follows-"))
        self.addCleanup(shutil.rmtree, self.tmp, True)
        p = mock.patch.object(config, "DATA_DIR", self.tmp)
        p.start()
        self.addCleanup(p.stop)
        self.installed = mock.patch.object(config, "installed_titles", lambda: [29])
        self.installed.start()
        self.addCleanup(self.installed.stop)
        from fastapi.testclient import TestClient

        from app.main import app

        self.client = TestClient(app)


class StoreAndValidationTests(FollowsTestCase):
    def test_reads_never_create_the_store(self):
        self.assertEqual(follows_store.list_follows(), [])
        self.assertEqual(self.client.get("/api/follows").json(), {"follows": [], "count": 0})
        self.assertFalse(follows_store.db_path().exists())

    def test_follow_add_is_idempotent_and_validates_served_targets(self):
        res = self.client.post("/api/follows", json={"corpus": "cfr", "unit": "29"})
        self.assertEqual(res.status_code, 201, res.text)
        self.assertEqual(res.json()["label"], "29 CFR")
        self.assertEqual(res.json()["seen_change_id"], 0)
        # Re-following returns the existing follow (200) without duplicating it.
        again = self.client.post("/api/follows", json={"corpus": "cfr", "unit": "029"})
        self.assertEqual(again.status_code, 200, again.text)
        self.assertEqual(self.client.get("/api/follows").json()["count"], 1)

        # Unserved CFR title, bad corpus, bad unit -> 422.
        for body in ({"corpus": "cfr", "unit": "40"}, {"corpus": "cfr", "unit": "abc"},
                     {"corpus": "fr", "unit": "1"}, {"corpus": "cfr", "unit": "99"}):
            with self.subTest(body=body):
                r = self.client.post("/api/follows", json=body)
                self.assertEqual(r.status_code, 422, r.text)
                self.assertIn("not served", r.json()["detail"].lower()) if body["corpus"] == "cfr" else None

        # U.S.C. and Constitution follow units work when those stores are served.
        with mock.patch.object(usc_store, "installed_titles", lambda: [4]):
            r = self.client.post("/api/follows", json={"corpus": "usc", "unit": "4"})
            self.assertEqual(r.status_code, 201, r.text)
            self.assertEqual(r.json()["label"], "4 U.S.C.")
        with mock.patch.object(constitution, "status", lambda: {"installed": False}):
            self.assertEqual(self.client.post("/api/follows", json={"corpus": "constitution", "unit": "constitution"}).status_code, 422)
        with mock.patch.object(constitution, "status", lambda: {"installed": True}):
            r = self.client.post("/api/follows", json={"corpus": "constitution", "unit": "constitution"})
            self.assertEqual(r.status_code, 201, r.text)
            self.assertEqual(r.json()["label"], "U.S. Constitution")

        res = self.client.delete("/api/follows/cfr/29")
        self.assertEqual(res.json(), {"deleted": True})
        self.assertEqual(res.headers["cache-control"], "no-store")
        self.assertEqual(self.client.delete("/api/follows/cfr/29").status_code, 404)
        self.assertEqual(self.client.get("/api/follows").json()["count"], 2)

    def test_watermark_never_moves_backwards(self):
        follows_store.add_follow("local", "cfr", "29", "29 CFR", seen_change_id=5)
        self.assertTrue(follows_store.mark_seen("local", "cfr", "29", 9))
        self.assertEqual(follows_store.get_follow("local", "cfr", "29")["seen_change_id"], 9)  # type: ignore[index]
        follows_store.mark_seen("local", "cfr", "29", 3)
        self.assertEqual(follows_store.get_follow("local", "cfr", "29")["seen_change_id"], 9)  # type: ignore[index]
        self.assertFalse(follows_store.mark_seen("local", "cfr", "40", 1))

    def test_follows_live_in_critical_backup(self):
        res = self.client.post("/api/follows", json={"corpus": "cfr", "unit": "29"})
        self.assertEqual(res.status_code, 201)
        arc = Path(backup.create(out=self.tmp / "crit.zip", only="critical")["path"])
        with zipfile.ZipFile(arc) as zf:
            self.assertIn("follows.sqlite3", zf.namelist())


class FeedAndDigestTests(FollowsTestCase):
    V1 = [_sec("1910.1", "(a) One."), _sec("1910.2", "(a) Two.", part="1904")]

    def test_follow_starts_from_now_then_counts_later_changes_as_unread(self):
        # A change already exists before the follow: history is visible but seen.
        changes.record_corpus_diff("cfr", "29", "e1", self.V1, detected_at="2026-12-20T10:00:00+00:00")
        hist = [_sec("1910.1", "(a) One. (b) Extra."), _sec("1910.2", "(a) Two.", part="1904")]
        changes.record_corpus_diff("cfr", "29", "e1b", hist, detected_at="2026-12-20T11:00:00+00:00")
        res = self.client.post("/api/follows", json={"corpus": "cfr", "unit": "29"})
        self.assertEqual(res.status_code, 201, res.text)
        self.assertGreater(res.json()["seen_change_id"], 0)
        self.assertEqual(self.client.get("/api/follows").json()["follows"][0]["unread_count"], 0)

        # A change detected after the follow is unread.
        v2 = [_sec("1910.1", "(a) One. (b) Extra."), _sec("1910.2", "(a) Two. (b) Added.", part="1904")]
        changes.record_corpus_diff("cfr", "29", "e2", v2, detected_at=NOW.isoformat())
        listed = self.client.get("/api/follows").json()["follows"][0]
        self.assertEqual(listed["unread_count"], 1)
        self.assertEqual(listed["latest_at"], NOW.isoformat())

        feed = self.client.get("/api/feed?days=30").json()
        self.assertEqual(feed["count"], 2)
        self.assertEqual(feed["unread"], 1)
        unread_items = [it for day in feed["days"] for part in day["parts"] for it in part["items"] if it["unread"]]
        self.assertEqual(len(unread_items), 1)
        item = unread_items[0]
        self.assertEqual(item["summary"], "§ 1910.2 — amended: added paragraph (b)")
        self.assertEqual(item["route"], "#/title/29/section/1910.2")
        self.assertEqual(item["follow_label"], "29 CFR")

        only_unread = self.client.get("/api/feed?unread_only=1").json()
        self.assertEqual(only_unread["count"], 1)

        # Marking the follow seen clears the unread watermark; unread_only then returns nothing.
        seen = self.client.post("/api/feed/seen", json={"corpus": "cfr", "unit": "29"})
        self.assertEqual(seen.status_code, 200, seen.text)
        self.assertEqual(seen.json(), {"updated": 1, "unread": 0})
        self.assertEqual(self.client.get("/api/feed?unread_only=1").json()["count"], 0)
        self.assertEqual(self.client.get("/api/follows").json()["follows"][0]["unread_count"], 0)
        # Marking an unfollowed unit answers 404; an empty body marks everything.
        self.assertEqual(self.client.post("/api/feed/seen", json={"corpus": "usc", "unit": "4"}).status_code, 404)
        self.assertEqual(self.client.post("/api/feed/seen", json={}).json()["updated"], 1)

    def test_feed_groups_by_day_and_part_with_routed_documents(self):
        changes.record_corpus_diff("cfr", "29", "e1", self.V1, detected_at="2026-12-20T10:00:00+00:00")
        self.client.post("/api/follows", json={"corpus": "cfr", "unit": "29"})
        # Day 1: an amendment in Part 1910 and Part 1904.
        v2 = [_sec("1910.1", "(a) One. (b) Extra."), _sec("1910.2", "(a) Two. (b) Changed.", part="1904")]
        changes.record_corpus_diff("cfr", "29", "e2", v2, detected_at="2026-12-24T10:00:00+00:00")
        # Day 2: another change plus a routed Federal Register document and an Agenda entry.
        v3 = [_sec("1910.1", "(a) One. (b) Extra. (c) More."), _sec("1910.2", "(a) Two. (b) Changed.", part="1904")]
        changes.record_corpus_diff("cfr", "29", "e3", v3, detected_at="2026-12-25T09:00:00+00:00")
        con = changes_store.connect()
        assert con is not None
        con.execute(
            "INSERT INTO changes (corpus, unit, section_id, part_id, kind, edition_from, edition_to, "
            "source_corpus, source_id, route, summary, detected_at) VALUES "
            "('cfr','29','','','routed','','','fr','2026-00003','#/news/fr/2026-00003',"
            "'FR 91 FR 12345 — New respirator rule','2026-12-25T11:00:00+00:00')")
        con.execute(
            "INSERT INTO changes (corpus, unit, section_id, part_id, kind, edition_from, edition_to, "
            "source_corpus, source_id, route, summary, detected_at) VALUES "
            "('cfr','29','','','routed','','','agenda','1218-AD39:202610','#/news/agenda/1218-AD39?edition=202610',"
            "'Unified Agenda 202610 — Heat rule','2026-12-25T11:30:00+00:00')")
        con.commit()
        con.close()

        feed = follows.feed("local", days=7, now=NOW)
        self.assertEqual([d["date"] for d in feed["days"]], ["2026-12-25", "2026-12-24"])
        day25_parts = {p["label"]: p["items"] for p in feed["days"][0]["parts"]}
        self.assertIn("Federal Register", day25_parts)
        self.assertIn("Unified Agenda", day25_parts)
        self.assertIn("Part 1910", day25_parts)
        self.assertEqual(day25_parts["Federal Register"][0]["route"], "#/news/fr/2026-00003")
        self.assertEqual(day25_parts["Unified Agenda"][0]["source_corpus"], "agenda")
        day24_labels = [p["label"] for p in feed["days"][1]["parts"]]
        self.assertEqual(sorted(day24_labels), ["Part 1904", "Part 1910"])
        self.assertEqual(feed["unread"], feed["count"])
        # A 1-day window only includes day 2 (now is 2026-12-25T15:00Z).
        week = follows.feed("local", days=1, now=NOW)
        self.assertEqual([d["date"] for d in week["days"]], ["2026-12-25"])
        # Another account sees nothing.
        self.assertEqual(follows.feed("other-account", days=7, now=NOW)["count"], 0)

    def test_digest_and_router_window_limits(self):
        changes.record_corpus_diff("cfr", "29", "e1", self.V1)
        self.client.post("/api/follows", json={"corpus": "cfr", "unit": "29"})
        v2 = [_sec("1910.1", "(a) One. (b) Extra."), _sec("1910.2", "(a) Two.", part="1904")]
        changes.record_corpus_diff("cfr", "29", "e2", v2)
        digest = self.client.get("/api/feed/digest")
        self.assertEqual(digest.status_code, 200)
        body = digest.json()
        self.assertEqual(body["follows_count"], 1)
        self.assertEqual(body["unread"], 1)
        self.assertEqual(body["item_count"], 1)
        self.assertEqual(body["days"][0]["parts"][0]["items"][0]["unread"], True)
        self.assertEqual(digest.headers["cache-control"], "no-store")
        self.assertEqual(self.client.get("/api/feed?days=0").status_code, 422)
        self.assertEqual(self.client.get("/api/feed?limit=999").status_code, 422)
        # No follows -> guide-friendly empty digest.
        follows.remove_follow("local", "cfr", "29")
        empty = self.client.get("/api/feed/digest").json()
        self.assertEqual((empty["follows_count"], empty["unread"], empty["item_count"]), (0, 0, 0))
        self.assertEqual(empty["days"], [])


class HostedFollowTests(HostedCase):
    def test_follows_are_scoped_per_account_csrf_protected_and_cascade_deleted(self):
        admin = self.admin_client()
        alice = self.member(admin, "alice@example.com")
        bob = self.member(admin, "bob@example.com")
        with mock.patch.object(config, "installed_titles", lambda: [29]):
            # Unsafe call without CSRF is refused in hosted mode.
            self.assertEqual(alice.post("/api/follows", json={"corpus": "cfr", "unit": "29"}).status_code, 403)
            res = alice.post("/api/follows", json={"corpus": "cfr", "unit": "29"}, headers=self.headers(alice))
            self.assertEqual(res.status_code, 201, res.text)
            self.assertEqual(alice.get("/api/follows").json()["count"], 1)
            self.assertEqual(bob.get("/api/follows").json()["count"], 0)
            # Bob cannot delete Alice's follow.
            self.assertEqual(bob.delete("/api/follows/cfr/29", headers=self.headers(bob)).status_code, 404)
            # Mark-seen is CSRF-protected and all-body works for the owner.
            self.assertEqual(alice.post("/api/feed/seen", json={"all": True}).status_code, 403)
            seen = alice.post("/api/feed/seen", json={"all": True}, headers=self.headers(alice))
            self.assertEqual(seen.status_code, 200, seen.text)
            self.assertEqual(seen.json()["updated"], 1)
            self.assertEqual(alice.get("/api/feed/digest").json()["follows_count"], 1)
            self.assertEqual(bob.get("/api/feed").json()["count"], 0)
            # Deleting Alice's account removes her follow.
            uid = int(alice.get("/api/auth/session").json()["user"]["id"])
            self.assertTrue(accounts.delete_user(uid))
            self.assertEqual(follows.list_with_unread(str(uid)), [])
            self.assertEqual(follows_store.list_follows("local"), [])
