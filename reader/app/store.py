"""Read-side access to the federated CFR databases."""
from __future__ import annotations

import json
import logging
import re
import sqlite3
import threading
import time
from collections import OrderedDict
from contextlib import contextmanager
from typing import Any, Iterator

from . import config
from .render import SectionDoc, clean_label, render_fragment_html, section_doc

logger = logging.getLogger(__name__)

_local = threading.local()
# Every open connection, across threads, paired with its own RLock so release_title() can
# close handles cleanly on Windows without closing a connection mid-query on another thread.
# Bounded per thread and process-wide so installing all 50 CFR titles cannot exhaust the
# OS file-descriptor limit (macOS defaults to 256 soft limit).
_MAX_THREAD_CONS = 6
_MAX_TOTAL_CONS = 24
_registry_lock = threading.Lock()
_registry: list[tuple[int, sqlite3.Connection, threading.RLock]] = []
_con_locks: dict[int, threading.RLock] = {}
_generation: dict[int, int] = {}
_swapping: set[int] = set()

_cache_lock = threading.Lock()
_meta_cache: dict[int, dict] = {}
_known_ids_cache: dict[int, frozenset[str]] = {}
_known_parts_cache: dict[int, frozenset[str]] = {}
_section_doc_cache: OrderedDict[tuple[str, int], SectionDoc | None] = OrderedDict()
_section_html_cache: OrderedDict[tuple[str, int], str | None] = OrderedDict()
_unit_html_cache: OrderedDict[tuple[str, str, int], str | None] = OrderedDict()
_section_unknown_cache: OrderedDict[tuple[str, int], dict] = OrderedDict()

_SECTION_DOC_MAX = 32
_SECTION_HTML_MAX = 512
_UNIT_HTML_MAX = 1024
_SECTION_UNKNOWN_MAX = 512


def _close_evicted(to_close: list[tuple[sqlite3.Connection, threading.RLock]]) -> None:
    """Close evicted connections whose locks were acquired non-blocking under `_registry_lock`."""
    for con, lock in to_close:
        try:
            con.close()
        except Exception:
            pass
        finally:
            lock.release()


def _evict_registry_locked(
    keep_id: int,
    preferred_ids: set[int] | None = None,
) -> list[tuple[sqlite3.Connection, threading.RLock]]:
    """Evict idle connections from `_registry` (caller holds `_registry_lock`)."""
    to_close: list[tuple[sqlite3.Connection, threading.RLock]] = []
    if preferred_ids:
        keep: list[tuple[int, sqlite3.Connection, threading.RLock]] = []
        for entry in _registry:
            _t, con, lock = entry
            cid = id(con)
            if cid in preferred_ids and cid != keep_id and lock.acquire(blocking=False):
                _con_locks.pop(cid, None)
                to_close.append((con, lock))
            else:
                keep.append(entry)
        _registry[:] = keep
    while len(_registry) > _MAX_TOTAL_CONS:
        evicted_idx: int | None = None
        for idx, (_t, con, lock) in enumerate(_registry):
            cid = id(con)
            if cid == keep_id:
                continue
            if lock.acquire(blocking=False):
                _con_locks.pop(cid, None)
                to_close.append((con, lock))
                evicted_idx = idx
                break
        if evicted_idx is None:
            break
        _registry.pop(evicted_idx)
    return to_close


def db(title: int = config.DEFAULT_TITLE) -> sqlite3.Connection:
    """Return a thread-local SQLite connection for the specified CFR title."""
    cons: OrderedDict[int, tuple[sqlite3.Connection, int]] | None = getattr(_local, "cons", None)
    if cons is None:
        cons = OrderedDict()
        _local.cons = cons
    entry = cons.get(title)
    with _registry_lock:
        gen = _generation.get(title, 0)
        if entry is not None and entry[1] == gen and id(entry[0]) in _con_locks:
            cid = id(entry[0])
            cons.move_to_end(title)
            for idx, reg_entry in enumerate(_registry):
                if id(reg_entry[1]) == cid:
                    _registry.append(_registry.pop(idx))
                    break
            return entry[0]
    if entry is not None:
        cons.pop(title, None)
    path = config.db_path(title)
    con = None
    for _ in range(2):
        if not path.exists():
            raise FileNotFoundError(f"Title {title} is not installed (no database at {path})")
        # Open read-only via the SQLite URI, so a concurrent remove() between the exists() check
        # and the open can never silently recreate a 0-byte database on disk.
        con = sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True, timeout=5.0,
                              check_same_thread=False)
        try:
            con.row_factory = sqlite3.Row
            con.execute("PRAGMA busy_timeout = 5000")
            con.execute("PRAGMA query_only = ON")
        except sqlite3.Error:
            con.close()
            con = None
            continue
        lock = threading.RLock()
        to_close: list[tuple[sqlite3.Connection, threading.RLock]] = []
        with _registry_lock:
            if gen != _generation.get(title, 0) or title in _swapping:
                con.close()
                con = None
                gen = _generation.get(title, 0)
                continue
            _registry.append((title, con, lock))
            _con_locks[id(con)] = lock
            cons[title] = (con, gen)
            cons.move_to_end(title)
            preferred_ids: set[int] = set()
            while len(cons) > _MAX_THREAD_CONS:
                _old_title, (old_con, _old_gen) = cons.popitem(last=False)
                preferred_ids.add(id(old_con))
            to_close = _evict_registry_locked(id(con), preferred_ids)
        if to_close:
            _close_evicted(to_close)
        return con
    raise FileNotFoundError(f"Title {title} is not readable (no database at {path})")


