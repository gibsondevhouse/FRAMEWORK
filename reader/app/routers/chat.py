"""Chat routers: framework-agnostic /api/ai/* plus title-scoped (/api/{title}/models|chat)
and legacy (/api/models|chat) delegates."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from .. import chat, config, local_ai
from . import deps

ai_router = APIRouter(prefix="/api/ai")
title_router = APIRouter(prefix="/api/{title}")
legacy_router = APIRouter()


class AiTestRequest(BaseModel):
    url: str | None = Field(default=None, max_length=300)
    provider: str | None = Field(default=None, max_length=32)


def _status_payload(st: local_ai.ProviderStatus) -> dict:
    return {
        "configured": st.configured,
        "reachable": st.reachable,
        "provider": st.provider,
        "kind": st.kind,
        "privacy": st.privacy,
        "base_url": st.base_url,
        "models": [m.to_dict() for m in st.models],
        "default": st.default,
        "error": st.error,
        "hint": st.hint,
    }


def _require_ready(st: local_ai.ProviderStatus) -> str:
    if not st.configured or not st.models:
        detail = st.error or "No local AI server or model is available. Start Ollama or configure LOCAL_AI_URL in Settings."
        raise HTTPException(400, detail)
    return st.default or st.models[0].id


def _resolve_model(st: local_ai.ProviderStatus, requested: str | None) -> local_ai.ModelInfo:
    default_id = _require_ready(st)
    target = (requested or "").strip() or default_id
    for m in st.models:
        if m.id == target:
            return m
    raise HTTPException(400, f"Model {target!r} is not available. Refresh models and pick one.")


@ai_router.get("/models")
async def ai_models(response: Response, refresh: bool = False) -> dict:
    response.headers["Cache-Control"] = "no-store"
    st = await chat.provider_status(force=refresh)
    return _status_payload(st)


@ai_router.post("/test")
async def ai_test(response: Response, req: AiTestRequest | None = None) -> dict:
    response.headers["Cache-Control"] = "no-store"
    if req and (req.url is not None or req.provider is not None):
        raw_url = (req.url or "").strip() or config.local_ai_url()
        try:
            validated = local_ai.validate_local_ai_url(raw_url)
        except ValueError as exc:
            raise HTTPException(400, str(exc))
        mode = (req.provider or "").strip().lower() or config.local_ai_provider()
        if mode not in config.LOCAL_AI_PROVIDERS:
            raise HTTPException(400, f"Unsupported LOCAL_AI_PROVIDER {mode!r}; use auto, ollama, or openai.")
        st = await local_ai.AutoLocalProvider(base_url=validated, mode=mode).probe()
        return _status_payload(st)
    st = await chat.provider_status(force=True)
    return _status_payload(st)


@ai_router.post("/chat")
async def post_ai_chat(req: deps.AiChatRequest) -> StreamingResponse:
    if not req.messages or req.messages[-1].role != "user":
        raise HTTPException(400, "The last message must be from the user.")
    st = await chat.provider_status()
    model_info = _resolve_model(st, req.model)
    resolved_title = req.title if (req.title is not None and req.title in config.installed_titles()) else None
    stream = chat.stream_chat(
        [m.model_dump() for m in req.messages],
        req.section_id,
        model_info.id,
        title=resolved_title,
        open_item=req.open.model_dump() if req.open else None,
        model_info=model_info,
        thinking=req.thinking,
    )
    return StreamingResponse(stream, media_type="text/event-stream", headers=deps.STREAM_HEADERS)


@title_router.get("/models")
async def title_models(response: Response, _: int = Depends(deps.valid_installed_title)) -> dict:
    response.headers["Cache-Control"] = "no-store"
    st = await chat.provider_status()
    return _status_payload(st)


@title_router.post("/chat")
async def post_title_chat(req: deps.ChatRequest, title: int = Depends(deps.valid_installed_title)) -> StreamingResponse:
    if not req.messages or req.messages[-1].role != "user":
        raise HTTPException(400, "The last message must be from the user.")
    st = await chat.provider_status()
    model_info = _resolve_model(st, req.model)
    stream = chat.stream_chat(
        [m.model_dump() for m in req.messages],
        req.section_id,
        model_info.id,
        title=title,
        open_item=req.open.model_dump() if req.open else None,
        model_info=model_info,
        thinking=req.thinking,
    )
    return StreamingResponse(stream, media_type="text/event-stream", headers=deps.STREAM_HEADERS)


@legacy_router.get("/api/models")
async def models(response: Response) -> dict:
    return await title_models(response=response, _=deps.valid_installed_title(config.DEFAULT_TITLE))


@legacy_router.post("/api/chat")
async def post_chat(req: deps.ChatRequest) -> StreamingResponse:
    return await post_title_chat(req, title=deps.valid_installed_title(config.DEFAULT_TITLE))
