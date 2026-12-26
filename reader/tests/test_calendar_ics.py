"""RFC 5545 tests for app/calendar_ics.py and GET /api/calendar/export.ics (CAL-5).

The serializer is pure, so most of these run without a store; the endpoint tests seed a
temporary DATA_DIR the way tests/test_calendar.py does. The transport guards of
`HermeticTestCase` fail any real request.
"""
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
import tempfile
import unittest
from unittest import mock

from fastapi.testclient import TestClient

from app import calendar, calendar_ics, config, fr_store
from app.main import app
from tests.base import HermeticTestCase
from tests.news_fixtures import FR_DOC_NOTICE, FR_DOC_PROPOSED, FR_DOC_RULE

STAMP = datetime(2026, 12, 24, 9, 30, tzinfo=timezone.utc)


def ics_event(**over):
    event = {
        "id": "fr:2026-17726:comment_deadline:2027-01-12",
        "source": "fr",
        "kind": "comment_deadline",
        "date": "2027-01-12",
        "precision": "day",
        "title": "Hazard Communication",
        "agency": "osha",
        "agencies": ["osha"],
        "doc_type": "Proposed Rule",
        "document_number": "2026-17726",
        "citation": "91 FR 55744",
        "cfr_refs": [{"title": 29, "part": "1910", "section": "1910.1200"}],
        "docket_ids": ["OSHA-2026-0001"],
        "rins": ["1218-AC99"],
        "lifecycle": {
            "publication_date": "2026-11-02",
            "comments_close_on": "2027-01-12",
            "effective_on": None,
            "scheduled_on": None,
        },
    }
    event.update(over)
    if "id" not in over:
        event["id"] = f"{event['source']}:{event['document_number']}:{event['kind']}:{event['date']}"
    return event


def ics_lines(text: str) -> list[str]:
    """Physical lines without their CRLF; asserts the file's line endings on the way."""
    assert text.endswith("\r\n"), "the calendar must end with CRLF"
    body = text[:-2]
    assert "\n" not in body.replace("\r\n", ""), "a bare LF appeared"
    return body.split("\r\n")


class EscapeTests(unittest.TestCase):
    def test_each_special_character_is_escaped(self):
        self.assertEqual(calendar_ics.escape_ics_text("a\\b"), "a\\\\b")
        self.assertEqual(calendar_ics.escape_ics_text("a;b"), "a\\;b")
        self.assertEqual(calendar_ics.escape_ics_text("a,b"), "a\\,b")
        self.assertEqual(calendar_ics.escape_ics_text("a\nb"), "a\\nb")
        self.assertEqual(calendar_ics.escape_ics_text("a\r\nb"), "a\\nb")
        self.assertEqual(calendar_ics.escape_ics_text("a\rb"), "a\\nb")
        # The backslash escape runs first, so a literal `\n` stays literal and a
        # comma already escaped is not double-escaped.
        self.assertEqual(calendar_ics.escape_ics_text("\\n"), "\\\\n")
        self.assertEqual(calendar_ics.escape_ics_text("\\,x"), "\\\\\\,x")

    def test_a_title_cannot_break_the_event_structure(self):
        text = calendar_ics.render_ics(
            [ics_event(title="Line one\r\nSUMMARY:Injected, with; punctuation\\")],
            now=STAMP,
        )
        lines = ics_lines(text)
        summaries = [line for line in lines if line.startswith("SUMMARY:")]
        self.assertEqual(len(summaries), 1)
        self.assertEqual(
            summaries[0],
            "SUMMARY:Comment deadline: Line one\\nSUMMARY:Injected\\, with\\; punctuation\\\\",
        )


class FoldTests(unittest.TestCase):
    def test_physical_lines_are_at_most_75_octets(self):
        long_title = ("Hazard Communication Standard " * 8).strip()
        text = calendar_ics.render_ics([ics_event(title=long_title)], now=STAMP)
        lines = ics_lines(text)
        for line in lines:
            self.assertLessEqual(len(line.encode("utf-8")), 75, line)
        # Unfolding (dropping CRLF + space) restores the logical line exactly.
        unfolded = text.replace("\r\n ", "")
        self.assertIn(f"SUMMARY:Comment deadline: {long_title}", unfolded)

    def test_multibyte_characters_are_never_split(self):
        title = ("Règlement (UE) 2026/1 — sécurité au travail, santé publique; « précautions » " * 3).strip()
        text = calendar_ics.render_ics([ics_event(title=title)], now=STAMP)
        for line in ics_lines(text):
            self.assertLessEqual(len(line.encode("utf-8")), 75)
            line.encode("utf-8").decode("utf-8")  # every physical line is valid UTF-8
        self.assertIn(calendar_ics.escape_ics_text(title), text.replace("\r\n ", ""))

    def test_folding_keeps_a_short_line_intact(self):
        self.assertEqual(calendar_ics.fold_ics_line("SUMMARY:short"), "SUMMARY:short")
        self.assertEqual(calendar_ics.fold_ics_line("x" * 75), "x" * 75)
        self.assertEqual(calendar_ics.fold_ics_line("x" * 76), "x" * 75 + "\r\n x")


