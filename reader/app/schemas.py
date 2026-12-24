"""Pydantic response models for the core read routes (CFR titles, search, section).

They document the JSON shapes in OpenAPI (`/docs`, `/openapi.json`) and let FastAPI validate
what a route returns; the route functions keep returning the stores' plain dicts. Nullable
fields have no default on purpose: a key the payload always carries (as `null` when empty)
must stay present, and the models must never add a key the payload does not have.
"""
from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field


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
