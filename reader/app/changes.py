"""Section-level change detection and upstream routing for the global change log.

`record_corpus_diff` hashes normalized section text at build/promotion time and diffs it
against the previous edition's baseline in `changes.sqlite3`, emitting deterministic
`added` / `amended` / `removed` rows with canonical section ids, deep links and one-line
summaries (no LLM). `record_fr_routing` / `record_plaw_routing` / `record_agenda_routing`
route upstream documents to the titles they cite, once per source row after a silent
baseline. Everything is idempotent: `INSERT OR IGNORE` against the `UNIQUE` key (whose
columns carry non-NULL sentinel values) and baselines are updated in the same transaction.
"""
from __future__ import annotations

import html
import json
import re
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable

from . import agenda, changes_store, config, constitution, fr_store, ids, plaw, usc_store

_TAG_RE = re.compile(r"<[^>]{0,200}>")
_WS_RE = re.compile(r"\s+")
_MARKER_RE = re.compile(r"(?:\((?:[a-z]{1,3}|[0-9]{1,2}|[ivxlcdm]{1,6})\)\s*){1,4}", re.I)
_CFR_TITLE_RE = re.compile(r"\b([1-9]|[1-4][0-9]|50)\s+CFR\b", re.I)


def _now(detected_at: str | None = None) -> str:
    return detected_at or changes_store.now_iso()


# ---------------------------------------------------------------------------
# Normalization, hashing and deterministic summaries
# ---------------------------------------------------------------------------

def normalize_text(text: str | None) -> str:
    """Canonical text for hashing: drop bounded HTML/XML tags, unescape entities, fold
    dash/NBSP variants to ASCII, collapse whitespace and trim — case is preserved because
    capitalization carries legal meaning."""
    s = _TAG_RE.sub(" ", text or "")
    s = html.unescape(s)
    s = (s.replace("\u2013", "-").replace("\u2014", "-").replace("\u2011", "-")
          .replace("\u2212", "-").replace("\u00a0", " "))
    return _WS_RE.sub(" ", s).strip()


def content_hash(text: str | None) -> str:
    """SHA-256 hex digest of the normalized text."""
    import hashlib

    return hashlib.sha256(normalize_text(text).encode("utf-8")).hexdigest()


def extract_markers(text: str | None) -> list[str]:
    """Paragraph-marker groups in reading order, e.g. `(a)`, `(1)`, `(h)(3)`."""
    out: list[str] = []
    for m in _MARKER_RE.findall(normalize_text(text)):
        token = re.sub(r"\s+", "", m)
        if token and token not in out:
            out.append(token)
    return out


def _display_label(corpus: str, label: str | None, section_id: str) -> str:
    lab = re.sub(r"\s+", " ", (label or "")).strip()
    if corpus in ("cfr", "usc"):
        if not lab:
            lab = f"§ {section_id}"
        elif not lab.startswith("§"):
            lab = f"§ {lab}"
        return lab
    return lab or section_id


def _join_markers(items: list[str]) -> str:
    uniq: list[str] = []
    for m in items:
        if m not in uniq:
            uniq.append(m)
        if len(uniq) == 3:
            break
    return ", ".join(uniq)


def _summarize(kind: str, label: str, old_markers: list[str], new_markers: list[str]) -> str:
    if kind == "added":
        return f"{label} — added"
    if kind == "removed":
        return f"{label} — removed"
    old_set, new_set = set(old_markers), set(new_markers)
    added = [m for m in new_markers if m not in old_set]
    if added:
        return f"{label} — amended: added paragraph {_join_markers(added)}"
    removed = [m for m in old_markers if m not in new_set]
    if removed:
        return f"{label} — amended: removed paragraph {_join_markers(removed)}"
    return f"{label} — amended: text revised"


def summarize_change(kind: str, label: str, old_text: str | None = None,
                     new_text: str | None = None) -> str:
    """Deterministic one-line summary for one change (no LLM)."""
    return _summarize(kind, label, extract_markers(old_text), extract_markers(new_text))


