"""`GET /api/resolve` and the `resolve.outcome` strict union (Phase 1).

The four outcomes are exercised against the fake titles (resolved / not_installed /
not_found), and the `ambiguous` branch against a minimal title with two part-qualified
appendix ids. The endpoint is read-only and local: no network, no store is created.
"""
from __future__ import annotations

import shutil
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from app import config, fr_store, store
from app.main import app
from app.routers.resolve import _appendix_candidates, outcome
from fake_titles import FakeTitles
from tests.base import HermeticTestCase
from tests.snapshot_utils import assert_snapshot


class ResolveTests(HermeticTestCase):
    @classmethod
    def setUpClass(cls):
        cls.fake = FakeTitles()
        cls.fake.install()
        cls.client = TestClient(app)

    @classmethod
    def tearDownClass(cls):
        cls.fake.remove()

    def test_resolved_section(self):
        r = outcome("29 CFR 1910.134(a)(1)")
        self.assertEqual(r["outcome"], "resolved")
        self.assertEqual(r["urri"], "reg://federal/cfr/29/1910.134")
        self.assertEqual(r["citation"], "29 CFR 1910.134(a)(1)")
        self.assertEqual(r["route"], "#/title/29/section/1910.134?p=(a)(1)")
        self.assertTrue(r["installed"])
        self.assertEqual(r["edition"], "2026-01-02")
        self.assertTrue(r["fetched_at"])          # provenance is recorded by the build

    def test_resolved_by_id(self):
        r = outcome("reg://federal/cfr/29/1910.120")
        self.assertEqual(r["outcome"], "resolved")
        self.assertEqual(r["urri"], "reg://federal/cfr/29/1910.120")

    def test_resolved_part(self):
        r = outcome("29 CFR part 1910")
        self.assertEqual(r["outcome"], "resolved")
        self.assertEqual(r["urri"], "reg://federal/cfr/29/part:1910")

    def test_default_title(self):
        r = outcome("§ 1910.135", 29)
        self.assertEqual(r["outcome"], "resolved")
        self.assertEqual(r["urri"], "reg://federal/cfr/29/1910.135")

    def test_bare_section_without_title_is_not_found(self):
        self.assertEqual(outcome("§ 1910.135")["outcome"], "not_found")

    def test_not_installed_title(self):
        r = outcome("50 CFR 123.456")
        self.assertEqual(r["outcome"], "not_installed")
        self.assertFalse(r["installed"])
        self.assertEqual(r["edition"], "")

    def test_not_found_section(self):
        r = outcome("29 CFR 999.999")
        self.assertEqual(r["outcome"], "not_found")
        self.assertTrue(r["installed"])            # the title is there; the row is not

    def test_not_a_citation(self):
        self.assertEqual(outcome("the quick brown fox")["outcome"], "not_found")

    def test_http_route(self):
        res = self.client.get("/api/resolve", params={"q": "29 CFR 1910.134"})
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["outcome"], "resolved")
        assert_snapshot(self, "get_resolve", body)

    def test_http_default_title(self):
        res = self.client.get("/api/resolve", params={"q": "§ 1910.135", "default_title": 29})
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["urri"], "reg://federal/cfr/29/1910.135")


