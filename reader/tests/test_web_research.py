"""Campaign 022 — Perplexity external-web research tool, SSRF guard, cache/quota & admin console.

Hermetic: no test reaches the network. Upstream Perplexity calls go through
`httpx.MockTransport`; routes are driven through the FastAPI TestClient with `_call_perplexity`
patched where needed; hostnames in SSRF tests use a patched `_resolve_host`.
"""
from __future__ import annotations

import asyncio
import inspect
import json
import os
import shutil
import tempfile
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from unittest import mock

import httpx
from fastapi.testclient import TestClient

from app import chat, config, research_store, store, web_research
from app.main import app
from tests.base import HermeticTestCase
from tests.test_hosted import HostedCase

PPLX_KEY = "pplx-test-secret-key-9876"
LABEL = "External web — outside FRAMEWORK corpus"
T0 = datetime(2026, 12, 26, 12, 0, 0, tzinfo=timezone.utc)


def _run(coro: Any) -> Any:
    return asyncio.run(coro)


def _payload(answer: str = "External answer.", citations: list[Any] | None = None) -> dict[str, Any]:
    cites = citations if citations is not None else [
        {"title": "OSHA", "url": "https://www.osha.gov/laws-regs"},
        {"title": "Example", "url": "https://example.gov/doc"},
    ]
    annotations = [{"type": "url_citation", "url": c.get("url") if isinstance(c, dict) else c,
                    "title": c.get("title") if isinstance(c, dict) else ""} for c in cites]
    return {
        "id": "resp_1",
        "output_text": answer,
        "output": [{"type": "message", "content": [{"type": "output_text", "text": answer,
                                                     "annotations": annotations}]}],
        "citations": cites,
    }


def _transport(status: int = 200, body: Any = None, *, raw: bytes | None = None) -> tuple[httpx.MockTransport, list[httpx.Request]]:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if raw is not None:
            return httpx.Response(status, content=raw, headers={"content-type": "application/json"})
        return httpx.Response(status, json=body if body is not None else _payload())

    return httpx.MockTransport(handler), seen


class TempDataCase(HermeticTestCase):
    def setUp(self):
        super().setUp()
        self.tmp = Path(tempfile.mkdtemp(prefix="research-"))
        self.addCleanup(shutil.rmtree, self.tmp, True)
        p = mock.patch.object(config, "DATA_DIR", self.tmp)
        p.start()
        self.addCleanup(p.stop)
        store.reset_connections()
        self.addCleanup(store.reset_connections)

    def _env(self, **values: str) -> None:
        p = mock.patch.dict("os.environ", values)
        p.start()
        self.addCleanup(p.stop)

    def _enabled(self, **overrides: str) -> None:
        env = {"PERPLEXITY_ENABLED": "1", "PERPLEXITY_API_KEY": PPLX_KEY,
               "PERPLEXITY_DAILY_QUOTA": "5", "PERPLEXITY_CACHE_TTL_SEC": "3600"}
        env.update(overrides)
        self._env(**env)


