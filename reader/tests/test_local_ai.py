"""Hermetic tests for local-only AI runtimes, SSRF boundary, 3-tier tool resilience,
and framework-agnostic /api/ai/* routes."""
from __future__ import annotations

import asyncio
import json
import os
import shutil
import tempfile
from pathlib import Path
from unittest import mock

import httpx
from fastapi.testclient import TestClient

from app import chat, config, local_ai
from app.main import app
from tests.base import HermeticTestCase
from tests.test_chat_federal import install_federal_fixtures


class LocalAiUrlGuardTests(HermeticTestCase):
    def test_allows_loopback_lan_tailscale_and_mdns(self):
        for url, expected in (
            ("http://127.0.0.1:11434/", "http://127.0.0.1:11434"),
            ("http://localhost:1234/v1/", "http://localhost:1234/v1"),
            ("http://[::1]:8080", "http://[::1]:8080"),
            ("http://192.168.1.50:11434", "http://192.168.1.50:11434"),
            ("http://10.0.0.8:11434", "http://10.0.0.8:11434"),
            ("http://100.100.10.5:11434", "http://100.100.10.5:11434"),
            ("http://mac-studio.local:11434", "http://mac-studio.local:11434"),
            ("http://ollama:11434", "http://ollama:11434"),
        ):
            with self.subTest(url=url):
                self.assertEqual(local_ai.validate_local_ai_url(url), expected)

    def test_rejects_cloud_public_metadata_and_credentials(self):
        for bad in (
            "",
            "https://api.anthropic.com",
            "https://api.openai.com/v1",
            "http://example.com:11434",
            "http://169.254.169.254/latest/meta-data",
            "http://[fe80::1]:11434",
            "http://0.0.0.0:11434",
            "ftp://127.0.0.1:11434",
            "file:///etc/passwd",
            "http://user:pass@127.0.0.1:11434",
            "http://127.0.0.1:11434?x=1",
        ):
            with self.subTest(bad=bad):
                with self.assertRaises(local_ai.LocalAIUrlError):
                    local_ai.validate_local_ai_url(bad)


