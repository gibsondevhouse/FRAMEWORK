"""Paths and settings for the multi-title CFR reader."""
from __future__ import annotations

import logging
import os
import re
import stat
import tempfile
import threading
import traceback
from pathlib import Path
from urllib.parse import quote, urlsplit

from dotenv import load_dotenv

APP_DIR = Path(__file__).resolve().parent
ROOT_DIR = APP_DIR.parent
STATIC_DIR = ROOT_DIR / "static"

load_dotenv(ROOT_DIR / ".env")


def _resolve_data_dir() -> Path:
    """Where the SQLite stores, trees and the access token live. `FRAMEWORK_DATA_DIR`
    (optionally in reader/.env) moves them off the repo folder, e.g. to a managed/roaming
    drive; unset means `reader/data`."""
    raw = os.getenv("FRAMEWORK_DATA_DIR", "").strip()
    if raw:
        return Path(raw).expanduser().resolve()
    return ROOT_DIR / "data"


DATA_DIR = _resolve_data_dir()

# Used solely by the backward-compatible un-prefixed /api/meta, /api/tree,
# /api/section/..., /api/part/..., /api/models, and /api/chat routes.
LEGACY_ALIAS_TITLE = 29
# Store and chat helpers default to this title when a caller gives none.
DEFAULT_TITLE = LEGACY_ALIAS_TITLE
ECFR_BASE = "https://www.ecfr.gov"
ECFR_API = f"{ECFR_BASE}/api/versioner/v1"


def db_path(title: int) -> Path:
    """Return SQLite database path for a given CFR title."""
    std = DATA_DIR / f"title-{title}.sqlite3"
    if std.exists():
        return std
    if title == 29:
        legacy = DATA_DIR / "title29.sqlite3"
        if legacy.exists():
            return legacy
    return std


def tree_path(title: int) -> Path:
    """Return navigation tree JSON path for a given CFR title."""
    std = DATA_DIR / f"tree-{title}.json"
    if std.exists():
        return std
    if title == 29:
        legacy = DATA_DIR / "tree.json"
        if legacy.exists():
            return legacy
    return std


def installed_titles() -> list[int]:
    """Scan DATA_DIR for installed title SQLite databases."""
    titles = set()
    if not DATA_DIR.exists():
        return []
    for f in DATA_DIR.glob("title-*.sqlite3"):
        stem = f.stem.replace("title-", "")
        if stem.isdigit():
            titles.add(int(stem))
    if (DATA_DIR / "title29.sqlite3").exists():
        titles.add(29)
    return sorted(titles)


def anthropic_key() -> str | None:
    key = os.getenv("ANTHROPIC_API_KEY", "").strip()
    return key or None


def ollama_key() -> str | None:
    key = os.getenv("OLLAMA_API_KEY", "").strip()
    return key or None


def openrouter_key() -> str | None:
    key = os.getenv("OPENROUTER_API_KEY", "").strip()
    return key or None


def byok_encryption_key() -> str | None:
    """Fernet key encrypting per-account BYOK API keys (`BYOK_ENCRYPTION_KEY`)."""
    key = os.getenv("BYOK_ENCRYPTION_KEY", "").strip()
    return key or None


def provider_key(provider: str) -> str | None:
    """The platform key for `provider` (`ollama` | `openrouter` | `anthropic`), or None."""
    name = str(provider or "").strip().lower()
    if name == "ollama":
        return ollama_key()
    if name == "openrouter":
        return openrouter_key()
    if name == "anthropic":
        return anthropic_key()
    return None


def any_provider_key() -> bool:
    return any(provider_key(p) for p in ("ollama", "openrouter", "anthropic"))


def perplexity_api_key() -> str | None:
    key = os.getenv("PERPLEXITY_API_KEY", "").strip()
    return key or None


def perplexity_enabled() -> bool:
    """Opt-in switch (`PERPLEXITY_ENABLED`, default `0` — disabled unless explicitly enabled)."""
    raw = os.getenv("PERPLEXITY_ENABLED", "0").strip().lower()
    return raw in ("1", "true", "yes", "on")


def perplexity_configured() -> bool:
    return bool(perplexity_enabled() and perplexity_api_key())


def perplexity_daily_quota() -> int:
    """Per-account daily web-research quota (UTC day; default 20; `0` = unlimited)."""
    raw = os.getenv("PERPLEXITY_DAILY_QUOTA", "").strip()
    if not raw:
        return 20
    try:
        return max(0, int(raw))
    except ValueError:
        return 20


