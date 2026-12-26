"""Campaign 020 — corpus mini-app contract, diff/follow tools and result cards.

Hermetic: packs are pure metadata; tool-card tests build a fake CFR Title 29 from
`tests/fake_titles.py` into a temp DATA_DIR; change rows are inserted with the change-log
store; thread persistence uses the existing `/api/threads` endpoints and a fake SSE stream.
"""
from __future__ import annotations

import json
from unittest import mock

from app import chat, changes_store, corpus_packs, follows_store, retrieval
from tests.test_changes import ChangesTestCase

CARD = {
    "v": 1, "corpus": "cfr", "kind": "section", "title": "§ 1910.134",
    "subtitle": "Title 29 · Part 1910", "citation": "29 CFR 1910.134",
    "route": "#/title/29/section/1910.134", "excerpt": "Respiratory protection.",
}


class ContractTests(ChangesTestCase):
    def test_packs_cover_all_six_corpora_with_five_capabilities(self):
        packs = corpus_packs.packs()
        self.assertEqual([p.corpus for p in packs], list(retrieval.FRAMEWORKS))
        direct = set()
        for pack in packs:
            with self.subTest(corpus=pack.corpus):
                self.assertEqual(set(pack.capabilities), set(corpus_packs.CAPABILITIES))
                self.assertIn(pack.follow_mode, ("direct", "routed"))
                for tools in pack.capabilities.values():
                    for tool in tools:
                        self.assertIn(tool, chat.TOOL_NAMES)
                if pack.follow_mode == "direct":
                    direct.add(pack.corpus)
                    self.assertTrue(pack.capabilities["follow"])
                else:
                    self.assertEqual(pack.capabilities["follow"], ())
                    self.assertIn("route to", pack.note)
                self.assertTrue(pack.route_pattern.startswith("#/"))
                self.assertIs(corpus_packs.pack_for(pack.corpus), pack)
        self.assertEqual(direct, {"cfr", "usc", "constitution"})
        with self.assertRaises(KeyError):
            corpus_packs.pack_for("nope")

    def test_prompt_describes_the_pack_contract(self):
        text = corpus_packs.describe_for_prompt()
        for pack in corpus_packs.packs():
            self.assertIn(pack.short, text)
            self.assertIn(pack.route_pattern, text)
        self.assertIn("follow: routed", text)
        self.assertIn("follow: follow_title", text)
        system = chat.build_system(None, title=29)[0]["text"]
        self.assertIn("Corpus mini-app packs (one orchestrator", system)
        self.assertIn("follow_title", system)
        self.assertIn("diff_title", system)

    def test_card_builders_bound_strings_and_reject_unsafe_routes(self):
        card = corpus_packs.make_card(
            "cfr", "section", title="x" * 400, citation="c" * 400, subtitle="s" * 400,
            excerpt="\x02bad\x03 " + "y" * 600, route="javascript:alert(1)")
        self.assertEqual(card["v"], 1)
        self.assertEqual(card["route"], "")
        self.assertLessEqual(len(card["title"]), corpus_packs.CARD_TITLE_MAX)
        self.assertLessEqual(len(card["subtitle"]), corpus_packs.CARD_SUBTITLE_MAX)
        self.assertLessEqual(len(card["citation"]), corpus_packs.CARD_CITATION_MAX)
        self.assertLessEqual(len(card["excerpt"]), corpus_packs.CARD_EXCERPT_MAX)
        self.assertNotIn("\x02", card["excerpt"])
        self.assertTrue(card["title"].endswith("…"))
        self.assertEqual(corpus_packs.safe_route("http://evil.example"), "")
        self.assertEqual(corpus_packs.safe_route("#/feed"), "#/feed")
        with self.assertRaises(ValueError):
            corpus_packs.make_card("not-a-corpus", "section", title="x")

    def test_card_from_hit_document_and_change(self):
        hit_card = corpus_packs.card_from_hit(
            "usc", citation="42 U.S.C. § 2000e-2", heading="Unlawful employment practices",
            route="#/usc/42/section/2000e-2", excerpt="It shall be an unlawful employment practice…")
        self.assertEqual((hit_card["corpus"], hit_card["kind"], hit_card["route"]),
                         ("usc", "section", "#/usc/42/section/2000e-2"))
        self.assertEqual(hit_card["title"], "Unlawful employment practices")
        self.assertEqual(hit_card["subtitle"], "United States Code")

        class Doc:
            framework = "constitution"
            citation = "U.S. Const. art. I, § 1"
            heading = "Article I, Section 1"
            route = "#/constitution/art1-s1"
            text = "All legislative Powers herein granted shall be vested…"

        doc_card = corpus_packs.card_from_document(Doc())
        self.assertEqual((doc_card["corpus"], doc_card["kind"], doc_card["route"]),
                         ("constitution", "provision", "#/constitution/art1-s1"))
        self.assertIn("All legislative Powers", doc_card["excerpt"])

        routed = corpus_packs.card_from_change({
            "corpus": "cfr", "kind": "routed", "source_corpus": "fr",
            "summary": "FR 91 FR 12345 — New respirator rule", "route": "#/news/fr/2026-00003",
            "follow_label": "29 CFR",
        })
        self.assertEqual((routed["kind"], routed["subtitle"]), ("change", "Federal Register"))
        self.assertEqual(routed["route"], "#/news/fr/2026-00003")
        section = corpus_packs.card_from_change({
            "corpus": "cfr", "kind": "amended", "edition_from": "e1", "edition_to": "e2",
            "part_label": "Part 1910", "summary": "§ 1910.134 — amended: added paragraph (b)",
            "route": "#/title/29/section/1910.134", "follow_label": "29 CFR",
        })
        self.assertIn("Edition e1 → e2", section["subtitle"])
        self.assertIn("Part 1910", section["subtitle"])


