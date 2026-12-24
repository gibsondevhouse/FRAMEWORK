"""Operator-supplied legal pages (register LEGAL-001).

`GET /api/legal/terms` and `GET /api/legal/privacy` serve the Markdown at `TERMS_PATH` /
`PRIVACY_PATH` (see hosted.env.example) as `{"markdown": "..."}`; the SPA renders it through
the same marked + DOMPurify path as everything else. The paths are public in hosted mode, so
a signed-out visitor can read the terms before creating an account. Nothing here is authored
legal text - without a file the routes answer 404 and the app keeps working.
"""
from __future__ import annotations

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from .. import config

legal_router = APIRouter(prefix="/api/legal")

_KINDS = {"terms": "TERMS_PATH", "privacy": "PRIVACY_PATH"}


class LegalDocument(BaseModel):
    """One legal page: the operator's Markdown, unaltered."""

    markdown: str


def _markdown(kind: str) -> str:
    path = config.legal_path(_KINDS[kind])
    if path is None or not path.is_file():
        raise HTTPException(404, f"No {kind} document is configured on this server.")
    try:
        return path.read_text(encoding="utf-8")
    except OSError as exc:
        raise HTTPException(404, f"The {kind} document could not be read.") from exc


@legal_router.get("/terms", response_model=LegalDocument)
def terms() -> dict:
    return {"markdown": _markdown("terms")}


@legal_router.get("/privacy", response_model=LegalDocument)
def privacy() -> dict:
    return {"markdown": _markdown("privacy")}
