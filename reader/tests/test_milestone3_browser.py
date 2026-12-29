"""Playwright behavioral tests for Milestone 3 (Phases 5, 6, 7 & Cross-Cutting):
- Title Start Page: dynamic fallback for uncurated titles, Continue bar, categorized References & Authorities hub, retired URL banner, zero "Getting around"
- Reverse "Cited by N" header button, searchable popover, and Split trigger
- Statutory IBR standard wrapping (.xref-ibr) and hover/click peek to § 1910.6
- Clause-level Cite / Clip hover pill & #ask-float Clip -> Workspace persistence
- Per-part reading mode persistence (units vs full)
- Search (#sf-text) and Library (#lib-filter) partial DOM updates preserving focus & identity
"""
from __future__ import annotations

import copy
import os
import threading
import time
import unittest
from unittest import mock

import uvicorn

try:
    from playwright.sync_api import sync_playwright
    HAVE_PLAYWRIGHT = True
except ImportError:
    HAVE_PLAYWRIGHT = False

from contextlib import closing

from app import agenda, constitution, fr_store, gov_http, news_store, news_worker, plaw, store, usc_build, usc_client, workspaces_store
from app.library import client as lib_client
from app.sources import selection as sources_selection
from app.main import app
import fake_titles
from tests.base import HermeticTestCase, TRACKED_KEYS, watch_policy_violations
from tests.test_new_corpora import FakeGov, plaw_xml, zip_of
from tests.test_usc_corpus import FakeOLRC
from tests.test_fr_corpus import HAZCOM

REQUIRE_BROWSER = os.environ.get("REQUIRE_BROWSER") == "1"

M3_29_XML = fake_titles.XML[29].replace(
    '<DIV6 N="Subpart H" TYPE="SUBPART">',
    '<DIV6 N="Subpart A" TYPE="SUBPART"><HEAD>Subpart A—General</HEAD>'
    + fake_titles._section(
        "1910.6",
        "Incorporation by reference.",
        "<P>(e) <I>ANSI.</I> (73) American National Standards Institute (ANSI) Z89.1-2009, "
        "Industrial Head Protection; IBR approved for § 1910.135. "
        "Web site: www.safetyequipment.org. Legacy portal: https://www.wdol.gov/sca.aspx.</P>",
    )
    + "</DIV6>"
    + '<DIV6 N="Subpart H" TYPE="SUBPART">',
)

M3_29_STRUCT = copy.deepcopy(fake_titles.STRUCTURE[29])
M3_29_STRUCT["children"][0]["children"][0]["children"][0]["children"].insert(
    0,
    {
        "type": "subpart",
        "identifier": "A",
        "label": "Subpart A",
        "label_description": "General",
        "children": [fake_titles._sec("1910.6", "Incorporation by reference.")],
    },
)


