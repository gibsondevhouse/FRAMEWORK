"""Campaign 019 — `/api/threads` chat threads and chat-turn persistence (`chats.sqlite3`).

Local mode covers the store + endpoints and chat persistence; hosted mode covers account
scoping, CSRF, the assistant cap interplay and cascade deletion with the account.
"""
from __future__ import annotations

import shutil
import tempfile
import zipfile
from pathlib import Path
from unittest import mock

from app import accounts, backup, build, chat, chats_store, config, library, store
from tests import fake_titles
from tests.base import HermeticTestCase
from tests.test_hosted import HostedCase


async def _fake_stream(messages, section_id, model, title=None, open_item=None, on_usage=None, owner="local",
                       provider=None, api_key=None, key_source="platform"):
    yield 'data: {"type": "context_manifest", "open": null, "workspace_notes_sent": false}\n\n'
    yield 'data: {"type": "text", "text": "Hello "}\n\n'
    yield 'data: {"type": "text", "text": "there."}\n\n'
    yield 'data: {"type": "done", "usage": {"input_tokens": 1, "output_tokens": 2}}\n\n'


class LocalThreadTests(HermeticTestCase):
    def setUp(self):
        super().setUp()
        self.tmp = Path(tempfile.mkdtemp(prefix="threads-"))
        self.addCleanup(shutil.rmtree, self.tmp, True)
        p = mock.patch.object(config, "DATA_DIR", self.tmp)
        p.start()
        self.addCleanup(p.stop)
        store.reset_connections()
        self.addCleanup(store.reset_connections)
        from fastapi.testclient import TestClient

        from app.main import app

        self.client = TestClient(app)
        os_env = mock.patch.dict("os.environ", {"ANTHROPIC_API_KEY": "test-key-1234567890"})
        os_env.start()
        self.addCleanup(os_env.stop)

    def test_reads_never_create_the_store(self):
        self.assertEqual(chats_store.list_threads(), [])
        self.assertEqual(self.client.get("/api/threads").json(), {"threads": [], "count": 0})
        self.assertFalse(chats_store.db_path().exists())

    def test_thread_crud_pin_context_and_ownership(self):
        res = self.client.post("/api/threads", json={"title": "Respirators", "kind": "chat"})
        self.assertEqual(res.status_code, 201, res.text)
        tid = res.json()["id"]
        self.assertEqual(res.json()["title"], "Respirators")
        self.assertEqual(res.json()["message_count"], 0)
        self.assertEqual(self.client.get("/api/threads").json()["count"], 1)

        res = self.client.patch(f"/api/threads/{tid}", json={"pinned": True, "context": {"title": 29}})
        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.json()["pinned"])
        self.assertEqual(res.json()["context"], {"title": 29})

        # A second thread listed after the pinned one.
        self.client.post("/api/threads", json={"title": "Second"})
        listed = self.client.get("/api/threads").json()["threads"]
        self.assertEqual([t["title"] for t in listed], ["Respirators", "Second"])
        self.assertEqual(self.client.get("/api/threads").headers["cache-control"], "no-store")

        # Foreign user scope: same store, different owner -> invisible and undeletable.
        chats_store.create_thread("other-account", title="Not mine", thread_id="foreign1")
        self.assertEqual(self.client.get("/api/threads/foreign1").status_code, 404)
        self.assertEqual(self.client.patch("/api/threads/foreign1", json={"title": "x"}).status_code, 404)
        self.assertEqual(self.client.delete("/api/threads/foreign1").status_code, 404)
        self.assertEqual(self.client.get("/api/threads/foreign1/export").status_code, 404)

        res = self.client.delete(f"/api/threads/{tid}")
        self.assertEqual(res.json(), {"deleted": True})
        self.assertEqual(self.client.get(f"/api/threads/{tid}").status_code, 404)

    def test_validation_and_exports(self):
        self.assertEqual(self.client.post("/api/threads", json={"kind": "Bad Kind!"}).status_code, 422)
        self.assertEqual(self.client.post("/api/threads", json={"title": "x" * 300}).status_code, 422)
        tid = self.client.post("/api/threads", json={}).json()["id"]
        first = chats_store.append_message("local", tid, "user", "What does § 1910.134 say?")
        second = chats_store.append_message("local", tid, "assistant", "It covers respirators.")
        self.assertEqual(first["role"], "user")
        self.assertEqual(second["role"], "assistant")
        # Auto-title from the first user message when the thread still has the default title.
        thread = self.client.get(f"/api/threads/{tid}").json()
        self.assertEqual(thread["title"], "What does § 1910.134 say?")
        self.assertEqual([m["role"] for m in thread["messages"]], ["user", "assistant"])

        res = self.client.get(f"/api/threads/{tid}/export?format=json")
        self.assertEqual(res.status_code, 200)
        self.assertIn("attachment;", res.headers["content-disposition"])
        self.assertIn("thread-", res.headers["content-disposition"])
        self.assertEqual(res.json()["messages"][0]["content"], "What does § 1910.134 say?")
        self.assertEqual(res.headers["cache-control"], "no-store")
        res = self.client.get(f"/api/threads/{tid}/export?format=md")
        self.assertEqual(res.status_code, 200)
        self.assertIn("## User", res.text)
        self.assertIn("## Assistant", res.text)
        self.assertEqual(self.client.get(f"/api/threads/{tid}/export?format=pdf").status_code, 422)

        # Deleting a thread takes its messages with it.
        self.client.delete(f"/api/threads/{tid}")
        self.assertEqual(chats_store.list_threads(), [])

    def test_chat_with_thread_id_persists_the_turn(self):
        tid = self.client.post("/api/threads", json={"title": "Talk"}).json()["id"]
        body = {"messages": [{"role": "user", "content": "Explain 1910.134"}], "model": "m", "thread_id": tid}
        with mock.patch.object(chat, "stream_chat", _fake_stream):
            res = self.client.post("/api/29/chat", json=body)
        self.assertEqual(res.status_code, 200, res.text)
        self.assertIn('"type": "text"', res.text)
        thread = self.client.get(f"/api/threads/{tid}").json()
        self.assertEqual([(m["role"], m["content"]) for m in thread["messages"]],
                         [("user", "Explain 1910.134"), ("assistant", "Hello there.")])
        self.assertEqual(thread["message_count"], 2)

        # Legacy /api/chat persists too.
        body2 = {"messages": [{"role": "user", "content": "Again"}], "model": "m", "thread_id": tid}
        with mock.patch.object(chat, "stream_chat", _fake_stream):
            res = self.client.post("/api/chat", json=body2)
        self.assertEqual(res.status_code, 200)
        self.assertEqual(len(self.client.get(f"/api/threads/{tid}").json()["messages"]), 4)

        # Foreign/missing thread -> 404 and nothing persisted anywhere.
        bad = {"messages": [{"role": "user", "content": "sneak"}], "model": "m", "thread_id": "missing-thread"}
        with mock.patch.object(chat, "stream_chat", _fake_stream):
            res = self.client.post("/api/29/chat", json=bad)
        self.assertEqual(res.status_code, 404)
        self.assertEqual([t["id"] for t in chats_store.list_threads()], [tid])
        self.assertEqual(chats_store.get_thread("local", "missing-thread"), None)

    def test_chat_without_thread_id_persists_nothing(self):
        body = {"messages": [{"role": "user", "content": "no thread"}], "model": "m"}
        with mock.patch.object(chat, "stream_chat", _fake_stream):
            res = self.client.post("/api/29/chat", json=body)
        self.assertEqual(res.status_code, 200)
        self.assertFalse(chats_store.db_path().exists())

    def test_threads_live_in_critical_backup(self):
        tid = self.client.post("/api/threads", json={"title": "Backed up"}).json()["id"]
        chats_store.append_message("local", tid, "user", "keep me")
        arc = Path(backup.create(out=self.tmp / "crit.zip", only="critical")["path"])
        with zipfile.ZipFile(arc) as zf:
            self.assertIn("chats.sqlite3", zf.namelist())


