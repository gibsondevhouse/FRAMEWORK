"""Per-account assistant threads (`chats.sqlite3`).

Durable, server-side home for the chat-first shell: one row per thread in `chat_threads`
(scoped by `user_id`, `'local'` in local mode, the account id in hosted mode) and one row
per turn in `chat_messages` (deleted with the thread). Included in critical backups
(`app.backup.CRITICAL_KINDS`) and cascade-deleted with a hosted account
(`accounts.delete_user`). Reads never create the file; the first write does.
"""
from __future__ import annotations

import csv
import io
import json
import re
import sqlite3
import threading
import uuid
from contextlib import closing, contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterator

from . import config, migrate

SCHEMA_VERSION = 2
WRITE_LOCK = threading.RLock()
LOCAL_USER = "local"
MAX_TITLE = 200
MAX_CONTENT = 100_000
_KIND_RE = re.compile(r"^[a-z][a-z0-9_]{0,31}$")
_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_ROLES = ("user", "assistant")
DEFAULT_TITLE = "New thread"

MIGRATION_2_SQL = """
CREATE TABLE IF NOT EXISTS assistant_usage (
    user_id TEXT NOT NULL DEFAULT 'local', -- 'local' locally, or the hosted account id
    day TEXT NOT NULL, -- UTC date YYYY-MM-DD
    provider TEXT NOT NULL, -- ollama | openrouter | anthropic
    model TEXT NOT NULL, -- provider model id
    key_source TEXT NOT NULL DEFAULT 'platform', -- platform | byok
    requests INTEGER NOT NULL DEFAULT 0,
    tool_calls INTEGER NOT NULL DEFAULT 0,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, day, provider, model, key_source)
);
CREATE INDEX IF NOT EXISTS idx_assistant_usage_user_day ON assistant_usage(user_id, day DESC);
CREATE TABLE IF NOT EXISTS assistant_settings (
    user_id TEXT PRIMARY KEY, -- 'local' locally, or the hosted account id
    settings_json TEXT NOT NULL DEFAULT '{}', -- validated controller, context and budget JSON
    updated_at TEXT NOT NULL
);
"""

SCHEMA = """
CREATE TABLE IF NOT EXISTS chat_threads (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL DEFAULT 'local',
    title TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'chat',
    pinned INTEGER NOT NULL DEFAULT 0,
    context_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chat_threads_user ON chat_threads(user_id, pinned DESC, updated_at DESC);
CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    thread_id TEXT NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    meta_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chat_messages_thread ON chat_messages(thread_id, id ASC);
""" + MIGRATION_2_SQL

DEFAULT_ASSISTANT_SETTINGS: dict[str, Any] = {
    "provider_priority": "ollama_first",
    "default_model": "",
    "auto_fallback": True,
    "max_tool_rounds": 10,
    "max_output_tokens": 8000,
    "max_context_chars": 120000,
    "max_history_turns": 20,
    "overflow_strategy": "compact",
    "include_open_document": True,
    "include_workspace_pins": False,
    "daily_token_cap": 0,
    "monthly_token_cap": 0,
    "cap_mode": "soft",
}


def db_path() -> Path:
    return config.DATA_DIR / "chats.sqlite3"


def now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def connect(readonly: bool = False, path: Path | None = None) -> sqlite3.Connection | None:
    """A connection to `chats.sqlite3`. Readers get None when the file is absent (reads never
    create it); writers call `migrate.ensure('chats', path)` first."""
    p = Path(path) if path is not None else db_path()
    if readonly:
        if not migrate.readable_store(p):
            return None
        con: sqlite3.Connection | None = None
        try:
            con = sqlite3.connect(f"{p.resolve().as_uri()}?mode=ro", uri=True, timeout=5.0)
            con.row_factory = sqlite3.Row
            con.execute("PRAGMA query_only=ON")
            con.execute("PRAGMA busy_timeout=5000")
        except sqlite3.Error:
            if con is not None:
                con.close()
            return None
        return con
    p.parent.mkdir(parents=True, exist_ok=True)
    migrate.ensure("chats", p)
    con = sqlite3.connect(p, timeout=5.0)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys=ON")
    con.execute("PRAGMA busy_timeout=5000")
    migrate.init(con, "chats")
    return con


