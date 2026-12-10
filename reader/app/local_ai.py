"""Local AI inference adapters (Ollama native + OpenAI-compatible /v1).

This release runs Ask AI only against a model on your own computer or private LAN. No question,
excerpt, or answer leaves this machine, and cloud endpoints are blocked. A future release will add
OpenRouter so you can choose a cloud model; it will be opt-in, with a clear notice before the first
request, and local models stay the default.

`validate_local_ai_url()` restricts local requests to loopback, private LAN, Tailscale CGNAT
(100.64.0.0/10), and `.local`/`.lan`/`.home`/`.internal`/single-label hostnames, rejecting public
hosts and link-local metadata IPs.
"""
from __future__ import annotations

import ipaddress
import json
import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Literal, Protocol
from urllib.parse import urlsplit, urlunsplit

import httpx

from . import config

DISCOVERY_TIMEOUT = httpx.Timeout(connect=1.5, read=3.0, write=3.0, pool=1.5)
STREAM_TIMEOUT = httpx.Timeout(connect=3.0, read=180.0, write=10.0, pool=3.0)

# Hermetic test suites disable live probing by default so a developer's local Ollama daemon
# on 127.0.0.1:11434 never leaks into test assertions unless a test explicitly opts in.
PROBING_ENABLED = True

_TAILSCALE_CGNAT = ipaddress.ip_network("100.64.0.0/10")
_LOCAL_DNS_SUFFIXES = (".localhost", ".local", ".lan", ".home", ".internal")
_TOOL_CALL_TAG_RE = re.compile(r"<tool_call>\s*(.*?)\s*</tool_call>", re.DOTALL | re.IGNORECASE)
_FENCED_JSON_RE = re.compile(r"```(?:json)?\s*(\{.*?\})\s*```", re.DOTALL | re.IGNORECASE)


class LocalAIUrlError(ValueError):
    """Raised when a configured local AI URL is invalid or points outside the local boundary."""


class LocalAIError(RuntimeError):
    """Sanitized runtime failure from a local AI server."""


class ModelNotFoundError(LocalAIError):
    """Raised when the local runtime reports the requested model is not installed."""


class ContextLengthError(LocalAIError):
    """Raised when the prompt exceeds the model's context window."""


class OutOfMemoryError(LocalAIError):
    """Raised when the local runtime runs out of RAM or VRAM."""


class ToolsUnsupportedError(RuntimeError):
    """Raised when the selected local model rejects tool definitions."""


_PARAM_SIZE_RE = re.compile(r"(\d+(?:\.\d+)?)\s*([bm])\b", re.IGNORECASE)


def _parse_param_billions(param_size: str | None) -> float | None:
    if not param_size:
        return None
    m = _PARAM_SIZE_RE.search(param_size)
    if not m:
        return None
    val = float(m.group(1))
    return val / 1000.0 if m.group(2).lower() == "m" else val


@dataclass(frozen=True)
class ModelProfile:
    """Budget and capability profile tuned for a local model's size and context window."""

    tier: Literal["tiny", "standard"]
    num_ctx: int
    max_tool_rounds: int
    read_chunk_chars: int
    search_hits_per_framework: int
    max_tools: int
    max_history_chars: int
    max_predict: int
    compact_prompt: bool

    def to_dict(self) -> dict:
        return {
            "tier": self.tier,
            "num_ctx": self.num_ctx,
            "max_tool_rounds": self.max_tool_rounds,
            "read_chunk_chars": self.read_chunk_chars,
            "search_hits_per_framework": self.search_hits_per_framework,
            "max_tools": self.max_tools,
            "max_history_chars": self.max_history_chars,
            "max_predict": self.max_predict,
            "compact_prompt": self.compact_prompt,
        }


