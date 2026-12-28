"""Chat routers: capability-gated model listing and the streaming assistant chat, both
title-scoped (/api/{title}/models, /api/{title}/chat) and legacy (/api/models, /api/chat).

Providers come from `app.llm` (Ollama Cloud, OpenRouter, Anthropic optional); `provider` is
optional on the request and defaults to the first provider with a usable key (Anthropic first,
preserving the original single-provider behavior). Keys resolve account BYOK → platform env →
clear 400. Platform-key tokens (input + output) are metered per UTC month and capped by
`HOSTED_MONTHLY_TOKEN_CAP`; BYOK usage is recorded uncapped in the separate `byok_*` columns.

When `thread_id` is supplied (Campaign 019), the turn is persisted to the caller's thread in
`chats.sqlite3`: the new user message before streaming and the completed assistant reply after
the stream finishes. A missing or foreign thread answers 404 and never leaks another account's
thread.
"""
from __future__ import annotations

import inspect
import json
import logging
from typing import Any, AsyncIterator

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse

from .. import accounts, chat, chats_store, config, hosted, llm
from ..llm import keys as llm_keys
from ..llm import models as llm_models
from . import deps

logger = logging.getLogger("framework.chat_api")

title_router = APIRouter(prefix="/api/{title}")
legacy_router = APIRouter()


def _priority_order(ctrl: dict) -> tuple[str, ...]:
    if ctrl.get("provider_priority") == "openrouter_first":
        return ("openrouter", "ollama", "anthropic")
    return ("ollama", "openrouter", "anthropic")


async def _models_payload(request: Request) -> dict:
    """Tool-capable models across every provider the caller can use (BYOK or platform)."""
    owner = hosted.account_id(request)
    ctrl = chats_store.get_assistant_settings(owner)
    order = _priority_order(ctrl)
    models: list[dict] = []
    providers: list[dict] = []
    errors: list[str] = []
    configured_any = False
    for provider_name in order:
        label = llm.provider_label(provider_name)
        try:
            api_key, source = llm_keys.resolve_api_key(owner, provider_name)
        except llm_keys.KeyStorageError as exc:
            providers.append({"provider": provider_name, "label": label,
                              "configured": False, "source": "error"})
            errors.append(str(exc))
            continue
        if not api_key:
            providers.append({"provider": provider_name, "label": label,
                              "configured": False, "source": "none"})
            continue
        configured_any = True
        providers.append({"provider": provider_name, "label": label,
                          "configured": True, "source": source})
        try:
            models.extend(await llm_models.fetch_provider_models(
                provider_name, api_key, key_source=source))
        except Exception as exc:
            errors.append(llm.friendly_error(exc))
    if not configured_any:
        return {"configured": False, "models": [], "default": None}
    preferred = str(ctrl.get("default_model") or "").strip()
    default_model = preferred if any(m.get("id") == preferred for m in models) else chat.pick_default_model(models)
    payload: dict = {
        "configured": True,
        "models": models,
        "default": default_model,
        "providers": providers,
        "controller": ctrl,
    }
    if errors:
        payload["error"] = errors[0]
    return payload


@title_router.get("/models")
async def title_models(request: Request, _: int = Depends(deps.title_number)) -> dict:
    return await _models_payload(request)


def _resolve_chat(request: Request, req: deps.ChatRequest, ctrl: dict) -> tuple[str, str, str, str, int | None]:
    """(owner, provider, api_key, key_source, user_id) or a clear 4xx; never logs a key."""
    account = hosted.current_account(request)
    owner = hosted.account_id(request)
    user_id = int(account["id"]) if account is not None else None
    requested = (req.provider or "").strip().lower() or None
    if requested is not None and requested not in llm.PROVIDERS:
        raise HTTPException(422, "Unknown assistant provider. Use ollama, openrouter or anthropic.")
    if requested is None:
        chosen: str | None = None
        for candidate in _priority_order(ctrl):
            try:
                candidate_key, _source = llm_keys.resolve_api_key(owner, candidate)
            except llm_keys.KeyStorageError:
                continue
            if candidate_key:
                chosen = candidate
                break
        provider = chosen or "anthropic"
    else:
        provider = requested
    try:
        api_key, key_source = llm_keys.resolve_api_key(owner, provider)
    except llm_keys.KeyStorageError as exc:
        raise HTTPException(400, str(exc)) from None
    if not api_key:
        raise HTTPException(400, llm_keys.missing_key_message(provider))
    return owner, provider, api_key, key_source, user_id


async def _resolve_fallback(owner: str, primary_provider: str, ctrl: dict) -> tuple[str, str, str, str] | None:
    """Resolve an alternate non-anthropic provider when `auto_fallback` is enabled."""
    if not ctrl.get("auto_fallback"):
        return None
    for candidate in ("ollama", "openrouter"):
        if candidate == primary_provider:
            continue
        try:
            fb_key, fb_source = llm_keys.resolve_api_key(owner, candidate)
        except llm_keys.KeyStorageError:
            continue
        if not fb_key:
            continue
        try:
            models = await llm_models.fetch_provider_models(candidate, fb_key, key_source=fb_source)
        except Exception:
            continue
        if models:
            fb_model = chat.pick_default_model(models) or str(models[0]["id"])
            return (candidate, fb_model, fb_key, fb_source)
    return None


