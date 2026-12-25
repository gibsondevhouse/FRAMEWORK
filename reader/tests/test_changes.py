"""Campaign 017 — section-level change log and upstream routing (`changes.sqlite3`).

Hermetic: temp DATA_DIR, fake eCFR titles (`tests/fake_titles.py`), in-memory SQLite
fixtures for the upstream routing sources and patched read-only connections where needed.
"""
from __future__ import annotations

import shutil
import sqlite3
import tempfile
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

from app import (
    backup,
    build,
    changes,
    changes_store,
    config,
    ingest_schedule,
    integrity,
    library,
    store,
    usc_build,
    usc_client,
    usc_store,
)
from tests.base import HermeticTestCase
from tests.fake_titles import EDITION, TITLES, XML, fake_fetch_json

NOW = datetime(2026, 1, 5, 15, 0, tzinfo=timezone.utc)
NEW_EDITION = "2026-02-01"
NEW_EDITION_2 = "2026-03-01"


def _xml_29_amended() -> str:
    old = "<P>(a) <I>Permissible practice.</I> Respirators shall be provided.</P>"
    new = old + "<P>(b) <I>Program.</I> Written program required.</P><P>(b)(3) Specific duty.</P>"
    return XML[29].replace(old, new)


def _xml_29_markup_only() -> str:
    old = "<P>(a) <I>Permissible practice.</I> Respirators shall be provided.</P>"
    new = "<P>(a)   <I>Permissible practice.</I> Respirators shall be <I>provided</I>.</P>"
    return XML[29].replace(old, new)


class ChangesTestCase(HermeticTestCase):
    def setUp(self):
        super().setUp()
        self.tmp = Path(tempfile.mkdtemp(prefix="changes-"))
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        p = mock.patch.object(config, "DATA_DIR", self.tmp)
        p.start()
        self.addCleanup(p.stop)
        store.reset_connections()
        usc_store.clear_caches()
        usc_client.clear_cache()
        library._structures.clear()
        self.addCleanup(store.reset_connections)
        self.addCleanup(usc_store.clear_caches)
        self.addCleanup(usc_client.clear_cache)
        self.addCleanup(library._structures.clear)

        self.editions: dict[int, str] = {n: EDITION for n in TITLES}
        self.xmls: dict[int, str] = dict(XML)
        patches = [
            mock.patch.object(build, "fetch_json", self._fake_fetch_json),
            mock.patch.object(build, "download_stream", self._fake_download),
            mock.patch.object(build, "log", lambda msg: None),
            mock.patch.object(usc_build, "log", lambda msg: None),
            mock.patch.object(library, "ecfr_titles", self._ecfr_titles),
        ]
        for patcher in patches:
            patcher.start()
            self.addCleanup(patcher.stop)

    def _fake_fetch_json(self, _client, url: str) -> dict:
        data = fake_fetch_json(_client, url)
        if url.endswith("/titles.json"):
            for t in data["titles"]:
                t["up_to_date_as_of"] = self.editions.get(int(t["number"]), EDITION)
        return data

    def _fake_download(self, _client, url: str, dest: Path, on_bytes=None) -> None:
        import re

        m = re.search(r"title-(\d+)\.(?:json|xml)", url)
        if not m or "?" in url:
            raise AssertionError(f"unexpected eCFR download: {url}")
        title = int(m.group(1))
        dest.write_text(self.xmls.get(title, XML[title]), encoding="utf-8")
        if on_bytes:
            on_bytes(10, 10)

    def _ecfr_titles(self, refresh: bool = False) -> list[dict]:
        return [{"number": n, "name": TITLES[n], "up_to_date_as_of": ed, "reserved": False}
                for n, ed in sorted(self.editions.items())]

    def build_cfr(self, title: int = 29) -> None:
        build.build(title, force=True)
        store.reset_connections()
        library._structures.clear()


