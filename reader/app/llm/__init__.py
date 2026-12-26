"""Multi-provider assistant adapter layer (Campaign 021).

One seam over three providers: Ollama Cloud and OpenRouter through a single
OpenAI-compatible adapter (`openai_compat.py`, pure `httpx`, no extra SDK) and Anthropic
through an optional wrapper (`anthropic_adapter.py`). Base URLs are an immutable allowlist
here — no caller or request may supply a `base_url`. `models.py` keeps only tool-capable
models (corpus tool use is mandatory), and `keys.py` resolves a caller's BYOK key before
the platform key.

Every adapter implements `stream_turn(...)` as an async generator yielding normalized
events: `{"type": "text", "text": "..."}` deltas and one final
`{"type": "final", "content": [...blocks...], "stop_reason": "...", "usage": {...}}`, where
blocks are `{"type": "text", "text": ...}` or
`{"type": "tool_use", "id": ..., "name": ..., "input": {...}}`.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Callable

PROVIDER_ORDER = ("ollama", "openrouter", "anthropic")


@dataclass(frozen=True)
class ProviderSpec:
    name: str
    label: str
    base_url: str
    env_key: str
    kind: str                                # "openai_compat" | "anthropic"


# Fixed, immutable allowlist. There is deliberately no code path that accepts a user- or
# request-supplied base URL.
PROVIDERS: dict[str, ProviderSpec] = {
    "ollama": ProviderSpec("ollama", "Ollama Cloud", "https://ollama.com/v1", "OLLAMA_API_KEY", "openai_compat"),
    "openrouter": ProviderSpec("openrouter", "OpenRouter", "https://openrouter.ai/api/v1", "OPENROUTER_API_KEY", "openai_compat"),
    "anthropic": ProviderSpec("anthropic", "Anthropic", "https://api.anthropic.com", "ANTHROPIC_API_KEY", "anthropic"),
}


class ProviderError(Exception):
    """A scrubbed, user-safe provider failure (never carries a key or upstream body)."""

    def __init__(self, message: str, *, provider: str | None = None, status: int | None = None):
        super().__init__(message)
        self.provider = provider
        self.status = status


class UnknownProviderError(ProviderError):
    pass


def provider_spec(provider: object) -> ProviderSpec:
    name = str(provider or "").strip().lower()
    if name not in PROVIDERS:
        raise UnknownProviderError("Unknown assistant provider. Use ollama, openrouter or anthropic.")
    return PROVIDERS[name]


def provider_label(provider: object) -> str:
    return provider_spec(provider).label


def base_url_for(provider: object) -> str:
    """The allowlisted base URL for a provider. User input is never consulted."""
    return provider_spec(provider).base_url


def get_adapter(
    provider: object,
    *,
    api_key: str | None = None,
    client_factory: Callable[[], Any] | None = None,
    transport: Any = None,
) -> Any:
    """The streaming adapter for `provider` (`ollama`, `openrouter`, `anthropic`)."""
    spec = provider_spec(provider)
    if spec.kind == "openai_compat":
        from .openai_compat import OpenAICompatAdapter
        return OpenAICompatAdapter(spec, str(api_key or ""), transport=transport)
    from .anthropic_adapter import AnthropicAdapter
    return AnthropicAdapter(str(api_key or ""), client_factory=client_factory)


def friendly_error(exc: Exception) -> str:
    """User-facing text for any provider failure; never includes a key or raw upstream body."""
    try:
        import anthropic
    except Exception:                        # pragma: no cover - anthropic is a hard dependency
        anthropic = None  # type: ignore[assignment]
    if anthropic is not None:
        if isinstance(exc, anthropic.AuthenticationError):
            return "Anthropic rejected the API key. Check ANTHROPIC_API_KEY in reader/.env and restart."
        if isinstance(exc, anthropic.PermissionDeniedError):
            return "Anthropic says this API key cannot use the requested model."
        if isinstance(exc, anthropic.RateLimitError):
            return "Hit the Anthropic rate limit. Wait a few seconds and try again."
        if isinstance(exc, anthropic.BadRequestError):
            body = ""
            body_obj: Any = getattr(exc, "body", None)
            if isinstance(body_obj, dict):
                err_obj = body_obj.get("error")
                if isinstance(err_obj, dict):
                    body = str(err_obj.get("message") or "")
            if "credit balance is too low" in body.lower():
                return "Anthropic account has no credits left. Add credits at console.anthropic.com/settings/plans."
            return "Anthropic rejected the request (HTTP 400). Check the selected model and try again."
        if isinstance(exc, anthropic.APIConnectionError):
            return "Couldn't reach the Anthropic API. Check your internet connection."
        if isinstance(exc, anthropic.APIStatusError):
            return f"Anthropic API error ({exc.status_code})."
    if isinstance(exc, ProviderError):
        return str(exc) or "The assistant provider returned an error."
    return f"Unexpected error: {type(exc).__name__}"