def profile_for_model(model: ModelInfo | None) -> ModelProfile:
    """Derive a conservative `ModelProfile` from discovered model metadata."""
    if model is None:
        return ModelProfile(
            tier="standard",
            num_ctx=16384,
            max_tool_rounds=4,
            read_chunk_chars=8_000,
            search_hits_per_framework=5,
            max_tools=4,
            max_history_chars=24_000,
            max_predict=2048,
            compact_prompt=False,
        )
    ctx = model.context_length
    params = _parse_param_billions(model.parameter_size)
    is_tiny = (
        (ctx is not None and ctx < 8192)
        or (params is not None and params < 4.0)
        or (model.supports_tools is False and (params is None or params < 7.0))
    )
    if is_tiny:
        num_ctx = max(4096, min(32768, ctx or 4096))
        return ModelProfile(
            tier="tiny",
            num_ctx=num_ctx,
            max_tool_rounds=2,
            read_chunk_chars=4_000,
            search_hits_per_framework=3,
            max_tools=2,
            max_history_chars=10_000,
            max_predict=1024,
            compact_prompt=True,
        )
    num_ctx = max(8192, min(32768, ctx or 16384))
    return ModelProfile(
        tier="standard",
        num_ctx=num_ctx,
        max_tool_rounds=4,
        read_chunk_chars=8_000,
        search_hits_per_framework=5,
        max_tools=4,
        max_history_chars=24_000,
        max_predict=2048,
        compact_prompt=False,
    )


@dataclass
class ModelInfo:
    id: str
    name: str
    provider: str = "ollama"
    size_bytes: int | None = None
    parameter_size: str | None = None
    quantization: str | None = None
    family: str | None = None
    context_length: int | None = None
    supports_tools: bool | None = None
    supports_thinking: bool = False

    def to_dict(self) -> dict:
        out: dict = {
            "id": self.id,
            "name": self.name,
            "provider": self.provider,
        }
        if self.size_bytes is not None:
            out["size_bytes"] = self.size_bytes
        if self.parameter_size:
            out["parameter_size"] = self.parameter_size
        if self.quantization:
            out["quantization"] = self.quantization
        if self.family:
            out["family"] = self.family
        if self.context_length is not None:
            out["context_length"] = self.context_length
        if self.supports_tools is not None:
            out["supports_tools"] = self.supports_tools
        out["supports_thinking"] = self.supports_thinking
        out["profile"] = profile_for_model(self).to_dict()
        return out


@dataclass
class ToolCall:
    id: str
    name: str
    arguments: dict = field(default_factory=dict)


@dataclass
class TurnResult:
    text: str
    tool_calls: list[ToolCall] = field(default_factory=list)
    stop_reason: str = "end_turn"
    usage: dict = field(default_factory=lambda: {"input_tokens": 0, "output_tokens": 0})


@dataclass
class ProviderStatus:
    configured: bool
    reachable: bool
    provider: str
    base_url: str
    models: list[ModelInfo] = field(default_factory=list)
    default: str | None = None
    error: str | None = None
    hint: str | None = None
    kind: Literal["local", "cloud"] = "local"
    privacy: Literal["on-device", "cloud"] = "on-device"


class ChatProvider(Protocol):
    """Adapter seam between chat orchestration and an inference backend."""

    async def probe(self) -> ProviderStatus: ...

    async def stream_turn(
        self,
        messages: list[dict],
        system_text: str,
        model_id: str,
        tools: list[dict],
        on_delta: Callable[[str], Awaitable[None]],
        model_info: ModelInfo | None = None,
        *,
        on_thinking: Callable[[str], Awaitable[None]] | None = None,
        thinking: bool = False,
    ) -> TurnResult: ...


def validate_local_ai_url(raw_url: str) -> str:
    """Ensure `raw_url` is an http/https loopback or private LAN inference endpoint."""
    raw = (raw_url or "").strip()
    if not raw:
        raise LocalAIUrlError("Local AI URL cannot be empty.")
    parts = urlsplit(raw)
    if parts.scheme.lower() not in ("http", "https"):
        raise LocalAIUrlError("Local AI URL must use http:// or https://.")
    if parts.username or parts.password:
        raise LocalAIUrlError("Local AI URL cannot embed credentials; use LOCAL_AI_API_KEY instead.")
    if parts.query or parts.fragment:
        raise LocalAIUrlError("Local AI URL cannot contain a query string or fragment.")
    try:
        port = parts.port
    except ValueError as exc:
        raise LocalAIUrlError("Local AI URL has an invalid port.") from exc
    if port is not None and not (1 <= port <= 65535):
        raise LocalAIUrlError("Local AI URL port must be between 1 and 65535.")

    host = (parts.hostname or "").strip().lower().rstrip(".")
    if not host:
        raise LocalAIUrlError("Local AI URL must include a hostname or IP address.")

    if not _is_allowed_local_host(host):
        raise LocalAIUrlError(
            f"Host {host!r} is not allowed: only loopback, private LAN, or .local inference hosts are permitted."
        )

    path = parts.path.rstrip("/")
    netloc = parts.netloc
    return urlunsplit((parts.scheme.lower(), netloc, path, "", ""))


