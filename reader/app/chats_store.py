"""Per-account assistant threads (`chats.sqlite3`).

Durable, server-side home for the chat-first shell: one row per thread in `chat_threads`
(scoped by `user_id`, `'local'` in local mode, the account id in hosted mode) and one row
per turn in `chat_messages` (deleted with the thread). Included in critical backups
(`app.backup.CRITICAL_KINDS`) and cascade-deleted with a hosted account
(`accounts.delete_user`). Reads never create the file; the first write does.
"""
from __future__ import annotations

import json
import re
import sqlite3
import threading
import uuid
from contextlib import closing, contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator

from . import config, migrate

SCHEMA_VERSION = 1
WRITE_LOCK = threading.RLock()
LOCAL_USER = "local"
MAX_TITLE = 200
MAX_CONTENT = 100_000
_KIND_RE = re.compile(r"^[a-z][a-z0-9_]{0,31}$")
_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_ROLES = ("user", "assistant")
DEFAULT_TITLE = "New thread"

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
"""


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
        con.commit()
        return int(n)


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
