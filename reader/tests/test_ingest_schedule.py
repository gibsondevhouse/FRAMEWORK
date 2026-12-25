"""Automated hosted ingest (Campaign 016): lock, discovery, edition-gated refresh, offline
integrity gate, rollback, status JSON, alerts and reload stamp.

Every test inherits `HermeticTestCase` (temp DATA_DIR, zero network): eCFR responses are the
`tests/fake_titles.py` fakes, and FR/integrity seams are patched where a real store would be
needed.
"""
from __future__ import annotations

import contextlib
import io
import json
import os
import shutil
import sqlite3
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from app import (
    agenda,
    alerts,
    build,
    config,
    constitution,
    fr_build,
    fr_store,
    gov_http,
    ingest_schedule,
    integrity,
    library,
    plaw,
    store,
    usc_client,
    usc_store,
)
from app.sources import selection
from tests.base import HermeticTestCase
from tests.fake_titles import EDITION, TITLES, fake_download, fake_fetch_json

NOW = datetime(2026, 1, 5, 15, 0, tzinfo=timezone.utc)
NEW_EDITION = "2026-02-01"


def _meta_get(db: Path, key: str) -> str | None:
    con = sqlite3.connect(db)
    try:
        row = con.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
    finally:
        con.close()
    return str(row[0]) if row else None


class IngestTestCase(HermeticTestCase):
    def setUp(self):
        super().setUp()
        self.tmp = Path(tempfile.mkdtemp(prefix="ingest-"))
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        p = mock.patch.object(config, "DATA_DIR", self.tmp)
        p.start()
        self.addCleanup(p.stop)
        store.reset_connections()
        usc_store.clear_caches()
        library._structures.clear()
        self.addCleanup(store.reset_connections)
        self.addCleanup(usc_store.clear_caches)
        self.addCleanup(library._structures.clear)

        self.editions: dict[int, str] = {n: EDITION for n in TITLES}
        self.patches: list[mock._patch] = [
            mock.patch.object(build, "fetch_json", self._fake_fetch_json),
            mock.patch.object(build, "download_stream", fake_download),
            mock.patch.object(build, "log", lambda msg: None),
            mock.patch.object(library, "ecfr_titles", self._ecfr_titles),
        ]
        for patcher in self.patches:
            patcher.start()
            self.addCleanup(patcher.stop)

        alerts._reset_for_tests()
        self.addCleanup(alerts._reset_for_tests)
        os.environ["ALERT_WEBHOOK_URL"] = "http://hook.invalid/ingest"
        self.sent: list[tuple[str, str]] = []
        send_patch = mock.patch.object(alerts, "_send",
                                       side_effect=lambda event, detail: self.sent.append((event, detail)))
        send_patch.start()
        self.addCleanup(send_patch.stop)

    # -- eCFR fakes ---------------------------------------------------------
    def _fake_fetch_json(self, _client, url: str) -> dict:
        data = fake_fetch_json(_client, url)
        if url.endswith("/titles.json"):
            for t in data["titles"]:
                t["up_to_date_as_of"] = self.editions.get(int(t["number"]), EDITION)
        return data

    def _ecfr_titles(self, refresh: bool = False) -> list[dict]:
        return [{"number": n, "name": TITLES[n], "up_to_date_as_of": ed, "reserved": False}
                for n, ed in sorted(self.editions.items())]

    def install_cfr(self, title: int = 29) -> None:
        build.build(title, force=True)
        store.reset_connections()

    def _cfr_edition(self, title: int) -> str | None:
        return _meta_get(config.db_path(title), "edition")

    def _section_count(self, title: int) -> int:
        con = sqlite3.connect(config.db_path(title))
        try:
            return int(con.execute("SELECT count(*) FROM sections").fetchone()[0])
        finally:
            con.close()

    # -- FR fakes -----------------------------------------------------------
    def setup_fr(self, inserted: int = 1) -> dict:
        os.environ.pop("ALERT_WEBHOOK_URL", None)
        os.environ["ALERT_WEBHOOK_URL"] = "http://hook.invalid/ingest"
        db = fr_store.db_path()
        con = sqlite3.connect(db)
        con.execute("CREATE TABLE IF NOT EXISTS probe (n INTEGER)")
        con.execute("INSERT INTO probe VALUES (0)")
        con.commit()
        con.close()
        self.fr_meta: dict[str, str] = {"window_end": "2026-01-05", "titles": "[29]", "filters": "{}",
                                        "last_ok_at": "2026-01-04T15:00:00+00:00"}
        self.fr_inserted = inserted

        def fake_update(now=None, progress=None, **_kw):
            con = sqlite3.connect(fr_store.db_path())
            con.execute("INSERT INTO probe VALUES (?)", (int(now.timestamp()) if now else 0,))
            con.commit()
            con.close()
            self.fr_meta["window_end"] = "2026-01-05"
            return {"inserted": self.fr_inserted, "changed": 0, "unchanged": 0}

        def fake_ok(**_kw):
            return {"items": [{"corpus": "fr", "target": "corpus", "check": "database",
                               "status": "OK", "detail": "ok"}], "summary": {"OK": 1}, "status": "OK"}

        for target, attr, value in (
            (fr_store, "exists", lambda: True),
            (fr_store, "read_meta", lambda: dict(self.fr_meta)),
            (fr_build, "update", fake_update),
            (ingest_schedule.integrity, "run", fake_ok),
        ):
            p = mock.patch.object(target, attr, value)
            p.start()
            self.addCleanup(p.stop)
        return self.fr_meta


