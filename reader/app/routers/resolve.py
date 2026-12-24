"""`GET /api/resolve`: one canonical address for a citation or id, with install status.

Backed by `app.ids` (the strict URRIs grammar) and `app.resolve` (the local, read-only
store lookup), this is the single resolver the reader links, search jumps, workspace pins,
backlinks and IBR lookups route through (Phase 1). It never fetches and never creates a
store: a corpus that is not installed is reported, not built.

The contract is a strict union over `outcome`:

    "resolved"       the citation names exactly one provision, and it is installed
    "ambiguous"      the name matches several provisions (an unqualified appendix id
                     that several parts carry as `{part}:{raw_id}`)
    "not_installed"  the citation names a provision in a corpus that is not installed
    "not_found"      the text is not a citation this resolver knows, or names no row

`urri`, `citation`, `route` and `url` come from `app.ids` (safe destinations only);
`edition` / `fetched_at` are the local store's provenance (empty when not installed).
"""
from __future__ import annotations

import sqlite3
from contextlib import closing

from fastapi import APIRouter, Query

from .. import config, ids, resolve, store, usc_store

router = APIRouter()


def _appendix_candidates(title: int, raw_name: str) -> list[dict]:
    """Distinct appendix rows in a CFR title whose id equals `raw_name` or is part-qualified
    `{part}:{raw_name}` (QUIRK-001/002 store the latter). Empty when the title is absent."""
    path = config.db_path(title)
    if not path.exists():
        return []
    escaped = raw_name.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    sql = ("SELECT id, kind, part, label FROM sections "
           "WHERE kind = 'appendix' AND (id = ? OR id LIKE '%:' || ? ESCAPE '\\') ORDER BY id")
    try:
        with closing(sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True, timeout=5.0)) as con:
            con.row_factory = sqlite3.Row
            con.execute("PRAGMA query_only=ON")
            rows = [dict(r) for r in con.execute(sql, (raw_name, escaped))]
    except sqlite3.Error:
        return []
    seen: set[str] = set()
    out: list[dict] = []
    for r in rows:
        if r["id"] not in seen:
            seen.add(r["id"])
            out.append(r)
    return out


def _cfr_provenance(title: int) -> dict[str, str]:
    try:
        m = store.meta(title)
    except (sqlite3.Error, OSError):
        return {"edition": "", "fetched_at": ""}
    return {"edition": m.get("edition", ""), "fetched_at": m.get("fetched_at", "")}


def _usc_provenance(title: int) -> dict[str, str]:
    try:
        m = usc_store.meta(title)
    except (sqlite3.Error, OSError):
        return {"edition": "", "fetched_at": ""}
    return {"edition": m.get("release_point", ""), "fetched_at": m.get("built_at", "")}


def _provenance(ref: ids.Ref) -> dict[str, str]:
    if ref.corpus == "cfr":
        return _cfr_provenance(int(ref.collection))
    if ref.corpus == "usc":
        return _usc_provenance(ids.usc_title_code(ref.collection))
    return {"edition": "", "fetched_at": ""}


def _candidate(ref: ids.Ref, row: dict) -> dict:
    key = ids.from_store_key(ref.corpus, row["id"], collection=ref.collection, kind=row.get("kind"))
    return {"urri": key.id, "citation": ids.to_citation(key), "route": ids.to_route(key),
            "part": row.get("part"), "label": row.get("label")}


def outcome(q: str, default_title: int | None = None) -> dict:
    """The strict-union result for one citation or id."""
    base: dict = {"query": q, "outcome": "not_found"}
    try:
        ref = ids.resolve(q, default_title)
    except ids.IdError:
        return base

    # An unqualified appendix name can name one appendix per part (`{part}:{raw_id}`); more
    # than one match is ambiguous, never silently substituted. One match is the row itself.
    candidates: list[dict] = []
    found: dict | None = None
    if ref.corpus == "cfr" and ref.kind == "appendix" and ":" not in ref.key:
        rows = _appendix_candidates(int(ref.collection), ref.key)
        if len(rows) > 1:
            prov = _cfr_provenance(int(ref.collection))
            return {
                **base, "outcome": "ambiguous", "corpus": "cfr", "installed": True,
                "urri": None, "citation": None, "route": None,
                "edition": prov["edition"], "fetched_at": prov["fetched_at"],
                "candidates": [_candidate(ref, r) for r in rows],
            }
        if len(rows) == 1:
            candidates = [_candidate(ref, rows[0])]
            found = {"installed": True, "rows": rows}

    if found is None:
        found = resolve.lookup(ref)
    installed = bool(found["installed"])
    rows = found.get("rows") or []
    prov = _provenance(ref)
    route, url = ids.to_route(ref), ids.to_url(ref)
    extra: dict = {}
    if ref.kind == "page" and rows:
        doc = ids.fr_document(rows[0]["document_number"])
        route, url = ids.to_route(doc), ids.to_url(doc)
        extra["document"] = {"id": doc.id, "route": route, "url": url}
    return {
        **base,
        "outcome": "resolved" if installed and rows else ("not_installed" if not installed else "not_found"),
        "urri": ref.id, "address": str(ref), "corpus": ref.corpus,
        "citation": ids.to_citation(ref), "route": route, "url": url,
        "installed": installed, "edition": prov["edition"], "fetched_at": prov["fetched_at"],
        "candidates": candidates,
        **extra,
    }


@router.get("/api/resolve")
def resolve_route(
    q: str = Query(..., max_length=ids.MAX_ID_LEN),
    default_title: int | None = Query(None, ge=1, le=50),
) -> dict:
    """Resolve one citation or id to its canonical address, route and install status."""
    return outcome(q, default_title)