class ResearchStoreTests(TempDataCase):
    def test_reads_never_create_the_store(self):
        self.assertIsNone(research_store.get_cached("k"))
        self.assertEqual(research_store.quota_used("u1", "2026-12-26"), 0)
        self.assertFalse(research_store.db_path().exists())

    def test_cache_roundtrip_and_ttl_expiry(self):
        research_store.put_cached("key-1", "web", "state law", {"answer": "A", "citations": []}, 3600, now=T0)
        hit = research_store.get_cached("key-1", now=T0 + timedelta(seconds=10))
        assert hit is not None
        self.assertEqual(hit["kind"], "web")
        self.assertEqual(hit["query_norm"], "state law")
        self.assertEqual(hit["payload"]["answer"], "A")
        self.assertIsNone(research_store.get_cached("key-1", now=T0 + timedelta(seconds=3601)))
        self.assertIsNone(research_store.get_cached("missing", now=T0))
        # ttl <= 0 stores nothing
        research_store.put_cached("key-2", "web", "x", {"answer": "B"}, 0, now=T0)
        self.assertIsNone(research_store.get_cached("key-2", now=T0))

    def test_quota_is_atomic_and_per_user_per_day(self):
        self.assertTrue(research_store.consume_quota("u1", "2026-12-26", 2))
        self.assertTrue(research_store.consume_quota("u1", "2026-12-26", 2))
        self.assertFalse(research_store.consume_quota("u1", "2026-12-26", 2))
        self.assertEqual(research_store.quota_used("u1", "2026-12-26"), 2)
        self.assertTrue(research_store.consume_quota("u2", "2026-12-26", 2))
        self.assertTrue(research_store.consume_quota("u1", "2026-12-27", 2))
        self.assertEqual(research_store.quota_remaining("u1", "2026-12-26", 2), 0)
        self.assertIsNone(research_store.quota_remaining("u1", "2026-12-26", 0))
        self.assertTrue(research_store.consume_quota("u3", "2026-12-26", 0))
        self.assertTrue(research_store.consume_quota("u3", "2026-12-26", 0))

    def test_concurrent_quota_consumption_never_exceeds_limit(self):
        with ThreadPoolExecutor(max_workers=8) as pool:
            results = list(pool.map(lambda _i: research_store.consume_quota("race", "2026-12-26", 3), range(10)))
        self.assertEqual(sum(1 for r in results if r), 3)
        self.assertEqual(research_store.quota_used("race", "2026-12-26"), 3)


class SSRFValidationTests(HermeticTestCase):
    def test_rejects_non_public_and_non_http_urls(self):
        blocked = [
            "", "   ", "http://localhost/", "http://localhost:8000/admin",
            "http://127.0.0.1/", "http://127.0.0.1:8000/", "http://169.254.169.254/latest/meta-data",
            "http://10.0.0.1/", "http://192.168.1.10/", "http://172.16.5.4/", "http://[::1]/",
            "http://[fe80::1]/", "http://[fc00::1]/", "http://0.0.0.0/", "http://224.0.0.1/",
            "http://100.64.0.1/", "http://[::ffff:127.0.0.1]/",
            "file:///etc/passwd", "javascript:alert(1)", "data:text/html,<h1>x</h1>",
            "ftp://example.gov/file", "http://user:pass@example.gov/", "http://intranet/",
            "http://2130706433/", "http://example.local/", "http://service.internal/",
            "http://something.home.arpa/", "https://example.com/" + "a" * 3000,
        ]
        for url in blocked:
            with self.subTest(url=url[:60]):
                with self.assertRaises(web_research.ResearchInvalidURLError):
                    web_research.validate_public_url(url)

    def test_accepts_public_literal_ip_and_hostname(self):
        self.assertEqual(web_research.validate_public_url("https://93.184.216.34/path?a=1"),
                         "https://93.184.216.34/path?a=1")
        self.assertEqual(web_research.validate_public_url("http://[2606:4700:4700::1111]/"),
                         "http://[2606:4700:4700::1111]/")
        with mock.patch.object(web_research, "_resolve_host", lambda host: ["93.184.216.34"]):
            self.assertEqual(web_research.validate_public_url("https://Example.gov/page"),
                             "https://Example.gov/page")

    def test_rejects_hostnames_resolving_to_non_public_ips_or_failing_dns(self):
        for resolved in (["10.0.0.5"], ["93.184.216.34", "127.0.0.1"], ["169.254.169.254"], ["::1"]):
            with mock.patch.object(web_research, "_resolve_host", lambda host, r=resolved: r):
                with self.assertRaises(web_research.ResearchInvalidURLError):
                    web_research.validate_public_url("https://example.gov/page")
        with mock.patch.object(web_research, "_resolve_host", lambda host: ["not-an-ip"]):
            with self.assertRaises(web_research.ResearchInvalidURLError):
                web_research.validate_public_url("https://example.gov/page")
        with mock.patch.object(web_research, "_resolve_host", side_effect=OSError("no dns")):
            with self.assertRaises(web_research.ResearchInvalidURLError):
                web_research.validate_public_url("https://example.gov/page")


