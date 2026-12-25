"""Article upserts, FR body cache, full-text/faceted queries, and category counts."""
from __future__ import annotations

import json
import re
import sqlite3
from datetime import datetime, timezone

from .. import store
from ..citations.parser import FR_RE as _FR_CITATION, SEC_NUM
from .db import CATEGORIES, read_con
from .enforcement import save_enforcement_case

COLUMNS = ("guid source agency category doc_type title link pdf_url citation action effective_on "
           "comments_close_on scheduled_on published_at description docket_ids company city state "
           "naics penalty_usd violation_types general_duty unmapped_standards cfr_parts sections "
           "takeaways fetched_at").split()
JSON_COLUMNS = {"docket_ids", "violation_types", "cfr_parts", "sections", "takeaways"}

# A Public Inspection fetch must never overwrite the published record it became.
UPSERT = f"""
INSERT INTO articles ({", ".join(COLUMNS)}) VALUES ({", ".join("?" * len(COLUMNS))})
ON CONFLICT(guid) DO UPDATE SET
  {", ".join(f"{c} = excluded.{c}" for c in COLUMNS if c != "guid")}
WHERE NOT (excluded.source = 'federal_register_pi' AND articles.source = 'federal_register')
"""


def upsert_article(con: sqlite3.Connection, item: dict, now: datetime | None = None) -> bool:
    """Insert or replace one item. Returns False when skipped (PI over a published doc)."""
    item = {**item, "fetched_at": (now or datetime.now(timezone.utc)).isoformat()}
    row = [json.dumps(item.get(c) or []) if c in JSON_COLUMNS else item.get(c) for c in COLUMNS]
    cur = con.execute(UPSERT, row)
    if cur.rowcount == 0:
        return False
    guid = item["guid"]
    con.execute("DELETE FROM article_citations WHERE article_guid = ?", (guid,))
    con.executemany(
        "INSERT OR IGNORE INTO article_citations VALUES (?, ?, ?, '')",
        [(guid, int(r["title"]), str(r["part"])) for r in item.get("cfr_parts") or []],
    )
    title_sections = item.get("_title_sections")
    if title_sections is not None:
        con.executemany(
            "INSERT OR IGNORE INTO article_citations VALUES (?, ?, ?, ?)",
            [(guid, int(ts["title"]), str(ts["id"]).split(".", 1)[0], str(ts["id"])) for ts in title_sections],
        )
        # Keep any Title 29 DOL/manual sections that didn't originate from multi-title prose extraction.
        known_secs = {str(ts["id"]) for ts in title_sections}
        extra_29 = [s for s in (item.get("sections") or []) if s not in known_secs]
        if extra_29:
            con.executemany(
                "INSERT OR IGNORE INTO article_citations VALUES (?, 29, ?, ?)",
                [(guid, s.split(".", 1)[0], s) for s in extra_29],
            )
    else:
        con.executemany(
            "INSERT OR IGNORE INTO article_citations VALUES (?, 29, ?, ?)",
            [(guid, s.split(".", 1)[0], s) for s in item.get("sections") or []],
        )
    rid = con.execute("SELECT rowid FROM articles WHERE guid = ?", (guid,)).fetchone()[0]
    con.execute("DELETE FROM articles_fts WHERE rowid = ?", (rid,))
    con.execute(
        "INSERT INTO articles_fts (rowid, title, description, company) VALUES (?, ?, ?, ?)",
        (rid, item["title"], item.get("description") or "", item.get("company") or ""),
    )
    if item.get("source") == "dol_osha" and item.get("inspection_detail") is not None:
        save_enforcement_case(
            con,
            int(item["inspection_detail"]["activity_nr"]),
            details=item["inspection_detail"],
            violations=item.get("violations_list") or [],
            now=now,
        )
    return True



