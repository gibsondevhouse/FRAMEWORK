"""Hosted multi-subscriber mode: accounts, sessions, CSRF, tenancy, billing, usage, admin.

Every test turns on `FRAMEWORK_HOSTED=1` with a temp data folder and `PUBLIC_BASE_URL`
https://app.example.com; local mode is covered by `test_local_mode_is_unchanged` and by the
rest of the suite (which runs with hosted mode off).
"""
from __future__ import annotations

import hashlib
import hmac
import io
import json
import os
import re
import shutil
import sqlite3
import sys
import tempfile
import time
import unittest
from contextlib import closing, redirect_stdout
from pathlib import Path
from unittest import mock
from urllib.parse import parse_qs

import httpx
from fastapi.testclient import TestClient

from app import accounts, billing, build, chat, config, hosted, library, mail, migrate, store, workspaces_store
from app.main import app
from app.routers import chat as chat_routes
from app.routers import deps
from tests import fake_titles
from tests.base import HermeticTestCase

PASSWORD = "correct-horse-battery"
HOST = "https://app.example.com"


def _token_from(body: str) -> str:
    m = re.search(r"token=([A-Za-z0-9_-]+)", body)
    assert m is not None, body
    return m.group(1)


def _workspace(wid: str = "proj_1", name: str = "Research clips", updated_at: str = "2026-01-04T00:00:00Z") -> dict:
    return {
        "id": wid, "name": name, "description": "", "tags": [],
        "created_at": "2026-01-01T00:00:00Z", "updated_at": updated_at, "sections": [],
        "cases": [], "projects": [], "tab_groups": [],
    }


class HostedCase(HermeticTestCase):
    def setUp(self):
        super().setUp()
        self.tmp = Path(tempfile.mkdtemp(prefix="hosted-"))
        self.addCleanup(shutil.rmtree, self.tmp, True)
        p = mock.patch.object(config, "DATA_DIR", self.tmp)
        p.start()
        self.addCleanup(p.stop)
        store.reset_connections()
        self.addCleanup(store.reset_connections)
        os.environ["FRAMEWORK_HOSTED"] = "1"
        os.environ["PUBLIC_BASE_URL"] = HOST
        self.outbox: list[dict] = []

        def deliver(to: str, subject: str, body: str) -> None:
            self.outbox.append({"to": to, "subject": subject, "body": body})

        dp = mock.patch.object(mail, "deliver", deliver)
        dp.start()
        self.addCleanup(dp.stop)
        hosted.LOGIN_THROTTLE.clear()
        hosted.SIGNUP_THROTTLE.clear()
        hosted.RESET_THROTTLE.clear()

    def client(self) -> TestClient:
        return TestClient(app, base_url=HOST)

    def signup(self, client: TestClient, email: str, password: str = PASSWORD, invite: str | None = None):
        body: dict = {"email": email, "password": password}
        if invite:
            body["invite_code"] = invite
        return client.post("/api/auth/signup", json=body)

    def login(self, client: TestClient, email: str, password: str = PASSWORD):
        return client.post("/api/auth/login", json={"email": email, "password": password})

    def csrf(self, client: TestClient) -> str:
        res = client.get("/api/auth/session")
        self.assertEqual(res.status_code, 200)
        token = res.json().get("csrf")
        self.assertTrue(token)
        return token

    def headers(self, client: TestClient) -> dict:
        return {"X-CSRF-Token": self.csrf(client)}

    def admin_client(self, email: str = "admin@example.com") -> TestClient:
        client = self.client()
        res = self.signup(client, email)
        self.assertEqual(res.status_code, 201, res.text)
        return client

    def invite(self, admin: TestClient, email: str = "") -> str:
        res = admin.post("/api/admin/invites", json={"email": email, "note": "test"},
                         headers=self.headers(admin))
        self.assertEqual(res.status_code, 201, res.text)
        return res.json()["code"]

    def member(self, admin: TestClient, email: str = "member@example.com", verify: bool = True) -> TestClient:
        code = self.invite(admin, email)
        client = self.client()
        res = self.signup(client, email, invite=code)
        self.assertEqual(res.status_code, 201, res.text)
        if verify:
            self.verify_latest(client)
        return client

    def verify_latest(self, _client: TestClient) -> None:
        token = _token_from(self.outbox[-1]["body"])
        res = self.client().post("/api/auth/verify", json={"token": token})
        self.assertEqual(res.status_code, 200, res.text)


class LocalModeTests(HostedCase):
    def test_local_mode_is_unchanged(self):
        os.environ.pop("FRAMEWORK_HOSTED", None)
        client = TestClient(app)
        session = client.get("/api/auth/session").json()
        self.assertFalse(session["hosted"])
        self.assertEqual(client.get("/api/profiles").status_code, 200)
        self.assertEqual(self.signup(client, "a@example.com").status_code, 404)
        self.assertEqual(client.post("/api/auth/login", json={"email": "a@example.com", "password": PASSWORD}).status_code, 404)
        self.assertEqual(client.post("/api/auth/request-reset", json={"email": "a@example.com"}).status_code, 404)
        # workspaces stay available to the single local user with no session
        res = client.put("/api/workspaces", json=[_workspace()])
        self.assertEqual(res.status_code, 200)
        self.assertEqual(workspaces_store.load("local")[0]["id"], "proj_1")
        self.assertEqual(client.get("/api/auth/session").json()["hosted"], False)