def _route(corpus: str, unit: str, section_id: str, kind: str | None = None) -> str:
    """The app deep link for a section/unit, or '' when the id is not addressable."""
    try:
        if corpus == "cfr":
            ref = ids.from_store_key("cfr", section_id, collection=unit,
                                     kind=kind if kind in ("section", "appendix") else None)
        elif corpus == "usc":
            ref = ids.from_store_key("usc", section_id, collection=unit)
        elif corpus == "constitution":
            ref = ids.from_store_key("constitution", section_id)
        else:
            return ""
        return ids.to_route(ref) or ""
    except Exception:
        return ""


# ---------------------------------------------------------------------------
# Section diffs
# ---------------------------------------------------------------------------

def _markers_to_text(markers: str | None) -> str:
    return markers or ""


def record_corpus_diff(corpus: str, unit: str, edition_to: str | None,
                       sections: Iterable[dict[str, Any]], *,
                       detected_at: str | None = None) -> dict[str, Any]:
    """Record the diff between the stored baseline and `sections` for `(corpus, unit)`.

    Each item needs `id`, `text` and optionally `label`, `part`, `kind`. The first call for
    a `(corpus, unit)` writes only the baseline (zero `changes` rows). Returns counts."""
    now = _now(detected_at)
    edition = str(edition_to or "")
    new: dict[str, dict[str, Any]] = {}
    for row in sections:
        sid = str(row.get("id") or "").strip()
        if not sid:
            continue
        text = row.get("text")
        markers = extract_markers(str(text or ""))
        new[sid] = {
            "hash": content_hash(str(text or "")),
            "label": _display_label(corpus, str(row.get("label") or ""), sid),
            "part": str(row.get("part") or ""),
            "kind": str(row.get("kind") or ""),
            "markers": markers,
            "markers_txt": ", ".join(markers),
        }
    con = changes_store.connect()
    if con is None:                                  # pragma: no cover - writer connect never None
        raise RuntimeError("could not open changes.sqlite3")
    with changes_store.WRITE_LOCK, closing(con):
        base = con.execute("SELECT edition FROM corpus_baselines WHERE corpus = ? AND unit = ?",
                           (corpus, unit)).fetchone()
        new_rows = [(corpus, unit, sid, it["hash"], it["label"], it["part"], edition, it["markers_txt"])
                    for sid, it in new.items()]
        if base is None:
            con.execute("DELETE FROM section_baselines WHERE corpus = ? AND unit = ?", (corpus, unit))
            con.executemany(
                "INSERT OR REPLACE INTO section_baselines "
                "(corpus, unit, section_id, content_hash, heading, part_id, edition, markers) "
                "VALUES (?,?,?,?,?,?,?,?)", new_rows)
            con.execute(
                "INSERT OR REPLACE INTO corpus_baselines (corpus, unit, edition, section_count, baselined_at) "
                "VALUES (?,?,?,?,?)", (corpus, unit, edition, len(new), now))
            con.commit()
            return {"baselined": True, "added": 0, "amended": 0, "removed": 0,
                    "edition_from": "", "edition_to": edition}
        edition_from = str(base[0] or "")
        old: dict[str, dict[str, Any]] = {}
        for r in con.execute(
                "SELECT section_id, content_hash, heading, part_id, markers FROM section_baselines "
                "WHERE corpus = ? AND unit = ? ORDER BY rowid", (corpus, unit)):
            old[str(r[0])] = {"hash": r[1], "label": r[2] or "", "part": r[3] or "", "markers": r[4] or ""}
        rows: list[tuple[Any, ...]] = []
        for sid, it in new.items():
            if sid not in old:
                rows.append((corpus, unit, sid, it["part"], "added", edition_from, edition, "corpus", sid,
                             _route(corpus, unit, sid, it["kind"] or None),
                             f"{it['label']} — added", now))
            elif it["hash"] != old[sid]["hash"]:
                summary = _summarize("amended", it["label"],
                                     extract_markers(_markers_to_text(old[sid]["markers"])), it["markers"])
                rows.append((corpus, unit, sid, it["part"], "amended", edition_from, edition, "corpus", sid,
                             _route(corpus, unit, sid, it["kind"] or None), summary, now))
        for sid, it in old.items():
            if sid not in new:
                label = _display_label(corpus, it["label"], sid)
                rows.append((corpus, unit, sid, it["part"], "removed", edition_from, edition, "corpus", sid,
                             _route(corpus, unit, sid), f"{label} — removed", now))
        if rows:
            con.executemany(
                "INSERT OR IGNORE INTO changes (corpus, unit, section_id, part_id, kind, edition_from, "
                "edition_to, source_corpus, source_id, route, summary, detected_at) "
                "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", rows)
        con.execute("DELETE FROM section_baselines WHERE corpus = ? AND unit = ?", (corpus, unit))
        con.executemany(
            "INSERT OR REPLACE INTO section_baselines "
            "(corpus, unit, section_id, content_hash, heading, part_id, edition, markers) "
            "VALUES (?,?,?,?,?,?,?,?)", new_rows)
        con.execute(
            "UPDATE corpus_baselines SET edition = ?, section_count = ?, baselined_at = ? "
            "WHERE corpus = ? AND unit = ?", (edition, len(new), now, corpus, unit))
        con.commit()
    added_n = sum(1 for r in rows if r[4] == "added")
    amended_n = sum(1 for r in rows if r[4] == "amended")
    removed_n = sum(1 for r in rows if r[4] == "removed")
    return {"baselined": False, "added": added_n, "amended": amended_n, "removed": removed_n,
            "edition_from": edition_from, "edition_to": edition}