def perplexity_cache_ttl_sec() -> int:
    """Research cache TTL in seconds (default 86400); `0` disables caching."""
    raw = os.getenv("PERPLEXITY_CACHE_TTL_SEC", "").strip()
    if not raw:
        return 86400
    try:
        return max(0, int(raw))
    except ValueError:
        return 86400


def dol_api_key() -> str | None:
    key = os.getenv("DOL_API_KEY", "").strip()
    return key or None


def news_agencies() -> list[str]:
    """Federal Register agency slugs to follow. Only OSHA is supported in this plan."""
    raw = os.getenv("NEWS_AGENCIES", "occupational-safety-and-health-administration")
    return [s.strip() for s in raw.split(",") if s.strip()]


def news_sync_enabled() -> bool:
    """False turns the background news worker off (tests, offline use)."""
    return os.getenv("NEWS_SYNC", "1").strip().lower() not in ("0", "false", "no", "off")


def fr_corpus_titles() -> list[int] | None:
    """CFR titles whose Federal Register documents the FR corpus collects
    (`FR_CORPUS_TITLES`, comma-separated). None = the installed titles."""
    raw = os.getenv("FR_CORPUS_TITLES", "").strip()
    out: list[int] = []
    for tok in raw.split(","):
        tok = tok.strip()
        if tok.isdigit() and 1 <= int(tok) <= 50 and int(tok) not in out:
            out.append(int(tok))
    return out or None


def fr_corpus_years() -> int:
    """How many years back the FR corpus reaches (`FR_CORPUS_YEARS`, default 5, 1-30)."""
    try:
        return max(1, min(30, int(os.getenv("FR_CORPUS_YEARS", "5").strip() or 5)))
    except ValueError:
        return 5


def preferred_model() -> str | None:
    model = os.getenv("ANTHROPIC_MODEL", "").strip()
    return model or None


# --- Hosted (multi-subscriber) mode ---------------------------------------------------------
# Off by default: without FRAMEWORK_HOSTED=1 the app keeps its one-person local trust model
# (no login, loopback trust boundary, access token off-box). With it on, accounts, sessions
# and optional Stripe billing replace the access token; see app/hosted.py.

def _env_flag(name: str, default: bool = False) -> bool:
    raw = os.getenv(name, "").strip().lower()
    if not raw:
        return default
    return raw in ("1", "true", "yes", "on")


def hosted_mode() -> bool:
    return _env_flag("FRAMEWORK_HOSTED")


def public_base_url() -> str:
    """The public origin of a hosted deployment (`PUBLIC_BASE_URL`, e.g. https://app.example.com),
    used for emailed links and Stripe return URLs."""
    raw = os.getenv("PUBLIC_BASE_URL", "").strip().rstrip("/")
    return raw or "http://localhost:8000"


def alert_webhook_url() -> str:
    """Where `app/alerts.py` posts {event, detail, at}; unset = alerting is off."""
    return os.getenv("ALERT_WEBHOOK_URL", "").strip()


def alert_disk_min_free_mb() -> int:
    """Free-megabyte floor on the data disk: below it, /healthz reports `degraded` and the
    worker raises `disk_low`. 0 disables the check; unset defaults to 1024."""
    raw = os.getenv("ALERT_DISK_MIN_FREE_MB", "1024").strip()
    try:
        return max(0, int(raw))
    except ValueError:
        return 0


def heartbeat_url() -> str:
    """A dead-man switch (healthchecks.io-style) pinged by the news worker each wake."""
    return os.getenv("HEARTBEAT_URL", "").strip()


def ingest_enabled() -> bool:
    """False stops the compose `ingest` sidecar and the reload-stamp watcher (`INGEST_ENABLED=0`)."""
    return _env_flag("INGEST_ENABLED", True)


def ingest_interval() -> int:
    """Seconds between ingest cycles (`INGEST_INTERVAL`, default 86400 = daily; minimum 1)."""
    try:
        return max(1, int(os.getenv("INGEST_INTERVAL", "86400").strip() or 86400))
    except ValueError:
        return 86400


def ingest_heartbeat_url() -> str:
    """Optional dead-man ping sent after each completed ingest cycle (`INGEST_HEARTBEAT_URL`)."""
    return os.getenv("INGEST_HEARTBEAT_URL", "").strip()


def ingest_reload_watch_enabled() -> bool:
    """True when the serving app should watch `DATA_DIR/ingest-reload.stamp` (never under test)."""
    if not ingest_enabled():
        return False
    if os.getenv("PYTEST_CURRENT_TEST") or os.getenv("FRAMEWORK_TESTING"):
        return False
    return True


