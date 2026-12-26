"""Campaign 021 — multi-provider assistant adapters, capability-gated models and BYOK.

Hermetic: no test touches the network. OpenAI-compatible adapters are driven through
`httpx.MockTransport`; the Anthropic adapter through an injected fake client; account keys
and metering against a temp `DATA_DIR`.
"""
from __future__ import annotations

import asyncio
import json
import shutil
import tempfile
from pathlib import Path
from typing import Any
from unittest import mock

import httpx
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient

from app import accounts, chat, config, library, llm, store
from app.llm import keys as llm_keys
from app.llm import models as llm_models
from app.llm.anthropic_adapter import AnthropicAdapter
from app.llm.openai_compat import OpenAICompatAdapter, build_payload, to_openai_messages, to_openai_tools
from app.main import app
from tests import fake_titles
from tests.base import HermeticTestCase
from tests.test_hosted import PASSWORD, HostedCase

OLLAMA_KEY = "ollama-secret-key-1234"
OPENROUTER_KEY = "sk-or-v1-secret-key-5678"
FERN = Fernet.generate_key().decode()


def _run(coro: Any) -> Any:
    return asyncio.run(coro)


def _sse(chunks: list[dict[str, Any]]) -> bytes:
    parts: list[str] = []
    for chunk in chunks:
        parts.append(f"data: {json.dumps(chunk)}\n\n")
    parts.append("data: [DONE]\n\n")
    return "".join(parts).encode("utf-8")


