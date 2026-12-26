"""Anthropic adapter: thin wrapper around `anthropic.AsyncAnthropic` implementing the same
`stream_turn` interface as the OpenAI-compatible adapter.

Client selection keeps existing platform behavior (and tests that patch `chat.client`):
when the resolved key is absent or equals the platform key, the adapter lazily uses
`chat.client()`; a distinct BYOK key builds its own `AsyncAnthropic` client. Exceptions
propagate to `llm.friendly_error`, which maps them to static user-facing text.
"""
from __future__ import annotations

import inspect
from typing import Any, AsyncIterator, Callable, Mapping, cast

MAX_RESPONSE_TOKENS_DEFAULT = 8000


async def _close(api: Any) -> None:
    close = getattr(api, "close", None)
    if not callable(close):
        return
    try:
        res = close()
        if inspect.isawaitable(res):
            await res
    except Exception:                        # closing a client must never mask a result
        pass


class AnthropicAdapter:
    provider = "anthropic"

    def __init__(self, api_key: str = "", *, client_factory: Callable[[], Any] | None = None) -> None:
        self._api_key = api_key
        self._client_factory = client_factory
        self._api: Any = None

    def _client(self) -> Any:
        if self._api is not None:
            return self._api
        if self._client_factory is not None:
            self._api = self._client_factory()
            return self._api
        from .. import chat as chat_module
        platform_key = chat_module.config.anthropic_key() or ""
        if not self._api_key or self._api_key == platform_key:
            self._api = chat_module.client()
            return self._api
        import anthropic
        self._api = anthropic.AsyncAnthropic(api_key=self._api_key)
        return self._api

    async def aclose(self) -> None:
        if self._api is not None:
            await _close(self._api)
            self._api = None

    async def stream_turn(
        self,
        *,
        model: str,
        system: Any,
        messages: list[dict[str, Any]],
        tools: list[Mapping[str, Any]] | None = None,
        max_tokens: int = MAX_RESPONSE_TOKENS_DEFAULT,
    ) -> AsyncIterator[dict[str, Any]]:
        api: Any = self._client()
        async with api.messages.stream(
            model=model, max_tokens=int(max_tokens), system=cast(Any, system),
            messages=cast(Any, messages), tools=cast(Any, tools or []),
        ) as stream:
            async for event in stream:
                if event.type == "content_block_delta" and event.delta.type == "text_delta":
                    yield {"type": "text", "text": event.delta.text}
            final = await stream.get_final_message()
        content: list[dict[str, Any]] = []
        for block in getattr(final, "content", None) or []:
            btype = getattr(block, "type", "")
            if btype == "text":
                content.append({"type": "text", "text": str(getattr(block, "text", "") or "")})
            elif btype == "tool_use":
                raw_input = getattr(block, "input", None)
                content.append({
                    "type": "tool_use",
                    "id": str(getattr(block, "id", "") or ""),
                    "name": str(getattr(block, "name", "") or ""),
                    "input": dict(raw_input) if isinstance(raw_input, dict) else {},
                })
        usage: Any = getattr(final, "usage", None)
        raw: dict[str, Any] = {}
        if hasattr(usage, "model_dump") and callable(usage.model_dump):
            dumped = usage.model_dump()
            if isinstance(dumped, dict):
                raw = dict(dumped)
        elif isinstance(usage, dict):
            raw = dict(usage)
        input_tokens = _int(getattr(usage, "input_tokens", raw.get("input_tokens")))
        output_tokens = _int(getattr(usage, "output_tokens", raw.get("output_tokens")))
        yield {
            "type": "final",
            "content": content,
            "stop_reason": str(getattr(final, "stop_reason", "end_turn") or "end_turn"),
            "usage": {"input_tokens": input_tokens, "output_tokens": output_tokens, "raw": raw},
        }


def _int(value: Any) -> int:
    try:
        return max(0, int(value or 0))
    except (TypeError, ValueError):
        return 0
