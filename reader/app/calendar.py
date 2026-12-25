"""Read-only federal deadlines calendar over the local stores.

`GET /api/calendar` (routers/calendar.py) derives typed events from records already on
disk — nothing is fetched, and a missing store yields no events rather than an error:

- `fr` — published documents in `fr.sqlite3` (through `fr_store.read_con()`), with CFR
  links from `document_cfr`.
- `pi` — Public Inspection rows in `osha_news.sqlite3` whose `source` is
  `federal_register_pi`; `guid` minus the `fr:` prefix is the document number and
  `scheduled_on` is the day the filing will publish.

The newsroom cache also holds `federal_register` rows. One contributes `fr` events only
when its document number is absent from `fr.sqlite3` — the corpus is the system of record
and always wins, and a published filing is no longer on inspection. `dol_osha` rows are
enforcement records and never become events.

Event ids are stable — `{source}:{document_number}:{kind}:{date}`, e.g.
`fr:2026-17726:comment_deadline:2027-01-12` — and Campaign 012 reuses them as .ics UID
bases. The reference date is Eastern Time, like the newsroom schedule.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta
import json
import re
import sqlite3
from typing import Sequence
from zoneinfo import ZoneInfo

from . import fr_store, news_store

ET = ZoneInfo("America/New_York")

# Every kind the calendar can emit; `publication` is opt-in, the other three are default.
KINDS = ("comment_deadline", "effective_date", "publication", "scheduled_pi")
DEFAULT_KINDS = ("comment_deadline", "effective_date", "scheduled_pi")
SOURCES = ("fr", "pi")
DEFAULT_SOURCES = ("fr", "pi")

# An fr event kind is one date column of `documents`; `scheduled_pi` comes from PI rows only.
_FR_COLUMNS = {
    "comment_deadline": "comments_close_on",
    "effective_date": "effective_on",
    "publication": "publication_date",
}
# The same kinds on a newsroom `federal_register` row that `fr.sqlite3` does not hold.
_NEWS_COLUMNS = {
    "comment_deadline": "comments_close_on",
    "effective_date": "effective_on",
    "publication": "published_at",
}

_ISO_DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_CHUNK = 500  # stay well under SQLite's bound-variable limit


# ---------------------------------------------------------------------------
# Reference date and window
# ---------------------------------------------------------------------------

def reference_date(today: date | None = None) -> date:
    """Today in Eastern Time (the newsroom schedule's zone), or `today` as injected."""
    return today if today is not None else datetime.now(ET).date()


def month_window(ref: date) -> tuple[date, date]:
    """First and last day of the month containing `ref` (inclusive)."""
    first = ref.replace(day=1)
    following = (first + timedelta(days=32)).replace(day=1)
    return first, following - timedelta(days=1)


def resolve_window(
    start: date | None = None,
    end: date | None = None,
    today: date | None = None,
) -> tuple[date, date, date]:
    """`(reference_date, start, end)`.

    With neither bound given both default to the ET month containing today; with only one
    given the other stretches to the end (or start) of that date's month. `start` after
    `end` is a `ValueError` (the router answers 422).
    """
    ref = reference_date(today)
    if start is None and end is None:
        lo, hi = month_window(ref)
    elif start is None:
        assert end is not None  # the both-None case returned above
        lo, hi = month_window(end)[0], end
    elif end is None:
        lo, hi = start, month_window(start)[1]
    else:
        lo, hi = start, end
    if lo > hi:
        raise ValueError("start is after end")
    return ref, lo, hi


# ---------------------------------------------------------------------------
# Filter parsing (the router turns a ValueError into 422)
# ---------------------------------------------------------------------------

def parse_kinds(raw: str | None) -> tuple[str, ...]:
    """The `types` comma list (default: comment deadline, effective date, PI schedule)."""
    return _parse_list(raw, KINDS, DEFAULT_KINDS, "type")


def parse_sources(raw: str | None) -> tuple[str, ...]:
    """The `source` comma list (default: fr and pi)."""
    return _parse_list(raw, SOURCES, DEFAULT_SOURCES, "source")


def _parse_list(
    raw: str | None,
    allowed: Sequence[str],
    default: tuple[str, ...],
    label: str,
) -> tuple[str, ...]:
    if raw is None or not raw.strip():
        return default
    values: list[str] = []
    for piece in raw.split(","):
        value = piece.strip()
        if not value:
            continue
        if value not in allowed:
            raise ValueError(f"unknown {label} {value!r}; expected one of {', '.join(allowed)}")
        if value not in values:
            values.append(value)
    return tuple(values) or default


# ---------------------------------------------------------------------------
# Event derivation
# ---------------------------------------------------------------------------

def events(
    start: date,
    end: date,
    *,
    types: Sequence[str] = DEFAULT_KINDS,
    sources: Sequence[str] = DEFAULT_SOURCES,
    agency: str | None = None,
    title: int | None = None,
    part: str | None = None,
    doc_type: str | None = None,
) -> list[dict]:
    """Events of the requested kinds whose date falls inside `[start, end]` (inclusive).

    Sorted by `(date, source, document_number, kind)` so API goldens are deterministic.
    """
    lo, hi = start.isoformat(), end.isoformat()
    kinds = {kind for kind in types if kind in KINDS}
    if not kinds:
        return []
    by_id: dict[str, dict] = {}

    if "fr" in sources:
        with fr_store.read_con() as con:
            if con is not None:
                for event in _fr_events(
                    con, lo, hi, kinds,
                    agency=agency, title=title, part=part, doc_type=doc_type,
                ):
                    by_id[event["id"]] = event

    news = _news_rows(agency=agency, doc_type=doc_type)
    published = _published_numbers([number for number, _ in news])
    for number, row in news:
        if number in published:
            continue  # fr.sqlite3 wins; a published PI filing is no longer on inspection
        refs = _cfr_refs_json(row["cfr_parts"])
        if not _cfr_match(refs, title, part):
            continue
        source_row = str(row["source"])
        if source_row == "federal_register_pi":
            if "pi" not in sources or "scheduled_pi" not in kinds:
                continue
            day = _day(row["scheduled_on"])
            if day is None or not (lo <= day <= hi):
                continue
            event = _event(
                source="pi",
                kind="scheduled_pi",
                day=day,
                title=row["title"],
                agency=row["agency"] or None,
                agencies=[row["agency"]] if row["agency"] else [],
                doc_type=row["doc_type"],
                document_number=number,
                citation=row["citation"],
                cfr_refs=refs,
                docket_ids=_json_list(row["docket_ids"]),
                rins=[],
                lifecycle={
                    "publication_date": None,
                    "comments_close_on": None,
                    "effective_on": None,
                    "scheduled_on": day,
                },
            )
            by_id[event["id"]] = event
            continue
        if "fr" not in sources:
            continue
        lifecycle = {
            "publication_date": _day(row["published_at"]),
            "comments_close_on": _day(row["comments_close_on"]),
            "effective_on": _day(row["effective_on"]),
            "scheduled_on": None,
        }
        for kind, column in _NEWS_COLUMNS.items():
            if kind not in kinds:
                continue
            day = _day(row[column])
            if day is None or not (lo <= day <= hi):
                continue
            event = _event(
                source="fr",
                kind=kind,
                day=day,
                title=row["title"],
                agency=row["agency"] or None,
                agencies=[row["agency"]] if row["agency"] else [],
                doc_type=row["doc_type"],
                document_number=number,
                citation=row["citation"],
                cfr_refs=refs,
                docket_ids=_json_list(row["docket_ids"]),
                rins=[],
                lifecycle=lifecycle,
            )
            by_id[event["id"]] = event

    return sorted(by_id.values(), key=lambda e: (e["date"], e["source"], e["document_number"], e["kind"]))


def summary(today: date | None = None) -> dict:
    """Comment deadlines closing soon — one payload for the nav pill and the Home card.

    `closing_7d` counts Federal Register comment deadlines in
    `[reference_date, reference_date + 6 days]`, `closing_30d` those in
    `[reference_date, reference_date + 29 days]`, and `upcoming` is the next at most three
    of the thirty-day ones. Only `fr` comment deadlines: a DOL inspection and a public
    inspection filing have no comment period of their own.
    """
    ref = reference_date(today)
    rows = events(
        ref, ref + timedelta(days=29),
        types=("comment_deadline",), sources=("fr",),
    )
    week_end = (ref + timedelta(days=6)).isoformat()
    return {
        "reference_date": ref.isoformat(),
        "closing_7d": sum(1 for row in rows if row["date"] <= week_end),
        "closing_30d": len(rows),
        "upcoming": [
            {
                "id": row["id"],
                "date": row["date"],
                "title": row["title"],
                "agency": row["agency"],
                "document_number": row["document_number"],
                "citation": row["citation"],
            }
            for row in rows[:3]
        ],
    }


def _fr_events(
    con: sqlite3.Connection,
    lo: str,
    hi: str,
    kinds: set[str],
    *,
    agency: str | None,
    title: int | None,
    part: str | None,
    doc_type: str | None,
) -> list[dict]:
    active = [(kind, _FR_COLUMNS[kind]) for kind in KINDS if kind in kinds and kind in _FR_COLUMNS]
    if not active:
        return []
    clauses: list[str] = []
    params: list[object] = []
    for _kind, column in active:
        clauses.append(f"(d.{column} IS NOT NULL AND substr(d.{column}, 1, 10) BETWEEN ? AND ?)")
        params.extend((lo, hi))
    where = ["(" + " OR ".join(clauses) + ")"]
    if agency:
        where.append("d.agency_slugs LIKE ?")
        params.append(f"% {agency} %")
    if doc_type:
        where.append("d.type = ?")
        params.append(doc_type)
    linked: list[str] = []
    if title is not None:
        linked.append("c.title = ?")
        params.append(title)
    if part:
        linked.append("c.part = ?")
        params.append(part)
    if linked:
        where.append(
            "EXISTS (SELECT 1 FROM document_cfr c WHERE c.document_number = d.document_number AND "
            + " AND ".join(linked) + ")"
        )
    rows = con.execute(
        "SELECT d.document_number, d.type, d.title, d.agency_slugs, d.agencies_json,"
        " d.publication_date, d.effective_on, d.comments_close_on,"
        " d.docket_ids_json, d.rins_json, d.citation, d.cfr_references_json"
        " FROM documents d WHERE " + " AND ".join(where),
        params,
    ).fetchall()
    links = _document_cfr(con, [str(row["document_number"]) for row in rows])
    out: list[dict] = []
    for row in rows:
        number = str(row["document_number"])
        refs = links.get(number) or _cfr_refs_json(row["cfr_references_json"])
        agencies = _agencies(row["agencies_json"])
        slugs = str(row["agency_slugs"] or "").split()
        life = {
            "publication_date": _day(row["publication_date"]),
            "comments_close_on": _day(row["comments_close_on"]),
            "effective_on": _day(row["effective_on"]),
            "scheduled_on": None,
        }
        for kind, column in active:
            day = _day(row[column])
            if day is None or not (lo <= day <= hi):
                continue
            out.append(_event(
                source="fr",
                kind=kind,
                day=day,
                title=row["title"],
                agency=slugs[0] if slugs else (agencies[0] if agencies else None),
                agencies=agencies,
                doc_type=row["type"],
                document_number=number,
                citation=row["citation"],
                cfr_refs=refs,
                docket_ids=_json_list(row["docket_ids_json"]),
                rins=_json_list(row["rins_json"]),
                lifecycle=life,
            ))
    return out


def _document_cfr(con: sqlite3.Connection, numbers: Sequence[str]) -> dict[str, list[dict]]:
    """`document_number -> [{title, part, section}]` for the docs on a page of results."""
    links: dict[str, list[dict]] = {}
    unique = sorted(set(numbers))
    for i in range(0, len(unique), _CHUNK):
        chunk = unique[i:i + _CHUNK]
        marks = ",".join("?" * len(chunk))
        rows = con.execute(
            f"SELECT document_number, title, part, section FROM document_cfr"
            f" WHERE document_number IN ({marks}) ORDER BY title, part, section",
            chunk,
        ).fetchall()
        seen: dict[str, set[tuple[int, str, str]]] = {}
        for row in rows:
            number = str(row["document_number"])
            ref = (int(row["title"]), str(row["part"]), str(row["section"] or ""))
            known = seen.setdefault(number, set())
            if ref in known:
                continue  # one (title, part, section) per doc, whatever its source rows
            known.add(ref)
            links.setdefault(number, []).append(
                {"title": ref[0], "part": ref[1], "section": ref[2]}
            )
    return links


def _news_rows(*, agency: str | None, doc_type: str | None) -> list[tuple[str, sqlite3.Row]]:
    """Candidate newsroom rows (guid minus `fr:` → row), PI and published together."""
    out: list[tuple[str, sqlite3.Row]] = []
    with news_store.read_con() as con:
        if con is None:
            return out
        where = ["source IN ('federal_register', 'federal_register_pi')"]
        params: list[object] = []
        if agency:
            where.append("agency = ?")
            params.append(agency)
        if doc_type:
            where.append("doc_type = ?")
            params.append(doc_type)
        rows = con.execute(
            "SELECT guid, source, agency, doc_type, title, citation, effective_on,"
            " comments_close_on, scheduled_on, published_at, docket_ids, cfr_parts"
            " FROM articles WHERE " + " AND ".join(where),
            params,
        ).fetchall()
    for row in rows:
        guid = str(row["guid"] or "")
        if guid.startswith("fr:"):
            out.append((guid[3:], row))
    return out


def _published_numbers(numbers: Sequence[str]) -> set[str]:
    """Which candidate document numbers `fr.sqlite3` already holds."""
    unique = sorted({number for number in numbers if number})
    if not unique:
        return set()
    present: set[str] = set()
    with fr_store.read_con() as con:
        if con is None:
            return present
        for i in range(0, len(unique), _CHUNK):
            chunk = unique[i:i + _CHUNK]
            marks = ",".join("?" * len(chunk))
            present.update(
                str(row[0]) for row in con.execute(
                    f"SELECT document_number FROM documents WHERE document_number IN ({marks})",
                    chunk,
                )
            )
    return present


# ---------------------------------------------------------------------------
# Payload helpers
# ---------------------------------------------------------------------------

def _event(
    *,
    source: str,
    kind: str,
    day: str,
    title: str | None,
    agency: str | None,
    agencies: list[str],
    doc_type: str | None,
    document_number: str,
    citation: str | None,
    cfr_refs: list[dict],
    docket_ids: list[str],
    rins: list[str],
    lifecycle: dict,
) -> dict:
    return {
        "id": f"{source}:{document_number}:{kind}:{day}",
        "source": source,
        "kind": kind,
        "date": day,
        "precision": "day",
        "title": title or "",
        "agency": agency,
        "agencies": agencies,
        "doc_type": doc_type,
        "document_number": document_number,
        "citation": citation,
        "cfr_refs": cfr_refs,
        "docket_ids": docket_ids,
        "rins": rins,
        "lifecycle": lifecycle,
    }


def _day(value: object) -> str | None:
    text = str(value or "")[:10]
    return text if _ISO_DAY.match(text) else None


def _json_list(raw: object) -> list[str]:
    try:
        items = json.loads(str(raw or "[]"))
    except (TypeError, ValueError):
        return []
    return [str(item) for item in items] if isinstance(items, list) else []


def _agencies(raw: object) -> list[str]:
    """Slugs (falling back to names) out of `documents.agencies_json`, de-duplicated."""
    try:
        items = json.loads(str(raw or "[]"))
    except (TypeError, ValueError):
        return []
    out: list[str] = []
    for item in items if isinstance(items, list) else []:
        if not isinstance(item, dict):
            continue
        name = item.get("slug") or item.get("raw_name") or item.get("name")
        if name and str(name) not in out:
            out.append(str(name))
    return out


def _cfr_refs_json(raw: object) -> list[dict]:
    """Normalize `cfr_references_json` / `articles.cfr_parts` to `[{title, part, section}]`."""
    try:
        items = json.loads(str(raw or "[]"))
    except (TypeError, ValueError):
        return []
    out: list[dict] = []
    seen: set[tuple[int, str, str]] = set()
    for item in items if isinstance(items, list) else []:
        if not isinstance(item, dict):
            continue
        raw_title = item.get("title")
        if raw_title is None:
            continue
        try:
            title = int(raw_title)
        except (TypeError, ValueError):
            continue
        part = str(item.get("part") or "").strip()
        if not part:
            continue
        section = str(item.get("section") or "")
        if (title, part, section) in seen:
            continue
        seen.add((title, part, section))
        out.append({"title": title, "part": part, "section": section})
    return out


def _cfr_match(refs: list[dict], title: int | None, part: str | None) -> bool:
    """A newsroom row matches when one of its CFR links matches every given filter."""
    if title is None and not part:
        return True
    for ref in refs:
        if title is not None and ref.get("title") != title:
            continue
        if part and str(ref.get("part") or "") != part:
            continue
        return True
    return False