class AuthTests(HostedCase):
    def test_first_signup_bootstraps_admin_and_is_entitled(self):
        client = self.client()
        res = self.signup(client, "Owner@Example.com ")
        self.assertEqual(res.status_code, 201, res.text)
        body = res.json()
        self.assertTrue(body["authenticated"])
        self.assertEqual(body["user"]["email"], "owner@example.com")
        self.assertEqual(body["user"]["role"], "admin")
        self.assertTrue(body["user"]["email_verified"])
        self.assertTrue(body["entitlement"]["entitled"])
        self.assertIn("fw_session", res.cookies)
        cookie = res.headers.get("set-cookie", "")
        self.assertIn("HttpOnly", cookie)
        self.assertIn("SameSite=Lax", cookie)
        self.assertIn("Secure", cookie)
        session = client.get("/api/auth/session").json()
        self.assertTrue(session["authenticated"])
        self.assertEqual(session["user"]["email"], "owner@example.com")
        self.assertTrue(session["csrf"])
        self.assertEqual(client.get("/api/profiles").status_code, 200)
        self.assertEqual(self.outbox, [])

    def test_signup_validation_and_duplicates(self):
        client = self.client()
        self.assertEqual(self.signup(client, "not-an-email").status_code, 400)
        self.assertEqual(self.signup(client, "a@example.com", password="short").status_code, 400)
        self.assertEqual(self.signup(client, "a@example.com").status_code, 201)
        admin = client
        code = self.invite(admin, "b@example.com")
        other = self.client()
        self.assertEqual(self.signup(other, "b@example.com", password="short", invite=code).status_code, 400)
        self.assertEqual(self.signup(other, "b@example.com", invite=code).status_code, 201)

    def test_invitation_is_required_when_billing_is_off(self):
        admin = self.admin_client()
        stranger = self.client()
        res = self.signup(stranger, "stranger@example.com")
        self.assertEqual(res.status_code, 400)
        self.assertIn("invitation", res.json()["detail"].lower())
        self.assertEqual(self.signup(stranger, "stranger@example.com", invite="fw_nope").status_code, 400)
        code = self.invite(admin, "invited@example.com")
        # an invite bound to another email is refused
        self.assertEqual(self.signup(stranger, "other@example.com", invite=code).status_code, 400)
        res = self.signup(stranger, "invited@example.com", invite=code)
        self.assertEqual(res.status_code, 201, res.text)
        self.assertEqual(res.json()["user"]["role"], "subscriber")
        self.assertEqual(len(self.outbox), 1)
        self.assertEqual(self.outbox[0]["to"], "invited@example.com")
        self.assertEqual(self.signup(self.client(), "another@example.com", invite=code).status_code, 400)

    def test_email_verification_gates_the_api_until_verified(self):
        admin = self.admin_client()
        code = self.invite(admin, "member@example.com")
        client = self.client()
        res = self.signup(client, "member@example.com", invite=code)
        self.assertEqual(res.status_code, 201)
        self.assertFalse(res.json()["user"]["email_verified"])
        self.assertEqual(res.json()["entitlement"]["code"], "verify_email")
        blocked = client.get("/api/profiles")
        self.assertEqual(blocked.status_code, 402)
        self.assertEqual(blocked.json()["code"], "verify_email")
        # account endpoints still work while unverified
        self.assertEqual(client.get("/api/account").status_code, 200)
        token = _token_from(self.outbox[-1]["body"])
        self.assertEqual(self.client().post("/api/auth/verify", json={"token": "bogus"}).status_code, 400)
        self.assertEqual(self.client().post("/api/auth/verify", json={"token": token}).status_code, 200)
        self.assertEqual(self.client().post("/api/auth/verify", json={"token": token}).status_code, 400)
        session = client.get("/api/auth/session").json()
        self.assertTrue(session["entitlement"]["entitled"])
        self.assertEqual(client.get("/api/profiles").status_code, 200)
        # resend says it is already verified
        res = client.post("/api/auth/resend-verification", headers=self.headers(client))
        self.assertEqual(res.status_code, 400)

    def test_resend_verification_without_mail(self):
        admin = self.admin_client()
        code = self.invite(admin, "nomail@example.com")
        client = self.client()
        with mock.patch.object(mail, "send", lambda *a, **k: False):
            res = self.signup(client, "nomail@example.com", invite=code)
            self.assertEqual(res.status_code, 201)
            self.assertFalse(res.json()["verification_sent"])
            self.assertIn("administrator", res.json()["message"])
            res = client.post("/api/auth/resend-verification", headers=self.headers(client))
            self.assertEqual(res.status_code, 200)
            self.assertFalse(res.json()["sent"])

    def test_login_logout_and_rate_limit(self):
        admin = self.admin_client("owner@example.com")
        client = self.client()
        self.assertEqual(self.login(client, "owner@example.com", "wrong-password-1").status_code, 401)
        res = self.login(client, "OWNER@example.com")
        self.assertEqual(res.status_code, 200, res.text)
        self.assertTrue(res.json()["authenticated"])
        self.assertEqual(client.get("/api/profiles").status_code, 200)
        res = client.post("/api/auth/logout", headers={"X-CSRF-Token": self.csrf(client)})
        self.assertEqual(res.status_code, 200)
        self.assertEqual(client.get("/api/profiles").status_code, 401)
        self.assertEqual(self.login(client, "nobody@example.com").status_code, 401)
        limited = self.client()
        for _ in range(10):
            self.assertEqual(self.login(limited, "owner@example.com", "wrong-password-1").status_code, 401)
        res = self.login(limited, "owner@example.com", "wrong-password-1")
        self.assertEqual(res.status_code, 429)
        self.assertTrue(res.headers.get("retry-after"))
        # other signed-in sessions (the owner's) are unaffected
        self.assertEqual(admin.get("/api/profiles").status_code, 200)

    def test_csrf_header_is_required_for_unsafe_calls(self):
        admin = self.admin_client()
        self.assertEqual(admin.put("/api/workspaces", json=[_workspace()]).status_code, 403)
        res = admin.put("/api/workspaces", json=[_workspace()], headers=self.headers(admin))
        self.assertEqual(res.status_code, 200)
        bad = admin.delete("/api/workspaces", headers={"X-CSRF-Token": "nope"})
        self.assertEqual(bad.status_code, 403)
        self.assertEqual(admin.delete("/api/workspaces", headers=self.headers(admin)).status_code, 200)

    def test_password_reset_and_change_password(self):
        admin = self.admin_client("owner@example.com")
        code = self.invite(admin, "user@example.com")
        client = self.client()
        self.signup(client, "user@example.com", invite=code)
        self.verify_latest(client)
        reset_client = self.client()
        res = reset_client.post("/api/auth/request-reset", json={"email": "user@example.com"})
        self.assertEqual(res.status_code, 200)
        self.assertIn("If that email", res.json()["message"])
        self.assertEqual(len(self.outbox), 2)
        self.assertIn("Reset", self.outbox[-1]["subject"])
        token = _token_from(self.outbox[-1]["body"])
        self.assertEqual(
            reset_client.post("/api/auth/reset", json={"token": token, "new_password": "tiny"}).status_code, 400)
        res = reset_client.post("/api/auth/reset", json={"token": token, "new_password": "new-password-123"})
        self.assertEqual(res.status_code, 200, res.text)
        self.assertEqual(res.json()["user"]["email"], "user@example.com")
        self.assertEqual(res.json()["user"]["subscription_status"], "none")
        # the old session was signed out; the new one works
        self.assertEqual(client.get("/api/profiles").status_code, 401)
        self.assertEqual(reset_client.get("/api/profiles").status_code, 200)
        self.assertEqual(self.client().post("/api/auth/reset",
                                            json={"token": token, "new_password": "another-password"}).status_code, 400)
        # logged-in password change keeps this session, checks the current password
        bad = reset_client.post("/api/auth/change-password",
                                json={"current_password": "wrong-password", "new_password": "third-password-1"},
                                headers=self.headers(reset_client))
        self.assertEqual(bad.status_code, 400)
        ok = reset_client.post("/api/auth/change-password",
                               json={"current_password": "new-password-123", "new_password": "third-password-1"},
                               headers=self.headers(reset_client))
        self.assertEqual(ok.status_code, 200)
        self.assertEqual(reset_client.get("/api/profiles").status_code, 200)
        self.assertEqual(self.login(self.client(), "user@example.com", "third-password-1").status_code, 200)
        self.assertEqual(self.login(self.client(), "user@example.com", "new-password-123").status_code, 401)

    def test_account_delete_requires_password_and_the_last_admin_is_kept(self):
        admin = self.admin_client("owner@example.com")
        res = admin.post("/api/account/delete", json={"password": "wrong-password"}, headers=self.headers(admin))
        self.assertEqual(res.status_code, 400)
        res = admin.post("/api/account/delete", json={"password": PASSWORD}, headers=self.headers(admin))
        self.assertEqual(res.status_code, 400)      # last administrator
        admin.put("/api/workspaces", json=[_workspace()], headers=self.headers(admin))
        member = self.member(admin, "member@example.com")
        member.put("/api/workspaces", json=[_workspace()], headers=self.headers(member))
        uid = member.get("/api/auth/session").json()["user"]["id"]
        res = member.post("/api/account/delete", json={"password": PASSWORD}, headers=self.headers(member))
        self.assertEqual(res.status_code, 200)
        self.assertIsNone(accounts.get_user(uid))
        self.assertEqual(workspaces_store.load(str(uid)), [])
        self.assertEqual(member.get("/api/profiles").status_code, 401)


