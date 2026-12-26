# Stage 002 — Result-Card UI, Thread Persistence, Browser & Docs

## Metadata

- Campaign: `020` — Corpus Mini-App Contract: Tool Packs, Deep Links & Result Cards
- Linear issue: `DEV-154`
- Status: push-ready
- Line budget: 1,100 changed lines

## Scope

- **Part 001 (420 lines):** `state.ts` `ChatCard`/message `meta`; `core/chat_stream.ts` `cards`; `components/result_cards.ts`; `styles/16_cards.css` (+ `styles.css` import); `components/chat.ts` sidebar cards; `views/chat_home.ts` streaming + persisted cards; `static/dist/` rebuild.
- **Part 002 (300 lines):** frontend unit tests for card rendering/escaping/route safety; hosted browser test seeding a thread message with cards and clicking through to the reader; CSP screens verified.
- **Part 003 (380 lines):** `reader/API.md`, `CLAUDE.md`, `README.md`, `reader/README.md`, plan close-out.

## Verification

- `npx tsc --noEmit && npm run lint && npm test && npm run build` in `reader/frontend/`
- `REQUIRE_BROWSER=1 ../.venv/bin/python -m pytest tests/test_hosted_browser.py tests/test_browser_parity.py tests/test_milestone2_browser.py tests/test_milestone3_browser.py -q`
- Full non-browser suite, `ruff`, `mypy`, `app.schema_doc --check`.

## Dependencies

- Stage 001 SSE `cards`, Stage 002 existing chat surfaces (`components/chat.ts`, `views/chat_home.ts`), `019` persisted message `meta`.