class NormalizationAndSummaryTests(ChangesTestCase):
    def test_normalize_text_strips_markup_and_whitespace_but_preserves_case(self):
        self.assertEqual(changes.normalize_text("<p>Hello\t\u00a0  WORLD</p>"), "Hello WORLD")
        self.assertEqual(changes.content_hash("<p>Hello   WORLD</p>"), changes.content_hash("Hello WORLD"))
        self.assertEqual(changes.content_hash("<p>a\u2014b</p>"), changes.content_hash("a-b"))
        self.assertNotEqual(changes.content_hash("Hello world"), changes.content_hash("Hello World"))
        # A literal '<' in text cannot swallow the rest of the paragraph.
        self.assertEqual(changes.normalize_text("less < than 5 and more"), "less < than 5 and more")

    def test_summarize_change_detects_paragraph_markers(self):
        old = "(a) Scope. (b) Program."
        new = "(a) Scope. (b) Program. (h)(3) New duty."
        self.assertEqual(changes.summarize_change("amended", "§ 1910.132", old, new),
                         "§ 1910.132 — amended: added paragraph (h)(3)")
        self.assertEqual(changes.summarize_change("amended", "§ 1910.132", new, old),
                         "§ 1910.132 — amended: removed paragraph (h)(3)")
        self.assertEqual(changes.summarize_change("amended", "§ 1910.132", "a", "b"),
                         "§ 1910.132 — amended: text revised")
        self.assertEqual(changes.summarize_change("added", "§ 1910.135"),
                         "§ 1910.135 — added")
        self.assertEqual(changes.summarize_change("removed", "§ 1910.135"),
                         "§ 1910.135 — removed")


class DiffEngineTests(ChangesTestCase):
    V1 = [
        {"id": "1910.1", "label": "§ 1910.1", "text": "(a) One.", "part": "1910"},
        {"id": "1910.2", "label": "§ 1910.2", "text": "(a) Two.", "part": "1910"},
        {"id": "1910.3", "label": "§ 1910.3", "text": "(a) Three.", "part": "1910"},
    ]

    def test_first_build_writes_baseline_only_and_later_builds_diff(self):
        base = changes.record_corpus_diff("cfr", "29", "2026-01-02", self.V1,
                                          detected_at="2026-01-02T00:00:00+00:00")
        self.assertTrue(base["baselined"])
        self.assertEqual(base["added"] + base["amended"] + base["removed"], 0)
        self.assertEqual(changes_store.query_changes(corpus="cfr", unit="29"), [])

        v2 = [
            {"id": "1910.1", "label": "§ 1910.1", "text": "(a) One.", "part": "1910"},
            {"id": "1910.2", "label": "§ 1910.2", "text": "(a) Two. (b) Extra.", "part": "1910"},
            {"id": "1910.4", "label": "§ 1910.4", "text": "(a) Four.", "part": "1910"},
        ]
        res = changes.record_corpus_diff("cfr", "29", "2026-02-01", v2,
                                         detected_at="2026-02-01T00:00:00+00:00")
        self.assertEqual((res["added"], res["amended"], res["removed"]), (1, 1, 1))
        self.assertEqual((res["edition_from"], res["edition_to"]), ("2026-01-02", "2026-02-01"))

        rows = changes_store.query_changes(corpus="cfr", unit="29")
        by_key = {(r["section_id"], r["kind"]): r for r in rows}
        self.assertEqual(set(by_key), {("1910.2", "amended"), ("1910.3", "removed"), ("1910.4", "added")})
        self.assertEqual(by_key[("1910.2", "amended")]["summary"],
                         "§ 1910.2 — amended: added paragraph (b)")
        self.assertEqual(by_key[("1910.3", "removed")]["summary"], "§ 1910.3 — removed")
        self.assertEqual(by_key[("1910.4", "added")]["summary"], "§ 1910.4 — added")
        self.assertEqual(by_key[("1910.4", "added")]["route"], "#/title/29/section/1910.4")
        self.assertEqual(by_key[("1910.2", "amended")]["route"], "#/title/29/section/1910.2")
        self.assertTrue(all(r["source_corpus"] == "corpus" and r["source_id"] == r["section_id"]
                            for r in rows))

        # Re-running the same edition diff is a no-op: no duplicates, no new rows.
        rerun = changes.record_corpus_diff("cfr", "29", "2026-02-01", v2,
                                           detected_at="2026-02-01T00:00:00+00:00")
        self.assertEqual((rerun["added"], rerun["amended"], rerun["removed"]), (0, 0, 0))
        self.assertEqual(len(changes_store.query_changes(corpus="cfr", unit="29")), 3)

    def test_markup_and_whitespace_only_edits_do_not_emit_amendments(self):
        changes.record_corpus_diff("cfr", "29", "e1", self.V1)
        same = [dict(row, text="<p>(a)   One.</p>") if row["id"] == "1910.1" else row
                for row in self.V1]
        res = changes.record_corpus_diff("cfr", "29", "e2", same)
        self.assertEqual((res["added"], res["amended"], res["removed"]), (0, 0, 0))
        self.assertEqual(changes_store.query_changes(corpus="cfr", unit="29"), [])

    def test_constitution_and_usc_units_diff_the_same_way(self):
        changes.record_corpus_diff("constitution", "constitution", "HMAN-119",
                                   [{"id": "art1-s1", "label": "Article I, Section 1", "text": "All legislative powers."}])
        res = changes.record_corpus_diff("constitution", "constitution", "HMAN-120",
                                         [{"id": "art1-s1", "label": "Article I, Section 1", "text": "All legislative powers herein."}])
        self.assertEqual(res["amended"], 1)
        row = changes_store.query_changes(corpus="constitution", unit="constitution")[0]
        self.assertTrue(row["route"].startswith("#/constitution/art1-s1"), row)

        changes.record_corpus_diff("usc", "42", "119-142",
                                   [{"id": "2000e-2", "label": "§ 2000e-2", "text": "(a) Unlawful employment practice."}])
        res2 = changes.record_corpus_diff("usc", "42", "119-150",
                                          [{"id": "2000e-2", "label": "§ 2000e-2", "text": "(a) Unlawful employment practice. (b) Added."}])
        self.assertEqual(res2["amended"], 1)
        row2 = changes_store.query_changes(corpus="usc", unit="42")[0]
        self.assertEqual(row2["route"], "#/usc/42/section/2000e-2")
        self.assertEqual(row2["summary"], "§ 2000e-2 — amended: added paragraph (b)")

    def test_changes_in_title_since_is_one_indexed_query(self):
        changes.record_corpus_diff("cfr", "29", "e1", self.V1, detected_at="2026-01-02T00:00:00+00:00")
        changes.record_corpus_diff("cfr", "29", "e2",
                                   [{"id": "1910.1", "label": "§ 1910.1", "text": "(a) Changed.", "part": "1910"}],
                                   detected_at="2026-02-01T00:00:00+00:00")
        with changes_store.read_con() as con:
            self.assertIsNotNone(con)
            assert con is not None
            plan = [r["detail"] for r in con.execute(
                "EXPLAIN QUERY PLAN SELECT * FROM changes WHERE corpus = ? AND unit = ? "
                "AND detected_at >= ? ORDER BY detected_at DESC", ("cfr", "29", "2026-01-15"))]
        self.assertTrue(any("idx_changes_unit_time" in p for p in plan), plan)
        rows = changes_store.query_changes(corpus="cfr", unit="29", since="2026-01-30T00:00:00+00:00")
        self.assertEqual({(r["section_id"], r["kind"]) for r in rows},
                         {("1910.1", "amended"), ("1910.2", "removed"), ("1910.3", "removed")})
        self.assertTrue(all(r["detected_at"] >= "2026-02-01" for r in rows))


