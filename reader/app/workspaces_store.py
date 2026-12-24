"""`data/workspaces.sqlite3`: Workspaces, pinned sections, notes and versioned clips.

The durable home for the reader's Workspaces (the frontend's `framework_projects_v1`),
so user notes and clips survive a port change, a browser-profile reset and a corpus
re-download — and are included in `python -m app.backup`. Reads never create the file
(a fresh install has no store until the first save).

Writes are a **per-record merge** (`merge(items, deleted)`): each incoming workspace is
sanitized, then accepted only when it is newer than the stored row (by `updated_at`),
and deletions are explicit tombstones, so a stale full-list PUT from another tab or
device can neither clobber a newer edit nor resurrect a deleted workspace.

A clip is a structured, versioned object — never plain text inside a section's note:

    {id, urri, cite, excerpt, footnotes[], edition, fetched_at, source_url, clipped_at}

which is what lets a clip reopen offline showing the exact edition it was cut from.
Pinned sections keep their reader provenance (`edition`, `fetched_at`, `source_status`,
`ecfr_url`) so it round-trips through the server.
"""
from __future__ import annotations

import json
import sqlite3
import threading
from contextlib import closing
from pathlib import Path

from . import config, migrate

SCHEMA_VERSION = 3
WRITE_LOCK = threading.RLock()
LOCAL_USER = "local"
SCHEMA = """
CREATE TABLE IF NOT EXISTS workspaces (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL DEFAULT 'local',
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '[]',
    cases TEXT NOT NULL DEFAULT '[]',
    projects TEXT NOT NULL DEFAULT '[]',
    tab_groups TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_workspaces_user ON workspaces(user_id);
CREATE TABLE IF NOT EXISTS sections (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    tier TEXT NOT NULL DEFAULT '',
    title INTEGER NOT NULL,
    id TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT '',
    heading TEXT NOT NULL DEFAULT '',
    part TEXT NOT NULL DEFAULT '',
    jurisdiction TEXT NOT NULL DEFAULT '',
    pinned_at TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    edition TEXT NOT NULL DEFAULT '',
    fetched_at TEXT NOT NULL DEFAULT '',
    source_status TEXT NOT NULL DEFAULT '',
    ecfr_url TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (workspace_id, tier, title, id)
);
CREATE TABLE IF NOT EXISTS clips (
    id TEXT NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    tier TEXT NOT NULL DEFAULT '',
    title INTEGER NOT NULL,
    section_id TEXT NOT NULL,
    urri TEXT NOT NULL DEFAULT '',
    cite TEXT NOT NULL DEFAULT '',
    excerpt TEXT NOT NULL DEFAULT '',
    footnotes TEXT NOT NULL DEFAULT '[]',
    edition TEXT NOT NULL DEFAULT '',
    fetched_at TEXT NOT NULL DEFAULT '',
    source_url TEXT NOT NULL DEFAULT '',
    clipped_at TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (workspace_id, id)
);
CREATE INDEX IF NOT EXISTS idx_clips_ws ON clips(workspace_id, tier, title, section_id);
CREATE TABLE IF NOT EXISTS tombstones (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL DEFAULT 'local',
    deleted_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_tombstones_user ON tombstones(user_id);
"""