class DiscoveryAndSkipTests(IngestTestCase):
    def test_discovery_never_installs_unconfigured_corpora(self):
        self.assertEqual(ingest_schedule.discover_served_corpora(), [])
        code, cycle = ingest_schedule.run_once(now=NOW)
        self.assertEqual(code, 0)
        self.assertEqual(cycle["results"], [])
        self.assertEqual(sorted(p.name for p in self.tmp.iterdir()),
                         ["ingest-status.json", "ingest.lock"])

    def test_unchanged_edition_is_skipped(self):
        self.install_cfr(29)
        with mock.patch.object(build, "build", side_effect=AssertionError("must not rebuild")):
            code, cycle = ingest_schedule.run_once(now=NOW)
        self.assertEqual(code, 0)
        res = cycle["results"][0]
        self.assertEqual(res["key"], "cfr:29")
        self.assertEqual(res["outcome"], "unchanged")
        self.assertEqual(res["edition"], EDITION)
        self.assertFalse(ingest_schedule.stamp_path().exists())
        status = json.loads(ingest_schedule.status_path().read_text(encoding="utf-8"))
        self.assertEqual(status["corpora"]["cfr:29"]["outcome"], "unchanged")
        self.assertEqual(status["corpora"]["cfr:29"]["edition"], EDITION)
        self.assertEqual(status["corpora"]["cfr:29"]["last_success_at"], res["at"])
        self.assertEqual(self.sent, [])

    def test_saved_manual_schedule_skips_the_source(self):
        self.install_cfr(29)
        self.editions[29] = NEW_EDITION
        selection.save({"sources": {"cfr": {"schedule": "manual"}}})
        with mock.patch.object(build, "build", side_effect=AssertionError("must not rebuild")):
            code, cycle = ingest_schedule.run_once(now=NOW)
        self.assertEqual(code, 0)
        res = cycle["results"][0]
        self.assertEqual(res["outcome"], "skipped")
        self.assertIn("manual", res["note"] or "")
        self.assertEqual(self._cfr_edition(29), EDITION)
        self.assertFalse(ingest_schedule.stamp_path().exists())