class SecurityTests(HostedCase):
    def test_hosts_pages_and_health(self):
        anon = self.client()
        self.assertEqual(anon.get("/healthz").status_code, 200)
        self.assertNotIn("data_dir", anon.get("/healthz").json())
        self.assertEqual(anon.get("/", follow_redirects=False).status_code, 200)
        self.assertEqual(anon.get("/api/profiles").status_code, 401)
        page = anon.get("/usc/4/section/1", follow_redirects=False)
        self.assertEqual(page.status_code, 302)
        self.assertEqual(page.headers["location"], "/")
        self.assertEqual(anon.get("/openapi.json").status_code, 401)
        admin = self.admin_client()
        self.assertNotEqual(admin.get("/usc/4/section/1", follow_redirects=False).status_code, 302)
        self.assertEqual(admin.get("/openapi.json").status_code, 200)

    def test_wrong_host_is_still_refused(self):
        client = TestClient(app, base_url="https://evil.example.net")
        self.assertEqual(client.get("/healthz").status_code, 400)

    def test_security_headers_on_refusals(self):
        anon = self.client()
        res = anon.get("/api/profiles")
        self.assertEqual(res.status_code, 401)
        self.assertIn("Content-Security-Policy", res.headers)
        self.assertEqual(res.headers["X-Content-Type-Options"], "nosniff")
        self.assertEqual(res.headers["X-Frame-Options"], "DENY")

    def test_hsts_sent_in_hosted_https_only(self):
        anon = self.client()
        hsts = anon.get("/healthz").headers.get("strict-transport-security")
        self.assertEqual(hsts, "max-age=31536000; includeSubDomains")
        # The same app over http (e.g. a direct loopback probe) never sends it.
        plain = TestClient(app, base_url="http://127.0.0.1:8000")
        self.assertNotIn("strict-transport-security", plain.get("/healthz").headers)

    def test_cross_origin_post_is_refused_before_auth(self):
        admin = self.admin_client()
        res = admin.post("/api/workspaces", json=[_workspace()],
                         headers={"Origin": "https://evil.example.net", "X-CSRF-Token": self.csrf(admin)})
        self.assertEqual(res.status_code, 403)
        self.assertIn("Cross-origin", res.json()["detail"])

    def test_non_admin_cannot_reach_admin_routes_or_manage_global_data(self):
        admin = self.admin_client()
        member = self.member(admin)
        self.assertEqual(member.get("/api/admin/users").status_code, 403)
        self.assertEqual(member.get("/api/settings/env").status_code, 403)
        self.assertEqual(member.get("/api/integrity").status_code, 403)
        self.assertEqual(member.get("/openapi.json").status_code, 403)
        self.assertEqual(member.post("/api/library/download", json={"title": 29},
                                     headers=self.headers(member)).status_code, 403)
        self.assertEqual(member.post("/api/sources/selection/apply", json={"selection": {}},
                                     headers=self.headers(member)).status_code, 403)
        # admin keeps these
        self.assertEqual(admin.get("/api/admin/users").status_code, 200)
        self.assertEqual(admin.get("/api/settings/env").status_code, 200)
        res = admin.post("/api/settings/env", json={"news_sync": False}, headers=self.headers(admin))
        self.assertEqual(res.status_code, 403)      # env comes from the deployment, not the UI
        self.assertIn("environment", res.json()["detail"].lower())

    def test_admin_can_manage_library_jobs(self):
        admin = self.admin_client()
        queue = library.Queue()
        queue._ensure_worker = lambda: None
        with mock.patch.object(build, "fetch_json", fake_titles.fake_fetch_json), \
                mock.patch.object(library, "queue", queue):
            library._structures.clear()
            res = admin.post("/api/library/download", json={"title": 29}, headers=self.headers(admin))
        self.assertEqual(res.status_code, 200, res.text)

    def test_standalone_usc_page_requires_session(self):
        anon = self.client()
        res = anon.get("/usc/4/section/1", follow_redirects=False)
        self.assertEqual(res.status_code, 302)


class LegalTests(HostedCase):
    def test_legal_routes_are_public_and_serve_the_operator_markdown(self):
        terms = self.tmp / "legal-terms.md"
        terms.write_text("# Terms\n\nOperator text.", encoding="utf-8")
        os.environ["TERMS_PATH"] = str(terms)
        client = self.client()
        res = client.get("/api/legal/terms")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json(), {"markdown": "# Terms\n\nOperator text."})
        self.assertEqual(client.get("/api/legal/privacy").status_code, 404)   # unset -> nothing
        snap = client.get("/api/auth/session").json()
        self.assertEqual(snap["billing"]["legal"], {"terms": True, "privacy": False})

    def test_signup_requires_terms_acceptance_when_configured_and_records_it(self):
        terms = self.tmp / "legal-terms.md"
        terms.write_text("# Terms", encoding="utf-8")
        os.environ["TERMS_PATH"] = str(terms)
        client = self.client()
        refused = client.post("/api/auth/signup", json={"email": "terms@example.com", "password": PASSWORD})
        self.assertEqual(refused.status_code, 400)
        self.assertIn("terms", refused.json()["detail"].lower())
        ok = client.post("/api/auth/signup", json={"email": "terms@example.com", "password": PASSWORD,
                                                   "accept_terms": True})
        self.assertEqual(ok.status_code, 201, ok.text)
        user = accounts.get_user(accounts.user_by_email("terms@example.com")["id"])
        self.assertTrue(user["accepted_terms_at"])

    def test_signup_without_a_terms_file_needs_no_acceptance(self):
        client = self.client()
        ok = self.signup(client, "noterms@example.com")
        self.assertEqual(ok.status_code, 201, ok.text)
        user = accounts.get_user(accounts.user_by_email("noterms@example.com")["id"])
        self.assertEqual(user["accepted_terms_at"], "")