def _is_allowed_local_host(host: str) -> bool:
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        if host in ("localhost", "host.docker.internal"):
            return True
        if host.endswith(_LOCAL_DNS_SUFFIXES):
            return True
        # Single-label intranet hostnames (e.g. "ollama", "gpu-box")
        return "." not in host and len(host) > 0

    # Check link-local/multicast/unspecified BEFORE is_private (169.254.0.0/16 is both in Python 3.12).
    if ip.is_link_local or ip.is_multicast or ip.is_unspecified:
        return False
    if ip.is_loopback or ip.is_private:
        return True
    if isinstance(ip, ipaddress.IPv4Address) and ip in _TAILSCALE_CGNAT:
        return True
    return False


def make_async_client(timeout: httpx.Timeout) -> httpx.AsyncClient:
    """Build the httpx AsyncClient (patched in unit tests via httpx.MockTransport)."""
    headers: dict[str, str] = {}
    key = config.local_ai_api_key()
    if key:
        headers["Authorization"] = f"Bearer {key}"
    return httpx.AsyncClient(timeout=timeout, headers=headers, follow_redirects=False)


def _classify_local_error(status: int, detail: str = "") -> LocalAIError:
    low = (detail or "").lower()
    if any(k in low for k in ("context length", "context window", "too many tokens", "exceeds the context", "maximum context", "num_ctx")):
        return ContextLengthError(
            "The conversation or open provision exceeded this model's context window. Start a new chat or choose a model with a larger context."
        )
    if ("out of memory" in low or "oom" in low or "vram" in low
            or ("memory" in low and any(k in low for k in ("not enough", "requires more", "insufficient", "allocate")))):
        return OutOfMemoryError(
            "The local AI server ran out of memory (RAM/VRAM) for this model. Try a smaller or more quantized model."
        )
    if (status == 404 and ("model" in low or "not found" in low)) or ("model" in low and "not found" in low):
        return ModelNotFoundError(
            detail[:200] if detail else "The selected model was not found on the local AI server. Refresh models and pick one."
        )
    return LocalAIError(_friendly_http_error(status, detail))


def _friendly_http_error(status: int, detail: str = "") -> str:
    if status == 401:
        return "Local AI server rejected authentication. Check LOCAL_AI_API_KEY in Settings."
    if status == 403:
        return "Local AI server refused the request (403 Forbidden)."
    if status == 404:
        return detail or "Requested model or endpoint was not found on the local AI server (404)."
    if status == 429:
        return "Local AI server is busy or rate-limited (429). Wait a moment and retry."
    if detail:
        return f"Local AI server error ({status}): {detail[:200]}"
    return f"Local AI server returned HTTP {status}."


def friendly_local_error(exc: Exception) -> str:
    if isinstance(exc, LocalAIUrlError):
        return str(exc)
    if isinstance(exc, LocalAIError):
        return str(exc)
    if isinstance(exc, httpx.ConnectError):
        return f"Couldn't connect to the local AI server at {config.local_ai_url()}. Is Ollama or your local runtime running?"
    if isinstance(exc, httpx.TimeoutException):
        return "Local AI server timed out while loading or generating a response. Retry once the model finishes loading."
    if isinstance(exc, (httpx.RemoteProtocolError, httpx.ReadError)):
        return "Local AI server closed the connection unexpectedly. Check that your local runtime is still running."
    if isinstance(exc, httpx.HTTPError):
        return f"Local AI request failed ({type(exc).__name__})."
    return f"Unexpected local AI error: {type(exc).__name__}"


def _extract_error_message(body: bytes) -> str:
    text = body.decode("utf-8", errors="replace").strip()
    if not text:
        return ""
    try:
        parsed = json.loads(text)
    except ValueError:
        return text[:200]
    if isinstance(parsed, dict):
        err = parsed.get("error")
        if isinstance(err, dict):
            return str(err.get("message") or "")[:200]
        if isinstance(err, str):
            return err[:200]
        if parsed.get("message"):
            return str(parsed["message"])[:200]
    return text[:200]