def legal_path(kind: str) -> Path | None:
    """The operator-supplied Markdown file for a legal page (`TERMS_PATH` / `PRIVACY_PATH`).
    Relative paths resolve against the data folder; None when the variable is unset. Whether
    the file currently exists is the caller's business (missing = the page 404s, the app
    refuses nothing)."""
    raw = os.getenv(kind, "").strip()
    if not raw:
        return None
    path = Path(raw)
    if not path.is_absolute():
        path = DATA_DIR / path
    return path


def public_host() -> str:
    """The host name of `PUBLIC_BASE_URL`; the trust guard answers to it in hosted mode."""
    try:
        return (urlsplit(public_base_url()).hostname or "").lower()
    except ValueError:
        return ""


def hosted_cookie_secure() -> bool:
    return public_base_url().startswith("https://")


def hosted_session_days() -> int:
    try:
        return max(1, min(365, int(os.getenv("HOSTED_SESSION_DAYS", "30").strip() or 30)))
    except ValueError:
        return 30


def hosted_invite_only() -> bool:
    return _env_flag("HOSTED_INVITE_ONLY")


def hosted_admin_email() -> str:
    return os.getenv("HOSTED_ADMIN_EMAIL", "").strip().lower()


def hosted_trial_days() -> int:
    try:
        return max(0, min(365, int(os.getenv("HOSTED_TRIAL_DAYS", "0").strip() or 0)))
    except ValueError:
        return 0


def hosted_monthly_token_cap() -> int:
    """Assistant tokens (input + output) one subscriber account may use per calendar month
    (UTC); 0 = unlimited. Default 1,500,000."""
    try:
        return max(0, int(os.getenv("HOSTED_MONTHLY_TOKEN_CAP", "1500000").strip() or 1500000))
    except ValueError:
        return 1_500_000


def stripe_secret_key() -> str | None:
    key = os.getenv("STRIPE_SECRET_KEY", "").strip()
    return key or None


def stripe_price_id() -> str | None:
    price = os.getenv("STRIPE_PRICE_ID", "").strip()
    return price or None


def stripe_webhook_secret() -> str | None:
    secret = os.getenv("STRIPE_WEBHOOK_SECRET", "").strip()
    return secret or None


def stripe_enabled() -> bool:
    """True when hosted billing is configured (secret key + subscription price)."""
    return bool(stripe_secret_key() and stripe_price_id())


def smtp_settings() -> dict:
    """SMTP delivery for account emails. An empty host means email is not configured."""
    try:
        port = int(os.getenv("SMTP_PORT", "587").strip() or 587)
    except ValueError:
        port = 587
    return {
        "host": os.getenv("SMTP_HOST", "").strip(),
        "port": port,
        "user": os.getenv("SMTP_USER", "").strip(),
        "password": os.getenv("SMTP_PASSWORD", ""),
        "starttls": _env_flag("SMTP_STARTTLS", True),
        "ssl": _env_flag("SMTP_SSL"),
        "from": os.getenv("MAIL_FROM", "").strip() or "FRAMEWORK <no-reply@localhost>",
    }


def mail_configured() -> bool:
    return bool(smtp_settings()["host"])


ENV_SECRET_KEYS = ("DOL_API_KEY", "OLLAMA_API_KEY", "OPENROUTER_API_KEY", "PERPLEXITY_API_KEY", "ANTHROPIC_API_KEY")
ENV_DEFAULTS = {
    "ANTHROPIC_MODEL": "claude-sonnet-5-5",
    "PERPLEXITY_ENABLED": "0",
    "NEWS_AGENCIES": "occupational-safety-and-health-administration",
    "NEWS_SYNC": "1",
    "NEWS_RETENTION_DAYS": "365",
}
ENV_ALLOWED_KEYS = set(ENV_SECRET_KEYS) | set(ENV_DEFAULTS)
_ENV_LINE_RE = re.compile(r"^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=")
_env_write_lock = threading.Lock()


def env_path() -> Path:
    return ROOT_DIR / ".env"


def env_example_path() -> Path:
    return ROOT_DIR / ".env.example"


def mask_secret(value: str | None) -> str | None:
    """Return a short masked preview of a secret key, never the full value."""
    v = (value or "").strip()
    if not v:
        return None
    if len(v) <= 6:
        return "••••"
    if v.startswith("sk-ant-") and len(v) > 12:
        return f"sk-ant-••••{v[-4:]}"
    if v.startswith("sk-or-") and len(v) > 12:
        return f"sk-or-••••{v[-4:]}"
    if v.startswith("pplx-") and len(v) > 10:
        return f"pplx-••••{v[-4:]}"
    return f"{v[:4]}••••{v[-4:]}" if len(v) >= 12 else f"••••{v[-4:]}"


