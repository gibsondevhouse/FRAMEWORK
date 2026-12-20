"""`data/workspaces.sqlite3`: Workspaces, pinned sections, notes and versioned clips.

The durable home for the reader's Workspaces (the frontend's `framework_projects_v1`),
so user notes and clips survive a port change, a browser-profile reset and a corpus
re-download — and are included in `python -m app.backup`. Reads never create the file
(a fresh install has no store until the first save); writes go through one whole-list
transaction, because the frontend persists workspaces as a single list.

A clip is a structured, versioned object — never plain text inside a section's note:

    {id, urri, cite, excerpt, footnotes[], edition, fetched_at, source_url, clipped_at}

which is what lets a clip reopen offline showing the exact edition it was cut from.
"""
from __future__ import annotations

import json
import sqlite3
import threading
from contextlib import closing
from pathlib import Path

from . import config, migrate

SCHEMA_VERSION = 1
WRITE_LOCK = threading.RLock()
SCHEMA = """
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
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    title INTEGER NOT NULL,
    id TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT '',
    heading TEXT NOT NULL DEFAULT '',
    part TEXT NOT NULL DEFAULT '',
    tier TEXT NOT NULL DEFAULT '',
    jurisdiction TEXT NOT NULL DEFAULT '',
    pinned_at TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (workspace_id, title, id)
);
CREATE TABLE IF NOT EXISTS clips (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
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
"""


def db_path() -> Path:
    return config.DATA_DIR / "workspaces.sqlite3"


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


def _clip(raw, workspace_id: str, title: int, section_id: str) -> dict | None:
    if not isinstance(raw, dict) or not raw.get("id") or not raw.get("cite"):
        return None
    footnotes = [str(f) for f in _json_list(raw.get("footnotes"))]
    return {
        "id": _text(raw.get("id"), 80),
        "workspace_id": workspace_id,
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
    return {
        "workspace_id": workspace_id,
        "title": title,
        "id": _text(raw.get("id"), 240),
        "label": _text(raw.get("label"), 500),
        "heading": _text(raw.get("heading"), 500),
        "part": _text(raw.get("part"), 40),
        "tier": _text(raw.get("tier"), 60),
        "jurisdiction": _text(raw.get("jurisdiction"), 60),
        "pinned_at": _text(raw.get("pinned_at"), 40),
        "note": _text(raw.get("note"), 100_000),
        "clips": [c for c in (_clip(x, workspace_id, title, _text(raw.get("id"), 240))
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

def load() -> list[dict]:
    """Every workspace, denormalized into the frontend's record shape (clips attached to
    their sections). Empty list when the store does not exist or cannot be read."""
    con = _read()
    if con is None:
        return []
    with closing(con):
        try:
            workspaces = [dict(r) for r in con.execute("SELECT * FROM workspaces ORDER BY rowid")]
            sections = [dict(r) for r in con.execute("SELECT * FROM sections ORDER BY rowid")]
            clips = [dict(r) for r in con.execute("SELECT * FROM clips ORDER BY rowid")]
        except sqlite3.Error:
            return []
    clips_by_key: dict[tuple[str, int, str], list[dict]] = {}
    for c in clips:
        clips_by_key.setdefault((c["workspace_id"], c["title"], c["section_id"]), []).append(c)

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
                "clips": [clip_payload(c) for c in clips_by_key.get((w["id"], s["title"], s["id"]), [])],
            }
            secs.append(sec)
        out.append({
            "id": w["id"], "name": w["name"], "description": w["description"],
            "tags": _parse_list(w["tags"]), "created_at": w["created_at"], "updated_at": w["updated_at"],
            "sections": secs, "cases": _parse_list(w["cases"]),
            "projects": _parse_list(w["projects"]), "tab_groups": _parse_list(w["tab_groups"]),
        })
    return out


def replace(records) -> int:
    """Atomically replace the whole store with `records` (a list of workspace dicts). Returns
    how many workspaces were stored."""
    if not isinstance(records, list):
        raise ValueError("workspaces must be a list")
    cleaned = [r for r in (_record(x) for x in records) if r]
    with WRITE_LOCK, closing(_connect()) as con:
        con.execute("DELETE FROM clips")
        con.execute("DELETE FROM sections")
        con.execute("DELETE FROM workspaces")
        for w in cleaned:
            con.execute(
                "INSERT INTO workspaces (id, name, description, tags, cases, projects, tab_groups, "
                "created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
                (w["id"], w["name"], w["description"], w["tags"], w["cases"], w["projects"],
                 w["tab_groups"], w["created_at"], w["updated_at"]),
            )
            for s in w["sections"]:
                con.execute(
                    "INSERT INTO sections (workspace_id, title, id, label, heading, part, tier, "
                    "jurisdiction, pinned_at, note) VALUES (?,?,?,?,?,?,?,?,?,?)",
                    (w["id"], s["title"], s["id"], s["label"], s["heading"], s["part"], s["tier"],
                     s["jurisdiction"], s["pinned_at"], s["note"]),
                )
                for c in s["clips"]:
                    con.execute(
                        "INSERT INTO clips (id, workspace_id, title, section_id, urri, cite, excerpt, "
                        "footnotes, edition, fetched_at, source_url, clipped_at) "
                        "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                        (c["id"], c["workspace_id"], c["title"], c["section_id"], c["urri"], c["cite"],
                         c["excerpt"], c["footnotes"], c["edition"], c["fetched_at"], c["source_url"],
                         c["clipped_at"]),
                    )
        con.commit()
    return len(cleaned)


def clear() -> int:
    """Remove every workspace and clip (used by DELETE /api/workspaces)."""
    if not db_path().exists():
        return 0
    with WRITE_LOCK, closing(_connect()) as con:
        con.execute("DELETE FROM clips")
        con.execute("DELETE FROM sections")
        con.execute("DELETE FROM workspaces")
        con.commit()
    return 0


def count() -> int:
    con = _read()
    if con is None:
        return 0
    with closing(con):
        try:
            return int(con.execute("SELECT count(*) FROM workspaces").fetchone()[0])
        except sqlite3.Error:
            return 0