def _is_tools_unsupported(status: int, message: str) -> bool:
    if status not in (400, 422):
        return False
    low = message.lower()
    return "tool" in low or "function" in low


def _parse_arguments(raw) -> dict:
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str):
        try:
            parsed = json.loads(raw)
            return parsed if isinstance(parsed, dict) else {}
        except ValueError:
            return {}
    return {}


def _coerce_tool_call(obj: object, allowed_names: frozenset[str], idx: int) -> ToolCall | None:
    if not isinstance(obj, dict):
        return None
    if "function" in obj and isinstance(obj["function"], dict):
        obj = obj["function"]
    name = str(obj.get("name") or "").strip()
    if not name or (allowed_names and name not in allowed_names):
        return None
    raw_args = obj.get("arguments")
    if raw_args is None:
        raw_args = obj.get("parameters")
    args = _parse_arguments(raw_args)
    return ToolCall(id=f"inline_{idx}", name=name, arguments=args)


def extract_inline_tool_calls(text: str, allowed_names: frozenset[str]) -> tuple[list[ToolCall], str]:
    """Extract `<tool_call>{...}</tool_call>` or standalone JSON tool objects from model text.

    Returns `(calls, cleaned_text)` with the tool JSON blocks stripped.
    """
    calls: list[ToolCall] = []
    cleaned = text

    def _replace_tag(m: re.Match) -> str:
        payload = m.group(1).strip()
        try:
            parsed = json.loads(payload)
        except ValueError:
            return m.group(0)
        items = parsed if isinstance(parsed, list) else [parsed]
        matched = False
        for item in items:
            tc = _coerce_tool_call(item, allowed_names, len(calls) + 1)
            if tc:
                calls.append(tc)
                matched = True
        return "" if matched else m.group(0)

    cleaned = _TOOL_CALL_TAG_RE.sub(_replace_tag, cleaned)
    if calls:
        return calls, cleaned.strip()

    # Check fenced JSON blocks next
    def _replace_fence(m: re.Match) -> str:
        try:
            parsed = json.loads(m.group(1))
        except ValueError:
            return m.group(0)
        tc = _coerce_tool_call(parsed, allowed_names, len(calls) + 1)
        if tc:
            calls.append(tc)
            return ""
        return m.group(0)

    cleaned = _FENCED_JSON_RE.sub(_replace_fence, cleaned)
    if calls:
        return calls, cleaned.strip()

    # Finally check if the entire trimmed response is a raw JSON tool call object
    stripped = text.strip()
    if stripped.startswith("{") and stripped.endswith("}"):
        try:
            parsed = json.loads(stripped)
        except ValueError:
            parsed = None
        tc = _coerce_tool_call(parsed, allowed_names, 1)
        if tc:
            return [tc], ""

    return [], text


class _InlineHoldbackFilter:
    """Buffers trailing text if a `<tool_call` tag or standalone `{` JSON block begins."""

    def __init__(self) -> None:
        self.full_text = ""
        self._flushed_len = 0
        self._buffering = False

    def feed(self, delta: str) -> str:
        if not delta:
            return ""
        self.full_text += delta
        if self._buffering:
            return ""
        # Hold back if the message starts like a raw JSON object or enters <tool_call
        if self._flushed_len == 0 and self.full_text.lstrip().startswith(("{", "```")):
            self._buffering = True
            return ""
        idx = self.full_text.lower().find("<tool_call", max(0, self._flushed_len - 10))
        if idx != -1:
            emit = self.full_text[self._flushed_len:idx]
            self._flushed_len = idx
            self._buffering = True
            return emit
        # Keep up to 9 chars in case "<tool_call" spans chunks
        safe_end = max(self._flushed_len, len(self.full_text) - 9)
        emit = self.full_text[self._flushed_len:safe_end]
        self._flushed_len = safe_end
        return emit

    def flush_remainder(self) -> str:
        emit = self.full_text[self._flushed_len:]
        self._flushed_len = len(self.full_text)
        return emit


def _to_openai_tools(tools: list[dict]) -> list[dict]:
    return [
        {
            "type": "function",
            "function": {
                "name": t["name"],
                "description": t.get("description", ""),
                "parameters": t.get("input_schema", {"type": "object", "properties": {}}),
            },
        }
        for t in tools
    ]


