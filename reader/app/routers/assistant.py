"""`/api/assistant`: controller settings, context budgets, and usage ledger.

    GET    /api/assistant/settings         -> {"settings": {...}, "defaults": {...}}
    PUT    /api/assistant/settings         -> {"settings": {...}}
    GET    /api/assistant/usage            -> aggregated tokens, Perplexity quota, budget status
    GET    /api/assistant/usage/export     -> CSV or JSON attachment (?format=csv|json)
    DELETE /api/assistant/usage            -> clear caller's usage ledger
    DELETE /api/assistant/research-cache   -> clear shared Perplexity cache (admin-only when hosted)
"""
from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from .. import chats_store, config, hosted, research_store, web_research

router = APIRouter(prefix="/api/assistant")
NO_STORE = {"Cache-Control": "no-store"}


class AssistantSettingsPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    provider_priority: str | None = Field(default=None, pattern="^(ollama_first|openrouter_first)$")
    default_model: str | None = Field(default=None, max_length=120)
    auto_fallback: bool | None = None
    max_tool_rounds: int | None = Field(default=None, ge=1, le=20)
    max_output_tokens: int | None = Field(default=None, ge=512, le=16384)
    max_context_chars: int | None = Field(default=None, ge=10000, le=240000)
    max_history_turns: int | None = Field(default=None, ge=2, le=60)
    overflow_strategy: str | None = Field(default=None, pattern="^(compact|sliding_window)$")
    include_open_document: bool | None = None
    include_workspace_pins: bool | None = None
    daily_token_cap: int | None = Field(default=None, ge=0, le=1_000_000_000)
    monthly_token_cap: int | None = Field(default=None, ge=0, le=1_000_000_000)
    cap_mode: str | None = Field(default=None, pattern="^(soft|hard)$")


def _owner(request: Request) -> str:
    return hosted.account_id(request)


@router.get("/settings")
def get_settings(request: Request, response: Response) -> dict:
    response.headers.update(NO_STORE)
    return {
        "settings": chats_store.get_assistant_settings(_owner(request)),
        "defaults": dict(chats_store.DEFAULT_ASSISTANT_SETTINGS),
    }


@router.put("/settings")
def put_settings(body: AssistantSettingsPatch, request: Request, response: Response) -> dict:
    response.headers.update(NO_STORE)
    patch = body.model_dump(exclude_none=True)
    updated = chats_store.save_assistant_settings(_owner(request), patch)
    return {"settings": updated}


@router.get("/usage")
def get_usage(request: Request, response: Response) -> dict:
    response.headers.update(NO_STORE)
    owner = _owner(request)
    summary = chats_store.usage_summary(owner)
    ctrl = chats_store.get_assistant_settings(owner)
    daily_cap = int(ctrl.get("daily_token_cap") or 0)
    monthly_cap = int(ctrl.get("monthly_token_cap") or 0)
    daily_used = int(summary["today"]["total_tokens"])
    monthly_used = int(summary["month"]["total_tokens"])
    research = web_research.status_payload(owner)
    research_stats = research_store.usage_stats(owner)
    research["cached_entries"] = research_stats["cached_entries"]
    research["billable_30d"] = research_stats["billable_30d"]
    hosted_cap = config.hosted_monthly_token_cap() if config.hosted_mode() else 0
    return {
        **summary,
        "threads_count": chats_store.count(owner),
        "research": research,
        "settings": ctrl,
        "budget": {
            "daily_cap": daily_cap,
            "daily_used": daily_used,
            "daily_pct": min(100, round((daily_used / daily_cap) * 100)) if daily_cap > 0 else 0,
            "daily_exceeded": daily_cap > 0 and daily_used >= daily_cap,
            "monthly_cap": monthly_cap,
            "monthly_used": monthly_used,
            "monthly_pct": min(100, round((monthly_used / monthly_cap) * 100)) if monthly_cap > 0 else 0,
            "monthly_exceeded": monthly_cap > 0 and monthly_used >= monthly_cap,
            "cap_mode": str(ctrl.get("cap_mode") or "soft"),
            "hosted_platform_cap": hosted_cap,
        },
    }


@router.get("/usage/export")
def export_usage(request: Request, format: str = "csv") -> Response:
    fmt = format.strip().lower()
    if fmt not in ("csv", "json"):
        raise HTTPException(422, "format must be 'csv' or 'json'")
    filename, media_type, body = chats_store.export_usage(_owner(request), fmt)
    return Response(
        content=body,
        media_type=media_type,
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
        },
    )


@router.delete("/usage")
def delete_usage(request: Request, response: Response) -> dict:
    response.headers.update(NO_STORE)
    removed = chats_store.reset_usage(_owner(request))
    return {"reset": True, "removed": removed}


@router.delete("/research-cache")
def delete_research_cache(response: Response) -> dict:
    response.headers.update(NO_STORE)
    removed = research_store.clear_cache()
    return {"cleared": True, "removed": removed}
