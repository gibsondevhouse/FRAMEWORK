"""Hosted multi-subscriber mode: accounts middleware, session cookies and response shapes.

Enabled only by `FRAMEWORK_HOSTED=1`. In local mode this module is inert and the app keeps
its one-person trust model (`app/security.py`). In hosted mode:

- `LocalTrustMiddleware` still checks `Host` (now including the public host of
  `PUBLIC_BASE_URL`) and refuses cross-origin calls, but no longer asks for the single access
  token. `HostedAuthMiddleware`, mounted inside the security headers, authenticates every
  `/api/` request from the `fw_session` cookie (HTTP-only, SameSite=Lax, Secure on https) and
  attaches the account to `scope["state"]["account"]`.
- State-changing API calls must carry the session's CSRF token in `X-CSRF-Token` (the SPA's
  global fetch wrapper adds it). Login, signup and the Stripe webhook are the only public
  writes, guarded by the same-origin check and (for the webhook) its signature.
- Entitlement (`accounts.entitlement`) gates the API with `402`: a subscriber with an
  unverified email or no active subscription / trial / comp access can only reach the auth,
  billing and account endpoints. Administrators are always entitled.
- Global data and configuration are administrator-only: every unsafe `/api/` request except
  the subscriber's own auth/account/billing/workspaces/chat calls, plus the env editor,
  integrity report, admin endpoints and API docs on GET. Subscribers read the shared corpora.
- The SPA shell (`/`, `/static/*`) and `/healthz` stay public; any other page (the standalone
  U.S.C. page) bounces to `/` without a session, where the app shows the sign-in screen.
"""
from __future__ import annotations

import hmac
import re
import threading
import time
from urllib.parse import unquote

from starlette.datastructures import Headers
from starlette.responses import JSONResponse, Response
from starlette.types import ASGIApp, Receive, Scope, Send

from . import accounts, config

API_PREFIX = "/api/"
UNSAFE_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})

# API routes that work without a session. `session` reports the current cookie (if any);
# `logout` is idempotent; verification/reset links arrive without a session yet; Stripe
# posts the webhook from its own servers (checked by signature, not by cookie).
PUBLIC_API_PATHS = frozenset({
    "/api/auth/session",
    "/api/auth/signup",
    "/api/auth/login",
    "/api/auth/logout",
    "/api/auth/verify",
    "/api/auth/request-reset",
    "/api/auth/reset",
    "/api/billing/webhook",
    "/api/legal/terms",
    "/api/legal/privacy",
})

# FastAPI's interactive docs read from a CDN and show the whole schema; admins only in hosted mode.
API_DOC_PATHS = frozenset({"/openapi.json", "/docs", "/redoc", "/docs/oauth2-redirect"})

# Subscriber-writable unsafe routes: chat (metered), workspaces (per-account data), and the
# on-demand Federal Register document body cache behind the FR reader.
_USER_CHAT = re.compile(r"^/api/(?:chat|[0-9]{1,2}/chat)$")
_FR_BODY = re.compile(r"^/api/fr/document/[^/]+/body$")


def is_admin_path(method: str, path: str) -> bool:
    """True when only an administrator may call this route in hosted mode."""
    if path in API_DOC_PATHS:
        return True
    if path.startswith("/api/settings/") or path == "/api/settings":
        return True
    if path.startswith("/api/integrity"):
        return True
    if path == "/api/admin" or path.startswith("/api/admin/"):
        return True
    if path == "/api/assistant/research-cache":
        return True
    if method.upper() in UNSAFE_METHODS:
        if path.startswith("/api/auth/") or path.startswith("/api/billing/"):
            return False
        if path == "/api/workspaces":
            return False
        if path == "/api/threads" or path.startswith("/api/threads/"):
            return False
        if path == "/api/follows" or path.startswith("/api/follows/") or path == "/api/feed" or path.startswith("/api/feed/"):
            return False
        if path == "/api/account" or path.startswith("/api/account/"):
            return False
        if path == "/api/research" or path.startswith("/api/research/"):
            return False
        if path.startswith("/api/assistant/"):
            return False
        return not (_USER_CHAT.match(path) or _FR_BODY.match(path))
    return False


