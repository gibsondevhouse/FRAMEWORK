# Stage 002: Chat-First Home UI, Role-Aware Hosted Landing, Digest Slot & Browser Tests

- Campaign: [019](../019-plan.md)
- Linear issue: `DEV-153` (`[HOST-4]`)
- Status: push-ready
- Depends on: [Stage 001](../phase-019-0001/phase-001.md)
- Line budget: 1,100 changed lines (320 + 330 + 450)

## Description

Extract the shared DOM-agnostic streaming seam (`core/chat_stream.ts`) from `components/chat.ts`, build the `#/chat` chat-first home (`views/chat_home.ts`, `styles/14_chat_home.css`), add hosted-only role-aware redirect at `#/` (admin → `#/admin`, subscriber → `#/chat`), include a graceful daily-follows-digest slot ready for Campaign `018`, rebuild `reader/static/dist/`, verify zero CSP violations in Playwright (`test_hosted_browser.py` + `test_browser_parity.py`), and update merge-order docs.

## Entry state

- Stage 001 is complete: `/api/threads*` and optional `thread_id` persistence work and pass `test_threads.py`, `test_hosted.py`, and `test_api_snapshots.py`.
- Hosted mode currently lands both admins and subscribers on the broadsheet Home (`#/`).

## Exit state

- Hosted admins land on the operator console (`renderHostedAdmin()`); hosted subscribers land on the chat-first home (`renderChatHome()`); local `#/` and pixel baselines are unchanged.
- `reader/static/dist/` matches `build-stamp.json`; `test_hosted_browser.py` and `test_browser_parity.py` CSP checks pass with zero policy violations.
- Docs (`reader/API.md`, `CLAUDE.md`, `README.md`, `reader/README.md`) are updated.

## Target files and modules

- `reader/frontend/src/views/chat_home.ts` *(new)*
- `reader/frontend/src/styles/14_chat_home.css` *(new)*, `reader/frontend/src/styles/styles.css`
- `reader/frontend/src/core/chat_stream.ts` *(new)*, `reader/frontend/src/components/chat.ts`, `reader/frontend/src/router.ts`, `reader/frontend/src/nav.ts`, `reader/frontend/src/state.ts`
- `reader/static/dist/`
- `reader/tests/test_hosted_browser.py`, `reader/tests/test_browser_parity.py`
- `reader/API.md`, `CLAUDE.md`, `README.md`, `reader/README.md` *(merge-order docs)*

## Contracts preserved

- `AGENTS.md` #1 (rebuild + commit `static/dist/`), #7 (`state.x`, `escapeHtml`/`safeHttpUrl`, `icon()`, delegated listeners, `01_tokens.css`, `@container`, `state.routeSeq`/`state.routeAbort`), #12 (strict CSP, zero inline handlers/style blocks), #15 (hosted CSRF via `hosted_fetch`, admin buttons hidden from subscribers).

## Validation

- `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build`
- `cd reader && ../.venv/bin/python -m pytest tests/test_build_stamp.py -q`
- `cd reader && REQUIRE_BROWSER=1 ../.venv/bin/python -m pytest tests/test_hosted_browser.py tests/test_browser_parity.py -q`
