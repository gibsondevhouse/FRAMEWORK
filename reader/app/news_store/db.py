"""SQLite schema, connection management, sync status, and retention for osha_news.sqlite3."""
from __future__ import annotations

import os
import sqlite3
import threading
from collections.abc import Iterator
from contextlib import closing, contextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Literal, overload

from .. import config, migrate

SCHEMA_VERSION = 4
# `connect` upgrades versions 1-3 itself, up to this one. Anything later is a numbered
# migration in app/migrate.py (DM-001), applied by `migrate.ensure`, which keeps the data.
_RUNNER_FLOOR = 4

SOURCES = ("federal_register", "federal_register_pi", "dol_osha")
# Serializes writers to osha_news.sqlite3 across the background news worker and request
# handlers (their sync and on-demand FR/DOL writes otherwise contend for the file lock).
WRITE_LOCK = threading.RLock()
CATEGORIES = ("rules", "rulemaking", "notices", "public_inspection", "enforcement")

SCHEMA = """
CREATE TABLE IF NOT EXISTS articles (
    guid TEXT PRIMARY KEY,           -- "fr:2026-17726" (published or PI), "dol-insp:306953084"
    source TEXT NOT NULL,            -- federal_register | federal_register_pi | dol_osha
    agency TEXT NOT NULL,
    category TEXT NOT NULL,          -- rules | rulemaking | notices | public_inspection | enforcement
    doc_type TEXT,
    title TEXT NOT NULL,
    link TEXT NOT NULL,
    pdf_url TEXT,
    citation TEXT,                   -- "91 FR 55744"
    action TEXT,                     -- "Final rule."
    effective_on TEXT,               -- YYYY-MM-DD
    comments_close_on TEXT,          -- YYYY-MM-DD (proposed rules)
    scheduled_on TEXT,               -- YYYY-MM-DD (PI: when it will publish)
    published_at TEXT NOT NULL,      -- YYYY-MM-DD, always (sort key)
    description TEXT NOT NULL DEFAULT '',
    docket_ids TEXT NOT NULL DEFAULT '[]',
    company TEXT, city TEXT, state TEXT, naics TEXT,
    penalty_usd REAL,
    violation_types TEXT NOT NULL DEFAULT '[]',   -- JSON array, e.g. ["S","W"]
    general_duty INTEGER NOT NULL DEFAULT 0,      -- count of 5(a)(1) citations
    unmapped_standards INTEGER NOT NULL DEFAULT 0,-- cited standards with no CFR mapping (state plans)
    cfr_parts TEXT NOT NULL DEFAULT '[]',         -- JSON [{"title":29,"part":"42"}]
    sections TEXT NOT NULL DEFAULT '[]',          -- JSON ["1910.1030"]
    takeaways TEXT NOT NULL DEFAULT '[]',         -- JSON [{"key","label","text"}]
    fetched_at TEXT NOT NULL                      -- ISO timestamp of the last upsert
);
CREATE INDEX IF NOT EXISTS idx_articles_pub   ON articles(published_at DESC);
CREATE INDEX IF NOT EXISTS idx_articles_cat   ON articles(category, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_articles_state ON articles(state);

CREATE TABLE IF NOT EXISTS article_citations (
    article_guid TEXT NOT NULL REFERENCES articles(guid) ON DELETE CASCADE,
    title_num INTEGER NOT NULL,
    part_id TEXT NOT NULL,
    section_id TEXT NOT NULL DEFAULT '',          -- '' = part-level reference
    PRIMARY KEY (article_guid, title_num, part_id, section_id)
);
CREATE INDEX IF NOT EXISTS idx_citations_sec  ON article_citations(title_num, section_id);
CREATE INDEX IF NOT EXISTS idx_citations_part ON article_citations(title_num, part_id);

CREATE VIRTUAL TABLE IF NOT EXISTS articles_fts USING fts5(
    title, description, company,
    tokenize = 'porter unicode61'
);

CREATE TABLE IF NOT EXISTS sync_status (
    source TEXT PRIMARY KEY,         -- federal_register | federal_register_pi | dol_osha
    last_ok_at TEXT,
    last_count INTEGER,
    last_error TEXT,                 -- short, user-facing; NULL after a success
    last_error_at TEXT,
    fail_count INTEGER NOT NULL DEFAULT 0   -- consecutive failures; drives backoff; 0 after a success
);

CREATE TABLE IF NOT EXISTS enforcement_cases (
    activity_nr INTEGER PRIMARY KEY,
    details_json TEXT NOT NULL DEFAULT '{}',
    violations_json TEXT NOT NULL DEFAULT '[]',
    events_json TEXT NOT NULL DEFAULT '[]',
    gdc_json TEXT NOT NULL DEFAULT '[]',
    accidents_json TEXT NOT NULL DEFAULT '[]',
    related_json TEXT NOT NULL DEFAULT '[]',
    enrich_ver INTEGER NOT NULL DEFAULT 0,
    enriched_mod_date TEXT,
    enriched_at TEXT,
    fetched_at TEXT NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS enforcement_narratives_fts USING fts5(
    activity_nr UNINDEXED,
    kind UNINDEXED,
    ref_id UNINDEXED,
    body_text,
    tokenize = 'porter unicode61'
);

CREATE TABLE IF NOT EXISTS dol_datasets (
    slug TEXT PRIMARY KEY,
    agency TEXT NOT NULL DEFAULT '',
    dataset TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    frequency TEXT,
    probe_status TEXT NOT NULL DEFAULT 'unprobed',
    fields_json TEXT NOT NULL DEFAULT '[]',
    cfr_title INTEGER,
    cfr_parts_json TEXT NOT NULL DEFAULT '[]',
    raw_json TEXT NOT NULL DEFAULT '{}',
    discovered_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fr_bodies (
    document_number TEXT PRIMARY KEY,
    body_html TEXT NOT NULL,
    fetched_at TEXT NOT NULL
);
"""
_FR_BODIES_DDL = """
CREATE TABLE IF NOT EXISTS fr_bodies (
    document_number TEXT PRIMARY KEY,
    body_html TEXT NOT NULL,
    fetched_at TEXT NOT NULL
);
"""