class WebResearchClientTests(TempDataCase):
    def test_disabled_or_unconfigured_makes_zero_outbound_calls(self):
        # Default after HermeticTestCase env hygiene: disabled.
        status = web_research.status_payload("u1", now=T0)
        self.assertFalse(status["enabled"])
        self.assertFalse(status["configured"])
        self.assertFalse(status["available"])
        self.assertEqual(status["provenance"], "external_web")
        self.assertEqual(status["provenance_label"], LABEL)
        with mock.patch.object(web_research.httpx, "AsyncClient", side_effect=AssertionError("network called")):
            with self.assertRaises(web_research.ResearchDisabledError) as ctx:
                _run(web_research.search_web("u1", "state law", now=T0))
            self.assertEqual(ctx.exception.status, 503)
            self._env(PERPLEXITY_ENABLED="1")
            with self.assertRaises(web_research.ResearchDisabledError):
                _run(web_research.search_web("u1", "state law", now=T0))
            with self.assertRaises(web_research.ResearchDisabledError):
                _run(web_research.summarize_url("u1", "https://93.184.216.34/", now=T0))
            with self.assertRaises(web_research.ResearchDisabledError):
                _run(web_research.admin_research("29 CFR 1910", now=T0))
            self._env(PERPLEXITY_API_KEY=PPLX_KEY, PERPLEXITY_ENABLED="0")
            with self.assertRaises(web_research.ResearchDisabledError):
                _run(web_research.search_web("u1", "state law", now=T0))
        self.assertFalse(research_store.db_path().exists())

    def test_search_uses_fixed_endpoint_and_stamps_external_provenance(self):
        self._enabled()
        transport, seen = _transport(200, _payload("OSHA says X.", citations=[
            "https://www.osha.gov/laws-regs", "javascript:alert(1)",
            {"title": "Example", "url": "https://example.gov/doc"},
            {"title": "Bad scheme", "url": "data:text/html,x"}, "https://www.osha.gov/laws-regs",
        ]))
        result = _run(web_research.search_web("u1", "  State   LAW rules ", transport=transport, now=T0))
        self.assertEqual(len(seen), 1)
        request = seen[0]
        self.assertEqual(str(request.url), "https://api.perplexity.ai/v1/responses")
        self.assertEqual(request.method, "POST")
        self.assertEqual(request.headers["authorization"], f"Bearer {PPLX_KEY}")
        body = json.loads(request.content)
        self.assertEqual(body["model"], web_research.PERPLEXITY_MODEL)
        self.assertIn("State LAW rules", body["input"])
        self.assertNotIn("base_url", body)
        self.assertEqual(result["provenance"], "external_web")
        self.assertEqual(result["provenance_label"], LABEL)
        self.assertEqual(result["kind"], "web")
        self.assertEqual(result["answer"], "OSHA says X.")
        self.assertEqual([c["url"] for c in result["citations"]],
                         ["https://www.osha.gov/laws-regs", "https://example.gov/doc"])
        self.assertFalse(result["cached"])
        self.assertNotIn(PPLX_KEY, json.dumps(result))
        self.assertEqual(research_store.quota_used("u1", "2026-12-26"), 1)

    def test_cache_hit_returns_cached_without_burning_quota(self):
        self._enabled()
        transport, seen = _transport()
        first = _run(web_research.search_web("u1", "state law", transport=transport, now=T0))
        second = _run(web_research.search_web("u1", "  STATE   law ", transport=transport, now=T0))
        self.assertFalse(first["cached"])
        self.assertTrue(second["cached"])
        self.assertEqual(second["answer"], first["answer"])
        self.assertEqual(second["provenance"], "external_web")
        self.assertEqual(len(seen), 1)
        self.assertEqual(research_store.quota_used("u1", "2026-12-26"), 1)

    def test_quota_exhaustion_and_cached_repeat_still_free(self):
        self._enabled(PERPLEXITY_DAILY_QUOTA="1")
        transport, seen = _transport()
        _run(web_research.search_web("u1", "first query", transport=transport, now=T0))
        with self.assertRaises(web_research.ResearchQuotaError) as ctx:
            _run(web_research.search_web("u1", "second query", transport=transport, now=T0))
        self.assertEqual(ctx.exception.status, 429)
        self.assertIn("Daily web research limit", ctx.exception.message)
        self.assertEqual(len(seen), 1)
        again = _run(web_research.search_web("u1", "first query", transport=transport, now=T0))
        self.assertTrue(again["cached"])
        self.assertEqual(len(seen), 1)
        self.assertEqual(research_store.quota_used("u1", "2026-12-26"), 1)

    def test_cache_ttl_zero_always_calls_upstream(self):
        self._enabled(PERPLEXITY_CACHE_TTL_SEC="0")
        transport, seen = _transport()
        a = _run(web_research.search_web("u1", "same query", transport=transport, now=T0))
        b = _run(web_research.search_web("u1", "same query", transport=transport, now=T0))
        self.assertFalse(a["cached"])
        self.assertFalse(b["cached"])
        self.assertEqual(len(seen), 2)
        self.assertEqual(research_store.quota_used("u1", "2026-12-26"), 2)

    def test_summarize_validates_public_url_before_any_call(self):
        self._enabled()
        transport, seen = _transport(200, _payload("Page summary."))
        with self.assertRaises(web_research.ResearchInvalidURLError):
            _run(web_research.summarize_url("u1", "http://127.0.0.1/admin", transport=transport, now=T0))
        self.assertEqual(seen, [])
        self.assertEqual(research_store.quota_used("u1", "2026-12-26"), 0)
        result = _run(web_research.summarize_url("u1", "https://93.184.216.34/page",
                                                 "what changed?", transport=transport, now=T0))
        self.assertEqual(result["provenance"], "external_web")
        self.assertEqual(result["provenance_label"], LABEL)
        self.assertEqual(result["kind"], "url")
        self.assertEqual(result["url"], "https://93.184.216.34/page")
        self.assertEqual(len(seen), 1)
        body = json.loads(seen[0].content)
        self.assertIn("https://93.184.216.34/page", body["input"])
        self.assertIn("what changed?", body["input"])
        cached = _run(web_research.summarize_url("u1", "https://93.184.216.34/page",
                                                 "what changed?", transport=transport, now=T0))
        self.assertTrue(cached["cached"])
        self.assertEqual(len(seen), 1)

    def test_admin_research_uses_no_subscriber_quota_and_is_cached(self):
        self._enabled()
        transport, seen = _transport(200, _payload("Official page."))
        result = _run(web_research.admin_research("29 CFR 1910", task="verify", transport=transport, now=T0))
        self.assertEqual(result["provenance"], "external_web")
        self.assertEqual(result["kind"], "admin")
        self.assertEqual(result["task"], "verify")
        self.assertFalse(result["cached"])
        self.assertIn("Verify the official federal source", json.loads(seen[0].content)["input"])
        again = _run(web_research.admin_research("29 CFR 1910", task="verify", transport=transport, now=T0))
        self.assertTrue(again["cached"])
        self.assertEqual(len(seen), 1)
        self.assertEqual(research_store.quota_used("local", "2026-12-26"), 0)
        with self.assertRaises(web_research.ResearchInvalidInputError):
            _run(web_research.admin_research("x", task="bogus", transport=transport, now=T0))

    def test_upstream_errors_are_scrubbed(self):
        self._enabled()
        transport, _ = _transport(401, {"error": {"message": f"Incorrect API key: {PPLX_KEY} secret-body"}})
        with self.assertRaises(web_research.ResearchUpstreamError) as ctx:
            _run(web_research.search_web("u1", "q", transport=transport, now=T0))
        message = str(ctx.exception)
        self.assertIn("HTTP 401", message)
        self.assertNotIn(PPLX_KEY, message)
        self.assertNotIn("secret-body", message)
        self.assertIsNone(ctx.exception.__cause__)
        self.assertEqual(ctx.exception.status, 502)
        self.assertNotIn(PPLX_KEY, web_research.status_payload("u1", now=T0)["provenance_label"])

        def boom(request: httpx.Request) -> httpx.Response:
            raise httpx.ConnectError(f"failed with {PPLX_KEY}")

        with self.assertRaises(web_research.ResearchUpstreamError) as ctx:
            _run(web_research.search_web("u1", "q2", transport=httpx.MockTransport(boom), now=T0))
        self.assertIn("Couldn't reach Perplexity", str(ctx.exception))
        self.assertNotIn(PPLX_KEY, str(ctx.exception))
        self.assertIsNone(ctx.exception.__cause__)

        def slow(request: httpx.Request) -> httpx.Response:
            raise httpx.ReadTimeout("slow")

        with self.assertRaises(web_research.ResearchUpstreamError) as ctx:
            _run(web_research.search_web("u1", "q3", transport=httpx.MockTransport(slow), now=T0))
        self.assertIn("timed out", str(ctx.exception))

        for bad in (b"not json", json.dumps({"output": []}).encode()):
            transport_bad, _ = _transport(200, raw=bad)
            with self.assertRaises(web_research.ResearchUpstreamError) as ctx:
                _run(web_research.search_web("u1", f"bad-{len(bad)}", transport=transport_bad, now=T0))
            self.assertEqual(ctx.exception.status, 502)
            self.assertNotIn("secret", str(ctx.exception).lower())

    def test_choice_fallback_parsing(self):
        self._enabled()
        body = {"choices": [{"message": {"content": "Fallback answer"}}]}
        transport, _ = _transport(200, body)
        result = _run(web_research.search_web("u1", "fallback", transport=transport, now=T0))
        self.assertEqual(result["answer"], "Fallback answer")
        self.assertEqual(result["citations"], [])


