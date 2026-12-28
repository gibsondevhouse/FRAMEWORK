"""Tests for the assistant controller, context management, fallback, and /api/assistant/* ledger."""
from __future__ import annotations

import asyncio
import shutil
import tempfile
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from app import accounts, chat, chats_store, config, llm, research_store, workspaces_store
from app.main import app
from tests.base import HermeticTestCase


class _FakeAdapter:
    def __init__(self, script):
        self._script = list(script)
        self.calls = []

    async def stream_turn(self, *, model, system, messages, tools, max_tokens):
        self.calls.append({"model": model, "system": system, "messages": messages, "max_tokens": max_tokens})
        step = self._script.pop(0)
        if isinstance(step, Exception):
            raise step
        for ev in step:
            yield ev

    async def aclose(self):
        return None


class AssistantControllerTests(HermeticTestCase):
    def setUp(self):
        super().setUp()
        self.tmp = Path(tempfile.mkdtemp(prefix="fw-ctrl-"))
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        p = mock.patch.object(config, "DATA_DIR", self.tmp)
        p.start()
        self.addCleanup(p.stop)
        self.client = TestClient(app)

    def test_reads_never_create_chats_db_and_settings_validate_and_persist(self):
        res = self.client.get("/api/assistant/settings")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["settings"]["provider_priority"], "ollama_first")
        self.assertFalse(chats_store.db_path().exists())

        usage_res = self.client.get("/api/assistant/usage")
        self.assertEqual(usage_res.status_code, 200)
        self.assertEqual(usage_res.json()["all_time"]["total_tokens"], 0)
        self.assertFalse(chats_store.db_path().exists())

        # Invalid field rejected loudly
        bad = self.client.put("/api/assistant/settings", json={"bogus": True})
        self.assertEqual(bad.status_code, 422)

        put = self.client.put("/api/assistant/settings", json={
            "provider_priority": "openrouter_first",
            "auto_fallback": False,
            "max_tool_rounds": 6,
            "max_output_tokens": 4096,
            "max_history_turns": 12,
            "overflow_strategy": "sliding_window",
            "include_workspace_pins": True,
            "daily_token_cap": 100000,
            "monthly_token_cap": 500000,
            "cap_mode": "hard",
        })
        self.assertEqual(put.status_code, 200)
        s = put.json()["settings"]
        self.assertEqual(s["provider_priority"], "openrouter_first")
        self.assertFalse(s["auto_fallback"])
        self.assertEqual(s["max_tool_rounds"], 6)
        self.assertEqual(s["max_output_tokens"], 4096)
        self.assertEqual(s["max_history_turns"], 12)
        self.assertEqual(s["overflow_strategy"], "sliding_window")
        self.assertTrue(s["include_workspace_pins"])
        self.assertEqual(s["daily_token_cap"], 100000)
        self.assertEqual(s["cap_mode"], "hard")

    def test_context_compaction_and_sliding_window(self):
        msgs = []
        for i in range(10):
            msgs.append({"role": "user", "content": f"Question {i} about 29 CFR § 1910.{100 + i}"})
            msgs.append({"role": "assistant", "content": f"Answer {i} citing 42 U.S.C. § {2000 + i}"})

        kept_c, summary, dropped_c = chat.manage_conversation_context(
            msgs, max_turns=6, max_chars=50000, strategy="compact"
        )
        self.assertEqual(len(kept_c), 6)
        self.assertEqual(kept_c[0]["role"], "user")
        self.assertEqual(dropped_c, 14)
        self.assertIsNotNone(summary)
        self.assertIn("<earlier_conversation_summary>", summary)
        self.assertIn("29 CFR § 1910.100", summary)
        self.assertIn("42 U.S.C. § 2000", summary)

        kept_s, no_summary, dropped_s = chat.manage_conversation_context(
            msgs, max_turns=6, max_chars=50000, strategy="sliding_window"
        )
        self.assertEqual(len(kept_s), 6)
        self.assertIsNone(no_summary)
        self.assertEqual(dropped_s, 14)

    def test_workspace_pins_exclude_private_notes(self):
        workspaces_store.merge([{
            "id": "ws1",
            "name": "Safety Audit",
            "updated_at": "2026-12-25T00:00:00Z",
            "sections": [{
                "tier": "cfr",
                "title": 29,
                "id": "1910.135",
                "label": "§ 1910.135",
                "heading": "Head protection",
                "note": "SECRET_PRIVATE_NOTE_DO_NOT_SEND",
            }],
        }], user_id="local")

        block, count = chat.build_workspace_pins_block("local")
        self.assertEqual(count, 1)
        self.assertIsNotNone(block)
        self.assertIn("29 CFR § 1910.135", block)
        self.assertIn("Head protection", block)
        self.assertNotIn("SECRET_PRIVATE_NOTE_DO_NOT_SEND", block)

    def test_auto_fallback_and_usage_ledger_export_reset(self):
        primary = _FakeAdapter([llm.ProviderError("ollama unavailable", provider="ollama")])
        fallback = _FakeAdapter([[
            {"type": "text", "text": "Fallback reply."},
            {"type": "final", "content": [{"type": "text", "text": "Fallback reply."}],
             "stop_reason": "end_turn", "usage": {"input_tokens": 110, "output_tokens": 40}},
        ]])
        recorded = []

        def fake_adapter(provider, api_key=None):
            return primary if provider == "ollama" else fallback

        async def run():
            out = []
            with mock.patch.object(llm, "get_adapter", side_effect=fake_adapter):
                async for chunk in chat.stream_chat(
                    [{"role": "user", "content": "Hello"}],
                    None,
                    "ollama-model",
                    provider="ollama",
                    api_key="k1",
                    fallback_target=("openrouter", "or-model", "k2", "platform"),
                    on_turn_complete=lambda p, m, s, i, o, t: recorded.append((p, m, s, i, o, t)),
                ):
                    out.append(chunk)
            return "".join(out)

        stream_text = asyncio.run(run())
        self.assertIn('"fallback_provider": "openrouter"', stream_text)
        self.assertIn("Fallback reply.", stream_text)
        self.assertEqual(recorded, [("openrouter", "or-model", "platform", 110, 40, 0)])

        chats_store.record_assistant_usage(
            "local", provider="openrouter", model="or-model", input_tokens=110, output_tokens=40, tool_calls=2
        )
        usage = self.client.get("/api/assistant/usage").json()
        self.assertEqual(usage["all_time"]["total_tokens"], 150)
        self.assertEqual(usage["by_provider"][0]["provider"], "openrouter")
        self.assertEqual(usage["by_model"][0]["tool_calls"], 2)
        self.assertEqual(usage["month_by_model"][0]["model"], "or-model")
        self.assertEqual(usage["daily_by_model"][0]["model"], "or-model")
        self.assertEqual(usage["daily_by_model"][0]["total_tokens"], 150)

        csv_res = self.client.get("/api/assistant/usage/export?format=csv")
        self.assertEqual(csv_res.status_code, 200)
        self.assertIn("openrouter,or-model", csv_res.text)

        json_res = self.client.get("/api/assistant/usage/export?format=json")
        self.assertEqual(json_res.status_code, 200)
        self.assertEqual(json_res.json()["summary"]["all_time"]["total_tokens"], 150)

        reset_res = self.client.delete("/api/assistant/usage")
        self.assertEqual(reset_res.status_code, 200)
        self.assertEqual(self.client.get("/api/assistant/usage").json()["all_time"]["total_tokens"], 0)

    def test_hard_and_soft_budget_caps_and_research_cache_clear(self):
        chats_store.record_assistant_usage("local", provider="ollama", model="m", input_tokens=800, output_tokens=400)
        self.client.put("/api/assistant/settings", json={"daily_token_cap": 1000, "cap_mode": "hard"})
        with mock.patch.dict("os.environ", {"OLLAMA_API_KEY": "test-ollama-key-1234"}):
            res = self.client.post("/api/29/chat", json={"messages": [{"role": "user", "content": "hi"}], "model": "m"})
            self.assertEqual(res.status_code, 429)
            self.assertIn("Daily assistant token budget reached", res.json()["detail"])

        research_store.put_cached("k1", "web", "heat rule", {"answer": "ok"}, ttl_sec=3600)
        self.assertEqual(research_store.usage_stats("local")["cached_entries"], 1)
        clr = self.client.delete("/api/assistant/research-cache")
        self.assertEqual(clr.status_code, 200)
        self.assertEqual(clr.json()["removed"], 1)
        self.assertEqual(research_store.usage_stats("local")["cached_entries"], 0)

    def test_hosted_subscriber_isolation_and_csv_escape(self):
        host = "https://fw.example.test"
        with mock.patch.dict("os.environ", {
            "FRAMEWORK_HOSTED": "1",
            "PUBLIC_BASE_URL": host,
            "HOSTED_TRIAL_DAYS": "14",
        }):
            admin = accounts.create_user(
                "admin@example.test", "correct-horse-battery", role="admin", email_verified=True, comp_access=True
            )
            sub_a = accounts.create_user(
                "sub-a@example.test", "correct-horse-battery", email_verified=True, comp_access=True
            )
            sub_b = accounts.create_user(
                "sub-b@example.test", "correct-horse-battery", email_verified=True, comp_access=True
            )
            s_admin = accounts.create_session(admin["id"])
            s_a = accounts.create_session(sub_a["id"])
            s_b = accounts.create_session(sub_b["id"])

            c_admin = TestClient(app, base_url=host, cookies={accounts.SESSION_COOKIE: s_admin["token"]})
            c_a = TestClient(app, base_url=host, cookies={accounts.SESSION_COOKIE: s_a["token"]})
            c_b = TestClient(app, base_url=host, cookies={accounts.SESSION_COOKIE: s_b["token"]})

            put_a = c_a.put(
                "/api/assistant/settings",
                json={"provider_priority": "openrouter_first", "daily_token_cap": 12345},
                headers={"X-CSRF-Token": s_a["csrf"]},
            )
            self.assertEqual(put_a.status_code, 200)
            self.assertEqual(c_a.get("/api/assistant/settings").json()["settings"]["provider_priority"], "openrouter_first")
            self.assertEqual(c_b.get("/api/assistant/settings").json()["settings"]["provider_priority"], "ollama_first")

            chats_store.record_assistant_usage(
                str(sub_a["id"]), provider="openrouter", model="=1+1", input_tokens=50, output_tokens=25
            )
            self.assertEqual(c_a.get("/api/assistant/usage").json()["all_time"]["total_tokens"], 75)
            self.assertEqual(c_b.get("/api/assistant/usage").json()["all_time"]["total_tokens"], 0)

            csv_res = c_a.get("/api/assistant/usage/export?format=csv")
            self.assertEqual(csv_res.status_code, 200)
            self.assertIn("'=1+1", csv_res.text)

            del_b = c_b.delete("/api/assistant/usage", headers={"X-CSRF-Token": s_b["csrf"]})
            self.assertEqual(del_b.status_code, 200)
            self.assertEqual(c_a.get("/api/assistant/usage").json()["all_time"]["total_tokens"], 75)

            research_store.put_cached("k2", "web", "rule", {"answer": "ok"}, ttl_sec=3600)
            self.assertEqual(
                c_a.delete("/api/assistant/research-cache", headers={"X-CSRF-Token": s_a["csrf"]}).status_code,
                403,
            )
            self.assertEqual(
                c_admin.delete("/api/assistant/research-cache", headers={"X-CSRF-Token": s_admin["csrf"]}).status_code,
                200,
            )
            self.assertEqual(research_store.usage_stats("local")["cached_entries"], 0)