class DoctorTests(HermeticTestCase):
    def test_doctor_flags_missing_and_present_config_without_printing_values(self):
        buf = io.StringIO()
        with redirect_stdout(buf):
            code = accounts.main(["doctor"])
        self.assertEqual(code, 1)
        self.assertEqual(buf.getvalue().count("[ok]"), 0)
        terms = self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, terms, True)
        (terms / "terms.md").write_text("# Terms", encoding="utf-8")
        os.environ["SMTP_HOST"] = "smtp.example.test"
        os.environ["STRIPE_SECRET_KEY"] = "test-stripe-secret-value"
        os.environ["STRIPE_PRICE_ID"] = "price_test"
        os.environ["STRIPE_WEBHOOK_SECRET"] = "test-webhook-secret-value"
        os.environ["TERMS_PATH"] = str(terms / "terms.md")
        os.environ["PRIVACY_PATH"] = str(terms / "terms.md")
        os.environ["BACKUP_AGE_RECIPIENT"] = "age1test-recipient"
        os.environ["BACKUP_RCLONE_REMOTE"] = "b2:test-remote"
        os.environ["ALERT_WEBHOOK_URL"] = "https://hooks.test/hook"
        os.environ["HEARTBEAT_URL"] = "https://hb.test/ping"
        from cryptography.fernet import Fernet
        os.environ["BYOK_ENCRYPTION_KEY"] = Fernet.generate_key().decode()
        buf = io.StringIO()
        with redirect_stdout(buf):
            code = accounts.main(["doctor"])
        self.assertEqual(code, 0)
        out = buf.getvalue()
        self.assertEqual(out.count("[ok]"), 9)
        for value in ("test-stripe-secret-value", "test-webhook-secret-value", "b2:test-remote"):
            self.assertNotIn(value, out)


class AdminTests(HostedCase):
    def test_subscribers_list_and_patch(self):
        admin = self.admin_client()
        member = self.member(admin, "member@example.com")
        uid = member.get("/api/auth/session").json()["user"]["id"]
        res = admin.get("/api/admin/users")
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["count"], 2)
        row = next(u for u in data["users"] if u["id"] == uid)
        self.assertEqual(row["email"], "member@example.com")
        self.assertFalse(row["comp_access"])
        self.assertIn("usage", row)
        # patch: comp access, then disable (which kills the session)
        res = admin.patch(f"/api/admin/users/{uid}", json={"comp_access": True}, headers=self.headers(admin))
        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.json()["user"]["comp_access"])
        res = admin.patch(f"/api/admin/users/{uid}", json={"status": "disabled"}, headers=self.headers(admin))
        self.assertEqual(res.status_code, 200)
        self.assertEqual(member.get("/api/profiles").status_code, 401)
        self.assertEqual(self.login(member, "member@example.com").status_code, 403)
        res = admin.patch(f"/api/admin/users/{uid}", json={"status": "active"}, headers=self.headers(admin))
        self.assertEqual(res.status_code, 200)
        self.assertEqual(self.login(member, "member@example.com").status_code, 200)
        # bad field values and self-protection
        self.assertEqual(admin.patch(f"/api/admin/users/{uid}", json={"role": "root"},
                                     headers=self.headers(admin)).status_code, 422)
        admin_id = admin.get("/api/auth/session").json()["user"]["id"]
        self.assertEqual(admin.patch(f"/api/admin/users/{admin_id}", json={"role": "subscriber"},
                                     headers=self.headers(admin)).status_code, 400)
        self.assertEqual(admin.patch(f"/api/admin/users/{admin_id}", json={"status": "disabled"},
                                     headers=self.headers(admin)).status_code, 400)
        self.assertEqual(admin.patch("/api/admin/users/9999", json={"comp_access": True},
                                     headers=self.headers(admin)).status_code, 404)

    def test_invites_create_list_revoke(self):
        admin = self.admin_client()
        res = admin.post("/api/admin/invites", json={"email": "new@example.com", "note": "pilot", "days": 7},
                         headers=self.headers(admin))
        self.assertEqual(res.status_code, 201)
        code = res.json()["code"]
        invite_id = res.json()["invite"]["id"]
        self.assertTrue(code.startswith("fw_"))
        self.assertNotIn(code, json.dumps(admin.get("/api/admin/invites").json()))   # stored hashed
        listing = admin.get("/api/admin/invites").json()["invites"]
        self.assertEqual(len(listing), 1)
        self.assertEqual(listing[0]["note"], "pilot")
        self.assertFalse(listing[0]["revoked"])
        self.assertEqual(admin.delete(f"/api/admin/invites/{invite_id}",
                                      headers=self.headers(admin)).status_code, 200)
        listing = admin.get("/api/admin/invites").json()["invites"]
        self.assertTrue(listing[0]["revoked"])
        self.assertEqual(self.signup(self.client(), "new@example.com", invite=code).status_code, 400)
        self.assertEqual(admin.delete("/api/admin/invites/nope", headers=self.headers(admin)).status_code, 404)
        self.assertEqual(admin.post("/api/admin/invites", json={"email": "bad"},
                                    headers=self.headers(admin)).status_code, 422)

    def test_admin_cli(self):
        env = mock.patch.dict(os.environ, {})
        env.start()
        self.addCleanup(env.stop)
        out = io.StringIO()
        with mock.patch.object(sys, "stdin", io.StringIO("cli-password-123\n")), \
                mock.patch("sys.stdout", out):
            self.assertEqual(accounts.main(["create-admin", "cli@example.com", "--password-stdin"]), 0)
        user = accounts.user_by_email("cli@example.com")
        self.assertIsNotNone(user)
        self.assertEqual(user["role"], "admin")
        self.assertTrue(user["email_verified"])
        self.assertTrue(accounts.verify_password("cli-password-123", user["password_hash"]))
        out = io.StringIO()
        with mock.patch("sys.stdout", out):
            self.assertEqual(accounts.main(["list"]), 0)
            self.assertEqual(accounts.main(["disable", "cli@example.com"]), 0)
            self.assertEqual(accounts.main(["enable", "cli@example.com"]), 0)
        self.assertIn("cli@example.com", out.getvalue())
        self.assertEqual(accounts.main(["verify", "nobody@example.com"]), 1)
        inv_out = io.StringIO()
        with mock.patch("sys.stdout", inv_out):
            self.assertEqual(accounts.main(["create-invite", "--email", "inv@example.com"]), 0)
        code = inv_out.getvalue().splitlines()[0]
        self.assertIsNotNone(accounts.check_invite(code, "inv@example.com"))


