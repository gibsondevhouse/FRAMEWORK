"""Hermetic tests for app/calendar.py and GET /api/calendar (CAL-1).

Everything runs off a temporary DATA_DIR with no CFR titles installed: the route must
open with zero titles (it is registered ahead of /api/{title}, or "calendar" would be
captured as a title number and answer 422) and must never touch the network — the
`HermeticTestCase` transport guards fail any real request.
"""
import json
import sqlite3
import tempfile
import unittest
from contextlib import closing
from datetime import date, datetime, timezone
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from app import agenda, calendar, config, fr_store, news, news_store, plaw
from app.main import app
from tests.base import HermeticTestCase
from tests.news_fixtures import (FR_DOC_NOTICE, FR_DOC_PROPOSED, FR_DOC_RULE, PI_DOC_ONLY,
                                 PI_DOC_SHARED)

AGENCY = "occupational-safety-and-health-administration"
EPA = "environmental-protection-agency"
SOURCE_URL = "https://www.federalregister.gov/api/v1/documents.json"

# The shared fixtures without an `agencies` key would seed an empty agency_slugs column;
# give each one the agency slug the news fixtures use.
RULE = {**FR_DOC_RULE, "agencies": [{"name": "Occupational Safety and Health Administration", "slug": AGENCY}]}
PROPOSED = {**FR_DOC_PROPOSED, "agencies": [{"name": "Occupational Safety and Health Administration", "slug": AGENCY}]}
NOTICE = {**FR_DOC_NOTICE, "agencies": [{"name": "Occupational Safety and Health Administration", "slug": AGENCY}]}


class CalendarTestCase(HermeticTestCase):
    def setUp(self):
        super().setUp()
        self.tmp = Path(tempfile.mkdtemp(prefix="calendar-"))
        patcher = mock.patch.object(config, "DATA_DIR", self.tmp)
        patcher.start()
        self.addCleanup(patcher.stop)
        # No `with` block: lifespan never runs, so the news worker never starts.
        self.client = TestClient(app)

    def seed_fr(self, docs):
        with closing(fr_store.connect()) as con:
            fr_store.upsert_documents(con, docs, SOURCE_URL, fetched_at="2026-11-20T00:00:00+00:00")
            con.commit()

    def seed_agenda(self, rows):
        con = sqlite3.connect(agenda.db_path())
        con.executescript(agenda.SCHEMA)
        con.executemany(
            "INSERT INTO entries (rin, edition, agency_code, agency, agency_acronym, parent_code,"
            " parent, parent_acronym, title, cfr_json, timetable_json) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            [
                (row["rin"], row["edition"], "0900", row.get("agency", "OHSA"),
                 row.get("acronym", "OSHA"), "0900", "Department of Labor", "DOL",
                 row["title"], '["29 CFR 1910"]', row["timetable"])
                for row in rows
            ],
        )
        # A row may carry `run_date` (the edition's own run day) so the run-month
        # placeholder can be recognised; without one the store holds no run date.
        edition_dates: dict[str, str] = {}
        for row in rows:
            if row.get("run_date"):
                edition_dates[row["edition"]] = row["run_date"]
        con.executemany(
            "INSERT OR REPLACE INTO editions (edition, title, entries, sha256, byte_len,"
            " source_url, run_date, fetched_at) VALUES (?,?,?,?,?,?,?,?)",
            [
                (edition, "Unified Agenda", len(rows), "0" * 64, 0,
                 "https://example.invalid/agenda", run_date, "2026-11-20T00:00:00+00:00")
                for edition, run_date in edition_dates.items()
            ],
        )
        con.commit()
        con.close()

    def seed_plaw(self, rows):
        con = sqlite3.connect(plaw.db_path())
        con.executescript(plaw.SCHEMA)
        con.executemany(
            "INSERT INTO laws (id, congress, law_type, number, citation, statute, title,"
            " approved_date, bill, text, xml_z, sha256, byte_len, source_url, fetched_at)"
            " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            [
                (row["id"], 119, "public", row.get("number", 1), row.get("citation"),
                 row.get("statute"), row.get("title", "A public law"), row["approved_date"],
                 None, "", b"", "0" * 64, 0, "https://example.invalid/law", "2026-11-20T00:00:00+00:00")
                for row in rows
            ],
        )
        con.commit()
        con.close()

    def seed_news(self, items):
        with closing(news_store.connect()) as con:
            for item in items:
                news_store.upsert_article(con, item, now=datetime(2026, 11, 20, tzinfo=timezone.utc))
            con.commit()

    def get(self, **params):
        return self.client.get("/api/calendar", params=params)