class ResearchRoutesLocalTests(TempDataCase):
    def setUp(self):
        super().setUp()
        self.client = TestClient(app)

    def test_disabled_by_default_answers_503_everywhere(self):
        res = self.client.get("/api/research/status")
        self.assertEqual(res.status_code, 200)
        self.assertIn("no-store", res.headers.get("cache-control", ""))
        self.assertEqual((res.json()["enabled"], res.json()["configured"], res.json()["available"]),
                         (False, False, False))
        res = self.client.post("/api/research/web", json={"query": "state law"})
        self.assertEqual(res.status_code, 503)
        self.assertIn("disabled", res.json()["detail"].lower())
        res = self.client.post("/api/research/summarize", json={"url": "https://93.184.216.34/"})
        self.assertEqual(res.status_code, 503)
        self.assertFalse(research_store.db_path().exists())
        self.assertEqual(self.client.post("/api/admin/research", json={"query": "x"}).status_code, 404)

    def test_opt_in_routes_quota_cache_and_ssrf(self):
        self._enabled(PERPLEXITY_DAILY_QUOTA="2")
        calls: list[str] = []

        async def fake_call(prompt: str, *, transport: Any = None) -> tuple[str, list[dict[str, str]]]:
            calls.append(prompt)
            return "Web answer.", [{"title": "OSHA", "url": "https://www.osha.gov/laws-regs"},
                                   {"title": "Bad", "url": "javascript:alert(1)"}]

        with mock.patch.object(web_research, "_call_perplexity", fake_call):
            res = self.client.post("/api/research/web", json={"query": "state respirator law"})
            self.assertEqual(res.status_code, 200, res.text)
            payload = res.json()
            self.assertEqual(payload["provenance"], "external_web")
            self.assertEqual(payload["provenance_label"], LABEL)
            self.assertEqual(payload["citations"], [{"title": "OSHA", "url": "https://www.osha.gov/laws-regs"}])
            self.assertIn("no-store", res.headers.get("cache-control", ""))
            self.assertNotIn(PPLX_KEY, res.text)

            # A repeat is cached (no new upstream call), even after quota is used up.
            res2 = self.client.post("/api/research/web", json={"query": "state respirator law"})
            self.assertEqual(res2.status_code, 200)
            self.assertTrue(res2.json()["cached"])
            self.assertEqual(len(calls), 1)

            res3 = self.client.post("/api/research/web", json={"query": "second query"})
            self.assertEqual(res3.status_code, 200)
            self.assertEqual(len(calls), 2)
            res4 = self.client.post("/api/research/web", json={"query": "third query"})
            self.assertEqual(res4.status_code, 429)
            self.assertIn("Daily web research limit", res4.json()["detail"])

            # Still cached after quota exhaustion.
            res5 = self.client.post("/api/research/web", json={"query": "state respirator law"})
            self.assertEqual(res5.status_code, 200)
            self.assertTrue(res5.json()["cached"])

            # SSRF rejection answers 422 and never invokes the upstream.
            res6 = self.client.post("/api/research/summarize", json={"url": "http://169.254.169.254/latest/meta-data"})
            self.assertEqual(res6.status_code, 422)
            self.assertEqual(len(calls), 2)
            self.assertEqual(res6.json()["detail"], "Only public web addresses can be summarized (private, loopback and link-local addresses are blocked).")
            res7 = self.client.post("/api/research/summarize", json={"url": "file:///etc/passwd"})
            self.assertEqual(res7.status_code, 422)
            res8 = self.client.post("/api/research/web", json={"query": "   "})
            self.assertEqual(res8.status_code, 422)

            # Raise the limit so a public-URL summary can be exercised and consumes quota too.
            os.environ["PERPLEXITY_DAILY_QUOTA"] = "4"
            # Valid public literal URL summary works and is stamped external_web.
            res9 = self.client.post("/api/research/summarize",
                                    json={"url": "https://93.184.216.34/page", "question": "focus"})
            self.assertEqual(res9.status_code, 200, res9.text)
            self.assertEqual(res9.json()["kind"], "url")
            self.assertEqual(res9.json()["provenance"], "external_web")
            self.assertEqual(len(calls), 3)

        status = self.client.get("/api/research/status").json()
        self.assertTrue(status["enabled"] and status["configured"] and status["available"])
        self.assertEqual((status["daily_limit"], status["used"], status["remaining"]), (4, 3, 1))
        self.assertNotIn(PPLX_KEY, json.dumps(status))

    def test_upstream_error_response_is_scrubbed(self):
        self._enabled()
        with mock.patch.object(web_research, "_call_perplexity",
                               side_effect=web_research.ResearchUpstreamError("Perplexity returned HTTP 500. Try again later.")):
            res = self.client.post("/api/research/web", json={"query": "q"})
        self.assertEqual(res.status_code, 502)
        self.assertNotIn(PPLX_KEY, res.text)
        self.assertNotIn("boom", res.text)