class PromoteAndGateTests(IngestTestCase):
    def test_new_edition_rebuilt_verified_and_promoted(self):
        self.install_cfr(29)
        self.editions[29] = NEW_EDITION
        code, cycle = ingest_schedule.run_once(now=NOW)
        self.assertEqual(code, 0, cycle)
        res = cycle["results"][0]
        self.assertEqual(res["outcome"], "updated")
        self.assertEqual(res["edition"], NEW_EDITION)
        self.assertEqual(self._cfr_edition(29), NEW_EDITION)
        self.assertTrue(ingest_schedule.stamp_path().exists())
        status = json.loads(ingest_schedule.status_path().read_text(encoding="utf-8"))
        self.assertEqual(status["corpora"]["cfr:29"]["outcome"], "updated")
        self.assertEqual(status["corpora"]["cfr:29"]["edition"], NEW_EDITION)
        rollback = ingest_schedule.rollback_root()
        self.assertTrue(not rollback.exists() or list(rollback.iterdir()) == [])
        alerts.flush(2.0)
        self.assertEqual([e for e, _ in self.sent], ["ingest_ok"])
        self.assertIn("cfr:29", self.sent[0][1])

    def test_fr_daily_incremental_runs_without_a_version_string(self):
        os.environ["INGEST_HEARTBEAT_URL"] = "http://hb.invalid/secret-heartbeat-path"
        pings: list[str] = []
        hb = mock.patch.object(ingest_schedule.urllib.request, "urlopen",
                               side_effect=lambda url, timeout=None: pings.append(url) or _FakeResp())
        hb.start()
        self.addCleanup(hb.stop)
        self.setup_fr(inserted=1)
        code, cycle = ingest_schedule.run_once(now=NOW)
        self.assertEqual(code, 0, cycle)
        res = cycle["results"][0]
        self.assertEqual(res["key"], "fr")
        self.assertEqual(res["outcome"], "updated")
        self.assertTrue(ingest_schedule.stamp_path().exists())
        first_stamp = ingest_schedule.stamp_path().read_text(encoding="utf-8")
        self.assertEqual(pings, ["http://hb.invalid/secret-heartbeat-path"])
        alerts.flush(2.0)
        self.assertEqual([e for e, _ in self.sent], ["ingest_ok"])
        status_text = ingest_schedule.status_path().read_text(encoding="utf-8")
        self.assertNotIn("secret-heartbeat-path", status_text)
        self.assertNotIn("secret-heartbeat-path", self.sent[0][1])

        # Second cycle: the update ran again but changed nothing -> unchanged, no new stamp.
        self.fr_inserted = 0
        code2, cycle2 = ingest_schedule.run_once(now=NOW)
        self.assertEqual(code2, 0)
        self.assertEqual(cycle2["results"][0]["outcome"], "unchanged")
        self.assertEqual(ingest_schedule.stamp_path().read_text(encoding="utf-8"), first_stamp)
        self.assertEqual(len(self.sent), 1)

    def test_builder_error_rolls_back_sqlite_and_tree_and_alerts(self):
        self.install_cfr(29)
        tree_before = config.tree_path(29).read_text(encoding="utf-8")
        sections_before = self._section_count(29)
        self.editions[29] = NEW_EDITION
        secret = "superdupersecret-value-123"
        os.environ["ANTHROPIC_API_KEY"] = secret

        def bad_build(**kwargs):
            (self.tmp / "title-29.tmp").write_text("partial", encoding="utf-8")
            con = sqlite3.connect(config.db_path(29))
            con.execute("UPDATE meta SET value = 'corrupt' WHERE key = 'edition'")
            con.execute("DELETE FROM sections")
            con.commit()
            con.close()
            config.tree_path(29).write_text('{"corrupt": true}', encoding="utf-8")
            raise RuntimeError(f"eCFR exploded while using {secret}")

        with mock.patch.object(build, "build", side_effect=bad_build):
            code, cycle = ingest_schedule.run_once(now=NOW)
        self.assertEqual(code, 1)
        res = cycle["results"][0]
        self.assertEqual(res["outcome"], "failed")
        self.assertIn("[redacted]", res["error"] or "")
        self.assertNotIn(secret, res["error"] or "")
        self.assertEqual(self._cfr_edition(29), EDITION)
        self.assertEqual(self._section_count(29), sections_before)
        self.assertEqual(config.tree_path(29).read_text(encoding="utf-8"), tree_before)
        self.assertEqual(list(self.tmp.glob("title-29.tmp*")), [])
        self.assertFalse(ingest_schedule.stamp_path().exists())
        status_raw = ingest_schedule.status_path().read_text(encoding="utf-8")
        self.assertNotIn(secret, status_raw)
        status = json.loads(status_raw)
        self.assertEqual(status["corpora"]["cfr:29"]["outcome"], "failed")
        self.assertIn("[redacted]", status["corpora"]["cfr:29"]["error"])
        self.assertIsNone(status["corpora"]["cfr:29"]["last_success_at"])
        alerts.flush(2.0)
        self.assertEqual([e for e, _ in self.sent], ["ingest_failed"])
        self.assertNotIn(secret, self.sent[0][1])

    def test_integrity_gate_failure_rolls_back_and_alerts(self):
        self.install_cfr(29)
        tree_before = config.tree_path(29).read_text(encoding="utf-8")
        sections_before = self._section_count(29)
        self.editions[29] = NEW_EDITION

        def failing_gate(**_kwargs):
            return {"items": [{"corpus": "cfr", "target": "title 29", "check": "sections",
                               "status": "FAIL", "detail": "counts do not match"}],
                    "summary": {"FAIL": 1}, "status": "FAIL"}

        with mock.patch.object(integrity, "run", side_effect=failing_gate):
            code, cycle = ingest_schedule.run_once(now=NOW)
        self.assertEqual(code, 1)
        res = cycle["results"][0]
        self.assertEqual(res["outcome"], "failed")
        self.assertIn("integrity gate", res["error"] or "")
        self.assertEqual(self._cfr_edition(29), EDITION)
        self.assertEqual(self._section_count(29), sections_before)
        self.assertEqual(config.tree_path(29).read_text(encoding="utf-8"), tree_before)
        self.assertFalse(ingest_schedule.stamp_path().exists())
        alerts.flush(2.0)
        self.assertEqual([e for e, _ in self.sent], ["ingest_failed"])
        self.assertIn("sections", self.sent[0][1])

    def test_failure_preserves_previous_last_success_at(self):
        self.install_cfr(29)
        ingest_schedule.run_once(now=NOW)                   # unchanged -> records last_success_at
        first = json.loads(ingest_schedule.status_path().read_text(encoding="utf-8"))
        success_at = first["corpora"]["cfr:29"]["last_success_at"]
        self.editions[29] = NEW_EDITION
        with mock.patch.object(build, "build", side_effect=RuntimeError("boom")):
            ingest_schedule.run_once(now=NOW)
        after = json.loads(ingest_schedule.status_path().read_text(encoding="utf-8"))
        self.assertEqual(after["corpora"]["cfr:29"]["outcome"], "failed")
        self.assertEqual(after["corpora"]["cfr:29"]["last_success_at"], success_at)