@contextmanager
def read_con() -> Iterator[sqlite3.Connection | None]:
    con = connect(readonly=True)
    try:
        yield con
    finally:
        if con is not None:
            con.close()


def _clean_title(raw: str | None, *, fallback: str = DEFAULT_TITLE) -> str:
    text = " ".join(str(raw or "").split())[:MAX_TITLE].strip()
    return text or fallback


def _clean_kind(raw: str | None) -> str:
    kind = str(raw or "chat").strip().lower()
    if not _KIND_RE.fullmatch(kind):
        raise ValueError("kind must be a short lowercase word such as 'chat' or 'digest'")
    return kind


def _clean_context(raw: object) -> str:
    if raw is None:
        return "{}"
    if not isinstance(raw, dict):
        raise ValueError("context must be a JSON object")
    try:
        text = json.dumps(raw, sort_keys=True)
    except (TypeError, ValueError) as exc:
        raise ValueError("context must be JSON-serializable") from exc
    if len(text) > 4000:
        raise ValueError("context is too large")
    return text


def _thread_dict(row: sqlite3.Row) -> dict:
    try:
        context = json.loads(row["context_json"] or "{}")
    except ValueError:
        context = {}
    try:
        count = int(row["message_count"])
    except (KeyError, IndexError, TypeError, ValueError):
        count = 0
    return {
        "id": row["id"],
        "title": row["title"],
        "kind": row["kind"],
        "pinned": bool(row["pinned"]),
        "context": context if isinstance(context, dict) else {},
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        "message_count": count,
    }


def _message_dict(row: sqlite3.Row) -> dict:
    try:
        meta = json.loads(row["meta_json"] or "{}")
    except ValueError:
        meta = {}
    return {
        "id": int(row["id"]),
        "thread_id": row["thread_id"],
        "role": row["role"],
        "content": row["content"],
        "meta": meta if isinstance(meta, dict) else {},
        "created_at": row["created_at"],
    }


_LIST_SQL = (
    "SELECT t.id, t.title, t.kind, t.pinned, t.context_json, t.created_at, t.updated_at, "
    "(SELECT count(*) FROM chat_messages m WHERE m.thread_id = t.id) AS message_count "
    "FROM chat_threads t WHERE t.user_id = ? "
    "ORDER BY t.pinned DESC, t.updated_at DESC, t.id DESC"
)


def list_threads(user_id: str = LOCAL_USER) -> list[dict]:
    with read_con() as con:
        if con is None:
            return []
        return [_thread_dict(r) for r in con.execute(_LIST_SQL, (str(user_id),))]


def count(user_id: str = LOCAL_USER) -> int:
    with read_con() as con:
        if con is None:
            return 0
        row = con.execute("SELECT count(*) FROM chat_threads WHERE user_id = ?", (str(user_id),)).fetchone()
        return int(row[0]) if row else 0


def get_thread(user_id: str, thread_id: str) -> dict | None:
    with read_con() as con:
        if con is None:
            return None
        row = con.execute(
            "SELECT t.id, t.title, t.kind, t.pinned, t.context_json, t.created_at, t.updated_at, "
            "(SELECT count(*) FROM chat_messages m WHERE m.thread_id = t.id) AS message_count "
            "FROM chat_threads t WHERE t.id = ? AND t.user_id = ?",
            (str(thread_id), str(user_id))).fetchone()
        if row is None:
            return None
        thread = _thread_dict(row)
        thread["messages"] = [
            _message_dict(m) for m in con.execute(
                "SELECT id, thread_id, role, content, meta_json, created_at FROM chat_messages "
                "WHERE thread_id = ? ORDER BY id ASC", (str(thread_id),))]
        return thread


