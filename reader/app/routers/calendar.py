"""The /api/calendar router.

Registered in main.py after the corpora router and before the /api/{title} routers
(AGENTS.md #3): a fixed prefix, or `/api/calendar` would be captured as a title number
and answer 422. Read-only: it derives events from the stores already on disk through
`calendar.events` and never fetches, queues or creates a database.

Every response is `Cache-Control: no-store`. A missing store yields `events: []`, never a
500. Invalid filters (an unknown `types` / `source` value, `start` after `end`) answer 422.
"""
from __future__ import annotations

from datetime import date, datetime, timezone
import re

from fastapi import APIRouter, Depends, HTTPException, Response

from .. import calendar, calendar_ics, schemas

# An event id ends in its own day (`{source}:{document}:{kind}:{YYYY-MM-DD}`); the day is
# the window the single-event export must read, so no second event model is needed.
_ID_DAY = re.compile(r":(\d{4}-\d{2}-\d{2})$")


def _no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"


router = APIRouter(prefix="/api/calendar", dependencies=[Depends(_no_store)])


@router.get("", response_model=schemas.CalendarResponse)
def get_calendar(
    start: date | None = None,
    end: date | None = None,
    types: str | None = None,
    source: str | None = None,
    agency: str | None = None,
    title: int | None = None,
    part: str | None = None,
    doc_type: str | None = None,
) -> schemas.CalendarResponse:
    """Federal deadlines in `[start, end]` (default: the ET month containing today).

    `source` defaults to `fr,pi` and `types` to every kind those sources can emit (minus
    `publication`, which stays opt-in), so asking for `agenda` or `plaw` alone needs no
    `types` argument. `title` and `part` filter documents by
    their CFR links (`document_cfr`, or a newsroom row's `cfr_parts`).
    """
    try:
        sources = calendar.parse_sources(source)
        kinds = calendar.parse_kinds(types, sources)
        reference, lo, hi = calendar.resolve_window(start, end)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None
    events = calendar.events(
        lo, hi,
        types=kinds, sources=sources,
        agency=agency, title=title, part=part, doc_type=doc_type,
    )
    return schemas.CalendarResponse.model_validate(
        {"reference_date": reference, "start": lo, "end": hi, "events": events}
    )


@router.get("/summary", response_model=schemas.CalendarSummary)
def get_calendar_summary() -> schemas.CalendarSummary:
    """Comment deadlines closing in the next 7 and 30 days, and the next three by date."""
    return schemas.CalendarSummary.model_validate(calendar.summary())


@router.get("/export.ics", response_class=Response)
def get_calendar_ics(
    id: str | None = None,
    start: date | None = None,
    end: date | None = None,
    types: str | None = None,
    source: str | None = None,
    agency: str | None = None,
    title: int | None = None,
    part: str | None = None,
    doc_type: str | None = None,
) -> Response:
    """An RFC 5545 calendar of one event (`id`) or of the filtered view.

    A single event is looked up in its own day's window with every kind and source, so the
    export never depends on the caller repeating the filters that found it.
    """
    single = id is not None and id.strip() != ""
    if single:
        assert id is not None
        events = _single_event(id.strip())
    else:
        try:
            sources = calendar.parse_sources(source)
            kinds = calendar.parse_kinds(types, sources)
            _, lo, hi = calendar.resolve_window(start, end)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from None
        events = calendar.events(
            lo, hi,
            types=kinds, sources=sources,
            agency=agency, title=title, part=part, doc_type=doc_type,
        )
    body = calendar_ics.render_ics(events, now=datetime.now(timezone.utc))
    filename = "framework-event.ics" if single else "framework-calendar.ics"
    return Response(
        content=body,
        media_type="text/calendar; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
        },
    )


def _single_event(event_id: str) -> list[dict]:
    match = _ID_DAY.search(event_id)
    if match is None:
        raise HTTPException(status_code=404, detail="Unknown calendar event.")
    day = date.fromisoformat(match.group(1))
    for event in calendar.events(day, day, types=calendar.KINDS, sources=calendar.SOURCES):
        if event["id"] == event_id:
            return [event]
    raise HTTPException(status_code=404, detail="Unknown calendar event.")
