"""Capability-gated model catalog across configured providers (Campaign 021).

Corpus tool use is mandatory, so models that cannot call tools are filtered out. Anthropic
models are all chat models with tool support; OpenRouter reports `supported_parameters`
(and `tools` must be present); Ollama Cloud's `/v1/models` is sparse, so a conservative
name heuristic excludes embedding / image / speech / guard models. Model lists carry
`provider`, `provider_label`, `tools`, `streaming`, `context_window` and `key_source`
(`byok` | `platform`). Error messages are scrubbed (status/type only).
"""
from __future__ import annotations

import re
from typing import Any, Callable

import httpx

from .. import config
from . import ProviderError, provider_spec

_NON_TOOL_RE = re.compile(
    r"(embed|embedding|whisper|tts|text-to-speech|speech|rerank|guard|moderation|dall-e|"
    r"stable-diffusion|sdxl|flux|image-gen|llava|bakllava|all-minilm|bge-|mxbai-embed)",
    re.IGNORECASE,
)


def model_supports_tools(provider: str, model_id: str, raw: dict[str, Any] | None = None) -> bool:
    """Whether a model can call tools (mandatory for this assistant)."""
    raw = raw or {}
    name = str(provider or "").strip().lower()
    model = str(model_id or "")
    if not model:
        return False
    if _NON_TOOL_RE.search(model):
        return False
    if name == "anthropic":
        return True
    params = raw.get("supported_parameters")
    if isinstance(params, list):
        return "tools" in [str(p).strip().lower() for p in params]
    for key in ("tools", "tool_calling", "supports_tools", "function_calling"):
        if key in raw and raw[key] is not None:
            return bool(raw[key])
    caps = raw.get("capabilities")
    if isinstance(caps, dict) and "tools" in caps:
        return bool(caps.get("tools"))
    if isinstance(caps, list) and "tools" in [str(c).strip().lower() for c in caps]:
        return True
    return True


def normalize_model(
    provider: str,
    raw: dict[str, Any],
    *,
    key_source: str,
) -> dict[str, Any] | None:
    """One provider model → the picker entry, or None when it is not tool-capable."""
    spec = provider_spec(provider)
    model_id = str(raw.get("id") or "").strip()
    if not model_id:
        return None
    if not model_supports_tools(spec.name, model_id, raw):
        return None
    label = str(raw.get("display_name") or raw.get("name") or model_id)
    ctx_raw = raw.get("context_length") or raw.get("context_window") or raw.get("max_context_length")
    try:
        context_window = int(ctx_raw) if ctx_raw is not None else None
    except (TypeError, ValueError):
        context_window = None
    return {
        "id": model_id,
        "name": label,
        "provider": spec.name,
        "provider_label": spec.label,
        "tools": True,
        "streaming": True,
        "context_window": context_window,
        "key_source": key_source,
    }


async def fetch_provider_models(
    provider: str,
    api_key: str,
    *,
    key_source: str = "platform",
    transport: httpx.AsyncBaseTransport | None = None,
    client_factory: Callable[[], Any] | None = None,
) -> list[dict[str, Any]]:
    """Tool-capable models for one configured provider (empty when the key is blank)."""
    spec = provider_spec(provider)
    if not str(api_key or "").strip():
        return []
    if spec.kind == "openai_compat":
        return await _fetch_openai_compat(spec.name, spec.label, spec.base_url, api_key,
                                          key_source=key_source, transport=transport)
    return await _fetch_anthropic(api_key, key_source=key_source, client_factory=client_factory)


async def _fetch_openai_compat(
    provider: str,
    label: str,
    base_url: str,
    api_key: str,
    *,
    key_source: str,
    transport: httpx.AsyncBaseTransport | None,
) -> list[dict[str, Any]]:
    url = base_url.rstrip("/") + "/models"
    headers = {"Authorization": f"Bearer {api_key}", "Accept": "application/json"}
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(20.0, connect=10.0),
                                     transport=transport, headers=headers) as client:
            resp = await client.get(url)
    except httpx.TimeoutException:
        raise ProviderError(f"{label} timed out while listing models.", provider=provider) from None
    except httpx.HTTPError:
        raise ProviderError(f"Couldn't reach {label} while listing models.", provider=provider) from None
    if resp.status_code >= 400:
        raise ProviderError(f"{label} returned HTTP {resp.status_code} while listing models.",
                            provider=provider, status=resp.status_code)
    try:
        body = resp.json()
    except ValueError:
        raise ProviderError(f"{label} returned an unreadable model list.", provider=provider) from None
    data = body.get("data") if isinstance(body, dict) else None
    out: list[dict[str, Any]] = []
    for raw in data if isinstance(data, list) else []:
        if not isinstance(raw, dict):
            continue
        item = normalize_model(provider, raw, key_source=key_source)
        if item is not None:
            out.append(item)
    return out


async def _fetch_anthropic(
    api_key: str,
    *,
    key_source: str,
    client_factory: Callable[[], Any] | None,
) -> list[dict[str, Any]]:
    raw_models: list[dict[str, Any]] = []
    platform_key = config.anthropic_key() or ""
    try:
        if client_factory is not None:
            raw_models = await _list_from_client(client_factory())
        elif api_key == platform_key:
            from .. import chat as chat_module
            raw_models = [dict(m) for m in await chat_module.list_models()]
        else:
            import anthropic
            api = anthropic.AsyncAnthropic(api_key=api_key)
            try:
                async for m in api.models.list(limit=100):
                    raw_models.append({"id": m.id, "name": getattr(m, "display_name", None) or m.id})
            finally:
                close = getattr(api, "close", None)
                if callable(close):
                    res = close()
                    if hasattr(res, "__await__"):
                        await res
    except ProviderError:
        raise
    except Exception as exc:
        status = getattr(exc, "status_code", None)
        if status in (401, 403):
            raise ProviderError("Anthropic rejected the API key. Check the key and try again.",
                                provider="anthropic", status=int(status)) from None
        if isinstance(status, int):
            raise ProviderError(f"Anthropic returned HTTP {status} while listing models.",
                                provider="anthropic", status=status) from None
        raise ProviderError("Couldn't load Anthropic models.", provider="anthropic") from None
    out: list[dict[str, Any]] = []
    for raw in raw_models:
        if not isinstance(raw, dict):
            continue
        item = normalize_model("anthropic", raw, key_source=key_source)
        if item is not None:
            out.append(item)
    return out


async def _list_from_client(api: Any) -> list[dict[str, Any]]:
    """Read models from an injected Anthropic-like client (tests inject fakes)."""
    listing = api.models.list(limit=100)
    if hasattr(listing, "__aiter__"):
        out: list[dict[str, Any]] = []
        async for m in listing:
            out.append({"id": getattr(m, "id", str(m)), "name": getattr(m, "display_name", None) or getattr(m, "id", str(m))})
        return out
    body = await listing
    data = getattr(body, "data", None) or (body.get("data") if isinstance(body, dict) else []) or []
    out = []
    for m in data:
        mid = getattr(m, "id", None) or (m.get("id") if isinstance(m, dict) else str(m))
        name = getattr(m, "display_name", None) or (m.get("display_name") if isinstance(m, dict) else None) or mid
        out.append({"id": str(mid), "name": str(name)})
    return out
