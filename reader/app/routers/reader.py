"""Reader routers: title discovery, global search, the title-scoped routes and the
legacy un-prefixed Title 29 aliases.

Split into four routers so main.py can keep the original registration order:
`titles_router` first, `search_router` after the library router, `title_router`
after the news router (or /api/news/... would be captured as a title), and
`legacy_router` last.
"""
from __future__ import annotations

import asyncio
import json
import sqlite3

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from fastapi.responses import FileResponse

from .. import agenda, config, constitution, fr_store, library, news_store, plaw, profiles, schemas, store, usc_store
from ..citations import graph
from . import deps

titles_router = APIRouter()
search_router = APIRouter()
title_router = APIRouter(prefix="/api/{title}")
legacy_router = APIRouter()


def _safe_int(val, default: int = 0) -> int:
    try:
        return int(val)
    except (TypeError, ValueError):
        return default


def _parse_scope(raw: str | None) -> tuple[list[str] | None, int]:
    if not raw:
        return None, 0
    try:
        scope = json.loads(raw)
    except (ValueError, TypeError):
        return [], 0
    if not isinstance(scope, dict):
        return [], 0
    parts: list[str] = []
    for p in scope.get("parts") or []:
        sp = str(p)
        if sp and sp not in parts:
            parts.append(sp)
    sections = scope.get("sections") or []
    for p in sorted({str(s.get("part")) for s in sections if isinstance(s, dict) and s.get("part")}):
        if p not in parts:
            parts.append(p)
    return parts, len(sections)


def _missing_sections(m: dict) -> dict:
    """FT-08: how many sections eCFR's table of contents lists that had no text in the download
    (`missing_sections`, None for a title built before this was recorded) and up to ten of
    their ids (`missing_sample`)."""
    raw = m.get("missing_leaves")
    try:
        sample = [str(x) for x in json.loads(m.get("missing_sample") or "[]")][:10]
    except (TypeError, ValueError):
        sample = []
    return {"missing_sections": _safe_int(raw, 0) if raw is not None else None, "missing_sample": sample}


@titles_router.get("/api/titles", response_model=list[schemas.TitleSummary])
def list_titles() -> list[dict]:
    """List all installed CFR titles and their metadata."""
    installed = config.installed_titles()
    ai_on = config.anthropic_key() is not None
    results = []
    for t in installed:
        m, _unreadable = store.safe_meta(t)
        results.append({
            "title": t,
            "name": m.get("title_name") or f"Title {t}",
            "edition": m.get("edition"),
            "built_at": m.get("built_at"),
            "section_count": _safe_int(m.get("section_count"), 0),
            "partial": bool(m.get("scope")),
            "ai_configured": ai_on,
            **_missing_sections(m),
        })
    return results


@titles_router.get("/api/titles/snapshot")
def titles_snapshot(response: Response) -> dict:
    """Offline-safe living snapshot of installed titles for the Home screen."""
    response.headers["Cache-Control"] = "no-store"
    blurbs = library._BLURBS.get("titles", {})
    ai_on = config.anthropic_key() is not None
    rows = []
    for t in config.installed_titles():
        m, unreadable = store.safe_meta(t)
        scope_parts, scope_sections_count = _parse_scope(m.get("scope"))
        b = blurbs.get(str(t), {})
        rows.append({
            "title": t,
            "name": m.get("title_name") or profiles.TITLE_NAMES.get(t) or f"Title {t}",
            "edition": m.get("edition"),
            "built_at": m.get("built_at"),
            "section_count": _safe_int(m.get("section_count"), 0),
            "partial": scope_parts is not None,
            "unreadable": unreadable,
            "scope_parts": scope_parts,
            "scope_sections_count": scope_sections_count,
            "desk": b.get("desk", library.OTHER_DESK),
            "agencies": list(b.get("agencies", [])),
            "summary": b.get("summary", ""),
            "news": news_store.summary_for_title(t),
        })
    return {"ai_configured": ai_on, "titles": rows}