def _format_model_display(mid: str, param_size: str | None, quant: str | None) -> str:
    bits = [b for b in (param_size, quant) if b]
    return f"{mid} ({' · '.join(bits)})" if bits else mid


def _ollama_messages(messages: list[dict], system_text: str) -> list[dict]:
    out = [{"role": "system", "content": system_text}]
    for m in messages:
        role = m.get("role")
        if role == "user":
            content = m.get("content")
            if isinstance(content, list):
                for item in content:
                    if isinstance(item, dict) and item.get("type") == "tool_result":
                        out.append({
                            "role": "tool",
                            "tool_name": str(item.get("name") or ""),
                            "content": str(item.get("content") or ""),
                        })
            elif content:
                out.append({"role": "user", "content": str(content)})
        elif role == "assistant":
            tcs = m.get("tool_calls") or []
            entry: dict = {"role": "assistant", "content": str(m.get("content") or "")}
            if tcs:
                entry["tool_calls"] = [
                    {"function": {"name": tc.name, "arguments": tc.arguments}}
                    for tc in tcs
                ]
            out.append(entry)
    return out


def _openai_messages(messages: list[dict], system_text: str) -> list[dict]:
    out: list[dict] = [{"role": "system", "content": system_text}]
    for m in messages:
        role = m.get("role")
        if role == "user":
            content = m.get("content")
            if isinstance(content, list):
                for item in content:
                    if isinstance(item, dict) and item.get("type") == "tool_result":
                        out.append({
                            "role": "tool",
                            "tool_call_id": str(item.get("tool_use_id") or ""),
                            "content": str(item.get("content") or ""),
                        })
            elif content:
                out.append({"role": "user", "content": str(content)})
        elif role == "assistant":
            tcs = m.get("tool_calls") or []
            text = str(m.get("content") or "")
            entry: dict = {"role": "assistant", "content": (text or None) if tcs else text}
            if tcs:
                entry["tool_calls"] = [
                    {
                        "id": tc.id,
                        "type": "function",
                        "function": {"name": tc.name, "arguments": json.dumps(tc.arguments)},
                    }
                    for tc in tcs
                ]
            out.append(entry)
    return out