def create_thread(user_id: str, *, title: str | None = None, kind: str = "chat",
                  pinned: bool = False, context: dict | None = None,
                  thread_id: str | None = None) -> dict:
    tid = str(thread_id or uuid.uuid4().hex[:12])
    if not _ID_RE.fullmatch(tid):
        raise ValueError("thread id must be 1-64 characters of letters, digits, '-' or '_'")
    clean_title = _clean_title(title)
    clean_kind = _clean_kind(kind)
    ctx_json = _clean_context(context)
    now = now_iso()
    con = connect()
    if con is None:                                  # pragma: no cover - writer connect never None
        raise RuntimeError("could not open chats.sqlite3")
    with WRITE_LOCK, closing(con):
        con.execute(
            "INSERT INTO chat_threads (id, user_id, title, kind, pinned, context_json, created_at, updated_at) "
            "VALUES (?,?,?,?,?,?,?,?)",
            (tid, str(user_id), clean_title, clean_kind, 1 if pinned else 0, ctx_json, now, now))
        con.commit()
    thread = get_thread(user_id, tid)
    assert thread is not None
    return thread


def update_thread(user_id: str, thread_id: str, *, title: str | None = None,
                  pinned: bool | None = None, context: dict | None = None) -> dict | None:
    con = connect()
    if con is None:                                  # pragma: no cover
        raise RuntimeError("could not open chats.sqlite3")
    sets: list[str] = []
    args: list[object] = []
    if title is not None:
        clean = _clean_title(title)
        if not clean:
            raise ValueError("title cannot be empty")
        sets.append("title = ?")
        args.append(clean)
    if pinned is not None:
        sets.append("pinned = ?")
        args.append(1 if pinned else 0)
    if context is not None:
        sets.append("context_json = ?")
        args.append(_clean_context(context))
    if not sets:
        return get_thread(user_id, thread_id)
    sets.append("updated_at = ?")
    args.append(now_iso())
    with WRITE_LOCK, closing(con):
        cur = con.execute(
            f"UPDATE chat_threads SET {', '.join(sets)} WHERE id = ? AND user_id = ?",
            (*args, str(thread_id), str(user_id)))
        con.commit()
        if cur.rowcount == 0:
            return None
    return get_thread(user_id, thread_id)


def delete_thread(user_id: str, thread_id: str) -> bool:
    if not db_path().exists():
        return False
    con = connect()
    if con is None:                                  # pragma: no cover
        raise RuntimeError("could not open chats.sqlite3")
    with WRITE_LOCK, closing(con):
        owner = con.execute("SELECT 1 FROM chat_threads WHERE id = ? AND user_id = ?",
                            (str(thread_id), str(user_id))).fetchone()
        if owner is None:
            return False
        con.execute("DELETE FROM chat_messages WHERE thread_id = ?", (str(thread_id),))
        n = con.execute("DELETE FROM chat_threads WHERE id = ? AND user_id = ?",
                        (str(thread_id), str(user_id))).rowcount
        con.commit()
        return n > 0


def append_message(user_id: str, thread_id: str, role: str, content: str, *,
                   meta: dict | None = None) -> dict | None:
    if role not in _ROLES:
        raise ValueError("role must be 'user' or 'assistant'")
    text = str(content or "")[:MAX_CONTENT]
    if not text.strip():
        return None
    try:
        meta_json = json.dumps(meta or {}, sort_keys=True)
    except (TypeError, ValueError):
        meta_json = "{}"
    now = now_iso()
    con = connect()
    if con is None:                                  # pragma: no cover
        raise RuntimeError("could not open chats.sqlite3")
    with WRITE_LOCK, closing(con):
        thread = con.execute(
            "SELECT title FROM chat_threads WHERE id = ? AND user_id = ?",
            (str(thread_id), str(user_id))).fetchone()
        if thread is None:
            return None
        cur = con.execute(
            "INSERT INTO chat_messages (thread_id, role, content, meta_json, created_at) VALUES (?,?,?,?,?)",
            (str(thread_id), role, text, meta_json, now))
        title = thread["title"]
        if role == "user" and title in ("", DEFAULT_TITLE):
            con.execute("UPDATE chat_threads SET title = ?, updated_at = ? WHERE id = ?",
                        (_clean_title(text, fallback=DEFAULT_TITLE), now, str(thread_id)))
        else:
            con.execute("UPDATE chat_threads SET updated_at = ? WHERE id = ?", (now, str(thread_id)))
        con.commit()
        mid = int(cur.lastrowid or 0)
    return {"id": mid, "thread_id": str(thread_id), "role": role, "content": text,
            "meta": meta or {}, "created_at": now}