# What migration 2 (in app/migrate.py) runs on a version-1 store: the same tables a fresh
# build makes, rebuilt so the primary keys and provenance columns change.
MIGRATION_2_SQL = """
CREATE TABLE sections_v2 (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    tier TEXT NOT NULL DEFAULT '',
    title INTEGER NOT NULL,
    id TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT '',
    heading TEXT NOT NULL DEFAULT '',
    part TEXT NOT NULL DEFAULT '',
    jurisdiction TEXT NOT NULL DEFAULT '',
    pinned_at TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    edition TEXT NOT NULL DEFAULT '',
    fetched_at TEXT NOT NULL DEFAULT '',
    source_status TEXT NOT NULL DEFAULT '',
    ecfr_url TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (workspace_id, tier, title, id)
);
INSERT INTO sections_v2 (workspace_id, title, id, label, heading, part, tier, jurisdiction,
                         pinned_at, note)
    SELECT workspace_id, title, id, label, heading, part, tier, jurisdiction, pinned_at, note
    FROM sections;
DROP TABLE sections;
ALTER TABLE sections_v2 RENAME TO sections;
CREATE TABLE clips_v2 (
    id TEXT NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    tier TEXT NOT NULL DEFAULT '',
    title INTEGER NOT NULL,
    section_id TEXT NOT NULL,
    urri TEXT NOT NULL DEFAULT '',
    cite TEXT NOT NULL DEFAULT '',
    excerpt TEXT NOT NULL DEFAULT '',
    footnotes TEXT NOT NULL DEFAULT '[]',
    edition TEXT NOT NULL DEFAULT '',
    fetched_at TEXT NOT NULL DEFAULT '',
    source_url TEXT NOT NULL DEFAULT '',
    clipped_at TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (workspace_id, id)
);
INSERT INTO clips_v2 (id, workspace_id, title, section_id, urri, cite, excerpt, footnotes,
                      edition, fetched_at, source_url, clipped_at)
    SELECT id, workspace_id, title, section_id, urri, cite, excerpt, footnotes,
           edition, fetched_at, source_url, clipped_at
    FROM clips;
DROP TABLE clips;
ALTER TABLE clips_v2 RENAME TO clips;
DROP INDEX IF EXISTS idx_clips_ws;
CREATE INDEX idx_clips_ws ON clips(workspace_id, tier, title, section_id);
CREATE TABLE IF NOT EXISTS tombstones (
    id TEXT PRIMARY KEY,
    deleted_at TEXT NOT NULL DEFAULT ''
);
"""


def db_path() -> Path:
    return config.DATA_DIR / "workspaces.sqlite3"


# The pre-DM-001 table layout (schema version 1), used only by migration 1 to adopt a store
# that never carried a version before later migrations rebuild or alter it.
LEGACY_V1_SCHEMA = """
CREATE TABLE IF NOT EXISTS workspaces (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '[]',
    cases TEXT NOT NULL DEFAULT '[]',
    projects TEXT NOT NULL DEFAULT '[]',
    tab_groups TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS sections (
    workspace_id TEXT NOT NULL,
    tier TEXT NOT NULL DEFAULT '',
    title INTEGER NOT NULL,
    id TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT '',
    heading TEXT NOT NULL DEFAULT '',
    part TEXT NOT NULL DEFAULT '',
    jurisdiction TEXT NOT NULL DEFAULT '',
    pinned_at TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (workspace_id, title, id)
);
CREATE TABLE IF NOT EXISTS clips (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    title INTEGER NOT NULL,
    section_id TEXT NOT NULL,
    urri TEXT NOT NULL DEFAULT '',
    cite TEXT NOT NULL DEFAULT '',
    excerpt TEXT NOT NULL DEFAULT '',
    footnotes TEXT NOT NULL DEFAULT '[]',
    edition TEXT NOT NULL DEFAULT '',
    fetched_at TEXT NOT NULL DEFAULT '',
    source_url TEXT NOT NULL DEFAULT '',
    clipped_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_clips_ws ON clips(workspace_id, title, section_id);
CREATE TABLE IF NOT EXISTS tombstones (
    id TEXT PRIMARY KEY,
    deleted_at TEXT NOT NULL DEFAULT ''
);
"""


def migrate_v3(con: sqlite3.Connection) -> None:
    """Migration 3: per-account ownership columns (`user_id`), idempotent for the migration
    runner. Existing single-user rows become `local`."""
    def columns(table: str) -> set[str]:
        return {str(r[1]) for r in con.execute(f"PRAGMA table_info({table})").fetchall()}

    if "user_id" not in columns("workspaces"):
        con.execute("ALTER TABLE workspaces ADD COLUMN user_id TEXT NOT NULL DEFAULT 'local'")
    if "user_id" not in columns("tombstones"):
        con.execute("ALTER TABLE tombstones ADD COLUMN user_id TEXT NOT NULL DEFAULT 'local'")
    con.execute("CREATE INDEX IF NOT EXISTS idx_workspaces_user ON workspaces(user_id)")
    con.execute("CREATE INDEX IF NOT EXISTS idx_tombstones_user ON tombstones(user_id)")


def _connect() -> sqlite3.Connection:
    config.DATA_DIR.mkdir(parents=True, exist_ok=True)
    migrate.ensure("workspaces", db_path())
    con = sqlite3.connect(db_path(), timeout=5.0)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA busy_timeout=5000")
    con.execute("PRAGMA foreign_keys=ON")
    migrate.init(con, "workspaces")
    return con


