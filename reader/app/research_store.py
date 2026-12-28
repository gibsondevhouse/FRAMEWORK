"""External-web research cache and per-account daily quota (`research.sqlite3`).

`research_cache` stores normalized Perplexity responses with a TTL; `research_quota` counts
billable calls per account per UTC day (cache hits never touch it). The store is ephemeral
operational data: created on the first write, reads never create the file, not included in
critical backups, and wiped by deleting `DATA_DIR/research.sqlite3`.
"""
from __future__ import annotations

import json
import sqlite3
import threading
from contextlib import closing, contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Iterator

from . import config, migrate

SCHEMA_VERSION = 1
WRITE_LOCK = threading.RLock()

SCHEMA = """
CREATE TABLE IF NOT EXISTS research_cache (
    cache_key TEXT PRIMARY KEY,
    kind TEXT NOT NULL,                 -- web | summarize | admin
    query_norm TEXT NOT NULL,
    response_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_research_cache_expires ON research_cache(expires_at);
CREATE TABLE IF NOT EXISTS research_quota (
    user_id TEXT NOT NULL,
    day TEXT NOT NULL,                  -- UTC date YYYY-MM-DD
    count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, day)
);
"""


def db_path() -> Path:
    return config.DATA_DIR / "research.sqlite3"


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).replace(microsecond=0).isoformat()


def utcnow(now: datetime | None = None) -> datetime:
    return (now or datetime.now(timezone.utc)).astimezone(timezone.utc)


def connect(readonly: bool = False, path: Path | None = None) -> sqlite3.Connection | None:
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
    migrate.ensure("research", p)
    con = sqlite3.connect(p, timeout=5.0)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA busy_timeout=5000")
    migrate.init(con, "research")
    return con


@contextmanager
def read_con() -> Iterator[sqlite3.Connection | None]:
    con = connect(readonly=True)
    try:
        yield con
    finally:
        if con is not None:
            con.close()


def get_cached(cache_key: str, now: datetime | str | None = None) -> dict | None:
    """The unexpired cache row for `cache_key`, or None (reads never create the file)."""
    moment = utcnow(datetime.fromisoformat(now) if isinstance(now, str) else now)
    with read_con() as con:
        if con is None:
            return None
        try:
            row = con.execute(
                "SELECT cache_key, kind, query_norm, response_json, created_at, expires_at "
                "FROM research_cache WHERE cache_key = ?", (str(cache_key),)).fetchone()
        except sqlite3.Error:
            return None
    if row is None:
        return None
    try:
        expires = datetime.fromisoformat(str(row["expires_at"]))
    except ValueError:
        return None
    if expires <= moment:
        return None
    try:
        payload = json.loads(str(row["response_json"]))
    except ValueError:
        return None
    if not isinstance(payload, dict):
        return None
    return {
        "kind": str(row["kind"]),
        "query_norm": str(row["query_norm"]),
        "payload": payload,
        "created_at": str(row["created_at"]),
        "expires_at": str(row["expires_at"]),
    }


def put_cached(cache_key: str, kind: str, query_norm: str, payload: dict,
               ttl_sec: int = 86400, now: datetime | str | None = None) -> None:
    """Insert or replace a cache entry; a non-positive TTL stores nothing."""
    ttl = int(ttl_sec or 0)
    if ttl <= 0:
        return
    moment = utcnow(datetime.fromisoformat(now) if isinstance(now, str) else now)
    created = _iso(moment)
    expires = _iso(moment + timedelta(seconds=ttl))
    body = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    con = connect()
    if con is None:
        return
    with WRITE_LOCK, closing(con):
        con.execute(
            "INSERT INTO research_cache (cache_key, kind, query_norm, response_json, created_at, expires_at) "
            "VALUES (?,?,?,?,?,?) ON CONFLICT(cache_key) DO UPDATE SET "
            "kind = excluded.kind, query_norm = excluded.query_norm, response_json = excluded.response_json, "
            "created_at = excluded.created_at, expires_at = excluded.expires_at",
            (str(cache_key), str(kind), str(query_norm), body, created, expires))
        con.commit()


def quota_used(user_id: str | int, day: str) -> int:
    with read_con() as con:
        if con is None:
            return 0
        try:
            row = con.execute("SELECT count FROM research_quota WHERE user_id = ? AND day = ?",
                              (str(user_id), str(day))).fetchone()
        except sqlite3.Error:
            return 0
    return int(row["count"]) if row is not None else 0


def quota_remaining(user_id: str | int, day: str, limit: int) -> int | None:
    """Remaining calls for the UTC day; None when the limit is unlimited (<= 0)."""
    if int(limit) <= 0:
        return None
    return max(0, int(limit) - quota_used(user_id, day))


def consume_quota(user_id: str | int, day: str, limit: int) -> bool:
    """Atomically check and increment today's count. Returns False when exhausted.

    The SELECT + UPSERT run in one `BEGIN IMMEDIATE` transaction under `WRITE_LOCK`, so two
    concurrent requests can never both slip past the limit. `limit <= 0` means unlimited."""
    cap = int(limit)
    con = connect()
    if con is None:
        return False
    with WRITE_LOCK, closing(con):
        con.execute("BEGIN IMMEDIATE")
        try:
            row = con.execute("SELECT count FROM research_quota WHERE user_id = ? AND day = ?",
                              (str(user_id), str(day))).fetchone()
            used = int(row["count"]) if row is not None else 0
            if cap > 0 and used >= cap:
                con.rollback()
                return False
            con.execute(
                "INSERT INTO research_quota (user_id, day, count) VALUES (?,?,1) "
                "ON CONFLICT(user_id, day) DO UPDATE SET count = count + 1",
                (str(user_id), str(day)))
            con.commit()
            return True
        except Exception:
            con.rollback()
            raise


def usage_stats(user_id: str | int, now: datetime | str | None = None) -> dict[str, int]:
    """Read-only cache count and 30-day billable research call count (never creates the file)."""
    moment = utcnow(datetime.fromisoformat(now) if isinstance(now, str) else now)
    now_iso = _iso(moment)
    cutoff_day = (moment - timedelta(days=29)).strftime("%Y-%m-%d")
    cached_entries = 0
    billable_30d = 0
    with read_con() as con:
        if con is not None:
            try:
                c_row = con.execute(
                    "SELECT COUNT(*) AS n FROM research_cache WHERE expires_at > ?",
                    (now_iso,),
                ).fetchone()
                cached_entries = int(c_row["n"]) if c_row is not None else 0
                q_row = con.execute(
                    "SELECT COALESCE(SUM(count), 0) AS n FROM research_quota WHERE user_id = ? AND day >= ?",
                    (str(user_id), cutoff_day),
                ).fetchone()
                billable_30d = int(q_row["n"]) if q_row is not None else 0
            except sqlite3.Error:
                return {"cached_entries": 0, "billable_30d": 0}
    return {"cached_entries": cached_entries, "billable_30d": billable_30d}


def clear_cache() -> int:
    """Delete all cached external-web research responses; no-op when the store is absent."""
    if not db_path().exists():
        return 0
    con = connect()
    if con is None:
        return 0
    with WRITE_LOCK, closing(con):
        n = con.execute("DELETE FROM research_cache").rowcount
        con.commit()
        return int(n)
