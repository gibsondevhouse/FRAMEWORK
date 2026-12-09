"""Fetchers and the worker's sync plumbing over httpx.MockTransport. The base class
patches the real HTTP transport to raise, so nothing here can reach the network, and no
test starts the worker thread (request_sync only reads state and sets the wake event)."""
import tempfile
import threading
import unittest
from contextlib import closing
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

import httpx

from app import config, news, news_store, news_worker
from tests.news_fixtures import (DOL_VIOLATIONS, FR_DOCS_JSON, FakeAPI,
                                 NetworkGuardTestCase, PI_JSON)

# The DOL fixture rows (DOL_VIOLATIONS) are dated Oct-Nov 2026 and FakeAPI applies the
# request's issuance_date "gt" filter, so tests that expect rows back pin "today".
FIXTURE_TODAY = date(2026, 11, 18)

AGENCY = "occupational-safety-and-health-administration"
FR_PATH = "/api/v1/documents.json"
PI_PATH = "/api/v1/public-inspection-documents.json"
VIOL_PATH = "/v4/get/OSHA/violation/json"
INSP_PATH = "/v4/get/OSHA/inspection/json"


class FetchTestCase(NetworkGuardTestCase):
    def setUp(self):
        super().setUp()
        self.tmp = Path(tempfile.mkdtemp(prefix="news-fetch-"))
        p = mock.patch.object(config, "DATA_DIR", self.tmp)
        p.start()
        self.addCleanup(p.stop)
        self.addCleanup(news_worker._wake.clear)
        self.addCleanup(news_worker._forced.clear)

    def client_for(self, fake):
        return fake.patch_client()


class FederalRegisterFetchTests(FetchTestCase):
    def test_request_shape(self):
        fake = FakeAPI()
        with fake.patch_client(), news.client() as c:
            items = news.fetch_federal_register_documents(c, AGENCY, since="2025-11-16")
        req = fake.requests_for(FR_PATH)[0]
        self.assertEqual(req.headers["User-Agent"], "FRAMEWORK-ComplianceReader/1.0 (local-reader)")
        params = req.url.params
        fields = params.get_list("fields[]")
        for f in ("cfr_references", "action", "effective_on", "comments_close_on", "citation"):
            self.assertIn(f, fields)
        self.assertEqual(params.get("conditions[publication_date][gte]"), "2025-11-16")
        self.assertEqual(params.get("conditions[agencies][]"), AGENCY)
        self.assertEqual(len(items), 3)
        for item in items:
            self.assertEqual(item["source"], "federal_register")

    def test_follows_next_page_url(self):
        page1 = {"results": [dict(FR_DOCS_JSON["results"][0])],
                 "next_page_url": "https://www.federalregister.gov/api/v1/documents.json?page=2"}
        page2 = {"results": [dict(FR_DOCS_JSON["results"][1])], "next_page_url": None}
        fake = FakeAPI(fr_pages=[page1, page2])
        with fake.patch_client(), news.client() as c:
            items = news.fetch_federal_register_documents(c, AGENCY, since="2026-01-01")
        self.assertEqual(len(fake.requests_for(FR_PATH)), 2)
        self.assertEqual(len(items), 2)

    def test_page_chain_caps_at_ten(self):
        endless = {"results": [dict(FR_DOCS_JSON["results"][0])],
                   "next_page_url": "https://www.federalregister.gov/api/v1/documents.json?page=next"}
        fake = FakeAPI(fr_pages=[endless] * 20)
        with fake.patch_client(), news.client() as c:
            news.fetch_federal_register_documents(c, AGENCY, since="2026-01-01")
        self.assertEqual(len(fake.requests_for(FR_PATH)), 10)

    def test_errors_raise_source_unavailable(self):
        for kw in ({"fail_paths": (FR_PATH,)}, {"timeout_paths": (FR_PATH,)},
                   {"malformed_paths": (FR_PATH,)}):
            fake = FakeAPI(**kw)
            with self.subTest(kw=kw), fake.patch_client(), news.client() as c:
                with self.assertRaises(news.SourceUnavailable):
                    news.fetch_federal_register_documents(c, AGENCY, since="2026-01-01")