class BuilderIntegrationTests(ChangesTestCase):
    def test_cfr_build_records_baseline_then_real_amendment(self):
        self.build_cfr(29)
        self.assertEqual(changes_store.query_changes(corpus="cfr", unit="29"), [])
        with changes_store.read_con() as con:
            self.assertIsNotNone(con)
            assert con is not None
            baseline = dict(con.execute("SELECT * FROM corpus_baselines").fetchone())
            count = con.execute("SELECT count(*) FROM section_baselines WHERE corpus = 'cfr'").fetchone()[0]
        self.assertEqual(baseline["edition"], EDITION)
        self.assertGreater(count, 0)

        # Markup/whitespace-only edition: new baseline, zero change rows.
        self.editions[29] = NEW_EDITION
        self.xmls[29] = _xml_29_markup_only()
        self.build_cfr(29)
        self.assertEqual(changes_store.query_changes(corpus="cfr", unit="29"), [])

        # Real amendment adding a paragraph: one amended row, deterministic summary.
        self.editions[29] = NEW_EDITION_2
        self.xmls[29] = _xml_29_amended()
        self.build_cfr(29)
        rows = changes_store.query_changes(corpus="cfr", unit="29")
        self.assertEqual(len(rows), 1, rows)
        row = rows[0]
        self.assertEqual((row["section_id"], row["kind"], row["edition_from"], row["edition_to"]),
                         ("1910.134", "amended", NEW_EDITION, NEW_EDITION_2))
        self.assertTrue(row["summary"].startswith("§ 1910.134 — amended: added paragraph (b)"), row["summary"])
        self.assertEqual(row["route"], "#/title/29/section/1910.134")

    def test_partial_cfr_title_is_refused(self):
        self.build_cfr(29)
        con = sqlite3.connect(config.db_path(29))
        con.execute("INSERT OR REPLACE INTO meta (key, value) VALUES ('scope', ?)",
                    ('{"parts": ["1910"], "sections": []}',))
        con.commit()
        con.close()
        self.assertEqual(changes.record_target("cfr", 29, EDITION), {"skipped": "partial"})
        self.assertEqual(changes_store.query_changes(corpus="cfr", unit="29"), [])

    def test_usc_build_records_baseline(self):
        from tests.test_usc_corpus import FakeOLRC

        usc_client.clear_cache()
        with FakeOLRC().patch():
            usc_build.build(4, force=True)
        self.assertEqual(changes_store.query_changes(corpus="usc", unit="4"), [])
        with changes_store.read_con() as con:
            self.assertIsNotNone(con)
            assert con is not None
            row = con.execute("SELECT edition FROM corpus_baselines WHERE corpus = 'usc' AND unit = '4'").fetchone()
        self.assertEqual(row["edition"], "119-142")

    def test_backup_round_trip_includes_changes(self):
        self.build_cfr(29)
        self.editions[29] = NEW_EDITION
        self.xmls[29] = _xml_29_amended()
        self.build_cfr(29)
        before = changes_store.query_changes(corpus="cfr", unit="29")
        self.assertEqual(len(before), 1)
        arc = Path(backup.create(out=self.tmp / "backup.zip")["path"])
        self.assertTrue(arc.exists())
        backup.verify(arc)
        store.reset_connections()
        changes_store.db_path().unlink()
        backup.restore(arc, confirm=True)
        self.assertTrue(changes_store.db_path().exists())
        after = changes_store.query_changes(corpus="cfr", unit="29")
        self.assertEqual([r["summary"] for r in after], [r["summary"] for r in before])