def delete_for_user(user_id: str) -> int:
    """Delete every thread (and message) owned by `user_id`; a no-op when the store is absent."""
    if not db_path().exists():
        return 0
    con = connect()
    if con is None:                                  # pragma: no cover
        raise RuntimeError("could not open chats.sqlite3")
    with WRITE_LOCK, closing(con):
        con.execute(
            "DELETE FROM chat_messages WHERE thread_id IN (SELECT id FROM chat_threads WHERE user_id = ?)",
            (str(user_id),))
        n = con.execute("DELETE FROM chat_threads WHERE user_id = ?", (str(user_id),)).rowcount
        con.execute("DELETE FROM assistant_usage WHERE user_id = ?", (str(user_id),))
        con.execute("DELETE FROM assistant_settings WHERE user_id = ?", (str(user_id),))
        con.commit()
        return int(n)


# ---------------------------------------------------------------------------
# Assistant controller settings & usage ledger (schema v2)
# ---------------------------------------------------------------------------

def _clamp_int(val: Any, fallback: int, lo: int, hi: int) -> int:
    try:
        n = int(val)
    except (TypeError, ValueError):
        return fallback
    return max(lo, min(hi, n))


def _nonneg_int(val: Any, fallback: int) -> int:
    try:
        n = int(val)
    except (TypeError, ValueError):
        return fallback
    return max(0, min(1_000_000_000, n))


def normalize_assistant_settings(raw: dict[str, Any] | None, base: dict[str, Any] | None = None) -> dict[str, Any]:
    """Validate and clamp a partial or full controller settings object."""
    merged = dict(DEFAULT_ASSISTANT_SETTINGS if base is None else base)
    if not isinstance(raw, dict):
        return merged

    if "provider_priority" in raw:
        merged["provider_priority"] = (
            "openrouter_first" if str(raw["provider_priority"]) == "openrouter_first" else "ollama_first"
        )
    if "default_model" in raw:
        merged["default_model"] = str(raw["default_model"] or "").strip()[:120]
    if "auto_fallback" in raw:
        merged["auto_fallback"] = bool(raw["auto_fallback"])
    if "max_tool_rounds" in raw:
        merged["max_tool_rounds"] = _clamp_int(raw["max_tool_rounds"], int(merged["max_tool_rounds"]), 1, 20)
    if "max_output_tokens" in raw:
        merged["max_output_tokens"] = _clamp_int(raw["max_output_tokens"], int(merged["max_output_tokens"]), 512, 16384)
    if "max_context_chars" in raw:
        merged["max_context_chars"] = _clamp_int(raw["max_context_chars"], int(merged["max_context_chars"]), 10000, 240000)
    if "max_history_turns" in raw:
        merged["max_history_turns"] = _clamp_int(raw["max_history_turns"], int(merged["max_history_turns"]), 2, 60)
    if "overflow_strategy" in raw:
        merged["overflow_strategy"] = (
            "sliding_window" if str(raw["overflow_strategy"]) == "sliding_window" else "compact"
        )
    if "include_open_document" in raw:
        merged["include_open_document"] = bool(raw["include_open_document"])
    if "include_workspace_pins" in raw:
        merged["include_workspace_pins"] = bool(raw["include_workspace_pins"])
    if "daily_token_cap" in raw:
        merged["daily_token_cap"] = _nonneg_int(raw["daily_token_cap"], int(merged["daily_token_cap"]))
    if "monthly_token_cap" in raw:
        merged["monthly_token_cap"] = _nonneg_int(raw["monthly_token_cap"], int(merged["monthly_token_cap"]))
    if "cap_mode" in raw:
        merged["cap_mode"] = "hard" if str(raw["cap_mode"]) == "hard" else "soft"
    return merged