def summary_for_title(title: int = 29) -> dict:
    """Lightweight read-only news summary for the Home snapshot (no DB creation or writes)."""
    empty = {"count": 0, "latest_title": None, "latest_date": None}
    with read_con() as con:
        if con is None:
            return empty
        try:
            if title == 29:
                where = (
                    "WHERE source = 'dol_osha' OR agency = 'occupational-safety-and-health-administration' "
                    "OR EXISTS (SELECT 1 FROM article_citations c WHERE c.article_guid = articles.guid AND c.title_num = 29)"
                )
                params: tuple = ()
            else:
                where = "WHERE EXISTS (SELECT 1 FROM article_citations c WHERE c.article_guid = articles.guid AND c.title_num = ?)"
                params = (int(title),)
            count = int(con.execute(f"SELECT count(*) FROM articles {where}", params).fetchone()[0])
            row = con.execute(
                f"SELECT title, published_at FROM articles {where} ORDER BY published_at DESC, guid LIMIT 1",
                params,
            ).fetchone()
            return {
                "count": count,
                "latest_title": row["title"] if row else None,
                "latest_date": row["published_at"] if row else None,
            }
        except sqlite3.Error:
            return empty


def save_fr_body(con: sqlite3.Connection, document_number: str, body_html: str, now: datetime | None = None) -> None:
    iso = (now or datetime.now(timezone.utc)).isoformat()
    con.execute(
        """INSERT INTO fr_bodies (document_number, body_html, fetched_at) VALUES (?, ?, ?)
           ON CONFLICT(document_number) DO UPDATE SET body_html = excluded.body_html, fetched_at = excluded.fetched_at""",
        (document_number, body_html, iso),
    )


def get_fr_body(con: sqlite3.Connection, document_number: str) -> dict | None:
    row = con.execute(
        "SELECT document_number, body_html, fetched_at FROM fr_bodies WHERE document_number = ?",
        (document_number,),
    ).fetchone()
    return dict(row) if row is not None else None


def get_article_by_doc_num(con: sqlite3.Connection, document_number: str) -> dict | None:
    row = con.execute("SELECT * FROM articles WHERE guid = ?", (f"fr:{document_number}",)).fetchone()
    return _article(row) if row is not None else None



SNIPPET_OPEN, SNIPPET_CLOSE = "\x02", "\x03"   # the app's existing highlight sentinels
_SECTION_ID = re.compile(SEC_NUM)


def _article(row: sqlite3.Row) -> dict:
    d = {k: row[k] for k in row.keys()}
    for c in JSON_COLUMNS:
        try:
            d[c] = json.loads(d.get(c) or "[]")
        except (TypeError, ValueError):
            d[c] = []
    d.pop("fetched_at", None)
    d.setdefault("snippet", None)
    return d


def rule_rows(con: sqlite3.Connection) -> list[dict]:
    """Every rule with an effective date, in the in-memory item shape (JSON columns parsed),
    for the read-time effective-status reconciliation: a delay rule fetched in a later sync can
    mark an earlier rule already in the store as `Delayed`."""
    rows = con.execute(
        "SELECT guid, doc_type, action, title, effective_on, published_at, docket_ids, cfr_parts "
        "FROM articles WHERE doc_type = 'Rule' AND effective_on IS NOT NULL AND effective_on != ''"
    ).fetchall()
    out: list[dict] = []
    for r in rows:
        d = dict(r)
        for c in ("docket_ids", "cfr_parts"):
            try:
                d[c] = json.loads(d.get(c) or "[]")
            except (TypeError, ValueError):
                d[c] = []
        out.append(d)
    return out


def _citation_filter(section: str | None, part: str | None, title: int) -> tuple[str, list]:
    if section:
        return ("EXISTS (SELECT 1 FROM article_citations c WHERE c.article_guid = a.guid "
                "AND c.title_num = ? AND (c.section_id = ? OR (c.section_id = '' AND c.part_id = ?)))",
                [title, section, section.split(".", 1)[0]])
    return ("EXISTS (SELECT 1 FROM article_citations c WHERE c.article_guid = a.guid "
            "AND c.title_num = ? AND c.part_id = ?)", [title, str(part)])