class ResolveAmbiguousTests(HermeticTestCase):
    def setUp(self):
        super().setUp()
        self.tmp = Path(tempfile.mkdtemp(prefix="resolve-ambig-"))
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.p = mock.patch.object(config, "DATA_DIR", self.tmp)
        self.p.start()
        self.addCleanup(self.p.stop)
        store.reset_connections()
        self.addCleanup(store.reset_connections)
        db = self.tmp / "title-14.sqlite3"
        with sqlite3.connect(db) as con:
            con.execute("CREATE TABLE sections (id TEXT, kind TEXT, part TEXT, label TEXT)")
            con.execute("INSERT INTO sections VALUES ('91:Appendix A', 'appendix', '91', 'Appendix A to Part 91')")
            con.execute("INSERT INTO sections VALUES ('93:Appendix A', 'appendix', '93', 'Appendix A to Part 93')")
            con.execute("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)")
            con.execute("INSERT INTO meta VALUES ('edition', '2026-03-15')")

    def test_appendix_candidates(self):
        rows = _appendix_candidates(14, "Appendix A")
        self.assertEqual(sorted(r["part"] for r in rows), ["91", "93"])

    def test_ambiguous_appendix_is_not_silently_substituted(self):
        r = outcome("14 CFR Appendix A")
        self.assertEqual(r["outcome"], "ambiguous")
        self.assertEqual(sorted(c["part"] for c in r["candidates"]), ["91", "93"])
        self.assertIsNone(r["urri"])
        self.assertEqual(r["edition"], "2026-03-15")

    def test_appendix_name_like_wildcards_are_literal(self):
        self.assertEqual(_appendix_candidates(14, "%"), [])
        self.assertEqual(_appendix_candidates(14, "_"), [])
        self.assertEqual([r["part"] for r in _appendix_candidates(14, "Appendix A")], ["91", "93"])


class ResolveSingleAppendixTests(HermeticTestCase):
    def setUp(self):
        super().setUp()
        self.tmp = Path(tempfile.mkdtemp(prefix="resolve-one-"))
        self.addCleanup(shutil.rmtree, self.tmp, True)
        p = mock.patch.object(config, "DATA_DIR", self.tmp)
        p.start()
        self.addCleanup(p.stop)
        store.reset_connections()
        self.addCleanup(store.reset_connections)
        db = self.tmp / "title-14.sqlite3"
        with sqlite3.connect(db) as con:
            con.execute("CREATE TABLE sections (id TEXT, kind TEXT, part TEXT, label TEXT, title TEXT)")
            con.execute("INSERT INTO sections VALUES ('91:Appendix A', 'appendix', '91', 'Appendix A to Part 91', '')")
            con.execute("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)")
            con.execute("INSERT INTO meta VALUES ('edition', '2026-03-15')")

    def test_single_appendix_candidate_resolves(self):
        r = outcome("14 CFR Appendix A")
        self.assertEqual(r["outcome"], "resolved")
        self.assertEqual(len(r["candidates"]), 1)
        self.assertEqual(r["candidates"][0]["urri"], "reg://federal/cfr/14/appendix:91%3AAppendix%20A")
        self.assertEqual(r["candidates"][0]["part"], "91")


class ResolveFrPageTests(HermeticTestCase):
    def setUp(self):
        super().setUp()
        self.tmp = Path(tempfile.mkdtemp(prefix="resolve-fr-"))
        self.addCleanup(shutil.rmtree, self.tmp, True)
        p = mock.patch.object(config, "DATA_DIR", self.tmp)
        p.start()
        self.addCleanup(p.stop)
        db = self.tmp / "fr.sqlite3"
        with sqlite3.connect(db) as con:
            con.executescript(fr_store.SCHEMA)
            con.execute(
                "INSERT INTO documents (document_number, type, title, abstract, action, agencies_json, "
                "publication_date, citation, volume, start_page, end_page, raw_json, raw_sha256, source_url, "
                "fetched_at, first_seen_at, content_changed_at) VALUES "
                "('2026-20001', 'Rule', 'Hazard Communication', '', 'Final rule.', '[]', '2026-10-01', "
                "'91 FR 60100', 91, 60100, 60130, '{}', 'x', 'x', 'x', 'x', 'x')"
            )
            con.commit()

    def test_fr_page_citation_gets_the_document_route(self):
        r = outcome("91 FR 60123")
        self.assertEqual(r["outcome"], "resolved")
        self.assertEqual(r["route"], "#/news/fr/2026-20001")
        self.assertEqual(r["document"]["id"], "reg://federal/fr/doc/2026-20001")
        self.assertEqual(r["document"]["route"], "#/news/fr/2026-20001")
        self.assertEqual(r["url"], "https://www.federalregister.gov/d/2026-20001")


if __name__ == "__main__":
    unittest.main()
