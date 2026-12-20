"""Effective-date status for Federal Register rules (Phase 2): Scheduled / In Effect / Delayed.

A Final Rule's `effective_on` is not the same as "in effect today". A future date is Scheduled;
a later delay/stay rule on the same docket or CFR part marks the earlier rule Delayed; a past
date that no newer rule has pushed out is In Effect. These label the rule, never the installed
codified text (which is untouched).
"""
from __future__ import annotations

import shutil
import tempfile
import unittest
from contextlib import closing
from datetime import date
from pathlib import Path
from unittest import mock

from app import config, news, news_store
from app.routers.news import _stamp_effective_status
from tests.base import HermeticTestCase


def _rule(**over) -> dict:
    item = {
        "guid": "fr:rule", "source": "federal_register", "agency": "occupational-safety-and-health-administration",
        "category": "rules", "doc_type": "Rule", "title": "Hazard communication.", "link": "", "pdf_url": None,
        "citation": None, "action": "Final rule.", "effective_on": None, "comments_close_on": None,
        "scheduled_on": None, "published_at": "2026-12-01", "description": "", "docket_ids": [],
        "cfr_parts": [], "sections": [], "company": None, "city": None, "state": None, "naics": None,
        "penalty_usd": None, "violation_types": [], "general_duty": 0, "unmapped_standards": 0, "takeaways": [],
    }
    item.update(over)
    return item


TODAY = date(2026, 12, 20)


class EffectiveStatusTests(HermeticTestCase):
    def test_future_effective_on_is_scheduled(self):
        self.assertEqual(news.effective_status(_rule(effective_on="2027-01-01"), TODAY), "Scheduled")

    def test_past_effective_on_is_in_effect(self):
        self.assertEqual(news.effective_status(_rule(effective_on="2026-01-01"), TODAY), "In Effect")

    def test_non_rule_or_no_date_is_empty(self):
        self.assertEqual(news.effective_status(_rule(doc_type="Notice", effective_on="2027-01-01"), TODAY), "")
        self.assertEqual(news.effective_status(_rule(effective_on=None), TODAY), "")

    def test_delay_rule_marks_the_earlier_rule_delayed(self):
        original = _rule(guid="fr:A", effective_on="2027-02-01", published_at="2026-12-01",
                         docket_ids=["OSHA-2026-0001"], cfr_parts=[{"title": 29, "part": "1910"}])
        delay = _rule(guid="fr:B", effective_on="2027-06-01", published_at="2026-12-15",
                      action="Final rule; delay of effective date.", title="Delay of effective date.",
                      docket_ids=["OSHA-2026-0001"], cfr_parts=[{"title": 29, "part": "1910"}])
        news.mark_delayed([original, delay], TODAY)
        self.assertEqual(original["effective_status"], "Delayed")
        self.assertEqual(delay["effective_status"], "Scheduled")

    def test_dates_text_reflects_status(self):
        scheduled = _rule(guid="fr:S", effective_on="2027-02-01", published_at="2026-12-01",
                          docket_ids=["OSHA-2026-0001"])
        news.mark_delayed([scheduled], TODAY)
        self.assertIn("Scheduled to take effect", news._fr_dates_text(scheduled))

        delayed = _rule(guid="fr:D", effective_on="2027-02-01", published_at="2026-12-01",
                        docket_ids=["OSHA-2026-0001"])
        delay = _rule(guid="fr:DD", effective_on="2027-06-01", published_at="2026-12-15",
                      action="Delay of effective date.", docket_ids=["OSHA-2026-0001"])
        news.mark_delayed([delayed, delay], TODAY)
        self.assertIn("Effective date delayed", news._fr_dates_text(delayed))


class EffectiveStatusStoreTests(HermeticTestCase):
    def setUp(self):
        super().setUp()
        self.tmp = Path(tempfile.mkdtemp(prefix="eff-status-"))
        self.addCleanup(shutil.rmtree, self.tmp, True)
        patcher = mock.patch.object(config, "DATA_DIR", self.tmp)
        patcher.start()
        self.addCleanup(patcher.stop)
        news_store.init_db()

    def test_read_time_stamp_marks_a_rule_delayed_by_a_later_sync(self):
        # The original rule was stored in an earlier sync; the delay rule arrives in a later one.
        original = news.enrich_item(_rule(guid="fr:A", effective_on="2027-02-01",
                                          docket_ids=["OSHA-2026-0001"],
                                          cfr_parts=[{"title": 29, "part": "1910"}]))
        delay = news.enrich_item(_rule(guid="fr:B", effective_on="2027-06-01", published_at="2026-12-15",
                                       action="Delay of effective date.", title="Delay of effective date.",
                                       docket_ids=["OSHA-2026-0001"], cfr_parts=[{"title": 29, "part": "1910"}]))
        with closing(news_store.connect()) as con:
            news_store.upsert_article(con, original)
            news_store.upsert_article(con, delay)
            con.commit()

        with news_store.read_con() as con:
            self.assertIsNotNone(con)
            articles = news_store.query_articles(con, category="rules", limit=10)["articles"]
            _stamp_effective_status(articles, con)
            by_guid = {a["guid"]: a.get("effective_status") for a in articles}
        self.assertEqual(by_guid.get("fr:A"), "Delayed")
        self.assertEqual(by_guid.get("fr:B"), "Scheduled")


if __name__ == "__main__":
    unittest.main()