class RenderTests(unittest.TestCase):
    def test_calendar_headers_and_event_shape(self):
        lines = ics_lines(calendar_ics.render_ics([ics_event()], now=STAMP))
        self.assertEqual(lines[0], "BEGIN:VCALENDAR")
        self.assertIn("VERSION:2.0", lines)
        self.assertIn("PRODID:-//FRAMEWORK//Calendar//EN", lines)
        self.assertIn("CALSCALE:GREGORIAN", lines)
        self.assertIn("X-WR-CALNAME:FRAMEWORK deadlines", lines)
        self.assertIn("BEGIN:VEVENT", lines)
        self.assertIn("UID:fr:2026-17726:comment_deadline:2027-01-12@framework.local", lines)
        self.assertIn("DTSTART;VALUE=DATE:20270112", lines)
        self.assertIn("DTEND;VALUE=DATE:20270113", lines)
        self.assertEqual(lines[-1], "END:VCALENDAR")

    def test_dtstamp_is_utc_from_the_injected_now(self):
        text = calendar_ics.render_ics([ics_event()], now=STAMP)
        self.assertIn("DTSTAMP:20261224T093000Z", text)
        # A naive datetime is taken to be UTC rather than shifted by the local zone.
        naive = calendar_ics.render_ics(
            [ics_event()], now=datetime(2026, 12, 24, 9, 30),
        )
        self.assertIn("DTSTAMP:20261224T093000Z", naive)

    def test_dtend_is_the_exclusive_next_day_across_rollovers(self):
        cases = {
            "2027-01-31": "20270201",
            "2027-12-31": "20280101",
            "2028-02-28": "20280229",  # 2028 is a leap year
            "2028-02-29": "20280301",
        }
        for day, expected in cases.items():
            text = calendar_ics.render_ics([ics_event(date=day)], now=STAMP)
            self.assertIn(f"DTEND;VALUE=DATE:{expected}", text, day)

    def test_uid_is_stable_and_distinguishes_kind_and_date(self):
        uid = "UID:fr:2026-17726:comment_deadline:2027-01-12@framework.local"
        first = calendar_ics.render_ics([ics_event()], now=STAMP)
        second = calendar_ics.render_ics([ics_event()], now=STAMP)
        self.assertEqual(first, second)
        self.assertIn(uid, first)
        self.assertNotIn(uid, calendar_ics.render_ics([ics_event(kind="effective_date")], now=STAMP))
        self.assertNotIn(uid, calendar_ics.render_ics([ics_event(date="2027-01-13")], now=STAMP))

    def test_description_carries_the_provenance_and_escapes_newlines(self):
        text = calendar_ics.render_ics([ics_event()], now=STAMP)
        self.assertIn(
            "DESCRIPTION:91 FR 55744\\nProposed Rule\\nAgency: osha\\n"
            "Docket: OSHA-2026-0001\\nRIN: 1218-AC99\\n29 CFR 1910.1200\\nSource: FRAMEWORK",
            text.replace("\r\n ", ""),
        )

    def test_part_only_cfr_ref_and_missing_fields(self):
        text = calendar_ics.render_ics([ics_event(
            citation=None, agency=None, doc_type=None, docket_ids=[], rins=[],
            cfr_refs=[{"title": 40, "part": "261", "section": ""}],
            title="",
        )], now=STAMP)
        unfolded = text.replace("\r\n ", "")
        self.assertIn("SUMMARY:Comment deadline", unfolded)
        self.assertIn("DESCRIPTION:40 CFR part 261\\nSource: FRAMEWORK", unfolded)

    def test_month_precision_events_are_skipped(self):
        month = ics_event(
            id="agenda:1218-AC99:agenda_final_rule:2027-06-01",
            kind="agenda_final_rule",
            date="2027-06-01",
            precision="month",
        )
        text = calendar_ics.render_ics([ics_event(), month], now=STAMP)
        self.assertEqual(text.count("BEGIN:VEVENT"), 1)
        self.assertNotIn("agenda_final_rule", text)

    def test_empty_calendar_is_valid(self):
        text = calendar_ics.render_ics([], now=STAMP)
        self.assertEqual(ics_lines(text), [
            "BEGIN:VCALENDAR",
            "VERSION:2.0",
            "PRODID:-//FRAMEWORK//Calendar//EN",
            "CALSCALE:GREGORIAN",
            "X-WR-CALNAME:FRAMEWORK deadlines",
            "END:VCALENDAR",
        ])