def _today_utc(today: str | None = None) -> str:
    if today and re.fullmatch(r"\d{4}-\d{2}-\d{2}", today):
        return today
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def get_assistant_settings(user_id: str = LOCAL_USER) -> dict[str, Any]:
    """Read persisted controller settings for `user_id` without creating `chats.sqlite3`."""
    with read_con() as con:
        if con is None:
            return dict(DEFAULT_ASSISTANT_SETTINGS)
        try:
            row = con.execute(
                "SELECT settings_json FROM assistant_settings WHERE user_id = ?",
                (str(user_id or LOCAL_USER),),
            ).fetchone()
        except sqlite3.Error:
            return dict(DEFAULT_ASSISTANT_SETTINGS)
    if row is None:
        return dict(DEFAULT_ASSISTANT_SETTINGS)
    try:
        parsed = json.loads(str(row["settings_json"] or "{}"))
    except ValueError:
        return dict(DEFAULT_ASSISTANT_SETTINGS)
    return normalize_assistant_settings(parsed if isinstance(parsed, dict) else {})


def save_assistant_settings(user_id: str, patch: dict[str, Any]) -> dict[str, Any]:
    """Merge `patch` into `user_id`'s controller settings and persist in `chats.sqlite3`."""
    owner = str(user_id or LOCAL_USER)
    current = get_assistant_settings(owner)
    updated = normalize_assistant_settings(patch, base=current)
    encoded = json.dumps(updated, sort_keys=True)
    now = now_iso()
    con = connect()
    if con is None:                                  # pragma: no cover
        raise RuntimeError("could not open chats.sqlite3")
    with WRITE_LOCK, closing(con):
        con.execute(
            "INSERT INTO assistant_settings (user_id, settings_json, updated_at) VALUES (?,?,?) "
            "ON CONFLICT(user_id) DO UPDATE SET settings_json = excluded.settings_json, "
            "updated_at = excluded.updated_at",
            (owner, encoded, now),
        )
        con.commit()
    return updated


def record_assistant_usage(
    user_id: str,
    *,
    provider: str,
    model: str,
    key_source: str = "platform",
    input_tokens: int = 0,
    output_tokens: int = 0,
    tool_calls: int = 0,
    requests: int = 1,
    day: str | None = None,
) -> None:
    """Upsert one turn's token and request counts into `assistant_usage`."""
    owner = str(user_id or LOCAL_USER)
    day_str = _today_utc(day)
    prov = (str(provider or "unknown").strip().lower() or "unknown")[:32]
    mdl = (str(model or "unknown").strip() or "unknown")[:120]
    src = "byok" if str(key_source or "").strip().lower() == "byok" else "platform"
    in_tok = max(0, int(input_tokens or 0))
    out_tok = max(0, int(output_tokens or 0))
    t_calls = max(0, int(tool_calls or 0))
    reqs = max(0, int(requests or 0))
    now = now_iso()
    con = connect()
    if con is None:                                  # pragma: no cover
        raise RuntimeError("could not open chats.sqlite3")
    with WRITE_LOCK, closing(con):
        con.execute(
            "INSERT INTO assistant_usage "
            "(user_id, day, provider, model, key_source, requests, tool_calls, input_tokens, output_tokens, updated_at) "
            "VALUES (?,?,?,?,?,?,?,?,?,?) "
            "ON CONFLICT(user_id, day, provider, model, key_source) DO UPDATE SET "
            "requests = requests + excluded.requests, "
            "tool_calls = tool_calls + excluded.tool_calls, "
            "input_tokens = input_tokens + excluded.input_tokens, "
            "output_tokens = output_tokens + excluded.output_tokens, "
            "updated_at = excluded.updated_at",
            (owner, day_str, prov, mdl, src, reqs, t_calls, in_tok, out_tok, now),
        )
        con.commit()


def _bucket() -> dict[str, int]:
    return {"requests": 0, "tool_calls": 0, "input_tokens": 0, "output_tokens": 0, "total_tokens": 0}


def _add_bucket(b: dict[str, int], reqs: int, tools: int, in_tok: int, out_tok: int) -> None:
    b["requests"] += reqs
    b["tool_calls"] += tools
    b["input_tokens"] += in_tok
    b["output_tokens"] += out_tok
    b["total_tokens"] += in_tok + out_tok