class LockAndCliTests(IngestTestCase):
    def test_lock_contention_skips_cleanly_with_exit_zero(self):
        with ingest_schedule.cycle_lock():
            buf = io.StringIO()
            with contextlib.redirect_stdout(buf):
                code = ingest_schedule.main(["--once"])
        self.assertEqual(code, 0)
        payload = json.loads(buf.getvalue())
        self.assertTrue(payload["locked"])
        self.assertFalse(ingest_schedule.status_path().exists())
        self.assertFalse(ingest_schedule.stamp_path().exists())

    def test_dry_run_makes_zero_writes(self):
        self.install_cfr(29)
        self.editions[29] = NEW_EDITION
        before = {p.name: p.stat().st_mtime_ns for p in self.tmp.iterdir()}
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            code = ingest_schedule.main(["--dry-run"])
        self.assertEqual(code, 0)
        payload = json.loads(buf.getvalue())
        self.assertTrue(payload["dry_run"])
        self.assertEqual(payload["results"][0]["outcome"], "would_update")
        self.assertEqual(self._cfr_edition(29), EDITION)
        after = {p.name: p.stat().st_mtime_ns for p in self.tmp.iterdir()}
        self.assertEqual(after, before)
        self.assertFalse(ingest_schedule.status_path().exists())
        self.assertFalse(ingest_schedule.stamp_path().exists())
        self.assertFalse(ingest_schedule.rollback_root().exists())
        self.assertEqual(self.sent, [])

    def test_cli_once_exit_codes_and_corpus_filter(self):
        self.install_cfr(29)
        self.editions[29] = NEW_EDITION
        with mock.patch.object(build, "build", side_effect=RuntimeError("boom")):
            buf = io.StringIO()
            with contextlib.redirect_stdout(buf):
                code = ingest_schedule.main(["--once"])
        self.assertEqual(code, 1)
        self.assertEqual(json.loads(buf.getvalue())["outcome"], "failed")

        # --corpus fr runs only FR even when CFR is behind.
        self.setup_fr(inserted=2)
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            code = ingest_schedule.main(["--once", "--corpus", "fr"])
        self.assertEqual(code, 0)
        payload = json.loads(buf.getvalue())
        self.assertEqual([r["key"] for r in payload["results"]], ["fr"])
        self.assertEqual(self._cfr_edition(29), EDITION)

    def test_invalid_corpus_flag_exits_with_parser_error(self):
        err = io.StringIO()
        with contextlib.redirect_stderr(err), self.assertRaises(SystemExit) as ctx:
            ingest_schedule.main(["--corpus", "nope"])
        self.assertEqual(ctx.exception.code, 2)
        self.assertIn("unknown corpus", err.getvalue())