class DolFetchTests(FetchTestCase):
    def test_two_requests_key_in_query_and_in_filter(self):
        fake = FakeAPI()
        with fake.patch_client(), news.client() as c:
            items = news.fetch_enforcement(c, "secret-key", days=30, limit=1000, max_inspections=50,
                                           today=FIXTURE_TODAY)
        dol_reqs = fake.requests_for("/v4/")
        self.assertEqual(len(dol_reqs), 2)                        # one violations, one inspections
        for req in dol_reqs:
            # DOL Open Data API v4 rejects header-only X-API-KEY with 401 on /v4/get/* routes.
            self.assertEqual(req.url.params.get("X-API-KEY"), "secret-key")
        viol = fake.requests_for(VIOL_PATH)[0]
        self.assertEqual(viol.url.params.get("limit"), "1000")
        self.assertIn('"operator": "gt"', viol.url.params.get("filter_object"))
        insp = fake.requests_for(INSP_PATH)[0]
        self.assertIn('"operator": "in"', insp.url.params.get("filter_object"))
        self.assertEqual({i["guid"] for i in items}, {"dol-insp:306953084", "dol-insp:307000001"})

    def test_204_empty_response_returns_empty_list(self):
        import httpx
        transport = httpx.MockTransport(lambda req: httpx.Response(204, request=req))
        with mock.patch.object(news, "client", lambda extra=None: httpx.Client(transport=transport)), \
             news.client() as c:
            items = news.fetch_enforcement(c, "secret-key", days=30, limit=1000, max_inspections=50)
        self.assertEqual(items, [])

    def test_http_error_preserves_status_without_exposing_key(self):
        import httpx
        transport = httpx.MockTransport(lambda req: httpx.Response(401, text="bad key", request=req))
        with mock.patch.object(news, "client", lambda extra=None: httpx.Client(transport=transport)), \
             news.client() as c:
            with self.assertRaises(news.SourceUnavailable) as ctx:
                news.fetch_enforcement(c, "secret-key", days=30, limit=1000, max_inspections=50)
        self.assertIn("HTTP 401", str(ctx.exception))
        self.assertNotIn("secret-key", str(ctx.exception))

    def test_window_arguments_are_used(self):
        fake = FakeAPI()
        with fake.patch_client(), news.client() as c:
            news.fetch_enforcement(c, "k", days=90, limit=5000, max_inspections=1,
                                   today=FIXTURE_TODAY)
        viol = fake.requests_for(VIOL_PATH)[0]
        self.assertEqual(viol.url.params.get("limit"), "5000")
        insp = fake.requests_for(INSP_PATH)[0]
        filt = insp.url.params.get("filter_object")
        self.assertIn("306953084", filt)                          # newest inspection kept
        self.assertNotIn("307000001", filt)                       # capped out

    def test_inspection_in_filter_batches_over_50(self):
        fake = FakeAPI()
        with fake.patch_client(), news.client() as c:
            news.fetch_dol_inspections(c, "k", list(range(1, 121)))
        insp_reqs = fake.requests_for(INSP_PATH)
        self.assertEqual(len(insp_reqs), 3)
        self.assertEqual([int(r.url.params.get("limit")) for r in insp_reqs], [50, 50, 20])

    def test_no_inspection_request_without_violations(self):
        fake = FakeAPI(violations=[])
        with fake.patch_client(), news.client() as c:
            items = news.fetch_enforcement(c, "k", days=30, limit=1000, max_inspections=50)
        self.assertEqual(items, [])
        self.assertEqual(fake.requests_for(INSP_PATH), [])

    def test_errors_raise_source_unavailable(self):
        fake = FakeAPI(fail_paths=(VIOL_PATH,))
        with fake.patch_client(), news.client() as c:
            with self.assertRaises(news.SourceUnavailable):
                news.fetch_enforcement(c, "k", days=30, limit=1000, max_inspections=50)

    def test_429_triggers_shared_cooldown_and_agency_param_works(self):
        fake = FakeAPI(
            rate_limit_paths=(VIOL_PATH,),
            extra_routes={"/v4/get/WHD/whisard/json": {"data": [{"case_id": 1}]}},
        )
        with fake.patch_client(), news.client() as c:
            rows = news._dol_get(c, "k", "whisard", {"limit": 1}, agency="WHD")
            self.assertEqual(rows, [{"case_id": 1}])
            with self.assertRaises(news.SourceUnavailable) as ctx:
                news.fetch_enforcement(c, "k", days=30, limit=1000, max_inspections=50)
            self.assertIn("HTTP 429", str(ctx.exception))
            self.assertGreater(news.dol_cooldown_remaining(), 0.0)
            before = len(fake.requests)
            with self.assertRaises(news.SourceUnavailable) as ctx2:
                news._dol_get(c, "k", "whisard", {"limit": 1}, agency="WHD")
            self.assertIn("cooldown", str(ctx2.exception))
            self.assertEqual(len(fake.requests), before)

    def test_bidirectional_related_activity_and_hazsub5_fetched(self):
        fake = FakeAPI()
        with fake.patch_client(), news.client() as c:
            case_parent = news.fetch_inspection_case(c, "k", 306953084)
            case_child = news.fetch_inspection_case(c, "k", 307000001)
        self.assertEqual([r["rel_act_nr"] for r in case_parent["related"]], [2427703, 307000001])
        self.assertEqual([r["is_inspection"] for r in case_parent["related"]], [False, True])
        self.assertEqual(case_parent["related"][1]["direction"], "related")
        self.assertEqual([r["rel_act_nr"] for r in case_child["related"]], [306953084])
        self.assertEqual(case_child["related"][0]["direction"], "parent")
        self.assertTrue(case_child["related"][0]["is_inspection"])
        viol_req = fake.requests_for(VIOL_PATH)[0]
        self.assertIn("hazsub5", viol_req.url.params.get("fields"))

    def test_accident_detail_is_kept_per_injured_person(self):          # FT-28
        fake = FakeAPI(extra_routes={
            "/v4/get/OSHA/accident_injury/json": {"data": [
                {"summary_nr": 555, "rel_insp_nr": 307000001, "degree_of_inj": "1",
                 "fall_distance": "20", "fall_ht": "25", "fat_cause": "4"},
                {"summary_nr": 555, "rel_insp_nr": 307000001, "degree_of_inj": "2",
                 "fall_distance": "0", "fall_ht": None, "fat_cause": "0"},
            ]},
            "/v4/get/OSHA/accident/json": {"data": [
                {"summary_nr": 555, "event_date": "2026-07-30T00:00:00", "event_desc": "Fell from scaffold",
                 "event_keyword": "SCAFFOLD,FALL", "fatality": "X", "abstract_text": ""},
            ]},
            "/v4/get/OSHA/accident_abstract/json": {"data": [
                {"summary_nr": 555, "line_nr": 1, "abstract_text": "An employee fell from a scaffold."},
            ]},
        })
        with fake.patch_client(), news.client() as c:
            case = news.fetch_inspection_case(c, "k", 307000001)
        [acc] = case["accidents"]
        self.assertEqual(acc["abstract"], "An employee fell from a scaffold.")
        self.assertEqual(acc["injuries"], [
            {"degree_code": "1", "degree": "Fatality", "fall_distance_ft": 20, "fall_height_ft": 25,
             "fatality_cause_code": "4"},
            {"degree_code": "2", "degree": "Hospitalized injury", "fall_distance_ft": None,
             "fall_height_ft": None, "fatality_cause_code": None},
        ])
        self.assertIsNone(news.accident_injury({"degree_of_inj": "7"})["degree"])

    def test_every_injured_person_is_kept_past_one_page(self):           # FT-28 review: no 20-row cap
        def injuries(request):
            offset = int(request.url.params.get("offset") or 0)
            n = 200 if offset == 0 else 5
            return httpx.Response(200, json={"data": [
                {"summary_nr": 556, "rel_insp_nr": 307000001, "degree_of_inj": "3"} for _ in range(n)]},
                request=request)
        fake = FakeAPI(extra_routes={
            "/v4/get/OSHA/accident_injury/json": injuries,
            "/v4/get/OSHA/accident/json": {"data": [{"summary_nr": 556, "event_desc": "Ammonia release"}]},
            "/v4/get/OSHA/accident_abstract/json": {"data": []},
        })
        with fake.patch_client(), news.client() as c:
            case = news.fetch_inspection_case(c, "k", 307000001)
        self.assertEqual(len(case["accidents"][0]["injuries"]), 205)
        self.assertEqual([r.url.params.get("offset") for r in fake.requests_for("accident_injury")], ["0", "200"])