def _retention_days_env() -> int:
    try:
        return max(1, int(os.getenv("NEWS_RETENTION_DAYS", "365").strip() or 365))
    except ValueError:
        return 365


def env_status() -> dict:
    """Read-only snapshot of reader/.env presence and masked/effective settings."""
    dol = dol_api_key()
    ollama = ollama_key()
    openrouter = openrouter_key()
    pplx = perplexity_api_key()
    ant = anthropic_key()
    return {
        "env_exists": env_path().exists(),
        "env_file": "reader/.env",
        "keys": {
            "DOL_API_KEY": {"configured": dol is not None, "masked": mask_secret(dol)},
            "OLLAMA_API_KEY": {"configured": ollama is not None, "masked": mask_secret(ollama)},
            "OPENROUTER_API_KEY": {"configured": openrouter is not None, "masked": mask_secret(openrouter)},
            "PERPLEXITY_API_KEY": {"configured": pplx is not None, "masked": mask_secret(pplx)},
            "PERPLEXITY_ENABLED": {
                "value": perplexity_enabled(),
                "raw": os.getenv("PERPLEXITY_ENABLED", ENV_DEFAULTS["PERPLEXITY_ENABLED"]).strip()
                or ENV_DEFAULTS["PERPLEXITY_ENABLED"],
                "default": False,
            },
            "ANTHROPIC_API_KEY": {"configured": ant is not None, "masked": mask_secret(ant)},
            "ANTHROPIC_MODEL": {
                "value": os.getenv("ANTHROPIC_MODEL", "").strip(),
                "default": ENV_DEFAULTS["ANTHROPIC_MODEL"],
            },
            "NEWS_AGENCIES": {
                "value": os.getenv("NEWS_AGENCIES", ENV_DEFAULTS["NEWS_AGENCIES"]).strip()
                or ENV_DEFAULTS["NEWS_AGENCIES"],
                "default": ENV_DEFAULTS["NEWS_AGENCIES"],
            },
            "NEWS_SYNC": {
                "value": news_sync_enabled(),
                "raw": os.getenv("NEWS_SYNC", ENV_DEFAULTS["NEWS_SYNC"]).strip()
                or ENV_DEFAULTS["NEWS_SYNC"],
                "default": True,
            },
            "NEWS_RETENTION_DAYS": {
                "value": _retention_days_env(),
                "default": 365,
            },
        },
    }


def _format_env_value(value: str) -> str:
    if any(ch in value for ch in ("\r", "\n", "\x00")):
        raise ValueError("Environment values cannot contain newlines or null bytes.")
    if value == "":
        return ""
    if any(ch.isspace() for ch in value) or "#" in value or '"' in value or "'" in value:
        escaped = value.replace("\\", "\\\\").replace('"', '\\"')
        return f'"{escaped}"'
    return value


def secure_env_file(path: Path | None = None) -> None:
    """Make reader/.env readable and writable by its owner only (register SEC-004). The app
    writes the file that way itself; this covers one made by hand (`cp .env.example .env`
    leaves it readable by everyone on the machine). Windows has no such file modes: there the
    file is protected by the permissions of the folder it is in."""
    target = path or env_path()
    if os.name != "posix":
        return
    try:
        mode = stat.S_IMODE(target.stat().st_mode)
        if mode & 0o077:
            os.chmod(target, mode & 0o700)
    except OSError:
        pass


def write_env_updates(updates: dict[str, str | None]) -> dict:
    """Create or update reader/.env atomically and apply changes to os.environ. The file is
    written owner-only: `mkstemp` creates the temporary file with mode 0600 before any key is
    in it, and that file then replaces reader/.env, so the keys are never readable by anyone
    else, not even for a moment, whatever mode the old file had."""
    cleaned: dict[str, str | None] = {}
    for key, val in updates.items():
        if key not in ENV_ALLOWED_KEYS:
            raise ValueError(f"Unsupported environment key: {key}")
        if val is None:
            cleaned[key] = None
        else:
            s = val.strip()
            _format_env_value(s)
            cleaned[key] = s if s else None

    with _env_write_lock:
        target = env_path()
        seed = target if target.exists() else env_example_path()
        lines = seed.read_text(encoding="utf-8").splitlines() if seed.exists() else []

        seen: set[str] = set()
        out_lines: list[str] = []
        for line in lines:
            m = _ENV_LINE_RE.match(line)
            if m and m.group(1) in cleaned:
                k = m.group(1)
                seen.add(k)
                v = cleaned[k]
                out_lines.append(f"{k}={_format_env_value(v or '')}")
            else:
                out_lines.append(line)

        for k, v in cleaned.items():
            if k not in seen:
                out_lines.append(f"{k}={_format_env_value(v or '')}")

        target.parent.mkdir(parents=True, exist_ok=True)
        payload = "\n".join(out_lines).rstrip("\n") + "\n"
        fd, tmp_name = tempfile.mkstemp(prefix=".env.", suffix=".tmp", dir=target.parent)
        tmp_path = Path(tmp_name)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                fh.write(payload)
            try:
                os.chmod(tmp_path, 0o600)
            except OSError:
                pass
            os.replace(tmp_path, target)
        except Exception:
            tmp_path.unlink(missing_ok=True)
            raise

        for k, v in cleaned.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v

        return env_status()