class OllamaAdapter:
    """Native Ollama REST/NDJSON adapter (`/api/tags`, `/api/chat`)."""

    provider_name = "ollama"

    def __init__(self, base_url: str) -> None:
        self.root = base_url[:-3] if base_url.endswith("/v1") else base_url

    async def list_models(self) -> list[ModelInfo]:
        async with make_async_client(DISCOVERY_TIMEOUT) as client:
            res = await client.get(f"{self.root}/api/tags")
            if res.status_code != 200:
                raise LocalAIError(_friendly_http_error(res.status_code, _extract_error_message(res.content)))
            payload = res.json()
        models: list[ModelInfo] = []
        for raw in payload.get("models") or []:
            mid = str(raw.get("model") or raw.get("name") or "").strip()
            if not mid:
                continue
            details = raw.get("details") or {}
            param_size = details.get("parameter_size") or None
            quant = details.get("quantization_level") or None
            caps = raw.get("capabilities")
            supports_tools = ("tools" in caps) if isinstance(caps, list) else None
            supports_thinking = isinstance(caps, list) and ("thinking" in caps)
            models.append(ModelInfo(
                id=mid,
                name=_format_model_display(mid, param_size, quant),
                provider="ollama",
                size_bytes=raw.get("size"),
                parameter_size=param_size,
                quantization=quant,
                family=details.get("family") or None,
                context_length=details.get("context_length"),
                supports_tools=supports_tools,
                supports_thinking=supports_thinking,
            ))
        return models

    async def stream_turn(
        self,
        messages: list[dict],
        system_text: str,
        model_id: str,
        tools: list[dict],
        on_delta: Callable[[str], Awaitable[None]],
        model_info: ModelInfo | None = None,
        *,
        on_thinking: Callable[[str], Awaitable[None]] | None = None,
        thinking: bool = False,
    ) -> TurnResult:
        profile = profile_for_model(model_info)
        body: dict = {
            "model": model_id,
            "messages": _ollama_messages(messages, system_text),
            "stream": True,
            "options": {
                "num_ctx": profile.num_ctx,
                "temperature": 0.2,
                "top_p": 0.9,
                "num_predict": profile.max_predict,
            },
        }
        if tools:
            body["tools"] = _to_openai_tools(tools)
        if model_info and model_info.supports_thinking:
            body["think"] = bool(thinking)

        holdback = _InlineHoldbackFilter()
        structured_calls: list[ToolCall] = []
        stop_reason = "end_turn"
        usage = {"input_tokens": 0, "output_tokens": 0}
        allowed = frozenset(t["name"] for t in tools)

        async with make_async_client(STREAM_TIMEOUT) as client:
            async with client.stream("POST", f"{self.root}/api/chat", json=body) as res:
                if res.status_code != 200:
                    raw_err = await res.aread()
                    msg = _extract_error_message(raw_err)
                    if tools and _is_tools_unsupported(res.status_code, msg):
                        raise ToolsUnsupportedError(msg)
                    raise _classify_local_error(res.status_code, msg)

                async for line in res.aiter_lines():
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        chunk = json.loads(line)
                    except ValueError:
                        continue
                    if chunk.get("error"):
                        err_txt = str(chunk["error"])
                        if tools and "tool" in err_txt.lower():
                            raise ToolsUnsupportedError(err_txt)
                        raise _classify_local_error(500, err_txt)

                    msg = chunk.get("message") or {}
                    think_piece = msg.get("thinking")
                    if thinking and on_thinking is not None and isinstance(think_piece, str) and think_piece:
                        await on_thinking(think_piece)
                    for tc in msg.get("tool_calls") or []:
                        fn = tc.get("function") or {}
                        tname = str(fn.get("name") or "").strip()
                        if tname:
                            structured_calls.append(ToolCall(
                                id=str(tc.get("id") or f"call_{len(structured_calls) + 1}"),
                                name=tname,
                                arguments=_parse_arguments(fn.get("arguments")),
                            ))
                    piece = msg.get("content") or ""
                    if piece:
                        emitted = holdback.feed(piece)
                        if emitted:
                            await on_delta(emitted)

                    if chunk.get("done"):
                        usage = {
                            "input_tokens": int(chunk.get("prompt_eval_count") or 0),
                            "output_tokens": int(chunk.get("eval_count") or 0),
                        }
                        if chunk.get("done_reason") == "length":
                            stop_reason = "max_tokens"
                        break

        if structured_calls:
            # Flush any trailing non-tag buffer cleanly without re-emitting tool JSON
            rem = holdback.flush_remainder()
            if rem and not rem.lstrip().startswith(("<tool_call", "{", "```")):
                await on_delta(rem)
            return TurnResult(text=holdback.full_text, tool_calls=structured_calls, stop_reason="tool_use", usage=usage)

        inline_calls, cleaned = extract_inline_tool_calls(holdback.full_text, allowed) if allowed else ([], holdback.full_text)
        if inline_calls:
            # Emit only prose that wasn't already streamed and isn't part of the stripped tag
            return TurnResult(text=cleaned, tool_calls=inline_calls, stop_reason="tool_use", usage=usage)

        rem = holdback.flush_remainder()
        if rem:
            await on_delta(rem)
        return TurnResult(text=holdback.full_text, tool_calls=[], stop_reason=stop_reason, usage=usage)