class HelperTests(CalendarTestCase):
    def test_reference_date_is_eastern(self):
        # 02:30 UTC on Dec 25 is still Dec 24 in New York.
        fixed = datetime(2026, 12, 25, 2, 30, tzinfo=timezone.utc)

        class FrozenDatetime(datetime):
            @classmethod
            def now(cls, tz=None):
                return fixed.astimezone(tz) if tz is not None else fixed.replace(tzinfo=None)

        with mock.patch.object(calendar, "datetime", FrozenDatetime):
            self.assertEqual(calendar.reference_date(), date(2026, 12, 24))
        self.assertEqual(calendar.reference_date(date(2026, 3, 2)), date(2026, 3, 2))

    def test_month_window_bounds(self):
        self.assertEqual(calendar.month_window(date(2026, 2, 14)), (date(2026, 2, 1), date(2026, 2, 28)))
        self.assertEqual(calendar.month_window(date(2024, 2, 14)), (date(2024, 2, 1), date(2024, 2, 29)))
        self.assertEqual(calendar.month_window(date(2026, 12, 31)), (date(2026, 12, 1), date(2026, 12, 31)))

    def test_resolve_window(self):
        self.assertEqual(
            calendar.resolve_window(today=date(2026, 12, 24)),
            (date(2026, 12, 24), date(2026, 12, 1), date(2026, 12, 31)),
        )
        self.assertEqual(
            calendar.resolve_window(start=date(2027, 1, 5))[1:], (date(2027, 1, 5), date(2027, 1, 31)))
        self.assertEqual(
            calendar.resolve_window(end=date(2027, 2, 10))[1:], (date(2027, 2, 1), date(2027, 2, 10)))
        with self.assertRaises(ValueError):
            calendar.resolve_window(date(2027, 2, 1), date(2027, 1, 1))

    def test_filter_parsing(self):
        self.assertEqual(calendar.parse_kinds(None), calendar.DEFAULT_KINDS)
        self.assertEqual(calendar.parse_kinds("  "), calendar.DEFAULT_KINDS)
        self.assertEqual(
            calendar.parse_kinds("publication, publication ,comment_deadline"),
            ("publication", "comment_deadline"),
        )
        with self.assertRaises(ValueError):
            calendar.parse_kinds("holiday")
        self.assertEqual(calendar.parse_sources("pi"), ("pi",))
        with self.assertRaises(ValueError):
            calendar.parse_sources("dol")