def _read() -> sqlite3.Connection | None:
    p = db_path()
    if not p.exists():
        return None
    con = sqlite3.connect(f"{p.resolve().as_uri()}?mode=ro", uri=True, timeout=5.0)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA busy_timeout=5000")
    return con


# ---------------------------------------------------------------------------
# Sanitizing records (the frontend owns the shape; the store keeps it faithful)
# ---------------------------------------------------------------------------

def _text(value, max_len: int) -> str:
    return str(value)[:max_len] if value is not None else ""


def _json_list(value) -> list:
    if isinstance(value, list):
        return value
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
        except ValueError:
            return []
        return parsed if isinstance(parsed, list) else []
    return []


def _clip(raw, workspace_id: str, tier: str, title: int, section_id: str) -> dict | None:
    if not isinstance(raw, dict) or not raw.get("id") or not raw.get("cite"):
        return None
    footnotes = [str(f) for f in _json_list(raw.get("footnotes"))]
    return {
        "id": _text(raw.get("id"), 80),
        "workspace_id": workspace_id,
        "tier": tier,
        "title": title,
        "section_id": section_id,
        "urri": _text(raw.get("urri"), 512),
        "cite": _text(raw.get("cite"), 400),
        "excerpt": _text(raw.get("excerpt"), 100_000),
        "footnotes": json.dumps(footnotes, ensure_ascii=False),
        "edition": _text(raw.get("edition"), 80),
        "fetched_at": _text(raw.get("fetched_at"), 40),
        "source_url": _text(raw.get("source_url"), 2000),
        "clipped_at": _text(raw.get("clipped_at"), 40),
    }


def _section(raw, workspace_id: str) -> dict | None:
    if not isinstance(raw, dict):
        return None
    title_raw = raw.get("title")
    if title_raw is None:
        return None
    try:
        title = int(title_raw)
    except (TypeError, ValueError):
        return None
    if not raw.get("id"):
        return None
    tier = _text(raw.get("tier"), 60)
    sid = _text(raw.get("id"), 240)
    return {
        "workspace_id": workspace_id,
        "tier": tier,
        "title": title,
        "id": sid,
        "label": _text(raw.get("label"), 500),
        "heading": _text(raw.get("heading"), 500),
        "part": _text(raw.get("part"), 40),
        "jurisdiction": _text(raw.get("jurisdiction"), 60),
        "pinned_at": _text(raw.get("pinned_at"), 40),
        "note": _text(raw.get("note"), 100_000),
        "edition": _text(raw.get("edition"), 80),
        "fetched_at": _text(raw.get("fetched_at"), 40),
        "source_status": _text(raw.get("source_status"), 60),
        "ecfr_url": _text(raw.get("ecfr_url"), 2000),
        "clips": [c for c in (_clip(x, workspace_id, tier, title, sid)
                              for x in _json_list(raw.get("clips"))) if c],
    }


def _record(raw) -> dict | None:
    if not isinstance(raw, dict) or not raw.get("id") or not raw.get("name"):
        return None
    wid = _text(raw.get("id"), 80)
    sections = [s for s in (_section(x, wid) for x in _json_list(raw.get("sections"))) if s]
    return {
        "id": wid,
        "name": _text(raw.get("name"), 200),
        "description": _text(raw.get("description"), 2000),
        "tags": json.dumps([str(t) for t in _json_list(raw.get("tags"))], ensure_ascii=False),
        "cases": json.dumps(_json_list(raw.get("cases")), ensure_ascii=False),
        "projects": json.dumps(_json_list(raw.get("projects")), ensure_ascii=False),
        "tab_groups": json.dumps(_json_list(raw.get("tab_groups")), ensure_ascii=False),
        "created_at": _text(raw.get("created_at"), 40),
        "updated_at": _text(raw.get("updated_at"), 40),
        "sections": sections,
    }


def _parse_list(value: str) -> list:
    try:
        parsed = json.loads(value)
    except ValueError:
        return []
    return parsed if isinstance(parsed, list) else []


# ---------------------------------------------------------------------------
# Read / write
# ---------------------------------------------------------------------------

