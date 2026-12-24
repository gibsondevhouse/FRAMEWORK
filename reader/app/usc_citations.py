""""Cited by" for a U.S. Code section: what in the local library points at it.

Three groups, all from data already on disk (no network):

- `usc`: sections of installed U.S. Code titles whose USLM text links to it
  (`<ref href="/us/usc/t{T}/s{S}…">`), found with a LIKE scan over `sections.xml`;
- `cfr`: sections of installed CFR titles whose text cites it ("16 U.S.C. 1532(5)"),
  found with an FTS5 query (`"16 u s c" AND "1532"`) and confirmed by the shared citation
  parser, so "16 U.S.C. 15320" or a different title never counts;
- `authority`: CFR parts whose Authority line (front matter) cites it — the regulations
  written under this statute.

A range ("16 U.S.C. 1531-1544") counts only for its endpoints, like the CFR's own graph.
"""
from __future__ import annotations

import re
import sqlite3

from . import config, store, usc_client, usc_store
from .citations.parser import USC_APPENDIX_RE, extract_reference_spans
from .render.text import clean_label

MAX_ROWS = 200
_TAG_RE = re.compile(r"<[^>]+>")


def _title_parts(title: int) -> tuple[str, bool]:
    """The printed U.S.C. title number ('5' for internal code 105) and whether it is an
    appendix title (5a, 11a, 18a, 28a), whose USLM identifiers are `/us/usc/t5a/…`."""
    label = usc_client.title_label(title)
    return (label[:-1], True) if label.endswith("a") else (label, False)


def _usc_identifiers(title: int, sid: str) -> list[str]:
    """The USLM identifiers a reference to `sid` in `title` uses: the section's own
    `identifier` when the title is installed (appendix compiled acts and court rules do not
    live at `/us/usc/tN/sID`), else the conventional path from the printed title label."""
    out: list[str] = []
    with usc_store.read_con(title) as con:
        if con is not None:
            try:
                r = con.execute(
                    "SELECT identifier FROM sections WHERE id = ? OR id = ?",
                    (sid, sid.replace("-", chr(0x2013)))).fetchone()
            except sqlite3.Error:
                r = None
            if r is not None and r["identifier"]:
                out.append(str(r["identifier"]).rstrip("/"))
    if not out:
        base = f"/us/usc/t{usc_client.title_label(title)}/s{sid}"
        out = [base, base.replace("-", chr(0x2013))]
    return out


def _usc_citers(title: int, sid: str) -> list[dict]:
    targets = _usc_identifiers(title, sid)
    out: list[dict] = []
    for t in usc_store.installed_titles():
        with usc_store.read_con(t) as con:
            if con is None:
                continue
            conds: list[str] = []
            args: list[str] = []
            for target in targets:
                conds += ["xml LIKE ?", "xml LIKE ?"]
                args += [f'%"{target}"%', f'%"{target}/%']
            try:
                rows = con.execute(
                    "SELECT id, label, heading FROM sections "
                    "WHERE (" + " OR ".join(conds) + ") "
                    "AND NOT (? = ? AND id = ?) ORDER BY ord LIMIT ?",
                    (*args, t, title, sid, MAX_ROWS)).fetchall()
            except sqlite3.Error:
                continue
        out += [{"title": t, "id": r["id"], "label": r["label"], "heading": r["heading"]} for r in rows]
    return out


def _cites(text: str, title: int, sid: str) -> list[str]:
    """Paragraphs of `title` U.S.C. `sid` cited in `text` ('' for the whole section)."""
    out = [s.paragraph for s in extract_reference_spans(text, 0)
           if s.kind == "usc" and s.title == title and s.target == sid]
    if title in usc_client.APPENDIX and "app" in text.lower():
        # "5 U.S.C. App. 3" is an appendix title (5a = 105); the shared span extractor does
        # not read it, so match the parser's whole-citation appendix form and translate the
        # printed title number through `usc_client.title_code` to the internal code.
        for m in USC_APPENDIX_RE.finditer(text):
            try:
                code = usc_client.title_code(f"{int(m.group(1))}a")
            except ValueError:
                continue
            if code == title and usc_store.normalize_section_id(m.group(2)) == sid:
                out.append(m.group(3))
    return out


def _cfr_citers(title: int, sid: str) -> list[dict]:
    num, is_appendix = _title_parts(title)
    q = f'"{num} u s c" AND "app"' if is_appendix else f'"{num} u s c" AND "{sid.lower()}"'
    out: list[dict] = []
    for t in config.installed_titles():
        try:
            with store.read_db(t) as con:
                rows = con.execute(
                    "SELECT s.id, s.part, s.label, s.title, s.text FROM sections_fts f "
                    "JOIN sections s ON s.rowid = f.rowid WHERE sections_fts MATCH ? ORDER BY s.ord LIMIT ?",
                    (q, MAX_ROWS)).fetchall()
        except (sqlite3.Error, OSError):
            continue
        for r in rows:
            paras = _cites(r["text"] or "", title, sid)
            if paras:
                out.append({"title": t, "id": r["id"], "part": r["part"] or "", "label": clean_label(r["label"]),
                            "heading": clean_label(r["title"]), "paragraphs": sorted({p for p in paras if p})})
    return out


def _authority_parts(title: int, sid: str) -> list[dict]:
    num, _ = _title_parts(title)
    needle = f"{num} U.S.C"
    out: list[dict] = []
    for t in config.installed_titles():
        try:
            with store.read_db(t) as con:
                rows = con.execute(
                    "SELECT key, xml FROM front_matter WHERE key LIKE 'part/%' AND key NOT LIKE '%/subpart/%' "
                    "AND instr(xml, ?) > 0", (needle,)).fetchall()
        except (sqlite3.Error, OSError):
            continue
        for r in rows:
            if _cites(_TAG_RE.sub(" ", r["xml"]), title, sid):
                out.append({"title": t, "part": r["key"].split("/", 1)[1]})
    return sorted(out, key=lambda x: (x["title"], x["part"].zfill(8)))


def cited_by(title: int, section_id: str) -> dict | None:
    sid = usc_store.normalize_section_id(section_id)
    if not usc_store.has_section(title, sid):
        return None
    usc, cfr, authority = _usc_citers(title, sid), _cfr_citers(title, sid), _authority_parts(title, sid)
    num, is_appendix = _title_parts(title)
    citation = f"{num} U.S.C. App. {sid}" if is_appendix else f"{num} U.S.C. {sid}"
    return {"title": title, "section_id": sid, "citation": citation,
            "usc": usc, "cfr": cfr, "authority": authority,
            "count": len(usc) + len(cfr) + len(authority)}
