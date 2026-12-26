"""Hosted-mode browser E2E: the subscriber journey against a real uvicorn.

Reuses the parity-suite harness pattern (in-process uvicorn, fake titles, seeded news, one
Chromium, `REQUIRE_BROWSER` gate) with `FRAMEWORK_HOSTED=1`. Mail is captured instead of sent,
and Stripe is faked: checkout/portal calls return canned URLs, and webhooks are signed with a
test secret and posted through the browser like the real ones. Every test also proves its
screens stay inside the content security policy, and no request may leave the machine.

Journeys: signup -> 402 verify_email gate -> verify link -> login; workspace saves carry
X-CSRF-Token (a forged request without it is 403); checkout redirect is initiated but never
unlocks anything by itself - only the signed webhook flips entitlement; billing portal; the
#/admin console for administrators; management buttons absent for subscribers; logout; and
the password-reset flow.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import threading
import time
import unittest
from contextlib import closing
from unittest import mock

REQUIRE_BROWSER = os.environ.get("REQUIRE_BROWSER") == "1"

try:
    from playwright.sync_api import sync_playwright
    HAVE_PLAYWRIGHT = True
except ImportError:
    HAVE_PLAYWRIGHT = False

import uvicorn
from fastapi.testclient import TestClient

from app import billing, chats_store, mail, news_store, news_worker, workspaces_store
from app.main import app
from app.routers import news as news_api
from fake_titles import FakeTitles
from tests.base import TRACKED_KEYS, watch_policy_violations
from tests.test_api_snapshots import seed_news
from tests.test_browser_parity import DESKTOP, FROZEN, _FrozenDatetime

if REQUIRE_BROWSER and not HAVE_PLAYWRIGHT:
    raise RuntimeError("REQUIRE_BROWSER=1 but playwright is not installed. "
                       "pip install -r reader/requirements-dev.txt && python -m playwright install chromium")

ADMIN_EMAIL = "admin@example.com"
PASSWORD = "correct-horse-battery"
# Test sentinels, never real credentials. The webhook secret is the signing key the test
# itself uses, so the signature verification is exercised end to end.
STRIPE_WEBHOOK_SECRET = "test-webhook-signing-secret-sentinel"
CHECKOUT_URL = "https://checkout.stripe.test/pay/cs_test_1"
PORTAL_URL = "https://billing.stripe.test/portal/cus_test"


class _Env:
    """Module-wide singleton: fake titles + seeded news + hosted uvicorn + one browser."""

    def __init__(self):
        self.outbox: list[dict] = []
        self.external_requests: list[str] = []

    def start(self):
        self.saved_env = {k: os.environ.get(k) for k in TRACKED_KEYS}
        for k in TRACKED_KEYS:
            os.environ.pop(k, None)

        self.fake = FakeTitles()
        self.fake.install()
        seed_news()
        with closing(news_store.connect()) as con:
            # Fixed last-sync times so the News masthead is deterministic.
            ok_at = FROZEN.replace(hour=11, minute=30)
            news_store.record_ok(con, "federal_register", 4, now=ok_at)
            news_store.record_ok(con, "federal_register_pi", 1, now=ok_at)
            con.commit()

        def deliver(to: str, subject: str, body: str) -> None:
            self.outbox.append({"to": to, "subject": subject, "body": body})

        self.patches = [
            mock.patch.object(news_worker, "start", lambda: None),
            mock.patch.object(news_worker, "request_sync", lambda force=False: []),
            mock.patch.object(news_api, "datetime", _FrozenDatetime),
            mock.patch.object(mail, "deliver", deliver),
            mock.patch.object(billing, "_post", self._fake_stripe_post),
        ]
        for p in self.patches:
            p.start()

        uv_config = uvicorn.Config(app, host="127.0.0.1", port=0, log_level="warning", lifespan="on")
        self.server = uvicorn.Server(uv_config)
        self.thread = threading.Thread(target=self.server.run, name="hosted-browser-uvicorn", daemon=True)
        self.thread.start()
        deadline = time.time() + 15
        while not self.server.started:
            if time.time() > deadline:
                raise RuntimeError("uvicorn did not start within 15s")
            time.sleep(0.05)
        self.port = self.server.servers[0].sockets[0].getsockname()[1]
        self.base_url = f"http://127.0.0.1:{self.port}"

        # Hosted configuration; read at call time by config, so setting these after the
        # server starts is fine. No SMTP: signup works and links land in the outbox.
        os.environ["FRAMEWORK_HOSTED"] = "1"
        os.environ["PUBLIC_BASE_URL"] = self.base_url
        os.environ["STRIPE_SECRET_KEY"] = "test-stripe-secret-sentinel"
        os.environ["STRIPE_PRICE_ID"] = "price_test"
        os.environ["STRIPE_WEBHOOK_SECRET"] = STRIPE_WEBHOOK_SECRET

        self.playwright = sync_playwright().start()
        try:
            self.browser = self.playwright.chromium.launch(args=["--hide-scrollbars"])
        except Exception:
            self.playwright.stop()
            if REQUIRE_BROWSER:
                raise RuntimeError("REQUIRE_BROWSER=1 but Chromium failed to launch. "
                                   "Run: python -m playwright install chromium") from None
            raise unittest.SkipTest("Chromium is not installed (python -m playwright install chromium)") from None

    def _fake_stripe_post(self, path: str, data: dict) -> dict:
        if path == "/checkout/sessions":
            return {"id": "cs_test_1", "url": CHECKOUT_URL}
        if path == "/billing_portal/sessions":
            return {"url": PORTAL_URL}
        raise AssertionError(f"unexpected Stripe call {path}")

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
    if not HAVE_PLAYWRIGHT:
        raise unittest.SkipTest("playwright is not installed")
    ENV = _Env()
    ENV.start()
    # The first account is the administrator; create it over the same API the browser uses so
    # the journeys below start from a known state (no per-test signup of the admin).
    client = TestClient(app, base_url="http://127.0.0.1:8000")
    res = client.post("/api/auth/signup", json={"email": ADMIN_EMAIL, "password": PASSWORD})
    assert res.status_code == 201, res.text


def tearDownModule():
    if ENV is not None:
        ENV.stop()


@unittest.skipUnless(HAVE_PLAYWRIGHT, "playwright is required")
class HostedBrowserCase(unittest.TestCase):
    viewport = DESKTOP

    def setUp(self):
        os.environ["FRAMEWORK_HOSTED"] = "1"
        os.environ["PUBLIC_BASE_URL"] = ENV.base_url
        os.environ["STRIPE_SECRET_KEY"] = "test-stripe-secret-sentinel"
        os.environ["STRIPE_PRICE_ID"] = "price_test"
        os.environ["STRIPE_WEBHOOK_SECRET"] = STRIPE_WEBHOOK_SECRET
        ENV.outbox.clear()
        ENV.external_requests.clear()
        workspaces_store.clear()
        self.context = self.new_context()

    def new_context(self):
        """A context wired for this suite: no external requests, CSP violations fail."""
        context = ENV.browser.new_context(
            viewport=self.viewport, device_scale_factor=1, reduced_motion="reduce")
        self.addCleanup(context.close)
        watch_policy_violations(self, context)

        def router(route):
            url = route.request.url
            if url.startswith(ENV.base_url) or url.startswith("data:"):
                route.continue_()
            else:
                ENV.external_requests.append(url)
                route.abort()

        context.route("**/*", router)
        return context

    # --- helpers -------------------------------------------------------------

    def open_page(self, hash_route: str, ready_selector: str, state: str = "visible"):
        page = self.context.new_page()
        page.clock.set_fixed_time(FROZEN)
        page.goto(f"{ENV.base_url}/#{hash_route}")
        page.wait_for_selector(ready_selector, timeout=15000, state=state)
        page.evaluate("document.fonts.ready")
        return page

    def fill_and_submit(self, page, kind: str, fields: dict) -> None:
        for name, value in fields.items():
            page.fill(f"form[data-hosted-form='{kind}'] input[name='{name}']", value)
        page.click(f"form[data-hosted-form='{kind}'] button[type='submit']")

    def api_status(self, page, path: str, method: str = "GET", body: str | None = None) -> dict:
        """A same-origin API call from inside the page (the app's fetch wrapper applies)."""
        return page.evaluate(
            """async ([path, method, body]) => {
              const res = await fetch(path, {
                method,
                headers: {'Content-Type': 'application/json'},
                body: body === null ? undefined : body,
              });
              let json = null;
              try { json = await res.json(); } catch (e) { /* no body */ }
              return {status: res.status, json};
            }""",
            [path, method, body],
        )

    def outbox_link(self, marker: str) -> str:
        for msg in reversed(ENV.outbox):
            m = re.search(rf"({re.escape(ENV.base_url)}/[^\s]*{re.escape(marker)}[^\s]*)", msg["body"])
            if m:
                return m.group(1)
        raise AssertionError(f"no outbox link matching {marker!r}: {ENV.outbox}")

    def signup_via_ui(self, page, email: str, password: str = PASSWORD) -> None:
        page.goto(f"{ENV.base_url}/#/signup")
        page.wait_for_selector("form[data-hosted-form='signup']", timeout=15000)
        self.fill_and_submit(page, "signup", {"email": email, "password": password})
        page.wait_for_url("**/#/account**", timeout=15000)

    def verify_via_link(self, page) -> None:
        page.goto(self.outbox_link("verify?token="))
        page.wait_for_selector("#hosted-verify-slot .hg-ok", timeout=15000)
        page.click("[data-hosted-act='continue-app']")

    def login_via_ui(self, page, email: str, password: str = PASSWORD, expect_home: bool = True) -> None:
        page.goto(f"{ENV.base_url}/#/login")
        page.wait_for_selector("form[data-hosted-form='login']", timeout=15000)
        self.fill_and_submit(page, "login", {"email": email, "password": password})
        if expect_home:
            # Hosted role-aware landing: admins go to the subscriber console (#/admin), subscribers
            # to the chat-first home (#/chat). Wait for the sign-in form to be gone and the landing
            # view to be mounted, so a following fetch does not race the route change.
            page.wait_for_function(
                """() => {
                  if (document.querySelector("form[data-hosted-form='login']")) return false;
                  return !!document.querySelector("#view .hm, #view .ch-shell, #view .hosted-gate.is-account");
                }""",
                timeout=15000,
            )
        else:
            page.wait_for_url("**/#/account**", timeout=15000)

    def post_webhook(self, page, event: dict) -> dict:
        payload = json.dumps(event).encode()
        t = str(int(time.time()))
        sig = hmac.new(STRIPE_WEBHOOK_SECRET.encode(), f"{t}.".encode() + payload, hashlib.sha256).hexdigest()
        res = page.evaluate(
            """async ([url, payload, header]) => {
              const r = await fetch(url, {
                method: 'POST',
                headers: {'Content-Type': 'application/json', 'Stripe-Signature': header},
                body: payload,
              });
              let json = null;
              try { json = await r.json(); } catch (e) { /* no body */ }
              return {status: r.status, json};
            }""",
            [f"{ENV.base_url}/api/billing/webhook", payload.decode(), f"t={t},v1={sig}"],
        )
        return res

    def entitle_via_webhook(self, page, user_id: int) -> None:
        # Stripe ids are unique per account: webhook event ids are deduplicated and customer
        # lookups are by customer id, so reusing constants across tests would silently skip
        # later events or entitle the wrong account.
        customer = f"cus_test_{user_id}"
        subscription = f"sub_test_{user_id}"
        completed = {"id": f"evt_test_completed_{user_id}", "type": "checkout.session.completed",
                     "data": {"object": {
                         "customer": customer, "subscription": subscription,
                         "client_reference_id": str(user_id), "metadata": {"user_id": str(user_id)}}}}
        created = {"id": f"evt_test_created_{user_id}", "type": "customer.subscription.created",
                   "data": {"object": {
                       "id": subscription, "customer": customer, "status": "active",
                       "current_period_end": int(time.time()) + 30 * 86400}}}
        for event in (completed, created):
            res = self.post_webhook(page, event)
            self.assertEqual(res["status"], 200, res)

    # --- journeys -------------------------------------------------------------

    def test_signup_verify_login_and_logout(self):
        page = self.open_page("/signup", "form[data-hosted-form='signup']")
        self.fill_and_submit(page, "signup", {"email": "reader@example.com", "password": PASSWORD})
        # Unverified: the account page shows the verify gate, and the API answers 402.
        page.wait_for_selector(".hosted-gate.is-account", timeout=15000)
        page.wait_for_selector("text=Verify your email address", timeout=15000)
        gated = self.api_status(page, "/api/titles")
        self.assertEqual(gated["status"], 402)
        self.assertEqual(gated["json"]["code"], "verify_email")
        # The emailed link verifies the account and flips the gate to the subscription step
        # (billing is configured and this account has no subscription yet).
        self.verify_via_link(page)
        page.wait_for_url("**/#/account**", timeout=15000)
        page.wait_for_selector("text=Subscription required", timeout=15000)
        self.assertEqual(self.api_status(page, "/api/auth/session")["json"]["user"]["email"], "reader@example.com")
        # Logout lands on the sign-in screen; signing back in restores the session.
        page.goto(f"{ENV.base_url}/#/account")
        page.wait_for_selector("[data-hosted-act='signout']", timeout=15000)
        page.click("[data-hosted-act='signout']")
        page.wait_for_selector("form[data-hosted-form='login']", timeout=15000)
        self.login_via_ui(page, "reader@example.com", expect_home=False)
        page.wait_for_selector("text=Subscription required", timeout=15000)
        self.assert_no_external_requests()

    def test_workspace_save_carries_csrf_token(self):
        page = self.open_page("/login", "form[data-hosted-form='login']")
        self.login_via_ui(page, ADMIN_EMAIL)
        # A forged same-origin write without the session's CSRF token is refused.
        forged = page.evaluate(
            """() => new Promise(resolve => {
              const xhr = new XMLHttpRequest();
              xhr.open('PUT', '/api/workspaces');
              xhr.setRequestHeader('Content-Type', 'application/json');
              xhr.onloadend = () => resolve(xhr.status);
              xhr.send('[]');
            })"""
        )
        self.assertEqual(forged, 403)
        # The app's own fetch path (the wrapper that adds X-CSRF-Token) succeeds.
        saved = self.api_status(page, "/api/workspaces", "PUT", "[]")
        self.assertEqual(saved["status"], 200, saved)
        self.assert_no_external_requests()

    def test_workspace_storage_is_scoped_per_account(self):
        # Account A leaves private data in this browser: its own account-scoped key, plus the
        # legacy origin-wide key from a pre-scoping session.
        page = self.open_page("/login", "form[data-hosted-form='login']")
        self.login_via_ui(page, ADMIN_EMAIL)
        aid = int(self.api_status(page, "/api/auth/session")["json"]["user"]["id"])
        ws = ('{"id":"proj_leak_a","name":"ACCOUNT A PRIVATE","tags":[],"sections":[],'
              '"created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-01T00:00:00Z"}')
        page.evaluate(f"localStorage.setItem('framework_projects_v1:acct:{aid}', JSON.stringify([{ws}]))")
        page.evaluate("localStorage.setItem('framework_projects_v1', JSON.stringify("
                      "[{\"id\":\"proj_legacy\",\"name\":\"PRE-FIX SHARED\",\"tags\":[],"
                      "\"sections\":[],\"created_at\":\"2026-01-01T00:00:00Z\","
                      "\"updated_at\":\"2026-01-01T00:00:00Z\"}]))")
        page.goto(f"{ENV.base_url}/#/account")
        page.wait_for_selector("[data-hosted-act='signout']", timeout=15000)
        page.click("[data-hosted-act='signout']")
        page.wait_for_selector("form[data-hosted-form='login']", timeout=15000)
        # Account B signs up in the same browser and reaches the app (webhook entitlement).
        self.signup_via_ui(page, "leak-b@example.com")
        self.verify_via_link(page)
        page.wait_for_url("**/#/account**", timeout=15000)
        member_id = int(self.api_status(page, "/api/auth/session")["json"]["user"]["id"])
        self.entitle_via_webhook(page, member_id)
        page.reload()
        page.wait_for_selector(".hosted-gate.is-account", timeout=15000)
        page.goto(f"{ENV.base_url}/#/")
        page.wait_for_selector("#view .hm, #view .ch-shell, #view .hosted-gate", timeout=15000)
        # Nothing of A's made it into B's server-side store: neither the account-scoped key
        # nor the legacy origin-wide one is read under B's session.
        self.assertEqual(self.api_status(page, "/api/workspaces")["json"]["count"], 0)
        # B's session did not touch A's storage.
        a_key = page.evaluate(f"localStorage.getItem('framework_projects_v1:acct:{aid}')")
        self.assertIn("ACCOUNT A PRIVATE", a_key or "")

    def test_checkout_webhook_unlock_and_portal(self):
        page = self.open_page("/signup", "form[data-hosted-form='signup']")
        self.signup_via_ui(page, "member@example.com")
        self.verify_via_link(page)
        page.wait_for_url("**/#/account**", timeout=15000)
        page.wait_for_selector("text=Subscription required", timeout=15000)
        self.assertEqual(self.api_status(page, "/api/titles")["json"]["code"], "subscription_required")
        member_id = int(self.api_status(page, "/api/auth/session")["json"]["user"]["id"])
        # Starting checkout redirects to Stripe - and that alone must not unlock anything.
        # (The aborted external navigation can wedge this page; continue on a fresh one in
        # the same context, which shares the session cookie.)
        page.click("[data-hosted-act='checkout']")
        deadline = time.time() + 10
        while CHECKOUT_URL not in ENV.external_requests and time.time() < deadline:
            page.wait_for_timeout(100)
        self.assertIn(CHECKOUT_URL, ENV.external_requests)
        fresh = self.context.new_page()
        fresh.clock.set_fixed_time(FROZEN)
        fresh.goto(f"{ENV.base_url}/#/account")
        fresh.wait_for_selector("text=Subscription required", timeout=15000)
        self.assertEqual(self.api_status(fresh, "/api/titles")["json"]["code"], "subscription_required")
        # The signed Stripe webhook flips entitlement: the app unlocks for real. A full reload
        # is how production sees it (Stripe redirects back), and it refetches the session.
        self.entitle_via_webhook(fresh, member_id)
        fresh.reload()
        fresh.wait_for_selector(".hosted-gate.is-account", timeout=15000)
        fresh.goto(f"{ENV.base_url}/#/")
        fresh.wait_for_selector("#view .ch-shell, #view .hm", timeout=15000)
        self.assertEqual(self.api_status(fresh, "/api/titles")["status"], 200)
        # The billing portal button opens Stripe's portal for this customer.
        fresh.goto(f"{ENV.base_url}/#/account")
        fresh.wait_for_selector("[data-hosted-act='portal']", timeout=15000)
        fresh.click("[data-hosted-act='portal']")
        deadline = time.time() + 10
        while PORTAL_URL not in ENV.external_requests and time.time() < deadline:
            fresh.wait_for_timeout(100)
        self.assertIn(PORTAL_URL, ENV.external_requests)

    def test_admin_console_and_subscriber_visibility(self):
        # The administrator sees the console and the rail button (role-aware landing: #/ -> #/admin).
        admin = self.open_page("/login", "form[data-hosted-form='login']")
        self.login_via_ui(admin, ADMIN_EMAIL)
        admin.wait_for_selector("#ar-admin", state="visible", timeout=15000)
        self.assertEqual(admin.evaluate("location.hash"), "#/admin")
        admin.goto(f"{ENV.base_url}/#/admin")
        admin.wait_for_selector("tr[data-user-row]", timeout=15000)
        self.assertGreaterEqual(admin.locator("[data-hosted-act='admin-user']").count(), 1)
        # An entitled subscriber in its own context (sessions are per-context cookies):
        # no admin rail button, the console refuses, no controls.
        sub_ctx = self.new_context()
        sub = sub_ctx.new_page()
        sub.clock.set_fixed_time(FROZEN)
        self.signup_via_ui(sub, "subscriber@example.com")
        self.verify_via_link(sub)
        sub.wait_for_url("**/#/account**", timeout=15000)
        sub_id = int(self.api_status(sub, "/api/auth/session")["json"]["user"]["id"])
        self.entitle_via_webhook(sub, sub_id)
        sub.reload()
        sub.wait_for_selector(".hosted-gate.is-account", timeout=15000)
        sub.goto(f"{ENV.base_url}/#/")
        sub.wait_for_selector("#view .ch-shell", timeout=15000)
        self.assertEqual(sub.evaluate("location.hash"), "#/chat")
        self.assertFalse(sub.locator("#ar-admin").is_visible())
        # #/admin renders nothing for a subscriber (renderHostedAdmin is admin-only) and the
        # API refuses: no user rows, no management controls anywhere.
        sub.goto(f"{ENV.base_url}/#/admin")
        sub.wait_for_timeout(500)
        self.assertEqual(sub.locator("tr[data-user-row]").count(), 0)
        self.assertEqual(sub.locator("[data-hosted-act='admin-user']").count(), 0)
        self.assertEqual(self.api_status(sub, "/api/admin/users")["status"], 403)
        self.assert_no_external_requests()

    def test_chat_first_home_threads_persist_and_manage(self):
        # An entitled subscriber lands on the chat-first home (#/chat) with the digest slot.
        ctx = self.new_context()
        sub = ctx.new_page()
        sub.clock.set_fixed_time(FROZEN)
        self.signup_via_ui(sub, "chatter@example.com")
        self.verify_via_link(sub)
        sub.wait_for_url("**/#/account**", timeout=15000)
        uid = int(self.api_status(sub, "/api/auth/session")["json"]["user"]["id"])
        self.entitle_via_webhook(sub, uid)
        sub.reload()
        sub.wait_for_selector(".hosted-gate.is-account", timeout=15000)
        sub.goto(f"{ENV.base_url}/#/")
        sub.wait_for_selector("#view .ch-shell", timeout=15000)
        self.assertEqual(sub.evaluate("location.hash"), "#/chat")
        self.assertIn("Digest", sub.inner_text(".ch-digest"))
        sub.wait_for_selector(".ch-empty", timeout=15000)

        # Create a thread through the app's own fetch wrapper (CSRF token attached automatically).
        created = sub.evaluate(
            """async () => {
              const res = await fetch('/api/threads', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({title: 'Respirator question'}),
              });
              return {status: res.status, json: await res.json()};
            }"""
        )
        self.assertEqual(created["status"], 201, created)
        tid = created["json"]["id"]

        # The thread survives a reload and opens from the rail.
        sub.reload()
        sub.wait_for_selector("#view .ch-shell", timeout=15000)
        sub.wait_for_selector(".ch-thread-title", timeout=15000)
        self.assertEqual(sub.inner_text(".ch-thread-title"), "Respirator question")
        sub.click(".ch-thread")
        sub.wait_for_function(
            "() => document.querySelector('.ch-title-input')?.value === 'Respirator question'",
            timeout=15000,
        )
        sub.wait_for_selector(".ch-empty", timeout=15000)

        # Rename, pin and export controls.
        sub.fill(".ch-title-input", "Renamed respirator thread")
        sub.press(".ch-title-input", "Enter")
        sub.wait_for_function(
            "() => document.querySelector('.ch-thread-title')?.textContent === 'Renamed respirator thread'",
            timeout=15000,
        )
        sub.click(".ch-thread-pin")
        sub.wait_for_selector(".ch-thread-pin.is-pinned", timeout=15000)
        export_href = sub.get_attribute(".ch-export", "href") or ""
        self.assertEqual(export_href, f"/api/threads/{tid}/export?format=md")

        # Two-click-free delete clears the active thread back to the empty state.
        sub.click("[data-ch='delete']")
        sub.wait_for_selector(".ch-rail-empty", timeout=15000)
        self.assertEqual(self.api_status(sub, f"/api/threads/{tid}")["status"], 404)
        self.assert_no_external_requests()

    def test_follows_feed_and_digest_journey(self):
        # An entitled subscriber follows 29 CFR from the title page (hosted-only Follow button).
        ctx = self.new_context()
        sub = ctx.new_page()
        sub.clock.set_fixed_time(FROZEN)
        self.signup_via_ui(sub, "follower@example.com")
        self.verify_via_link(sub)
        sub.wait_for_url("**/#/account**", timeout=15000)
        uid = int(self.api_status(sub, "/api/auth/session")["json"]["user"]["id"])
        self.entitle_via_webhook(sub, uid)
        sub.reload()
        sub.wait_for_selector(".hosted-gate.is-account", timeout=15000)
        sub.goto(f"{ENV.base_url}/#/title/29/")
        follow_btn = '[data-follow-corpus="cfr"][data-follow-unit="29"]'
        sub.wait_for_selector(follow_btn, timeout=15000)
        self.assertEqual(sub.get_attribute(follow_btn, "aria-pressed"), "false")
        sub.click(follow_btn)
        sub.wait_for_selector(f'{follow_btn}[aria-pressed="true"]', timeout=15000)
        self.assertIn("Following", sub.inner_text(follow_btn))

        # The feed lists the follow and its empty state until a change lands.
        sub.goto(f"{ENV.base_url}/#/feed")
        sub.wait_for_selector("#view .fd-shell", timeout=15000)
        sub.wait_for_selector(".fd-follow-label", timeout=15000)
        self.assertEqual(sub.inner_text(".fd-follow-label"), "29 CFR")
        self.assertIn("1 title followed — 0 unread", sub.inner_text("[data-fd-sub]"))
        sub.wait_for_selector(".fd-empty", timeout=15000)
        self.assertIn("No changes in the last 30 days", sub.inner_text(".fd-empty"))

        # The chat-first home digest slot is live and points at the feed.
        sub.goto(f"{ENV.base_url}/#/chat")
        sub.wait_for_selector("#view .ch-shell", timeout=15000)
        sub.wait_for_selector(".ch-digest-meta", timeout=15000)
        self.assertIn("1 title followed — all read", sub.inner_text(".ch-digest"))
        self.assertIn("No changes in the last 24 hours", sub.inner_text(".ch-digest"))
        self.assertEqual(sub.get_attribute(".ch-digest-acts a", "href"), "#/feed")

        # Unfollowing from the feed returns it to the empty guidance.
        sub.goto(f"{ENV.base_url}/#/feed")
        sub.wait_for_selector(".fd-follow-off", timeout=15000)
        sub.click(".fd-follow-off")
        sub.wait_for_selector(".fd-rail-empty", timeout=15000)
        self.assertIn("Follow a whole title", sub.inner_text(".fd-rail-empty"))
        self.assertEqual(self.api_status(sub, "/api/follows")["json"]["count"], 0)
        self.assert_no_external_requests()

    def test_result_cards_link_into_the_reader(self):
        ctx = self.new_context()
        sub = ctx.new_page()
        sub.clock.set_fixed_time(FROZEN)
        self.signup_via_ui(sub, "cardreader@example.com")
        self.verify_via_link(sub)
        sub.wait_for_url("**/#/account**", timeout=15000)
        uid = int(self.api_status(sub, "/api/auth/session")["json"]["user"]["id"])
        self.entitle_via_webhook(sub, uid)
        sub.reload()
        sub.wait_for_selector(".hosted-gate.is-account", timeout=15000)
        sub.goto(f"{ENV.base_url}/#/chat")
        sub.wait_for_selector("#view .ch-shell", timeout=15000)
        created = sub.evaluate(
            """async () => {
              const res = await fetch('/api/threads', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({title: 'Card thread'}),
              });
              return {status: res.status, json: await res.json()};
            }"""
        )
        self.assertEqual(created["status"], 201, created)
        tid = created["json"]["id"]
        card = {
            "v": 1, "corpus": "cfr", "kind": "section", "title": "§ 1910.134",
            "subtitle": "Title 29 · Part 1910", "citation": "29 CFR 1910.134",
            "route": "#/title/29/section/1910.134", "excerpt": "Respiratory protection.",
        }
        self.assertIsNotNone(chats_store.append_message(
            str(uid), tid, "assistant", "See the section.", meta={"cards": [card]}))
        sub.reload()
        sub.wait_for_selector("#view .ch-shell", timeout=15000)
        sub.wait_for_selector(".ch-thread-title", timeout=15000)
        sub.click(".ch-thread")
        sub.wait_for_selector(".rc-card", timeout=15000)
        self.assertEqual(sub.inner_text(".rc-title"), "§ 1910.134")
        self.assertEqual(sub.inner_text(".rc-cite"), "29 CFR 1910.134")
        self.assertEqual(sub.get_attribute(".rc-card", "href"), "#/title/29/section/1910.134")
        sub.click(".rc-card")
        sub.wait_for_url("**/#/title/29/section/1910.134**", timeout=15000)
        self.assert_no_external_requests()

    def test_byok_account_flow_and_model_picker_badge(self):
        # A subscriber saves, rotates and removes their own OpenRouter key on #/account; the
        # key is masked on screen, never echoed, and the chat-first model picker shows the
        # provider + BYOK badge (tool-capable models only).
        from cryptography.fernet import Fernet
        from app.llm import models as llm_models
        fern = Fernet.generate_key().decode()
        env = mock.patch.dict("os.environ", {"BYOK_ENCRYPTION_KEY": fern})
        env.start()
        self.addCleanup(env.stop)
        os.environ.pop("ANTHROPIC_API_KEY", None)
        os.environ.pop("OLLAMA_API_KEY", None)
        os.environ.pop("OPENROUTER_API_KEY", None)

        async def fake_fetch(provider, api_key, *, key_source="platform", transport=None, client_factory=None):
            if provider == "openrouter":
                return [{"id": "anthropic/claude-sonnet", "name": "Claude Sonnet", "provider": "openrouter",
                         "provider_label": "OpenRouter", "tools": True, "streaming": True,
                         "context_window": 200000, "key_source": key_source}]
            if provider == "ollama":
                return [{"id": "gpt-oss:120b", "name": "gpt-oss:120b", "provider": "ollama",
                         "provider_label": "Ollama Cloud", "tools": True, "streaming": True,
                         "context_window": None, "key_source": key_source}]
            return []

        fetch_patch = mock.patch.object(llm_models, "fetch_provider_models", fake_fetch)
        fetch_patch.start()
        self.addCleanup(fetch_patch.stop)

        ctx = self.new_context()
        sub = ctx.new_page()
        sub.clock.set_fixed_time(FROZEN)
        self.signup_via_ui(sub, "byok@example.com")
        self.verify_via_link(sub)
        sub.wait_for_url("**/#/account**", timeout=15000)
        uid = int(self.api_status(sub, "/api/auth/session")["json"]["user"]["id"])
        self.entitle_via_webhook(sub, uid)
        sub.reload()
        sub.wait_for_selector("[data-byok-card]", timeout=15000)
        self.assertIn("API keys (BYOK)", sub.inner_text("[data-byok-card]"))

        form = "form[data-hosted-form='byok-key'][data-provider='openrouter']"
        status = f"{form} .hg-key-status"
        self.assertEqual(sub.inner_text(status), "No key saved")
        raw = "sk-or-v1-browser-key-4321"
        sub.fill(f"{form} input[name='key']", raw)
        sub.click(f"{form} button[type='submit']")
        sub.wait_for_function(
            "(sel) => { const el = document.querySelector(sel); return el && el.textContent.includes('4321'); }",
            arg=status, timeout=15000,
        )
        self.assertEqual(sub.inner_text(status), "BYOK · ••••4321")
        self.assertNotIn(raw, sub.content())
        self.assertEqual(sub.input_value(f"{form} input[name='key']"), "")

        # Rotate: the hint changes, the old hint is gone, the input is cleared again.
        rotated = "sk-or-v1-browser-rotated-8765"
        sub.fill(f"{form} input[name='key']", rotated)
        sub.click(f"{form} button[type='submit']")
        sub.wait_for_function(
            "(sel) => { const el = document.querySelector(sel); return el && el.textContent.includes('8765'); }",
            arg=status, timeout=15000,
        )
        self.assertEqual(sub.inner_text(status), "BYOK · ••••8765")
        self.assertNotIn(rotated, sub.content())
        self.assertNotIn("4321", sub.inner_text(".hosted-gate.is-account"))
        self.assertEqual(sub.input_value(f"{form} input[name='key']"), "")

        # The chat-first model picker lists the provider + BYOK badge for the subscriber's key.
        sub.goto(f"{ENV.base_url}/#/chat")
        sub.wait_for_selector("#view .ch-shell", timeout=15000)
        sub.wait_for_selector(".ch-model:not([hidden])", timeout=15000)
        option_text = sub.inner_text(".ch-model option")
        self.assertIn("OpenRouter", option_text)
        self.assertIn("BYOK", option_text)
        self.assertIn("Claude Sonnet", option_text)
        badge = sub.inner_text(".ch-model-badge")
        self.assertEqual(badge, "OpenRouter · BYOK")
        self.assertTrue(sub.is_visible(".ch-model-badge.is-byok"))

        # Remove is two-click: the first click arms, the second removes.
        sub.goto(f"{ENV.base_url}/#/account")
        sub.wait_for_selector("[data-byok-card]", timeout=15000)
        sub.click("[data-hosted-act='byok-delete']")
        self.assertEqual(sub.inner_text("[data-hosted-act='byok-delete']"), "Click again to remove")
        self.assertTrue(sub.inner_text(status).startswith("BYOK"))
        sub.click("[data-hosted-act='byok-delete']")
        sub.wait_for_function(
            "(sel) => { const el = document.querySelector(sel); return el && el.textContent === 'No key saved'; }",
            arg=status, timeout=15000,
        )
        res = self.api_status(sub, "/api/account/keys")
        self.assertEqual(res["status"], 200)
        self.assertFalse(any(k["has_key"] for k in res["json"]["keys"]))
        self.assertNotIn(rotated, json.dumps(res["json"]))
        self.assertFalse(any(r == "https://openrouter.ai" for r in ENV.external_requests))
        self.assert_no_external_requests()

    def test_external_web_opt_in_and_admin_research_console(self):
        # External web research is opt-in: the chat-first panel stays hidden while the
        # server is disabled (default), appears only when enabled + configured, renders
        # explicitly outside-corpus cards with safe web citations, and the operator-only
        # Research Console is visible only to the administrator.
        from app import web_research

        web_token = "pplx-browser-secret-key-4321"
        calls: list[str] = []

        async def fake_call(prompt: str, *, transport=None):
            calls.append(prompt)
            n = len(calls)
            return (f"External web answer {n}.",
                    [{"title": "OSHA", "url": "https://www.osha.gov/laws-regs"},
                     {"title": "Bad scheme", "url": "javascript:alert(1)"}])

        fetch_patch = mock.patch.object(web_research, "_call_perplexity", fake_call)
        fetch_patch.start()
        self.addCleanup(fetch_patch.stop)

        ctx = self.new_context()
        sub = ctx.new_page()
        sub.clock.set_fixed_time(FROZEN)
        self.signup_via_ui(sub, "webresearcher@example.com")
        self.verify_via_link(sub)
        sub.wait_for_url("**/#/account**", timeout=15000)
        uid = int(self.api_status(sub, "/api/auth/session")["json"]["user"]["id"])
        self.entitle_via_webhook(sub, uid)
        sub.reload()
        sub.wait_for_selector(".hosted-gate.is-account", timeout=15000)

        # Default (PERPLEXITY_ENABLED unset/0): status says disabled and the panel is hidden.
        sub.goto(f"{ENV.base_url}/#/chat")
        sub.wait_for_selector("#view .ch-shell", timeout=15000)
        sub.wait_for_selector(".ch-empty", timeout=15000)
        self.assertFalse(sub.locator("[data-ch-web]").is_visible())
        status = self.api_status(sub, "/api/research/status")["json"]
        self.assertFalse(status["enabled"])
        self.assertFalse(status["configured"])
        self.assertEqual(self.api_status(sub, "/api/research/web", "POST",
                                         json.dumps({"query": "state law"}))["status"], 503)

        env = mock.patch.dict("os.environ", {
            "PERPLEXITY_ENABLED": "1", "PERPLEXITY_API_KEY": web_token,
            "PERPLEXITY_DAILY_QUOTA": "3", "PERPLEXITY_CACHE_TTL_SEC": "3600",
        })
        env.start()
        self.addCleanup(env.stop)

        # Enabled + configured: opt-in panel with remaining quota and the non-corpus banner.
        sub.reload()
        sub.wait_for_selector("#view .ch-shell", timeout=15000)
        sub.wait_for_selector("[data-ch-web]:not([hidden])", timeout=15000)
        panel_text = sub.inner_text("[data-ch-web]")
        self.assertIn("External web research", panel_text)
        self.assertIn("3 of 3 searches left today", panel_text)
        self.assertIn("External web — outside FRAMEWORK corpus", panel_text)

        # Opt-in web search renders a distinctly styled external-web card (not a corpus card).
        sub.fill("[data-ch-web] input[name='query']", "state respirator rules")
        sub.click("[data-ch-web] button[type='submit']")
        sub.wait_for_selector(".ch-web-result .web-card", timeout=15000)
        self.assertEqual(sub.inner_text(".ch-web-result .web-banner"), "External web — outside FRAMEWORK corpus")
        self.assertIn("External web answer 1.", sub.inner_text(".ch-web-result .web-answer"))
        self.assertEqual(sub.locator(".ch-web-result .rc-card").count(), 0)
        self.assertEqual(sub.get_attribute(".ch-web-result .web-cite-link", "href"),
                         "https://www.osha.gov/laws-regs")
        self.assertNotIn("javascript:", sub.inner_html(".ch-web-result"))
        self.assertNotIn(web_token, sub.content())
        sub.wait_for_function(
            "() => document.querySelector('.ch-web-quota')?.textContent?.includes('2 of 3')",
            timeout=15000,
        )

        # Summarize URL mode calls the same non-corpus card path.
        sub.click("[data-ch-web] [data-ch='web-mode'][data-mode='url']")
        sub.wait_for_selector("[data-ch-web] form[data-ch-form='url']", timeout=15000)
        sub.fill("[data-ch-web] input[name='url']", "https://93.184.216.34/page")
        sub.fill("[data-ch-web] input[name='question']", "what changed?")
        sub.click("[data-ch-web] button[type='submit']")
        sub.wait_for_function(
            "() => (document.querySelector('.ch-web-result .web-answer')?.textContent || '').includes('External web answer 2.')",
            timeout=15000,
        )
        self.assertIn("https://93.184.216.34/page", sub.inner_text(".ch-web-result .web-query"))
        self.assertEqual(len(calls), 2)

        # Subscribers never see the Research Console and the admin endpoint refuses them.
        sub.goto(f"{ENV.base_url}/#/admin")
        sub.wait_for_timeout(500)
        self.assertEqual(sub.locator("[data-research-console]").count(), 0)
        admin_post = self.api_status(sub, "/api/admin/research", "POST",
                                     json.dumps({"query": "29 CFR 1910", "task": "verify"}))
        self.assertEqual(admin_post["status"], 403)

        # Administrator console: Research Console visible, runs a task, renders the external card.
        admin_ctx = self.new_context()
        admin = admin_ctx.new_page()
        admin.clock.set_fixed_time(FROZEN)
        self.login_via_ui(admin, ADMIN_EMAIL)
        admin.wait_for_selector("[data-research-console]", timeout=15000)
        self.assertIn("Research Console", admin.inner_text("[data-research-console]"))
        admin.select_option("form[data-hosted-form='admin-research'] select[name='task']", "verify")
        admin.fill("form[data-hosted-form='admin-research'] input[name='query']", "29 CFR 1910")
        admin.click("form[data-hosted-form='admin-research'] button[type='submit']")
        admin.wait_for_selector("[data-admin-research-result]:not([hidden]) .web-card", timeout=15000)
        result_text = admin.inner_text("[data-admin-research-result]")
        self.assertIn("External web — outside FRAMEWORK corpus", result_text)
        self.assertIn("External web answer 3.", result_text)
        self.assertEqual(admin.locator("[data-admin-research-result] .rc-card").count(), 0)
        self.assertEqual(admin.get_attribute("[data-admin-research-result] .web-cite-link", "href"),
                         "https://www.osha.gov/laws-regs")
        self.assertIn("Verify the official federal source", calls[-1])
        self.assertNotIn(web_token, admin.content())
        self.assert_no_external_requests()

    def test_password_reset_flow(self):
        page = self.open_page("/signup", "form[data-hosted-form='signup']")
        self.signup_via_ui(page, "resetter@example.com")
        page.wait_for_selector("text=Verify your email address", timeout=15000)
        # Request a reset from the login screen's "Forgot password?" flow (sign out first:
        # the router only renders the auth pages for signed-out visitors).
        page.goto(f"{ENV.base_url}/#/account")
        page.wait_for_selector("[data-hosted-act='signout']", timeout=15000)
        page.click("[data-hosted-act='signout']")
        page.wait_for_selector("form[data-hosted-form='login']", timeout=15000)
        page.goto(f"{ENV.base_url}/#/forgot")
        page.wait_for_selector("form[data-hosted-form='forgot']", timeout=15000)
        self.fill_and_submit(page, "forgot", {"email": "resetter@example.com"})
        page.wait_for_selector("form[data-hosted-form='forgot'] .hg-ok", timeout=15000)
        # The emailed link lets the account choose a new password; reset signs the account in.
        page.goto(self.outbox_link("reset?token="))
        page.wait_for_selector("form[data-hosted-form='reset']", timeout=15000)
        self.fill_and_submit(page, "reset", {"new_password": "brand-new-password"})
        page.wait_for_url("**/#/account**", timeout=15000)
        # The new password signs in.
        page.goto(f"{ENV.base_url}/#/account")
        page.wait_for_selector("[data-hosted-act='signout']", timeout=15000)
        page.click("[data-hosted-act='signout']")
        page.wait_for_selector("form[data-hosted-form='login']", timeout=15000)
        self.fill_and_submit(page, "login", {"email": "resetter@example.com", "password": "brand-new-password"})
        page.wait_for_url("**/#/account**", timeout=15000)
        # The reset link arrived by email, so the reset also verified the address: the gate
        # now shows the subscription step, not the verification step.
        page.wait_for_selector("text=Subscription required", timeout=15000)
        self.assert_no_external_requests()

    def assert_no_external_requests(self):
        self.assertEqual(ENV.external_requests, [], "the page tried to reach the network")
