"""Global append-only change log (`changes.sqlite3`, DM-105).

One store serves every corpus. It holds two kinds of rows:

- **section changes** — per-section diffs between the previous and the newly promoted
  edition of a CFR title, U.S.C. title or the Constitution (`kind` added|amended|removed;
  `section_id` is the store's own section/unit id, `route` its app deep link);
- **routed upstream documents** — Federal Register documents routed to the CFR titles they
  cite, Public Laws to the U.S.C. titles they cite and Unified Agenda entries to their
  target CFR titles (`kind='routed'`, `source_corpus` / `source_id` name the upstream row).

`corpus_baselines` / `section_baselines` hold the last recorded edition per `(corpus, unit)`
so the next build can diff against it; `upstream_seen` remembers which upstream source rows
have already been routed (with a `*` baseline row per source so the first run records no
historical flood).

Every key/source column on `changes` is `NOT NULL DEFAULT ''` with explicit sentinels
(section rows: `source_corpus='corpus'`, `source_id=section_id`; routed rows:
`section_id=''`, `edition_from=''`, `edition_to=''`). SQLite treats NULLs as distinct in a
`UNIQUE` index, so non-NULL sentinels are what make `INSERT OR IGNORE` truly idempotent.
"""
from __future__ import annotations

import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator

from . import config, migrate

SCHEMA_VERSION = 1
WRITE_LOCK = threading.RLock()
SCHEMA = """
CREATE TABLE IF NOT EXISTS corpus_baselines (
    corpus TEXT NOT NULL,               -- cfr | usc | constitution
    unit TEXT NOT NULL,                 -- title number, or 'constitution'
    edition TEXT NOT NULL DEFAULT '',   -- the edition the baselines were recorded from
    section_count INTEGER NOT NULL DEFAULT 0,
    baselined_at TEXT NOT NULL,
    PRIMARY KEY (corpus, unit)
);
CREATE TABLE IF NOT EXISTS section_baselines (
    corpus TEXT NOT NULL,
    unit TEXT NOT NULL,
    section_id TEXT NOT NULL,
    content_hash TEXT NOT NULL,         -- SHA-256 of the normalized section text
    heading TEXT NOT NULL DEFAULT '',   -- display label at baseline time
    part_id TEXT NOT NULL DEFAULT '',   -- part / chapter, for display
    edition TEXT NOT NULL DEFAULT '',
    markers TEXT NOT NULL DEFAULT '',   -- ", "-joined paragraph markers seen in the text
    PRIMARY KEY (corpus, unit, section_id)
);
CREATE TABLE IF NOT EXISTS changes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    corpus TEXT NOT NULL,               -- the followed corpus: cfr | usc | constitution
    unit TEXT NOT NULL,                 -- title number, or 'constitution'
    section_id TEXT NOT NULL DEFAULT '',-- '' for routed upstream documents
    part_id TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL,                 -- added | amended | removed | routed
    edition_from TEXT NOT NULL DEFAULT '',
    edition_to TEXT NOT NULL DEFAULT '',
    source_corpus TEXT NOT NULL DEFAULT '', -- 'corpus' for section rows; fr | plaw | agenda for routed
    source_id TEXT NOT NULL DEFAULT '',     -- section id, or the upstream document/law/RIN id
    route TEXT NOT NULL DEFAULT '',     -- app deep link (#/title/... or #/news/fr/...)
    summary TEXT NOT NULL,              -- deterministic one-line summary (no LLM)
    detected_at TEXT NOT NULL,
    UNIQUE (corpus, unit, section_id, kind, edition_to, source_corpus, source_id)
);
CREATE INDEX IF NOT EXISTS idx_changes_unit_time ON changes(corpus, unit, detected_at DESC);
CREATE INDEX IF NOT EXISTS idx_changes_section ON changes(corpus, unit, section_id);
CREATE TABLE IF NOT EXISTS upstream_seen (
    source_corpus TEXT NOT NULL,        -- fr | plaw | agenda
    source_id TEXT NOT NULL,            -- document number | law id | rin:edition; '*' = baseline recorded
    first_seen_at TEXT NOT NULL,
    PRIMARY KEY (source_corpus, source_id)
);
"""


def db_path() -> Path:
    return config.DATA_DIR / "changes.sqlite3"


def now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def connect(path: Path | None = None, *, readonly: bool = False) -> sqlite3.Connection | None:
    """A connection to the change log. Read-only opens never create the file; writers call
    `migrate.ensure('changes', path)` before opening."""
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
    migrate.ensure("changes", p)
    con = sqlite3.connect(p, timeout=5.0)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA busy_timeout=5000")
    migrate.init(con, "changes")
    return con


@contextmanager
def read_con() -> Iterator[sqlite3.Connection | None]:
    con = connect(readonly=True)
    try:
        yield con
    finally:
        if con is not None:
            con.close()


def query_changes(
    con: sqlite3.Connection | None = None,
    *,
    corpus: str | None = None,
    unit: str | None = None,
    section_id: str | None = None,
    since: str | None = None,
    kind: str | None = None,
    source_corpus: str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> list[dict]:
    """Changes newest first, optionally filtered. Opens a read-only connection when `con` is
    None and returns [] when the store does not exist yet."""
    own = con is None
    if own:
        con = connect(readonly=True)
    if con is None:
        return []
    try:
        where: list[str] = []
        args: list[object] = []
        if corpus is not None:
            where.append("corpus = ?")
            args.append(corpus)
        if unit is not None:
            where.append("unit = ?")
            args.append(str(unit))
        if section_id is not None:
            where.append("section_id = ?")
            args.append(section_id)
        if since is not None:
            where.append("detected_at >= ?")
            args.append(since)
        if kind is not None:
            where.append("kind = ?")
            args.append(kind)
        if source_corpus is not None:
            where.append("source_corpus = ?")
            args.append(source_corpus)
        sql = ("SELECT id, corpus, unit, section_id, part_id, kind, edition_from, edition_to, "
               "source_corpus, source_id, route, summary, detected_at FROM changes")
        if where:
            sql += " WHERE " + " AND ".join(where)
        sql += " ORDER BY detected_at DESC, id DESC LIMIT ? OFFSET ?"
        args.extend([max(0, int(limit)), max(0, int(offset))])
        return [dict(r) for r in con.execute(sql, args)]
    finally:
        if own and con is not None:
            con.close()
