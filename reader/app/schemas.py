"""Pydantic response models for the core read routes (CFR titles, search, section).

They document the JSON shapes in OpenAPI (`/docs`, `/openapi.json`) and let FastAPI validate
what a route returns; the route functions keep returning the stores' plain dicts. Nullable
fields have no default on purpose: a key the payload always carries (as `null` when empty)
must stay present, and the models must never add a key the payload does not have.
"""
from __future__ import annotations

from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_serializer


class TitleSummary(BaseModel):
    """One installed CFR title, as `GET /api/titles` lists it."""
    title: int
    name: str
    edition: str | None
    built_at: str | None
    section_count: int
    partial: bool
    ai_configured: bool
    missing_sections: int | None
    missing_sample: list[str]


class SearchHit(BaseModel):
    """One CFR search match."""
    model_config = ConfigDict(extra="allow")

    id: str
    kind: str
    label: str | None
    title: int
    title_label: str | None
    part: str | None
    score: float | None
    snippet: str | None
    exact: bool


class SearchResponse(BaseModel):
    """`GET /api/search` and `GET /api/{title}/search`.

    With `include=fr,usc,…` the response also carries one block per corpus (`fr`, `usc`,
    `constitution`, `plaw`, `agenda`), each with its own result shape; those blocks pass
    through as additional properties and are documented in API.md. `coverage` describes
    what was searched (installed titles, editions, omitted corpora) and links official
    sources for material outside the local copy.
    """
    model_config = ConfigDict(extra="allow")

    query: str
    title: int | str
    total: int
    ms: int
    results: list[SearchHit]
    coverage: dict | None = None


class OutlineUnit(BaseModel):
    """One readable unit of a section (used for the outline and for unit stepping)."""
    key: str
    kind: str
    label: str
    title: str
    chars: int
    group: str | None
    group_label: str | None
    group_title: str | None


class SectionNeighbor(BaseModel):
    """The section before or after this one in the title."""
    id: str
    label: str
    title: str


class PathNode(BaseModel):
    """One level of the section's location (title, chapter, part, subpart…)."""
    t: str
    id: str
    label: str = Field(alias="l")
    desc: str | None = Field(alias="d")


class SectionResponse(BaseModel):
    """`GET /api/{title}/section/{id}` and the legacy `GET /api/section/{id}`."""
    id: str
    title: int
    kind: str
    part: str
    label: str
    section_title: str
    title_label: str
    reserved: bool
    edition: str | None
    fetched_at: str | None
    source_status: str | None
    unknown_tags: dict[str, int]
    path: list[PathNode]
    ecfr_url: str
    html: str
    mode: str
    outline: list[OutlineUnit]
    unit: str | None
    unit_prev: OutlineUnit | None
    unit_next: OutlineUnit | None
    prev: SectionNeighbor | None
    next: SectionNeighbor | None


class CalendarCfrRef(BaseModel):
    """One CFR link of a calendar event (`section` is '' for a part-level reference)."""
    title: int
    part: str
    section: str


class CalendarLifecycle(BaseModel):
    """The document's dates, as the calendar knows them (ISO `YYYY-MM-DD` or null)."""
    publication_date: str | None
    comments_close_on: str | None
    effective_on: str | None
    scheduled_on: str | None


class CalendarEvent(BaseModel):
    """`GET /api/calendar` event. A "month" precision event is dated the 1st of a month
    the Unified Agenda projected, not a day; clients must not show it as a day. An Agenda
    projection in the edition's own run month is the source's undated placeholder and
    carries `undated: true`."""
    id: str
    source: Literal["fr", "pi", "agenda", "plaw"]
    kind: Literal[
        "comment_deadline", "effective_date", "scheduled_pi", "publication",
        "agenda_nprm", "agenda_final_rule", "agenda_comment_end", "plaw_enacted",
    ]
    date: str
    precision: Literal["day", "month"]
    title: str
    agency: str | None
    agencies: list[str]
    doc_type: str | None
    document_number: str
    citation: str | None
    cfr_refs: list[CalendarCfrRef]
    docket_ids: list[str]
    rins: list[str]
    lifecycle: CalendarLifecycle
    # Unified Agenda milestones carry their RIN and edition; a Public Law its own id.
    # They stay out of the payload for the sources that have none, so an FR event's shape
    # is unchanged.
    rin: str | None = None
    edition: str | None = None
    law_id: str | None = None
    # A month-precision Agenda step in the edition's run month: "date not yet set".
    undated: bool = False

    @model_serializer(mode="wrap")
    def _drop_absent_source_fields(self, handler: object) -> dict:
        data = handler(self)  # type: ignore[operator]
        for key in ("rin", "edition", "law_id"):
            if data.get(key) is None:
                data.pop(key, None)
        if not data.get("undated"):
            data.pop("undated", None)
        return data


class CalendarResponse(BaseModel):
    """`GET /api/calendar`: the reference date, the inclusive window and its events."""
    reference_date: date
    start: date
    end: date
    events: list[CalendarEvent]


class CalendarSummaryItem(BaseModel):
    """One upcoming comment deadline on `GET /api/calendar/summary`."""
    id: str
    date: str
    title: str
    agency: str | None
    document_number: str
    citation: str | None


class CalendarSummary(BaseModel):
    """`GET /api/calendar/summary`: the one payload behind the nav pill and Home card."""
    reference_date: date
    closing_7d: int
    closing_30d: int
    upcoming: list[CalendarSummaryItem]


class ThreadMessage(BaseModel):
    """One turn in an assistant thread."""
    id: int
    thread_id: str
    role: Literal["user", "assistant"]
    content: str
    meta: dict = Field(default_factory=dict)
    created_at: str


class ThreadSummary(BaseModel):
    """A thread as listed by `GET /api/threads`."""
    id: str
    title: str
    kind: str
    pinned: bool
    context: dict = Field(default_factory=dict)
    created_at: str
    updated_at: str
    message_count: int = 0


class ThreadDetail(ThreadSummary):
    """A thread with its messages, as `GET /api/threads/{id}` returns it."""
    messages: list[ThreadMessage] = Field(default_factory=list)


class CreateThreadRequest(BaseModel):
    title: str = Field(default="New thread", max_length=200)
    kind: str = Field(default="chat", max_length=32)
    pinned: bool = False
    context: dict = Field(default_factory=dict)


class UpdateThreadRequest(BaseModel):
    title: str | None = Field(default=None, max_length=200)
    pinned: bool | None = None
    context: dict | None = None


class FollowRequest(BaseModel):
    """Follow a whole served title (`cfr` + title number, `usc` + title number, or
    `constitution`)."""
    corpus: str = Field(min_length=1, max_length=20)
    unit: str = Field(min_length=1, max_length=32)


class FeedSeenRequest(BaseModel):
    """Advance the unread watermark for every follow (`all: true`/empty body) or one follow."""
    all: bool = False
    corpus: str | None = Field(default=None, max_length=20)
    unit: str | None = Field(default=None, max_length=32)



class ResearchWebRequest(BaseModel):
    """`POST /api/research/web`: an opt-in external-web search query."""
    query: str = Field(min_length=1, max_length=2000)


class ResearchSummarizeRequest(BaseModel):
    """`POST /api/research/summarize`: a public URL and an optional focus question."""
    url: str = Field(min_length=1, max_length=2048)
    question: str | None = Field(default=None, max_length=500)


class AdminResearchRequest(BaseModel):
    """`POST /api/admin/research`: operator-only research task (`lookup` | `blurb` | `verify`)."""
    query: str = Field(min_length=1, max_length=2000)
    task: str = Field(default="lookup", max_length=32)
