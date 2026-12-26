"""Chat routers: model listing and the streaming Claude chat, both title-scoped
(/api/{title}/models, /api/{title}/chat) and legacy (/api/models, /api/chat).

In hosted mode a subscriber's assistant tokens (input + output) are metered per UTC month and
capped by `HOSTED_MONTHLY_TOKEN_CAP`; the cap is checked before the request and the usage from
the finished stream is recorded against the signed-in account.

When `thread_id` is supplied (Campaign 019), the turn is persisted to the caller's thread in
`chats.sqlite3`: the new user message before streaming and the completed assistant reply after
the stream finishes. A missing or foreign thread answers 404 and never leaks another account's
thread.
"""
from __future__ import annotations

import json
import logging
from typing import AsyncIterator

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse

from .. import accounts, chat, chats_store, config, hosted
from . import deps

logger = logging.getLogger("framework.chat_api")

title_router = APIRouter(prefix="/api/{title}")
legacy_router = APIRouter()


@title_router.get("/models")
async def title_models(_: int = Depends(deps.title_number)) -> dict:
    if not config.anthropic_key():
        return {"configured": False, "models": [], "default": None}
    try:
        available = await chat.list_models()
    except Exception as exc:
        return {"configured": True, "models": [], "default": config.preferred_model(), "error": chat.friendly_error(exc)}
    return {"configured": True, "models": available, "default": chat.pick_default_model(available)}


def _usage_cap_check(request: Request) -> int | None:
    """The signed-in account id in hosted mode, after refusing a request over the monthly cap."""
    account = hosted.current_account(request)
    if account is None:
        return None
    user_id = int(account["id"])
    cap = config.hosted_monthly_token_cap()
    if cap > 0:
        used = accounts.usage_for(user_id)
        if used["total_tokens"] >= cap:
            raise HTTPException(
                402,
                f"Monthly assistant usage limit reached ({cap:,} tokens). "
                "It resets on the 1st (UTC), or your administrator can raise it.",
            )
    return user_id


async def _persisting_stream(stream: AsyncIterator[str], owner: str, thread_id: str) -> AsyncIterator[str]:
    """Tee the SSE stream; persist the visible reply and any result cards when it completes."""
    parts: list[str] = []
    cards: list[dict] = []
    try:
        async for chunk in stream:
            for frame in str(chunk).split("\n\n"):
                frame = frame.strip()
                if not frame.startswith("data: "):
                    continue
                try:
                    event = json.loads(frame[6:])
                except ValueError:
                    continue
                if isinstance(event, dict) and event.get("type") == "text" and isinstance(event.get("text"), str):
                    parts.append(event["text"])
                elif isinstance(event, dict) and event.get("type") == "tool_result" and isinstance(event.get("cards"), list):
                    cards.extend(c for c in event["cards"] if isinstance(c, dict))
            yield chunk
    finally:
        reply = "".join(parts).strip()
        if reply:
            try:
                meta = {"cards": cards[:20]} if cards else None
                chats_store.append_message(owner, thread_id, "assistant", reply, meta=meta)
            except Exception as exc:      # persistence must never break an already-streamed reply
                logger.warning("chat turn persistence failed: %s", type(exc).__name__)


@title_router.post("/chat")
async def post_title_chat(req: deps.ChatRequest, request: Request,
                          title: int = Depends(deps.title_number)) -> StreamingResponse:
    deps.require_key()
    if not req.messages or req.messages[-1].role != "user":
        raise HTTPException(400, "The last message must be from the user.")
    if not (req.messages[-1].content or "").strip():
        raise HTTPException(400, "The message is empty.")
    user_id = _usage_cap_check(request)
    owner = hosted.account_id(request)
    thread_id = (req.thread_id or "").strip() or None
    if thread_id is not None:
        if chats_store.get_thread(owner, thread_id) is None:
            raise HTTPException(404, "Thread not found.")
        chats_store.append_message(owner, thread_id, "user", req.messages[-1].content)

    def on_usage(input_tokens: int, output_tokens: int) -> None:
        if user_id is not None:
            accounts.record_usage(user_id, input_tokens, output_tokens)

    stream = chat.stream_chat(
        [m.model_dump() for m in req.messages],
        req.section_id,
        req.model,
        title=title,
        open_item=req.open.model_dump() if req.open else None,
        on_usage=on_usage if user_id is not None else None,
        owner=owner,
    )
    if thread_id is not None:
        stream = _persisting_stream(stream, owner, thread_id)
    return StreamingResponse(stream, media_type="text/event-stream", headers=deps.STREAM_HEADERS)


@legacy_router.get("/api/models")
async def models() -> dict:
    return await title_models(_=config.LEGACY_ALIAS_TITLE)


@legacy_router.post("/api/chat")
async def post_chat(req: deps.ChatRequest, request: Request) -> StreamingResponse:
    return await post_title_chat(req, request, title=config.LEGACY_ALIAS_TITLE)