class LocalAiAdapterTests(HermeticTestCase):
    def test_ollama_discovery_and_ndjson_tool_turn(self):
        captured: list[dict] = []

        def handler(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/api/tags":
                return httpx.Response(200, request=request, json={
                    "models": [{
                        "model": "gemma4:e4b-it-qat",
                        "size": 6146501801,
                        "details": {"parameter_size": "7.5B", "quantization_level": "Q4_0", "family": "gemma4"},
                        "capabilities": ["completion", "tools", "thinking"],
                    }]
                })
            if request.url.path == "/api/chat":
                body = json.loads(request.content.decode("utf-8"))
                captured.append(body)
                if len(captured) == 1:
                    lines = [
                        json.dumps({"message": {"role": "assistant", "content": "", "thinking": "secret thought"}}),
                        json.dumps({
                            "message": {
                                "role": "assistant",
                                "content": "",
                                "tool_calls": [{"function": {"name": "search_federal", "arguments": {"query": "due process"}}}],
                            },
                            "done": True,
                            "prompt_eval_count": 50,
                            "eval_count": 12,
                        }),
                    ]
                else:
                    lines = [
                        json.dumps({"message": {"role": "assistant", "content": "The Fourteenth "}}),
                        json.dumps({
                            "message": {"role": "assistant", "content": "Amendment guarantees due process."},
                            "done": True,
                            "prompt_eval_count": 90,
                            "eval_count": 18,
                        }),
                    ]
                return httpx.Response(200, request=request, content=("\n".join(lines) + "\n").encode("utf-8"))
            return httpx.Response(404, request=request)

        tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, tmp, True)
        with mock.patch.object(config, "DATA_DIR", tmp):
            install_federal_fixtures(tmp)
            # Remove CFR Title 29 to prove /api/ai/* works with zero CFR titles installed.
            (tmp / "title-29.sqlite3").unlink(missing_ok=True)
            (tmp / "tree-29.json").unlink(missing_ok=True)

            client = TestClient(app)
            with mock.patch.object(local_ai, "PROBING_ENABLED", True), \
                 mock.patch.object(local_ai, "make_async_client",
                                   lambda timeout: httpx.AsyncClient(transport=httpx.MockTransport(handler))):
                mres = client.get("/api/ai/models?refresh=true")
                self.assertEqual(mres.status_code, 200)
                mdata = mres.json()
                self.assertTrue(mdata["configured"])
                self.assertEqual(mdata["provider"], "ollama")
                self.assertEqual(mdata["default"], "gemma4:e4b-it-qat")
                self.assertEqual(mdata["models"][0]["parameter_size"], "7.5B")
                self.assertTrue(mdata["models"][0]["supports_tools"])

                cres = client.post("/api/ai/chat", json={
                    "messages": [{"role": "user", "content": "What does the Constitution say about due process?"}],
                })
                self.assertEqual(cres.status_code, 200)
                events = [json.loads(ln[6:]) for ln in cres.text.splitlines() if ln.startswith("data: ")]

        self.assertTrue(captured and captured[0].get("think") is False)
        self.assertTrue(any(e.get("type") == "tool" and e.get("name") == "search_federal" for e in events))
        full_text = "".join(e.get("text", "") for e in events if e.get("type") == "text")
        self.assertIn("due process", full_text)
        self.assertNotIn("secret thought", full_text)

    def test_auto_provider_falls_back_to_openai_v1_sse(self):
        def handler(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/api/tags":
                return httpx.Response(404, request=request)
            if request.url.path == "/v1/models":
                return httpx.Response(200, request=request, json={"data": [{"id": "llama-3.2-3b"}]})
            if request.url.path == "/v1/chat/completions":
                sse = "\n".join([
                    'data: {"choices":[{"delta":{"role":"assistant","tool_calls":[{"index":0,"id":"c1","function":{"name":"search_federal","arguments":"{\\"query\\":"}}]}}]}',
                    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"due process\\"}"}}]}}]}',
                    'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}',
                    'data: [DONE]',
                ])
                return httpx.Response(200, request=request, content=(sse + "\n").encode("utf-8"))
            return httpx.Response(404, request=request)

        async def probe_and_stream():
            prov = local_ai.AutoLocalProvider(base_url="http://127.0.0.1:8080", mode="auto")
            st = await prov.probe()
            deltas: list[str] = []
            turn = await prov.stream_turn(
                [{"role": "user", "content": "Check due process"}],
                "system",
                "llama-3.2-3b",
                chat.LOCAL_TOOLS,
                lambda d: _append(deltas, d),
            )
            return st, turn, deltas

        with mock.patch.object(local_ai, "PROBING_ENABLED", True), \
             mock.patch.object(local_ai, "make_async_client",
                               lambda timeout: httpx.AsyncClient(transport=httpx.MockTransport(handler))):
            st, turn, _ = asyncio.run(probe_and_stream())

        self.assertTrue(st.configured)
        self.assertEqual(st.provider, "openai")
        self.assertEqual(turn.stop_reason, "tool_use")
        self.assertEqual(turn.tool_calls[0].name, "search_federal")
        self.assertEqual(turn.tool_calls[0].arguments, {"query": "due process"})

    def test_inline_tool_call_parser_and_non_tool_pre_retrieval_fallback(self):
        raw = '<tool_call>{"name": "search_federal", "arguments": {"query": "due process"}}</tool_call>'
        calls, cleaned = local_ai.extract_inline_tool_calls(raw, chat.TOOL_NAMES)
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0].name, "search_federal")
        self.assertEqual(cleaned, "")

        # When provider raises ToolsUnsupportedError, stream_chat runs pre-retrieval and retries without tools.
        tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, tmp, True)
        captured_calls: list[dict] = []

        class _NoToolProv:
            async def probe(self):
                return local_ai.ProviderStatus(configured=True, reachable=True, provider="ollama",
                                               base_url="http://127.0.0.1:11434")

            async def stream_turn(self, messages, system_text, model_id, tools, on_delta, model_info=None, *, on_thinking=None, thinking=False):
                captured_calls.append({"tools": list(tools), "messages": list(messages)})
                if tools:
                    raise local_ai.ToolsUnsupportedError("model does not support tools")
                await on_delta("Grounded answer from pre-retrieved text.")
                return local_ai.TurnResult(text="Grounded answer from pre-retrieved text.", stop_reason="end_turn")

        async def run():
            out = []
            with mock.patch.object(config, "DATA_DIR", tmp):
                install_federal_fixtures(tmp)
                with mock.patch.object(chat, "provider", lambda: _NoToolProv()):
                    async for line in chat.stream_chat(
                        [{"role": "user", "content": "due process"}], None, "tiny-model", title=None
                    ):
                        out.append(json.loads(line[6:]))
            return out

        events = asyncio.run(run())
        self.assertEqual(len(captured_calls), 2)
        self.assertEqual(captured_calls[1]["tools"], [])
        self.assertIn("<retrieved tool=\"search_federal\">", captured_calls[1]["messages"][-1]["content"])
        self.assertTrue(any(e.get("type") == "tool" and e.get("name") == "search_federal" for e in events))
        self.assertTrue(any("Grounded answer" in e.get("text", "") for e in events))

    def test_duplicate_tool_call_breaks_loop(self):
        calls_seen: list[list[dict]] = []

        class _LoopProv:
            def __init__(self):
                self.n = 0

            async def probe(self):
                return local_ai.ProviderStatus(configured=True, reachable=True, provider="ollama",
                                               base_url="http://127.0.0.1:11434")

            async def stream_turn(self, messages, system_text, model_id, tools, on_delta, model_info=None, *, on_thinking=None, thinking=False):
                self.n += 1
                calls_seen.append(tools)
                if self.n <= 2:
                    return local_ai.TurnResult(
                        text="",
                        tool_calls=[local_ai.ToolCall(id=f"c{self.n}", name="search_federal", arguments={"query": "same"})],
                        stop_reason="tool_use",
                    )
                await on_delta("Synthesized after loop break.")
                return local_ai.TurnResult(text="Synthesized after loop break.", stop_reason="end_turn")

        async def run():
            out = []
            with mock.patch.object(chat, "provider", lambda: _LoopProv()):
                async for line in chat.stream_chat([{"role": "user", "content": "test"}], None, "m", title=None):
                    out.append(json.loads(line[6:]))
            return out

        events = asyncio.run(run())
        self.assertEqual(len(calls_seen), 3)
        self.assertEqual(calls_seen[2], [])  # 3rd call forced tool-less synthesis
        self.assertTrue(any("Synthesized after loop break." in e.get("text", "") for e in events))

    def test_pre_retrieval_strips_conversational_stopwords(self):
        q, is_fu = chat._extract_pre_retrieval_query([{"role": "user", "content": "What does it say about due process?"}])
        self.assertEqual(q, "due process")
        self.assertFalse(is_fu)

        q2, is_fu2 = chat._extract_pre_retrieval_query([
            {"role": "user", "content": "What does 29 CFR 1910.120 require for training?"},
            {"role": "assistant", "content": "Paragraph (e) covers training."},
            {"role": "user", "content": "What about paragraph (c)?"},
        ])
        self.assertTrue(is_fu2)
        self.assertIn("1910.120", q2)

        tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, tmp, True)
        captured_msgs: list[list[dict]] = []

        class _StaticModelProv:
            async def probe(self):
                return local_ai.ProviderStatus(
                    configured=True, reachable=True, provider="ollama",
                    base_url="http://127.0.0.1:11434",
                    models=[local_ai.ModelInfo(id="m-notools", name="m-notools", supports_tools=False)],
                    default="m-notools",
                )

            async def stream_turn(self, messages, system_text, model_id, tools, on_delta, model_info=None, *, on_thinking=None, thinking=False):
                captured_msgs.append(list(messages))
                await on_delta("Amendment XIV guarantees due process.")
                return local_ai.TurnResult(text="Amendment XIV guarantees due process.", stop_reason="end_turn")

        async def run():
            out = []
            with mock.patch.object(config, "DATA_DIR", tmp):
                install_federal_fixtures(tmp)
                chat._status_cache = (
                    1e12,
                    local_ai.ProviderStatus(
                        configured=True, reachable=True, provider="ollama",
                        base_url="http://127.0.0.1:11434",
                        models=[local_ai.ModelInfo(id="m-notools", name="m-notools", supports_tools=False)],
                        default="m-notools",
                    ),
                )
                try:
                    with mock.patch.object(chat, "provider", lambda: _StaticModelProv()):
                        async for line in chat.stream_chat(
                            [{"role": "user", "content": "What does it say about due process?"}],
                            None, "m-notools", title=None,
                        ):
                            out.append(json.loads(line[6:]))
                finally:
                    chat.clear_models_cache()
            return out

        events = asyncio.run(run())
        self.assertTrue(any(e.get("type") == "tool_result" and "1 matches" in e.get("summary", "") for e in events))
        self.assertIn("Amendment XIV, Section 1", captured_msgs[0][-1]["content"])

    def test_empty_model_response_emits_clear_error(self):
        class _EmptyProv:
            async def probe(self):
                return local_ai.ProviderStatus(configured=True, reachable=True, provider="ollama",
                                               base_url="http://127.0.0.1:11434")

            async def stream_turn(self, messages, system_text, model_id, tools, on_delta, model_info=None, *, on_thinking=None, thinking=False):
                return local_ai.TurnResult(text="   ", tool_calls=[], stop_reason="end_turn")

        async def run():
            out = []
            with mock.patch.object(chat, "provider", lambda: _EmptyProv()):
                async for line in chat.stream_chat([{"role": "user", "content": "test"}], None, "m", title=None):
                    out.append(json.loads(line[6:]))
            return out

        events = asyncio.run(run())
        self.assertEqual([e["type"] for e in events], ["error"])
        self.assertIn("empty response", events[0]["message"].lower())

    def test_max_tool_rounds_triggers_toolless_synthesis(self):
        calls_seen: list[list[dict]] = []

        class _ManyToolProv:
            def __init__(self):
                self.n = 0

            async def probe(self):
                return local_ai.ProviderStatus(configured=True, reachable=True, provider="ollama",
                                               base_url="http://127.0.0.1:11434")

            async def stream_turn(self, messages, system_text, model_id, tools, on_delta, model_info=None, *, on_thinking=None, thinking=False):
                self.n += 1
                calls_seen.append(tools)
                if tools:
                    return local_ai.TurnResult(
                        text="",
                        tool_calls=[local_ai.ToolCall(id=f"c{self.n}", name="search_federal", arguments={"query": f"q{self.n}"})],
                        stop_reason="tool_use",
                    )
                await on_delta("Final synthesis after max rounds.")
                return local_ai.TurnResult(text="Final synthesis after max rounds.", stop_reason="end_turn")

        async def run():
            out = []
            with mock.patch.object(chat, "MAX_TOOL_ROUNDS", 2), \
                 mock.patch.object(chat, "provider", lambda: _ManyToolProv()):
                async for line in chat.stream_chat([{"role": "user", "content": "test"}], None, "m", title=None):
                    out.append(json.loads(line[6:]))
            return out

        events = asyncio.run(run())
        self.assertEqual(len(calls_seen), 3)
        self.assertEqual(calls_seen[2], [])
        self.assertTrue(any("Final synthesis after max rounds." in e.get("text", "") for e in events))

    def test_tool_ergonomics_bad_ints_string_frameworks_and_empty_search(self):
        tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, tmp, True)
        with mock.patch.object(config, "DATA_DIR", tmp):
            install_federal_fixtures(tmp)
            out, summary = chat.run_tool(
                "search_federal",
                {"query": "nonexistentxyzterm", "frameworks": "usc", "limit": "bad"},
                default_title=None,
            )
            self.assertIn("No matches found in the installed frameworks", out)
            self.assertIn("0 matches", summary)

            doc_out, _ = chat.run_tool(
                "read_provision",
                {"ref": "`id: reg://federal/usc/42/2000e-2`", "offset": "bad"},
                default_title=None,
            )
            self.assertIn("Unlawful employment practices", doc_out)

    def test_openai_sse_error_chunk_and_friendly_errors(self):
        def handler(request: httpx.Request) -> httpx.Response:
            sse = 'data: {"error": {"message": "Context length exceeded"}}\n\ndata: [DONE]\n'
            return httpx.Response(200, request=request, content=sse.encode("utf-8"))

        async def run_err():
            adapter = local_ai.OpenAICompatAdapter("http://127.0.0.1:8080/v1")
            await adapter.stream_turn(
                [{"role": "user", "content": "hi"}], "sys", "m", [], lambda d: _append([], d)
            )

        with mock.patch.object(local_ai, "make_async_client",
                               lambda timeout: httpx.AsyncClient(transport=httpx.MockTransport(handler))):
            with self.assertRaises(local_ai.ContextLengthError) as ctx:
                asyncio.run(run_err())
        self.assertIn("context window", str(ctx.exception))

        self.assertIn("timed out", local_ai.friendly_local_error(httpx.ReadTimeout("timeout")))
        self.assertIn("closed the connection", local_ai.friendly_local_error(httpx.RemoteProtocolError("reset")))

    def test_stream_cancellation_cancels_provider_task(self):
        cancelled = False

        class _SlowProv:
            async def probe(self):
                return local_ai.ProviderStatus(configured=True, reachable=True, provider="ollama",
                                               base_url="http://127.0.0.1:11434")

            async def stream_turn(self, messages, system_text, model_id, tools, on_delta, model_info=None, *, on_thinking=None, thinking=False):
                nonlocal cancelled
                await on_delta("First ")
                try:
                    await asyncio.sleep(10)
                except asyncio.CancelledError:
                    cancelled = True
                    raise
                return local_ai.TurnResult(text="First ", stop_reason="end_turn")

        async def run():
            with mock.patch.object(chat, "provider", lambda: _SlowProv()):
                gen = chat.stream_chat([{"role": "user", "content": "hi"}], None, "m", title=None)
                first = await gen.__anext__()
                self.assertIn("First ", first)
                await gen.aclose()

        asyncio.run(run())
        self.assertTrue(cancelled)

    def test_model_profile_tiers_and_trimming(self):
        tiny = local_ai.ModelInfo(id="llama3.2:1b", name="llama3.2:1b", parameter_size="1.2B", context_length=2048, supports_tools=False)
        tiny_prof = local_ai.profile_for_model(tiny)
        self.assertEqual(tiny_prof.tier, "tiny")
        self.assertEqual(tiny_prof.num_ctx, 4096)
        self.assertEqual(tiny_prof.max_tools, 2)
        self.assertTrue(tiny_prof.compact_prompt)
        self.assertEqual(tiny.to_dict()["profile"]["tier"], "tiny")

        std = local_ai.ModelInfo(id="gemma4:e4b-it-qat", name="gemma4", parameter_size="4.3B", context_length=32768, supports_tools=True)
        std_prof = local_ai.profile_for_model(std)
        self.assertEqual(std_prof.tier, "standard")
        self.assertEqual(std_prof.num_ctx, 32768)
        self.assertEqual(std_prof.max_tools, 4)
        self.assertFalse(std_prof.compact_prompt)

        # Trimming must never orphan an assistant tool_calls message from its tool_result.
        tc = local_ai.ToolCall(id="c1", name="search_federal", arguments={"query": "x"})
        convo = [
            {"role": "user", "content": "oldest " + ("a" * 300)},
            {"role": "assistant", "content": "old reply " + ("b" * 300)},
            {"role": "assistant", "content": "", "tool_calls": [tc]},
            {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "c1", "name": "search_federal", "content": "hit"}]},
            {"role": "user", "content": "newest question"},
        ]
        trimmed = chat._trim_conversation(convo, 150)
        for idx, msg in enumerate(trimmed):
            if msg.get("tool_calls"):
                self.assertLess(idx + 1, len(trimmed))
                self.assertIsInstance(trimmed[idx + 1].get("content"), list)
        self.assertEqual(trimmed[-1]["content"], "newest question")

    def test_retry_once_before_first_delta_only(self):
        attempts = 0

        class _FlakyProv:
            async def probe(self):
                return local_ai.ProviderStatus(configured=True, reachable=True, provider="ollama",
                                               base_url="http://127.0.0.1:11434")

            async def stream_turn(self, messages, system_text, model_id, tools, on_delta, model_info=None, *, on_thinking=None, thinking=False):
                nonlocal attempts
                attempts += 1
                if attempts == 1:
                    raise httpx.ReadTimeout("cold start")
                await on_delta("Recovered after cold start.")
                return local_ai.TurnResult(
                    text="Recovered after cold start.",
                    stop_reason="end_turn",
                    usage={"input_tokens": 10, "output_tokens": 5},
                )

        async def run():
            out = []
            with mock.patch.object(chat, "provider", lambda: _FlakyProv()):
                async for line in chat.stream_chat([{"role": "user", "content": "hi"}], None, "m", title=None):
                    out.append(json.loads(line[6:]))
            return out

        events = asyncio.run(run())
        self.assertEqual(attempts, 2)
        self.assertTrue(any("Recovered after cold start." in e.get("text", "") for e in events))
        done_ev = [e for e in events if e.get("type") == "done"][-1]
        self.assertIn("sources", done_ev)
        self.assertGreaterEqual(done_ev["usage"]["duration_ms"], 1)
        self.assertGreater(done_ev["usage"]["tokens_per_sec"], 0)

    def test_api_rejects_unknown_model_with_400(self):
        from fastapi.testclient import TestClient
        from app.main import app

        client = TestClient(app)
        st = local_ai.ProviderStatus(
            configured=True,
            reachable=True,
            provider="ollama",
            base_url="http://127.0.0.1:11434",
            models=[local_ai.ModelInfo(id="gemma4:e4b-it-qat", name="gemma4", supports_tools=True)],
            default="gemma4:e4b-it-qat",
        )
        with mock.patch.object(chat, "provider_status", return_value=st):
            res = client.post("/api/ai/chat", json={
                "messages": [{"role": "user", "content": "hi"}],
                "model": "nonexistent-model",
            })
        self.assertEqual(res.status_code, 400)
        self.assertIn("not available", res.json()["detail"])

    def test_opt_in_thinking_streams_thinking_events_without_polluting_text(self):
        from fastapi.testclient import TestClient
        from app.main import app

        captured: list[dict] = []

        def handler(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/api/tags":
                return httpx.Response(200, request=request, json={
                    "models": [{
                        "model": "qwen3:8b",
                        "size": 5_000_000_000,
                        "details": {"parameter_size": "8B", "quantization_level": "Q4_0", "family": "qwen3"},
                        "capabilities": ["completion", "tools", "thinking"],
                    }]
                })
            if request.url.path == "/api/chat":
                body = json.loads(request.content.decode("utf-8"))
                captured.append(body)
                lines = [
                    json.dumps({"message": {"role": "assistant", "content": "", "thinking": "Step 1 reasoning."}}),
                    json.dumps({
                        "message": {"role": "assistant", "content": "Direct answer."},
                        "done": True,
                        "prompt_eval_count": 40,
                        "eval_count": 8,
                    }),
                ]
                return httpx.Response(200, request=request, content=("\n".join(lines) + "\n").encode("utf-8"))
            return httpx.Response(404, request=request)

        client = TestClient(app)
        with mock.patch.object(local_ai, "PROBING_ENABLED", True), \
             mock.patch.object(local_ai, "make_async_client",
                               lambda timeout: httpx.AsyncClient(transport=httpx.MockTransport(handler))):
            res = client.post("/api/ai/chat", json={
                "messages": [{"role": "user", "content": "Explain due process."}],
                "thinking": True,
            })
        self.assertEqual(res.status_code, 200)
        events = [json.loads(ln[6:]) for ln in res.text.splitlines() if ln.startswith("data: ")]
        self.assertTrue(captured and captured[0].get("think") is True)
        thinking_evs = [e for e in events if e.get("type") == "thinking"]
        self.assertEqual("".join(e.get("text", "") for e in thinking_evs), "Step 1 reasoning.")
        text_evs = [e for e in events if e.get("type") == "text"]
        self.assertNotIn("Step 1 reasoning.", "".join(e.get("text", "") for e in text_evs))
        self.assertIn("Direct answer.", "".join(e.get("text", "") for e in text_evs))


async def _append(dst: list[str], val: str) -> None:
    dst.append(val)