class TenancyTests(HostedCase):
    def test_workspaces_are_isolated_per_account(self):
        admin = self.admin_client()
        alice = self.member(admin, "alice@example.com")
        bob = self.member(admin, "bob@example.com")
        res = alice.put("/api/workspaces", json=[_workspace("proj_a", "Alice")], headers=self.headers(alice))
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["count"], 1)
        res = bob.put("/api/workspaces", json=[_workspace("proj_b", "Bob")], headers=self.headers(bob))
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["count"], 1)
        a_list = alice.get("/api/workspaces").json()
        b_list = bob.get("/api/workspaces").json()
        self.assertEqual([w["id"] for w in a_list["workspaces"]], ["proj_a"])
        self.assertEqual([w["id"] for w in b_list["workspaces"]], ["proj_b"])
        self.assertEqual((a_list["count"], b_list["count"]), (1, 1))

    def test_cross_account_workspace_id_cannot_be_hijacked_or_deleted(self):
        admin = self.admin_client()
        alice = self.member(admin, "alice@example.com")
        bob = self.member(admin, "bob@example.com")
        alice.put("/api/workspaces", json=[_workspace("shared_id", "Alice original")], headers=self.headers(alice))
        # Bob tries to overwrite Alice's workspace id with a newer timestamp
        res = bob.put("/api/workspaces", json=[_workspace("shared_id", "Bob hijack", "2099-01-01T00:00:00Z")],
                      headers=self.headers(bob))
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["saved"], 0)
        self.assertEqual(res.json()["count"], 0)
        # Bob tries to tombstone Alice's workspace
        bob.put("/api/workspaces", json={"items": [], "deleted": ["shared_id"]}, headers=self.headers(bob))
        self.assertEqual(alice.get("/api/workspaces").json()["workspaces"][0]["name"], "Alice original")
        # Bob clearing his own workspaces leaves Alice's alone
        bob.delete("/api/workspaces", headers=self.headers(bob))
        self.assertEqual(len(alice.get("/api/workspaces").json()["workspaces"]), 1)
        # Bob cannot delete Alice's workspace through the merge API
        bob.put("/api/workspaces", json={"items": [], "deleted": ["shared_id"]}, headers=self.headers(bob))
        self.assertEqual(alice.get("/api/workspaces").json()["workspaces"][0]["name"], "Alice original")

    def test_workspace_store_scopes_by_owner(self):
        workspaces_store.merge([_workspace("w1")], user_id="1")
        workspaces_store.merge([_workspace("w2")], user_id="2")
        self.assertEqual([w["id"] for w in workspaces_store.load("1")], ["w1"])
        self.assertEqual([w["id"] for w in workspaces_store.load("2")], ["w2"])
        self.assertEqual(workspaces_store.count("1"), 1)
        workspaces_store.clear("1")
        self.assertEqual(workspaces_store.load("1"), [])
        self.assertEqual(workspaces_store.count("2"), 1)

    def test_migration_v2_rows_become_local_owner(self):
        path = self.tmp / "workspaces.sqlite3"
        with closing(sqlite3.connect(path)) as con:
            con.execute("CREATE TABLE workspaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL "
                        "DEFAULT '', tags TEXT NOT NULL DEFAULT '[]', cases TEXT NOT NULL DEFAULT '[]', projects "
                        "TEXT NOT NULL DEFAULT '[]', tab_groups TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL "
                        "DEFAULT '', updated_at TEXT NOT NULL DEFAULT '')")
            con.execute("CREATE TABLE sections (workspace_id TEXT NOT NULL, tier TEXT NOT NULL DEFAULT '', title "
                        "INTEGER NOT NULL, id TEXT NOT NULL, label TEXT NOT NULL DEFAULT '', heading TEXT NOT NULL "
                        "DEFAULT '', part TEXT NOT NULL DEFAULT '', jurisdiction TEXT NOT NULL DEFAULT '', pinned_at "
                        "TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', edition TEXT NOT NULL DEFAULT '', "
                        "fetched_at TEXT NOT NULL DEFAULT '', source_status TEXT NOT NULL DEFAULT '', ecfr_url TEXT "
                        "NOT NULL DEFAULT '', PRIMARY KEY (workspace_id, tier, title, id))")
            con.execute("CREATE TABLE clips (id TEXT NOT NULL, workspace_id TEXT NOT NULL, tier TEXT NOT NULL "
                        "DEFAULT '', title INTEGER NOT NULL, section_id TEXT NOT NULL, urri TEXT NOT NULL DEFAULT '', "
                        "cite TEXT NOT NULL DEFAULT '', excerpt TEXT NOT NULL DEFAULT '', footnotes TEXT NOT NULL "
                        "DEFAULT '[]', edition TEXT NOT NULL DEFAULT '', fetched_at TEXT NOT NULL DEFAULT '', "
                        "source_url TEXT NOT NULL DEFAULT '', clipped_at TEXT NOT NULL DEFAULT '', PRIMARY KEY "
                        "(workspace_id, id))")
            con.execute("CREATE TABLE tombstones (id TEXT PRIMARY KEY, deleted_at TEXT NOT NULL DEFAULT '')")
            con.execute("INSERT INTO workspaces (id, name, updated_at) VALUES ('old', 'Old workspace', "
                        "'2026-01-01T00:00:00Z')")
            con.execute("PRAGMA user_version = 2")
            con.commit()
        self.assertEqual(migrate.read_version(path), 2)
        rows = migrate.migrate_all()
        self.assertEqual(rows[0]["state"], "migrated")
        self.assertEqual(migrate.read_version(path), migrate.latest("workspaces"))
        loaded = workspaces_store.load("local")
        self.assertEqual([w["id"] for w in loaded], ["old"])
        self.assertEqual(workspaces_store.load("1"), [])