def usage_summary(user_id: str = LOCAL_USER, today: str | None = None) -> dict[str, Any]:
    """Read-only aggregated token/request ledger for `user_id`."""
    day_str = _today_utc(today)
    month_prefix = day_str[:7]
    cutoff_30 = (datetime.strptime(day_str, "%Y-%m-%d").replace(tzinfo=timezone.utc) - timedelta(days=29)).strftime("%Y-%m-%d")
    today_b = _bucket()
    month_b = _bucket()
    all_b = _bucket()
    by_provider: dict[str, dict[str, Any]] = {}
    by_model: dict[tuple[str, str, str], dict[str, Any]] = {}
    month_by_model: dict[tuple[str, str, str], dict[str, Any]] = {}
    daily_map: dict[str, dict[str, Any]] = {}
    daily_by_model: list[dict[str, Any]] = []

    rows: list[sqlite3.Row] = []
    with read_con() as con:
        if con is not None:
            try:
                rows = con.execute(
                    "SELECT day, provider, model, key_source, requests, tool_calls, input_tokens, output_tokens "
                    "FROM assistant_usage WHERE user_id = ? ORDER BY day DESC, provider ASC, model ASC",
                    (str(user_id or LOCAL_USER),),
                ).fetchall()
            except sqlite3.Error:
                rows = []

    for r in rows:
        d = str(r["day"])
        prov = str(r["provider"])
        mdl = str(r["model"])
        src = str(r["key_source"])
        reqs = int(r["requests"] or 0)
        tools = int(r["tool_calls"] or 0)
        in_tok = int(r["input_tokens"] or 0)
        out_tok = int(r["output_tokens"] or 0)

        _add_bucket(all_b, reqs, tools, in_tok, out_tok)
        mk = (prov, mdl, src)
        if d.startswith(month_prefix):
            _add_bucket(month_b, reqs, tools, in_tok, out_tok)
            mmb = month_by_model.setdefault(mk, {"provider": prov, "model": mdl, "key_source": src, **_bucket()})
            _add_bucket(mmb, reqs, tools, in_tok, out_tok)
        if d == day_str:
            _add_bucket(today_b, reqs, tools, in_tok, out_tok)

        pb = by_provider.setdefault(prov, {"provider": prov, **_bucket()})
        _add_bucket(pb, reqs, tools, in_tok, out_tok)

        mb = by_model.setdefault(mk, {"provider": prov, "model": mdl, "key_source": src, **_bucket()})
        _add_bucket(mb, reqs, tools, in_tok, out_tok)

        if d >= cutoff_30:
            db = daily_map.setdefault(d, {"day": d, **_bucket()})
            _add_bucket(db, reqs, tools, in_tok, out_tok)
        if d.startswith(month_prefix) or d >= cutoff_30:
            daily_by_model.append({
                "day": d,
                "provider": prov,
                "model": mdl,
                "requests": reqs,
                "tool_calls": tools,
                "input_tokens": in_tok,
                "output_tokens": out_tok,
                "total_tokens": in_tok + out_tok,
            })

    daily_by_model.sort(key=lambda x: (str(x["day"]), -int(x["total_tokens"]), str(x["model"])))

    return {
        "day": day_str,
        "month_key": month_prefix,
        "today": today_b,
        "month": month_b,
        "all_time": all_b,
        "by_provider": sorted(by_provider.values(), key=lambda x: (-int(x["total_tokens"]), str(x["provider"]))),
        "by_model": sorted(by_model.values(), key=lambda x: (-int(x["total_tokens"]), str(x["provider"]), str(x["model"]))),
        "month_by_model": sorted(month_by_model.values(), key=lambda x: (-int(x["total_tokens"]), str(x["provider"]), str(x["model"]))),
        "daily": sorted(daily_map.values(), key=lambda x: str(x["day"]), reverse=True),
        "daily_by_model": daily_by_model,
    }


def reset_usage(user_id: str = LOCAL_USER) -> int:
    """Clear all `assistant_usage` rows owned by `user_id`."""
    if not db_path().exists():
        return 0
    con = connect()
    if con is None:                                  # pragma: no cover
        raise RuntimeError("could not open chats.sqlite3")
    with WRITE_LOCK, closing(con):
        n = con.execute("DELETE FROM assistant_usage WHERE user_id = ?", (str(user_id or LOCAL_USER),)).rowcount
        con.commit()
        return int(n)