def _unentitled_allowed(path: str) -> bool:
    """Routes an authenticated but not-yet-entitled account may still use."""
    return (path.startswith("/api/auth/") or path.startswith("/api/billing/")
            or path == "/api/account" or path.startswith("/api/account/")
            or path.startswith("/api/legal/"))


# --- Cookies and request helpers ------------------------------------------------------------

def session_token(headers: Headers) -> str | None:
    raw = headers.get("cookie", "")
    for part in raw.split(";"):
        name, sep, value = part.strip().partition("=")
        if sep and name == accounts.SESSION_COOKIE:
            token = unquote(value.strip())
            return token or None
    return None


def session_cookie_header(token: str) -> str:
    max_age = int(config.hosted_session_days()) * 86400
    cookie = (f"{accounts.SESSION_COOKIE}={token}; Path=/; HttpOnly; SameSite=Lax; "
              f"Max-Age={max_age}")
    return cookie + "; Secure" if config.hosted_cookie_secure() else cookie


def clear_cookie_header() -> str:
    cookie = f"{accounts.SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"
    return cookie + "; Secure" if config.hosted_cookie_secure() else cookie


def current_account(request) -> dict | None:
    """The signed-in account attached by `HostedAuthMiddleware`, or None."""
    account = getattr(request.state, "account", None)
    return account if isinstance(account, dict) else None


def current_session(request) -> dict | None:
    session = getattr(request.state, "session", None)
    return session if isinstance(session, dict) else None


def account_id(request) -> str:
    """Workspace owner key: the account id in hosted mode, `local` otherwise."""
    account = current_account(request)
    return str(account["id"]) if account else "local"


def client_ip(request) -> str:
    client = getattr(request, "client", None)
    return str(getattr(client, "host", "") or "")


def user_agent(request) -> str:
    return str(request.headers.get("user-agent") or "")[:300]


# --- Response shapes ------------------------------------------------------------------------

def public_user(user: dict) -> dict:
    return {
        "id": int(user["id"]),
        "email": str(user["email"]),
        "role": str(user["role"]),
        "status": str(user["status"]),
        "email_verified": bool(user["email_verified"]),
        "comp_access": bool(user["comp_access"]),
        "created_at": str(user.get("created_at") or ""),
        "last_login_at": str(user.get("last_login_at") or ""),
        "subscription_status": str(user.get("subscription_status") or "none"),
        "current_period_end": str(user.get("subscription_current_period_end") or "") or None,
        "trial_ends_at": str(user.get("trial_ends_at") or "") or None,
    }


def billing_payload(user: dict | None) -> dict:
    payload: dict = {
        "billing_enabled": config.stripe_enabled(),
        "invite_required": accounts.invite_required(),
        "mail_configured": config.mail_configured(),
        "trial_days": config.hosted_trial_days(),
        "first_user": accounts.user_count() == 0,
        "legal": _legal_payload(),
    }
    if user is not None:
        payload["portal_available"] = bool(user.get("stripe_customer_id"))
    return payload


def _legal_payload() -> dict:
    """Which operator-supplied legal pages exist (the admin console warns on the missing)."""
    terms = config.legal_path("TERMS_PATH")
    privacy = config.legal_path("PRIVACY_PATH")
    return {
        "terms": terms is not None and terms.is_file(),
        "privacy": privacy is not None and privacy.is_file(),
    }


def session_snapshot(user: dict | None, csrf: str | None) -> dict:
    if user is None:
        return {
            "hosted": True, "authenticated": False, "user": None, "csrf": None,
            "entitlement": None, "usage": None, "billing": billing_payload(None),
        }
    return {
        "hosted": True, "authenticated": True, "user": public_user(user), "csrf": csrf,
        "entitlement": accounts.entitlement(user),
        "usage": accounts.usage_for(int(user["id"])),
        "billing": billing_payload(user),
    }


def local_session_snapshot() -> dict:
    return {"hosted": False, "authenticated": False, "user": None, "csrf": None,
            "entitlement": None, "usage": None, "billing": None}


# --- Rate limiting --------------------------------------------------------------------------