_DOL_DATASETS_DDL = """
CREATE TABLE IF NOT EXISTS dol_datasets (
    slug TEXT PRIMARY KEY,
    agency TEXT NOT NULL DEFAULT '',
    dataset TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    frequency TEXT,
    probe_status TEXT NOT NULL DEFAULT 'unprobed',
    fields_json TEXT NOT NULL DEFAULT '[]',
    cfr_title INTEGER,
    cfr_parts_json TEXT NOT NULL DEFAULT '[]',
    raw_json TEXT NOT NULL DEFAULT '{}',
    discovered_at TEXT NOT NULL
);
"""



_ENFORCEMENT_CASE_DDL = """
CREATE TABLE IF NOT EXISTS enforcement_cases (
    activity_nr INTEGER PRIMARY KEY,
    details_json TEXT NOT NULL DEFAULT '{}',
    violations_json TEXT NOT NULL DEFAULT '[]',
    events_json TEXT NOT NULL DEFAULT '[]',
    gdc_json TEXT NOT NULL DEFAULT '[]',
    accidents_json TEXT NOT NULL DEFAULT '[]',
    related_json TEXT NOT NULL DEFAULT '[]',
    enrich_ver INTEGER NOT NULL DEFAULT 0,
    enriched_mod_date TEXT,
    enriched_at TEXT,
    fetched_at TEXT NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS enforcement_narratives_fts USING fts5(
    activity_nr UNINDEXED,
    kind UNINDEXED,
    ref_id UNINDEXED,
    body_text,
    tokenize = 'porter unicode61'
);

CREATE TABLE IF NOT EXISTS dol_datasets (
    slug TEXT PRIMARY KEY,
    agency TEXT NOT NULL DEFAULT '',
    dataset TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    frequency TEXT,
    probe_status TEXT NOT NULL DEFAULT 'unprobed',
    fields_json TEXT NOT NULL DEFAULT '[]',
    cfr_title INTEGER,
    cfr_parts_json TEXT NOT NULL DEFAULT '[]',
    raw_json TEXT NOT NULL DEFAULT '{}',
    discovered_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fr_bodies (
    document_number TEXT PRIMARY KEY,
    body_html TEXT NOT NULL,
    fetched_at TEXT NOT NULL
);
"""

def db_path() -> Path:
    """Read `config.DATA_DIR` at call time: tests patch it."""
    return config.DATA_DIR / "osha_news.sqlite3"