def load(user_id: str = LOCAL_USER) -> list[dict]:
    """Every workspace owned by `user_id`, denormalized into the frontend's record shape (clips
    attached to their sections). Empty list when the store does not exist or cannot be read."""
    owner = str(user_id or LOCAL_USER)
    con = _read()
    if con is None:
        return []
    with closing(con):
        try:
            workspaces = [dict(r) for r in con.execute(
                "SELECT * FROM workspaces WHERE user_id = ? ORDER BY rowid", (owner,))]
            sections = [dict(r) for r in con.execute("SELECT * FROM sections ORDER BY rowid")]
            clips = [dict(r) for r in con.execute("SELECT * FROM clips ORDER BY rowid")]
        except sqlite3.Error:
            return []
    clips_by_key: dict[tuple[str, str, int, str], list[dict]] = {}
    for c in clips:
        clips_by_key.setdefault((c["workspace_id"], c["tier"], c["title"], c["section_id"]), []).append(c)

    def clip_payload(c: dict) -> dict:
        return {
            "id": c["id"], "urri": c["urri"], "cite": c["cite"], "excerpt": c["excerpt"],
            "footnotes": _parse_list(c["footnotes"]), "edition": c["edition"],
            "fetched_at": c["fetched_at"], "source_url": c["source_url"],
            "clipped_at": c["clipped_at"],
        }

    out: list[dict] = []
    for w in workspaces:
        secs = []
        for s in sections:
            if s["workspace_id"] != w["id"]:
                continue
            sec = {
                "title": s["title"], "id": s["id"], "label": s["label"], "heading": s["heading"],
                "part": s["part"], "tier": s["tier"], "jurisdiction": s["jurisdiction"],
                "pinned_at": s["pinned_at"], "note": s["note"],
                "edition": s["edition"], "fetched_at": s["fetched_at"],
                "source_status": s["source_status"], "ecfr_url": s["ecfr_url"],
                "clips": [clip_payload(c) for c in clips_by_key.get((w["id"], s["tier"], s["title"], s["id"]), [])],
            }
            secs.append(sec)
        out.append({
            "id": w["id"], "name": w["name"], "description": w["description"],
            "tags": _parse_list(w["tags"]), "created_at": w["created_at"], "updated_at": w["updated_at"],
            "sections": secs, "cases": _parse_list(w["cases"]),
            "projects": _parse_list(w["projects"]), "tab_groups": _parse_list(w["tab_groups"]),
        })
    return out