def query_articles(con: sqlite3.Connection, *, category: str = "all", q: str | None = None,
                   section: str | None = None, part: str | None = None, title: int = 29,
                   cfr_title: int | None = None,
                   state: str | None = None, min_penalty: float | None = None,
                   gravity: str | None = None, naics: str | None = None,
                   gdc: bool = False, fatality: bool = False,
                   jurisdiction: str | None = None, emphasis: str | None = None,
                   limit: int = 30, offset: int = 0) -> dict:
    filters: list[str] = []
    params: list = []
    if category and category != "all":
        filters.append("a.category = ?")
        params.append(category)
    if state:
        filters.append("a.state = ?")
        params.append(state.upper())
    if min_penalty is not None:
        filters.append("a.penalty_usd >= ?")
        params.append(float(min_penalty))
    if gravity:
        filters.append("EXISTS (SELECT 1 FROM json_each(a.violation_types) WHERE value = ?)")
        params.append(gravity)
    if naics and naics.strip():
        filters.append("a.naics LIKE ? || '%'")
        params.append(naics.strip())
    if gdc:
        filters.append("a.general_duty > 0")
    if fatality:
        filters.append(
            "(EXISTS (SELECT 1 FROM enforcement_cases ec, json_each(ec.accidents_json) ac "
            "WHERE a.guid = 'dol-insp:' || ec.activity_nr AND COALESCE(json_extract(ac.value, '$.fatality'), '') != '') "
            "OR EXISTS (SELECT 1 FROM enforcement_cases ec WHERE a.guid = 'dol-insp:' || ec.activity_nr "
            "AND json_extract(ec.details_json, '$.insp_type') = 'M'))"
        )
    if jurisdiction == "federal":
        filters.append(
            "COALESCE((SELECT json_extract(ec.details_json, '$.state_flag') FROM enforcement_cases ec "
            "WHERE a.guid = 'dol-insp:' || ec.activity_nr), '') != 'S'"
        )
    elif jurisdiction == "state_plan":
        filters.append(
            "((SELECT json_extract(ec.details_json, '$.state_flag') FROM enforcement_cases ec "
            "WHERE a.guid = 'dol-insp:' || ec.activity_nr) = 'S' OR a.unmapped_standards > 0)"
        )
    if emphasis and emphasis.strip():
        filters.append(
            "EXISTS (SELECT 1 FROM enforcement_cases ec, json_each(ec.violations_json) vj "
            "WHERE a.guid = 'dol-insp:' || ec.activity_nr AND upper(COALESCE(json_extract(vj.value, '$.emphasis'), '')) = ?)"
        )
        params.append(emphasis.strip().upper())
    if state or min_penalty is not None or gravity or naics or gdc or fatality or jurisdiction in ("federal", "state_plan") or emphasis:
        filters.append("a.category = 'enforcement'")
    effective_title = cfr_title if cfr_title is not None else title
    if section or part:
        sql, p = _citation_filter(section, part, effective_title)
        filters.append(sql)
        params += p
    elif cfr_title is not None:
        filters.append("EXISTS (SELECT 1 FROM article_citations c WHERE c.article_guid = a.guid AND c.title_num = ?)")
        params.append(int(cfr_title))

    fts = None
    if q and q.strip():
        raw = q.strip()
        # Section-number and FR-citation queries match by id, not FTS (users type these,
        # and FTS tokenises "1910.1030" badly).
        prefix = re.match(r"^(\d{1,2})\s*C\.?F\.?R\.?\s*", raw, flags=re.I)
        cit_title = int(prefix.group(1)) if prefix else effective_title
        sec_id = store.normalize_id(raw, cit_title)
        fr_m = _FR_CITATION.fullmatch(raw)
        if _SECTION_ID.fullmatch(sec_id):
            sql, p = _citation_filter(sec_id, None, cit_title)
            filters.append(sql)
            params += p
        elif fr_m:
            filters.append("a.citation = ?")
            params.append(f"{int(fr_m.group(1))} FR {fr_m.group(2)}")
        else:
            fts = store.fts_query(raw)
            if fts is None:
                return {"articles": [], "total": 0, "offset": offset}

    where = (" WHERE " + " AND ".join(filters)) if filters else ""
    if fts:
        extra_where = (" AND " + " AND ".join(filters)) if filters else ""
        has_narr_fts = False
        if category in ("all", "enforcement"):
            has_narr_fts = con.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='enforcement_narratives_fts'"
            ).fetchone() is not None
        try:
            if has_narr_fts:
                cte = (
                    "WITH hits AS ("
                    "  SELECT a.guid AS guid, bm25(articles_fts, 2.0, 1.0, 1.5) AS rank,"
                    "         snippet(articles_fts, 1, ?, ?, '…', 24) AS snippet"
                    "  FROM articles_fts JOIN articles a ON a.rowid = articles_fts.rowid"
                    f"  WHERE articles_fts MATCH ?{extra_where}"
                    "  UNION ALL"
                    "  SELECT a.guid AS guid, bm25(enforcement_narratives_fts) AS rank,"
                    "         snippet(enforcement_narratives_fts, 3, ?, ?, '…', 24) AS snippet"
                    "  FROM enforcement_narratives_fts"
                    "  JOIN articles a ON a.guid = 'dol-insp:' || enforcement_narratives_fts.activity_nr"
                    f"  WHERE enforcement_narratives_fts MATCH ?{extra_where}"
                    "), ranked AS ("
                    "  SELECT guid, min(rank) AS best_rank,"
                    "         max(CASE WHEN snippet IS NOT NULL AND snippet != '' THEN snippet ELSE NULL END) AS snippet"
                    "  FROM hits GROUP BY guid"
                    ")"
                )
                cte_params = [SNIPPET_OPEN, SNIPPET_CLOSE, fts, *params, SNIPPET_OPEN, SNIPPET_CLOSE, fts, *params]
                total = con.execute(f"{cte} SELECT count(*) FROM ranked", cte_params).fetchone()[0]
                rows = con.execute(
                    f"{cte} SELECT a.*, r.snippet AS snippet FROM ranked r JOIN articles a ON a.guid = r.guid "
                    "ORDER BY r.best_rank, a.published_at DESC LIMIT ? OFFSET ?",
                    [*cte_params, limit, offset],
                ).fetchall()
            else:
                base = ("FROM articles_fts JOIN articles a ON a.rowid = articles_fts.rowid "
                        f"WHERE articles_fts MATCH ?{extra_where}")
                total = con.execute(f"SELECT count(*) {base}", [fts, *params]).fetchone()[0]
                rows = con.execute(
                    f"SELECT a.*, snippet(articles_fts, 1, ?, ?, '…', 24) AS snippet {base} "
                    "ORDER BY bm25(articles_fts, 2.0, 1.0, 1.5), a.published_at DESC LIMIT ? OFFSET ?",
                    [SNIPPET_OPEN, SNIPPET_CLOSE, fts, *params, limit, offset]).fetchall()
        except sqlite3.OperationalError:
            total, rows = 0, []
    else:
        total = con.execute(f"SELECT count(*) FROM articles a{where}", params).fetchone()[0]
        rows = con.execute(
            f"SELECT a.*, NULL AS snippet FROM articles a{where} "
            "ORDER BY a.published_at DESC, a.guid LIMIT ? OFFSET ?",
            [*params, limit, offset]).fetchall()
    return {"articles": [_article(r) for r in rows], "total": total, "offset": offset}


def category_counts(con: sqlite3.Connection) -> dict[str, int]:
    counts = dict.fromkeys(CATEGORIES, 0)
    for cat, n in con.execute("SELECT category, count(*) FROM articles GROUP BY category"):
        if cat in counts:
            counts[cat] = n
    return {"all": sum(counts.values()), **counts}


def state_facets(con: sqlite3.Connection) -> list[dict]:
    rows = con.execute(
        "SELECT state, count(*) AS n FROM articles WHERE category = 'enforcement' "
        "AND state IS NOT NULL AND state != '' GROUP BY state ORDER BY state").fetchall()
    return [{"code": r["state"], "count": r["n"]} for r in rows]

