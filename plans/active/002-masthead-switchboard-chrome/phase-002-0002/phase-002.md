# Stage 002: Chat Stylesheet, Chrome TS Punctuation Sweep & Build Verification

- Campaign: [002](../002-plan.md)
- Status: push-ready
- Depends on: [Stage 001](../phase-002-0001/phase-001.md)
- Line budget: 550 changed lines (250 + 300)

## Description

Clear `08_chat.css` `sloplint` findings (`FAIL 24a`, `REFLEX 24b`, `WARN F6`, card-soup refinement), sweep UI `·` chains and unnecessary inline `style=""` attributes in chrome TypeScript components (`title_switcher.ts`, `chat.ts`, `rail.ts`, `sidebar.ts`), verify `#title-pop` width, rebuild `reader/static/dist/`, and run Campaign `002` verification.

## Entry state

- Stage 001 complete (`04_sidebar.css` and `05a_page_system.css` clean).
- `08_chat.css` has `FAIL 24a`, `REFLEX 24b` (21 hits), and `WARN F6 :80`.
- Chrome TS files contain `·` chains (`title_switcher.ts`, `chat.ts`, `rail.ts`, `sidebar.ts`) and 2 inline `style=""` hits in `rail.ts`.

## Exit state

- `04_sidebar.css`, `05a_page_system.css`, and `08_chat.css` report `0 FAIL`, `0 REFLEX 24b`, and `0 WARN`.
- Chrome TS components free of UI `·` metadata joins and avoidable inline `style=""`.
- `reader/static/dist/` rebuilt and verified against `test_build_stamp.py` and the fast pytest suite.

## Scope and exclusions

- In scope: `08_chat.css`, `components/title_switcher.ts`, `components/chat.ts`, `components/rail.ts`, `components/sidebar.ts`, `reader/static/dist/`.
- Excluded: Home/Newsroom/Reader/Library view files (Campaigns `003`–`008`).

## Target files and modules

- `reader/frontend/src/styles/08_chat.css`
- `reader/frontend/src/components/title_switcher.ts`
- `reader/frontend/src/components/chat.ts`
- `reader/frontend/src/components/rail.ts`
- `reader/frontend/src/components/sidebar.ts`
- `reader/static/dist/*`

## Contracts preserved

- `AGENTS.md` #1 (build stamp), #7 (`escapeHtml`, `createPopover`, `icon()`), #12 (CSP).

## Validation

- `node .agents/skills/hallmark/scripts/sloplint.mjs --genre editorial --scope app reader/frontend`
- `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build`
- `cd reader && ..\.venv\Scripts\python -m pytest tests -q --ignore=tests/test_browser_parity.py --ignore=tests/test_milestone2_browser.py --ignore=tests/test_milestone3_browser.py`

## Evidence

- `node .agents/skills/hallmark/scripts/sloplint.mjs --genre editorial --scope app reader/frontend`: `08_chat.css` 0 findings (`font-variant-numeric: tabular-nums` on `.md table`; `.suggestions button` and `.setup-card` use `--field`/`--panel` hairline surfaces; all spacing on `--space-*`); campaign totals 67 `FAIL` / 497 `REFLEX` / 11 `WARN` (from 95 / 549 / 13), with Campaign 001 stylesheets still clean apart from the 3 expected `REFLEX 7b` print-token hits in `09_responsive.css`.
- Chrome components: `title_switcher.ts`, `chat.ts`, `rail.ts`, and `sidebar.ts` have no `·` chains and no avoidable inline `style=""` (`rail.ts` keeps the dynamic `--w` and `--rows` custom properties); `#title-pop` is 380px on desktop (capped by `max-width`) and a full-width sheet under the topbar at ≤ 600px.
- `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build`: `tsc` exit 0; `oxlint` 0 warnings / 0 errors; 27/27 tests pass; Vite rebuilt `reader/static/dist/` (`build-stamp.json` sha256 `5b8ce581e802eb4f4f86214d594a12e88f813a8311c48913dd3a0e23a5465bcc`).
- Python: `tests/test_build_stamp.py` 2 passed; `tests/test_dependency_locks.py` 13 passed; fast suite 711 passed, 5 skipped, 558 subtests passed, 1 pre-existing Windows-only failure in `tests/test_backup.py` (same as `main` baseline).

## Risks and rollback

- Replacing `·` joins in `title_switcher.ts` / `sidebar.ts` / `rail.ts` / `chat.ts` with spaces, columns, or `<span class="sep">` must not break any frontend unit test or `test_browser_parity.py` selectors; check existing tests before editing. Rollback via `git revert`.

## Parts

Parts register: [002-0002-parts.md](002-0002-parts.md)

- [x] 001: Fix WARN F6, card refinement, and 24a/24b spacing in 08_chat.css
- [x] 002: Sweep chrome TS punctuation/inline styles, verify #title-pop width, rebuild dist, and verify Campaign 002