class ChatHotLoopIsolationTests(TempDataCase):
    def test_chat_module_never_references_web_research(self):
        source = inspect.getsource(chat)
        self.assertNotIn("web_research", source)
        self.assertNotIn("perplexity", source.lower())

    def test_stream_chat_never_calls_web_research(self):
        async def forbidden(*args: Any, **kwargs: Any) -> Any:
            raise AssertionError("web_research called from chat.stream_chat")

        class _Adapter:
            async def stream_turn(self, **kwargs: Any) -> Any:
                yield {"type": "text", "text": "Corpus answer."}
                yield {"type": "final", "content": [{"type": "text", "text": "Corpus answer."}],
                       "stop_reason": "end_turn",
                       "usage": {"input_tokens": 3, "output_tokens": 2,
                                 "raw": {"input_tokens": 3, "output_tokens": 2}}}

            async def aclose(self) -> None:
                return None

        def fake_system(section_id: Any, *, title: Any = None, open_item: Any = None) -> str:
            return "SYSTEM"

        async def collect() -> list[str]:
            return [chunk async for chunk in chat.stream_chat(
                [{"role": "user", "content": "question"}], None, "m", provider="ollama", api_key="k")]

        with mock.patch.object(web_research, "search_web", forbidden), \
                mock.patch.object(web_research, "summarize_url", forbidden), \
                mock.patch.object(web_research, "admin_research", forbidden), \
                mock.patch.object(chat.llm, "get_adapter", lambda *a, **k: _Adapter()), \
                mock.patch.object(chat, "build_system", fake_system):
            chunks = _run(collect())
        joined = "\n".join(chunks)
        self.assertIn('"type": "done"', joined)
        self.assertIn("Corpus answer.", joined)