class HostedThreadTests(HostedCase):
    def setUp(self):
        super().setUp()
        env = mock.patch.dict("os.environ", {"ANTHROPIC_API_KEY": "test-key-1234567890"})
        env.start()
        self.addCleanup(env.stop)

    def _install_title(self) -> None:
        with mock.patch.object(build, "fetch_json", fake_titles.fake_fetch_json), \
                mock.patch.object(build, "download_stream", fake_titles.fake_download), \
                mock.patch.object(build, "log", lambda _msg: None), \
                mock.patch.object(library, "ecfr_titles",
                                  lambda refresh=False: fake_titles.fake_fetch_json(None, "/titles.json")["titles"]):
            library._structures.clear()
            build.build(29, force=True)
        store.reset_connections()

    def test_threads_are_scoped_per_account_and_csrf_protected(self):
        admin = self.admin_client()
        alice = self.member(admin, "alice@example.com")
        bob = self.member(admin, "bob@example.com")

        # Unsafe call without the CSRF header is refused in hosted mode.
        res = alice.post("/api/threads", json={"title": "No csrf"})
        self.assertEqual(res.status_code, 403)

        res = alice.post("/api/threads", json={"title": "Alice thread"}, headers=self.headers(alice))
        self.assertEqual(res.status_code, 201, res.text)
        tid = res.json()["id"]
        alice_uid = alice.get("/api/auth/session").json()["user"]["id"]
        # Persist a turn through the member's own account id.
        self.assertIsNotNone(chats_store.append_message(str(alice_uid), tid, "user", "Alice asks"))
        self.assertEqual(alice.get("/api/threads").json()["count"], 1)
        self.assertEqual(bob.get("/api/threads").json()["count"], 0)
        self.assertEqual(bob.get(f"/api/threads/{tid}").status_code, 404)
        self.assertEqual(bob.delete(f"/api/threads/{tid}", headers=self.headers(bob)).status_code, 404)

        # Chat turn persistence in hosted mode (no assistant cap configured).
        self._install_title()
        body = {"messages": [{"role": "user", "content": "Hosted question"}], "model": "m", "thread_id": tid}
        with mock.patch.object(chat, "stream_chat", _fake_stream):
            res = alice.post("/api/29/chat", json=body, headers=self.headers(alice))
        self.assertEqual(res.status_code, 200, res.text)
        thread = alice.get(f"/api/threads/{tid}").json()
        self.assertEqual([m["role"] for m in thread["messages"]], ["user", "user", "assistant"])
        self.assertEqual(thread["messages"][-1]["content"], "Hello there.")

        # Deleting the account cascades to its threads.
        self.assertTrue(accounts.delete_user(int(alice_uid)))
        self.assertEqual(chats_store.get_thread(str(alice_uid), tid), None)
        self.assertEqual(bob.get(f"/api/threads/{tid}").status_code, 404)