class FailureThrottle:
    """Sliding-window limiter for failed sign-ins and emailed-link requests (single process)."""

    def __init__(self, limit: int, window_seconds: int) -> None:
        self.limit = limit
        self.window = window_seconds
        self._entries: dict[str, list[float]] = {}
        self._lock = threading.Lock()

    def retry_after(self, key: str) -> int:
        now = time.monotonic()
        with self._lock:
            recent = [t for t in self._entries.get(key, []) if now - t < self.window]
            if recent:
                self._entries[key] = recent
            else:
                self._entries.pop(key, None)
            if len(recent) >= self.limit:
                return max(1, int(self.window - (now - recent[0])) + 1)
            return 0

    def fail(self, key: str) -> None:
        now = time.monotonic()
        with self._lock:
            recent = [t for t in self._entries.get(key, []) if now - t < self.window]
            recent.append(now)
            self._entries[key] = recent

    def reset(self, key: str) -> None:
        with self._lock:
            self._entries.pop(key, None)

    def clear(self) -> None:
        with self._lock:
            self._entries.clear()


LOGIN_THROTTLE = FailureThrottle(10, 15 * 60)
SIGNUP_THROTTLE = FailureThrottle(20, 60 * 60)
RESET_THROTTLE = FailureThrottle(5, 60 * 60)


# --- Middleware -----------------------------------------------------------------------------

def _session_from_headers(headers: Headers) -> tuple[dict, dict] | None:
    token = session_token(headers)
    return accounts.session_for_token(token) if token else None


def _csrf_ok(headers: Headers, session: dict) -> bool:
    given = headers.get("x-csrf-token")
    expected = str(session.get("csrf") or "")
    if not given or not expected:
        return False
    return hmac.compare_digest(given.encode("utf-8"), expected.encode("utf-8"))


async def _respond(scope: Scope, receive: Receive, send: Send, status: int, payload: dict) -> None:
    response = JSONResponse(payload, status_code=status, headers={"Cache-Control": "no-store"})
    await response(scope, receive, send)


class HostedAuthMiddleware:
    """Pure ASGI guard for hosted mode (no-op otherwise); streaming responses pass untouched."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope.get("type") != "http" or not config.hosted_mode():
            await self.app(scope, receive, send)
            return
        path = str(scope.get("path") or "")
        method = str(scope.get("method") or "GET").upper()
        headers = Headers(scope=scope)
        if path == "/api" or path.startswith(API_PREFIX) or path in API_DOC_PATHS:
            if path in PUBLIC_API_PATHS:
                await self.app(scope, receive, send)
                return
            found = _session_from_headers(headers)
            if found is None:
                await _respond(scope, receive, send, 401, {"detail": "Sign in required."})
                return
            session, user = found
            if method in UNSAFE_METHODS and not _csrf_ok(headers, session):
                await _respond(scope, receive, send, 403, {"detail": "Invalid CSRF token."})
                return
            if is_admin_path(method, path) and str(user.get("role") or "") != "admin":
                await _respond(scope, receive, send, 403, {"detail": "Administrator access required."})
                return
            ent = accounts.entitlement(user)
            if not ent["entitled"] and not _unentitled_allowed(path):
                await _respond(scope, receive, send, 402, {"detail": ent["reason"], "code": ent["code"]})
                return
            state = scope.setdefault("state", {})
            state["account"] = user
            state["session"] = session
        else:
            # The SPA shell, static bundle and liveness probe are public; any other page
            # (the standalone U.S.C. page) needs a session or goes back to the app root.
            if (
                path not in ("/", "/healthz")
                and not path.startswith("/static/")
                and _session_from_headers(headers) is None
            ):
                response = Response(status_code=302, headers={"Location": "/", "Cache-Control": "no-store"})
                await response(scope, receive, send)
                return
        await self.app(scope, receive, send)


__all__ = [
    "API_DOC_PATHS", "FailureThrottle", "HostedAuthMiddleware", "LOGIN_THROTTLE", "PUBLIC_API_PATHS",
    "RESET_THROTTLE", "SIGNUP_THROTTLE", "account_id", "billing_payload", "clear_cookie_header",
    "client_ip", "current_account", "current_session", "is_admin_path", "local_session_snapshot",
    "public_user", "session_cookie_header", "session_snapshot", "user_agent",
]