class FrEventTests(CalendarTestCase):
    def test_default_kinds_skip_publication(self):
        self.seed_fr([RULE])
        body = self.get(start="2026-08-01", end="2026-09-30").json()
        self.assertEqual([e["id"] for e in body["events"]], ["fr:2026-17726:effective_date:2026-09-30"])
        event = body["events"][0]
        self.assertEqual(event["source"], "fr")
        self.assertEqual(event["kind"], "effective_date")
        self.assertEqual(event["date"], "2026-09-30")
        self.assertEqual(event["precision"], "day")
        self.assertEqual(event["title"], FR_DOC_RULE["title"])
        self.assertEqual(event["agency"], AGENCY)
        self.assertEqual(event["agencies"], [AGENCY])
        self.assertEqual(event["doc_type"], "Rule")
        self.assertEqual(event["document_number"], "2026-17726")
        self.assertEqual(event["citation"], "91 FR 55744")
        self.assertEqual(event["cfr_refs"], [{"title": 29, "part": "42", "section": ""}])
        self.assertEqual(event["docket_ids"], ["Docket No. ETA-2025-0003"])
        self.assertEqual(event["rins"], [])
        self.assertEqual(event["lifecycle"], {
            "publication_date": "2026-08-31",
            "comments_close_on": None,
            "effective_on": "2026-09-30",
            "scheduled_on": None,
        })

    def test_publication_is_opt_in(self):
        self.seed_fr([RULE])
        only = self.get(start="2026-08-01", end="2026-09-30", types="publication").json()
        self.assertEqual([e["id"] for e in only["events"]], ["fr:2026-17726:publication:2026-08-31"])
        both = self.get(start="2026-08-01", end="2026-09-30",
                        types="comment_deadline,effective_date,publication").json()
        self.assertEqual([e["kind"] for e in both["events"]], ["publication", "effective_date"])

    def test_comment_deadline_from_comments_close_on(self):
        self.seed_fr([PROPOSED])
        body = self.get(start="2026-12-01", end="2026-12-31").json()
        self.assertEqual([e["id"] for e in body["events"]],
                         ["fr:2026-20001:comment_deadline:2026-12-15"])
        self.assertEqual(body["events"][0]["lifecycle"]["comments_close_on"], "2026-12-15")

    def test_window_bounds_are_inclusive(self):
        self.seed_fr([RULE])
        self.assertEqual(len(self.get(start="2026-09-30", end="2026-09-30").json()["events"]), 1)
        self.assertEqual(len(self.get(start="2026-09-20", end="2026-09-29").json()["events"]), 0)
        self.assertEqual(len(self.get(start="2026-10-01", end="2026-10-31").json()["events"]), 0)

    def test_rins_are_carried(self):
        doc = {**FR_DOC_PROPOSED, "document_number": "2026-30002",
               "agencies": [{"slug": AGENCY}], "regulation_id_numbers": ["RIN-1234-AB56"]}
        self.seed_fr([doc])
        event = self.get(start="2026-12-01", end="2026-12-31").json()["events"][0]
        self.assertEqual(event["rins"], ["RIN-1234-AB56"])


class FilterTests(CalendarTestCase):
    def test_agency_filter_is_exact(self):
        epa_doc = {**FR_DOC_PROPOSED, "document_number": "2026-30001",
                   "agencies": [{"name": "Environmental Protection Agency", "slug": EPA}]}
        self.seed_fr([RULE, epa_doc])
        window = dict(start="2026-08-01", end="2026-12-31", types="comment_deadline,effective_date")
        osha = self.get(**window, agency=AGENCY).json()["events"]
        self.assertEqual([e["document_number"] for e in osha], ["2026-17726"])
        epa = self.get(**window, agency=EPA).json()["events"]
        self.assertEqual([e["document_number"] for e in epa], ["2026-30001"])
        self.assertEqual(self.get(**window, agency="department-of-energy").json()["events"], [])

    def test_title_and_part_filter_on_cfr_links(self):
        self.seed_fr([RULE, PROPOSED])
        window = dict(start="2026-08-01", end="2026-12-31", types="comment_deadline,effective_date")
        by_title = self.get(**window, title=29).json()["events"]
        self.assertEqual({e["document_number"] for e in by_title}, {"2026-17726", "2026-20001"})
        self.assertEqual(self.get(**window, title=40).json()["events"], [])
        by_part = self.get(**window, part="1910").json()["events"]
        self.assertEqual([e["document_number"] for e in by_part], ["2026-20001"])
        both = self.get(**window, title=29, part="42").json()["events"]
        self.assertEqual([e["document_number"] for e in both], ["2026-17726"])
        self.assertEqual(self.get(**window, title=40, part="1910").json()["events"], [])

    def test_doc_type_filter(self):
        self.seed_fr([RULE, NOTICE])
        window = dict(start="2026-11-01", end="2026-11-30", types="publication")
        self.assertEqual([e["document_number"] for e in self.get(**window, doc_type="Notice").json()["events"]],
                         ["2026-21000"])
        self.assertEqual(self.get(**window, doc_type="Rule").json()["events"], [])


