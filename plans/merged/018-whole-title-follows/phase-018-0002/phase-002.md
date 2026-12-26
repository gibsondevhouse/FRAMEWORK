# Stage 002 — Frontend Follow Controls, Feed View, Digest Slot & Browser Tests

## Metadata

- Campaign: `018` — Whole-Title Follows, Subscriber Feed & Daily Digest
- Linear issue: `DEV-152`
- Status: push-ready
- Line budget: 1,100 changed lines

## Scope

- **Part 001 (420 lines) — follow controls + feed view:** `core/follows.ts`, `views/feed.ts`, `styles/15_feed.css` (imported from `styles/styles.css`), hosted-only follow buttons in `views/core.ts` (title start), `views/library.ts` (`titleActions`), `views/library_usc.ts` (`uscActions`), `views/library_constitution.ts` (`constTabHtml`); `#/feed` route in `router.ts` + `nav.ts` + `state.ts` (`follows`, `feed` view state); rebuild `static/dist/`.
- **Part 002 (240 lines) — digest slot:** wire `views/chat_home.ts`'s `.ch-digest` to `GET /api/feed/digest` (loading, guidance with no follows, unread count, top deep-linked items, `#/feed` link, mark-all-read); keep `.ch-digest` text containing "Digest" for existing tests.
- **Part 003 (440 lines) — tests + docs:** `tests/test_hosted_browser.py` follows/feed/digest E2E journey; `test_browser_parity.py` CSP screen `("/feed", ".fd-shell")`; `reader/API.md`, `CLAUDE.md`, `README.md`, `reader/README.md`, `docs/operations.md`.

## Verification

- `npx tsc --noEmit && npm run lint && npm test && npm run build` in `reader/frontend/`
- `REQUIRE_BROWSER=1 ../.venv/bin/python -m pytest tests/test_hosted_browser.py tests/test_browser_parity.py tests/test_milestone2_browser.py tests/test_milestone3_browser.py -q`
- `../.venv/bin/python -m pytest tests -q --ignore=tests/test_browser_parity.py --ignore=tests/test_milestone2_browser.py --ignore=tests/test_milestone3_browser.py --ignore=tests/test_hosted_browser.py`

## Dependencies

- Stage 001 API; Campaign `019` `views/chat_home.ts` `.ch-digest` slot and `core/hosted.ts` `isHosted()`.