# ---------------------------------------------------------------------------
# Upstream routing (FR → CFR, Public Law → U.S.C., Unified Agenda → CFR)
# ---------------------------------------------------------------------------

def _begin_routing(con: sqlite3.Connection, source_corpus: str, all_ids: Iterable[str],
                   now: str) -> set[str] | None:
    """Seen ids for `source_corpus`, or None on the first run (which writes only the
    baseline: every current upstream id plus the '*' marker, zero routed rows)."""
    seen = {str(r[0]) for r in con.execute(
        "SELECT source_id FROM upstream_seen WHERE source_corpus = ?", (source_corpus,))}
    if "*" not in seen:
        ids_sorted = sorted({str(i) for i in all_ids if i})
        con.executemany(
            "INSERT OR IGNORE INTO upstream_seen (source_corpus, source_id, first_seen_at) VALUES (?,?,?)",
            [(source_corpus, i, now) for i in ids_sorted] + [(source_corpus, "*", now)])
        con.commit()
        return None
    return seen


def _record_routed(con: sqlite3.Connection, source_corpus: str, rows: list[tuple[Any, ...]],
                   seen_new: list[str], now: str) -> int:
    if rows:
        con.executemany(
            "INSERT OR IGNORE INTO changes (corpus, unit, section_id, part_id, kind, edition_from, "
            "edition_to, source_corpus, source_id, route, summary, detected_at) "
            "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", rows)
    if seen_new:
        con.executemany(
            "INSERT OR IGNORE INTO upstream_seen (source_corpus, source_id, first_seen_at) VALUES (?,?,?)",
            [(source_corpus, sid, now) for sid in seen_new])
    con.commit()
    return len(rows)


def _fr_route(doc_number: str) -> str:
    try:
        return ids.to_route(ids.from_store_key("fr", doc_number)) or ""
    except Exception:
        return ""


def record_fr_routing(*, detected_at: str | None = None) -> dict[str, Any]:
    """Route newly ingested Federal Register documents to the CFR titles they cite."""
    now = _now(detected_at)
    con = changes_store.connect()
    if con is None:                                  # pragma: no cover
        raise RuntimeError("could not open changes.sqlite3")
    with changes_store.WRITE_LOCK, closing(con), fr_store.read_con() as frc:
        if frc is None:
            return {"baselined": False, "routed": 0, "source_corpus": "fr"}
        grouped: dict[str, list[tuple[str, str]]] = {}
        meta: dict[str, tuple[str, str]] = {}
        for r in frc.execute(
                "SELECT d.document_number, c.title, MIN(c.part), d.citation, d.title "
                "FROM documents d JOIN document_cfr c ON c.document_number = d.document_number "
                "GROUP BY d.document_number, c.title ORDER BY d.document_number, c.title"):
            doc_num = str(r[0])
            grouped.setdefault(doc_num, []).append((str(r[1]), str(r[2] or "")))
            meta.setdefault(doc_num, (str(r[3] or ""), str(r[4] or "")))
        seen = _begin_routing(con, "fr", grouped.keys(), now)
        if seen is None:
            return {"baselined": True, "routed": 0, "source_corpus": "fr"}
        rows: list[tuple[Any, ...]] = []
        new_ids: list[str] = []
        for doc_num, titles in grouped.items():
            if doc_num in seen:
                continue
            new_ids.append(doc_num)
            citation, doc_title = meta.get(doc_num, ("", ""))
            for title, part in titles:
                summary = f"FR {citation or doc_num} — {doc_title[:120] or 'document'}"
                rows.append(("cfr", title, "", part, "routed", "", "", "fr", doc_num,
                             _fr_route(doc_num), summary, now))
        routed = _record_routed(con, "fr", rows, new_ids, now)
        return {"baselined": False, "routed": routed, "source_corpus": "fr"}