class PublicInspectionTests(CalendarTestCase):
    def test_pi_schedule_without_an_fr_corpus(self):
        self.seed_news([news.enrich_item(news.pi_item(PI_DOC_ONLY, AGENCY))])
        body = self.get(start="2026-11-01", end="2026-11-30").json()
        self.assertEqual(len(body["events"]), 1)
        event = body["events"][0]
        self.assertEqual(event["id"], "pi:2026-22222:scheduled_pi:2026-11-18")
        self.assertEqual(event["source"], "pi")
        self.assertEqual(event["kind"], "scheduled_pi")
        self.assertEqual(event["date"], "2026-11-18")
        self.assertEqual(event["precision"], "day")
        self.assertEqual(event["agency"], AGENCY)
        self.assertEqual(event["doc_type"], "Notice")
        self.assertEqual(event["docket_ids"], ["OSHA-2025-0011"])
        self.assertEqual(event["lifecycle"]["scheduled_on"], "2026-11-18")
        self.assertIsNone(event["lifecycle"]["publication_date"])

    def test_a_published_document_suppresses_its_pi_row(self):
        self.seed_news([news.enrich_item(news.pi_item(PI_DOC_SHARED, AGENCY))])
        alone = self.get(start="2026-11-01", end="2026-11-30", types="scheduled_pi").json()["events"]
        self.assertEqual([e["id"] for e in alone], ["pi:2026-21000:scheduled_pi:2026-11-10"])
        # Once the corpus holds the document, its published record wins and the filing is gone.
        self.seed_fr([NOTICE])
        events = self.get(start="2026-11-01", end="2026-11-30",
                          types="scheduled_pi,publication").json()["events"]
        self.assertEqual([e["id"] for e in events], ["fr:2026-21000:publication:2026-11-10"])

    def test_newsroom_fallback_and_fr_precedence(self):
        row = news.enrich_item(news.fr_document_item(PROPOSED, AGENCY))
        row["comments_close_on"] = "2026-12-01"  # a newsroom copy that disagrees with the corpus
        self.seed_news([row])
        events = self.get(start="2026-12-01", end="2026-12-31").json()["events"]
        self.assertEqual([e["id"] for e in events], ["fr:2026-20001:comment_deadline:2026-12-01"])
        event = events[0]
        self.assertEqual(event["source"], "fr")
        self.assertEqual(event["agency"], AGENCY)
        self.assertEqual(event["cfr_refs"], [{"title": 29, "part": "1910", "section": ""}])
        self.assertEqual(event["lifecycle"]["publication_date"], "2026-11-02")
        # The corpus record now exists; its dates win (comments close December 15).
        self.seed_fr([PROPOSED])
        events = self.get(start="2026-12-01", end="2026-12-31").json()["events"]
        self.assertEqual([e["id"] for e in events], ["fr:2026-20001:comment_deadline:2026-12-15"])

    def test_dol_enforcement_rows_never_become_events(self):
        item = {
            **news.empty_item(),
            "guid": "dol-insp:306953084", "source": "dol_osha", "agency": AGENCY,
            "category": "enforcement", "title": "Inspection", "link": "https://www.osha.gov/x",
            "published_at": "2026-11-20", "effective_on": "2026-11-25",
            "comments_close_on": "2026-11-26", "scheduled_on": "2026-11-27",
        }
        self.seed_news([item])
        events = self.get(start="2026-11-01", end="2026-11-30",
                          types="comment_deadline,effective_date,scheduled_pi,publication").json()["events"]
        self.assertEqual(events, [])

    def test_source_filter(self):
        self.seed_news([news.enrich_item(news.pi_item(PI_DOC_ONLY, AGENCY))])
        self.seed_fr([RULE])
        window = dict(start="2026-09-01", end="2026-11-30")
        self.assertEqual({e["source"] for e in self.get(**window, source="pi").json()["events"]}, {"pi"})
        self.assertEqual({e["source"] for e in self.get(**window, source="fr").json()["events"]}, {"fr"})
        self.assertEqual(len(self.get(**window).json()["events"]), 2)

    def test_newsroom_rows_respect_the_cfr_filters(self):
        self.seed_news([news.enrich_item(news.pi_item(PI_DOC_ONLY, AGENCY))])
        # The fixture carries no cfr_parts, so every CFR filter excludes it.
        self.assertEqual(self.get(start="2026-11-01", end="2026-11-30", title=29).json()["events"], [])
        self.assertEqual(self.get(start="2026-11-01", end="2026-11-30", part="1910").json()["events"], [])