class IcsEndpointTests(HermeticTestCase):
    """The route over a temporary DATA_DIR: seeded Federal Register documents only."""

    def setUp(self):
        super().setUp()
        self.calendar = calendar
        self.tmp = Path(tempfile.mkdtemp(prefix="calendar-ics-"))
        patcher = mock.patch.object(config, "DATA_DIR", self.tmp)
        patcher.start()
        self.addCleanup(patcher.stop)
        agency = "occupational-safety-and-health-administration"
        docs = [
            {**doc, "agencies": [{"name": agency, "slug": agency}]}
            for doc in (FR_DOC_RULE, FR_DOC_PROPOSED, FR_DOC_NOTICE)
        ]
        with closing(fr_store.connect()) as con:
            fr_store.upsert_documents(
                con, docs, "https://www.federalregister.gov/api/v1/documents.json",
                fetched_at="2026-11-20T00:00:00+00:00",
            )
            con.commit()
        self.client = TestClient(app)

    def export(self, **params):
        return self.client.get("/api/calendar/export.ics", params=params)

    def test_filtered_export_has_the_headers_and_one_event(self):
        res = self.export(start="2026-12-01", end="2026-12-31")
        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.headers["content-type"].startswith("text/calendar"))
        self.assertIn("charset=utf-8", res.headers["content-type"])
        self.assertEqual(
            res.headers["content-disposition"],
            'attachment; filename="framework-calendar.ics"',
        )
        self.assertEqual(res.headers["cache-control"], "no-store")
        body = res.text
        self.assertTrue(body.endswith("\r\n"))
        self.assertNotIn("\n", body.replace("\r\n", ""))
        self.assertEqual(body.count("BEGIN:VEVENT"), 1)
        self.assertIn("UID:fr:2026-20001:comment_deadline:2026-12-15@framework.local", body)
        self.assertIn("SUMMARY:Comment deadline: Hazard Communication: Proposed Amendments", body)

    def test_a_single_event_exports_by_id(self):
        res = self.export(id="fr:2026-20001:comment_deadline:2026-12-15")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(
            res.headers["content-disposition"],
            'attachment; filename="framework-event.ics"',
        )
        self.assertEqual(res.text.count("BEGIN:VEVENT"), 1)
        self.assertIn("UID:fr:2026-20001:comment_deadline:2026-12-15@framework.local", res.text)

    def test_id_wins_over_conflicting_filters(self):
        res = self.export(
            id="fr:2026-20001:comment_deadline:2026-12-15",
            start="2020-01-01", end="2020-01-02",
        )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.text.count("BEGIN:VEVENT"), 1)

    def test_unknown_id_is_a_404(self):
        res = self.export(id="fr:2026-99999:comment_deadline:2099-01-01")
        self.assertEqual(res.status_code, 404)
        self.assertEqual(res.json(), {"detail": "Unknown calendar event."})

    def test_malformed_id_is_a_404_not_a_500(self):
        res = self.export(id="not-an-event")
        self.assertEqual(res.status_code, 404)
        self.assertEqual(res.json(), {"detail": "Unknown calendar event."})

    def test_bad_date_filter_is_a_422(self):
        res = self.export(start="not-a-date")
        self.assertEqual(res.status_code, 422)

    def test_month_precision_events_never_reach_the_file(self):
        month = ics_event(
            id="agenda:1218-AC99:agenda_final_rule:2027-06-01",
            kind="agenda_final_rule",
            date="2027-06-01",
            precision="month",
        )
        with mock.patch.object(self.calendar, "events", lambda *a, **k: [ics_event(), month]):
            res = self.export(start="2027-01-01", end="2027-06-30")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.text.count("BEGIN:VEVENT"), 1)
        self.assertNotIn("agenda_final_rule", res.text)