def _text_chunks(parts: list[str], *, finish: str = "stop", usage: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    chunks: list[dict[str, Any]] = [{"choices": [{"delta": {"content": p}}]} for p in parts]
    last: dict[str, Any] = {"choices": [{"delta": {}, "finish_reason": finish}]}
    if usage is not None:
        last["usage"] = usage
    chunks.append(last)
    return chunks


async def _collect(adapter: Any, **kwargs: Any) -> tuple[list[str], dict[str, Any] | None]:
    texts: list[str] = []
    final: dict[str, Any] | None = None
    async for ev in adapter.stream_turn(**kwargs):
        if ev["type"] == "text":
            texts.append(ev["text"])
        elif ev["type"] == "final":
            final = ev
    return texts, final


class OpenAICompatTests(HermeticTestCase):
    def test_base_urls_are_a_fixed_allowlist(self):
        self.assertEqual(llm.base_url_for("ollama"), "https://ollama.com/v1")
        self.assertEqual(llm.base_url_for("openrouter"), "https://openrouter.ai/api/v1")
        self.assertEqual(llm.base_url_for("anthropic"), "https://api.anthropic.com")
        with self.assertRaises(llm.UnknownProviderError):
            llm.base_url_for("custom-provider")
        with self.assertRaises(TypeError):
            llm.get_adapter("ollama", api_key="k", base_url="https://evil.example/v1")  # type: ignore[call-arg]
        adapter = llm.get_adapter("openrouter", api_key="k")
        self.assertEqual(adapter.spec.base_url, "https://openrouter.ai/api/v1")

    def test_tool_and_message_translation(self):
        messages = [
            {"role": "user", "content": "What changed in 29 CFR 1910?"},
            {"role": "assistant", "content": [
                {"type": "text", "text": "Let me look."},
                {"type": "tool_use", "id": "call_1", "name": "search_regulations", "input": {"query": "respirator", "title": 29}},
            ]},
            {"role": "user", "content": [
                {"type": "tool_result", "tool_use_id": "call_1", "content": "result text"},
            ]},
        ]
        converted = to_openai_messages([{"type": "text", "text": "SYSTEM"}], messages)
        self.assertEqual(converted[0], {"role": "system", "content": "SYSTEM"})
        self.assertEqual(converted[1], {"role": "user", "content": "What changed in 29 CFR 1910?"})
        assistant = converted[2]
        self.assertEqual(assistant["role"], "assistant")
        self.assertEqual(assistant["content"], "Let me look.")
        self.assertEqual(assistant["tool_calls"][0]["id"], "call_1")
        self.assertEqual(assistant["tool_calls"][0]["function"]["name"], "search_regulations")
        self.assertEqual(json.loads(assistant["tool_calls"][0]["function"]["arguments"]), {"query": "respirator", "title": 29})
        self.assertEqual(converted[3], {"role": "tool", "tool_call_id": "call_1", "content": "result text"})
        tools = to_openai_tools([{"name": "read_section", "description": "Read", "input_schema": {"type": "object", "properties": {}}}])
        self.assertEqual(tools[0]["type"], "function")
        self.assertEqual(tools[0]["function"]["name"], "read_section")
        self.assertEqual(tools[0]["function"]["parameters"], {"type": "object", "properties": {}})
        payload = build_payload("openrouter", "m", "S", messages, [])
        self.assertTrue(payload["stream"])
        self.assertEqual(payload["stream_options"], {"include_usage": True})
        self.assertNotIn("stream_options", build_payload("ollama", "m", "S", messages, []))
        self.assertNotIn("tools", build_payload("ollama", "m", "S", messages, []))

    def test_ollama_cloud_streams_text_with_usage(self):
        seen: list[httpx.Request] = []

        def handler(request: httpx.Request) -> httpx.Response:
            seen.append(request)
            return httpx.Response(200, headers={"content-type": "text/event-stream"},
                                  content=_sse(_text_chunks(["Hello", " world"], usage={"prompt_tokens": 21, "completion_tokens": 5})))

        adapter = llm.get_adapter("ollama", api_key=OLLAMA_KEY, transport=httpx.MockTransport(handler))
        self.assertIsInstance(adapter, OpenAICompatAdapter)
        texts, final = _run(_collect(adapter, model="gpt-oss:120b", system=[{"type": "text", "text": "SYS"}],
                                          messages=[{"role": "user", "content": "Hi"}], tools=chat.TOOLS))
        self.assertEqual(texts, ["Hello", " world"])
        assert final is not None
        self.assertEqual(final["content"], [{"type": "text", "text": "Hello world"}])
        self.assertEqual(final["stop_reason"], "end_turn")
        self.assertEqual((final["usage"]["input_tokens"], final["usage"]["output_tokens"]), (21, 5))
        self.assertEqual(str(seen[0].url), "https://ollama.com/v1/chat/completions")
        self.assertEqual(seen[0].headers["authorization"], f"Bearer {OLLAMA_KEY}")
        body = json.loads(seen[0].content)
        self.assertEqual(body["model"], "gpt-oss:120b")
        self.assertEqual(body["messages"][0], {"role": "system", "content": "SYS"})
        self.assertNotIn("stream_options", body)
        self.assertEqual(len(body["tools"]), len(chat.TOOLS))
        self.assertIn("search_federal", [t["function"]["name"] for t in body["tools"]])

    def test_openrouter_streams_tool_calls_and_usage(self):
        chunks = [
            {"choices": [{"delta": {"content": "Checking."}}]},
            {"choices": [{"delta": {"tool_calls": [{"index": 0, "id": "call_1", "type": "function",
                                                     "function": {"name": "search_regulations", "arguments": "{\"qu"}}]}}]},
            {"choices": [{"delta": {"tool_calls": [{"index": 0, "function": {"arguments": "ery\": \"respirator\", \"title\": 29}"}}]}}]},
            {"choices": [{"delta": {}, "finish_reason": "tool_calls"}],
             "usage": {"prompt_tokens": 120, "completion_tokens": 18, "total_tokens": 138}},
        ]
        seen: list[httpx.Request] = []

        def handler(request: httpx.Request) -> httpx.Response:
            seen.append(request)
            return httpx.Response(200, content=_sse(chunks))

        adapter = llm.get_adapter("openrouter", api_key=OPENROUTER_KEY, transport=httpx.MockTransport(handler))
        texts, final = _run(_collect(adapter, model="anthropic/claude-sonnet",
                                          system="SYS", messages=[{"role": "user", "content": "Hi"}], tools=chat.TOOLS))
        self.assertEqual(texts, ["Checking."])
        assert final is not None
        self.assertEqual(final["stop_reason"], "tool_use")
        self.assertEqual(final["usage"]["input_tokens"], 120)
        self.assertEqual(final["usage"]["output_tokens"], 18)
        tool_blocks = [b for b in final["content"] if b["type"] == "tool_use"]
        self.assertEqual(tool_blocks, [{"type": "tool_use", "id": "call_1", "name": "search_regulations",
                                        "input": {"query": "respirator", "title": 29}}])
        self.assertEqual(str(seen[0].url), "https://openrouter.ai/api/v1/chat/completions")
        self.assertEqual(seen[0].headers["authorization"], f"Bearer {OPENROUTER_KEY}")
        body = json.loads(seen[0].content)
        self.assertEqual(body["stream_options"], {"include_usage": True})

    def test_errors_are_scrubbed_and_never_echo_keys_or_bodies(self):
        def handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(401, json={"error": {"message": f"bad key {OPENROUTER_KEY} at https://openrouter.ai"}})

        adapter = llm.get_adapter("openrouter", api_key=OPENROUTER_KEY, transport=httpx.MockTransport(handler))
        with self.assertRaises(llm.ProviderError) as ctx:
            _run(_collect(adapter, model="m", system="S", messages=[{"role": "user", "content": "hi"}]))
        message = str(ctx.exception)
        self.assertIn("HTTP 401", message)
        self.assertNotIn(OPENROUTER_KEY, message)
        self.assertNotIn("bad key", message)
        self.assertIsNone(ctx.exception.__cause__)
        friendly = llm.friendly_error(ctx.exception)
        self.assertNotIn(OPENROUTER_KEY, friendly)

        def boom(request: httpx.Request) -> httpx.Response:
            raise httpx.ConnectError(f"connect failed for {OLLAMA_KEY}")

        adapter = llm.get_adapter("ollama", api_key=OLLAMA_KEY, transport=httpx.MockTransport(boom))
        with self.assertRaises(llm.ProviderError) as ctx:
            _run(_collect(adapter, model="m", system="S", messages=[{"role": "user", "content": "hi"}]))
        message = str(ctx.exception)
        self.assertIn("Couldn't reach Ollama Cloud", message)
        self.assertNotIn(OLLAMA_KEY, message)
        self.assertIsNone(ctx.exception.__cause__)

        def slow(request: httpx.Request) -> httpx.Response:
            raise httpx.ReadTimeout("read timed out")

        adapter = llm.get_adapter("ollama", api_key=OLLAMA_KEY, transport=httpx.MockTransport(slow))
        with self.assertRaises(llm.ProviderError) as ctx:
            _run(_collect(adapter, model="m", system="S", messages=[{"role": "user", "content": "hi"}]))
        self.assertIn("timed out", str(ctx.exception))

    def test_missing_key_and_model_are_rejected_locally(self):
        adapter = llm.get_adapter("ollama", api_key="")
        with self.assertRaises(llm.ProviderError) as ctx:
            _run(_collect(adapter, model="m", system="S", messages=[{"role": "user", "content": "hi"}]))
        self.assertIn("API key is not configured", str(ctx.exception))
        adapter = llm.get_adapter("ollama", api_key="k")
        with self.assertRaises(llm.ProviderError):
            _run(_collect(adapter, model="", system="S", messages=[{"role": "user", "content": "hi"}]))


class AnthropicParityTests(HermeticTestCase):
    class _Usage:
        def __init__(self, tin: int, tout: int) -> None:
            self.input_tokens = tin
            self.output_tokens = tout

        def model_dump(self) -> dict[str, int]:
            return {"input_tokens": self.input_tokens, "output_tokens": self.output_tokens}

    def _fake_client(self, calls: list[dict[str, Any]], closed: list[bool], *, stop: str = "tool_use") -> Any:
        usage = self._Usage(90, 12)

        class _Block:
            def __init__(self, **kw: Any) -> None:
                self.__dict__.update(kw)

        final = _Block(
            stop_reason=stop,
            content=[_Block(type="text", text="Checking."),
                     _Block(type="tool_use", id="toolu_1", name="search_regulations", input={"query": "x", "title": 29})],
            usage=usage,
        )

        class _Stream:
            def __init__(self) -> None:
                self.events = [_Block(type="content_block_delta", delta=_Block(type="text_delta", text="Checking."))]

            async def __aenter__(self) -> "_Stream":
                return self

            async def __aexit__(self, *exc: Any) -> bool:
                return False

            def __aiter__(self) -> Any:
                async def gen() -> Any:
                    for ev in self.events:
                        yield ev
                return gen()

            async def get_final_message(self) -> Any:
                return final

        class _Messages:
            def stream(self, **kwargs: Any) -> _Stream:
                calls.append(kwargs)
                return _Stream()

        class _Client:
            def __init__(self) -> None:
                self.messages = _Messages()

            async def close(self) -> None:
                closed.append(True)

        return _Client()

    def test_anthropic_adapter_matches_the_normalized_event_shape(self):
        calls: list[dict[str, Any]] = []
        closed: list[bool] = []
        factory_calls: list[int] = []

        def factory() -> Any:
            factory_calls.append(1)
            return self._fake_client(calls, closed)

        adapter = AnthropicAdapter("test-key", client_factory=factory)
        texts, final = _run(_collect(
            adapter, model="claude-sonnet-5-5", system=[{"type": "text", "text": "SYS"}],
            messages=[{"role": "user", "content": "Hi"}], tools=chat.TOOLS))
        self.assertEqual(texts, ["Checking."])
        assert final is not None
        self.assertEqual(final["stop_reason"], "tool_use")
        self.assertEqual(final["usage"]["input_tokens"], 90)
        self.assertEqual(final["usage"]["output_tokens"], 12)
        self.assertEqual(final["usage"]["raw"], {"input_tokens": 90, "output_tokens": 12})
        self.assertEqual(final["content"], [
            {"type": "text", "text": "Checking."},
            {"type": "tool_use", "id": "toolu_1", "name": "search_regulations", "input": {"query": "x", "title": 29}},
        ])
        self.assertEqual(calls[0]["system"], [{"type": "text", "text": "SYS"}])
        self.assertEqual(calls[0]["max_tokens"], 8000)
        # The client is created once and reused across tool rounds, then closed via aclose().
        _run(_collect(adapter, model="claude-sonnet-5-5", system="S",
                           messages=[{"role": "user", "content": "Again"}], tools=[]))
        self.assertEqual(len(factory_calls), 1)
        self.assertEqual(len(calls), 2)
        _run(adapter.aclose())
        self.assertEqual(closed, [True])


class ModelCapabilityTests(HermeticTestCase):
    def test_tool_capability_gate(self):
        self.assertTrue(llm_models.model_supports_tools("openrouter", "anthropic/claude-sonnet",
                                                        {"supported_parameters": ["tools", "temperature"]}))
        self.assertFalse(llm_models.model_supports_tools("openrouter", "meta/llama-text",
                                                         {"supported_parameters": ["temperature"]}))
        self.assertTrue(llm_models.model_supports_tools("ollama", "gpt-oss:120b"))
        self.assertFalse(llm_models.model_supports_tools("ollama", "nomic-embed-text:latest"))
        self.assertFalse(llm_models.model_supports_tools("ollama", "llava:13b"))
        self.assertFalse(llm_models.model_supports_tools("ollama", "whisper-large-v3"))
        self.assertTrue(llm_models.model_supports_tools("anthropic", "claude-sonnet-5-5"))
        self.assertFalse(llm_models.model_supports_tools("anthropic", "text-embedding-3"))

    def test_provider_model_lists_are_filtered_and_normalized(self):
        def handler(request: httpx.Request) -> httpx.Response:
            if request.url.host == "openrouter.ai":
                return httpx.Response(200, json={"data": [
                    {"id": "anthropic/claude-sonnet", "name": "Claude Sonnet", "supported_parameters": ["tools", "temperature"], "context_length": 200000},
                    {"id": "meta/llama-text", "name": "Llama Text", "supported_parameters": ["temperature"]},
                    {"id": "openai/text-embedding-3", "name": "Embedding", "supported_parameters": ["tools"]},
                ]})
            return httpx.Response(200, json={"data": [
                {"id": "gpt-oss:120b"}, {"id": "qwen3:32b"}, {"id": "nomic-embed-text:latest"}, {"id": "llava:13b"},
            ]})

        transport = httpx.MockTransport(handler)
        or_models = _run(llm_models.fetch_provider_models("openrouter", OPENROUTER_KEY, key_source="byok", transport=transport))
        self.assertEqual([m["id"] for m in or_models], ["anthropic/claude-sonnet"])
        self.assertEqual(or_models[0]["provider"], "openrouter")
        self.assertEqual(or_models[0]["provider_label"], "OpenRouter")
        self.assertEqual(or_models[0]["key_source"], "byok")
        self.assertTrue(or_models[0]["tools"] and or_models[0]["streaming"])
        self.assertEqual(or_models[0]["context_window"], 200000)
        ol_models = _run(llm_models.fetch_provider_models("ollama", OLLAMA_KEY, key_source="platform", transport=transport))
        self.assertEqual([m["id"] for m in ol_models], ["gpt-oss:120b", "qwen3:32b"])
        self.assertEqual(ol_models[0]["key_source"], "platform")

    def test_provider_model_errors_are_scrubbed(self):
        def handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(401, json={"error": {"message": f"bad key {OPENROUTER_KEY}"}})

        with self.assertRaises(llm.ProviderError) as ctx:
            _run(llm_models.fetch_provider_models("openrouter", OPENROUTER_KEY,
                                                       transport=httpx.MockTransport(handler)))
        message = str(ctx.exception)
        self.assertIn("HTTP 401", message)
        self.assertNotIn(OPENROUTER_KEY, message)
        self.assertNotIn("bad key", message)

    def test_anthropic_models_use_the_tool_capable_catalog(self):
        class _M:
            def __init__(self, mid: str, name: str) -> None:
                self.id = mid
                self.display_name = name

        class _Listing:
            def __aiter__(self) -> Any:
                async def gen() -> Any:
                    yield _M("claude-sonnet-5-5", "Claude Sonnet")
                    yield _M("text-embedding-3", "Embedding")
                return gen()

        class _Models:
            def list(self, limit: int = 100) -> _Listing:
                return _Listing()

        class _Client:
            models = _Models()

        models = _run(llm_models.fetch_provider_models(
            "anthropic", "sk-ant-byok-key", key_source="byok", client_factory=_Client))
        self.assertEqual([(m["id"], m["provider"], m["key_source"]) for m in models],
                         [("claude-sonnet-5-5", "anthropic", "byok")])


class KeysAndStorageTests(HermeticTestCase):
    def setUp(self):
        super().setUp()
        self.tmp = Path(tempfile.mkdtemp(prefix="llm-keys-"))
        self.addCleanup(shutil.rmtree, self.tmp, True)
        p = mock.patch.object(config, "DATA_DIR", self.tmp)
        p.start()
        self.addCleanup(p.stop)
        store.reset_connections()
        self.addCleanup(store.reset_connections)
        env = mock.patch.dict("os.environ", {"BYOK_ENCRYPTION_KEY": FERN})
        env.start()
        self.addCleanup(env.stop)

    def test_fernet_roundtrip_mask_and_validation(self):
        raw = "sk-or-v1-abcdefgh-1234"
        token = llm_keys.encrypt_key(raw)
        self.assertNotIn(raw, token)
        self.assertEqual(llm_keys.decrypt_key(token), raw)
        self.assertEqual(llm_keys.mask_key(raw), "••••1234")
        self.assertEqual(llm_keys.mask_key("abc"), "••••")
        self.assertTrue(llm_keys.encryption_configured())
        self.assertEqual(llm_keys.validate_raw_key(f"  {raw}  "), raw)
        for bad in ("", "short", "has space inside", "line\nbreak", "x" * 501):
            with self.assertRaises(ValueError) as ctx:
                llm_keys.validate_raw_key(bad)
            if bad:
                self.assertNotIn(bad, str(ctx.exception))
        with mock.patch.dict("os.environ", {"BYOK_ENCRYPTION_KEY": "not-a-fernet-key"}):
            self.assertFalse(llm_keys.encryption_configured())
            with self.assertRaises(llm_keys.KeyConfigError) as ctx:
                llm_keys.encrypt_key(raw)
            self.assertIn("BYOK_ENCRYPTION_KEY", str(ctx.exception))
            self.assertNotIn("not-a-fernet-key", str(ctx.exception))
        with mock.patch.dict("os.environ", {}, clear=True):
            self.assertFalse(llm_keys.encryption_configured())
            with self.assertRaises(llm_keys.KeyConfigError):
                llm_keys.encrypt_key(raw)

    def test_bad_ciphertext_raises_clear_error_without_disclosing_data(self):
        token = llm_keys.encrypt_key("sk-or-v1-secret-9999")
        other = Fernet.generate_key().decode()
        with mock.patch.dict("os.environ", {"BYOK_ENCRYPTION_KEY": other}):
            with self.assertRaises(llm_keys.KeyDecryptError) as ctx:
                llm_keys.decrypt_key(token)
        self.assertIn("could not be decrypted", str(ctx.exception))
        self.assertNotIn(token, str(ctx.exception))

    def test_account_keys_store_rotate_list_delete_and_resolve_order(self):
        user = accounts.create_user("keys@example.com", PASSWORD, email_verified=True)
        uid = int(user["id"])
        self.assertEqual(llm_keys.resolve_api_key(uid, "openrouter"), (None, ""))
        with mock.patch.dict("os.environ", {"OPENROUTER_API_KEY": "platform-or-key-0000"}):
            self.assertEqual(llm_keys.resolve_api_key(uid, "openrouter"), ("platform-or-key-0000", "platform"))
            raw = "sk-or-v1-byok-key-4321"
            accounts.set_account_key(uid, "openrouter", llm_keys.encrypt_key(raw), llm_keys.mask_key(raw))
            self.assertEqual(llm_keys.resolve_api_key(uid, "openrouter"), (raw, "byok"))
            listed = accounts.list_account_keys(uid)
            self.assertEqual(len(listed), 1)
            self.assertEqual(listed[0]["key_hint"], "••••4321")
            self.assertNotIn("ciphertext", listed[0])
            self.assertNotIn(raw, json.dumps(listed))
            row = accounts.get_account_key(uid, "openrouter")
            assert row is not None
            self.assertNotEqual(row["ciphertext"], raw)
            self.assertNotIn(raw, row["ciphertext"])
            created = row["created_at"]
            rotated = "sk-or-v1-rotated-key-7777"
            accounts.set_account_key(uid, "openrouter", llm_keys.encrypt_key(rotated), llm_keys.mask_key(rotated))
            row2 = accounts.get_account_key(uid, "openrouter")
            assert row2 is not None
            self.assertEqual(row2["created_at"], created)
            self.assertEqual(row2["key_hint"], "••••7777")
            self.assertEqual(llm_keys.resolve_api_key(uid, "openrouter"), (rotated, "byok"))
            status = llm_keys.provider_key_status(uid, "openrouter")
            self.assertEqual((status["source"], status["has_key"], status["platform_configured"]),
                             ("byok", True, True))
            self.assertTrue(accounts.delete_account_key(uid, "openrouter"))
            self.assertFalse(accounts.delete_account_key(uid, "openrouter"))
            self.assertEqual(llm_keys.resolve_api_key(uid, "openrouter"), ("platform-or-key-0000", "platform"))

    def test_usage_separates_platform_capped_from_byok_uncapped(self):
        user = accounts.create_user("usage@example.com", PASSWORD, email_verified=True)
        uid = int(user["id"])
        with mock.patch.dict("os.environ", {"HOSTED_MONTHLY_TOKEN_CAP": "100"}):
            accounts.record_usage(uid, 40, 20)
            accounts.record_usage(uid, 300, 200, byok=True)
            usage = accounts.usage_for(uid)
            self.assertEqual((usage["input_tokens"], usage["output_tokens"], usage["total_tokens"]), (40, 20, 60))
            self.assertEqual((usage["byok_input_tokens"], usage["byok_output_tokens"], usage["byok_total_tokens"]),
                             (300, 200, 500))
            self.assertEqual(usage["all_total_tokens"], 560)
            self.assertEqual(usage["remaining"], 40)
            self.assertEqual(usage["requests"], 2)

    def test_delete_user_cascades_to_account_keys(self):
        user = accounts.create_user("gone@example.com", PASSWORD, email_verified=True)
        uid = int(user["id"])
        raw = "ollama-byok-key-5555"
        accounts.set_account_key(uid, "ollama", llm_keys.encrypt_key(raw), llm_keys.mask_key(raw))
        self.assertIsNotNone(accounts.get_account_key(uid, "ollama"))
        self.assertTrue(accounts.delete_user(uid))
        self.assertIsNone(accounts.get_account_key(uid, "ollama"))
        self.assertEqual(accounts.list_account_keys(uid), [])

    def test_doctor_reports_byok_readiness_without_values(self):
        checks = {c["label"]: c for c in accounts.doctor()}
        label = "BYOK key encryption (BYOK_ENCRYPTION_KEY)"
        self.assertTrue(checks[label]["ok"])
        with mock.patch.dict("os.environ", {"BYOK_ENCRYPTION_KEY": "bad-value-that-must-not-leak"}):
            checks = {c["label"]: c for c in accounts.doctor()}
        self.assertFalse(checks[label]["ok"])
        self.assertNotIn("bad-value-that-must-not-leak", json.dumps(checks[label]))


class AccountKeyApiTests(HostedCase):
    def setUp(self):
        super().setUp()
        env = mock.patch.dict("os.environ", {"BYOK_ENCRYPTION_KEY": FERN})
        env.start()
        self.addCleanup(env.stop)
        self.admin = self.admin_client()
        self.alice = self.member(self.admin, "alice@example.com")
        self.bob = self.member(self.admin, "bob@example.com")

    def _uid(self, client: TestClient) -> int:
        return int(client.get("/api/auth/session").json()["user"]["id"])

    def test_byok_key_endpoints_mask_rotate_scope_and_delete(self):
        uid = self._uid(self.alice)
        res = self.alice.get("/api/account/keys")
        self.assertEqual(res.status_code, 200, res.text)
        payload = res.json()
        self.assertTrue(payload["encryption_configured"])
        self.assertEqual([k["provider"] for k in payload["keys"]], ["ollama", "openrouter", "anthropic"])
        self.assertTrue(all(k["has_key"] is False and k["source"] == "none" for k in payload["keys"]))
        self.assertIn("no-store", res.headers.get("cache-control", ""))

        # CSRF gate applies to key writes.
        raw = "sk-or-v1-alice-secret-9876"
        res = self.alice.put("/api/account/keys/openrouter", json={"key": raw})
        self.assertEqual(res.status_code, 403)
        res = self.alice.put("/api/account/keys/openrouter", json={"key": raw}, headers=self.headers(self.alice))
        self.assertEqual(res.status_code, 200, res.text)
        self.assertNotIn(raw, res.text)
        key = res.json()["key"]
        self.assertEqual((key["provider"], key["has_key"], key["source"], key["key_hint"]),
                         ("openrouter", True, "byok", "••••9876"))
        row = accounts.get_account_key(uid, "openrouter")
        assert row is not None
        self.assertNotIn(raw, row["ciphertext"])
        self.assertEqual(llm_keys.decrypt_key(row["ciphertext"]), raw)

        # The status response never carries plaintext or ciphertext, and is scoped per account.
        res = self.alice.get("/api/account/keys")
        self.assertNotIn(raw, res.text)
        self.assertNotIn(row["ciphertext"], res.text)
        or_key = [k for k in res.json()["keys"] if k["provider"] == "openrouter"][0]
        self.assertEqual((or_key["has_key"], or_key["key_hint"]), (True, "••••9876"))
        bob_keys = self.bob.get("/api/account/keys").json()["keys"]
        self.assertTrue(all(k["has_key"] is False for k in bob_keys))

        # Invalid keys get a generic 422 that never echoes the submitted value.
        bad = "short key with spaces"
        res = self.alice.put("/api/account/keys/ollama", json={"key": bad}, headers=self.headers(self.alice))
        self.assertEqual(res.status_code, 422)
        self.assertNotIn(bad, res.text)
        res = self.alice.put("/api/account/keys/custom", json={"key": raw}, headers=self.headers(self.alice))
        self.assertEqual(res.status_code, 404)

        # Rotate: hint changes, created_at preserved.
        created = row["created_at"]
        rotated = "sk-or-v1-alice-rotated-4321"
        res = self.alice.put("/api/account/keys/openrouter", json={"key": rotated}, headers=self.headers(self.alice))
        self.assertEqual(res.status_code, 200, res.text)
        self.assertEqual(res.json()["key"]["key_hint"], "••••4321")
        row2 = accounts.get_account_key(uid, "openrouter")
        assert row2 is not None
        self.assertEqual(row2["created_at"], created)

        # Delete is idempotent and leaves the account without a BYOK key.
        res = self.alice.delete("/api/account/keys/openrouter", headers=self.headers(self.alice))
        self.assertEqual(res.status_code, 200, res.text)
        self.assertTrue(res.json()["deleted"])
        self.assertEqual(res.json()["key"]["source"], "none")
        res = self.alice.delete("/api/account/keys/openrouter", headers=self.headers(self.alice))
        self.assertFalse(res.json()["deleted"])

    def test_byok_storage_unavailable_answers_clear_400(self):
        with mock.patch.dict("os.environ", {"BYOK_ENCRYPTION_KEY": ""}):
            res = self.alice.put("/api/account/keys/ollama", json={"key": "ollama-valid-looking-1234"},
                                 headers=self.headers(self.alice))
            self.assertEqual(res.status_code, 400)
            self.assertIn("BYOK", res.json()["detail"])
            self.assertNotIn("ollama-valid-looking-1234", res.text)
            res = self.alice.get("/api/account/keys")
            self.assertFalse(res.json()["encryption_configured"])

    def test_byok_chat_skips_the_cap_and_is_metered_separately(self):
        self._install_title()
        uid = self._uid(self.alice)
        raw = "sk-or-v1-cap-bypass-2468"
        res = self.alice.put("/api/account/keys/openrouter", json={"key": raw}, headers=self.headers(self.alice))
        self.assertEqual(res.status_code, 200, res.text)
        os_env = mock.patch.dict("os.environ", {"HOSTED_MONTHLY_TOKEN_CAP": "100",
                                                "OPENROUTER_API_KEY": "platform-or-key-9999",
                                                "ANTHROPIC_API_KEY": "test-anthropic-key-0000"})
        os_env.start()
        self.addCleanup(os_env.stop)
        accounts.record_usage(uid, 60, 40)           # platform usage at the cap already
        seen: list[dict[str, Any]] = []

        async def fake_stream(messages, section_id, model, title=None, open_item=None, on_usage=None,
                              owner="local", provider=None, api_key=None, key_source="platform"):
            seen.append({"provider": provider, "api_key": api_key, "key_source": key_source, "owner": owner})
            if on_usage:
                on_usage(80, 20)
            yield 'data: {"type": "done", "usage": {"input_tokens": 80, "output_tokens": 20}}\n\n'

        body = {"messages": [{"role": "user", "content": "hi"}], "model": "anthropic/claude-sonnet", "provider": "openrouter"}
        with mock.patch.object(chat, "stream_chat", fake_stream):
            res = self.alice.post("/api/29/chat", json=body, headers=self.headers(self.alice))
        self.assertEqual(res.status_code, 200, res.text)
        self.assertEqual(seen[0]["provider"], "openrouter")
        self.assertEqual(seen[0]["api_key"], raw)
        self.assertEqual(seen[0]["key_source"], "byok")
        self.assertEqual(seen[0]["owner"], str(uid))
        usage = accounts.usage_for(uid)
        self.assertEqual(usage["total_tokens"], 100)            # platform meter untouched
        self.assertEqual(usage["byok_total_tokens"], 100)
        self.assertEqual(usage["requests"], 2)
        self.assertEqual(usage["remaining"], 0)

        # Without a BYOK key the same subscriber falls back to the platform key and hits the cap.
        res = self.alice.delete("/api/account/keys/openrouter", headers=self.headers(self.alice))
        self.assertEqual(res.status_code, 200, res.text)
        with mock.patch.object(chat, "stream_chat", fake_stream):
            res = self.alice.post("/api/29/chat", json=body, headers=self.headers(self.alice))
        self.assertEqual(res.status_code, 402)
        self.assertEqual(len(seen), 1)

    def test_missing_provider_key_and_unknown_provider_are_clear_errors(self):
        body = {"messages": [{"role": "user", "content": "hi"}], "model": "m", "provider": "ollama"}
        res = self.alice.post("/api/29/chat", json=body, headers=self.headers(self.alice))
        self.assertEqual(res.status_code, 400)
        self.assertIn("OLLAMA_API_KEY", res.json()["detail"])
        body["provider"] = "not-a-provider"
        res = self.alice.post("/api/29/chat", json=body, headers=self.headers(self.alice))
        self.assertEqual(res.status_code, 422)
        self.assertIn("Unknown assistant provider", res.json()["detail"])

    def test_models_endpoint_lists_tool_capable_models_across_configured_providers(self):
        def handler(request: httpx.Request) -> httpx.Response:
            if request.url.host == "openrouter.ai":
                return httpx.Response(200, json={"data": [
                    {"id": "anthropic/claude-sonnet", "name": "Claude Sonnet", "supported_parameters": ["tools"]},
                    {"id": "meta/llama-text", "name": "Llama Text", "supported_parameters": ["temperature"]},
                ]})
            return httpx.Response(200, json={"data": [{"id": "gpt-oss:120b"}, {"id": "nomic-embed-text:latest"}]})

        transport = httpx.MockTransport(handler)
        env = mock.patch.dict("os.environ", {"OPENROUTER_API_KEY": "platform-or-key-9999",
                                             "OLLAMA_API_KEY": OLLAMA_KEY})
        env.start()
        self.addCleanup(env.stop)
        real_fetch = llm_models.fetch_provider_models

        async def patched_fetch(provider: str, api_key: str, *, key_source: str = "platform",
                                transport: httpx.AsyncBaseTransport | None = None, client_factory: Any = None):
            if provider in ("ollama", "openrouter"):
                return await real_fetch(provider, api_key, key_source=key_source, transport=transport or mock_transport_holder[0])
            return []

        mock_transport_holder = [transport]
        with mock.patch.object(llm_models, "fetch_provider_models", patched_fetch):
            res = self.alice.get("/api/29/models")
        self.assertEqual(res.status_code, 200, res.text)
        payload = res.json()
        self.assertTrue(payload["configured"])
        ids = [(m["provider"], m["id"], m["key_source"]) for m in payload["models"]]
        self.assertEqual(ids, [("ollama", "gpt-oss:120b", "platform"),
                               ("openrouter", "anthropic/claude-sonnet", "platform")])
        self.assertEqual([p["provider"] for p in payload["providers"]], ["ollama", "openrouter", "anthropic"])
        self.assertEqual([p["configured"] for p in payload["providers"]], [True, True, False])
        self.assertIsNotNone(payload["default"])

    def test_local_chat_still_defaults_to_anthropic_platform_key(self):
        # Local (non-hosted) resolution uses only platform env keys.
        env = mock.patch.dict("os.environ", {"ANTHROPIC_API_KEY": "local-ant-key-0000"})
        env.start()
        self.addCleanup(env.stop)
        self.assertEqual(llm_keys.resolve_api_key("local", "anthropic"), ("local-ant-key-0000", "platform"))
        self.assertEqual(llm_keys.resolve_api_key(None, "ollama"), (None, ""))

    # -- helpers -------------------------------------------------------------------------

    def _install_title(self) -> None:
        from app import build
        with mock.patch.object(build, "fetch_json", fake_titles.fake_fetch_json), \
                mock.patch.object(build, "download_stream", fake_titles.fake_download), \
                mock.patch.object(build, "log", lambda _msg: None), \
                mock.patch.object(library, "ecfr_titles",
                                  lambda refresh=False: fake_titles.fake_fetch_json(None, "/titles.json")["titles"]):
            library._structures.clear()
            build.build(29, force=True)
        store.reset_connections()


def _parse_sse(lines: list[str]) -> list[dict[str, Any]]:
    events: list[dict[str, Any]] = []
    for raw in lines:
        for line in raw.splitlines():
            if line.startswith("data: "):
                events.append(json.loads(line[6:]))
    return events


class ChatStreamIntegrationTests(HermeticTestCase):
    """`chat.stream_chat` over the OpenAI-compatible adapter end to end: tool loop, fences,
    Campaign 020 result cards, owner forwarding and the SSE `done` usage event."""

    def test_openrouter_tool_round_preserves_cards_and_sse_contract(self):
        requests: list[dict[str, Any]] = []

        def handler(request: httpx.Request) -> httpx.Response:
            body = json.loads(request.content)
            requests.append(body)
            if len(requests) == 1:
                chunks = [
                    {"choices": [{"delta": {"content": "Checking."}}]},
                    {"choices": [{"delta": {"tool_calls": [{"index": 0, "id": "call_1", "type": "function",
                                                             "function": {"name": "search_regulations", "arguments": "{\"query\": \"x\", \"title\": 29}"}}]}}]},
                    {"choices": [{"delta": {}, "finish_reason": "tool_calls"}],
                     "usage": {"prompt_tokens": 10, "completion_tokens": 2}},
                ]
            else:
                chunks = _text_chunks(["Done."], usage={"prompt_tokens": 30, "completion_tokens": 4})
            return httpx.Response(200, content=_sse(chunks))

        transport = httpx.MockTransport(handler)
        real_get = llm.get_adapter
        seen_provider: list[dict[str, Any]] = []

        def fake_get_adapter(provider, *, api_key=None, client_factory=None, transport=None):
            seen_provider.append({"provider": provider, "api_key": api_key})
            return real_get(provider, api_key=api_key, client_factory=client_factory,
                            transport=transport if transport is not None else mock_transport[0])

        mock_transport = [transport]
        cards = [{"v": 1, "corpus": "cfr", "kind": "section", "title": "§ 1910.1",
                  "route": "#/title/29/section/1910.1"}]
        tool_calls: list[dict[str, Any]] = []

        def fake_tool(name: str, args: dict[str, Any], *, default_title: int | None = None, owner: str = "local"):
            tool_calls.append({"name": name, "args": args, "owner": owner})
            return "TOOL OUTPUT", "looked up", cards

        def fake_system(section_id, *, title=None, open_item=None):
            return "SYSTEM"

        async def collect() -> list[str]:
            return [chunk async for chunk in chat.stream_chat(
                [{"role": "user", "content": "Question"}], None, "anthropic/claude-sonnet",
                provider="openrouter", api_key=OPENROUTER_KEY, key_source="byok", owner="42")]

        with mock.patch.object(llm, "get_adapter", fake_get_adapter), \
                mock.patch.object(chat, "run_tool_cards", fake_tool), \
                mock.patch.object(chat, "build_system", fake_system):
            lines = _run(collect())
        events = _parse_sse(lines)
        types = [e["type"] for e in events]
        self.assertEqual(types, ["context_manifest", "text", "tool", "tool_result", "text", "text", "done"])
        self.assertEqual(events[1]["text"], "Checking.")
        self.assertEqual(events[2], {"type": "tool", "name": "search_regulations", "input": {"query": "x", "title": 29}})
        self.assertEqual(events[3]["summary"], "looked up")
        self.assertEqual(events[3]["cards"], cards)
        self.assertEqual(events[4]["text"], "\n\n")
        self.assertEqual(events[5]["text"], "Done.")
        self.assertEqual(events[6]["usage"]["input_tokens"], 30)
        self.assertEqual(events[6]["usage"]["output_tokens"], 4)
        self.assertEqual(seen_provider, [{"provider": "openrouter", "api_key": OPENROUTER_KEY}])
        self.assertEqual(tool_calls[0]["owner"], "42")
        self.assertEqual(requests[0]["messages"][0], {"role": "system", "content": "SYSTEM"})
        # Round two carries the assistant tool call and the fenced tool result.
        second_messages = requests[1]["messages"]
        assistant = [m for m in second_messages if m["role"] == "assistant"][0]
        self.assertEqual(assistant["tool_calls"][0]["function"]["name"], "search_regulations")
        tool_msg = [m for m in second_messages if m["role"] == "tool"][0]
        self.assertEqual(tool_msg["tool_call_id"], "call_1")
        self.assertIn("TOOL OUTPUT", tool_msg["content"])
        self.assertIn("search_regulations", tool_msg["content"])

    def test_openai_provider_error_streams_a_scrubbed_error_event(self):
        def handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(401, json={"error": {"message": f"bad key {OPENROUTER_KEY}"}})

        transport = httpx.MockTransport(handler)
        real_get = llm.get_adapter

        def fake_get_adapter(provider, *, api_key=None, client_factory=None, transport=None):
            return real_get(provider, api_key=api_key, client_factory=client_factory, transport=transport or mock_transport[0])

        mock_transport = [transport]

        def fake_system(section_id, *, title=None, open_item=None):
            return "SYSTEM"

        async def collect() -> list[str]:
            return [chunk async for chunk in chat.stream_chat(
                [{"role": "user", "content": "Question"}], None, "m",
                provider="openrouter", api_key=OPENROUTER_KEY)]

        with mock.patch.object(llm, "get_adapter", fake_get_adapter), \
                mock.patch.object(chat, "build_system", fake_system):
            events = _parse_sse(_run(collect()))
        self.assertEqual(events[-1]["type"], "error")
        self.assertIn("HTTP 401", events[-1]["message"])
        self.assertNotIn(OPENROUTER_KEY, json.dumps(events))
        self.assertNotIn("bad key", json.dumps(events))


# Local-mode /api/account/keys must stay 404 like the rest of the account API.
class LocalModeKeyApiTests(HermeticTestCase):
    def test_account_keys_route_is_hosted_only(self):
        tmp = Path(tempfile.mkdtemp(prefix="local-keys-"))
        self.addCleanup(shutil.rmtree, tmp, True)
        p = mock.patch.object(config, "DATA_DIR", tmp)
        p.start()
        self.addCleanup(p.stop)
        store.reset_connections()
        self.addCleanup(store.reset_connections)
        client = TestClient(app)
        self.assertEqual(client.get("/api/account/keys").status_code, 404)
        self.assertEqual(client.put("/api/account/keys/ollama", json={"key": "ollama-valid-1234"}).status_code, 404)