class ToolCardTests(ChangesTestCase):
    def test_search_read_list_and_federal_cards_carry_canonical_routes(self):
        self.build_cfr(29)
        out, summary, cards = chat.run_tool_cards(
            "search_regulations", {"query": "respirator", "title": 29}, default_title=29)
        self.assertTrue(out)
        self.assertIn("respirator", summary.lower())
        self.assertTrue(cards)
        for card in cards:
            self.assertEqual((card["corpus"], card["v"]), ("cfr", 1))
            self.assertTrue(card["route"].startswith("#/title/29/section/"), card["route"])
            self.assertIn("29 CFR", card["citation"])

        _out, _summary, sec_cards = chat.run_tool_cards(
            "read_section", {"section_id": "1910.134", "title": 29}, default_title=29)
        self.assertEqual(len(sec_cards), 1)
        self.assertEqual(sec_cards[0]["route"], "#/title/29/section/1910.134")
        self.assertEqual(sec_cards[0]["kind"], "section")
        self.assertIn("1910.134", sec_cards[0]["citation"])

        _out, _summary, part_cards = chat.run_tool_cards(
            "list_part", {"part": "1910", "title": 29}, default_title=29)
        self.assertEqual(len(part_cards), 1)
        self.assertEqual(part_cards[0]["route"], "#/title/29/part/1910")
        self.assertEqual((part_cards[0]["kind"], part_cards[0]["title"]), ("part", "Part 1910"))

        _out, _summary, fed_cards = chat.run_tool_cards(
            "search_federal", {"query": "respirator", "frameworks": ["cfr"]}, default_title=29)
        self.assertTrue(fed_cards)
        self.assertTrue(any(c["route"].startswith("#/title/29/section/") for c in fed_cards))

        _out, _summary, prov_cards = chat.run_tool_cards(
            "read_provision", {"ref": "29 CFR 1910.134"}, default_title=29)
        self.assertEqual(len(prov_cards), 1)
        self.assertEqual(prov_cards[0]["route"], "#/title/29/section/1910.134")

    def test_diff_title_reads_changes_and_refuses_unserved_titles(self):
        self.build_cfr(29)
        con = changes_store.connect()
        assert con is not None
        con.execute(
            "INSERT INTO changes (corpus, unit, section_id, part_id, kind, edition_from, edition_to, "
            "source_corpus, source_id, route, summary, detected_at) VALUES "
            "('cfr','29','1910.134','1910','amended','e1','e2','corpus','1910.134',"
            "'#/title/29/section/1910.134','§ 1910.134 — amended: added paragraph (b)',"
            "strftime('%Y-%m-%dT%H:%M:%S+00:00','now'))")
        con.commit()
        con.close()
        out, summary, cards = chat.run_tool_cards("diff_title", {"corpus": "cfr", "unit": "29", "days": 7})
        self.assertIn("1 recorded changes for 29 CFR", out)
        self.assertEqual(summary, "Found 1 changes for 29 CFR")
        self.assertEqual(len(cards), 1)
        self.assertEqual((cards[0]["kind"], cards[0]["route"]), ("change", "#/title/29/section/1910.134"))
        self.assertEqual(cards[0]["title"], "§ 1910.134 — amended: added paragraph (b)")
        self.assertIn("Edition e1 → e2", cards[0]["subtitle"])

        out2, summary2, cards2 = chat.run_tool_cards("diff_title", {"corpus": "cfr", "unit": "40"})
        self.assertIn("not served", out2)
        self.assertEqual(cards2, [])

    def test_follow_title_adds_to_callers_own_follows_only(self):
        self.build_cfr(29)
        out, summary, cards = chat.run_tool_cards(
            "follow_title", {"corpus": "cfr", "unit": "29"}, owner="acct-a")
        self.assertIn("Now following 29 CFR", out)
        self.assertEqual(summary, "Now following 29 CFR")
        self.assertEqual(len(cards), 1)
        self.assertEqual((cards[0]["kind"], cards[0]["route"], cards[0]["corpus"]), ("follow", "#/feed", "cfr"))
        self.assertIsNotNone(follows_store.get_follow("acct-a", "cfr", "29"))
        self.assertIsNone(follows_store.get_follow("acct-b", "cfr", "29"))

        _out2, summary2, cards2 = chat.run_tool_cards(
            "follow_title", {"corpus": "cfr", "unit": "29"}, owner="acct-a")
        self.assertEqual(summary2, "Already following 29 CFR")
        self.assertEqual(cards2[0]["route"], "#/feed")

        out3, _summary3, cards3 = chat.run_tool_cards(
            "follow_title", {"corpus": "cfr", "unit": "40"}, owner="acct-a")
        self.assertIn("Could not follow", out3)
        self.assertEqual(cards3, [])

    def test_tool_result_cards_persist_on_thread_messages(self):
        from fastapi.testclient import TestClient

        from app.main import app

        self.build_cfr(29)
        client = TestClient(app)
        env = mock.patch.dict("os.environ", {"ANTHROPIC_API_KEY": "test-key-1234567890"})
        env.start()
        self.addCleanup(env.stop)
        tid = client.post("/api/threads", json={"title": "Cards"}).json()["id"]

        async def fake_stream(messages, section_id, model, title=None, open_item=None,
                              on_usage=None, owner="local", provider=None, api_key=None, key_source="platform"):
            yield 'data: {"type": "text", "text": "See the card."}\n\n'
            yield "data: " + json.dumps({
                "type": "tool_result", "name": "read_section", "summary": "Read § 1910.134", "cards": [CARD],
            }) + "\n\n"
            yield 'data: {"type": "done", "usage": {}}\n\n'

        body = {"messages": [{"role": "user", "content": "Show 1910.134"}], "model": "m", "thread_id": tid}
        with mock.patch.object(chat, "stream_chat", fake_stream):
            res = client.post("/api/29/chat", json=body)
        self.assertEqual(res.status_code, 200, res.text)
        thread = client.get(f"/api/threads/{tid}").json()
        assistant = [m for m in thread["messages"] if m["role"] == "assistant"][-1]
        self.assertEqual(assistant["content"], "See the card.")
        self.assertEqual(assistant["meta"]["cards"][0]["route"], "#/title/29/section/1910.134")