class OpenAICompatAdapter:
    """OpenAI-compatible `/v1` adapter (`/v1/models`, `/v1/chat/completions`)."""

    provider_name = "openai"

    def __init__(self, base_url: str) -> None:
        self.v1 = base_url if base_url.endswith("/v1") else f"{base_url}/v1"

    async def list_models(self) -> list[ModelInfo]:
        async with make_async_client(DISCOVERY_TIMEOUT) as client:
            res = await client.get(f"{self.v1}/models")
            if res.status_code != 200:
                raise LocalAIError(_friendly_http_error(res.status_code, _extract_error_message(res.content)))
            payload = res.json()
        models: list[ModelInfo] = []
        for raw in payload.get("data") or []:
            mid = str(raw.get("id") or "").strip()
            if not mid:
                continue
            models.append(ModelInfo(id=mid, name=mid, provider="openai", supports_tools=None))
        return models

    async def stream_turn(
        self,
        messages: list[dict],
        system_text: str,
        model_id: str,
        tools: list[dict],
        on_delta: Callable[[str], Awaitable[None]],
        model_info: ModelInfo | None = None,
        *,
        on_thinking: Callable[[str], Awaitable[None]] | None = None,
        thinking: bool = False,
    ) -> TurnResult:
        profile = profile_for_model(model_info)
        body: dict = {
            "model": model_id,
            "messages": _openai_messages(messages, system_text),
            "stream": True,
            "temperature": 0.2,
            "top_p": 0.9,
            "max_tokens": profile.max_predict,
        }
        if tools:
            body["tools"] = _to_openai_tools(tools)

        holdback = _InlineHoldbackFilter()
        tc_acc: dict[int, dict] = {}
        stop_reason = "end_turn"
        usage = {"input_tokens": 0, "output_tokens": 0}
        allowed = frozenset(t["name"] for t in tools)

        async with make_async_client(STREAM_TIMEOUT) as client:
            async with client.stream("POST", f"{self.v1}/chat/completions", json=body) as res:
                if res.status_code != 200:
                    raw_err = await res.aread()
                    msg = _extract_error_message(raw_err)
                    if tools and _is_tools_unsupported(res.status_code, msg):
                        raise ToolsUnsupportedError(msg)
                    raise _classify_local_error(res.status_code, msg)

                async for line in res.aiter_lines():
                    line = line.strip()
                    if not line.startswith("data:"):
                        continue
                    data_str = line[5:].strip()
                    if data_str == "[DONE]":
                        break
                    try:
                        chunk = json.loads(data_str)
                    except ValueError:
                        continue
                    if chunk.get("error"):
                        err = chunk["error"]
                        err_txt = str(err.get("message") or err) if isinstance(err, dict) else str(err)
                        if tools and "tool" in err_txt.lower():
                            raise ToolsUnsupportedError(err_txt)
                        raise _classify_local_error(500, err_txt)
                    if isinstance(chunk.get("usage"), dict):
                        u = chunk["usage"]
                        usage = {
                            "input_tokens": int(u.get("prompt_tokens") or 0),
                            "output_tokens": int(u.get("completion_tokens") or 0),
                        }
                    choices = chunk.get("choices") or []
                    if not choices:
                        continue
                    ch = choices[0]
                    if ch.get("finish_reason") == "length":
                        stop_reason = "max_tokens"
                    delta = ch.get("delta") or {}
                    if thinking and on_thinking is not None:
                        reasoning = delta.get("reasoning_content")
                        if not isinstance(reasoning, str):
                            reasoning = delta.get("reasoning")
                        if isinstance(reasoning, str) and reasoning:
                            await on_thinking(reasoning)
                    piece = delta.get("content") or ""
                    if piece:
                        emitted = holdback.feed(piece)
                        if emitted:
                            await on_delta(emitted)
                    for tc_delta in delta.get("tool_calls") or []:
                        idx = int(tc_delta.get("index") or 0)
                        slot = tc_acc.setdefault(idx, {"id": "", "name": "", "args": ""})
                        if tc_delta.get("id"):
                            slot["id"] = str(tc_delta["id"])
                        fn = tc_delta.get("function") or {}
                        if fn.get("name"):
                            slot["name"] += str(fn["name"])
                        if fn.get("arguments"):
                            slot["args"] += str(fn["arguments"])

        structured_calls = [
            ToolCall(
                id=slot["id"] or f"call_{idx + 1}",
                name=slot["name"].strip(),
                arguments=_parse_arguments(slot["args"]),
            )
            for idx, slot in sorted(tc_acc.items())
            if slot["name"].strip()
        ]
        if structured_calls:
            rem = holdback.flush_remainder()
            if rem and not rem.lstrip().startswith(("<tool_call", "{", "```")):
                await on_delta(rem)
            return TurnResult(text=holdback.full_text, tool_calls=structured_calls, stop_reason="tool_use", usage=usage)

        inline_calls, cleaned = extract_inline_tool_calls(holdback.full_text, allowed) if allowed else ([], holdback.full_text)
        if inline_calls:
            return TurnResult(text=cleaned, tool_calls=inline_calls, stop_reason="tool_use", usage=usage)

        rem = holdback.flush_remainder()
        if rem:
            await on_delta(rem)
        return TurnResult(text=holdback.full_text, tool_calls=[], stop_reason=stop_reason, usage=usage)