class SummaryTests(CalendarTestCase):
    """`calendar.summary` and `GET /api/calendar/summary` (the nav pill and Home card)."""

    REF = date(2026, 12, 1)

    def seed_proposed(self, day: str, number: str) -> None:
        doc = {**PROPOSED, "document_number": number, "comments_close_on": day}
        doc["html_url"] = f"https://www.federalregister.gov/documents/2026/11/02/{number}/proposed"
        self.seed_fr([doc])

    def test_missing_store_is_zeroes_and_an_empty_list(self):
        self.assertEqual(calendar.summary(today=self.REF), {
            "reference_date": "2026-12-01",
            "closing_7d": 0,
            "closing_30d": 0,
            "upcoming": [],
        })

    def test_boundaries_today_plus_6_7_29_and_30(self):
        self.seed_proposed("2026-12-01", "2026-30001")   # today
        self.seed_proposed("2026-12-07", "2026-30002")   # +6, last urgent day
        self.seed_proposed("2026-12-08", "2026-30003")   # +7, thirty-day only
        self.seed_proposed("2026-12-30", "2026-30004")   # +29, last day in window
        self.seed_proposed("2026-12-31", "2026-30005")   # +30, outside
        self.seed_proposed("2026-11-30", "2026-30006")   # yesterday, outside
        body = calendar.summary(today=self.REF)
        self.assertEqual(body["closing_7d"], 2)
        self.assertEqual(body["closing_30d"], 4)
        self.assertEqual([row["date"] for row in body["upcoming"]],
                         ["2026-12-01", "2026-12-07", "2026-12-08"])
        self.assertEqual(body["upcoming"][0], {
            "id": "fr:2026-30001:comment_deadline:2026-12-01",
            "date": "2026-12-01",
            "title": PROPOSED["title"],
            "agency": AGENCY,
            "document_number": "2026-30001",
            "citation": "91 FR 60123",
        })

    def test_only_comment_deadlines_count(self):
        self.seed_fr([RULE])   # effective date only, no comment period
        self.assertEqual(calendar.summary(today=date(2026, 9, 1))["closing_30d"], 0)

    def test_route_answers_the_same_payload_with_no_store(self):
        with mock.patch.object(calendar, "reference_date", lambda today=None: self.REF):
            res = self.client.get("/api/calendar/summary")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.headers["cache-control"], "no-store")
        self.assertEqual(res.json(), {
            "reference_date": "2026-12-01",
            "closing_7d": 0,
            "closing_30d": 0,
            "upcoming": [],
        })


