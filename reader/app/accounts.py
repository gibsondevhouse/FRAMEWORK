"""`data/accounts.sqlite3`: hosted subscriber accounts, sessions, invites and assistant usage.

Hosted mode (`FRAMEWORK_HOSTED=1`) turns the single-person reader into a multi-subscriber
server: every subscriber has an account, signs in with email + password (HTTP-only session
cookie), and may be gated on a Stripe subscription. Local mode never touches this store and
needs no accounts.

Design notes:
- Passwords are hashed with scrypt (`hashlib.scrypt`, per-user random salt) in a self-describing
  string (`scrypt$n$r$p$salt$hash`); no third-party dependency is needed.
- Session, email-verification and password-reset tokens are random 256-bit strings stored only
  as their SHA-256 digest. The raw token exists in the cookie or email link, never in the DB.
- Invite codes are likewise stored hashed and shown once when created. A signup needs an
  invite when the operator asks for one (`HOSTED_INVITE_ONLY=1`) or when online billing is off
  and an account already exists (the first account bootstraps the administrator).
- Usage is aggregated per UTC calendar month in `usage`; `HOSTED_MONTHLY_TOKEN_CAP` caps the
  assistant's input+output tokens per subscriber.

CLI (run from reader/):

    python -m app.accounts list
    python -m app.accounts create-admin EMAIL [--password-stdin]
    python -m app.accounts create-invite [--email EMAIL] [--note TEXT] [--days N]
    python -m app.accounts verify EMAIL
    python -m app.accounts disable EMAIL
    python -m app.accounts enable EMAIL
    python -m app.accounts set-password EMAIL [--password-stdin]
"""
from __future__ import annotations

import argparse
import base64
import getpass
import hashlib
import hmac
import os
import re
import secrets
import sqlite3
import sys
import threading
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path

from . import config, migrate

SCHEMA_VERSION = 4
WRITE_LOCK = threading.RLock()
SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'subscriber',
    status TEXT NOT NULL DEFAULT 'active',
    email_verified INTEGER NOT NULL DEFAULT 0,
    comp_access INTEGER NOT NULL DEFAULT 0,
    stripe_customer_id TEXT NOT NULL DEFAULT '',
    stripe_subscription_id TEXT NOT NULL DEFAULT '',
    subscription_status TEXT NOT NULL DEFAULT '',
    subscription_current_period_end TEXT NOT NULL DEFAULT '',
    trial_ends_at TEXT NOT NULL DEFAULT '',
    accepted_terms_at TEXT NOT NULL DEFAULT '',
    stripe_event_at TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT '',
    last_login_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_users_stripe_customer ON users(stripe_customer_id);
CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    csrf TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL DEFAULT '',
    user_agent TEXT NOT NULL DEFAULT '',
    ip TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS auth_tokens (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_tokens_user ON auth_tokens(user_id, purpose);
CREATE TABLE IF NOT EXISTS invites (
    code_hash TEXT PRIMARY KEY,
    email TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    created_by INTEGER NOT NULL DEFAULT 0,
    used_by INTEGER NOT NULL DEFAULT 0,
    used_at TEXT NOT NULL DEFAULT '',
    expires_at TEXT NOT NULL DEFAULT '',
    revoked INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS usage (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    month TEXT NOT NULL,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    requests INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT '',
    byok_input_tokens INTEGER NOT NULL DEFAULT 0,
    byok_output_tokens INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, month)
);
CREATE TABLE IF NOT EXISTS billing_events (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL DEFAULT '',
    received_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS account_keys (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    ciphertext TEXT NOT NULL,
    key_hint TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, provider)
);
"""

SESSION_COOKIE = "fw_session"
SESSION_TTL_DAYS = 30
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_ROLES = ("subscriber", "admin")
_STATUSES = ("active", "disabled")
_USER_UPDATE_FIELDS = (
    "email", "password_hash", "role", "status", "email_verified", "comp_access",
    "stripe_customer_id", "stripe_subscription_id", "subscription_status",
    "subscription_current_period_end", "trial_ends_at", "last_login_at", "stripe_event_at",
)

_SCRYPT_N = 2 ** 14
_SCRYPT_R = 8
_SCRYPT_P = 1
_SCRYPT_DK = 32


class DuplicateEmail(ValueError):
    """An account with that email address already exists."""


# ---------------------------------------------------------------------------
# Time and validation helpers
# ---------------------------------------------------------------------------

def now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def future_iso(*, days: int = 0, minutes: int = 0) -> str:
    return (datetime.now(timezone.utc) + timedelta(days=days, minutes=minutes)).replace(microsecond=0).isoformat()


def current_month() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m")


def normalize_email(raw: str | None) -> str:
    email = str(raw or "").strip().lower()
    if not email or len(email) > 254 or not _EMAIL_RE.fullmatch(email):
        raise ValueError("Enter a valid email address.")
    return email


def validate_password(password: str | None) -> str:
    pw = password if isinstance(password, str) else ""
    if len(pw) < 10:
        raise ValueError("Password must be at least 10 characters.")
    if len(pw) > 200:
        raise ValueError("Password is too long (200 characters maximum).")
    return pw


def _digest(raw: str) -> str:
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


# ---------------------------------------------------------------------------
# Passwords
# ---------------------------------------------------------------------------

def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=_SCRYPT_N, r=_SCRYPT_R,
                            p=_SCRYPT_P, dklen=_SCRYPT_DK)
    return "$".join(("scrypt", str(_SCRYPT_N), str(_SCRYPT_R), str(_SCRYPT_P),
                     base64.b64encode(salt).decode("ascii"), base64.b64encode(digest).decode("ascii")))


def verify_password(password: str, stored: str) -> bool:
    try:
        algo, n, r, p, salt_b64, hash_b64 = stored.split("$")
        if algo != "scrypt":
            return False
        salt = base64.b64decode(salt_b64, validate=True)
        expected = base64.b64decode(hash_b64, validate=True)
        digest = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=int(n), r=int(r), p=int(p),
                                dklen=len(expected))
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(digest, expected)


# A fixed hash compared against when the email is unknown, so a miss costs the same time as a hit.
DUMMY_HASH = hash_password("framework-nonexistent-account-placeholder")


# ---------------------------------------------------------------------------
# Store plumbing
# ---------------------------------------------------------------------------

def db_path() -> Path:
    return config.DATA_DIR / "accounts.sqlite3"


def _connect() -> sqlite3.Connection:
    config.DATA_DIR.mkdir(parents=True, exist_ok=True)
    migrate.ensure("accounts", db_path())
    con = sqlite3.connect(db_path(), timeout=5.0)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA busy_timeout=5000")
    con.execute("PRAGMA foreign_keys=ON")
    migrate.init(con, "accounts")
    return con


def _read() -> sqlite3.Connection | None:
    p = db_path()
    if not p.exists():
        return None
    con = sqlite3.connect(f"{p.resolve().as_uri()}?mode=ro", uri=True, timeout=5.0)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA busy_timeout=5000")
    return con


def _user_row(row: sqlite3.Row | None) -> dict | None:
    return dict(row) if row is not None else None


# ---------------------------------------------------------------------------
# Users
# ---------------------------------------------------------------------------

def get_user(user_id: int) -> dict | None:
    con = _read()
    if con is None:
        return None
    with closing(con):
        try:
            row = con.execute("SELECT * FROM users WHERE id = ?", (int(user_id),)).fetchone()
        except sqlite3.Error:
            return None
    return _user_row(row)


def user_by_email(email: str) -> dict | None:
    try:
        norm = normalize_email(email)
    except ValueError:
        return None
    con = _read()
    if con is None:
        return None
    with closing(con):
        try:
            row = con.execute("SELECT * FROM users WHERE email = ?", (norm,)).fetchone()
        except sqlite3.Error:
            return None
    return _user_row(row)


def user_by_stripe_customer(customer_id: str) -> dict | None:
    if not customer_id:
        return None
    con = _read()
    if con is None:
        return None
    with closing(con):
        try:
            row = con.execute("SELECT * FROM users WHERE stripe_customer_id = ?", (customer_id,)).fetchone()
        except sqlite3.Error:
            return None
    return _user_row(row)


def user_count() -> int:
    con = _read()
    if con is None:
        return 0
    with closing(con):
        try:
            return int(con.execute("SELECT count(*) FROM users").fetchone()[0])
        except sqlite3.Error:
            return 0


def admin_count() -> int:
    con = _read()
    if con is None:
        return 0
    with closing(con):
        try:
            return int(con.execute("SELECT count(*) FROM users WHERE role = 'admin'").fetchone()[0])
        except sqlite3.Error:
            return 0


def create_user(email: str, password: str, *, role: str = "subscriber", email_verified: bool = False,
                comp_access: bool = False, trial_ends_at: str = "", accepted_terms_at: str = "") -> dict:
    norm = normalize_email(email)
    pw = validate_password(password)
    if role not in _ROLES:
        raise ValueError("Unknown role.")
    if user_by_email(norm) is not None:
        raise DuplicateEmail("An account with that email already exists.")
    now = now_iso()
    try:
        with WRITE_LOCK, closing(_connect()) as con:
            cur = con.execute(
                "INSERT INTO users (email, password_hash, role, status, email_verified, comp_access, "
                "trial_ends_at, accepted_terms_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
                (norm, hash_password(pw), role, "active", 1 if email_verified else 0,
                 1 if comp_access else 0, trial_ends_at, accepted_terms_at, now, now),
            )
            con.commit()
            user_id = int(cur.lastrowid or 0)
    except sqlite3.IntegrityError as exc:
        raise DuplicateEmail("An account with that email already exists.") from exc
    user = get_user(user_id)
    if user is None:
        raise RuntimeError("account was not stored")
    return user


def list_users() -> list[dict]:
    con = _read()
    if con is None:
        return []
    with closing(con):
        try:
            rows = con.execute("SELECT * FROM users ORDER BY id").fetchall()
        except sqlite3.Error:
            return []
    return [dict(r) for r in rows]


def update_user(user_id: int, **fields) -> dict | None:
    clean: dict[str, object] = {}
    for key, value in fields.items():
        if key not in _USER_UPDATE_FIELDS:
            raise ValueError(f"Unsupported account field: {key}")
        if key in ("email_verified", "comp_access"):
            clean[key] = 1 if value else 0
        elif key == "email" and value is not None:
            clean[key] = normalize_email(str(value))
        elif key in ("role", "status") and value is not None:
            value = str(value)
            if (key == "role" and value not in _ROLES) or (key == "status" and value not in _STATUSES):
                raise ValueError(f"Unsupported {key}: {value}")
            clean[key] = value
        else:
            clean[key] = value if value is not None else ""
    if not clean or not db_path().exists():
        return get_user(user_id)
    clean["updated_at"] = now_iso()
    sets = ", ".join(f"{k} = ?" for k in clean)
    with WRITE_LOCK, closing(_connect()) as con:
        con.execute(f"UPDATE users SET {sets} WHERE id = ?", (*clean.values(), int(user_id)))
        con.commit()
    return get_user(user_id)


def delete_user(user_id: int) -> bool:
    if not db_path().exists():
        return False
    with WRITE_LOCK, closing(_connect()) as con:
        con.execute("DELETE FROM sessions WHERE user_id = ?", (int(user_id),))
        con.execute("DELETE FROM auth_tokens WHERE user_id = ?", (int(user_id),))
        con.execute("DELETE FROM account_keys WHERE user_id = ?", (int(user_id),))
        con.execute("DELETE FROM usage WHERE user_id = ?", (int(user_id),))
        n = con.execute("DELETE FROM users WHERE id = ?", (int(user_id),)).rowcount
        con.commit()
    for store_name in ("chats_store", "follows_store"):
        try:
            from importlib import import_module
            import_module(f"app.{store_name}").delete_for_user(str(user_id))
        except Exception as exc:      # account deletion must not fail on a per-account store error
            import logging
            logging.getLogger("framework.accounts").warning(
                "%s cascade delete failed: %s", store_name, type(exc).__name__)
    return n > 0



# ---------------------------------------------------------------------------
# Per-account BYOK keys (ciphertext managed by app.llm.keys; never returned by the API)
# ---------------------------------------------------------------------------

def get_account_key(user_id: int, provider: str) -> dict | None:
    """The stored key row for one account/provider (includes ciphertext: internal callers
    only — API responses use `list_account_keys`, which omits it)."""
    con = _read()
    if con is None:
        return None
    with closing(con):
        try:
            row = con.execute(
                "SELECT user_id, provider, ciphertext, key_hint, created_at, updated_at "
                "FROM account_keys WHERE user_id = ? AND provider = ?",
                (int(user_id), str(provider))).fetchone()
        except sqlite3.Error:
            return None
    return dict(row) if row is not None else None


def list_account_keys(user_id: int) -> list[dict]:
    """Key metadata for one account, without ciphertext."""
    con = _read()
    if con is None:
        return []
    with closing(con):
        try:
            rows = con.execute(
                "SELECT provider, key_hint, created_at, updated_at FROM account_keys "
                "WHERE user_id = ? ORDER BY provider ASC", (int(user_id),)).fetchall()
        except sqlite3.Error:
            return []
    return [dict(r) for r in rows]


def set_account_key(user_id: int, provider: str, ciphertext: str, key_hint: str) -> dict:
    """Insert or rotate one BYOK key (keeps `created_at` on rotation)."""
    now = now_iso()
    with WRITE_LOCK, closing(_connect()) as con:
        con.execute(
            "INSERT INTO account_keys (user_id, provider, ciphertext, key_hint, created_at, updated_at) "
            "VALUES (?,?,?,?,?,?) ON CONFLICT(user_id, provider) DO UPDATE SET "
            "ciphertext = excluded.ciphertext, key_hint = excluded.key_hint, "
            "updated_at = excluded.updated_at",
            (int(user_id), str(provider), str(ciphertext), str(key_hint), now, now))
        con.commit()
        row = con.execute(
            "SELECT provider, key_hint, created_at, updated_at FROM account_keys "
            "WHERE user_id = ? AND provider = ?", (int(user_id), str(provider))).fetchone()
    return dict(row) if row is not None else {"provider": str(provider), "key_hint": key_hint,
                                              "created_at": now, "updated_at": now}


def delete_account_key(user_id: int, provider: str) -> bool:
    if not db_path().exists():
        return False
    with WRITE_LOCK, closing(_connect()) as con:
        n = con.execute("DELETE FROM account_keys WHERE user_id = ? AND provider = ?",
                        (int(user_id), str(provider))).rowcount
        con.commit()
    return n > 0


# ---------------------------------------------------------------------------
# Sessions
# ---------------------------------------------------------------------------

def create_session(user_id: int, *, user_agent: str = "", ip: str = "") -> dict:
    token = secrets.token_urlsafe(32)
    csrf = secrets.token_urlsafe(24)
    now = now_iso()
    expires = future_iso(days=config.hosted_session_days() or SESSION_TTL_DAYS)
    with WRITE_LOCK, closing(_connect()) as con:
        con.execute(
            "INSERT INTO sessions (token_hash, user_id, csrf, created_at, expires_at, last_seen_at, "
            "user_agent, ip) VALUES (?,?,?,?,?,?,?,?)",
            (_digest(token), int(user_id), csrf, now, expires, now, user_agent[:300], ip[:80]),
        )
        con.commit()
    return {"token": token, "csrf": csrf, "expires_at": expires}


def session_for_token(token: str | None) -> tuple[dict, dict] | None:
    """(session, user) for a raw session token, or None when unknown, expired or dangling."""
    if not token or len(token) < 20:
        return None
    con = _read()
    if con is None:
        return None
    token_hash = _digest(token)
    with closing(con):
        try:
            row = con.execute("SELECT * FROM sessions WHERE token_hash = ?", (token_hash,)).fetchone()
            if row is None or str(row["expires_at"]) <= now_iso():
                return None
            user_row = con.execute("SELECT * FROM users WHERE id = ?", (int(row["user_id"]),)).fetchone()
        except sqlite3.Error:
            return None
    if user_row is None:
        return None
    return dict(row), dict(user_row)


def delete_session(token: str | None) -> bool:
    if not token or not db_path().exists():
        return False
    with WRITE_LOCK, closing(_connect()) as con:
        n = con.execute("DELETE FROM sessions WHERE token_hash = ?", (_digest(token),)).rowcount
        con.commit()
    return n > 0


def delete_sessions_for_user(user_id: int, keep_token_hash: str | None = None) -> int:
    if not db_path().exists():
        return 0
    with WRITE_LOCK, closing(_connect()) as con:
        if keep_token_hash:
            n = con.execute("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?",
                            (int(user_id), keep_token_hash)).rowcount
        else:
            n = con.execute("DELETE FROM sessions WHERE user_id = ?", (int(user_id),)).rowcount
        con.commit()
    return n


# ---------------------------------------------------------------------------
# One-time tokens (email verification, password reset)
# ---------------------------------------------------------------------------

def create_auth_token(user_id: int, purpose: str, ttl_minutes: int) -> str:
    raw = secrets.token_urlsafe(32)
    now = now_iso()
    expires = future_iso(minutes=ttl_minutes)
    with WRITE_LOCK, closing(_connect()) as con:
        # A newer link replaces older unused ones of the same purpose.
        con.execute("UPDATE auth_tokens SET used_at = ? WHERE user_id = ? AND purpose = ? AND used_at = ''",
                    (now, int(user_id), purpose))
        con.execute(
            "INSERT INTO auth_tokens (token_hash, user_id, purpose, created_at, expires_at) VALUES (?,?,?,?,?)",
            (_digest(raw), int(user_id), purpose, now, expires),
        )
        con.commit()
    return raw


def consume_auth_token(raw: str | None, purpose: str) -> int | None:
    """The user id for a valid, unused, unexpired token of `purpose`; marks it used."""
    if not raw or not db_path().exists():
        return None
    now = now_iso()
    token_hash = _digest(raw)
    with WRITE_LOCK, closing(_connect()) as con:
        row = con.execute(
            "SELECT user_id, purpose, expires_at, used_at FROM auth_tokens WHERE token_hash = ?",
            (token_hash,),
        ).fetchone()
        if row is None or row["purpose"] != purpose or row["used_at"] or str(row["expires_at"]) <= now:
            return None
        con.execute("UPDATE auth_tokens SET used_at = ? WHERE token_hash = ?", (now, token_hash))
        con.commit()
        return int(row["user_id"])


# ---------------------------------------------------------------------------
# Invites
# ---------------------------------------------------------------------------

def invite_required() -> bool:
    """Whether a new signup needs an invitation code: the operator asked for it, or online
    billing is off and an account already exists (the first account is the bootstrap admin)."""
    if config.hosted_invite_only():
        return True
    return not config.stripe_enabled() and user_count() > 0


def _invite_payload(row: sqlite3.Row | dict) -> dict:
    return {
        "id": row["code_hash"], "email": row["email"], "note": row["note"],
        "created_at": row["created_at"], "created_by": int(row["created_by"] or 0),
        "used_by": int(row["used_by"] or 0), "used_at": row["used_at"],
        "expires_at": row["expires_at"], "revoked": bool(row["revoked"]),
    }


def create_invite(*, email: str = "", note: str = "", days: int = 14, created_by: int | None = None) -> tuple[dict, str]:
    norm = normalize_email(email) if str(email or "").strip() else ""
    days = max(1, min(365, int(days or 14)))
    code = "fw_" + secrets.token_urlsafe(18)
    code_hash = _digest(code)
    with WRITE_LOCK, closing(_connect()) as con:
        con.execute(
            "INSERT INTO invites (code_hash, email, note, created_at, created_by, expires_at) VALUES (?,?,?,?,?,?)",
            (code_hash, norm, str(note or "")[:200], now_iso(), int(created_by or 0), future_iso(days=days)),
        )
        con.commit()
        row = con.execute("SELECT * FROM invites WHERE code_hash = ?", (code_hash,)).fetchone()
    if row is None:
        raise RuntimeError("invite was not stored")
    return _invite_payload(row), code


def list_invites() -> list[dict]:
    con = _read()
    if con is None:
        return []
    with closing(con):
        try:
            rows = con.execute("SELECT * FROM invites ORDER BY created_at DESC").fetchall()
        except sqlite3.Error:
            return []
    return [_invite_payload(r) for r in rows]


def check_invite(code: str | None, email: str = "") -> dict | None:
    """The invite row an invitation code names, when it is unused, unrevoked, unexpired and
    (if it names an email) matches. Returns None for anything else, never why."""
    if not code or not code.strip() or not db_path().exists():
        return None
    con = _read()
    if con is None:
        return None
    with closing(con):
        try:
            row = con.execute("SELECT * FROM invites WHERE code_hash = ?", (_digest(code.strip()),)).fetchone()
        except sqlite3.Error:
            return None
    if row is None or row["revoked"] or row["used_at"]:
        return None
    if row["expires_at"] and str(row["expires_at"]) <= now_iso():
        return None
    if row["email"] and row["email"] != (email or "").strip().lower():
        return None
    return _invite_payload(row)


def mark_invite_used(invite_id: str, user_id: int) -> bool:
    with WRITE_LOCK, closing(_connect()) as con:
        n = con.execute(
            "UPDATE invites SET used_by = ?, used_at = ? WHERE code_hash = ? AND used_at = '' AND revoked = 0",
            (int(user_id), now_iso(), invite_id),
        ).rowcount
        con.commit()
    return n > 0


def revoke_invite(invite_id: str) -> bool:
    if not db_path().exists():
        return False
    with WRITE_LOCK, closing(_connect()) as con:
        n = con.execute("UPDATE invites SET revoked = 1 WHERE code_hash = ?", (invite_id,)).rowcount
        con.commit()
    return n > 0


# ---------------------------------------------------------------------------
# Billing event idempotency
# ---------------------------------------------------------------------------

def record_billing_event(event_id: str, etype: str) -> bool:
    """True the first time an event id is seen; False for a Stripe retry."""
    with WRITE_LOCK, closing(_connect()) as con:
        n = con.execute("INSERT OR IGNORE INTO billing_events (id, type, received_at) VALUES (?,?,?)",
                        (str(event_id)[:200], str(etype)[:120], now_iso())).rowcount
        con.commit()
    return n == 1


def delete_billing_event(event_id: str) -> None:
    if not db_path().exists():
        return
    with WRITE_LOCK, closing(_connect()) as con:
        con.execute("DELETE FROM billing_events WHERE id = ?", (str(event_id)[:200],))
        con.commit()


# ---------------------------------------------------------------------------
# Assistant usage ledger
# ---------------------------------------------------------------------------

def record_usage(user_id: int, input_tokens: int, output_tokens: int, *, byok: bool = False) -> None:
    """Record assistant tokens for the UTC month. Platform-key usage counts toward
    `HOSTED_MONTHLY_TOKEN_CAP` (`input_tokens` / `output_tokens`); BYOK usage is stored
    separately in `byok_input_tokens` / `byok_output_tokens` and is never capped."""
    try:
        tin = max(0, int(input_tokens or 0))
        tout = max(0, int(output_tokens or 0))
    except (TypeError, ValueError):
        return
    if tin == 0 and tout == 0:
        return
    month = current_month()
    with WRITE_LOCK, closing(_connect()) as con:
        if byok:
            con.execute(
                "INSERT INTO usage (user_id, month, byok_input_tokens, byok_output_tokens, requests, updated_at) "
                "VALUES (?,?,?,?,1,?) ON CONFLICT(user_id, month) DO UPDATE SET "
                "byok_input_tokens = byok_input_tokens + excluded.byok_input_tokens, "
                "byok_output_tokens = byok_output_tokens + excluded.byok_output_tokens, "
                "requests = requests + 1, updated_at = excluded.updated_at",
                (int(user_id), month, tin, tout, now_iso()),
            )
        else:
            con.execute(
                "INSERT INTO usage (user_id, month, input_tokens, output_tokens, requests, updated_at) "
                "VALUES (?,?,?,?,1,?) ON CONFLICT(user_id, month) DO UPDATE SET "
                "input_tokens = input_tokens + excluded.input_tokens, "
                "output_tokens = output_tokens + excluded.output_tokens, "
                "requests = requests + 1, updated_at = excluded.updated_at",
                (int(user_id), month, tin, tout, now_iso()),
            )
        con.commit()


def _usage_payload(month: str, input_tokens: int, output_tokens: int, requests: int,
                   byok_input_tokens: int = 0, byok_output_tokens: int = 0) -> dict:
    total = int(input_tokens or 0) + int(output_tokens or 0)
    byok_total = int(byok_input_tokens or 0) + int(byok_output_tokens or 0)
    cap = config.hosted_monthly_token_cap()
    remaining: int | None = max(0, cap - total) if cap > 0 else None
    return {
        "month": month, "input_tokens": int(input_tokens or 0), "output_tokens": int(output_tokens or 0),
        "total_tokens": total, "requests": int(requests or 0), "cap": cap, "remaining": remaining,
        "byok_input_tokens": int(byok_input_tokens or 0),
        "byok_output_tokens": int(byok_output_tokens or 0),
        "byok_total_tokens": byok_total,
        "all_total_tokens": total + byok_total,
    }


def usage_for(user_id: int, month: str | None = None) -> dict:
    month = month or current_month()
    con = _read()
    row = None
    if con is not None:
        with closing(con):
            try:
                row = con.execute("SELECT * FROM usage WHERE user_id = ? AND month = ?",
                                  (int(user_id), month)).fetchone()
            except sqlite3.Error:
                row = None
    if row is None:
        return _usage_payload(month, 0, 0, 0)
    data = dict(row)
    return _usage_payload(month, int(data.get("input_tokens") or 0), int(data.get("output_tokens") or 0),
                          int(data.get("requests") or 0), int(data.get("byok_input_tokens") or 0),
                          int(data.get("byok_output_tokens") or 0))


def usage_all(month: str | None = None) -> dict[int, dict]:
    month = month or current_month()
    con = _read()
    out: dict[int, dict] = {}
    if con is not None:
        with closing(con):
            try:
                for row in con.execute("SELECT * FROM usage WHERE month = ?", (month,)).fetchall():
                    data = dict(row)
                    out[int(data["user_id"])] = _usage_payload(
                        month, int(data.get("input_tokens") or 0), int(data.get("output_tokens") or 0),
                        int(data.get("requests") or 0), int(data.get("byok_input_tokens") or 0),
                        int(data.get("byok_output_tokens") or 0))
            except sqlite3.Error:
                pass
    return out


# ---------------------------------------------------------------------------
# Entitlement
# ---------------------------------------------------------------------------

def entitlement(user: dict | None) -> dict:
    """Whether an account may use the app, and the reason when it may not.

    `code` is one of `ok`, `unauthenticated`, `account_disabled`, `verify_email`,
    `subscription_required`. Administrators are always entitled (after the status check).
    With billing configured, a subscriber needs `comp_access`, an active/trialing subscription
    or a running trial; without billing every verified, active account is entitled.
    """
    if user is None:
        return {"entitled": False, "code": "unauthenticated", "reason": "Sign in required."}
    if str(user.get("status") or "") != "active":
        return {"entitled": False, "code": "account_disabled", "reason": "This account has been disabled."}
    if str(user.get("role") or "") == "admin":
        return {"entitled": True, "code": "ok", "reason": ""}
    if not int(user.get("email_verified") or 0):
        return {"entitled": False, "code": "verify_email", "reason": "Verify your email address to continue."}
    if not config.stripe_enabled():
        return {"entitled": True, "code": "ok", "reason": ""}
    if int(user.get("comp_access") or 0):
        return {"entitled": True, "code": "ok", "reason": ""}
    if str(user.get("subscription_status") or "") in ("active", "trialing"):
        return {"entitled": True, "code": "ok", "reason": ""}
    trial = str(user.get("trial_ends_at") or "")
    if trial and trial > now_iso():
        return {"entitled": True, "code": "ok", "reason": ""}
    return {"entitled": False, "code": "subscription_required",
            "reason": "An active subscription is required to use this account."}


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def _read_password(use_stdin: bool) -> str:
    if use_stdin:
        return sys.stdin.readline().rstrip("\n")
    first = getpass.getpass("Password: ")
    second = getpass.getpass("Repeat password: ")
    if first != second:
        raise SystemExit("Passwords do not match.")
    return first


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Manage hosted FRAMEWORK accounts.")
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("list", help="list accounts")
    for name in ("create-admin", "verify", "disable", "enable", "set-password"):
        p = sub.add_parser(name)
        p.add_argument("email")
        if name in ("create-admin", "set-password"):
            p.add_argument("--password-stdin", action="store_true",
                           help="read the password from the first line of stdin")
    inv = sub.add_parser("create-invite", help="create an invitation code")
    inv.add_argument("--email", default="")
    inv.add_argument("--note", default="")
    inv.add_argument("--days", type=int, default=14)
    sub.add_parser("doctor", help="check the hosted configuration without printing secrets")
    args = parser.parse_args(argv)

    if args.cmd == "doctor":
        checks = doctor()
        failed = sum(1 for c in checks if not c["ok"])
        for c in checks:
            mark = "ok" if c["ok"] else "!!"
            note = f" — {c['note']}" if (c["note"] and not c["ok"]) else ""
            print(f"[{mark:>2}] {c['label']}{note}")
        print(f"{len(checks) - failed}/{len(checks)} checks ok")
        return 1 if failed else 0

    if args.cmd == "list":
        month = current_month()
        for u in list_users():
            usage = usage_for(int(u["id"]), month)
            print(f"{u['id']:>4}  {u['email']:<40} {u['role']:<10} {u['status']:<8} "
                  f"verified={'yes' if u['email_verified'] else 'no':<3} "
                  f"sub={u['subscription_status'] or '-':<10} "
                  f"tokens={usage['total_tokens']}/{usage['cap'] or 'unlimited'}")
        return 0
    if args.cmd == "create-invite":
        invite, code = create_invite(email=args.email, note=args.note, days=args.days, created_by=0)
        print(code)
        print(f"Invitation for {invite['email'] or 'any email'}, expires {invite['expires_at']}", file=sys.stderr)
        return 0
    email = args.email
    if args.cmd == "create-admin":
        try:
            created = create_user(email, _read_password(args.password_stdin), role="admin", email_verified=True)
        except ValueError as exc:
            print(str(exc), file=sys.stderr)
            return 1
        print(f"Admin account created: {created['email']} (id {created['id']})")
        return 0
    user = user_by_email(email)
    if user is None:
        print(f"No account for {email}", file=sys.stderr)
        return 1
    if args.cmd == "verify":
        update_user(int(user["id"]), email_verified=True)
        print(f"Verified {user['email']}")
    elif args.cmd == "disable":
        update_user(int(user["id"]), status="disabled")
        delete_sessions_for_user(int(user["id"]))
        print(f"Disabled {user['email']}")
    elif args.cmd == "enable":
        update_user(int(user["id"]), status="active")
        print(f"Enabled {user['email']}")
    elif args.cmd == "set-password":
        try:
            pw = validate_password(_read_password(args.password_stdin))
        except ValueError as exc:
            print(str(exc), file=sys.stderr)
            return 1
        update_user(int(user["id"]), password_hash=hash_password(pw))
        delete_sessions_for_user(int(user["id"]))
        print(f"Password updated for {user['email']}")
    return 0


def doctor() -> list[dict]:
    """Configuration completeness for a hosted deployment: SMTP, Stripe, legal pages, backups
    and monitoring. Returns label/ok/note checks without ever reading or printing values."""
    checks: list[dict] = []

    def add(label: str, ok: bool, note: str = "") -> None:
        checks.append({"label": label, "ok": bool(ok), "note": note})

    smtp = config.smtp_settings()
    add("Email delivery (SMTP_HOST)", bool(smtp["host"]),
        "signup still works, but verification and reset links then need an administrator")
    add("Stripe billing (STRIPE_SECRET_KEY + STRIPE_PRICE_ID)", config.stripe_enabled(),
        "without it subscriptions are off and invitations are required after the first account")
    add("Stripe webhook secret (STRIPE_WEBHOOK_SECRET)", bool(config.stripe_webhook_secret()),
        "required for POST /api/billing/webhook")
    terms = config.legal_path("TERMS_PATH")
    privacy = config.legal_path("PRIVACY_PATH")
    add("Terms of Service (TERMS_PATH readable)", terms is not None and terms.is_file(),
        "the signup checkbox and #/terms only exist once configured")
    add("Privacy Policy (PRIVACY_PATH readable)", privacy is not None and privacy.is_file())
    add("Off-site backups (BACKUP_AGE_RECIPIENT + BACKUP_RCLONE_REMOTE)",
        bool(os.environ.get("BACKUP_AGE_RECIPIENT", "").strip())
        and bool(os.environ.get("BACKUP_RCLONE_REMOTE", "").strip()),
        "without both, the critical archive stays on-box only")
    add("Alert webhook (ALERT_WEBHOOK_URL)", bool(config.alert_webhook_url()),
        "5xxs, Stripe failures, low disk and failed backups are silent without it")
    add("Heartbeat (HEARTBEAT_URL)", bool(config.heartbeat_url()),
        "dead-man switch for the news worker")
    try:
        from .llm import keys as llm_keys
        byok_ok = llm_keys.encryption_configured()
    except Exception:
        byok_ok = False
    add("BYOK key encryption (BYOK_ENCRYPTION_KEY)", byok_ok,
        "subscribers cannot store their own provider keys until a valid Fernet key is configured")
    return checks


if __name__ == "__main__":
    raise SystemExit(main())