class HostedResearchTests(HostedCase):
    def setUp(self):
        super().setUp()
        self._env = mock.patch.dict("os.environ", {
            "PERPLEXITY_ENABLED": "1", "PERPLEXITY_API_KEY": PPLX_KEY,
            "PERPLEXITY_DAILY_QUOTA": "3", "PERPLEXITY_CACHE_TTL_SEC": "3600",
        })
        self._env.start()
        self.addCleanup(self._env.stop)
        self.admin = self.admin_client()
        self.member_client = self.member(self.admin, "researcher@example.com")

    def test_subscriber_can_use_research_with_csrf_but_not_admin_research(self):
        async def fake_call(prompt: str, *, transport: Any = None) -> tuple[str, list[dict[str, str]]]:
            return "Hosted answer.", [{"title": "OSHA", "url": "https://www.osha.gov/x"}]

        # Unsafe subscriber research call without CSRF is refused.
        with mock.patch.object(web_research, "_call_perplexity", fake_call):
            res = self.member_client.post("/api/research/web", json={"query": "hosted state law"})
            self.assertEqual(res.status_code, 403)
            res = self.member_client.post("/api/research/web", json={"query": "hosted state law"},
                                          headers=self.headers(self.member_client))
            self.assertEqual(res.status_code, 200, res.text)
            payload = res.json()
            self.assertEqual(payload["provenance"], "external_web")
            self.assertEqual(payload["provenance_label"], LABEL)
            self.assertNotIn(PPLX_KEY, res.text)
            status = self.member_client.get("/api/research/status").json()
            self.assertEqual((status["used"], status["remaining"]), (1, 2))
            # Admin research is admin-only: a subscriber gets 403.
            res = self.member_client.post("/api/admin/research", json={"query": "x", "task": "verify"},
                                          headers=self.headers(self.member_client))
            self.assertEqual(res.status_code, 403)
            res = self.member_client.post("/api/admin/research", json={"query": "x", "task": "verify"})
            self.assertEqual(res.status_code, 403)

            # Admin console endpoint works with CSRF and does not consume subscriber quota.
            res = self.admin.post("/api/admin/research", json={"query": "29 CFR 1910", "task": "verify"},
                                  headers=self.headers(self.admin))
            self.assertEqual(res.status_code, 200, res.text)
            admin_payload = res.json()
            self.assertEqual(admin_payload["provenance"], "external_web")
            self.assertEqual(admin_payload["kind"], "admin")
            self.assertEqual(admin_payload["task"], "verify")
            self.assertNotIn(PPLX_KEY, res.text)
            self.assertEqual(self.member_client.get("/api/research/status").json()["used"], 1)
            res = self.admin.post("/api/admin/research", json={"query": "29 CFR 1910", "task": "verify"},
                                  headers=self.headers(self.admin))
            self.assertTrue(res.json()["cached"])

    def test_hosted_research_status_is_per_account_and_has_no_secret(self):
        status = self.member_client.get("/api/research/status")
        self.assertEqual(status.status_code, 200)
        self.assertEqual(status.json()["remaining"], 3)
        self.assertNotIn(PPLX_KEY, status.text)
        self.assertEqual(self.admin.get("/api/research/status").json()["used"], 0)