class ApiTests(CalendarTestCase):
    def test_missing_stores_return_an_empty_envelope(self):
        res = self.get(start="2026-11-01", end="2026-11-30")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["events"], [])
        self.assertEqual(body["start"], "2026-11-01")
        self.assertEqual(body["end"], "2026-11-30")
        self.assertEqual(body["reference_date"], calendar.reference_date().isoformat())
        self.assertEqual(res.headers["cache-control"], "no-store")

    def test_default_window_is_the_current_et_month(self):
        body = self.client.get("/api/calendar").json()
        ref = calendar.reference_date()
        lo, hi = calendar.month_window(ref)
        self.assertEqual(body["reference_date"], ref.isoformat())
        self.assertEqual(body["start"], lo.isoformat())
        self.assertEqual(body["end"], hi.isoformat())

    def test_invalid_input_answers_422(self):
        for url in (
            "/api/calendar?start=not-a-date",
            "/api/calendar?types=holiday",
            "/api/calendar?source=dol",
            "/api/calendar?start=2027-01-02&end=2027-01-01",
        ):
            self.assertEqual(self.client.get(url).status_code, 422, url)

    def test_ids_are_stable_unique_and_sorted(self):
        self.seed_fr([RULE, PROPOSED])
        self.seed_news([news.enrich_item(news.pi_item(PI_DOC_ONLY, AGENCY))])
        events = self.get(start="2026-08-01", end="2026-12-31",
                          types="comment_deadline,effective_date,scheduled_pi,publication").json()["events"]
        ids = [e["id"] for e in events]
        self.assertEqual(len(ids), len(set(ids)))
        self.assertEqual(len(ids), 5)
        for event in events:
            self.assertRegex(event["id"], r"^(fr|pi):[^:]+:[a-z_]+:\d{4}-\d{2}-\d{2}$")
            self.assertEqual(
                event["id"],
                f"{event['source']}:{event['document_number']}:{event['kind']}:{event['date']}")
        self.assertEqual(events, sorted(
            events, key=lambda e: (e["date"], e["source"], e["document_number"], e["kind"])))