# --- Keys never reach a log (register SEC-004) ----------------------------------------------
#
# The DOL and GovInfo APIs take their key as a query parameter, and the HTTP client logs every
# request address at INFO ("HTTP Request: GET https://…?X-API-KEY=…"). Nothing prints that by
# default, but one `logging.basicConfig(level=logging.INFO)` anywhere would. So every log
# record made in this process has its keys removed before any handler sees it.

LOG_SECRET_KEYS = tuple(dict.fromkeys((
    *ENV_SECRET_KEYS, "BYOK_ENCRYPTION_KEY", "GOVINFO_API_KEY", "STRIPE_SECRET_KEY",
    "STRIPE_WEBHOOK_SECRET", "SMTP_PASSWORD", "INGEST_HEARTBEAT_URL",
)))
REDACTED = "[redacted]"
MIN_SECRET_CHARS = 8          # shorter values are not keys, and replacing them would mangle text
# The lookahead skips a value that is already the marker, so redacting twice changes nothing
# more: `_redact_record` relies on that to tell a cleaned record from one that still has a key.
_SECRET_PARAM_RE = re.compile(r"(?i)\b((?:x-api-key|api[_-]?key)=)(?!\[redacted\])[^&\s\"'<>)\]]+")


def redact_secrets(text: str) -> str:
    """`text` without any API key: the value of a key-carrying query parameter (`X-API-KEY=`,
    `api_key=`), and every configured key wherever it appears, plain or URL-encoded."""
    out = _SECRET_PARAM_RE.sub(lambda m: m.group(1) + REDACTED, text)
    for name in LOG_SECRET_KEYS:
        value = os.environ.get(name, "").strip()
        if len(value) < MIN_SECRET_CHARS:
            continue
        for form in {value, quote(value, safe="")}:
            if form in out:
                out = out.replace(form, REDACTED)
    return out


def _clean_log_arg(arg):
    if arg is None or isinstance(arg, (bool, int, float)):
        return arg
    try:
        text = arg if isinstance(arg, str) else str(arg)
    except Exception:
        return arg
    clean = redact_secrets(text)
    return arg if clean == text else clean


def _redact_record(record: logging.LogRecord) -> None:
    try:
        message = record.getMessage()
    except Exception:
        return                                      # a malformed record: logging reports it itself
    if redact_secrets(message) != message:
        # Clean the arguments in place first, so a formatter that reads `record.args` (the
        # server's access log does) still finds them; flatten only if a key is still there.
        args = record.args
        if isinstance(args, dict):
            record.args = {k: _clean_log_arg(v) for k, v in args.items()}
        elif isinstance(args, tuple):
            record.args = tuple(_clean_log_arg(a) for a in args)
        if isinstance(record.msg, str):
            record.msg = redact_secrets(record.msg)
        try:
            still = record.getMessage()
        except Exception:
            still = message
        if redact_secrets(still) != still:
            record.msg, record.args = redact_secrets(message), None
    if record.exc_info and record.exc_info[0] is not None and not record.exc_text:
        text = "".join(traceback.format_exception(*record.exc_info)).rstrip("\n")
        if redact_secrets(text) != text:
            record.exc_text = redact_secrets(text)  # formatters use this instead of re-formatting


def install_log_redaction() -> None:
    """Wrap the process's log-record factory so that no record carries an API key. Safe to
    call more than once."""
    current = logging.getLogRecordFactory()
    if getattr(current, "redacts_secrets", False):
        return

    def factory(*args, **kwargs) -> logging.LogRecord:
        record = current(*args, **kwargs)
        _redact_record(record)
        return record

    factory.redacts_secrets = True  # type: ignore[attr-defined]
    logging.setLogRecordFactory(factory)


secure_env_file()
install_log_redaction()
