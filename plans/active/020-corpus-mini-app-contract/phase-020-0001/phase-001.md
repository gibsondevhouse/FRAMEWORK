# Stage 001 — Pack Contract, Diff/Follow Tools, Cards & SSE

## Metadata

- Campaign: `020` — Corpus Mini-App Contract: Tool Packs, Deep Links & Result Cards
- Linear issue: `DEV-154`
- Status: push-ready
- Line budget: 900 changed lines

## Scope

- **Part 001 (360 lines):** `reader/app/corpus_packs.py` — `CorpusPack`, `PACKS`, `packs()`, `pack_for()`, `describe_for_prompt()`, `make_card()`, `card_from_hit()`, `card_from_document()`, `card_from_change()`.
- **Part 002 (320 lines):** `reader/app/chat.py` — `diff_title`/`follow_title` tools, `run_tool_cards`, cards for existing tools, system prompt pack section, `stream_chat(owner=)` + `tool_result.cards`; `reader/app/routers/chat.py` — pass owner, persist cards in assistant message meta.
- **Part 003 (220 lines):** `reader/tests/test_corpus_packs.py`, fake-stream signature updates, snapshot refresh.

## Verification

- `../.venv/bin/python -m pytest tests/test_corpus_packs.py tests/test_chat_federal.py tests/test_threads.py tests/test_hosted.py -q`
- `../.venv/bin/ruff check app tests && ../.venv/bin/mypy app`
- `UPDATE_SNAPSHOTS=1 ../.venv/bin/python -m pytest tests/test_api_snapshots.py -q` then re-run without the flag.

## Dependencies

- `017` change log (`changes_store.query_changes`), `018` follows (`follows.add_follow`, `served_target`), `019` thread persistence (`chats_store.append_message` meta).
