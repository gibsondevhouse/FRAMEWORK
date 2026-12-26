"""Per-account whole-title follows (`follows.sqlite3`).

A follow is one unit the server serves: one CFR title, one U.S.C. title, or the Constitution.
`follows` holds the followed targets; `follow_seen` holds each follow's unread watermark as the
highest `changes.id` the account has seen for that unit (unread = a change row whose id is
greater than the watermark). Scoped by `user_id` (`'local'` in local mode, the account id in
hosted mode), included in critical backups, and cascade-deleted with a hosted account. Reads
never create the file.
"""
from __future__ import annotations

import sqlite3
import threading
from contextlib import closing, contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator

from . import config, migrate

SCHEMA_VERSION = 1
WRITE_LOCK = threading.RLock()
LOCAL_USER = "local"
FOLLOW_CORPORA = ("cfr", "usc", "constitution")

SCHEMA = """
CREATE TABLE IF NOT EXISTS follows (
    user_id TEXT NOT NULL DEFAULT 'local',
    corpus TEXT NOT NULL,               -- cfr | usc | constitution
    unit TEXT NOT NULL,                 -- title number (string) or 'constitution'
    label TEXT NOT NULL DEFAULT '',     -- display label, e.g. '29 CFR'
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, corpus, unit)
);
CREATE INDEX IF NOT EXISTS idx_follows_user ON follows(user_id, created_at);
CREATE TABLE IF NOT EXISTS follow_seen (
    user_id TEXT NOT NULL DEFAULT 'local',
    corpus TEXT NOT NULL,
    unit TEXT NOT NULL,
    seen_change_id INTEGER NOT NULL DEFAULT 0,  -- highest changes.id marked read
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, corpus, unit)
);
"""


def db_path() -> Path:
    return config.DATA_DIR / "follows.sqlite3"


def now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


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
    migrate.ensure("follows", p)
    con = sqlite3.connect(p, timeout=5.0)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA busy_timeout=5000")
    migrate.init(con, "follows")
    return con


@contextmanager
def read_con() -> Iterator[sqlite3.Connection | None]:
    con = connect(readonly=True)
    try:
        yield con
    finally:
        if con is not None:
            con.close()


def _follow_dict(row: sqlite3.Row) -> dict:
    return {
        "corpus": row["corpus"],
        "unit": row["unit"],
        "label": row["label"],
        "created_at": row["created_at"],
        "seen_change_id": int(row["seen_change_id"] or 0),
    }


_LIST_SQL = (
    "SELECT f.corpus, f.unit, f.label, f.created_at, COALESCE(s.seen_change_id, 0) AS seen_change_id "
    "FROM follows f LEFT JOIN follow_seen s "
    "ON s.user_id = f.user_id AND s.corpus = f.corpus AND s.unit = f.unit "
    "WHERE f.user_id = ? ORDER BY f.created_at ASC, f.corpus ASC, f.unit ASC"
)


def list_follows(user_id: str = LOCAL_USER) -> list[dict]:
    with read_con() as con:
        if con is None:
            return []
        return [_follow_dict(r) for r in con.execute(_LIST_SQL, (str(user_id),))]


def get_follow(user_id: str, corpus: str, unit: str) -> dict | None:
    with read_con() as con:
        if con is None:
            return None
        row = con.execute(
            "SELECT f.corpus, f.unit, f.label, f.created_at, COALESCE(s.seen_change_id, 0) AS seen_change_id "
            "FROM follows f LEFT JOIN follow_seen s "
            "ON s.user_id = f.user_id AND s.corpus = f.corpus AND s.unit = f.unit "
            "WHERE f.user_id = ? AND f.corpus = ? AND f.unit = ?",
            (str(user_id), str(corpus), str(unit))).fetchone()
        return _follow_dict(row) if row is not None else None


def add_follow(user_id: str, corpus: str, unit: str, label: str,
               seen_change_id: int = 0) -> dict:
    """Record a follow and its initial watermark (follows start from now when the caller passes
    the unit's current max change id). Idempotent: an existing follow keeps its watermark."""
    now = now_iso()
    con = connect()
    if con is None:                                  # pragma: no cover
        raise RuntimeError("could not open follows.sqlite3")
    with WRITE_LOCK, closing(con):
        con.execute(
            "INSERT OR IGNORE INTO follows (user_id, corpus, unit, label, created_at) VALUES (?,?,?,?,?)",
            (str(user_id), str(corpus), str(unit), str(label), now))
        con.execute(
            "INSERT OR IGNORE INTO follow_seen (user_id, corpus, unit, seen_change_id, updated_at) "
            "VALUES (?,?,?,?,?)",
            (str(user_id), str(corpus), str(unit), int(seen_change_id), now))
        con.commit()
    found = get_follow(user_id, corpus, unit)
    assert found is not None
    return found


def remove_follow(user_id: str, corpus: str, unit: str) -> bool:
    if not db_path().exists():
        return False
    con = connect()
    if con is None:                                  # pragma: no cover
        raise RuntimeError("could not open follows.sqlite3")
    with WRITE_LOCK, closing(con):
        n = con.execute("DELETE FROM follows WHERE user_id = ? AND corpus = ? AND unit = ?",
                        (str(user_id), str(corpus), str(unit))).rowcount
        con.execute("DELETE FROM follow_seen WHERE user_id = ? AND corpus = ? AND unit = ?",
                    (str(user_id), str(corpus), str(unit)))
        con.commit()
        return n > 0


def mark_seen(user_id: str, corpus: str, unit: str, change_id: int) -> bool:
    """Advance the unread watermark for one follow (never backwards). False when not followed."""
    con = connect()
    if con is None:                                  # pragma: no cover
        raise RuntimeError("could not open follows.sqlite3")
    now = now_iso()
    with WRITE_LOCK, closing(con):
        owned = con.execute("SELECT 1 FROM follows WHERE user_id = ? AND corpus = ? AND unit = ?",
                            (str(user_id), str(corpus), str(unit))).fetchone()
        if owned is None:
            return False
        con.execute(
            "INSERT INTO follow_seen (user_id, corpus, unit, seen_change_id, updated_at) VALUES (?,?,?,?,?) "
            "ON CONFLICT(user_id, corpus, unit) DO UPDATE SET "
            "seen_change_id = MAX(seen_change_id, excluded.seen_change_id), updated_at = excluded.updated_at",
            (str(user_id), str(corpus), str(unit), int(change_id), now))
        con.commit()
        return True


def delete_for_user(user_id: str) -> int:
    """Delete every follow (and watermark) owned by `user_id`; a no-op when the store is absent."""
    if not db_path().exists():
        return 0
    con = connect()
    if con is None:                                  # pragma: no cover
        raise RuntimeError("could not open follows.sqlite3")
    with WRITE_LOCK, closing(con):
        con.execute("DELETE FROM follow_seen WHERE user_id = ?", (str(user_id),))
        n = con.execute("DELETE FROM follows WHERE user_id = ?", (str(user_id),)).rowcount
        con.commit()
        return int(n)