@unittest.skipUnless(HAVE_PLAYWRIGHT, "playwright is required")
class Milestone3BrowserTests(HermeticTestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.saved_env = {k: os.environ.get(k) for k in TRACKED_KEYS}
        for k in TRACKED_KEYS:
            os.environ.pop(k, None)

        cls.fake = fake_titles.FakeTitles(titles=(29, 40))
        with mock.patch.dict(fake_titles.XML, {29: M3_29_XML}), \
             mock.patch.dict(fake_titles.STRUCTURE, {29: M3_29_STRUCT}):
            cls.fake.install()

        with lib_client._cache_lock:
            lib_client._catalog = None
            lib_client._structures.clear()

        cls.patches = [
            mock.patch.object(news_worker, "start", lambda: None),
            mock.patch.object(news_worker, "request_sync", lambda force=False: []),
        ]
        for p in cls.patches:
            p.start()

        news_store.connect().close()

        uv_cfg = uvicorn.Config(app, host="127.0.0.1", port=0, log_level="warning", lifespan="on")
        cls.server = uvicorn.Server(uv_cfg)
        cls.thread = threading.Thread(target=cls.server.run, name="m3-uvicorn", daemon=True)
        cls.thread.start()
        deadline = time.time() + 15
        while not cls.server.started:
            if time.time() > deadline:
                raise RuntimeError("uvicorn did not start")
            time.sleep(0.05)
        cls.port = cls.server.servers[0].sockets[0].getsockname()[1]
        cls.base_url = f"http://127.0.0.1:{cls.port}"

        cls.playwright = sync_playwright().start()
        try:
            cls.browser = cls.playwright.chromium.launch(args=["--hide-scrollbars"])
        except Exception:
            cls.playwright.stop()
            cls.server.should_exit = True
            cls.thread.join(timeout=5)
            for p in cls.patches:
                p.stop()
            cls.fake.remove()
            if REQUIRE_BROWSER:
                raise
            raise unittest.SkipTest("Chromium not installed") from None

    @classmethod
    def tearDownClass(cls):
        if getattr(cls, "browser", None):
            cls.browser.close()
        if getattr(cls, "playwright", None):
            cls.playwright.stop()
        if getattr(cls, "server", None):
            cls.server.should_exit = True
            cls.thread.join(timeout=10)
        for p in getattr(cls, "patches", []):
            p.stop()
        if getattr(cls, "fake", None):
            cls.fake.remove()
        store.reset_connections()
        for k, v in getattr(cls, "saved_env", {}).items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        super().tearDownClass()

    def setUp(self):
        super().setUp()
        workspaces_store.clear()
        sources_selection.reset()
        self.addCleanup(workspaces_store.clear)
        self.addCleanup(sources_selection.reset)
        self.context = self.browser.new_context(viewport={"width": 1280, "height": 800})
        self.addCleanup(self.context.close)
        watch_policy_violations(self, self.context)
        self.external: list[str] = []

        def router(route):
            url = route.request.url
            if url.startswith(self.base_url) or url.startswith("data:"):
                route.continue_()
            else:
                self.external.append(url)
                route.abort()

        self.context.route("**/*", router)

    def _new_page(self):
        page = self.context.new_page()
        page_errors = []
        page.on("pageerror", lambda err: page_errors.append(str(err)))
        page._page_errors = page_errors
        return page

    def test_title_start_references_resume_and_dynamic_fallback(self):
        page = self._new_page()

        # Record real reading activity in Title 29 so the Continue button appears.
        page.goto(f"{self.base_url}/#/title/29/section/1910.1200", wait_until="networkidle")
        page.wait_for_selector(".const-unit-title:has-text('1910.1200')", timeout=10000)

        # Title 29 Start Page: editorial masthead, Chapters & Parts directory, folded References & Authorities
        page.goto(f"{self.base_url}/#/title/29/", wait_until="networkidle")
        page.wait_for_selector(".cfr-ts-head", timeout=10000)
        page.wait_for_selector(".cfr-ts-dir:has-text('Part 1910')", timeout=5000)
        page.wait_for_selector(".title-resume:has-text('Continue in Title 29')", timeout=5000)
        page.wait_for_selector("#ts-almanac.is-collapsed", timeout=5000)
        page.locator("#ref-hub-toggle").click()
        page.wait_for_selector("#ts-almanac.is-open", timeout=5000)
        page.wait_for_selector("#ts-cited-slot .ts-cited-row", timeout=10000)
        page.wait_for_selector(".ref-hub .ref-item", timeout=10000)

        view_text = page.locator("#view").inner_text()
        self.assertNotIn("Getting around", view_text)
        self.assertNotIn("ALMANAC", view_text.upper())
        self.assertNotIn("LEAD BEAT", view_text.upper())
        self.assertIn("REFERENCES & AUTHORITIES", view_text.upper())
        self.assertIn("MOST-CITED IN TITLE 29", view_text.upper())
        self.assertIn("safetyequipment.org", view_text)
        self.assertIn("wdol.gov", view_text)
        self.assertIn("Retired URL", view_text)
        self.assertIn("SAM.gov", view_text)

        # IBR Standards tab surfaces incorporated standards
        page.locator(".ref-hub [data-ref-cat='ibr']").click()
        hub_text = page.locator("#ref-list-slot").inner_text()
        self.assertIn("Z89.1", hub_text)

        # Category filter pill narrows down to Standards Bodies only
        page.locator(".ref-hub [data-ref-cat='standards']").click()
        hub_text = page.locator("#ref-list-slot").inner_text()
        self.assertIn("safetyequipment.org", hub_text)
        self.assertNotIn("wdol.gov", hub_text)

        # Reset to All & filter via search input
        page.locator(".ref-hub [data-ref-cat='all']").click()
        page.fill("#ref-filter", "wdol")
        hub_text = page.locator("#ref-list-slot").inner_text()
        self.assertIn("wdol.gov", hub_text)
        self.assertNotIn("safetyequipment.org", hub_text)

        # Uncurated Title 40 dynamically renders its Chapters & Parts directory from the tree
        page.goto(f"{self.base_url}/#/title/40/", wait_until="networkidle")
        page.wait_for_selector("#ts-main-slot:has-text('Part 261')", timeout=10000)
        self.assertIn("Identification and Listing of Hazardous Waste", page.locator("#ts-main-slot").inner_text())
        self.assertEqual(page._page_errors, [])
        self.assertEqual(self.external, [])

    def test_cited_by_and_ibr_peek_and_split(self):
        page = self._new_page()

        # 1. Reverse citation index on § 1910.1200 ("Cited by 1") -> popover + Split into § 1910.120
        page.goto(f"{self.base_url}/#/title/29/section/1910.1200", wait_until="networkidle")
        page.wait_for_selector("#btn-cited-by:not([hidden])", timeout=10000)
        self.assertIn("Cited by 1", page.locator("#btn-cited-by").inner_text())

        page.locator("#btn-cited-by").click()
        page.wait_for_selector("#cite-pop:not([hidden]):has-text('1910.120')", timeout=5000)
        page.locator("#cite-pop [data-cited-split='1910.120']").click()
        page.wait_for_selector("#split-pane:not([hidden]) .split-body:has-text('hazardous waste')", timeout=5000)

        # Close split pane cleanly before next check
        page.locator("#split-pane [data-split-act='close']").click()
        page.wait_for_selector("#split-pane", state="hidden", timeout=5000)

        # 2. Inline statutory IBR standard wrapping on § 1910.135 -> resolves ANSI Z89.1 to § 1910.6(e)(73)
        page.goto(f"{self.base_url}/#/title/29/section/1910.135", wait_until="networkidle")
        page.wait_for_selector("button.xref-ibr[data-ibr-code*='Z89.1']", timeout=10000)
        page.locator("button.xref-ibr[data-ibr-code*='Z89.1']").first.click()
        page.wait_for_selector("#cite-pop:not([hidden]):has-text('1910.6')", timeout=5000)
        pop_text = page.locator("#cite-pop").inner_text()
        self.assertIn("ANSI", pop_text)
        self.assertIn("Open § 1910.6", pop_text)
        self.assertIn("Open side-by-side", pop_text)
        self.assertEqual(page._page_errors, [])
        self.assertEqual(self.external, [])

    def test_clause_clip_and_reading_mode_persistence(self):
        page = self._new_page()

        # 1. Clause-level Clip from .para-tools hover pill on § 1910.135(a)
        page.goto(f"{self.base_url}/#/title/29/section/1910.135", wait_until="networkidle")
        page.wait_for_selector(".reg-body .reg-p[id]", timeout=10000)
        page.locator(".reg-body .reg-p[id]").first.hover()
        page.wait_for_selector(".para-tools:not([hidden]) .para-tool-btn[data-para-act='clip']", timeout=5000)
        page.locator(".para-tool-btn[data-para-act='clip']").click()

        # 1b. Hierarchical clause path (.lvl-2 paragraph (1) inside (a) of § 1910.1200) -> resolves (a)(1)
        page.goto(f"{self.base_url}/#/title/29/section/1910.1200", wait_until="networkidle")
        page.wait_for_selector(".reg-body .reg-p.lvl-2[id]", timeout=10000)
        page.locator(".reg-body .reg-p.lvl-2[id]").first.hover()
        page.wait_for_selector(".para-tools:not([hidden]) .para-tool-btn[data-para-act='clip']", timeout=5000)
        page.locator(".para-tool-btn[data-para-act='clip']").click()

        page.goto(f"{self.base_url}/#/projects", wait_until="networkidle")
        page.wait_for_selector(".proj-card", timeout=5000)
        page.locator(".proj-card a").first.click()
        # Clips are structured records rendered as proj-clip figures (citation + quote),
        # not note lines.
        page.wait_for_selector(".proj-clip", timeout=5000)
        clips = "\n".join(page.locator(".proj-clip").all_inner_texts())
        self.assertIn("29 C.F.R. § 1910.135(a)", clips)
        self.assertIn("protective helmet", clips)
        self.assertIn("29 C.F.R. § 1910.1200(a)(1)", clips)

        # 2. Per-part reading mode persistence on Part 1910 (§ 1910.1200)
        page.goto(f"{self.base_url}/#/title/29/section/1910.1200", wait_until="networkidle")
        page.wait_for_selector("a[data-mode-pref='full']", timeout=10000)
        page.locator("a[data-mode-pref='full']").click()
        page.wait_for_selector("a[data-mode-pref='units']", timeout=10000)

        # Navigate away and return to bare section URL -> remembers 'full' mode for Title 29 Part 1910
        page.goto(f"{self.base_url}/#/title/29/", wait_until="networkidle")
        page.wait_for_selector(".home-hero", timeout=5000)
        page.goto(f"{self.base_url}/#/title/29/section/1910.1200", wait_until="networkidle")
        page.wait_for_selector("a[data-mode-pref='units']", timeout=10000)
        self.assertEqual(page.locator(".unit-context").count(), 0)
        self.assertEqual(page._page_errors, [])
        unexpected_ext = [u for u in self.external if "img.federalregister.gov/" not in u]
        self.assertEqual(unexpected_ext, [])

    def test_search_and_library_filter_focus_preserved(self):
        page = self._new_page()

        # 1. Search page (#sf-text) preserves exact DOM element and focus across keystrokes
        page.goto(f"{self.base_url}/#/search?q=hazardous", wait_until="networkidle")
        page.wait_for_selector("[data-sview='grouped']", timeout=10000)
        page.locator("[data-sview='grouped']").click()
        page.wait_for_selector("#sf-text", timeout=10000)
        page.evaluate("() => { window.__sfBefore = document.getElementById('sf-text'); }")
        page.locator("#sf-text").focus()
        page.keyboard.type("waste", delay=15)
        sf_ok = page.evaluate("""() => {
            const el = document.getElementById('sf-text');
            return el === window.__sfBefore && document.activeElement === el && el.value === 'waste';
        }""")
        self.assertTrue(sf_ok)
        self.assertIn("1910.120", page.locator("#view").inner_text())

        # 2. Library page (#lib-filter) preserves exact DOM element and focus across keystrokes
        page.goto(f"{self.base_url}/#/library/cfr", wait_until="networkidle")
        page.wait_for_selector("#lib-filter", timeout=10000)
        page.evaluate("() => { window.__libBefore = document.getElementById('lib-filter'); }")
        page.locator("#lib-filter").focus()
        page.keyboard.type("env", delay=15)
        lib_ok = page.evaluate("""() => {
            const el = document.getElementById('lib-filter');
            return el === window.__libBefore && document.activeElement === el && el.value === 'env';
        }""")
        self.assertTrue(lib_ok)
        self.assertEqual(page._page_errors, [])
        self.assertEqual(self.external, [])


    def test_settings_data_sources_tab_toggle_review_apply(self):
        page = self._new_page()

        # General tab carries the Settings switchboard; the Data sources tab is a link.
        page.goto(f"{self.base_url}/#/settings", wait_until="networkidle")
        page.wait_for_selector("#set-tabs", timeout=10000)
        page.locator("#set-tabs a[href='#/settings/sources']").click()
        page.wait_for_selector("#ds-root", timeout=10000)
        self.assertIn("#/settings/sources", page.url)

        # Untick the news feed (under Rulemaking & news): a sticky bar offers Review changes.
        page.locator("[data-ds-sec='rulemaking']").click()
        page.wait_for_selector("[data-ds-enable='news']", timeout=5000)
        news = page.locator("[data-ds-enable='news']")
        was_on = news.is_checked()
        news.click()
        page.wait_for_selector(".ds-bar [data-ds-act='review']", timeout=5000)
        page.locator(".ds-bar [data-ds-act='review']").click()
        page.wait_for_selector("#ds-review", timeout=10000)
        self.assertTrue(page.locator("#ds-review").inner_text().strip())

        # Apply saves the selection; nothing downloads, so no confirmation is needed.
        page.locator("#ds-review [data-ds-act='apply']").click()
        page.wait_for_function("() => !document.getElementById('ds-review')", timeout=10000)
        saved = page.evaluate("""async () => {
            const r = await fetch('/api/sources/selection');
            return r.json();
        }""")
        self.assertEqual(saved["selection"]["sources"]["news"]["enabled"], not was_on)
        page.evaluate("() => fetch('/api/sources/selection', {method: 'DELETE'})")
        self.assertEqual(page._page_errors, [])
        self.assertEqual(self.external, [])
    def test_settings_integrity_tab_and_incomplete_title_notice(self):    # FT-07, FT-08
        page = self._new_page()

        def titles(route):                                    # Title 40's download "missed" two sections
            res = route.fetch()
            body = res.json()
            for row in body:
                if row["title"] == 40:
                    row.update(missing_sections=2, missing_sample=["261.4", "261.5"])
            route.fulfill(response=res, json=body)

        page.route("**/api/titles", titles)
        page.goto(f"{self.base_url}/#/settings/integrity", wait_until="networkidle")
        page.wait_for_selector("#set-tab-integrity[aria-selected='true']", timeout=10000)
        page.wait_for_selector(".pref-shell [data-int-sec='overview']", timeout=10000)
        self.assertIn("Unified Agenda", page.inner_text(".int-absent"))  # not installed: one line in rail footer
        self.assertEqual(page.locator("#set-tab-body .stat-pill").count(), 0)   # statPill stays sync-only
        self.assertIn("stayed offline", page.inner_text(".int-lead"))
        page.click("[data-int-act='offline']")
        page.wait_for_selector(".int-sum", timeout=10000)
        page.locator("#int-tab-cfr").click()
        page.wait_for_selector(".int-card[aria-label='Code of Federal Regulations']", timeout=10000)
        cfr_card = page.locator(".int-card[aria-label='Code of Federal Regulations']")
        cfr_card.locator(".int-target-sum").first.click()
        cfr = cfr_card.inner_text()
        self.assertIn("Title 29", cfr)
        self.assertIn("Edition", cfr)                                   # provenance rows

        # Mock an actionable update on Title 29 -> clicking Fix queues it and flips to Open downloads.
        stale_report = {
            "status": "WARN",
            "summary": {"OK": 1, "WARN": 1, "FAIL": 0, "INFO": 0},
            "online": True,
            "items": [
                {"corpus": "cfr", "target": "title 29", "check": "database", "status": "OK", "detail": "title-29.sqlite3: ok"},
                {"corpus": "cfr", "target": "title 29", "check": "upstream", "status": "WARN", "detail": "edition 2026-11-01, eCFR has 2026-12-20"},
            ],
        }
        queued_calls = []

        def fulfill_integrity(route):
            route.fulfill(status=200, content_type="application/json", json=stale_report)

        def fulfill_update(route):
            queued_calls.append(route.request.url)
            route.fulfill(status=200, content_type="application/json", json={
                "id": 77, "title": 29, "kind": "update", "label": "Update Title 29",
                "state": "queued", "phase": "Waiting",
            })

        def fulfill_jobs_with_29(route):
            route.fulfill(status=200, content_type="application/json", json={
                "current": None,
                "queued": [{"id": 77, "title": 29, "kind": "update", "label": "Update Title 29", "state": "queued", "phase": "Waiting"}],
                "recent": [],
            })

        page.route("**/api/integrity**", fulfill_integrity)
        page.route("**/api/library/29/update", fulfill_update)
        page.route("**/api/library/jobs", fulfill_jobs_with_29)
        page.locator("[data-int-sec='overview']").click()
        page.locator("[data-int-act='online']").click()
        page.wait_for_selector("[data-int-fix='cfr:29']", timeout=10000)
        page.locator("[data-int-fix='cfr:29']").click()
        page.wait_for_selector(".int-issue-acts a[href='#/settings/downloads']", timeout=10000)
        self.assertTrue(queued_calls)
        page.unroute("**/api/integrity**", fulfill_integrity)
        page.unroute("**/api/library/29/update", fulfill_update)
        page.unroute("**/api/library/jobs", fulfill_jobs_with_29)

        page.goto(f"{self.base_url}/#/title/40/", wait_until="networkidle")
        page.wait_for_selector(".ts-incomplete", timeout=10000)
        note = page.inner_text(".ts-incomplete")
        self.assertIn("2 sections", note)
        self.assertIn("§\u00a0261.4", note)
        page.goto(f"{self.base_url}/#/title/29/", wait_until="networkidle")
        page.wait_for_selector("h1:has-text('Title 29')", timeout=10000)
        self.assertEqual(page.locator(".ts-incomplete").count(), 0)
        self.assertEqual(page._page_errors, [])

    def test_settings_data_sources_template_sticky_bar_and_import(self):
        page = self._new_page()
        page.goto(f"{self.base_url}/#/settings/sources", wait_until="networkidle")
        page.wait_for_selector("#ds-root", timeout=10000)

        # Import is a real, focusable button under Presets & backup (the file input stays hidden).
        page.locator("[data-ds-sec='presets']").click()
        page.wait_for_selector("[data-ds-act='import']", timeout=5000)
        imp = page.locator("[data-ds-act='import']")
        self.assertEqual(imp.evaluate("el => el.tagName"), "BUTTON")

        # An unapplied edit keeps the bar on screen while scrolled to the top of the page.
        page.locator("[data-ds-sec='rulemaking']").click()
        page.wait_for_selector("[data-ds-enable='news']", timeout=5000)
        page.locator("[data-ds-enable='news']").click()
        page.wait_for_selector(".ds-bar [data-ds-act='review']", timeout=5000)
        page.evaluate("() => { document.querySelector('#main').scrollTop = 0; }")
        in_view = page.evaluate("""() => {
            const r = document.querySelector('.ds-bar').getBoundingClientRect();
            return r.top >= 0 && r.bottom <= window.innerHeight;
        }""")
        self.assertTrue(in_view)
        page.locator(".ds-bar [data-ds-act='discard']").click()

        # Using a template fills the checklist itself, then reviews it under the template's name.
        page.locator("[data-ds-sec='presets']").click()
        page.wait_for_selector("[data-menu-select-for='ds-template-select']", timeout=5000)
        options = page.eval_on_selector_all("[data-ds-template] option", "els => els.map(e => [e.value, e.textContent])")
        minimal = next(v for v, label in options if label.startswith("Minimal"))
        page.locator("[data-menu-select-for='ds-template-select']").click()
        page.wait_for_selector("#ui-select-pop:not([hidden])", timeout=5000)
        page.locator(f"#ui-select-pop [data-menu-opt='{minimal}']").click()
        page.locator("[data-ds-act='use-template']").click()
        page.wait_for_selector("#ds-review", timeout=10000)
        self.assertIn("Minimal", page.locator("#ds-review .ds-title").inner_text())
        tpl = page.evaluate(f"""async () => {{
            const r = await fetch('/api/sources/templates/{minimal}');
            return r.ok ? r.json() : null;
        }}""")
        self.assertTrue(tpl)
        checked = 0
        for sec_id in ("laws", "rulemaking"):
            page.locator(f"[data-ds-sec='{sec_id}']").click()
            for sid, choice in tpl["selection"]["sources"].items():
                sw = page.locator(f"[data-ds-enable='{sid}']")
                if sw.count():
                    self.assertEqual(sw.is_checked(), bool(choice["enabled"]), sid)
                    checked += 1
        self.assertGreater(checked, 0)
        self.assertEqual(page._page_errors, [])
        self.assertEqual(self.external, [])

    def test_settings_four_tabs_stable_header_inline_keys_and_notifications(self):
        import tempfile
        from pathlib import Path
        from app import config

        tmp_root = Path(tempfile.mkdtemp(prefix="fw-settings-e2e-"))
        self.addCleanup(lambda: __import__("shutil").rmtree(tmp_root, ignore_errors=True))
        page = self._new_page()

        with mock.patch.object(config, "ROOT_DIR", tmp_root), \
             mock.patch.object(news_worker, "is_syncing", return_value=False), \
             mock.patch.object(news_worker, "request_sync", return_value=[]):
            page.goto(f"{self.base_url}/#/settings", wait_until="networkidle")
            page.wait_for_selector("#set-tabs", timeout=10000)

            # All six tabs render and the tab bar Y-position stays locked across switches.
            tab_hrefs = page.eval_on_selector_all("#set-tabs a", "els => els.map(e => e.getAttribute('href'))")
            self.assertEqual(
                tab_hrefs,
                ["#/settings", "#/settings/keys", "#/settings/usage", "#/settings/sources", "#/settings/downloads", "#/settings/integrity"],
            )
            top_general = page.evaluate("() => document.getElementById('set-tabs').getBoundingClientRect().top")

            for href, ready in [
                ("#/settings/keys", "#keys-root"),
                ("#/settings/usage", "#usage-root"),
                ("#/settings/sources", "#ds-root"),
                ("#/settings/downloads", "#downloads-root"),
                ("#/settings/integrity", ".int-lead"),
                ("#/settings", ".settings-bands"),
            ]:
                page.locator(f"#set-tabs a[href='{href}']").click()
                page.wait_for_selector(ready, timeout=10000)
                top_now = page.evaluate("() => document.getElementById('set-tabs').getBoundingClientRect().top")
                self.assertAlmostEqual(top_general, top_now, delta=1.0, msg=f"#set-tabs shifted on {href}")

            # Preferences uses a calm 2-column category layout with contextual `?` help popovers.
            page.locator("#set-tabs a[href='#/settings']").click()
            page.wait_for_selector(".pref-shell [data-help-tip]", timeout=10000)
            page.locator(".pref-shell [data-help-tip]").first.click()
            page.wait_for_selector("#set-help-pop:not([hidden])", timeout=5000)
            self.assertIn("font size", page.inner_text("#set-help-pop").lower())
            page.keyboard.press("Escape")
            page.wait_for_selector("#set-help-pop[hidden]", timeout=5000, state="attached")

            # Assistant category sets plain-language answer depth.
            page.locator("[data-pref-sec='assistant']").click()
            page.wait_for_selector("[data-set-depth='thorough']", timeout=10000)
            page.locator("[data-set-depth='thorough']").click()
            page.wait_for_function(
                "() => document.getElementById('set-ctrl-msg')?.textContent?.includes('saved')",
                timeout=10000,
            )

            # Overlay model picker modal: collapsible provider sections, favorites, selection & deselect.
            mock_models_payload = {
                "configured": True,
                "default": "ollama:kimi-k2.7-code",
                "models": [
                    {"id": "ollama:kimi-k2.7-code", "name": "kimi-k2.7-code", "provider": "ollama", "provider_label": "Ollama Cloud", "tools": True, "context_window": 131072, "key_source": "byok"},
                    {"id": "ollama:deepseek-v4", "name": "deepseek-v4", "provider": "ollama", "provider_label": "Ollama Cloud", "tools": True, "context_window": 200000, "key_source": "byok"},
                    {"id": "openrouter:claude-sonnet", "name": "Claude Sonnet 4", "provider": "openrouter", "provider_label": "OpenRouter", "tools": True, "context_window": 200000, "key_source": "byok"},
                ],
                "providers": [
                    {"provider": "ollama", "label": "Ollama Cloud", "configured": True, "source": "byok"},
                    {"provider": "openrouter", "label": "OpenRouter", "configured": True, "source": "byok"},
                ],
            }

            def fulfill_models(route):
                route.fulfill(status=200, content_type="application/json", json=mock_models_payload)

            page.route("**/models", fulfill_models)
            page.reload(wait_until="networkidle")
            page.wait_for_selector("[data-pref-sec='assistant']", timeout=10000)
            page.locator("[data-pref-sec='assistant']").click()
            page.wait_for_selector("#set-claude-model", timeout=10000)
            self.assertIn("Automatic (ollama:kimi-k2.7-code)", page.inner_text("#set-claude-model"))
            page.locator("#set-claude-model").click()
            page.wait_for_selector("#model-picker-modal:not([hidden])", timeout=5000)
            self.assertEqual(page.locator("[data-provider-section='ollama']").count(), 1)
            self.assertEqual(page.locator("[data-provider-section='openrouter']").count(), 1)

            # Collapse OpenRouter section and verify its body hides.
            page.locator("[data-model-group-toggle='openrouter']").click()
            self.assertEqual(page.locator("[data-model-group-toggle='openrouter']").get_attribute("aria-expanded"), "false")
            self.assertTrue(page.locator("[data-provider-section='openrouter'] .model-group-body").is_hidden())
            page.locator("[data-model-group-toggle='openrouter']").click()
            self.assertEqual(page.locator("[data-model-group-toggle='openrouter']").get_attribute("aria-expanded"), "true")

            # Star a favorite -> Favorites section appears.
            page.locator("[data-provider-section='openrouter'] [data-model-fav='openrouter:claude-sonnet']").click()
            page.wait_for_selector("[data-model-group='favorites']", timeout=5000)
            self.assertIn("Claude Sonnet 4", page.inner_text("[data-model-group='favorites']"))

            # Select a model -> modal closes, trigger updates, persisted on server.
            page.locator("[data-provider-section='openrouter'] [data-model-pick='openrouter:claude-sonnet']").click()
            page.wait_for_selector("#model-picker-modal[hidden]", timeout=5000, state="attached")
            self.assertIn("Claude Sonnet 4", page.inner_text("#set-claude-model"))
            page.wait_for_function(
                "() => document.getElementById('set-ctrl-msg')?.textContent?.includes('saved')",
                timeout=10000,
            )

            # Re-open and Deselect -> returns to Automatic; Escape closes cleanly.
            page.locator("#set-claude-model").click()
            page.wait_for_selector("#model-picker-modal:not([hidden])", timeout=5000)
            page.locator("[data-model-deselect]").click()
            page.wait_for_function(
                "() => document.getElementById('set-claude-model')?.textContent?.includes('Automatic')",
                timeout=5000,
            )
            page.keyboard.press("Escape")
            page.wait_for_selector("#model-picker-modal[hidden]", timeout=5000, state="attached")
            page.unroute("**/models", fulfill_models)

            # Usage tab matches the clean analytics layout: period header, 3 hero figures,
            # daily stacked SVG chart, and underline sub-tabs (Models | Services | Limits).
            page.locator("#set-tabs a[href='#/settings/usage']").click()
            page.wait_for_selector("svg.usage-chart", timeout=10000)
            self.assertIn("Since ", page.inner_text("#usage-root"))
            self.assertEqual(page.locator(".usage-kpi").count(), 3)
            models_head = page.inner_text(".usage-table thead")
            for col in ("Model", "Requests", "Input", "Output", "Total"):
                self.assertIn(col, models_head)
            self.assertIn("Export CSV", page.inner_text("#usage-root"))
            page.locator("[data-usage-subtab='limits']").click()
            page.wait_for_selector("#usage-daily-cap", timeout=10000)
            page.fill("#usage-daily-cap", "250000")
            page.select_option("#usage-cap-mode", "hard")
            page.locator("[data-usage-budget-form] button[type='submit']").click()
            page.wait_for_function(
                "() => document.getElementById('usage-budget-msg')?.textContent?.includes('saved')",
                timeout=10000,
            )
            self.assertEqual(page.input_value("#usage-daily-cap"), "250000")

            # Library & storage tab mirrors Preferences/Connections 2-column section tabs
            # (Statutes & codes, Rulemaking & news, Presets & backup, Disk space) with
            # segmented schedule switches and an interactive grouped Storage Map.
            page.locator("#set-tabs a[href='#/settings/sources']").click()
            page.wait_for_selector("#ds-root [data-ds-sec='laws']", timeout=10000)
            ds_tabs = page.eval_on_selector_all(
                "#ds-root [data-ds-sec]", "els => els.map(e => e.getAttribute('data-ds-sec'))"
            )
            self.assertEqual(ds_tabs, ["laws", "rulemaking", "presets", "storage"])
            page.locator("[data-ds-schedule-btn='cfr'][data-value='daily']").click()
            self.assertEqual(
                page.locator("[data-ds-schedule-btn='cfr'][data-value='daily']").get_attribute("aria-pressed"),
                "true",
            )
            page.wait_for_selector(".ds-bar [data-ds-act='discard']", timeout=5000)
            page.locator(".ds-bar [data-ds-act='discard']").click()

            page.locator("[data-ds-sec='storage']").click()
            page.wait_for_selector("#ds-storage-map .storage-bar .storage-seg", timeout=10000)
            self.assertIn("Disk space on this computer", page.inner_text(".ds-storage-band"))
            self.assertIn("Code of Federal Regulations", page.inner_text("[data-storage-toggle='cfr']"))
            self.assertIn("2 titles", page.inner_text("[data-storage-toggle='cfr']"))
            page.locator("[data-storage-toggle='cfr']").click()
            self.assertEqual(page.locator("[data-storage-toggle='cfr']").get_attribute("aria-expanded"), "true")
            drawer_text = page.inner_text("#storage-drawer-cfr")
            self.assertIn("Title 29", drawer_text)
            self.assertIn("Title 40", drawer_text)

            # Floating transfer dock offers "Open downloads" instead of "Cancel", navigates to
            # #/settings/downloads, and hides its corner card while the Downloads tab is open.
            mock_jobs = {
                "current": {
                    "id": 101, "title": 5, "kind": "title", "label": "Title 5",
                    "state": "running", "phase": "Downloading contents", "done": None, "total": None,
                },
                "queued": [
                    {"id": 102, "title": 6, "kind": "title", "label": "Title 6", "state": "queued", "phase": "Waiting"},
                    {"id": 103, "title": 7, "kind": "title", "label": "Title 7", "state": "queued", "phase": "Waiting"},
                ],
                "recent": [
                    {"id": 99, "title": 29, "kind": "title", "label": "Title 29", "state": "done", "phase": "Done"},
                ],
            }

            def fulfill_jobs(route):
                route.fulfill(status=200, content_type="application/json", json=mock_jobs)

            page.route("**/api/library/jobs", fulfill_jobs)
            page.goto(f"{self.base_url}/#/settings")
            page.reload(wait_until="networkidle")
            page.wait_for_selector("#transfer-dock:not([hidden]) [data-dock='open']", timeout=10000)
            self.assertEqual(page.locator("#transfer-dock [data-dock='cancel']").count(), 0)
            self.assertIn("Open downloads", page.inner_text("#transfer-dock"))
            page.locator("#transfer-dock [data-dock='open']").click()
            page.wait_for_selector("#downloads-root .dl-active", timeout=10000)
            self.assertIn("#/settings/downloads", page.url)
            self.assertIn("Title 5", page.inner_text("#downloads-root .dl-active"))
            self.assertIn("Title 6", page.inner_text("#dl-queue-results"))
            self.assertIn("Title 7", page.inner_text("#dl-queue-results"))
            page.locator("[data-dl-subtab='recent']").click()
            self.assertIn("Completed", page.inner_text("#downloads-root"))
            page.wait_for_function(
                "() => document.getElementById('transfer-dock')?.hasAttribute('hidden')",
                timeout=5000,
            )
            page.unroute("**/api/library/jobs", fulfill_jobs)

            # Provider-neutral Assistant chrome, context meter, and quick controller tray.
            self.assertEqual(page.inner_text("#chat-toggle .btn-label").strip(), "Assistant")
            page.click("#chat-toggle")
            page.wait_for_selector("#chat:not([hidden])", timeout=10000)
            page.click("#chat-controller-btn")
            page.wait_for_selector("#chat-controller:not([hidden])", timeout=10000)
            self.assertIn("Provider priority", page.inner_text("#chat-controller"))
            self.assertIn("tok", page.inner_text("#chat-context-meter"))
            page.click("#chat-close")

            # Connections tab mirrors Preferences' 2-column section tabs (Research assistant,
            # Web research, Newsroom & feeds, Official sources, Workspace apps) with no Anthropic
            # card and collapsed connected service rows.
            page.locator("#set-tabs a[href='#/settings/keys']").click()
            page.wait_for_selector(".pref-shell [data-conn-sec='assistant']", timeout=10000)
            conn_tabs = page.eval_on_selector_all(
                "#keys-root [data-conn-sec]", "els => els.map(e => e.getAttribute('data-conn-sec'))"
            )
            self.assertEqual(conn_tabs, ["assistant", "web", "newsroom", "official", "integrations"])
            page.wait_for_selector("#set-key-ollama", timeout=10000)
            self.assertEqual(page.locator("[data-key-form='anthropic']").count(), 0)
            self.assertNotIn("anthropic api key", page.inner_text("#keys-root").lower())

            page.fill("#set-key-ollama", "ollama-inline-test-1111")
            page.locator("[data-key-form='ollama'] button[type='submit']").click()
            page.wait_for_selector("[data-key-remove='ollama']", timeout=10000)
            self.assertEqual(page.locator("#set-key-ollama").count(), 0)
            self.assertTrue(page.locator("[data-key-edit='ollama']").is_visible())
            page.locator("[data-key-edit='ollama']").click()
            page.wait_for_selector("#set-key-ollama", timeout=10000)
            page.locator("[data-key-cancel='ollama']").click()
            self.assertEqual(page.locator("#set-key-ollama").count(), 0)
            self.assertTrue(page.locator("#env-modal").get_attribute("hidden") is not None)
            self.assertEqual(config.ollama_key(), "ollama-inline-test-1111")

            page.fill("#set-key-openrouter", "sk-or-v1-inline-2222")
            page.locator("[data-key-form='openrouter'] button[type='submit']").click()
            page.wait_for_selector("[data-key-remove='openrouter']", timeout=10000)
            self.assertEqual(config.openrouter_key(), "sk-or-v1-inline-2222")

            page.locator("[data-conn-sec='web']").click()
            page.wait_for_selector("#set-key-perplexity", timeout=10000)
            page.fill("#set-key-perplexity", "pplx-inline-3333")
            page.locator("[data-key-form='perplexity'] button[type='submit']").click()
            page.wait_for_selector("[data-key-remove='perplexity']", timeout=10000)
            self.assertEqual(config.perplexity_api_key(), "pplx-inline-3333")
            self.assertTrue(config.perplexity_enabled())
            self.assertTrue(page.locator("[data-key-perplexity-toggle]").is_checked())

            page.locator("[data-conn-sec='newsroom']").click()
            page.wait_for_selector("#set-key-dol", timeout=10000)
            self.assertTrue(page.locator("[data-key-sync-toggle]").is_visible())
            page.locator("[data-conn-sec='official']").click()
            page.wait_for_selector(".keys-feed-list", timeout=10000)
            page.locator("[data-conn-sec='integrations']").click()
            page.wait_for_selector(".pref-notice", timeout=10000)
            self.assertIn("linear", page.inner_text("#conn-stage").lower())
            self.assertNotIn("anthropic api key", page.inner_text("#conn-stage").lower())

            page.locator("[data-conn-sec='web']").click()
            page.wait_for_selector("[data-key-remove='perplexity']", timeout=10000)
            page.locator("[data-key-remove='perplexity']").click()
            page.wait_for_function("() => !document.querySelector('[data-key-remove=\"perplexity\"]')", timeout=10000)
            page.locator("[data-conn-sec='assistant']").click()
            page.wait_for_selector("[data-key-remove='ollama']", timeout=10000)
            page.locator("[data-key-remove='ollama']").click()
            page.wait_for_function("() => !document.querySelector('[data-key-remove=\"ollama\"]')", timeout=10000)
            page.locator("[data-key-remove='openrouter']").click()
            page.wait_for_function("() => !document.querySelector('[data-key-remove=\"openrouter\"]')", timeout=10000)
            self.assertIsNone(config.ollama_key())
            self.assertIsNone(config.openrouter_key())
            self.assertIsNone(config.perplexity_api_key())
            self.assertFalse(config.perplexity_enabled())

            # Notification channels live in their own category, explain upcoming alerts plainly
            # (zero "gateway" / "dispatch" jargon), and save locally without fake sends.
            page.locator("#set-tabs a[href='#/settings']").click()
            page.wait_for_selector("[data-pref-sec='notifications']", timeout=10000)
            page.locator("[data-pref-sec='notifications']").click()
            page.wait_for_selector("[data-notif-edit='email']", timeout=10000)
            notif_text = page.inner_text("#pref-stage").lower()
            self.assertIn("alerts are coming soon", notif_text)
            self.assertNotIn("gateway", notif_text)
            self.assertNotIn("dispatch", notif_text)
            self.assertEqual(page.locator("#notif-email-input").count(), 0)
            page.locator("[data-notif-edit='email']").click()
            page.wait_for_selector("#notif-email-input", timeout=10000)
            page.fill("#notif-email-input", "bad-email")
            page.locator("[data-notif-form='email'] button[type='submit']").click()
            self.assertEqual(page.locator("#notif-email-input").get_attribute("aria-invalid"), "true")
            page.fill("#notif-email-input", "counsel@example.gov")
            page.locator("[data-notif-form='email'] button[type='submit']").click()
            email_msg = page.inner_text("#notif-email-msg").lower()
            self.assertIn("nothing was sent", email_msg)
            self.assertNotIn("verification sent", email_msg)

            page.locator("[data-notif-edit='sms']").click()
            page.wait_for_selector("#notif-sms-input", timeout=10000)
            page.fill("#notif-sms-input", "+1 202 555 0143")
            page.locator("[data-notif-form='sms'] button[type='submit']").click()
            self.assertIn("nothing was sent", page.inner_text("#notif-sms-msg").lower())
            page.locator("[data-notif-toggle='push']").check()

            page.locator("[data-pref-sec='calendar']").click()
            page.wait_for_selector("[data-cal-pref='view'][data-value='radar']", timeout=10000)
            page.locator("[data-cal-pref='view'][data-value='radar']").click()

            page.reload(wait_until="networkidle")
            page.wait_for_selector("[data-pref-sec='notifications']", timeout=10000)
            page.locator("[data-pref-sec='notifications']").click()
            page.wait_for_selector("[data-notif-channel='email']", timeout=10000)
            self.assertEqual(page.locator("#notif-email-input").count(), 0)
            self.assertIn("counsel@example.gov", page.inner_text("[data-notif-channel='email']"))
            self.assertIn("+1 202 555 0143", page.inner_text("[data-notif-channel='sms']"))
            self.assertTrue(page.locator("[data-notif-toggle='email']").is_checked())
            self.assertTrue(page.locator("[data-notif-toggle='sms']").is_checked())
            self.assertTrue(page.locator("[data-notif-toggle='push']").is_checked())
            page.locator("[data-pref-sec='calendar']").click()
            page.wait_for_selector("[data-cal-pref='view'][data-value='radar']", timeout=10000)
            self.assertEqual(page.locator("[data-cal-pref='view'][data-value='radar']").get_attribute("aria-pressed"), "true")
            self.assertEqual(page._page_errors, [])
            self.assertEqual(self.external, [])

    def test_constitution_library_tab_reader_and_home(self):
        """The Constitution: Library tab (download), the reader with clauses and annotations, Pin, Home's card."""
        constitution.remove()
        self.addCleanup(constitution.remove)
        page = self._new_page()

        # Before install, the landing page (#/constitution/) still explains the charter and links to Library.
        page.goto(f"{self.base_url}/#/constitution/", wait_until="networkidle")
        page.wait_for_selector("#const-landing.fw-landing", timeout=10000)
        self.assertIn("Drafted in Philadelphia in 1787", page.locator("#const-landing .fw-history").inner_text())
        self.assertEqual(page.locator("#const-landing .fw-brief-col").count(), 3)
        self.assertIn("Download in Library", page.locator("#const-landing a[href='#/library/constitution']").inner_text())

        # Not installed: the tab explains it and offers one Download button; Home's card says so.
        page.goto(f"{self.base_url}/#/library/constitution", wait_until="networkidle")
        page.wait_for_selector("#lib-tab-constitution[aria-selected='true']", timeout=10000)
        self.assertIn("Not installed", page.locator("#lib-tab-constitution").inner_text())
        self.assertIn("Women’s right to vote", page.locator(".const-preview").inner_text())

        # Download runs through the job queue against a fake GovInfo, then the contents appear.
        with FakeGov().patch(), mock.patch.object(gov_http, "_sleep", lambda s: None), \
                mock.patch.object(constitution, "log", lambda msg: None):
            page.locator("[data-act='const-download']").click()
            page.wait_for_selector("#lib-list a.lib-row[href='#/constitution/art1-s2']", timeout=15000)
        self.assertIn("2 amendments", page.locator("#lib-tab-constitution").inner_text())
        # Header icon buttons match 28×28px; Read opens the full-document reader.
        update_box = page.locator("[data-act='const-update']").bounding_box()
        more_box = page.locator(".lib-more-btn").bounding_box()
        self.assertIsNotNone(update_box)
        self.assertIsNotNone(more_box)
        self.assertAlmostEqual(update_box["height"], 28, delta=1.0)
        self.assertAlmostEqual(update_box["width"], 28, delta=1.0)
        self.assertAlmostEqual(more_box["height"], 28, delta=1.0)
        self.assertAlmostEqual(more_box["width"], 28, delta=1.0)
        self.assertEqual(page.locator("[data-act='const-update']").inner_text().strip(), "")

        # Landmark Clauses carousel: 3:2 landscape cards, lead card 1.2× larger, manual next step.
        lead_before = page.locator(".const-lm-card.is-lead .const-lm-name").inner_text()
        lead_box = page.locator(".const-lm-card.is-lead").bounding_box()
        next_box = page.locator(".const-lm-card:not(.is-lead)").first.bounding_box()
        self.assertIsNotNone(lead_box)
        self.assertIsNotNone(next_box)
        self.assertAlmostEqual(lead_box["width"], 198, delta=2.0)
        self.assertAlmostEqual(lead_box["height"], 132, delta=2.0)
        self.assertAlmostEqual(next_box["width"], 165, delta=2.0)
        self.assertAlmostEqual(next_box["height"], 110, delta=2.0)
        page.locator("[data-lm-step='next']").click()
        page.wait_for_function(
            "prev => document.querySelector('.const-lm-card.is-lead .const-lm-name')?.textContent !== prev",
            arg=lead_before,
            timeout=3000,
        )

        # Read button opens the continuous full-Constitution reader with notes toggle.
        page.locator("a.btn-accent[href='#/constitution/full']").click()
        page.wait_for_selector(".const-full-body", timeout=10000)
        self.assertIn("We the People", page.locator(".const-full-preamble").inner_text())
        self.assertIn("Amendments to the Constitution", page.locator(".const-full-body").inner_text())
        self.assertFalse(page.locator(".const-full-notes").first.is_visible())
        page.locator("#const-toggle-full-notes").click()
        self.assertTrue(page.locator("#reg-body.show-notes").is_visible())
        self.assertTrue(page.locator(".const-full-notes").first.is_visible())

        # Return to Library Constitution tab to test filtering.
        page.goto(f"{self.base_url}/#/library/constitution", wait_until="networkidle")
        page.wait_for_selector("#lib-list a.lib-row[href='#/constitution/art1-s2']", timeout=10000)

        # Preamble renders as a direct editorial epigraph (no "1 item" accordion).
        self.assertIn("We the People", page.locator("#lib-list .const-epigraph").inner_text())
        self.assertEqual(page.locator("#lib-list .lib-desk[aria-label='Preamble']").count(), 0)
        # De-duplicated section numbers inside multi-section articles, while search still matches Art. I.
        self.assertEqual(page.locator("#lib-list a.lib-row[href='#/constitution/art1-s2'] .lib-num").inner_text().strip(), "§ 2")
        # Collapse all -> chapter overview with visible summaries, jump pills, and collapsed panels.
        self.assertEqual(page.locator("[data-const-fold-all]").inner_text().strip(), "Collapse all")
        page.locator("[data-const-fold-all]").click()
        self.assertEqual(page.locator("[data-const-fold-all]").inner_text().strip(), "Expand all")
        page.wait_for_function(
            """() => {
                const desks = [...document.querySelectorAll('#lib-list > .lib-desk.is-chapter')];
                if (!desks.length || !desks.every(d => d.classList.contains('is-collapsed'))) return false;
                return desks.every(d => d.querySelector('.lib-desk-panel').getBoundingClientRect().height <= 1);
            }""",
            timeout=3000,
        )
        self.assertTrue(page.locator(".lib-desk[aria-label^='Article I'] .const-ch-summary").is_visible())
        self.assertTrue(page.locator(".const-ch-pill[data-const-jump='#/constitution/art1-s2']").is_visible())
        # Clicking a quick-jump pill navigates straight to that section even while collapsed.
        page.locator(".const-ch-pill[data-const-jump='#/constitution/art1-s2']").click()
        page.wait_for_selector("h1.doc-title:has-text('The House of Representatives')", timeout=10000)
        # Return and expand all chapters before testing filters.
        page.goto(f"{self.base_url}/#/library/constitution", wait_until="networkidle")
        page.wait_for_selector("[data-const-fold-all]", timeout=10000)
        page.locator("[data-const-fold-all]").click()
        self.assertEqual(page.locator("[data-const-fold-all]").inner_text().strip(), "Collapse all")
        # Clause-concept filtering matches metadata aliases (e.g. "establishment" -> Amdt. I).
        page.locator("#lib-filter").fill("establishment")
        page.wait_for_function("() => document.querySelector(\"#lib-list a[href='#/constitution/art1-s2']\").hidden", timeout=3000)
        self.assertTrue(page.locator("#lib-list a[href='#/constitution/amdt1']").is_visible())
        # Full-text & annotation fallback search hits text that lives only inside annotations.
        page.locator("#lib-filter").fill("inquiries")
        page.wait_for_selector("#const-fts-box .const-fts-row mark", timeout=5000)
        self.assertIn("inquiries", page.locator("#const-fts-box").inner_text().lower())
        page.locator("#lib-filter").fill("due process")
        page.wait_for_function("() => document.querySelector(\"#lib-list a[href='#/constitution/art1-s2']\").hidden", timeout=3000)
        self.assertTrue(page.locator("#lib-list a[href='#/constitution/amdt14-s1']").is_visible())

        # After install, the landing page (#/constitution/) shows clickable charter & era links and searchable contents.
        page.goto(f"{self.base_url}/#/constitution/", wait_until="networkidle")
        page.wait_for_selector("#const-landing.fw-landing", timeout=10000)
        self.assertEqual(page.locator("#const-landing .fw-brief-col").count(), 3)
        self.assertTrue(page.locator("#const-landing a.fw-charter-row[href='#/constitution/art1-s1']").is_visible())
        self.assertTrue(page.locator("#const-landing a.fw-amdt-chip[href='#/constitution/amdt14-s1']").is_visible())
        page.locator("#const-filter").fill("due process")
        page.wait_for_function("() => document.querySelector(\"#const-list a[href='#/constitution/art1-s2']\").hidden", timeout=3000)
        self.assertTrue(page.locator("#const-list a[href='#/constitution/amdt14-s1']").is_visible())

        # The reader: numbered clauses that copy their citation, ?cl= deep-link highlight, annotations below, prev/next.
        page.goto(f"{self.base_url}/#/constitution/art1-s2?cl=2", wait_until="networkidle")
        page.wait_for_selector(".const-body #cl2.is-target", timeout=10000)
        self.assertEqual(page.locator("h1.doc-title .const-title-eyebrow").inner_text().strip().upper(), "ARTICLE I · SECTION 2")
        self.assertEqual(page.locator("h1.doc-title .const-title-name").inner_text().strip(), "The House of Representatives")
        self.assertEqual(page.locator("#cl2 .const-cl").get_attribute("data-const-cite"), "U.S. Const. art. I, § 2, cl. 2")
        self.assertEqual(page.locator("#const-btn-cite").get_attribute("data-const-cite"), "U.S. Const. art. I, § 2")
        self.assertIn("This clause requires election by the people.", page.locator("#const-notes").inner_text())
        self.assertNotIn("requires election", page.locator(".const-body").inner_text())
        self.assertEqual(page.locator("#view-head [data-step='section-prev']").get_attribute("href"), "#/constitution/art1-s1")
        self.assertIn("Amdt. XIV — Citizenship", page.locator("#panel-corpus").inner_text())
        self.assertTrue(page.evaluate("() => document.documentElement.classList.contains('in-framework')"))

        # Pin saves it to a workspace that links back to the reader.
        page.locator("#btn-pin").click()
        page.wait_for_selector("#pin-pop:not([hidden])", timeout=3000)
        page.locator("#pin-pop .pin-new input").fill("Constitutional basis")
        page.locator("#pin-pop .pin-new input").press("Enter")
        page.wait_for_function("() => (localStorage.getItem('framework_projects_v1') || '').includes('art1-s2')", timeout=3000)
        pins = page.evaluate("() => JSON.parse(localStorage.getItem('framework_projects_v1'))[0].sections")
        self.assertEqual(pins[0]["tier"], "federal-constitution")
        page.goto(f"{self.base_url}/#/projects", wait_until="networkidle")
        page.locator(".proj-card a").first.click()
        page.wait_for_selector(".proj-item a[href='#/constitution/art1-s2']", timeout=5000)

        # Home: the Constitution sits beside the three codes and opens the reader.
        page.goto(f"{self.base_url}/#/", wait_until="networkidle")
        page.wait_for_selector("#hm-sys-const", timeout=10000)
        self.assertIn("Installed", page.locator("#hm-sys-const").inner_text())
        self.assertEqual(page._page_errors, [])
        self.assertEqual(self.external, [])

    def test_public_laws_tab_reader_and_enacted_by(self):
        """Public Laws: Library tab by Congress, the law reader with its U.S. Code links, U.S.C. "Enacted by"."""
        plaw.remove()
        self.addCleanup(plaw.remove)
        self.addCleanup(lambda: usc_build.remove(4))
        page = self._new_page()

        page.goto(f"{self.base_url}/#/library/plaw", wait_until="networkidle")
        page.wait_for_selector("#lib-tab-plaw[aria-selected='true']", timeout=10000)
        self.assertIn("Not installed", page.locator("#lib-tab-plaw").inner_text())

        fake = FakeGov()
        fake.plaw[(114, "public")] = zip_of({
            "PLAW-114publ1.xml": plaw_xml(114, 1, "Second law", '<ref href="/us/usc/t42/s6921">42 U.S.C. 6921</ref>', "42 USC 6921a."),
            "PLAW-114publ2.xml": plaw_xml(114, 2, "Third law about silica"),
            "PLAW-114publ3.xml": plaw_xml(114, 3, "Flag law", '<ref href="/us/usc/t4/s1">4 U.S.C. 1</ref>', "4 USC 1 note."),
        })
        with fake.patch(), mock.patch.object(gov_http, "_sleep", lambda s: None), \
                mock.patch.object(plaw, "log", lambda msg: None):
            page.locator("[data-act='plaw-download'][data-congresses='all']").click()
            page.wait_for_selector("#lib-list a.lib-row[href='#/law/114-1']", timeout=15000)
        self.assertIn("4 laws", page.locator("#lib-tab-plaw").inner_text())
        # Landmark Enactments carousel (198x132 lead vs 165x110 upcoming) and 2-line Congress tiles with years.
        pl_lead = page.locator("#plaw-landmarks .const-lm-card.is-lead").bounding_box()
        pl_next = page.locator("#plaw-landmarks .const-lm-card:not(.is-lead)").first.bounding_box()
        self.assertIsNotNone(pl_lead)
        self.assertIsNotNone(pl_next)
        self.assertAlmostEqual(pl_lead["width"], 198, delta=2.0)
        self.assertAlmostEqual(pl_lead["height"], 132, delta=2.0)
        self.assertAlmostEqual(pl_next["width"], 165, delta=2.0)
        self.assertAlmostEqual(pl_next["height"], 110, delta=2.0)
        self.assertIn("2015–2016", page.locator(".plaw-cong[href='#/library/plaw/114']").inner_text())
        # Collapse all -> session chapters fold to <= 1px with visible summary and jump pills.
        self.assertEqual(page.locator("[data-const-fold-all]").inner_text().strip(), "Collapse all")
        page.locator("[data-const-fold-all]").click()
        self.assertEqual(page.locator("[data-const-fold-all]").inner_text().strip(), "Expand all")
        page.wait_for_function(
            """() => {
                const desks = [...document.querySelectorAll('#lib-list > .lib-desk.is-chapter')];
                if (!desks.length || !desks.every(d => d.classList.contains('is-collapsed'))) return false;
                return desks.every(d => d.querySelector('.lib-desk-panel').getBoundingClientRect().height <= 1);
            }""",
            timeout=3000,
        )
        self.assertTrue(page.locator("#lib-list .const-ch-summary").first.is_visible())
        self.assertTrue(page.locator(".const-ch-pill[data-const-jump='#/law/114-1']").is_visible())
        page.locator("[data-const-fold-all]").click()
        self.assertEqual(page.locator("[data-const-fold-all]").inner_text().strip(), "Collapse all")
        # Local filter and cross-Congress FTS fallback.
        page.locator("#lib-filter").fill("silica")
        page.wait_for_function("() => document.querySelector(\"#lib-list a[href='#/law/114-1']\").hidden", timeout=3000)
        self.assertTrue(page.locator("#lib-list a[href='#/law/114-2']").is_visible())
        page.locator("#lib-filter").fill("First law")
        page.wait_for_selector("#plaw-fts-box a[href='#/law/113-1']", timeout=5000)
        self.assertIn("113th Congress", page.locator("#plaw-fts-box").inner_text())
        page.locator("#lib-filter").fill("")
        page.locator(".plaw-cong[href='#/library/plaw/113']").click()
        page.wait_for_selector("#lib-list a.lib-row[href='#/law/113-1']", timeout=5000)
        self.assertIn("113th Congress", page.locator(".lib-tools-meta").inner_text())
        self.assertIn("Not downloaded", page.locator(".plaw-cong[href='#/library/plaw/115']").inner_text())

        # The law reader: heading, citation, and where it went in the U.S. Code.
        page.goto(f"{self.base_url}/#/law/114-1", wait_until="networkidle")
        page.wait_for_selector("#plaw-usc", timeout=10000)
        self.assertEqual(page.locator("h1.doc-title .const-title-eyebrow").inner_text().strip(), "PUBLIC LAW 114-1")
        self.assertEqual(page.locator("h1.doc-title .const-title-name").inner_text().strip(), "Second law")
        self.assertEqual(page.locator("#plaw-btn-cite").get_attribute("data-plaw-cite"), "Pub. L. No. 114-1, 137 Stat. 10 (2023)")
        usc = page.locator("#plaw-usc").inner_text()
        self.assertIn("42 U.S.C. § 6921a", usc)
        self.assertIn("42 U.S.C. § 6921", usc)
        self.assertTrue(page.evaluate("() => document.documentElement.classList.contains('in-framework')"))

        # The U.S. Code tab: Landmark Statutes carousel, editorial domain accordions, act blurb search, and Appendices.
        page.goto(f"{self.base_url}/#/library/usc", wait_until="networkidle")
        page.wait_for_selector(".lib-desk[aria-label='Appendices'] .lib-story", timeout=10000)
        self.assertEqual(page.locator(".lib-desk[aria-label='Appendices'] .lib-story").count(), 4)
        self.assertIn("Bankruptcy — Appendix", page.locator(".lib-desk[aria-label='Appendices']").inner_text())
        lm_lead = page.locator("#usc-landmarks .const-lm-card.is-lead").bounding_box()
        lm_next = page.locator("#usc-landmarks .const-lm-card:not(.is-lead)").first.bounding_box()
        self.assertIsNotNone(lm_lead)
        self.assertIsNotNone(lm_next)
        self.assertAlmostEqual(lm_lead["width"], 198, delta=2.0)
        self.assertAlmostEqual(lm_lead["height"], 132, delta=2.0)
        self.assertAlmostEqual(lm_next["width"], 165, delta=2.0)
        self.assertAlmostEqual(lm_next["height"], 110, delta=2.0)
        # Plain-English act blurb search ("foia" -> 5 U.S.C.)
        page.locator("#lib-filter").fill("foia")
        self.assertEqual(page.locator("#lib-list .lib-story:not([hidden])").count(), 1)
        self.assertIn("5 U.S.C.", page.locator("#lib-list .lib-story:not([hidden])").inner_text())
        page.locator("#lib-filter").fill("")
        # Collapse all -> smooth grid-row collapse with visible domain summaries & jump pills.
        self.assertEqual(page.locator("[data-const-fold-all]").inner_text().strip(), "Collapse all")
        page.locator("[data-const-fold-all]").click()
        self.assertEqual(page.locator("[data-const-fold-all]").inner_text().strip(), "Expand all")
        page.wait_for_function(
            """() => {
                const desks = [...document.querySelectorAll('#lib-list > .lib-desk.is-chapter')];
                if (!desks.length || !desks.every(d => d.classList.contains('is-collapsed'))) return false;
                return desks.every(d => d.querySelector('.lib-desk-panel').getBoundingClientRect().height <= 1);
            }""",
            timeout=3000,
        )
        self.assertTrue(page.locator(".lib-desk[aria-label='Government & Administration'] .const-ch-summary").is_visible())
        self.assertTrue(page.locator(".const-ch-pill[data-const-jump='#/library/usc/5']").is_visible())
        page.locator("[data-const-fold-all]").click()
        self.assertEqual(page.locator("[data-const-fold-all]").inner_text().strip(), "Collapse all")

        # A U.S. Code section lists the laws that enacted or amended it.
        usc_client.clear_cache()
        with FakeOLRC().patch(), mock.patch.object(usc_build, "log", lambda msg: None):
            usc_build.build(4, force=True)
        # Installed filter narrows #/library/usc to the installed title (Title 4).
        page.reload(wait_until="networkidle")
        page.wait_for_selector("[data-usc-filter='installed']", timeout=10000)
        page.locator("[data-usc-filter='installed']").click()
        self.assertEqual(page.locator("#lib-list .lib-story").count(), 1)
        self.assertIn("4 U.S.C.", page.locator("#lib-list .lib-story").inner_text())
        page.locator("[data-usc-filter='all']").click()
        page.goto(f"{self.base_url}/#/usc/4/section/1", wait_until="networkidle")
        page.wait_for_selector("#usc-btn-laws:not([hidden])", timeout=10000)
        # The fixture's margin note is "4 USC 1 note." — a statutory note, not a codification.
        self.assertIn("Note added by 1", page.locator("#usc-btn-laws").inner_text())
        page.locator("#usc-btn-laws").click()
        page.wait_for_selector("#cite-pop a[href='#/law/114-3']", timeout=5000)
        self.assertEqual(page._page_errors, [])
        self.assertEqual(self.external, [])

    def test_unified_agenda_tab_and_rule_page(self):
        """The Newsroom's Unified Agenda tab (download, edition/agency/stage/word filters) and a RIN page."""
        agenda.remove()
        self.addCleanup(agenda.remove)
        self.addCleanup(lambda: fr_store.db_path().unlink(missing_ok=True))
        with closing(fr_store.connect()) as con:          # the FR archive holds the silica rule's final document
            fr_store.upsert_documents(con, [HAZCOM], "https://www.federalregister.gov/api/v1/documents.json")
            con.commit()
        page = self._new_page()
        page.goto(f"{self.base_url}/#/news?cat=agenda", wait_until="networkidle")
        page.wait_for_selector(".agenda-front [data-news-cat='agenda'][aria-selected='true']", timeout=10000)
        self.assertIn("Regulation Identifier Number", page.locator(".agenda-intro").inner_text())

        with FakeGov().patch(), mock.patch.object(gov_http, "_sleep", lambda s: None), \
                mock.patch.object(agenda, "log", lambda msg: None):
            page.locator("[data-agenda-act='download']").click()
            page.wait_for_selector(".agenda-row[href*='1218-AD39']", timeout=15000)
        self.assertEqual(page.locator(".agenda-row").count(), 3)
        self.assertIn("Fall 2025 edition", page.locator(".agenda-count").inner_text())
        # Stage buttons, the agency select and the word filter narrow the list in place.
        page.locator("[data-agenda-stage='final']").click()
        page.wait_for_function("() => document.querySelectorAll('.agenda-row').length === 1", timeout=5000)
        self.assertIn("stage=final", page.evaluate("location.hash"))
        page.locator("[data-agenda-stage='']").click()
        page.wait_for_function("() => document.querySelectorAll('.agenda-row').length === 3", timeout=5000)
        page.locator("[data-agenda-filter='agency']").select_option("2000")
        page.wait_for_function("() => document.querySelectorAll('.agenda-row').length === 1", timeout=5000)
        self.assertEqual(page.locator(".agenda-row[href*='2060-AV00']").count(), 1)
        page.locator("[data-agenda-filter='agency']").select_option("")
        page.wait_for_function("() => document.querySelectorAll('.agenda-row').length === 3", timeout=5000)
        page.locator("#agenda-q").fill("silica")
        page.wait_for_function("() => document.querySelectorAll('.agenda-row').length === 1", timeout=5000)
        self.assertEqual(page.evaluate("document.activeElement.id"), "agenda-q")
        page.locator("[data-agenda-filter='edition']").select_option("202504")
        page.wait_for_selector(".agenda-count:has-text('Spring 2025')", timeout=5000)

        # The planned rule: facts, CFR chips into the reader, the FR document it became, its editions.
        page.locator(".agenda-row[href*='1218-AD00']").click()
        page.wait_for_selector("h1.doc-title:has-text('Respirable Crystalline Silica')", timeout=10000)
        self.assertIn("Proposed Rule Stage", page.locator(".agenda-facts").inner_text())
        self.assertEqual(page.locator(".agenda-sec .citation-chip:has-text('29 CFR 1910')").count(), 1)
        self.assertEqual(page.locator(".agenda-frdoc[href='#/news/fr/2026-20001']").count(), 1)
        self.assertEqual(page.locator(".agenda-hist a[href='#/news/agenda/1218-AD00?edition=202510']").count(), 1)
        page.goto(f"{self.base_url}/#/news/agenda/9999-ZZ99", wait_until="networkidle")
        page.wait_for_selector(".empty-state:has-text('9999-ZZ99')", timeout=5000)

        # The other tabs are still the news feed.
        page.goto(f"{self.base_url}/#/news?cat=agenda", wait_until="networkidle")
        page.wait_for_selector(".agenda-row", timeout=10000)
        page.locator("[data-news-cat='rules']").click()
        page.wait_for_function("() => !document.querySelector('.agenda-front') && document.querySelector('.news-front')", timeout=5000)
        self.assertEqual(page._page_errors, [])
        self.assertEqual(self.external, [])

if __name__ == "__main__":
    unittest.main()