class IngestIntegrationTests(ChangesTestCase):
    def test_promoted_ingest_records_changes_and_failures_record_nothing(self):
        self.build_cfr(29)
        self.editions[29] = NEW_EDITION
        self.xmls[29] = _xml_29_amended()
        code, cycle = ingest_schedule.run_once(now=NOW)
        self.assertEqual(code, 0, cycle)
        self.assertEqual(cycle["results"][0]["outcome"], "updated")
        rows = changes_store.query_changes(corpus="cfr", unit="29")
        self.assertEqual([r["kind"] for r in rows], ["amended"])

        # Builder failure: no new change rows.
        self.editions[29] = NEW_EDITION_2
        self.xmls[29] = _xml_29_markup_only()
        with mock.patch.object(build, "build", side_effect=RuntimeError("boom")):
            code, cycle = ingest_schedule.run_once(now=NOW)
        self.assertEqual(code, 1)
        self.assertEqual(len(changes_store.query_changes(corpus="cfr", unit="29")), 1)

        # Integrity-gate failure: no new change rows.
        with mock.patch.object(integrity, "run", return_value={
                "items": [{"corpus": "cfr", "target": "title 29", "check": "sections",
                           "status": "FAIL", "detail": "bad"}], "summary": {"FAIL": 1}, "status": "FAIL"}):
            code, cycle = ingest_schedule.run_once(now=NOW)
        self.assertEqual(code, 1)
        self.assertEqual(len(changes_store.query_changes(corpus="cfr", unit="29")), 1)