@titles_router.get("/api/frameworks")
def list_frameworks(response: Response) -> dict:
    """Which federal frameworks are installed, from file presence only (no store is opened,
    none is created). The frontend reads it at start so a server with no CFR title but
    another framework still gets Home and search."""
    response.headers["Cache-Control"] = "no-store"
    return {
        "cfr": len(config.installed_titles()),
        "usc": len(usc_store.installed_titles()),
        "constitution": constitution.exists(),
        "plaw": plaw.exists(),
        "agenda": agenda.exists(),
        "fr": fr_store.exists(),
    }


@titles_router.get("/api/profiles")
def list_profiles() -> dict:
    """First-run profiles (curated titles and parts) and the names of all 50 CFR titles."""
    return {"profiles": profiles.PROFILES, "title_names": profiles.TITLE_NAMES}


_INCLUDE = "fr|usc|constitution|plaw|agenda"

_COVERAGE_LABELS = {
    "cfr": "CFR", "usc": "United States Code", "constitution": "Constitution",
    "plaw": "Public Laws", "fr": "Federal Register", "agenda": "Unified Agenda",
}
_OFFICIAL_SOURCES = {
    "cfr": {"label": "eCFR", "url": "https://www.ecfr.gov/"},
    "usc": {"label": "U.S. Code (OLRC)", "url": "https://uscode.house.gov/"},
    "constitution": {"label": "GovInfo", "url": "https://www.govinfo.gov/"},
    "plaw": {"label": "GovInfo", "url": "https://www.govinfo.gov/"},
    "fr": {"label": "Federal Register", "url": "https://www.federalregister.gov/"},
    "agenda": {"label": "RegInfo", "url": "https://www.reginfo.gov/"},
}


def _corpus_installed(key: str) -> bool:
    try:
        if key == "cfr":
            return bool(config.installed_titles())
        if key == "usc":
            return bool(usc_store.installed_titles())
        if key == "constitution":
            return constitution.exists()
        if key == "plaw":
            return plaw.exists()
        if key == "fr":
            return fr_store.exists()
        if key == "agenda":
            return agenda.exists()
    except (OSError, sqlite3.Error, ValueError, TypeError):
        return False
    return False


def _search_coverage(target_title: int | str, extra: set[str]) -> dict:
    """What a search actually looked at: installed editions, omitted corpora, official links."""
    installed_cfr = config.installed_titles()
    if target_title == "all":
        searched_cfr = list(installed_cfr)
    else:
        try:
            t = int(target_title)
        except (TypeError, ValueError):
            t = -1
        searched_cfr = [t] if t in installed_cfr else []
    editions: dict[str, str | None] = {}
    for t in searched_cfr:
        try:
            m = store.meta(t)
            editions[str(t)] = m.get("edition") or None
        except (OSError, sqlite3.Error):
            editions[str(t)] = None
    searched: list[str] = ["cfr"] if searched_cfr else []
    installed: dict[str, bool] = {"cfr": bool(installed_cfr)}
    notes: list[str] = []
    if not installed_cfr:
        notes.append("No CFR titles are installed, so CFR text was not searched.")
    elif target_title == "all":
        notes.append(f"Searched {len(searched_cfr)} installed CFR title{'s' if len(searched_cfr) != 1 else ''}.")
        if len(installed_cfr) < 49:
            notes.append("CFR titles that are not installed on this computer were not searched.")
    else:
        only = str(searched_cfr[0]) if searched_cfr else str(target_title)
        notes.append(f"Searched CFR Title {only} only.")
    for key in ("usc", "constitution", "plaw", "fr", "agenda"):
        if key not in extra:
            continue
        ok = _corpus_installed(key)
        installed[key] = ok
        if ok:
            searched.append(key)
        else:
            notes.append(f"{_COVERAGE_LABELS[key]} is not installed, so it was not searched.")
    if "plaw" in searched:
        notes.append("Public Laws coverage starts with the 113th Congress (2013).")
    if "fr" in searched:
        notes.append("Federal Register coverage is the local FR archive; uncached preambles fetch from FederalRegister.gov.")
    if "agenda" in searched:
        notes.append("Unified Agenda coverage is the downloaded reginfo.gov editions only.")
    keys = ["cfr"] + [k for k in ("usc", "constitution", "plaw", "fr", "agenda") if k in extra]
    official: list[dict] = []
    seen_urls: set[str] = set()
    for key in keys:
        src = _OFFICIAL_SOURCES.get(key)
        if src and src["url"] not in seen_urls:
            seen_urls.add(src["url"])
            official.append(dict(src))
    return {"searched": searched, "installed": installed, "cfr_titles": searched_cfr,
            "editions": editions, "notes": notes, "official_sources": official}


