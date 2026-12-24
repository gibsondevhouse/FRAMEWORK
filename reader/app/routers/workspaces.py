"""`/api/workspaces`: the reader's Workspaces, persisted server-side (Phase 1, hosted-aware).

The frontend keeps workspaces as one list (`framework_projects_v1`); the same list shape is
read and merged here, so user notes, pins and versioned clips survive a port change, a
browser-profile reset and a corpus re-download, and are included in `app.backup`. Reads never
create the store; the first `PUT` does. In hosted mode each account sees only its own
workspaces (owned by its account id); local mode uses the `local` owner.

    GET    /api/workspaces   -> {"workspaces": [...], "count": N}
    PUT    /api/workspaces   body: a JSON array of workspace records, or
                              {"items": [...], "deleted": [id, ...]} (explicit deletes)
                              -> {"saved": N, "count": N}
    DELETE /api/workspaces   -> {"count": 0}

The body is validated and sanitized by `app.workspaces_store` (unknown shapes and oversized
fields are dropped or truncated, never stored verbatim); clips are kept as structured,
versioned objects (`urri`, `cite`, `excerpt`, `footnotes[]`, `edition`, `fetched_at`, …).
`PUT` merges per record by `updated_at` and honours `deleted` as tombstones, so two tabs or
devices saving their own edits cannot silently overwrite each other or resurrect a delete.
"""
from __future__ import annotations

from fastapi import APIRouter, Body, HTTPException, Request, Response

from .. import hosted, workspaces_store

router = APIRouter()


@router.get("/api/workspaces")
def list_workspaces(request: Request, response: Response) -> dict:
    response.headers["Cache-Control"] = "no-store"
    owner = hosted.account_id(request)
    return {"workspaces": workspaces_store.load(owner), "count": workspaces_store.count(owner)}


@router.put("/api/workspaces")
def sync_workspaces(request: Request, body: list | dict = Body(...)) -> dict:
    owner = hosted.account_id(request)
    try:
        if isinstance(body, list):
            items, deleted = body, []
        elif isinstance(body, dict):
            items = body.get("items", [])
            deleted = body.get("deleted", [])
            if not isinstance(items, list) or not isinstance(deleted, list):
                raise ValueError("items and deleted must be lists")
        else:
            raise ValueError("workspaces must be a list or {items, deleted}")
        saved, count = workspaces_store.merge(items, deleted, user_id=owner)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    return {"saved": saved, "count": count}


@router.delete("/api/workspaces")
def clear_workspaces(request: Request) -> dict:
    workspaces_store.clear(hosted.account_id(request))
    return {"count": 0}