class AgendaSourceTests(CalendarTestCase):
    """Unified Agenda milestones: newest edition only, and never an invented day."""

    def seed(self, rows):
        self.seed_agenda(rows)

    def agenda(self, **params):
        params.setdefault("source", "agenda")
        params.setdefault("types", "agenda_nprm,agenda_final_rule,agenda_comment_end")
        params.setdefault("start", "2026-01-01")
        params.setdefault("end", "2026-12-31")
        return self.get(**params).json()["events"]

    def test_day_and_month_dates(self):
        self.seed([{
            "rin": "1218-AC99", "edition": "202610", "title": "Hazard Communication update",
            "timetable": json.dumps([
                {"action": "NPRM", "date": "11/00/2026", "fr_citation": None},
                {"action": "Final Rule", "date": "08/30/2026", "fr_citation": None},
            ]),
        }])
        events = self.agenda()
        self.assertEqual([e["id"] for e in events], [
            "agenda:1218-AC99:agenda_final_rule:2026-08-30",
            "agenda:1218-AC99:agenda_nprm:2026-11-01",
        ])
        month, day = events[1], events[0]
        self.assertEqual(month["precision"], "month")
        self.assertEqual(month["kind"], "agenda_nprm")
        self.assertEqual(day["precision"], "day")
        self.assertEqual(day["kind"], "agenda_final_rule")
        self.assertEqual(day["source"], "agenda")
        self.assertEqual(day["document_number"], "1218-AC99")
        self.assertEqual(day["rin"], "1218-AC99")
        self.assertEqual(day["edition"], "202610")
        self.assertEqual(day["agency"], "OSHA")
        self.assertEqual(day["cfr_refs"], [{"title": 29, "part": "1910", "section": ""}])
        self.assertEqual(day["title"], "Hazard Communication update")

    def test_newest_edition_wins(self):
        self.seed([
            {"rin": "1218-AC99", "edition": "202604", "title": "Old edition",
             "timetable": json.dumps([{"action": "NPRM", "date": "06/01/2026", "fr_citation": None}])},
            {"rin": "1218-AC99", "edition": "202610", "title": "New edition",
             "timetable": json.dumps([{"action": "NPRM", "date": "11/01/2026", "fr_citation": None}])},
        ])
        events = self.agenda()
        self.assertEqual([e["title"] for e in events], ["New edition"])

    def test_noise_dates_and_actions_are_skipped(self):
        self.seed([{
            "rin": "1218-AC99", "edition": "202610", "title": "Noisy timetable",
            "timetable": json.dumps([
                {"action": "NPRM", "date": "To Be Determined", "fr_citation": None},
                {"action": "NPRM", "date": "", "fr_citation": None},
                {"action": "NPRM", "date": "00/2026", "fr_citation": None},
                {"action": "NPRM", "date": "02/30/2026", "fr_citation": None},
                {"action": "NPRM", "date": "13/01/2026", "fr_citation": None},
                {"action": "Completed Actions", "date": "03/01/2026", "fr_citation": None},
                {"action": "Other", "date": "04/01/2026", "fr_citation": None},
                {"action": "nprm", "date": "10/02/2026", "fr_citation": None},
            ]),
        }])
        self.assertEqual([e["id"] for e in self.agenda()], ["agenda:1218-AC99:agenda_nprm:2026-10-02"])

    def test_action_map(self):
        self.seed([{
            "rin": "1218-AC99", "edition": "202610", "title": "Actions",
            "timetable": json.dumps([
                {"action": "ANPRM", "date": "02/02/2026", "fr_citation": None},
                {"action": "SNPRM", "date": "03/03/2026", "fr_citation": None},
                {"action": "Interim Final Rule", "date": "04/04/2026", "fr_citation": None},
                {"action": "Direct Final Rule", "date": "05/05/2026", "fr_citation": None},
                {"action": "Comment Period End", "date": "06/06/2026", "fr_citation": None},
            ]),
        }])
        self.assertEqual(
            [(e["kind"], e["date"]) for e in self.agenda()],
            [("agenda_nprm", "2026-02-02"), ("agenda_nprm", "2026-03-03"),
             ("agenda_final_rule", "2026-04-04"), ("agenda_final_rule", "2026-05-05"),
             ("agenda_comment_end", "2026-06-06")],
        )

    def test_month_event_matches_any_window_in_its_month(self):
        self.seed([{
            "rin": "1218-AC99", "edition": "202610", "title": "Projection",
            "timetable": json.dumps([{"action": "Final Rule", "date": "11/00/2026", "fr_citation": None}]),
        }])
        self.assertEqual(len(self.agenda(start="2026-11-20", end="2026-11-25")), 1)
        self.assertEqual(self.agenda(start="2026-12-01", end="2026-12-31"), [])

    def test_agenda_is_off_by_default_and_a_missing_store_is_empty(self):
        self.seed([{
            "rin": "1218-AC99", "edition": "202610", "title": "Projection",
            "timetable": json.dumps([{"action": "NPRM", "date": "11/01/2026", "fr_citation": None}]),
        }])
        hidden = self.get(start="2026-11-01", end="2026-11-30",
                          types="agenda_nprm").json()["events"]
        self.assertEqual(hidden, [])
        self.assertEqual(self.get(start="2026-11-01", end="2026-11-30", source="plaw").json()["events"], [])

    def test_run_month_placeholder_is_undated(self):
        # QUIRK-008: this edition's run month is July 2026, so `07/00` is "date not set",
        # while `08/00` is a real month projection and `08/15` a real day.
        self.seed([{
            "rin": "1218-AC99", "edition": "202610", "title": "Hazard Communication update",
            "run_date": "2026-07-03",
            "timetable": json.dumps([
                {"action": "NPRM", "date": "07/00/2026", "fr_citation": None},
                {"action": "Final Rule", "date": "08/00/2026", "fr_citation": None},
                {"action": "Comment Period End", "date": "08/15/2026", "fr_citation": None},
            ]),
        }])
        by_date = {e["date"]: e for e in self.agenda()}
        undated = by_date["2026-07-01"]
        month = by_date["2026-08-01"]
        day = by_date["2026-08-15"]
        self.assertTrue(undated["undated"])
        self.assertEqual(undated["precision"], "month")
        self.assertNotIn("undated", month)  # a real month projection is not flagged
        self.assertNotIn("undated", day)
        # The placeholder stays month precision and `.ics` leaves it out rather than invent a day.
        ics = self.client.get("/api/calendar/export.ics", params={
            "start": "2026-07-01", "end": "2026-07-31", "source": "agenda",
        }).text
        self.assertNotIn("1218-AC99", ics)

    def test_no_run_date_leaves_projections_unflagged(self):
        # An older store without an `editions` row keeps every month projection a plain month.
        self.seed([{
            "rin": "1218-AC99", "edition": "202610", "title": "Projection",
            "timetable": json.dumps([{"action": "NPRM", "date": "07/00/2026", "fr_citation": None}]),
        }])
        event = self.agenda(start="2026-07-01", end="2026-07-31")[0]
        self.assertEqual(event["precision"], "month")
        self.assertNotIn("undated", event)


