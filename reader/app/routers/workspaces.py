"""`/api/workspaces`: the reader's Workspaces, persisted server-side (Phase 1).

The frontend keeps workspaces as one list (`framework_projects_v1`); the same list shape is
read and merged here, so user notes, pins and versioned clips survive a port change, a
browser-profile reset and a corpus re-download, and are included in `app.backup`. Reads never
create the store; the first `PUT` does.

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

from fastapi import APIRouter, Body, HTTPException, Response

from .. import workspaces_store

router = APIRouter()


@router.get("/api/workspaces")
def list_workspaces(response: Response) -> dict:
    response.headers["Cache-Control"] = "no-store"
    return {"workspaces": workspaces_store.load(), "count": workspaces_store.count()}


@router.put("/api/workspaces")
def sync_workspaces(body: list | dict = Body(...)) -> dict:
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
        saved, count = workspaces_store.merge(items, deleted)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    return {"saved": saved, "count": count}


@router.delete("/api/workspaces")
def clear_workspaces() -> dict:
    workspaces_store.clear()
    return {"count": 0}