class AutoLocalProvider:
    """Selects Ollama native or OpenAI-compatible /v1 runtime for the configured local endpoint."""

    def __init__(self, base_url: str | None = None, mode: str | None = None) -> None:
        self._raw_url = base_url if base_url is not None else config.local_ai_url()
        self._mode = (mode if mode is not None else config.local_ai_provider()).lower()
        self._active_adapter: OllamaAdapter | OpenAICompatAdapter | None = None

    def _validated_url(self) -> str:
        return validate_local_ai_url(self._raw_url)

    def _adapter_order(self, base_url: str) -> list[OllamaAdapter | OpenAICompatAdapter]:
        if self._mode == "ollama":
            return [OllamaAdapter(base_url)]
        if self._mode == "openai":
            return [OpenAICompatAdapter(base_url)]
        if base_url.endswith("/v1"):
            return [OpenAICompatAdapter(base_url), OllamaAdapter(base_url)]
        return [OllamaAdapter(base_url), OpenAICompatAdapter(base_url)]

    async def probe(self) -> ProviderStatus:
        try:
            base_url = self._validated_url()
        except LocalAIUrlError as exc:
            return ProviderStatus(
                configured=False,
                reachable=False,
                provider=self._mode,
                base_url=self._raw_url,
                error=str(exc),
                hint="Use a loopback or private LAN address such as http://127.0.0.1:11434.",
            )

        if not PROBING_ENABLED:
            return ProviderStatus(
                configured=False,
                reachable=False,
                provider=self._mode,
                base_url=base_url,
                hint="Start Ollama ('ollama serve') or configure a local /v1 server in Settings.",
            )

        adapters = self._adapter_order(base_url)
        last_error: Exception | None = None
        for idx, adapter in enumerate(adapters):
            try:
                models = await adapter.list_models()
                self._active_adapter = adapter
                if not models:
                    return ProviderStatus(
                        configured=False,
                        reachable=True,
                        provider=adapter.provider_name,
                        base_url=base_url,
                        models=[],
                        default=None,
                        error="Connected to local AI server, but no models are installed.",
                        hint="Pull a model first (for example: ollama pull gemma4:e4b-it-qat) and click Refresh.",
                    )
                return ProviderStatus(
                    configured=True,
                    reachable=True,
                    provider=adapter.provider_name,
                    base_url=base_url,
                    models=models,
                    default=pick_default_model(models),
                )
            except LocalAIError as exc:
                last_error = exc
                # Auto mode falls back to the second protocol only on 404/405 endpoint mismatch.
                if idx + 1 < len(adapters) and ("404" in str(exc) or "405" in str(exc)):
                    continue
                return ProviderStatus(
                    configured=False,
                    reachable=True,
                    provider=adapter.provider_name,
                    base_url=base_url,
                    error=str(exc),
                    hint="Verify the runtime type (Ollama vs OpenAI /v1) and optional API key in Settings.",
                )
            except httpx.HTTPError as exc:
                last_error = exc
                break

        return ProviderStatus(
            configured=False,
            reachable=False,
            provider=adapters[0].provider_name,
            base_url=base_url,
            error=friendly_local_error(last_error) if last_error else f"No local AI server responded at {base_url}.",
            hint="Start Ollama ('ollama serve') or point LOCAL_AI_URL at a running local /v1 runtime.",
        )

    async def stream_turn(
        self,
        messages: list[dict],
        system_text: str,
        model_id: str,
        tools: list[dict],
        on_delta: Callable[[str], Awaitable[None]],
        model_info: ModelInfo | None = None,
        *,
        on_thinking: Callable[[str], Awaitable[None]] | None = None,
        thinking: bool = False,
    ) -> TurnResult:
        base_url = self._validated_url()
        adapter = self._active_adapter
        if adapter is None:
            if model_info and model_info.provider == "openai":
                adapter = OpenAICompatAdapter(base_url)
            else:
                adapter = self._adapter_order(base_url)[0]
        return await adapter.stream_turn(
            messages=messages,
            system_text=system_text,
            model_id=model_id,
            tools=tools,
            on_delta=on_delta,
            model_info=model_info,
            on_thinking=on_thinking,
            thinking=thinking,
        )


def pick_default_model(models: list[ModelInfo]) -> str | None:
    if not models:
        return None
    preferred = config.local_ai_model()
    ids = [m.id for m in models]
    if preferred and preferred in ids:
        return preferred
    for m in models:
        if m.supports_tools is True:
            return m.id
    for m in models:
        if m.supports_tools is not False:
            return m.id
    return models[0].id