class AlertFlushAndWatcherTests(IngestTestCase):
    def test_alerts_flush_waits_for_queued_delivery(self):
        def slow_send(event: str, detail: str) -> None:
            time.sleep(0.15)
            self.sent.append((event, detail))

        alerts._reset_for_tests()
        self.addCleanup(alerts._reset_for_tests)
        os.environ["ALERT_WEBHOOK_URL"] = "http://hook.invalid/ingest"
        with mock.patch.object(alerts, "_send", side_effect=slow_send):
            alerts.notify("ingest_ok", "done")
            alerts.flush(2.0)
            self.assertEqual(self.sent, [("ingest_ok", "done")])

    def test_alerts_flush_is_a_noop_without_a_webhook(self):
        os.environ.pop("ALERT_WEBHOOK_URL", None)
        self.assertIsNone(alerts.flush(0.01))

    def test_reload_stamp_watcher_triggers_reload_only_on_advance(self):
        with mock.patch.object(library, "reload_installed") as reload_spy:
            watcher = ingest_schedule.ReloadWatcher()
            watcher.baseline()
            self.assertFalse(watcher.poll())
            reload_spy.assert_not_called()

            ingest_schedule.write_reload_stamp()
            self.assertTrue(watcher.poll())
            self.assertEqual(reload_spy.call_count, 1)
            self.assertFalse(watcher.poll())                # same content: no second reload
            self.assertEqual(reload_spy.call_count, 1)

            ingest_schedule.write_reload_stamp()            # nonce guarantees a new value
            self.assertTrue(watcher.poll())
            self.assertEqual(reload_spy.call_count, 2)

            # A stamp that already exists at start is the baseline: no reload on startup.
            existing = ingest_schedule.ReloadWatcher()
            existing.baseline()
            self.assertFalse(existing.poll())
            self.assertEqual(reload_spy.call_count, 2)

    def test_reload_watcher_thread_stops_cleanly(self):
        with mock.patch.object(library, "reload_installed") as reload_spy:
            watcher = ingest_schedule.ReloadWatcher(poll_interval=0.02)
            watcher.start()
            self.addCleanup(watcher.stop)
            ingest_schedule.write_reload_stamp()
            deadline = time.time() + 3.0
            while watcher.reloads < 1 and time.time() < deadline:
                time.sleep(0.01)
            watcher.stop()
            self.assertEqual(reload_spy.call_count, 1)
            self.assertEqual(watcher.reloads, 1)

    def test_ingest_reload_watch_disabled_in_tests(self):
        os.environ["FRAMEWORK_TESTING"] = "1"
        self.assertFalse(config.ingest_reload_watch_enabled())
        os.environ["INGEST_ENABLED"] = "0"
        self.assertFalse(config.ingest_reload_watch_enabled())
        os.environ.pop("INGEST_ENABLED", None)
        os.environ.pop("FRAMEWORK_TESTING", None)
        self.assertEqual(config.ingest_interval(), 86400)
        os.environ["INGEST_INTERVAL"] = "1800"
        self.assertEqual(config.ingest_interval(), 1800)


