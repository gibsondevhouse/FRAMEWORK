# Stage 002: Chat Stylesheet, Chrome TS Punctuation Sweep & Build Verification

- Campaign: [002](../002-plan.md)
- Status: ready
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

- Recorded upon stage completion.

## Risks and rollback

- Replacing `·` joins in `title_switcher.ts` / `sidebar.ts` / `rail.ts` / `chat.ts` with spaces, columns, or `<span class="sep">` must not break any frontend unit test or `test_browser_parity.py` selectors; check existing tests before editing. Rollback via `git revert`.

## Parts

Parts register: [002-0002-parts.md](002-0002-parts.md)

- [ ] 001: Fix WARN F6, card refinement, and 24a/24b spacing in 08_chat.css
- [ ] 002: Sweep chrome TS punctuation/inline styles, verify #title-pop width, rebuild dist, and verify Campaign 002