class RoutingTests(ChangesTestCase):
    @staticmethod
    def _con(sql: str) -> sqlite3.Connection:
        con = sqlite3.connect(":memory:")
        con.executescript(sql)
        return con

    @staticmethod
    def _reader(con: sqlite3.Connection):
        @contextmanager
        def cm():
            yield con
        return cm

    def test_fr_routing_baseline_then_once(self):
        con = self._con(
            "CREATE TABLE documents (document_number TEXT, citation TEXT, title TEXT);"
            "CREATE TABLE document_cfr (document_number TEXT, title INTEGER, part TEXT, section TEXT, source TEXT);"
            "INSERT INTO documents VALUES ('2026-00001', '91 FR 1001', 'Old rule');"
            "INSERT INTO document_cfr VALUES ('2026-00001', 29, '1910', '1910.134', 'reference');")
        with mock.patch.object(changes.fr_store, "read_con", self._reader(con)):
            first = changes.record_fr_routing()
            self.assertTrue(first["baselined"])
            self.assertEqual(changes_store.query_changes(corpus="cfr", unit="29"), [])
            con.executescript(
                "INSERT INTO documents VALUES ('2026-00003', '91 FR 12345', 'New respirator rule');"
                "INSERT INTO document_cfr VALUES ('2026-00003', 29, '1910', '1910.134', 'reference');"
                "INSERT INTO document_cfr VALUES ('2026-00003', 40, '261', '261.2', 'reference');")
            second = changes.record_fr_routing()
            self.assertEqual(second["routed"], 2)
            rows = changes_store.query_changes(kind="routed", source_corpus="fr")
            self.assertEqual({(r["corpus"], r["unit"], r["source_id"]) for r in rows},
                             {("cfr", "29", "2026-00003"), ("cfr", "40", "2026-00003")})
            row = next(r for r in rows if r["unit"] == "29")
            self.assertEqual(row["route"], "#/news/fr/2026-00003")
            self.assertIn("91 FR 12345", row["summary"])
            self.assertEqual(row["section_id"], "")
            self.assertEqual(row["edition_from"], "")
            self.assertEqual(row["edition_to"], "")
            # Re-reading the same upstream window inserts nothing new.
            third = changes.record_fr_routing()
            self.assertEqual(third["routed"], 0)
            self.assertEqual(len(changes_store.query_changes(kind="routed", source_corpus="fr")), 2)

    def test_plaw_routing_baseline_then_once(self):
        con = self._con(
            "CREATE TABLE laws (id TEXT, citation TEXT, title TEXT);"
            "CREATE TABLE law_usc (law_id TEXT, title INTEGER, section TEXT, kind TEXT);"
            "INSERT INTO laws VALUES ('119-1', 'Pub. L. 119-1', 'First law');"
            "INSERT INTO law_usc VALUES ('119-1', 29, '651', 'reference');")
        with mock.patch.object(changes.plaw, "read_con", self._reader(con)):
            self.assertTrue(changes.record_plaw_routing()["baselined"])
            con.executescript(
                "INSERT INTO laws VALUES ('119-2', 'Pub. L. 119-2', 'Second law');"
                "INSERT INTO law_usc VALUES ('119-2', 29, '651', 'reference');"
                "INSERT INTO law_usc VALUES ('119-2', 42, '2000e-2', 'reference');")
            res = changes.record_plaw_routing()
            self.assertEqual(res["routed"], 2)
            rows = changes_store.query_changes(kind="routed", source_corpus="plaw")
            self.assertEqual({(r["corpus"], r["unit"], r["source_id"]) for r in rows},
                             {("usc", "29", "119-2"), ("usc", "42", "119-2")})
            self.assertEqual(rows[0]["route"], "#/law/119-2")
            self.assertIn("Pub. L. 119-2", rows[0]["summary"])
            self.assertEqual(changes.record_plaw_routing()["routed"], 0)

    def test_agenda_routing_baseline_then_once(self):
        con = self._con(
            "CREATE TABLE editions (edition TEXT);"
            "CREATE TABLE entries (rin TEXT, edition TEXT, title TEXT, cfr_json TEXT);"
            "INSERT INTO editions VALUES ('202610');"
            "INSERT INTO entries VALUES ('1218-AD39', '202610', 'Heat rule', '[\"29 CFR Part 1910\"]');")
        with mock.patch.object(changes.agenda, "read_con", self._reader(con)):
            self.assertTrue(changes.record_agenda_routing()["baselined"])
            con.executescript(
                "INSERT INTO entries VALUES ('2060-AV00', '202610', 'Air plan', '[\"40 CFR 261.2\"]');")
            res = changes.record_agenda_routing()
            self.assertEqual(res["routed"], 1)
            rows = changes_store.query_changes(kind="routed", source_corpus="agenda")
            self.assertEqual(len(rows), 1)
            self.assertEqual((rows[0]["corpus"], rows[0]["unit"], rows[0]["source_id"]),
                             ("cfr", "40", "2060-AV00:202610"))
            self.assertEqual(rows[0]["route"], "#/news/agenda/2060-AV00?edition=202610")
            self.assertIn("Unified Agenda 202610", rows[0]["summary"])
            self.assertEqual(changes.record_agenda_routing()["routed"], 0)