@contextmanager
def read_db(title: int = config.DEFAULT_TITLE) -> Iterator[sqlite3.Connection]:
    """Acquire the title's connection and hold its per-connection lock while querying.
    A concurrent `release_title()` or LRU eviction can close the connection between `db()`
    and the lock lookup; in that case reopen instead of yielding a closed handle."""
    for _ in range(4):
        con = db(title)
        with _registry_lock:
            lock = _con_locks.get(id(con))
        if lock is None:
            continue
        lock.acquire()
        with _registry_lock:
            alive = id(con) in _con_locks
        if not alive:
            lock.release()
            continue
        try:
            yield con
        finally:
            lock.release()
        return
    raise FileNotFoundError(f"Title {title} is not readable")


def release_title(title: int) -> None:
    """Close every thread's connection to `title` and drop cached renders for `title`."""
    to_close: list[tuple[sqlite3.Connection, threading.RLock]] = []
    with _registry_lock:
        _generation[title] = _generation.get(title, 0) + 1
        keep = []
        for t, con, lock in _registry:
            if t == title:
                _con_locks.pop(id(con), None)
                to_close.append((con, lock))
            else:
                keep.append((t, con, lock))
        _registry[:] = keep
    for con, lock in to_close:
        with lock:
            try:
                con.close()
            except Exception:
                pass
    clear_caches(title)


def begin_swap(title: int) -> None:
    """Mark `title` as actively replacing its on-disk files and release existing handles."""
    with _registry_lock:
        _swapping.add(title)
    release_title(title)


def end_swap(title: int) -> None:
    """Finish file replacement for `title` and drop any caches populated mid-swap."""
    with _registry_lock:
        _swapping.discard(title)
    release_title(title)


def _is_swapping(title: int) -> bool:
    with _registry_lock:
        return title in _swapping


def registered_titles() -> set[int]:
    """Every CFR title that has (or recently had) an open connection."""
    with _registry_lock:
        return {t for t, _, _ in _registry} | set(_generation)


def _generation_of(title: int) -> int:
    with _registry_lock:
        return _generation.get(title, 0)


def _cache_ok(title: int, gen: int) -> bool:
    with _registry_lock:
        return title not in _swapping and _generation.get(title, 0) == gen


def clear_caches(title: int | None = None) -> None:
    from .citations import graph
    with _cache_lock:
        if title is None:
            _meta_cache.clear()
            _known_ids_cache.clear()
            _known_parts_cache.clear()
            _section_doc_cache.clear()
            _section_html_cache.clear()
            _unit_html_cache.clear()
            _section_unknown_cache.clear()
        else:
            _meta_cache.pop(title, None)
            _known_ids_cache.pop(title, None)
            _known_parts_cache.pop(title, None)
            for dk in [k for k in _section_doc_cache if k[1] == title]:
                _section_doc_cache.pop(dk, None)
            for hk in [k for k in _section_html_cache if k[1] == title]:
                _section_html_cache.pop(hk, None)
            for uk in [k for k in _unit_html_cache if k[2] == title]:
                _unit_html_cache.pop(uk, None)
            for nk in [k for k in _section_unknown_cache if k[1] == title]:
                _section_unknown_cache.pop(nk, None)
    graph.clear_caches(title)


