# Campaign 020: Corpus Mini-App Contract — Tool Packs, Deep Links & Result Cards

## Metadata

- Milestone: M8 — Hosted Feed Service · Automated Ingest, Follows & Chat-First Shell
- Linear issue: `DEV-154` (`[HOST-5]`)
- Domain: full-stack
- Lifecycle: validation
- Status: pr-ready
- Owner: TBD
- Source revision: `4a48131` (`dev`, with 016–019 merged and 018 archived; `019`'s chat-first home and `017`'s change log are in place)
- Target: `reader/app/corpus_packs.py` *(new)*, `reader/app/chat.py`, `reader/app/routers/chat.py`, `reader/tests/test_corpus_packs.py` *(new)*, `reader/tests/test_hosted.py`, `reader/tests/test_threads.py`, `reader/tests/snapshots/sse_chat_*.json`, `reader/frontend/src/state.ts`, `reader/frontend/src/core/chat_stream.ts`, `reader/frontend/src/components/result_cards.ts` *(new)*, `reader/frontend/src/styles/16_cards.css` *(new)*, `reader/frontend/src/styles/styles.css`, `reader/frontend/src/components/chat.ts`, `reader/frontend/src/views/chat_home.ts`, `reader/frontend/tests/unit.test.ts`, `reader/tests/test_hosted_browser.py`, `reader/static/dist/`, plus docs (`reader/API.md`, `CLAUDE.md`, `README.md`, `reader/README.md`)
- Branch or PR: `feat/c020-corpus-mini-app-contract`
- Depends on: `016` (`merged`), `017` (`merged`), `018` (`merged`), `019` (`merged`)
- Line budget: 2,000 changed lines (900 + 1,100)

## Description