def merge(records, deleted: list | None = None, user_id: str = LOCAL_USER) -> tuple[int, int]:
    """Per-record merge of `records` (a list of workspace dicts) with explicit tombstones
    from `deleted` (a list of workspace ids), scoped to `user_id`. An incoming workspace is
    stored only when it is newer than the stored row and than any tombstone (both by
    `updated_at`/`deleted_at`), so a stale PUT from another tab or device can neither clobber
    a newer edit nor resurrect a deleted workspace. A workspace id owned by another account is
    never touched. Returns `(saved, count)` — accepted workspaces, then that account's total."""
    if not isinstance(records, list):
        raise ValueError("workspaces must be a list")
    owner = str(user_id or LOCAL_USER)
    items: dict[str, dict] = {}
    for raw in records:
        w = _record(raw)
        if w is not None:
            # The last record for an id in the payload wins; duplicates never reach SQL.
            items[w["id"]] = w
    tombstones = [str(d)[:80] for d in (deleted or []) if isinstance(d, str) and d]
    now = _now_iso()
    saved = 0
    with WRITE_LOCK, closing(_connect()) as con:
        for wid in tombstones:
            existing_ws = con.execute("SELECT user_id FROM workspaces WHERE id = ?", (wid,)).fetchone()
            existing_tomb = con.execute("SELECT user_id FROM tombstones WHERE id = ?", (wid,)).fetchone()
            if existing_ws is not None and existing_ws["user_id"] != owner:
                continue                                    # another account's workspace
            if existing_tomb is not None and existing_tomb["user_id"] != owner:
                continue                                    # another account's tombstone
            con.execute("DELETE FROM clips WHERE workspace_id = ?", (wid,))
            con.execute("DELETE FROM sections WHERE workspace_id = ?", (wid,))
            con.execute("DELETE FROM workspaces WHERE id = ? AND user_id = ?", (wid, owner))
            con.execute(
                "INSERT INTO tombstones (id, user_id, deleted_at) VALUES (?,?,?) "
                "ON CONFLICT(id) DO UPDATE SET user_id = excluded.user_id, deleted_at = excluded.deleted_at",
                (wid, owner, now),
            )
        for wid, w in items.items():
            row = con.execute("SELECT user_id, created_at, updated_at FROM workspaces WHERE id = ?", (wid,)).fetchone()
            tomb = con.execute("SELECT user_id, deleted_at FROM tombstones WHERE id = ?", (wid,)).fetchone()
            if row is not None and row["user_id"] != owner:
                continue                                    # never overwrite another account's workspace
            if tomb is not None and tomb["user_id"] != owner:
                continue
            if tomb is not None and w["updated_at"] <= tomb["deleted_at"]:
                continue                                    # a stale PUT must not resurrect a delete
            if row is not None and w["updated_at"] <= row["updated_at"]:
                continue                                    # a stale PUT must not clobber newer data
            con.execute("DELETE FROM clips WHERE workspace_id = ?", (wid,))
            con.execute("DELETE FROM sections WHERE workspace_id = ?", (wid,))
            con.execute(
                "INSERT INTO workspaces (id, user_id, name, description, tags, cases, projects, tab_groups, "
                "created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?) "
                "ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description, "
                "tags = excluded.tags, cases = excluded.cases, projects = excluded.projects, "
                "tab_groups = excluded.tab_groups, updated_at = excluded.updated_at",
                (wid, owner, w["name"], w["description"], w["tags"], w["cases"], w["projects"],
                 w["tab_groups"], w["created_at"], w["updated_at"]),
            )
            seen_sections: set[tuple[str, int, str]] = set()
            for s in w["sections"]:
                key = (s["tier"], s["title"], s["id"])
                if key in seen_sections:
                    continue
                seen_sections.add(key)
                con.execute(
                    "INSERT INTO sections (workspace_id, tier, title, id, label, heading, part, "
                    "jurisdiction, pinned_at, note, edition, fetched_at, source_status, ecfr_url) "
                    "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (wid, s["tier"], s["title"], s["id"], s["label"], s["heading"], s["part"],
                     s["jurisdiction"], s["pinned_at"], s["note"], s["edition"], s["fetched_at"],
                     s["source_status"], s["ecfr_url"]),
                )
                seen_clips: set[str] = set()
                for c in s["clips"]:
                    if c["id"] in seen_clips:
                        continue
                    seen_clips.add(c["id"])
                    con.execute(
                        "INSERT INTO clips (id, workspace_id, tier, title, section_id, urri, cite, "
                        "excerpt, footnotes, edition, fetched_at, source_url, clipped_at) "
                        "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                        (c["id"], c["workspace_id"], c["tier"], c["title"], c["section_id"], c["urri"],
                         c["cite"], c["excerpt"], c["footnotes"], c["edition"], c["fetched_at"],
                         c["source_url"], c["clipped_at"]),
                    )
            con.execute("DELETE FROM tombstones WHERE id = ? AND user_id = ?", (wid, owner))  # live again
            saved += 1
        con.commit()
        total = int(con.execute("SELECT count(*) FROM workspaces WHERE user_id = ?", (owner,)).fetchone()[0])
    return saved, total


def _now_iso() -> str:
    from datetime import datetime, timezone
    return datetime.now(timezone.utc).isoformat()


def clear(user_id: str = LOCAL_USER) -> int:
    """Remove every workspace and clip owned by `user_id`."""
    if not db_path().exists():
        return 0
    owner = str(user_id or LOCAL_USER)
    with WRITE_LOCK, closing(_connect()) as con:
        con.execute("DELETE FROM clips WHERE workspace_id IN (SELECT id FROM workspaces WHERE user_id = ?)",
                    (owner,))
        con.execute("DELETE FROM sections WHERE workspace_id IN (SELECT id FROM workspaces WHERE user_id = ?)",
                    (owner,))
        con.execute("DELETE FROM workspaces WHERE user_id = ?", (owner,))
        con.execute("DELETE FROM tombstones WHERE user_id = ?", (owner,))
        con.commit()
    return 0


def count(user_id: str = LOCAL_USER) -> int:
    con = _read()
    if con is None:
        return 0
    with closing(con):
        try:
            return int(con.execute("SELECT count(*) FROM workspaces WHERE user_id = ?",
                                   (str(user_id or LOCAL_USER),)).fetchone()[0])
        except sqlite3.Error:
            return 0