def retention_days() -> int:
    """How many days of news to keep; also the first FR sync's backfill window. A saved
    source selection (`app/sources`, news → "Keep news for") wins over NEWS_RETENTION_DAYS."""
    from ..sources import selection
    saved = selection.saved()
    if saved is not None:
        days = saved["sources"]["news"]["scope"].get("retention_days")
        if isinstance(days, int) and days > 0:
            return days
    try:
        return max(1, int(os.getenv("NEWS_RETENTION_DAYS", "365").strip() or 365))
    except ValueError:
        return 365


def _writer(path: Path) -> sqlite3.Connection:
    con = sqlite3.connect(path, timeout=5.0)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA journal_mode=WAL")
    con.execute("PRAGMA foreign_keys=ON")
    con.execute("PRAGMA busy_timeout=5000")
    return con


@overload
def connect(readonly: Literal[False] = False) -> sqlite3.Connection: ...
@overload
def connect(readonly: Literal[True]) -> sqlite3.Connection | None: ...
@overload
def connect(readonly: bool) -> sqlite3.Connection | None: ...
def connect(readonly: bool = False) -> sqlite3.Connection | None:
    from .. import news_store as _pkg
    schema_version = _pkg.SCHEMA_VERSION
    path = db_path()
    if readonly:
        if not path.exists():
            return None
        con: sqlite3.Connection | None = None
        try:
            con = sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True, timeout=5.0)
            con.row_factory = sqlite3.Row
            con.execute("PRAGMA busy_timeout=5000")
            con.execute("PRAGMA query_only=ON")
            version = con.execute("PRAGMA user_version").fetchone()[0]
            if version != schema_version:
                con.close()
                return None
            return con
        except sqlite3.Error:
            if con is not None:
                try:
                    con.close()
                except Exception:
                    pass
            return None

    path.parent.mkdir(parents=True, exist_ok=True)
    con = _writer(path)
    version = con.execute("PRAGMA user_version").fetchone()[0]
    if version in (1, 2, 3):
        if version == 1:
            con.executescript(_ENFORCEMENT_CASE_DDL)
            con.executescript(
                "DROP TABLE IF EXISTS articles_fts;"
                "CREATE VIRTUAL TABLE IF NOT EXISTS articles_fts USING fts5("
                "  title, description, company, tokenize = 'porter unicode61'"
                ");"
                "INSERT INTO articles_fts (rowid, title, description, company) "
                "SELECT rowid, title, description, company FROM articles;"
            )
        cols = {r[1] for r in con.execute("PRAGMA table_info(enforcement_cases)").fetchall()}
        if "related_json" not in cols:
            con.execute("ALTER TABLE enforcement_cases ADD COLUMN related_json TEXT NOT NULL DEFAULT '[]'")
        if "enrich_ver" not in cols:
            con.execute("ALTER TABLE enforcement_cases ADD COLUMN enrich_ver INTEGER NOT NULL DEFAULT 0")
        if "enriched_mod_date" not in cols:
            con.execute("ALTER TABLE enforcement_cases ADD COLUMN enriched_mod_date TEXT")
        con.execute(
            "CREATE VIRTUAL TABLE IF NOT EXISTS enforcement_narratives_fts USING fts5("
            "  activity_nr UNINDEXED, kind UNINDEXED, ref_id UNINDEXED, body_text,"
            "  tokenize = 'porter unicode61'"
            ")"
        )
        con.execute(_DOL_DATASETS_DDL)
        con.execute(_FR_BODIES_DDL)
        con.execute(f"PRAGMA user_version = {_RUNNER_FLOOR}")
        con.commit()
        version = _RUNNER_FLOOR
    if _RUNNER_FLOOR <= version < schema_version:
        con.close()
        migrate.ensure("news", path)
        con = _writer(path)
        version = con.execute("PRAGMA user_version").fetchone()[0]
        if version != schema_version:      # never fall through to the drop below
            con.close()
            raise migrate.MigrationError(
                f"news_store.SCHEMA_VERSION is {schema_version} but app.migrate brought the store to {version}")
    if version != schema_version:
        if version:
            # The store is a cache of public data: on a schema mismatch, drop and let the
            # next sync refill it.
            con.executescript("DROP TABLE IF EXISTS fr_bodies;"
                              "DROP TABLE IF EXISTS dol_datasets;"
                              "DROP TABLE IF EXISTS enforcement_narratives_fts;"
                              "DROP TABLE IF EXISTS enforcement_cases;"
                              "DROP TABLE IF EXISTS article_citations;"
                              "DROP TABLE IF EXISTS articles_fts;"
                              "DROP TABLE IF EXISTS articles;"
                              "DROP TABLE IF EXISTS sync_status;")
        con.executescript(SCHEMA)
        con.execute(f"PRAGMA user_version = {schema_version}")
        con.commit()
    return con


