"""OpenAI-compatible streaming + tool-call adapter for Ollama Cloud and OpenRouter.

Pure `httpx` (no provider SDK) so `HermeticTestCase`'s network guard covers it. The adapter
speaks the canonical conversation format used by `chat.stream_chat` (Anthropic-style content
blocks) and translates both directions: outgoing messages/tools to OpenAI `chat/completions`
fields, incoming SSE delta chunks back to normalized events. Upstream error bodies are never
included in exceptions (`raise ... from None`; status/type only).
"""
from __future__ import annotations

import json
from typing import Any, AsyncIterator, Mapping

import httpx

from . import ProviderError, ProviderSpec

_STOP_MAP = {
    "stop": "end_turn",
    "tool_calls": "tool_use",
    "function_call": "tool_use",
    "length": "max_tokens",
    "content_filter": "content_filter",
}
MAX_RESPONSE_TOKENS_DEFAULT = 8000


def _system_text(system: Any) -> str:
    if isinstance(system, str):
        return system
    parts: list[str] = []
    for block in system or []:
        if isinstance(block, dict) and block.get("type") == "text":
            parts.append(str(block.get("text") or ""))
        elif isinstance(block, str):
            parts.append(block)
    return "\n\n".join(p for p in parts if p)


def to_openai_messages(system: Any, messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Canonical (Anthropic-style) conversation → OpenAI chat messages."""
    out: list[dict[str, Any]] = []
    sys_text = _system_text(system)
    if sys_text:
        out.append({"role": "system", "content": sys_text})
    for msg in messages:
        role = str(msg.get("role") or "user")
        content = msg.get("content")
        if isinstance(content, str):
            out.append({"role": "user" if role == "user" else "assistant", "content": content})
            continue
        blocks = list(content or [])
        if role == "assistant":
            text_parts: list[str] = []
            tool_calls: list[dict[str, Any]] = []
            for block in blocks:
                if not isinstance(block, dict):
                    continue
                btype = block.get("type")
                if btype == "text":
                    text_parts.append(str(block.get("text") or ""))
                elif btype == "tool_use":
                    tool_calls.append({
                        "id": str(block.get("id") or ""),
                        "type": "function",
                        "function": {
                            "name": str(block.get("name") or ""),
                            "arguments": json.dumps(block.get("input") or {}, ensure_ascii=False),
                        },
                    })
            message: dict[str, Any] = {
                "role": "assistant",
                "content": "".join(text_parts) if text_parts else None,
            }
            if tool_calls:
                message["tool_calls"] = tool_calls
            out.append(message)
        else:
            pending_text: list[str] = []
            for block in blocks:
                if not isinstance(block, dict):
                    continue
                btype = block.get("type")
                if btype == "tool_result":
                    if pending_text:
                        out.append({"role": "user", "content": "\n\n".join(pending_text)})
                        pending_text = []
                    out.append({
                        "role": "tool",
                        "tool_call_id": str(block.get("tool_use_id") or ""),
                        "content": str(block.get("content") or ""),
                    })
                elif btype == "text":
                    pending_text.append(str(block.get("text") or ""))
                elif isinstance(block.get("content"), str):
                    pending_text.append(str(block.get("content")))
            if pending_text or not blocks:
                out.append({"role": "user", "content": "\n\n".join(pending_text)})
    return out


def to_openai_tools(tools: list[Mapping[str, Any]] | None) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for tool in tools or []:
        name = str(tool.get("name") or "")
        if not name:
            continue
        out.append({
            "type": "function",
            "function": {
                "name": name,
                "description": str(tool.get("description") or ""),
                "parameters": tool.get("input_schema") or {"type": "object", "properties": {}},
            },
        })
    return out


def build_payload(
    provider: str,
    model: str,
    system: Any,
    messages: list[dict[str, Any]],
    tools: list[Mapping[str, Any]] | None,
    max_tokens: int = MAX_RESPONSE_TOKENS_DEFAULT,
) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "model": model,
        "messages": to_openai_messages(system, messages),
        "stream": True,
        "max_tokens": int(max_tokens),
    }
    tool_list = to_openai_tools(tools)
    if tool_list:
        payload["tools"] = tool_list
    if provider == "openrouter":
        payload["stream_options"] = {"include_usage": True}
    return payload


class OpenAICompatAdapter:
    def __init__(self, spec: ProviderSpec, api_key: str, *,
                 transport: httpx.AsyncBaseTransport | None = None) -> None:
        self.spec = spec
        self._api_key = api_key
        self._transport = transport

    async def stream_turn(
        self,
        *,
        model: str,
        system: Any,
        messages: list[dict[str, Any]],
        tools: list[Mapping[str, Any]] | None = None,
        max_tokens: int = MAX_RESPONSE_TOKENS_DEFAULT,
    ) -> AsyncIterator[dict[str, Any]]:
        if not self._api_key:
            raise ProviderError(f"{self.spec.label} API key is not configured.", provider=self.spec.name)
        if not str(model or "").strip():
            raise ProviderError("No model was selected.", provider=self.spec.name)
        url = self.spec.base_url.rstrip("/") + "/chat/completions"
        payload = build_payload(self.spec.name, model, system, messages, tools, max_tokens)
        headers = {"Authorization": f"Bearer {self._api_key}", "Content-Type": "application/json",
                   "Accept": "text/event-stream"}
        text_parts: list[str] = []
        tool_slots: dict[int, dict[str, str]] = {}
        finish_reason = ""
        usage_raw: dict[str, Any] = {}
        try:
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(120.0, connect=15.0),
                transport=self._transport,
                headers=headers,
            ) as client:
                async with client.stream("POST", url, json=payload) as resp:
                    if resp.status_code >= 400:
                        raise ProviderError(
                            f"{self.spec.label} returned HTTP {resp.status_code}. "
                            "Check the API key and selected model, then try again.",
                            provider=self.spec.name, status=resp.status_code,
                        ) from None
                    async for line in resp.aiter_lines():
                        raw_line = line.strip()
                        if not raw_line or not raw_line.startswith("data:"):
                            continue
                        data = raw_line[5:].strip()
                        if data == "[DONE]":
                            break
                        try:
                            chunk = json.loads(data)
                        except ValueError:
                            continue
                        if not isinstance(chunk, dict):
                            continue
                        if isinstance(chunk.get("usage"), dict):
                            usage_raw = dict(chunk["usage"])
                        choices = chunk.get("choices")
                        if not isinstance(choices, list) or not choices:
                            continue
                        choice = choices[0] if isinstance(choices[0], dict) else {}
                        if choice.get("finish_reason"):
                            finish_reason = str(choice["finish_reason"])
                        delta = choice.get("delta")
                        if not isinstance(delta, dict):
                            continue
                        text_delta = delta.get("content")
                        if isinstance(text_delta, str) and text_delta:
                            text_parts.append(text_delta)
                            yield {"type": "text", "text": text_delta}
                        for tc in delta.get("tool_calls") or []:
                            if not isinstance(tc, dict):
                                continue
                            try:
                                idx = int(tc.get("index") or 0)
                            except (TypeError, ValueError):
                                idx = 0
                            slot = tool_slots.setdefault(idx, {"id": "", "name": "", "arguments": ""})
                            if tc.get("id"):
                                slot["id"] = str(tc["id"])
                            fn = tc.get("function")
                            if isinstance(fn, dict):
                                if fn.get("name"):
                                    slot["name"] = str(fn["name"])
                                if fn.get("arguments"):
                                    slot["arguments"] += str(fn["arguments"])
        except ProviderError:
            raise
        except httpx.TimeoutException:
            raise ProviderError(f"{self.spec.label} timed out. Try again in a moment.",
                                provider=self.spec.name) from None
        except httpx.HTTPError:
            raise ProviderError(
                f"Couldn't reach {self.spec.label}. Check the internet connection and try again.",
                provider=self.spec.name,
            ) from None

        content: list[dict[str, Any]] = []
        text = "".join(text_parts)
        if text:
            content.append({"type": "text", "text": text})
        for idx in sorted(tool_slots):
            slot = tool_slots[idx]
            try:
                parsed = json.loads(slot["arguments"] or "{}")
            except ValueError:
                parsed = {}
            if not isinstance(parsed, dict):
                parsed = {}
            content.append({
                "type": "tool_use",
                "id": slot["id"] or f"call_{idx}",
                "name": slot["name"],
                "input": parsed,
            })
        has_tools = bool(tool_slots)
        stop_reason = "tool_use" if has_tools else _STOP_MAP.get(finish_reason, finish_reason or "end_turn")
        input_tokens = _int(usage_raw.get("prompt_tokens"))
        output_tokens = _int(usage_raw.get("completion_tokens"))
        raw_usage: dict[str, Any] = {"input_tokens": input_tokens, "output_tokens": output_tokens}
        for key, value in usage_raw.items():
            if key not in raw_usage:
                raw_usage[key] = value
        yield {
            "type": "final",
            "content": content,
            "stop_reason": stop_reason,
            "usage": {"input_tokens": input_tokens, "output_tokens": output_tokens, "raw": raw_usage},
        }


def _int(value: Any) -> int:
    try:
        return max(0, int(value or 0))
    except (TypeError, ValueError):
        return 0