class BillingTests(HostedCase):
    def setUp(self):
        super().setUp()
        os.environ["STRIPE_SECRET_KEY"] = "test-secret-key-for-mock"
        os.environ["STRIPE_PRICE_ID"] = "price_test_123"
        os.environ["STRIPE_WEBHOOK_SECRET"] = "whsec_test_secret_456"

    def _stripe(self, handler):
        transport = httpx.MockTransport(handler)
        return mock.patch.object(billing, "_client", lambda: httpx.Client(transport=transport))

    def _verified_member(self, admin: TestClient, email: str = "buyer@example.com") -> tuple[TestClient, int]:
        client = self.client()
        res = self.signup(client, email)          # billing enabled: open sign-up
        self.assertEqual(res.status_code, 201, res.text)
        self.verify_latest(client)
        return client, int(res.json()["user"]["id"])

    def _send_webhook(self, event: dict, secret: str | None = None):
        raw = json.dumps(event).encode("utf-8")
        ts = str(int(time.time()))
        sig = hmac.new((secret or os.environ["STRIPE_WEBHOOK_SECRET"]).encode("utf-8"),
                       f"{ts}.".encode("utf-8") + raw, hashlib.sha256).hexdigest()
        client = self.client()
        return client.post("/api/billing/webhook", content=raw,
                           headers={"stripe-signature": f"t={ts},v1={sig}", "content-type": "application/json"})

    def test_open_signup_and_subscription_gate(self):
        self.admin_client("owner@example.com")
        buyer, uid = self._verified_member(self.admin_client("second@example.com"))
        session = buyer.get("/api/auth/session").json()
        self.assertFalse(session["billing"]["invite_required"])
        self.assertTrue(session["billing"]["billing_enabled"])
        self.assertEqual(session["entitlement"]["code"], "subscription_required")
        blocked = buyer.get("/api/profiles")
        self.assertEqual(blocked.status_code, 402)
        self.assertEqual(blocked.json()["code"], "subscription_required")
        status = buyer.get("/api/billing/status")
        self.assertEqual(status.status_code, 200)
        self.assertFalse(status.json()["entitlement"]["entitled"])
        self.assertEqual(status.json()["usage"]["cap"], config.hosted_monthly_token_cap())

    def test_checkout_and_portal_requests(self):
        self.admin_client("owner@example.com")
        buyer, uid = self._verified_member(self.admin_client("second@example.com"))
        os.environ["HOSTED_TRIAL_DAYS"] = "3"
        captured: list[httpx.Request] = []

        def handler(request: httpx.Request) -> httpx.Response:
            captured.append(request)
            if request.url.path.endswith("/checkout/sessions"):
                return httpx.Response(200, json={"id": "cs_test_1", "url": "https://checkout.stripe.test/cs_test_1"})
            if request.url.path.endswith("/billing_portal/sessions"):
                return httpx.Response(200, json={"url": "https://billing.stripe.test/portal"})
            return httpx.Response(404, json={"error": {"message": "nope"}})

        with self._stripe(handler):
            res = buyer.post("/api/billing/checkout", headers=self.headers(buyer))
            self.assertEqual(res.status_code, 200, res.text)
            self.assertEqual(res.json()["url"], "https://checkout.stripe.test/cs_test_1")
            req = captured[-1]
            self.assertEqual(req.url.path, "/v1/checkout/sessions")
            self.assertEqual(req.method, "POST")
            self.assertIn("Basic", req.headers.get("authorization", ""))
            form = parse_qs(req.content.decode("utf-8"))
            self.assertEqual(form["mode"], ["subscription"])
            self.assertEqual(form["line_items[0][price]"], ["price_test_123"])
            self.assertEqual(form["line_items[0][quantity]"], ["1"])
            self.assertEqual(form["customer_email"], ["buyer@example.com"])
            self.assertEqual(form["metadata[user_id]"], [str(uid)])
            self.assertEqual(form["subscription_data[metadata][user_id]"], [str(uid)])
            self.assertEqual(form["subscription_data[trial_period_days]"], ["3"])
            self.assertEqual(form["success_url"], [f"{HOST}/#/account?checkout=success"])
            # portal needs a Stripe customer id first
            self.assertEqual(buyer.post("/api/billing/portal", headers=self.headers(buyer)).status_code, 400)
            accounts.update_user(uid, stripe_customer_id="cus_test_1")
            res = buyer.post("/api/billing/portal", headers=self.headers(buyer))
            self.assertEqual(res.status_code, 200, res.text)
            self.assertEqual(res.json()["url"], "https://billing.stripe.test/portal")
            form = parse_qs(captured[-1].content.decode("utf-8"))
            self.assertEqual(form["customer"], ["cus_test_1"])
            self.assertEqual(form["return_url"], [f"{HOST}/#/account"])

    def test_billing_errors_and_unconfigured(self):
        self.admin_client("owner@example.com")
        buyer, uid = self._verified_member(self.admin_client("second@example.com"))

        def fail(request: httpx.Request) -> httpx.Response:
            return httpx.Response(400, json={"error": {"message": "No such price"}})

        with self._stripe(fail):
            res = buyer.post("/api/billing/checkout", headers=self.headers(buyer))
        self.assertEqual(res.status_code, 502)
        self.assertIn("No such price", res.json()["detail"])
        self.assertNotIn("test-secret-key", res.text)
        # unconfigured billing
        os.environ.pop("STRIPE_SECRET_KEY")
        res = buyer.post("/api/billing/checkout", headers=self.headers(buyer))
        self.assertEqual(res.status_code, 400)
        self.assertIn("not configured", res.json()["detail"])
        self.assertFalse(buyer.get("/api/billing/status").json()["billing"]["billing_enabled"])

    def test_webhook_drives_entitlement(self):
        owner = self.admin_client("owner@example.com")
        buyer, uid = self._verified_member(self.admin_client("second@example.com"))
        self.assertEqual(buyer.get("/api/profiles").status_code, 402)

        checkout = {"id": "evt_checkout", "type": "checkout.session.completed",
                    "data": {"object": {"customer": "cus_123", "subscription": "sub_123",
                                        "client_reference_id": str(uid), "metadata": {"user_id": str(uid)}}}}
        res = self._send_webhook(checkout)
        self.assertEqual(res.status_code, 200, res.text)
        self.assertEqual(res.json()["outcome"], "checkout_completed")
        user = accounts.get_user(uid)
        self.assertEqual((user["stripe_customer_id"], user["stripe_subscription_id"]), ("cus_123", "sub_123"))
        self.assertEqual(self._send_webhook(checkout).json().get("duplicate"), True)
        self.assertEqual(buyer.get("/api/profiles").status_code, 402)        # no subscription status yet

        active = {"id": "evt_sub_active", "type": "customer.subscription.updated",
                  "data": {"object": {"id": "sub_123", "customer": "cus_123", "status": "active",
                                      "current_period_end": 1900000000, "metadata": {"user_id": str(uid)}}}}
        self.assertEqual(self._send_webhook(active).status_code, 200)
        user = accounts.get_user(uid)
        self.assertEqual(user["subscription_status"], "active")
        self.assertTrue(user["subscription_current_period_end"].startswith("2030-"))
        self.assertEqual(buyer.get("/api/profiles").status_code, 200)
        self.assertTrue(buyer.get("/api/billing/status").json()["entitlement"]["entitled"])
        # trial status is also entitled
        trialing = {**active, "id": "evt_sub_trij", "data": {"object": {**active["data"]["object"], "status": "trialing"}}}
        self._send_webhook(trialing)
        self.assertEqual(buyer.get("/api/profiles").status_code, 200)
        self.assertTrue(buyer.get("/api/auth/session").json()["usage"]["total_tokens"] == 0)
        # payment failure downgrades to past_due
        failed = {"id": "evt_fail", "type": "invoice.payment_failed",
                  "data": {"object": {"customer": "cus_123"}}}
        self._send_webhook(failed)
        self.assertEqual(accounts.get_user(uid)["subscription_status"], "past_due")
        self.assertEqual(buyer.get("/api/profiles").status_code, 402)
        # cancel blocks
        canceled = {**active, "id": "evt_cancel", "type": "customer.subscription.deleted",
                    "data": {"object": {**active["data"]["object"], "status": "canceled"}}}
        self._send_webhook(canceled)
        self.assertEqual(accounts.get_user(uid)["subscription_status"], "canceled")
        self.assertEqual(buyer.get("/api/profiles").status_code, 402)
        # comp access from an admin restores access without Stripe
        res = owner.patch(f"/api/admin/users/{uid}", json={"comp_access": True}, headers=self.headers(owner))
        self.assertEqual(res.status_code, 200)
        self.assertEqual(buyer.get("/api/profiles").status_code, 200)

    def test_out_of_order_events_never_move_state_backwards(self):
        self.admin_client("owner@example.com")
        buyer, uid = self._verified_member(self.admin_client("second@example.com"), "buyer@example.com")
        now = int(time.time())
        obj = {"id": "sub_o", "customer": "cus_o", "metadata": {"user_id": str(uid)}}
        created = {"id": "evt_new_created", "type": "customer.subscription.updated", "created": now,
                   "data": {"object": {**obj, "status": "active", "current_period_end": now + 1000}}}
        self._send_webhook(created)
        self.assertEqual(accounts.get_user(uid)["subscription_status"], "active")
        # a NEWER cancel lands
        canceled = {"id": "evt_new_cancel", "type": "customer.subscription.deleted", "created": now + 100,
                    "data": {"object": {**obj, "status": "canceled"}}}
        self._send_webhook(canceled)
        self.assertEqual(accounts.get_user(uid)["subscription_status"], "canceled")
        self.assertEqual(buyer.get("/api/profiles").status_code, 402)
        # an OLDER active event delivered late must not resurrect the subscription
        stale = {"id": "evt_stale_active", "type": "customer.subscription.updated", "created": now + 1,
                 "data": {"object": {**obj, "status": "active", "current_period_end": now + 1000}}}
        res = self._send_webhook(stale)
        self.assertEqual(res.json()["outcome"], "stale")
        self.assertEqual(accounts.get_user(uid)["subscription_status"], "canceled")
        self.assertEqual(buyer.get("/api/profiles").status_code, 402)
        # a NEWER active event still applies
        newer = {**stale, "id": "evt_newer_active", "created": now + 200}
        self._send_webhook(newer)
        self.assertEqual(accounts.get_user(uid)["subscription_status"], "active")
        self.assertEqual(buyer.get("/api/profiles").status_code, 200)

    def test_deleting_a_subscriber_cancels_stripe_first(self):
        self.admin_client("owner@example.com")
        buyer, uid = self._verified_member(self.admin_client("second@example.com"), "buyer@example.com")
        accounts.update_user(uid, stripe_subscription_id="sub_x", subscription_status="active",
                             stripe_customer_id="cus_x")
        cancelled: list[str] = []
        with mock.patch.object(billing, "cancel_subscription",
                               side_effect=lambda sub: cancelled.append(sub) or {"id": sub}):
            res = buyer.post("/api/account/delete", json={"password": PASSWORD},
                             headers=self.headers(buyer))
        self.assertEqual(res.status_code, 200, res.text)
        self.assertEqual(cancelled, ["sub_x"])
        self.assertIsNone(accounts.get_user(uid))
        # When Stripe cannot cancel, nothing is deleted (no billable orphan, retry possible).
        buyer2, uid2 = self._verified_member(self.admin_client("third@example.com"), "buyer2@example.com")
        accounts.update_user(uid2, stripe_subscription_id="sub_y", subscription_status="active",
                             stripe_customer_id="cus_y")
        with mock.patch.object(billing, "cancel_subscription",
                               side_effect=billing.StripeError("Stripe refused the request")):
            res = buyer2.post("/api/account/delete", json={"password": PASSWORD},
                              headers=self.headers(buyer2))
        self.assertEqual(res.status_code, 502)
        self.assertIsNotNone(accounts.get_user(uid2))

    def test_webhook_signature_and_configuration(self):
        event = {"id": "evt_x", "type": "ping", "data": {"object": {}}}
        raw = json.dumps(event).encode("utf-8")
        ts = str(int(time.time()))
        good = hmac.new(os.environ["STRIPE_WEBHOOK_SECRET"].encode("utf-8"),
                        f"{ts}.".encode("utf-8") + raw, hashlib.sha256).hexdigest()
        self.assertTrue(billing.verify_signature(raw, f"t={ts},v1={good}", os.environ["STRIPE_WEBHOOK_SECRET"]))
        self.assertFalse(billing.verify_signature(raw, f"t={ts},v1=deadbeef", os.environ["STRIPE_WEBHOOK_SECRET"]))
        old_ts = str(int(time.time()) - 3600)
        old = hmac.new(os.environ["STRIPE_WEBHOOK_SECRET"].encode("utf-8"),
                       f"{old_ts}.".encode("utf-8") + raw, hashlib.sha256).hexdigest()
        self.assertFalse(billing.verify_signature(raw, f"t={old_ts},v1={old}", os.environ["STRIPE_WEBHOOK_SECRET"]))
        self.assertFalse(billing.verify_signature(raw, "garbage", os.environ["STRIPE_WEBHOOK_SECRET"]))
        client = self.client()
        self.assertEqual(client.post("/api/billing/webhook", content=raw,
                                     headers={"stripe-signature": f"t={ts},v1=deadbeef", "content-type": "application/json"}).status_code, 400)
        self.assertEqual(client.post("/api/billing/webhook", content=b"not json",
                                     headers={"stripe-signature": f"t={ts},v1={good}", "content-type": "application/json"}).status_code, 400)
        os.environ.pop("STRIPE_WEBHOOK_SECRET")
        self.assertEqual(client.post("/api/billing/webhook", content=raw,
                                     headers={"stripe-signature": f"t={ts},v1={good}", "content-type": "application/json"}).status_code, 400)

    def test_trial_grants_access_and_checkout_has_no_trial(self):
        os.environ["HOSTED_TRIAL_DAYS"] = "7"
        self.admin_client("owner@example.com")
        buyer, uid = self._verified_member(self.admin_client("second@example.com"))
        session = buyer.get("/api/auth/session").json()
        self.assertTrue(session["entitlement"]["entitled"])
        self.assertTrue(session["user"]["trial_ends_at"])
        self.assertEqual(buyer.get("/api/profiles").status_code, 200)
        # an existing trial user's checkout does not request another trial
        captured: list[httpx.Request] = []

        def handler(request: httpx.Request) -> httpx.Response:
            captured.append(request)
            return httpx.Response(200, json={"id": "cs_2", "url": "https://checkout.stripe.test/cs_2"})

        with self._stripe(handler):
            self.assertEqual(buyer.post("/api/billing/checkout", headers=self.headers(buyer)).status_code, 200)
        form = parse_qs(captured[-1].content.decode("utf-8"))
        self.assertNotIn("subscription_data[trial_period_days]", form)
        accounts.update_user(uid, trial_ends_at="2000-01-01T00:00:00+00:00")
        self.assertEqual(buyer.get("/api/auth/session").json()["entitlement"]["code"], "subscription_required")


