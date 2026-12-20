"""`/api/workspaces`: the reader's Workspaces, persisted server-side (Phase 1).

The frontend keeps workspaces as one list (`framework_projects_v1`); the same list shape is
read and replaced here, so user notes, pins and versioned clips survive a port change, a
browser-profile reset and a corpus re-download, and are included in `app.backup`. Reads never
create the store; the first `PUT` does.

    GET    /api/workspaces   -> {"workspaces": [...], "count": N}
    PUT    /api/workspaces   body: a JSON array of workspace records -> {"saved": N, "count": N}
    DELETE /api/workspaces   -> {"count": 0}

The body is validated and sanitized by `app.workspaces_store` (unknown shapes and oversized
fields are dropped or truncated, never stored verbatim); clips are kept as structured,
versioned objects (`urri`, `cite`, `excerpt`, `footnotes[]`, `edition`, `fetched_at`, …).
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
def replace_workspaces(records: list[dict] = Body(...)) -> dict:
    try:
        saved = workspaces_store.replace(records)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    return {"saved": saved, "count": saved}


@router.delete("/api/workspaces")
def clear_workspaces() -> dict:
    workspaces_store.clear()
    return {"count": 0}