class PlawSourceTests(CalendarTestCase):
    """Public-law enactments as a peer source, one day each, never a projected month."""

    def seed(self, rows):
        self.seed_plaw(rows)

    def test_enactment_events(self):
        self.seed([
            {"id": "119-1", "title": "An Act to improve workplace safety",
             "citation": "139 Stat. 1", "approved_date": "2026-09-30"},
            {"id": "119-2", "title": "Malformed", "approved_date": "2026-09-xx"},
            {"id": "119-3", "title": "Missing", "approved_date": None},
        ])
        events = self.get(start="2026-09-01", end="2026-09-30", source="plaw").json()["events"]
        self.assertEqual([e["id"] for e in events], ["plaw:119-1:enacted:2026-09-30"])
        event = events[0]
        self.assertEqual(event["source"], "plaw")
        self.assertEqual(event["kind"], "plaw_enacted")
        self.assertEqual(event["precision"], "day")
        self.assertEqual(event["law_id"], "119-1")
        self.assertEqual(event["document_number"], "119-1")
        self.assertEqual(event["citation"], "139 Stat. 1")
        self.assertEqual(event["title"], "An Act to improve workplace safety")
        self.assertIsNone(event["agency"])

    def test_plaw_is_off_by_default(self):
        self.seed([{"id": "119-1", "title": "A law", "approved_date": "2026-09-30"}])
        self.assertEqual(self.get(start="2026-09-01", end="2026-09-30").json()["events"], [])
        self.assertEqual(len(self.get(start="2026-09-01", end="2026-09-30", source="plaw").json()["events"]), 1)


class SourceAwareDefaultsTests(CalendarTestCase):
    def test_parse_sources_accepts_every_framework(self):
        self.assertEqual(calendar.parse_sources("fr,agenda,plaw"), ("fr", "agenda", "plaw"))
        self.assertEqual(calendar.parse_sources("pi"), ("pi",))

    def test_default_kinds_follow_the_requested_sources(self):
        self.assertEqual(calendar.parse_kinds(None), calendar.DEFAULT_KINDS)
        self.assertEqual(
            calendar.parse_kinds(None, sources=("agenda",)),
            ("agenda_nprm", "agenda_final_rule", "agenda_comment_end"),
        )
        self.assertEqual(
            calendar.parse_kinds(None, sources=("fr", "plaw")),
            ("comment_deadline", "effective_date", "plaw_enacted"),
        )
        self.assertEqual(
            calendar.parse_kinds("agenda_nprm,plaw_enacted"),
            ("agenda_nprm", "plaw_enacted"),
        )


if __name__ == "__main__":
    unittest.main()