def export_usage(user_id: str = LOCAL_USER, fmt: str = "csv") -> tuple[str, str, str]:
    """Export raw `assistant_usage` rows for `user_id` as CSV or JSON."""
    kind = fmt.strip().lower()
    rows: list[dict[str, Any]] = []
    with read_con() as con:
        if con is not None:
            try:
                raw_rows = con.execute(
                    "SELECT day, provider, model, key_source, requests, tool_calls, input_tokens, output_tokens, updated_at "
                    "FROM assistant_usage WHERE user_id = ? ORDER BY day DESC, provider ASC, model ASC",
                    (str(user_id or LOCAL_USER),),
                ).fetchall()
                for r in raw_rows:
                    in_t = int(r["input_tokens"] or 0)
                    out_t = int(r["output_tokens"] or 0)
                    rows.append({
                        "day": str(r["day"]),
                        "provider": str(r["provider"]),
                        "model": str(r["model"]),
                        "key_source": str(r["key_source"]),
                        "requests": int(r["requests"] or 0),
                        "tool_calls": int(r["tool_calls"] or 0),
                        "input_tokens": in_t,
                        "output_tokens": out_t,
                        "total_tokens": in_t + out_t,
                        "updated_at": str(r["updated_at"]),
                    })
            except sqlite3.Error:
                rows = []
    if kind == "json":
        summary = usage_summary(user_id)
        payload = {"summary": summary, "rows": rows}
        return (
            "framework-assistant-usage.json",
            "application/json",
            json.dumps(payload, indent=2, ensure_ascii=False) + "\n",
        )
    if kind == "csv":
        def _csv_cell(val: object) -> object:
            if isinstance(val, str) and val and val[0] in ("=", "+", "-", "@", "\t", "\r"):
                return "'" + val
            return val

        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(["day", "provider", "model", "key_source", "requests", "tool_calls", "input_tokens", "output_tokens", "total_tokens", "updated_at"])
        for row in rows:
            writer.writerow([
                _csv_cell(row["day"]), _csv_cell(row["provider"]), _csv_cell(row["model"]), _csv_cell(row["key_source"]),
                row["requests"], row["tool_calls"], row["input_tokens"],
                row["output_tokens"], row["total_tokens"], _csv_cell(row["updated_at"]),
            ])
        return "framework-assistant-usage.csv", "text/csv; charset=utf-8", buf.getvalue()
    raise ValueError("format must be 'csv' or 'json'")


def export_thread(user_id: str, thread_id: str, fmt: str = "json") -> tuple[str, str, str] | None:
    """(filename, media type, body) for a thread export, or None when not found / not owned."""
    thread = get_thread(user_id, thread_id)
    if thread is None:
        return None
    slug = re.sub(r"[^a-z0-9]+", "-", thread["title"].lower()).strip("-")[:48] or "thread"
    if fmt == "json":
        payload = {
            "id": thread["id"],
            "title": thread["title"],
            "kind": thread["kind"],
            "pinned": thread["pinned"],
            "created_at": thread["created_at"],
            "updated_at": thread["updated_at"],
            "messages": [{"role": m["role"], "content": m["content"], "created_at": m["created_at"]}
                         for m in thread.get("messages", [])],
        }
        return f"thread-{slug}.json", "application/json", json.dumps(payload, indent=2, ensure_ascii=False) + "\n"
    if fmt in ("md", "markdown"):
        lines = [f"# {thread['title']}", "",
                 f"_Exported from FRAMEWORK — {thread['created_at']} → {thread['updated_at']}_", ""]
        for m in thread.get("messages", []):
            heading = "User" if m["role"] == "user" else "Assistant"
            lines += [f"## {heading}", "", m["content"], ""]
        return f"thread-{slug}.md", "text/markdown; charset=utf-8", "\n".join(lines).rstrip() + "\n"
    raise ValueError("format must be 'json' or 'md'")