def record_plaw_routing(*, detected_at: str | None = None) -> dict[str, Any]:
    """Route newly ingested Public Laws to the U.S.C. titles they cite."""
    now = _now(detected_at)
    con = changes_store.connect()
    if con is None:                                  # pragma: no cover
        raise RuntimeError("could not open changes.sqlite3")
    with changes_store.WRITE_LOCK, closing(con), plaw.read_con() as pc:
        if pc is None:
            return {"baselined": False, "routed": 0, "source_corpus": "plaw"}
        grouped: dict[str, list[str]] = {}
        meta: dict[str, tuple[str, str]] = {}
        for r in pc.execute(
                "SELECT l.id, u.title, l.citation, l.title FROM laws l "
                "JOIN law_usc u ON u.law_id = l.id ORDER BY l.id, u.title"):
            lid = str(r[0])
            grouped.setdefault(lid, []).append(str(r[1]))
            meta.setdefault(lid, (str(r[2] or ""), str(r[3] or "")))
        seen = _begin_routing(con, "plaw", grouped.keys(), now)
        if seen is None:
            return {"baselined": True, "routed": 0, "source_corpus": "plaw"}
        rows: list[tuple[Any, ...]] = []
        new_ids: list[str] = []
        for lid, titles in grouped.items():
            if lid in seen:
                continue
            new_ids.append(lid)
            citation, law_title = meta.get(lid, ("", ""))
            route = ""
            try:
                route = ids.to_route(ids.from_store_key("plaw", lid)) or ""
            except Exception:
                route = ""
            summary = f"{citation or f'Pub. L. {lid}'} — {law_title[:120] or 'Public Law'}"
            for title in dict.fromkeys(titles):
                rows.append(("usc", title, "", "", "routed", "", "", "plaw", lid, route, summary, now))
        routed = _record_routed(con, "plaw", rows, new_ids, now)
        return {"baselined": False, "routed": routed, "source_corpus": "plaw"}


def record_agenda_routing(*, detected_at: str | None = None) -> dict[str, Any]:
    """Route newly ingested Unified Agenda entries to their target CFR titles."""
    now = _now(detected_at)
    con = changes_store.connect()
    if con is None:                                  # pragma: no cover
        raise RuntimeError("could not open changes.sqlite3")
    with changes_store.WRITE_LOCK, closing(con), agenda.read_con() as ac:
        if ac is None:
            return {"baselined": False, "routed": 0, "source_corpus": "agenda"}
        newest_row = ac.execute("SELECT edition FROM editions ORDER BY edition DESC LIMIT 1").fetchone()
        if newest_row is None:
            return {"baselined": False, "routed": 0, "source_corpus": "agenda"}
        edition = str(newest_row[0])
        entries: list[tuple[str, str, list[str]]] = []
        for r in ac.execute(
                "SELECT rin, title, cfr_json FROM entries WHERE edition = ? "
                "AND cfr_json IS NOT NULL AND cfr_json != '' AND cfr_json != '[]' ORDER BY rin",
                (edition,)):
            try:
                cfr_list = json.loads(r[2]) if r[2] else []
            except ValueError:
                cfr_list = []
            titles: list[str] = []
            for item in cfr_list if isinstance(cfr_list, list) else []:
                for t in _CFR_TITLE_RE.findall(str(item)):
                    if t not in titles:
                        titles.append(t)
            if titles:
                entries.append((str(r[0]), str(r[1] or ""), titles))
        keys = [f"{rin}:{edition}" for rin, _title, _titles in entries]
        seen = _begin_routing(con, "agenda", keys, now)
        if seen is None:
            return {"baselined": True, "routed": 0, "source_corpus": "agenda"}
        rows: list[tuple[Any, ...]] = []
        new_ids: list[str] = []
        for rin, title, titles in entries:
            key = f"{rin}:{edition}"
            if key in seen:
                continue
            new_ids.append(key)
            route = ""
            try:
                route = ids.to_route(ids.from_store_key("agenda", rin, collection=edition)) or ""
            except Exception:
                route = ""
            summary = f"Unified Agenda {edition} — {title[:120] or rin}"
            for t in titles:
                rows.append(("cfr", t, "", "", "routed", "", "", "agenda", key, route, summary, now))
        routed = _record_routed(con, "agenda", rows, new_ids, now)
        return {"baselined": False, "routed": routed, "source_corpus": "agenda"}