class UpstreamCheckTests(IngestTestCase):
    def test_usc_check_compares_release_points(self):
        with mock.patch.object(usc_store, "title_summary", lambda t: {"release_point": "119-10"}), \
                mock.patch.object(usc_client, "current_release", lambda: {"release_point": "119-10"}):
            same = ingest_schedule.check_usc(ingest_schedule.CorpusTarget("usc", 4), NOW)
        self.assertFalse(same.due)
        self.assertEqual(same.edition, "119-10")
        with mock.patch.object(usc_store, "title_summary", lambda t: {"release_point": "119-10"}), \
                mock.patch.object(usc_client, "current_release", lambda: {"release_point": "119-20"}):
            newer = ingest_schedule.check_usc(ingest_schedule.CorpusTarget("usc", 4), NOW)
        self.assertTrue(newer.due)
        self.assertEqual(newer.edition, "119-20")
        self.assertEqual(newer.upstream, {"release_point": "119-20"})

    def test_constitution_check_compares_house_manual_edition(self):
        with mock.patch.object(constitution, "exists", lambda: True), \
                mock.patch.object(constitution, "status", lambda: {"meta": {"edition": "HMAN-119"}}), \
                mock.patch.object(gov_http, "client", lambda: contextlib.nullcontext()), \
                mock.patch.object(constitution, "latest_edition", lambda c: {"congress": 119}):
            same = ingest_schedule.check_constitution(ingest_schedule.CorpusTarget("constitution"), NOW)
        self.assertFalse(same.due)
        with mock.patch.object(constitution, "exists", lambda: True), \
                mock.patch.object(constitution, "status", lambda: {"meta": {"edition": "HMAN-119"}}), \
                mock.patch.object(gov_http, "client", lambda: contextlib.nullcontext()), \
                mock.patch.object(constitution, "latest_edition", lambda c: {"congress": 120}):
            newer = ingest_schedule.check_constitution(ingest_schedule.CorpusTarget("constitution"), NOW)
        self.assertTrue(newer.due)
        self.assertEqual(newer.edition, "HMAN-120")

    def test_agenda_check_compares_newest_edition(self):
        latest = {"edition": "202610"}
        with mock.patch.object(agenda, "exists", lambda: True), \
                mock.patch.object(agenda, "status", lambda: {"editions": [{"edition": "202610"}]}), \
                mock.patch.object(gov_http, "client", lambda: contextlib.nullcontext()), \
                mock.patch.object(gov_http, "request", lambda c, url: SimpleNamespace(text="x")), \
                mock.patch.object(agenda, "parse_edition_list", lambda text: [{"edition": latest["edition"]}]):
            self.assertFalse(ingest_schedule.check_agenda(ingest_schedule.CorpusTarget("agenda"), NOW).due)
            latest["edition"] = "202710"
            newer = ingest_schedule.check_agenda(ingest_schedule.CorpusTarget("agenda"), NOW)
        self.assertTrue(newer.due)
        self.assertEqual(newer.edition, "202710")

    def test_plaw_check_refreshes_active_congress_and_follows_new_ones(self):
        scope: dict = {"congresses": [113, 114]}
        latest = {"v": [113, 114]}

        def status():
            return {"meta": {"scope": json.dumps(scope), "latest_congress": "114"},
                    "law_count": 2}

        with mock.patch.object(plaw, "exists", lambda: True), \
                mock.patch.object(plaw, "status", status), \
                mock.patch.object(gov_http, "client", lambda: contextlib.nullcontext()), \
                mock.patch.object(plaw, "available_congresses", lambda c: latest["v"]):
            self.assertTrue(ingest_schedule.check_plaw(ingest_schedule.CorpusTarget("plaw"), NOW).due)
            latest["v"] = [113, 114, 115]
            self.assertFalse(ingest_schedule.check_plaw(ingest_schedule.CorpusTarget("plaw"), NOW).due)
            scope["follow"] = True
            self.assertTrue(ingest_schedule.check_plaw(ingest_schedule.CorpusTarget("plaw"), NOW).due)


class _FakeResp:
    status = 200

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False