def _check_personal_budget(owner: str, ctrl: dict) -> str | None:
    """Enforce per-user daily/monthly token budgets (`soft` warns, `hard` raises 429)."""
    daily_cap = int(ctrl.get("daily_token_cap") or 0)
    monthly_cap = int(ctrl.get("monthly_token_cap") or 0)
    if daily_cap <= 0 and monthly_cap <= 0:
        return None
    summary = chats_store.usage_summary(owner)
    daily_used = int(summary["today"]["total_tokens"])
    monthly_used = int(summary["month"]["total_tokens"])
    msg = ""
    if daily_cap > 0 and daily_used >= daily_cap:
        msg = f"Daily assistant token budget reached ({daily_used:,} / {daily_cap:,} tokens)."
    elif monthly_cap > 0 and monthly_used >= monthly_cap:
        msg = f"Monthly assistant token budget reached ({monthly_used:,} / {monthly_cap:,} tokens)."
    if not msg:
        return None
    if ctrl.get("cap_mode") == "hard":
        raise HTTPException(429, f"{msg} Adjust your limit in Settings → Usage.")
    return f"{msg} Continuing in warn-only mode."


def _usage_cap_check(request: Request, *, byok: bool = False) -> int | None:
    """The signed-in account id in hosted mode, after refusing a request over the monthly cap.
    BYOK usage is uncapped, so the cap check is skipped when the key came from the account."""
    account = hosted.current_account(request)
    if account is None:
        return None
    user_id = int(account["id"])
    if byok:
        return user_id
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
    if not req.messages or req.messages[-1].role != "user":
        raise HTTPException(400, "The last message must be from the user.")
    if not (req.messages[-1].content or "").strip():
        raise HTTPException(400, "The message is empty.")
    owner_preview = hosted.account_id(request)
    ctrl = chats_store.get_assistant_settings(owner_preview)
    owner, provider, api_key, key_source, user_id = _resolve_chat(request, req, ctrl)
    user_id = _usage_cap_check(request) if key_source != "byok" else user_id
    budget_warning = _check_personal_budget(owner, ctrl)
    thread_id = (req.thread_id or "").strip() or None
    if thread_id is not None:
        if chats_store.get_thread(owner, thread_id) is None:
            raise HTTPException(404, "Thread not found.")
        chats_store.append_message(owner, thread_id, "user", req.messages[-1].content)

    include_pins = bool(ctrl.get("include_workspace_pins")) if req.include_workspace_pins is None else bool(req.include_workspace_pins)
    fallback_target = await _resolve_fallback(owner, provider, ctrl)

    def on_usage(input_tokens: int, output_tokens: int) -> None:
        if user_id is not None:
            accounts.record_usage(user_id, input_tokens, output_tokens, byok=(key_source == "byok"))

    def on_turn_complete(
        actual_provider: str,
        actual_model: str,
        actual_key_source: str,
        input_tokens: int,
        output_tokens: int,
        tool_calls: int,
    ) -> None:
        chats_store.record_assistant_usage(
            owner,
            provider=actual_provider,
            model=actual_model,
            key_source=actual_key_source,
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            tool_calls=tool_calls,
        )

    stream_kwargs: dict[str, Any] = {
        "title": title,
        "open_item": req.open.model_dump() if req.open else None,
        "on_usage": on_usage if user_id is not None else None,
        "owner": owner,
        "provider": provider,
        "api_key": api_key,
        "key_source": key_source,
    }
    extra_stream_kwargs: dict[str, Any] = {
        "max_tool_rounds": int(ctrl.get("max_tool_rounds") or chat.MAX_TOOL_ROUNDS),
        "max_output_tokens": int(ctrl.get("max_output_tokens") or 8000),
        "max_context_chars": int(ctrl.get("max_context_chars") or chat.MAX_CONTEXT_CHARS),
        "max_history_turns": int(ctrl.get("max_history_turns") or 20),
        "overflow_strategy": str(ctrl.get("overflow_strategy") or "compact"),
        "include_workspace_pins": include_pins,
        "fallback_target": fallback_target,
        "budget_warning": budget_warning,
        "on_turn_complete": on_turn_complete,
    }
    try:
        params = inspect.signature(chat.stream_chat).parameters
        has_var_kw = any(p.kind == inspect.Parameter.VAR_KEYWORD for p in params.values())
        for k, v in extra_stream_kwargs.items():
            if has_var_kw or k in params:
                stream_kwargs[k] = v
    except (TypeError, ValueError):
        stream_kwargs.update(extra_stream_kwargs)

    stream = chat.stream_chat(
        [m.model_dump() for m in req.messages],
        req.section_id,
        req.model,
        **stream_kwargs,
    )
    if thread_id is not None:
        stream = _persisting_stream(stream, owner, thread_id)
    return StreamingResponse(stream, media_type="text/event-stream", headers=deps.STREAM_HEADERS)


@legacy_router.get("/api/models")
async def models(request: Request) -> dict:
    return await _models_payload(request)


@legacy_router.post("/api/chat")
async def post_chat(req: deps.ChatRequest, request: Request) -> StreamingResponse:
    return await post_title_chat(req, request, title=config.LEGACY_ALIAS_TITLE)