class UsageTests(HostedCase):
    def _install_title(self) -> None:
        with mock.patch.object(build, "fetch_json", fake_titles.fake_fetch_json), \
                mock.patch.object(build, "download_stream", fake_titles.fake_download), \
                mock.patch.object(build, "log", lambda _msg: None), \
                mock.patch.object(library, "ecfr_titles",
                                  lambda refresh=False: fake_titles.fake_fetch_json(None, "/titles.json")["titles"]):
            library._structures.clear()
            build.build(29, force=True)
        store.reset_connections()

    def test_monthly_cap_is_enforced_and_usage_recorded(self):
        self._install_title()
        os.environ["ANTHROPIC_API_KEY"] = "test-key-1234567890"
        os.environ["HOSTED_MONTHLY_TOKEN_CAP"] = "100"
        admin = self.admin_client()
        member = self.member(admin, "member@example.com")
        uid = member.get("/api/auth/session").json()["user"]["id"]
        calls: list[dict] = []

        async def fake_stream(messages, section_id, model, title=None, open_item=None, on_usage=None, owner="local",
                              provider=None, api_key=None, key_source="platform"):
            calls.append({"messages": messages, "model": model})
            if on_usage:
                on_usage(40, 20)
            yield 'data: {"type": "done", "usage": {"input_tokens": 40, "output_tokens": 20}}\n\n'

        body = {"messages": [{"role": "user", "content": "hi"}], "model": "m"}
        with mock.patch.object(chat, "stream_chat", fake_stream):
            res = member.post("/api/29/chat", json=body, headers=self.headers(member))
            self.assertEqual(res.status_code, 200, res.text)
            self.assertIn('"type": "done"', res.text)
            usage = member.get("/api/auth/session").json()["usage"]
            self.assertEqual((usage["input_tokens"], usage["output_tokens"], usage["total_tokens"]), (40, 20, 60))
            self.assertEqual(usage["remaining"], 40)
            self.assertEqual(usage["requests"], 1)
            res = member.post("/api/29/chat", json=body, headers=self.headers(member))
            self.assertEqual(res.status_code, 200)
            usage = member.get("/api/auth/session").json()["usage"]
            self.assertEqual((usage["total_tokens"], usage["remaining"]), (120, 0))
            res = member.post("/api/29/chat", json=body, headers=self.headers(member))
            self.assertEqual(res.status_code, 402)
            self.assertIn("usage limit", res.json()["detail"].lower())
            self.assertEqual(len(calls), 2)
            # the admin's own usage is separate and unmetered by this cap (still recorded)
            res = admin.post("/api/29/chat", json=body, headers=self.headers(admin))
            self.assertEqual(res.status_code, 200)
            admin_usage = admin.get("/api/auth/session").json()["usage"]
            self.assertEqual(admin_usage["total_tokens"], 60)
            self.assertEqual(accounts.usage_for(uid)["total_tokens"], 120)

    def test_unlimited_cap_zero_and_stream_usage_callback(self):
        os.environ["HOSTED_MONTHLY_TOKEN_CAP"] = "0"
        user = accounts.create_user("u@example.com", PASSWORD, email_verified=True)
        accounts.record_usage(int(user["id"]), 5, 7)
        usage = accounts.usage_for(int(user["id"]))
        self.assertIsNone(usage["remaining"])
        self.assertEqual(usage["total_tokens"], 12)

        class _Usage:
            input_tokens = 11
            output_tokens = 4

            def model_dump(self):
                return {"input_tokens": 11, "output_tokens": 4}

        class _Final:
            stop_reason = "end_turn"
            content = []
            usage = _Usage()

        class _Stream:
            async def __aenter__(self):
                return self

            async def __aexit__(self, *exc):
                return False

            def __aiter__(self):
                return self

            async def __anext__(self):
                raise StopAsyncIteration

            async def get_final_message(self):
                return _Final()

        class _Fake:
            class _Messages:
                def stream(self, **kwargs):
                    return _Stream()

            messages = _Messages()

        seen: list[tuple[int, int]] = []

        async def go():
            with mock.patch.object(chat, "client", lambda: _Fake()):
                async for _line in chat.stream_chat(
                    [{"role": "user", "content": "hello"}], None, "m", title=29,
                    on_usage=lambda i, o: seen.append((i, o)),
                ):
                    pass

        import asyncio
        asyncio.run(go())
        self.assertEqual(seen, [(11, 4)])

    def test_chat_route_function_without_session_does_not_meter(self):
        # Local mode has no account attached: the route passes no on_usage callback.
        req = deps.ChatRequest(messages=[deps.ChatMessage(role="user", content="hi")], model="m")
        scope = {"type": "http", "method": "POST", "path": "/api/chat", "headers": [], "state": {}}
        from starlette.requests import Request
        request = Request(scope)
        os.environ["ANTHROPIC_API_KEY"] = "test-key-1234567890"
        captured: dict = {}

        async def fake_stream(messages, section_id, model, title=None, open_item=None, on_usage=None, owner="local",
                              provider=None, api_key=None, key_source="platform"):
            captured["on_usage"] = on_usage
            yield 'data: {"type": "done", "usage": {}}\n\n'

        import asyncio
        with mock.patch.object(chat, "stream_chat", fake_stream):
            async def go():
                response = await chat_routes.post_title_chat(req, request, title=29)
                chunks = [chunk async for chunk in response.body_iterator]
                return response, chunks
            response, chunks = asyncio.run(go())
            self.assertIsNone(captured["on_usage"])
            self.assertEqual(response.status_code, 200)
            self.assertTrue(chunks)


if __name__ == "__main__":
    unittest.main()
