"""`/api/follows` and `/api/feed`: whole-title follows, the cited subscriber feed and digest
(Campaign 018).

    GET    /api/follows                    -> {follows: [...], count}
    POST   /api/follows                    body: {corpus, unit} -> follow (201 new / 200 existing)
    DELETE /api/follows/{corpus}/{unit}    -> {deleted: true}
    GET    /api/feed?days=&unread_only=&limit=  -> days -> parts -> items (newest first)
    GET    /api/feed/digest                -> last 24 hours + unread for the chat-home slot
    POST   /api/feed/seen                  body: {all: true} | {corpus, unit} -> {updated, unread}

Every query is scoped by `hosted.account_id(request)` (`local` in local mode); a follow the
caller does not own answers 404. Hosted unsafe calls require the session CSRF header
(`hosted.is_admin_path` explicitly keeps `/api/follows*` and `/api/feed*` subscriber-reachable),
and every response carries `Cache-Control: no-store`.
"""
from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query, Request, Response

from .. import follows, hosted, schemas

router = APIRouter(prefix="/api")


def _owner(request: Request) -> str:
    return hosted.account_id(request)


@router.get("/follows")
def list_follows(request: Request, response: Response) -> dict:
    response.headers["Cache-Control"] = "no-store"
    items = follows.list_with_unread(_owner(request))
    return {"follows": items, "count": len(items)}


@router.post("/follows", status_code=201)
def add_follow(request: Request, response: Response, body: schemas.FollowRequest) -> dict:
    response.headers["Cache-Control"] = "no-store"
    try:
        follow, created = follows.add_follow(_owner(request), body.corpus, body.unit)
    except follows.FollowError as exc:
        raise HTTPException(422, str(exc)) from exc
    response.status_code = 201 if created else 200
    return {**follow, "unread_count": 0, "latest_at": None}


@router.delete("/follows/{corpus}/{unit}")
def delete_follow(corpus: str, unit: str, request: Request, response: Response) -> dict:
    response.headers["Cache-Control"] = "no-store"
    if not follows.remove_follow(_owner(request), corpus, unit):
        raise HTTPException(404, "Follow not found.")
    return {"deleted": True}


@router.get("/feed")
def get_feed(
    request: Request,
    response: Response,
    days: int = Query(default=30, ge=1, le=365),
    unread_only: bool = Query(default=False),
    limit: int = Query(default=200, ge=1, le=500),
) -> dict:
    response.headers["Cache-Control"] = "no-store"
    return follows.feed(_owner(request), days=days, unread_only=unread_only, limit=limit)


@router.get("/feed/digest")
def get_digest(request: Request, response: Response) -> dict:
    response.headers["Cache-Control"] = "no-store"
    return follows.digest(_owner(request))


@router.post("/feed/seen")
def post_seen(request: Request, response: Response,
              body: schemas.FeedSeenRequest | None = None) -> dict:
    response.headers["Cache-Control"] = "no-store"
    owner = _owner(request)
    try:
        if body is None or body.all or (body.corpus is None and body.unit is None):
            return follows.mark_seen(owner, all_follows=True)
        return follows.mark_seen(owner, all_follows=False, corpus=body.corpus, unit=body.unit)
    except follows.FollowError as exc:
        raise HTTPException(422, str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(404, str(exc.args[0] if exc.args else "Not following.")) from exc