def reset_connections() -> None:
    """Close all open connections and clear in-memory caches."""
    to_close: list[tuple[sqlite3.Connection, threading.RLock]] = []
    with _registry_lock:
        for t in {t for t, _, _ in _registry} | set(_generation):
            _generation[t] = _generation.get(t, 0) + 1
        _swapping.clear()
        for _, c, lock in _registry:
            _con_locks.pop(id(c), None)
            to_close.append((c, lock))
        _registry.clear()
    for c, lock in to_close:
        with lock:
            try:
                c.close()
            except Exception:
                pass
    _local.__dict__.clear()
    clear_caches(None)


def _lru_get(cache: OrderedDict, key):
    with _cache_lock:
        if key in cache:
            cache.move_to_end(key)
            return True, cache[key]
    return False, None


def _lru_put(cache: OrderedDict, key, val, maxsize: int) -> None:
    with _cache_lock:
        cache[key] = val
        cache.move_to_end(key)
        while len(cache) > maxsize:
            cache.popitem(last=False)


def meta(title: int = config.DEFAULT_TITLE) -> dict:
    gen = _generation_of(title)
    if not _is_swapping(title):
        with _cache_lock:
            if title in _meta_cache:
                return _meta_cache[title]
    with read_db(title) as con:
        val = {r["key"]: r["value"] for r in con.execute("SELECT key, value FROM meta")}
    if _cache_ok(title, gen):
        with _cache_lock:
            _meta_cache[title] = val
    return val


meta.cache_clear = lambda: clear_caches(None)  # type: ignore[attr-defined]


def safe_meta(title: int) -> tuple[dict, bool]:
    """Read `meta(title)` with fault isolation. Returns (meta_dict, unreadable)."""
    try:
        return meta(title), False
    except (sqlite3.Error, OSError):
        return {}, True


def edition(title: int = config.DEFAULT_TITLE) -> str:
    return meta(title).get("edition", "")


def known_ids(title: int = config.DEFAULT_TITLE) -> frozenset[str]:
    """Return known section IDs for `title`, never caching transient read failures."""
    try:
        gen = _generation_of(title)
        if not _is_swapping(title):
            with _cache_lock:
                if title in _known_ids_cache:
                    return _known_ids_cache[title]
        with read_db(title) as con:
            val = frozenset(r[0] for r in con.execute("SELECT id FROM sections"))
        if _cache_ok(title, gen):
            with _cache_lock:
                _known_ids_cache[title] = val
        return val
    except (sqlite3.Error, OSError):
        return frozenset()


known_ids.cache_clear = lambda: _known_ids_cache.clear()  # type: ignore[attr-defined]


def known_parts(title: int = config.DEFAULT_TITLE) -> frozenset[str]:
    """Return known part IDs for `title`, never caching transient read failures."""
    try:
        gen = _generation_of(title)
        if not _is_swapping(title):
            with _cache_lock:
                if title in _known_parts_cache:
                    return _known_parts_cache[title]
        with read_db(title) as con:
            val = frozenset(r[0] for r in con.execute("SELECT DISTINCT part FROM sections WHERE part IS NOT NULL"))
        if _cache_ok(title, gen):
            with _cache_lock:
                _known_parts_cache[title] = val
        return val
    except (sqlite3.Error, OSError):
        return frozenset()


known_parts.cache_clear = lambda: _known_parts_cache.clear()  # type: ignore[attr-defined]


def is_known_in_title(title: int, section_id: str) -> bool:
    try:
        return section_id in known_ids(title)
    except Exception:
        return False


def normalize_id(raw: str, title: int | None = config.DEFAULT_TITLE) -> str:
    """Accepts '§ 541.100', '29 CFR 541.100', '541.100(a)(1)' and returns '541.100'.
    A leading `<N> CFR` is stripped only when `title` is None or matches N, so a query
    for '40 CFR 1.1' never resolves as an exact hit in Title 29."""
    s = raw.strip()
    if title is not None and s in known_ids(title):
        return s
    m = re.match(r"^(\d{1,2})\s*C\.?F\.?R\.?\s*", s, flags=re.I)
    if m:
        if title is not None and int(m.group(1)) != int(title):
            return s
        s = s[m.end():]
    s = re.sub(r"^(§+\s*)?", "", s).strip()
    s = re.sub(r"(\([^)]*\))+$", "", s).strip()
    return s