@contextmanager
def read_con() -> Iterator[sqlite3.Connection | None]:
    """Short-lived read-only connection that yields None if the news DB is absent."""
    con = connect(readonly=True)
    try:
        yield con
    finally:
        if con is not None:
            con.close()


def init_db() -> None:
    with closing(connect()):
        pass


def record_ok(con: sqlite3.Connection, source: str, count: int, now: datetime | None = None) -> None:
    iso = (now or datetime.now(timezone.utc)).isoformat()
    con.execute(
        """INSERT INTO sync_status (source, last_ok_at, last_count, last_error, last_error_at, fail_count)
           VALUES (?, ?, ?, NULL, NULL, 0)
           ON CONFLICT(source) DO UPDATE SET last_ok_at = excluded.last_ok_at,
             last_count = excluded.last_count, last_error = NULL, last_error_at = NULL, fail_count = 0""",
        (source, iso, count))


def record_error(con: sqlite3.Connection, source: str, message: str, now: datetime | None = None) -> None:
    """Leaves last_ok_at alone (the source stays stale) and increments fail_count, so the
    backoff survives a restart. `message` is short and safe to show the user."""
    iso = (now or datetime.now(timezone.utc)).isoformat()
    con.execute(
        """INSERT INTO sync_status (source, last_error, last_error_at, fail_count) VALUES (?, ?, ?, 1)
           ON CONFLICT(source) DO UPDATE SET last_error = excluded.last_error,
             last_error_at = excluded.last_error_at, fail_count = sync_status.fail_count + 1""",
        (source, message, iso))


def _parse_dt(s: str | None) -> datetime | None:
    if not s:
        return None
    try:
        dt = datetime.fromisoformat(s)
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def sync_rows() -> dict[str, dict]:
    """{source: row} with timestamps parsed to aware UTC datetimes. Used by the worker and
    by /api/news/status with news_schedule."""
    with read_con() as con:
        if con is None:
            return {}
        try:
            rows = con.execute("SELECT * FROM sync_status").fetchall()
        except sqlite3.Error:
            return {}
    out: dict[str, dict] = {}
    for r in rows:
        d = dict(r)
        d["last_ok_at"] = _parse_dt(d.get("last_ok_at"))
        d["last_error_at"] = _parse_dt(d.get("last_error_at"))
        out[r["source"]] = d
    return out



def prune(con: sqlite3.Connection, today: date | None = None) -> None:
    """365-day retention, plus a 7-day cleanup of Public Inspection filings that were
    withdrawn or never matched a published document. Enriched inspection case files are
    retained across retention sweeps."""
    today = today or date.today()
    con.execute(
        "DELETE FROM articles WHERE published_at < ? "
        "AND guid NOT IN (SELECT 'dol-insp:' || activity_nr FROM enforcement_cases WHERE enriched_at IS NOT NULL)",
        ((today - timedelta(days=retention_days())).isoformat(),),
    )
    con.execute(
        "DELETE FROM articles WHERE category = 'public_inspection' "
        "AND COALESCE(scheduled_on, published_at) < ?",
        ((today - timedelta(days=7)).isoformat(),))
    # FTS5 has no foreign keys; article_citations goes by cascade.
    con.execute("DELETE FROM articles_fts WHERE rowid NOT IN (SELECT rowid FROM articles)")
    con.execute("DELETE FROM enforcement_cases WHERE 'dol-insp:' || activity_nr NOT IN (SELECT guid FROM articles)")
    con.execute("DELETE FROM enforcement_narratives_fts WHERE activity_nr NOT IN (SELECT activity_nr FROM enforcement_cases)")
    con.execute("DELETE FROM fr_bodies WHERE 'fr:' || document_number NOT IN (SELECT guid FROM articles)")