@search_router.get("/api/search", response_model=schemas.SearchResponse)
async def search_global(
    q: str = Query(..., max_length=200),
    title: str | None = None,
    part: str | None = Query(None, max_length=40),
    limit: int = Query(30, ge=1, le=100),
    include: str | None = Query(None, pattern=f"^({_INCLUDE})(,({_INCLUDE}))*$"),
) -> dict:
    """Search within a specific title, or across all installed titles if title='all' or omitted.
    `include` is a comma-separated list of `fr`, `usc`, `constitution`, `plaw` and `agenda`;
    each adds that corpus as its own block ({installed, total, results}), leaving the CFR
    result shape untouched."""
    target_title: int | str = title if title else "all"
    if target_title != "all":
        if not str(target_title).isdigit() or int(target_title) not in config.installed_titles():
            raise HTTPException(404, f"CFR Title {target_title} is not installed on this server.")
        target_title = int(target_title)
    try:
        res = await asyncio.to_thread(store.search, q, part=part, limit=limit, title=target_title)
    except FileNotFoundError:
        raise HTTPException(404, "That CFR title is not installed on this server.") from None
    except sqlite3.Error:
        raise HTTPException(503, "A CFR database is temporarily unavailable.") from None
    extra = set((include or "").split(",")) - {""}
    if "fr" in extra:
        res["fr"] = await asyncio.to_thread(_search_fr, q, min(limit, 20))
    if "usc" in extra:
        res["usc"] = await asyncio.to_thread(usc_store.search, q, None, min(limit, 20))
    if "constitution" in extra:
        res["constitution"] = await asyncio.to_thread(constitution.search, q, min(limit, 20))
    if "plaw" in extra:
        res["plaw"] = await asyncio.to_thread(plaw.search, q, min(limit, 20))
    if "agenda" in extra:
        res["agenda"] = await asyncio.to_thread(agenda.search, q, min(limit, 20))
    res["coverage"] = await asyncio.to_thread(_search_coverage, target_title, extra)
    return res


def _search_fr(q: str, limit: int) -> dict:
    with fr_store.read_con() as con:
        if con is None:
            return {"installed": False, "total": 0, "results": []}
        return {"installed": True, **fr_store.search(con, q, limit=limit)}


@title_router.get("/meta")
def get_title_meta(title: int = Depends(deps.valid_installed_title)) -> dict:
    m, unreadable = store.safe_meta(title)
    if unreadable:
        raise HTTPException(503, f"Title {title} database is temporarily unavailable.")
    return {
        "title": title,
        "name": m.get("title_name") or f"Title {title}",
        "edition": m.get("edition"),
        "built_at": m.get("built_at"),
        "section_count": _safe_int(m.get("section_count"), 0),
        "ai_configured": config.anthropic_key() is not None,
        **_missing_sections(m),
    }


@title_router.get("/tree")
def get_title_tree(title: int = Depends(deps.valid_installed_title)) -> FileResponse:
    path = config.tree_path(title)
    if not path.exists():
        raise HTTPException(404, f"Tree not found for Title {title}")
    return FileResponse(path, media_type="application/json")