def _build_section_doc(section_id: str, title: int) -> SectionDoc | None:
    with read_db(title) as con:
        row = con.execute("SELECT xml FROM sections WHERE id = ?", (section_id,)).fetchone()
    if not row:
        return None
    return section_doc(
        row["xml"],
        known=known_ids(title).__contains__,
        title=title,
        known_by_title=is_known_in_title,
        installed_titles=config.installed_titles,
        known_parts=known_parts(title).__contains__,
    )


def _section_doc(section_id: str, title: int = config.DEFAULT_TITLE) -> SectionDoc | None:
    """A parsed section (units, levels), shared by the full and per-unit renders."""
    key = (section_id, title)
    gen = _generation_of(title)
    if _is_swapping(title):
        return _build_section_doc(section_id, title)
    hit, val = _lru_get(_section_doc_cache, key)
    if hit:
        return val
    val = _build_section_doc(section_id, title)
    if _cache_ok(title, gen):
        _lru_put(_section_doc_cache, key, val, _SECTION_DOC_MAX)
    return val


_section_doc.cache_clear = lambda: _section_doc_cache.clear()  # type: ignore[attr-defined]


def _scan_unknown_tags(section_id: str, title: int) -> dict:
    from .render import html as render_html
    with read_db(title) as con:
        row = con.execute("SELECT xml FROM sections WHERE id = ?", (section_id,)).fetchone()
    return render_html.unknown_tags(row["xml"]) if row else {}


def section_unknown_tags(section_id: str, title: int = config.DEFAULT_TITLE) -> dict:
    """`{tag: count}` of XML tags this section renders via the bare `<span>` fallback. Empty when
    every tag is mapped. Cached per section and dropped on swap."""
    key = (section_id, title)
    gen = _generation_of(title)
    if _is_swapping(title):
        return _scan_unknown_tags(section_id, title)
    hit, val = _lru_get(_section_unknown_cache, key)
    if hit:
        return val
    val = _scan_unknown_tags(section_id, title)
    if _cache_ok(title, gen):
        _lru_put(_section_unknown_cache, key, val, _SECTION_UNKNOWN_MAX)
    return val


def section_html(section_id: str, title: int = config.DEFAULT_TITLE) -> str | None:
    key = (section_id, title)
    gen = _generation_of(title)
    if _is_swapping(title):
        doc = _section_doc(section_id, title)
        return doc.full_html() if doc else None
    hit, val = _lru_get(_section_html_cache, key)
    if hit:
        return val
    doc = _section_doc(section_id, title)
    val = doc.full_html() if doc else None
    if _cache_ok(title, gen):
        _lru_put(_section_html_cache, key, val, _SECTION_HTML_MAX)
    return val


section_html.cache_clear = lambda: _section_html_cache.clear()  # type: ignore[attr-defined]


def unit_html(section_id: str, key: str, title: int = config.DEFAULT_TITLE) -> str | None:
    ck = (section_id, key, title)
    gen = _generation_of(title)
    if _is_swapping(title):
        doc = _section_doc(section_id, title)
        return doc.unit_html(key) if doc else None
    hit, val = _lru_get(_unit_html_cache, ck)
    if hit:
        return val
    doc = _section_doc(section_id, title)
    val = doc.unit_html(key) if doc else None
    if _cache_ok(title, gen):
        _lru_put(_unit_html_cache, ck, val, _UNIT_HTML_MAX)
    return val


unit_html.cache_clear = lambda: _unit_html_cache.clear()  # type: ignore[attr-defined]


def _clean_path(raw: str) -> list:
    path = json.loads(raw)
    for item in path:
        if isinstance(item, dict):
            if "l" in item:
                item["l"] = clean_label(item["l"])
            if "d" in item:
                item["d"] = clean_label(item["d"])
    return path


def _clean_neighbor(row: sqlite3.Row | None) -> dict | None:
    if not row:
        return None
    d = dict(row)
    d["label"] = clean_label(d.get("label"))
    d["title"] = clean_label(d.get("title"))
    return d


