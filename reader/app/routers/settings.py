"""The /api/settings router: inspect and edit reader/.env from the UI."""
from __future__ import annotations

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, Field

from .. import chat, config, local_ai, news_store, news_worker

router = APIRouter(prefix="/api/settings")


class EnvUpdateRequest(BaseModel):
    local_ai_url: str | None = Field(default=None, max_length=300)
    local_ai_provider: str | None = Field(default=None, max_length=32)
    local_ai_model: str | None = Field(default=None, max_length=160)
    local_ai_api_key: str | None = Field(default=None, max_length=500)
    clear_local_ai_api_key: bool = False
    dol_api_key: str | None = Field(default=None, max_length=500)
    clear_dol_api_key: bool = False
    news_sync: bool | None = None
    news_retention_days: int | None = Field(default=None, ge=1, le=3650)


@router.get("/env")
def get_settings_env(response: Response) -> dict:
    """Return reader/.env status and masked key previews (never raw secret values)."""
    response.headers["Cache-Control"] = "no-store"
    return config.env_status()


@router.post("/env")
def update_settings_env(req: EnvUpdateRequest, response: Response) -> dict:
    """Create or update reader/.env and apply changes live without requiring a restart."""
    response.headers["Cache-Control"] = "no-store"
    prev_sync = config.news_sync_enabled()
    updates: dict[str, str | None] = {}

    if req.local_ai_url is not None:
        raw_url = req.local_ai_url.strip()
        if raw_url:
            try:
                updates["LOCAL_AI_URL"] = local_ai.validate_local_ai_url(raw_url)
            except ValueError as exc:
                raise HTTPException(400, str(exc))
        else:
            updates["LOCAL_AI_URL"] = None

    if req.local_ai_provider is not None:
        prov = req.local_ai_provider.strip().lower()
        if prov and prov not in config.LOCAL_AI_PROVIDERS:
            raise HTTPException(400, f"Unsupported LOCAL_AI_PROVIDER {prov!r}; use auto, ollama, or openai.")
        updates["LOCAL_AI_PROVIDER"] = prov or None

    if req.local_ai_model is not None:
        updates["LOCAL_AI_MODEL"] = req.local_ai_model.strip() or None

    if req.clear_local_ai_api_key:
        updates["LOCAL_AI_API_KEY"] = None
    elif req.local_ai_api_key is not None and req.local_ai_api_key.strip():
        updates["LOCAL_AI_API_KEY"] = req.local_ai_api_key.strip()

    if req.clear_dol_api_key:
        updates["DOL_API_KEY"] = None
    elif req.dol_api_key is not None and req.dol_api_key.strip():
        updates["DOL_API_KEY"] = req.dol_api_key.strip()

    if req.news_sync is not None:
        updates["NEWS_SYNC"] = "1" if req.news_sync else "0"
    if req.news_retention_days is not None:
        updates["NEWS_RETENTION_DAYS"] = str(req.news_retention_days)

    try:
        status = config.write_env_updates(updates)
    except ValueError as exc:
        raise HTTPException(400, str(exc))

    if any(k in updates for k in (
        "LOCAL_AI_URL", "LOCAL_AI_PROVIDER", "LOCAL_AI_MODEL", "LOCAL_AI_API_KEY",
    )):
        chat.clear_models_cache()

    now_sync = config.news_sync_enabled()
    if req.news_sync is not None and now_sync != prev_sync:
        if now_sync:
            news_store.init_db()
            news_worker.start()
        else:
            news_worker.stop()

    queued: list[str] = []
    if updates.get("DOL_API_KEY") and now_sync and not news_worker.is_syncing():
        queued = news_worker.request_sync(force=False)

    return {"status": status, "news_sync_queued": queued}
