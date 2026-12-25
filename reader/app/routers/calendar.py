"""The /api/calendar router.

Registered in main.py after the corpora router and before the /api/{title} routers
(AGENTS.md #3): a fixed prefix, or `/api/calendar` would be captured as a title number
and answer 422. Read-only: it derives events from the stores already on disk through
`calendar.events` and never fetches, queues or creates a database.

Every response is `Cache-Control: no-store`. A missing store yields `events: []`, never a
500. Invalid filters (an unknown `types` / `source` value, `start` after `end`) answer 422.
"""
from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Response

from .. import calendar, schemas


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

    `types` defaults to `comment_deadline,effective_date,scheduled_pi`; `source` to `fr,pi`;
    `publication` events are opt-in through `types`. `title` and `part` filter documents by
    their CFR links (`document_cfr`, or a newsroom row's `cfr_parts`).
    """
    try:
        kinds = calendar.parse_kinds(types)
        sources = calendar.parse_sources(source)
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