Give every federal corpus one explicit mini-app contract: a `CorpusPack` declares its capabilities
(search / list / read / diff / follow), its tool names, its follow mode (`direct` for CFR, U.S.C. and
the Constitution; `routed` for Federal Register, Public Laws and Unified Agenda, which route to the
followed titles) and its canonical deep-link pattern. One orchestrator (`chat.py`) stays the only
agent: it calls the packs' tools, adds `diff_title` (reads `changes.sqlite3`) and `follow_title`
(follows a served title for the caller's own account), and returns structured **result cards** on
every tool result. Cards carry a canonical `#/` deep link and render in both the reader sidebar chat
and the chat-first home; completed turns persist cards in `chat_messages.meta_json` so thread reloads
keep them. Prose still narrates; every claim can open the exact section.

## Source evidence

- `reader/app/retrieval.py` — `FRAMEWORKS`, `Hit.route`, `Document.route`, `search`, `read`.
- `reader/app/ids.py` — `from_store_key`, `to_route`, `to_citation`.
- `reader/app/chat.py` — `TOOLS`, `run_tool`, `_search_federal`, `_read_provision`, `build_system`, `stream_chat`, `sse`.
- `reader/app/routers/chat.py` — `_persisting_stream` (stores assistant reply and thread meta).
- `reader/app/follows.py` — `served_target`, `add_follow`; `reader/app/changes_store.py` — `query_changes`.
- `reader/frontend/src/core/chat_stream.ts` (`ChatStreamEvent`), `components/chat.ts` (`handleEvent`, `assistantMsgEl`), `views/chat_home.ts` (`sendMessage`, `paintMessages`, `openThread`).
- `reader/tests/test_api_snapshots.py:429-436` `sse_chat_*` snapshots; `reader/frontend/tests/unit.test.ts` bundler.

## Scope

### Stage 001 — Pack Contract, Diff/Follow Tools, Cards & SSE (900 lines)
- **Part 001 (360 lines):** `reader/app/corpus_packs.py` *(new)*: `CorpusPack` dataclass (`corpus`, `label`, `short`, `follow_mode`, `capabilities` dict with the five keys, `route_pattern`, `note`), `PACKS` for all six corpora, `packs()`, `pack_for()`, `describe_for_prompt()`, `make_card()` (validated `#/` route, bounded strings, `v: 1`), `card_from_hit()`, `card_from_document()`, `card_from_change()`.
- **Part 002 (320 lines):** `reader/app/chat.py`: add `diff_title` and `follow_title` tools; `_diff_title` (served target check, `changes_store.query_changes`, summary + up to 8 change cards), `_follow_title` (calls `follows.add_follow` for the caller's owner, returns a `#/feed` follow card); `run_tool(name, args, default_title=None, owner="local")` keeps its 2-tuple; new `run_tool_cards(...) -> (output, summary, cards)` builds cards for search/read/list tools via structured re-query and tolerates card failures; `build_system` appends the pack contract; `stream_chat(..., owner="local")` emits `cards` on `tool_result` only when non-empty; `routers/chat.py` passes `owner=owner` and `_persisting_stream` saves collected cards in the assistant message's `meta` (`{"cards": [...]}`).
- **Part 003 (220 lines):** `reader/tests/test_corpus_packs.py` *(new)*: pack contract (six corpora, five capabilities, follow modes), `make_card` bounds/route validation, `run_tool_cards` for search/read/list/diff/follow against fake Title 29, not-served errors, SSE `tool_result.cards`, and thread persistence of cards; update fake-stream signatures in `test_hosted.py` / `test_threads.py`; refresh `sse_chat_legacy`/`sse_chat_title` snapshots for the intended payload extension.

### Stage 002 — Result-Card UI, Thread Persistence, Browser & Docs (1,100 lines)
- **Part 001 (420 lines):** `reader/frontend/src/state.ts` (`ChatCard`, message `meta`), `core/chat_stream.ts` (`cards?: ChatCard[]`), `components/result_cards.ts` *(new)* (`cardHtml`, `resultCardsHtml`, `cardsFromMeta`, escaped strings, `#/` routes only), `styles/16_cards.css` *(new; tokens only, `@container`)* imported from `styles.css`; `components/chat.ts` accumulates `tool_result.cards` into a `.rc-list` under the reply; `views/chat_home.ts` attaches `cards` to streaming messages, renders them from `meta.cards`, and maps persisted `meta` when opening a thread; rebuild `reader/static/dist/`.
- **Part 002 (300 lines):** frontend unit tests in `reader/frontend/tests/unit.test.ts` (escaping, unsafe-route neutralization, meta filtering); hosted browser test that seeds an assistant message with cards through `chats_store`, opens `#/chat`, sees `.rc-card` with citation and canonical href, and clicks through to the reader; CSP screens stay clean (no new routes).
- **Part 003 (380 lines):** update `reader/API.md` (chat tools, `tool_result` `cards`, message `meta.cards`), `CLAUDE.md`, `README.md`, `reader/README.md`; close-out evidence.

## Out of scope

- Separate per-corpus agents / multi-agent orchestration; new providers or BYOK (`021`); Perplexity (`022`).
- New store tables or schema migrations (cards ride existing `changes` / `follows` / `chat_messages.meta_json`).
- New HTTP routes; new frontend pixel baselines (cards appear only inside chat surfaces; local `#/` screens unchanged).

## Acceptance criteria

- [x] `corpus_packs.packs()` describes all six corpora with the five capabilities and `direct`/`routed` follow modes; `make_card` rejects non-`#/` routes and clips strings.
- [x] `run_tool_cards` returns canonical cards (with routes like `#/title/29/section/1910.134`) for CFR search/read/list, federal search/read, `diff_title` change rows and `follow_title`; `follow_title` adds a served title to the caller's own follows; unserved titles produce no cards.
- [x] `stream_chat` emits `cards` on `tool_result` only when present; a persisted thread stores cards in `assistant.meta.cards`; old snapshot flows refreshed for the intended payload change.
- [x] Cards render escaped in both chat surfaces with `#/` links; unsafe routes render static; thread reload keeps cards; zero CSP violations; local `#/` baselines unchanged.
- [x] Hermetic + frontend + browser suites, ruff, mypy, schema_doc, build stamp, docs updated.

## Evidence

- Branch `feat/c020-corpus-mini-app-contract` from `dev` at `3743523` (016–019 merged; 020 plan scaffolded).
- `../.venv/bin/python -m pytest tests/test_corpus_packs.py -q` -> 8 passed, 6 subtests passed.
- `../.venv/bin/ruff check app tests` -> All checks passed!; `../.venv/bin/mypy app` -> Success: no issues found in 110 source files; `../.venv/bin/python -m app.schema_doc --check` -> DATA_DICTIONARY.md is up to date (no store/schema changes in 020).
- `../.venv/bin/python -m pytest tests -q --ignore=tests/test_browser_parity.py --ignore=tests/test_milestone2_browser.py --ignore=tests/test_milestone3_browser.py --ignore=tests/test_hosted_browser.py` -> 937 passed, 589 subtests passed. Snapshots `sse_chat_legacy.json` / `sse_chat_title.json` refreshed (only the intended `tool_result.cards` addition, +24 lines).
- Frontend: `npx tsc --noEmit` clean; `npm run lint` clean; `npm test` 56 passed (incl. new result-card escaping/route test); `npm run build` rebuilt `static/dist/`.
- Browser (Playwright, local): `REQUIRE_BROWSER=1 ../.venv/bin/python -m pytest tests/test_hosted_browser.py -q` -> 9 passed (incl. `test_result_cards_link_into_the_reader`: seeded assistant message `meta.cards` renders `.rc-card` with citation `29 CFR 1910.134`, href `#/title/29/section/1910.134`, click navigates to the reader, zero external requests); `tests/test_browser_parity.py tests/test_milestone2_browser.py tests/test_milestone3_browser.py` -> 66 passed, 10 subtests passed (local `#/` pixel baselines unchanged; CSP screens clean).
- Notes: no new store, migration, route or navigation change; `follow_title` writes only the caller's own `follows.sqlite3` row via `follows.add_follow(owner, ...)`; cards persisted in `chat_messages.meta_json` (`meta.cards`, max 20) by `_persisting_stream`.