class WorkerSyncTests(FetchTestCase):
    def test_pi_only_sync_touches_only_pi(self):
        fake = FakeAPI()
        with fake.patch_client():
            results = news_worker.sync_sources(["federal_register_pi"])
        self.assertEqual([r.url.path for r in fake.requests], [PI_PATH])
        self.assertEqual(results, {"federal_register_pi": 2})
        rows = news_store.sync_rows()
        self.assertEqual(rows["federal_register_pi"]["last_count"], 2)

    def test_failing_source_never_blocks_others(self):
        fake = FakeAPI(fail_paths=(FR_PATH,))
        now = datetime(2026, 11, 16, 17, 0, tzinfo=timezone.utc)
        with mock.patch.dict("os.environ", {"DOL_API_KEY": "k"}), fake.patch_client():
            results = news_worker.sync_sources(
                ["federal_register", "federal_register_pi", "dol_osha"], now=now)
        self.assertEqual(results["federal_register_pi"], 2)
        self.assertEqual(results["dol_osha"], 2)
        self.assertIsInstance(results["federal_register"], str)
        rows = news_store.sync_rows()
        self.assertEqual(rows["federal_register"]["fail_count"], 1)
        self.assertIn("HTTP 500", rows["federal_register"]["last_error"])
        self.assertIsNone(rows["federal_register"]["last_ok_at"])
        self.assertEqual(rows["dol_osha"]["fail_count"], 0)
        with closing(news_store.connect()) as con:
            counts = news_store.category_counts(con)
        self.assertEqual(counts["enforcement"], 2)
        self.assertEqual(counts["public_inspection"], 2)

    def test_empty_agencies_and_malformed_payload_are_isolated(self):
        fake = FakeAPI()
        now = datetime(2026, 11, 16, 17, 0, tzinfo=timezone.utc)
        with mock.patch.dict("os.environ", {"NEWS_AGENCIES": "", "DOL_API_KEY": "k"}), fake.patch_client():
            self.assertEqual(news_worker.enabled_sources(), ["dol_osha"])
            res = news_worker.sync_sources(["federal_register", "dol_osha"], now=now)
        self.assertIsInstance(res["federal_register"], str)
        self.assertEqual(res["dol_osha"], 2)

        with mock.patch.object(news, "fetch_public_inspection", side_effect=KeyError("document_number")), \
             mock.patch.dict("os.environ", {"DOL_API_KEY": "k"}), fake.patch_client():
            res2 = news_worker.sync_sources(["federal_register_pi", "dol_osha"], now=now)
        self.assertIn("unexpected response", str(res2["federal_register_pi"]))
        self.assertEqual(res2["dol_osha"], 2)

    def test_without_key_no_dol_requests_and_not_enabled(self):
        self.assertEqual(news_worker.enabled_sources(),
                         ["federal_register", "federal_register_pi"])
        fake = FakeAPI()
        with fake.patch_client():
            news_worker.sync_sources(news_worker.enabled_sources())
        self.assertEqual(fake.requests_for("/v4/"), [])

    def test_due_sources_respects_staleness_backoff_and_key(self):
        now = datetime(2026, 11, 16, 17, 0, tzinfo=timezone.utc)   # Monday noon ET
        with closing(news_store.connect()) as con:
            news_store.record_ok(con, "federal_register", 3, now - timedelta(minutes=10))
            news_store.record_error(con, "federal_register_pi", "down", now - timedelta(minutes=1))
            con.commit()
        self.assertEqual(news_worker.due_sources(now), [])         # FR fresh, PI backing off
        self.assertEqual(news_worker.due_sources(now + timedelta(minutes=10)),
                         ["federal_register_pi"])                  # backoff over, still stale
        with mock.patch.dict("os.environ", {"DOL_API_KEY": "k"}):
            self.assertIn("dol_osha", news_worker.due_sources(now))  # never synced -> due

    def test_request_sync_force_semantics(self):
        now = datetime(2026, 11, 16, 17, 0, tzinfo=timezone.utc)
        with closing(news_store.connect()) as con:
            news_store.record_ok(con, "federal_register", 3, now)
            news_store.record_ok(con, "federal_register_pi", 2, now)
            con.commit()
        orig_due = news_worker.due_sources
        with mock.patch.object(news_worker, "due_sources", lambda n=None: orig_due(n or now)):
            self.assertEqual(news_worker.request_sync(force=False), [])
            self.assertFalse(news_worker._wake.is_set())
            queued = news_worker.request_sync(force=True)
        self.assertEqual(queued, ["federal_register", "federal_register_pi"])
        self.assertTrue(news_worker._wake.is_set())

    def test_request_sync_force_bypasses_backoff(self):
        now = datetime(2026, 11, 16, 17, 0, tzinfo=timezone.utc)
        with closing(news_store.connect()) as con:
            news_store.record_error(con, "federal_register", "down", now)
            news_store.record_ok(con, "federal_register_pi", 2, now)
            con.commit()
        orig_due = news_worker.due_sources
        with mock.patch.object(news_worker, "due_sources", lambda n=None: orig_due(n or now)):
            self.assertEqual(news_worker.request_sync(force=False), [])   # backoff + fresh
            self.assertEqual(news_worker.request_sync(force=True),
                             ["federal_register", "federal_register_pi"])

    def test_no_worker_thread_in_tests(self):
        self.assertNotIn("news-worker", [t.name for t in threading.enumerate()])

    def test_priority_backfill_caps_and_aborts_on_429(self):
        viols = [
            {"activity_nr": 100 + i, "citation_id": "01001", "standard": "19101030 G02",
             "viol_type": "S", "issuance_date": "2026-11-10", "initial_penalty": "1000", "current_penalty": "1000"}
            for i in range(7)
        ]
        insps = [
            {"activity_nr": 100 + i, "estab_name": f"CO {i}", "site_city": "A", "site_state": "TX",
             "naics_code": "238990", "insp_type": "A", "open_date": "2026-11-01"}
            for i in range(7)
        ]
        fake = FakeAPI(violations=viols, inspections=insps)
        with fake.patch_client(), news.client() as c:
            with closing(news_store.connect()) as con:
                for insp, v in zip(insps, viols):
                    news_store.upsert_article(con, news.enrich_item(news.build_enforcement_article(insp, [v])))
                con.commit()
            done = news_worker.enrich_priority_cases(c, "k", max_cases=5)
        self.assertEqual(done, 5)

        fake_429 = FakeAPI(rate_limit_paths=("/v4/get/OSHA/inspection/json",))
        with fake_429.patch_client(), news.client() as c:
            self.assertEqual(news_worker.enrich_priority_cases(c, "k", max_cases=5), 0)

    def test_multi_agency_and_installed_title_fr_sync(self):
        fake = FakeAPI()
        with mock.patch.dict("os.environ", {"NEWS_AGENCIES": "occupational-safety-and-health-administration,environmental-protection-agency"}), \
             mock.patch.object(config, "installed_titles", lambda: [29, 40]), \
             fake.patch_client():
            res = news_worker.sync_sources(["federal_register"])
        self.assertEqual(res["federal_register"], 3)
        fr_reqs = fake.requests_for(FR_PATH)
        # 2 agency queries (OSHA + EPA) + 1 CFR title query (40; 29 skipped since OSHA is covered)
        self.assertEqual(len(fr_reqs), 3)
        self.assertEqual(fr_reqs[2].url.params.get("conditions[cfr][title]"), "40")

    def test_fetch_fr_body_guards_invalid_doc_and_host(self):
        import httpx
        with httpx.Client() as c:
            with self.assertRaises(ValueError):
                news.fetch_fr_body(c, "../etc/passwd")
            self.assertIsNone(news.fetch_fr_body(c, "2026-17726", body_html_url="https://evil.example/x.html"))


if __name__ == "__main__":
    unittest.main()
