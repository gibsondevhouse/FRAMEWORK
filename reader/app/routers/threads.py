"""`/api/threads`: per-account assistant threads for the chat-first shell (Campaign 019).

    GET    /api/threads                 -> {"threads": [...], "count": N}
    POST   /api/threads                 body: {title?, kind?, pinned?, context?} -> thread
    GET    /api/threads/{thread_id}     -> thread with messages (404 when missing or foreign)
    PATCH  /api/threads/{thread_id}     body: {title?, pinned?, context?} -> thread
    DELETE /api/threads/{thread_id}     -> {"deleted": true}
    GET    /api/threads/{thread_id}/export?format=json|md -> attachment (Cache-Control: no-store)

Every query is scoped by `hosted.account_id(request)` (`local` in local mode); a foreign
thread answers 404, never 403. Hosted unsafe methods are CSRF-protected by
`HostedAuthMiddleware` (`hosted.is_admin_path` explicitly allows subscriber calls here).
"""
from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request, Response

from .. import chats_store, hosted, schemas

router = APIRouter(prefix="/api/threads")


def _owner(request: Request) -> str:
    return hosted.account_id(request)


@router.get("")
def list_threads(request: Request, response: Response) -> dict:
    response.headers["Cache-Control"] = "no-store"
    threads = chats_store.list_threads(_owner(request))
    return {"threads": threads, "count": len(threads)}


@router.post("", status_code=201)
def create_thread(request: Request, body: schemas.CreateThreadRequest) -> dict:
    try:
        thread = chats_store.create_thread(
            _owner(request), title=body.title, kind=body.kind, pinned=body.pinned, context=body.context)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    return thread


@router.get("/{thread_id}")
def get_thread(thread_id: str, request: Request, response: Response) -> dict:
    response.headers["Cache-Control"] = "no-store"
    thread = chats_store.get_thread(_owner(request), thread_id)
    if thread is None:
        raise HTTPException(404, "Thread not found.")
    return thread


@router.patch("/{thread_id}")
def update_thread(thread_id: str, request: Request, body: schemas.UpdateThreadRequest) -> dict:
    try:
        thread = chats_store.update_thread(
            _owner(request), thread_id, title=body.title, pinned=body.pinned, context=body.context)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    if thread is None:
        raise HTTPException(404, "Thread not found.")
    return thread


@router.delete("/{thread_id}")
def delete_thread(thread_id: str, request: Request) -> dict:
    if not chats_store.delete_thread(_owner(request), thread_id):
        raise HTTPException(404, "Thread not found.")
    return {"deleted": True}


@router.get("/{thread_id}/export")
def export_thread(thread_id: str, request: Request, format: str = "json") -> Response:
    fmt = format.strip().lower()
    if fmt not in ("json", "md", "markdown"):
        raise HTTPException(422, "format must be 'json' or 'md'")
    try:
        exported = chats_store.export_thread(_owner(request), thread_id, fmt)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    if exported is None:
        raise HTTPException(404, "Thread not found.")
    filename, media_type, body = exported
    return Response(content=body, media_type=media_type, headers={
        "Content-Disposition": f'attachment; filename="{filename}"',
        "Cache-Control": "no-store",
    })