def get_section(raw_id: str, title: int = config.DEFAULT_TITLE, unit: str | None = None) -> dict | None:
    """A section with its outline. With `unit` (possibly "" for the first) and a section long
    enough to read in parts, `html` is just that unit; otherwise it is the whole section."""
    section_id = normalize_id(raw_id, title)
    m = meta(title)
    with read_db(title) as con:
        row = con.execute(
            "SELECT id, kind, ord, part, label, title, reserved, path, ecfr_path FROM sections WHERE id = ?",
            (section_id,),
        ).fetchone()
        if not row:
            return None
        neighbors = {}
        for name, op, order in (("prev", "<", "DESC"), ("next", ">", "ASC")):
            n = con.execute(
                f"SELECT id, label, title FROM sections WHERE ord {op} ? ORDER BY ord {order} LIMIT 1",
                (row["ord"],),
            ).fetchone()
            neighbors[name] = _clean_neighbor(n)

    doc = _section_doc(row["id"], title)
    unknown = section_unknown_tags(row["id"], title)
    outline = doc.outline() if doc else []
    mode = doc.mode if doc else "page"
    current = None
    if unit is not None and mode == "units" and doc is not None:
        found = doc.find(unit)
        if found is not None:
            current = found["key"]
            html = unit_html(row["id"], current, title)
        else:
            html = section_html(row["id"], title)
    else:
        html = section_html(row["id"], title)
    keys = [u["key"] for u in outline]
    i = keys.index(current) if current in keys else -1
    clean_sec_title = clean_label(row["title"])
    return {
        "id": row["id"],
        "title": title,
        "kind": row["kind"],
        "part": row["part"],
        "label": clean_label(row["label"]),
        "section_title": clean_sec_title,
        "title_label": clean_sec_title,
        "reserved": bool(row["reserved"]),
        "edition": m.get("edition", ""),          # eCFR edition date the text is from
        "fetched_at": m.get("fetched_at", ""),    # when the text was downloaded (UTC)
        "source_status": "unofficial_ecfr",       # the text is eCFR's copy, not the CFR
        "unknown_tags": unknown,                  # tags rendered via the bare <span> fallback
        "path": _clean_path(row["path"]),
        "ecfr_url": config.ECFR_BASE + (row["ecfr_path"] or f"/current/title-{title}/part-{row['part']}"),
        "html": html,
        "mode": mode,          # "units": long, read a unit at a time; "page": one page
        "outline": outline,    # every unit: key, label, title, kind, group…, chars
        "unit": current,       # the unit in `html`, or None when `html` is the whole section
        "unit_prev": outline[i - 1] if i > 0 else None,
        "unit_next": outline[i + 1] if 0 <= i < len(outline) - 1 else None,
        **neighbors,
    }


def section_text(raw_id: str, title: int = config.DEFAULT_TITLE) -> dict | None:
    section_id = normalize_id(raw_id, title)
    with read_db(title) as con:
        row = con.execute(
            "SELECT id, kind, part, label, title, text FROM sections WHERE id = ?", (section_id,)
        ).fetchone()
    if not row:
        return None
    d = dict(row)
    d["label"] = clean_label(d.get("label"))
    d["title"] = clean_label(d.get("title"))
    return d


def part_sections(part: str, title: int = config.DEFAULT_TITLE) -> list[dict]:
    with read_db(title) as con:
        rows = con.execute(
            "SELECT id, label, title, reserved, path FROM sections WHERE part = ? ORDER BY ord", (part,)
        ).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["label"] = clean_label(d.get("label"))
        d["title"] = clean_label(d.get("title"))
        out.append(d)
    return out


def part_full(part: str, title: int = config.DEFAULT_TITLE) -> list[dict]:
    """Every section of a part in reading order, each with its rendered HTML."""
    with read_db(title) as con:
        rows = con.execute(
            "SELECT id, kind, label, title, reserved FROM sections WHERE part = ? ORDER BY ord",
            (part,),
        ).fetchall()
    return [
        {
            "id": r["id"], "kind": r["kind"], "label": clean_label(r["label"]),
            "title": clean_label(r["title"]), "reserved": bool(r["reserved"]),
            "html": section_html(r["id"], title) or "",
        }
        for r in rows
    ]


def get_part_front_matter(part: str, title: int = config.DEFAULT_TITLE) -> dict:
    known = known_ids(title).__contains__
    with read_db(title) as con:
        rows = con.execute(
            "SELECT key, xml FROM front_matter WHERE key = ? OR key LIKE ?", (f"part/{part}", f"part/{part}/subpart/%")
        ).fetchall()
    out: dict[str, Any] = {"part": "", "subparts": {}}
    for r in rows:
        rendered = render_fragment_html(
            r["xml"],
            known=known,
            title=title,
            known_by_title=is_known_in_title,
            installed_titles=config.installed_titles,
            known_parts=known_parts(title).__contains__,
        )
        if r["key"] == f"part/{part}":
            out["part"] = rendered
        elif rendered:
            out["subparts"][r["key"].rsplit("/", 1)[-1]] = rendered
    return out