# ---------------------------------------------------------------------------
# Dispatcher used by the builders and the hosted ingest scheduler
# ---------------------------------------------------------------------------

def _open_ro(path: Path) -> sqlite3.Connection | None:
    if not path.exists():
        return None
    try:
        con = sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True, timeout=5.0)
        con.row_factory = sqlite3.Row
        con.execute("PRAGMA query_only=ON")
        return con
    except sqlite3.Error:
        return None


def _cfr_items(con: sqlite3.Connection) -> list[dict[str, Any]]:
    return [{"id": r["id"], "kind": r["kind"], "label": r["label"], "part": r["part"] or "",
             "text": r["text"]} for r in con.execute(
        "SELECT id, kind, label, part, text FROM sections ORDER BY ord")]


def _cfr_meta(con: sqlite3.Connection) -> dict[str, str]:
    try:
        return {str(r["key"]): str(r["value"]) for r in con.execute("SELECT key, value FROM meta")}
    except sqlite3.Error:
        return {}


def record_target(corpus: str, title: int | None = None, edition_after: str | None = None, *,
                  detected_at: str | None = None) -> dict[str, Any]:
    """Record changes for one promoted corpus unit (or route its upstream documents).

    Never call this for a failed, partial or integrity-rejected build: it trusts the live
    store on disk. A partial CFR title (`meta.scope`) is refused because diffing it against
    a whole-title baseline would invent removals."""
    if corpus == "cfr":
        title_num = int(title or 0)
        con = _open_ro(config.db_path(title_num))
        if con is None:
            return {"skipped": "missing"}
        try:
            meta = _cfr_meta(con)
            if meta.get("scope"):
                return {"skipped": "partial"}
            items = _cfr_items(con)
            edition = edition_after or meta.get("edition") or ""
        except sqlite3.Error:
            return {"skipped": "unreadable"}
        finally:
            con.close()
        return record_corpus_diff("cfr", str(title_num), edition, items, detected_at=detected_at)
    if corpus == "usc":
        title_num = int(title or 0)
        with usc_store.read_con(title_num) as con:
            if con is None:
                return {"skipped": "missing"}
            meta = usc_store.meta(title_num)
            items = [{"id": r["id"], "label": f"§ {r['id']}", "part": r["chapter"] or "",
                      "text": r["text"]} for r in con.execute(
                "SELECT id, chapter, text FROM sections ORDER BY ord")]
        edition = edition_after or meta.get("release_point") or ""
        return record_corpus_diff("usc", str(title_num), edition, items, detected_at=detected_at)
    if corpus == "constitution":
        meta = constitution.status().get("meta") or {}
        with constitution.read_con() as con:
            if con is None:
                return {"skipped": "missing"}
            items = [{"id": r["id"], "label": r["label"], "text": r["text"]} for r in con.execute(
                "SELECT id, label, text FROM units ORDER BY ord")]
        edition = edition_after or str(meta.get("edition") or "")
        return record_corpus_diff("constitution", "constitution", edition, items, detected_at=detected_at)
    if corpus == "fr":
        return record_fr_routing(detected_at=detected_at)
    if corpus == "plaw":
        return record_plaw_routing(detected_at=detected_at)
    if corpus == "agenda":
        return record_agenda_routing(detected_at=detected_at)
    raise ValueError(f"unknown corpus {corpus!r}")


def _iso_utc() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()
