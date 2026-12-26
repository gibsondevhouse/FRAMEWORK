"""`/api/research/*`: opt-in external-web research outside the chat hot loop (Campaign 022).

    GET  /api/research/status      -> switch, key presence, daily quota, provenance label
    POST /api/research/web         -> {query} -> cached, quota'd web search (external_web)
    POST /api/research/summarize   -> {url, question?} -> public-URL summary (external_web)

Disabled by default (`PERPLEXITY_ENABLED=0`) and unconfigured keys answer `503`; exhausted
daily quota answers `429`; a non-public or malformed URL answers `422`. Every response carries
`Cache-Control: no-store`. Hosted subscriber unsafe calls are CSRF-gated and allowed on
`/api/research/*` by `hosted.is_admin_path`; entitlement still applies.
"""
from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request, Response

from .. import hosted, schemas, web_research

router = APIRouter(prefix="/api/research")


@router.get("/status")
def research_status(request: Request, response: Response) -> dict:
    response.headers["Cache-Control"] = "no-store"
    return web_research.status_payload(hosted.account_id(request))


@router.post("/web")
async def research_web(body: schemas.ResearchWebRequest, request: Request, response: Response) -> dict:
    response.headers["Cache-Control"] = "no-store"
    try:
        return await web_research.search_web(hosted.account_id(request), body.query)
    except web_research.ResearchError as exc:
        raise HTTPException(exc.status, exc.message) from None


@router.post("/summarize")
async def research_summarize(body: schemas.ResearchSummarizeRequest, request: Request, response: Response) -> dict:
    response.headers["Cache-Control"] = "no-store"
    try:
        return await web_research.summarize_url(hosted.account_id(request), body.url, body.question)
    except web_research.ResearchError as exc:
        raise HTTPException(exc.status, exc.message) from None