@title_router.get("/section/{section_id:path}", response_model=schemas.SectionResponse)
def get_title_section(
    section_id: str,
    title: int = Depends(deps.valid_installed_title),
    unit: str | None = None,
) -> dict:
    """`?unit=KEY` (or `?unit=` for the first) returns just that unit of a long section."""
    try:
        sec = store.get_section(section_id, title=title, unit=unit)
    except FileNotFoundError:
        raise HTTPException(404, f"CFR Title {title} is not installed on this server.") from None
    except sqlite3.Error:
        raise HTTPException(503, f"Title {title} database is temporarily unavailable.") from None
    if not sec:
        raise HTTPException(404, f"No section {section_id!r} in Title {title}")
    return sec


@title_router.get("/part/{part}")
def get_title_part(part: str, title: int = Depends(deps.valid_installed_title)) -> dict:
    try:
        return store.get_part_front_matter(part, title=title)
    except FileNotFoundError:
        raise HTTPException(404, f"CFR Title {title} is not installed on this server.") from None
    except sqlite3.Error:
        raise HTTPException(503, f"Title {title} database is temporarily unavailable.") from None


@title_router.get("/part/{part}/full")
def get_title_part_full(part: str, title: int = Depends(deps.valid_installed_title)) -> dict:
    try:
        sections = store.part_full(part, title=title)
    except FileNotFoundError:
        raise HTTPException(404, f"CFR Title {title} is not installed on this server.") from None
    except sqlite3.Error:
        raise HTTPException(503, f"Title {title} database is temporarily unavailable.") from None
    if not sections:
        raise HTTPException(404, f"No sections in Part {part} of Title {title}")
    return {"title": title, "part": part, "sections": sections}


@title_router.get("/search", response_model=schemas.SearchResponse)
async def search_title(
    q: str = Query(..., max_length=200),
    part: str | None = Query(None, max_length=40),
    limit: int = Query(30, ge=1, le=100),
    title: int = Depends(deps.valid_installed_title),
) -> dict:
    try:
        res = await asyncio.to_thread(store.search, q, part=part, limit=limit, title=title)
        res["coverage"] = await asyncio.to_thread(_search_coverage, title, set())
        return res
    except FileNotFoundError:
        raise HTTPException(404, f"CFR Title {title} is not installed on this server.") from None
    except sqlite3.Error:
        raise HTTPException(503, f"Title {title} database is temporarily unavailable.") from None


@title_router.get("/references")
async def get_title_references(title: int = Depends(deps.valid_installed_title)) -> dict:
    try:
        return await asyncio.to_thread(graph.get_references, title)
    except FileNotFoundError:
        raise HTTPException(404, f"CFR Title {title} is not installed on this server.") from None
    except sqlite3.Error:
        raise HTTPException(503, f"Title {title} database is temporarily unavailable.") from None


@title_router.get("/citations/{section_id:path}")
async def get_section_citations(
    section_id: str,
    title: int = Depends(deps.valid_installed_title),
) -> dict:
    try:
        res = await asyncio.to_thread(graph.get_section_graph, title, section_id)
    except FileNotFoundError:
        raise HTTPException(404, f"CFR Title {title} is not installed on this server.") from None
    except sqlite3.Error:
        raise HTTPException(503, f"Title {title} database is temporarily unavailable.") from None
    if not res:
        raise HTTPException(404, f"No section {section_id!r} in Title {title}")
    return res


# --- Legacy un-prefixed aliases for Title 29 (backward compatibility) ---

def _default_title() -> int:
    """Title 29, if installed; 404 like the prefixed routes otherwise."""
    return deps.valid_installed_title(config.LEGACY_ALIAS_TITLE)


@legacy_router.get("/api/meta")
def get_meta() -> dict:
    return get_title_meta(title=_default_title())


@legacy_router.get("/api/tree")
def get_tree() -> FileResponse:
    return get_title_tree(title=_default_title())


@legacy_router.get("/api/section/{section_id:path}", response_model=schemas.SectionResponse)
def get_section(section_id: str, unit: str | None = None) -> dict:
    return get_title_section(section_id, title=_default_title(), unit=unit)


@legacy_router.get("/api/part/{part}")
def get_part(part: str) -> dict:
    return get_title_part(part, title=_default_title())


@legacy_router.get("/api/part/{part}/full")
def get_part_full(part: str) -> dict:
    return get_title_part_full(part, title=_default_title())