# ---------------------------------------------------------------------------
# Full-text search
# ---------------------------------------------------------------------------

_PHRASE = re.compile(r'"([^"]+)"|(\S+)')
_TOKEN = re.compile(r"\w+(?:[.\-]\w+)*")


def fts_query(q: str, prefix_last: bool = True) -> str | None:
    terms: list[str] = []
    for m in _PHRASE.finditer(q):
        if m.group(1):
            words = _TOKEN.findall(m.group(1))
            if words:
                cleaned = " ".join(words).replace('"', '""')
                terms.append(f'"{cleaned}"')
        else:
            for t in _TOKEN.findall(m.group(2)):
                cleaned = t.replace('"', '""')
                terms.append(f'"{cleaned}"')
    if not terms:
        return None
    last = terms[-1]
    if prefix_last and " " not in last and len(last.strip('"')) >= 5 and not q.rstrip().endswith('"'):
        terms[-1] = last + "*"
    return " ".join(terms)


def search_single_title(q: str, title: int, part: str | None = None, limit: int = 30) -> tuple[int, list[dict]]:
    """Search within a single title database. Returns (total_matches, results_list)."""
    results: list[dict] = []
    exact_id = normalize_id(q, title)
    with read_db(title) as con:
        if exact_id in known_ids(title):
            row = con.execute(
                "SELECT id, kind, part, label, title FROM sections WHERE id = ?", (exact_id,)
            ).fetchone()
            if row and (not part or str(row["part"] or "") == str(part)):
                d = dict(row)
                d["label"] = clean_label(d.get("label"))
                d["title"] = clean_label(d.get("title"))
                results.append({**d, "title_label": d["title"], "title": title,
                                "snippet": "", "exact": True, "score": -999.0})

        match = fts_query(q)
        total = 0
        if match:
            where = "sections_fts MATCH ?"
            params: list = [match]
            if part:
                where += " AND s.part = ?"
                params.append(part)
            try:
                total = con.execute(
                    f"SELECT count(*) FROM sections_fts JOIN sections s ON s.id = sections_fts.id WHERE {where}",
                    params,
                ).fetchone()[0]
                rows = con.execute(
                    f"""SELECT s.id, s.kind, s.part, s.label, s.title,
                               snippet(sections_fts, 3, char(2), char(3), ' … ', 28) AS snippet,
                               bm25(sections_fts, 0.0, 8.0, 6.0, 1.0) AS score
                        FROM sections_fts JOIN sections s ON s.id = sections_fts.id
                        WHERE {where}
                        ORDER BY score, s.reserved
                        LIMIT ?""",
                    params + [limit],
                ).fetchall()
            except sqlite3.OperationalError as exc:
                logger.warning("FTS query failed for title %s (%r): %s", title, q, exc)
                rows = []
            seen = {r["id"] for r in results}
            for r in rows:
                if r["id"] not in seen:
                    d = dict(r)
                    d["label"] = clean_label(d.get("label"))
                    d["title"] = clean_label(d.get("title"))
                    results.append({**d, "title_label": d["title"], "title": title, "exact": False})
    return max(total, len(results)), results


def search(
    q: str,
    part: str | None = None,
    limit: int = 30,
    title: int | str = config.DEFAULT_TITLE,
) -> dict:
    """Execute search scoped to a specific title, or across all installed titles if title='all'."""
    started = time.perf_counter()
    safe_limit = max(1, min(limit, 100))

    if title == "all" or title is None:
        installed = config.installed_titles()
        all_results: list[dict] = []
        grand_total = 0
        for t in installed:
            try:
                t_total, t_res = search_single_title(q, title=t, part=part, limit=safe_limit)
                grand_total += t_total
                all_results.extend(t_res)
            except Exception as exc:
                logger.warning("Federated search skipped title %s (%r): %s", t, q, exc)
                continue

        # Sort combined results: exact matches first, then best BM25 score
        all_results.sort(key=lambda r: (not r.get("exact", False), r.get("score", 0.0)))
        final_results = all_results[:safe_limit]
        return {
            "query": q,
            "title": "all",
            "total": grand_total,
            "results": final_results,
            "ms": round((time.perf_counter() - started) * 1000),
        }

    target_title = int(title)
    total, results = search_single_title(q, title=target_title, part=part, limit=safe_limit)
    return {
        "query": q,
        "title": target_title,
        "total": total,
        "results": results[:safe_limit],
        "ms": round((time.perf_counter() - started) * 1000),
    }


