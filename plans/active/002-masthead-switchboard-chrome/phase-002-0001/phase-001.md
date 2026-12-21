# Stage 001: Sidebar & Shared Page System Zero-Gate Cleanup

- Campaign: [002](../002-plan.md)
- Status: push-ready
- Depends on: none
- Line budget: 500 changed lines (220 + 280)

## Description

Clear every `FAIL`, `REFLEX`, and `WARN` in `04_sidebar.css` and `05a_page_system.css`, and update the stale doc comment in `components/page_shell.ts`.

## Entry state

- Campaign `001` merged (`298682c`, `HEAD` `d296e2c`).
- `04_sidebar.css` has `FAIL 67 :13`, `FAIL 24a`, `REFLEX 24b` (11 hits), and `WARN F7 :3, :13`.
- `05a_page_system.css` has `FAIL 24a` and `REFLEX 24b` (20 hits).

## Exit state

- `sloplint --genre editorial --scope app reader/frontend` reports `0 FAIL`, `0 REFLEX 24b`, and `0 WARN` on `04_sidebar.css` and `05a_page_system.css`.
- `npx tsc --noEmit`, `npm run lint`, and `npm test` pass.

## Scope and exclusions

- In scope: `04_sidebar.css`, `05a_page_system.css`, `components/page_shell.ts`.
- Excluded: `08_chat.css`, chrome TS punctuation sweep, `reader/static/dist/` rebuild (Stage 002).

## Target files and modules

- `reader/frontend/src/styles/04_sidebar.css`
- `reader/frontend/src/styles/05a_page_system.css`
- `reader/frontend/src/components/page_shell.ts`

## Contracts preserved

- `AGENTS.md` #7 (`01_tokens.css` spacing scale), #9 (no badges/chips/per-row tags in Contents sidebar), #12 (CSP).

## Validation

- `node .agents/skills/hallmark/scripts/sloplint.mjs --genre editorial --scope app reader/frontend`
- `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test`

## Evidence

- `node .agents/skills/hallmark/scripts/sloplint.mjs --genre editorial --scope app reader/frontend`: `04_sidebar.css` 0 findings (untracked 12px sentence-case `.side-nav-tab`; `box-shadow: none` differentiates its recipe from the icon-button group; `#tree-filter` radius `--r-8` and `--space-2` padding leaves the shared field recipe; all spacing on `--space-*`); `05a_page_system.css` 0 findings (all spacing on `--space-*`).
- `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test`: `tsc` exit 0; `oxlint` 0 warnings / 0 errors; 27/27 tests pass. `page_shell.ts` header comment updated to single-line underline tabs and hairline tab lead.

## Risks and rollback

- Snapping `05a_page_system.css` off-scale paddings (`22px`, `18px`, `14px`) to `--space-4`/`--space-5`/`--space-6` changes masthead vertical rhythm slightly; keep proportional hierarchy across `.pg-folio`, `.pg-head`, and `.pg-lead`. Rollback via `git checkout --`.

## Parts

Parts register: [002-0001-parts.md](002-0001-parts.md)

- [x] 001: Clear FAIL 67, WARN F7, and 24a/24b spacing in 04_sidebar.css
- [x] 002: Migrate 05a_page_system.css to --space-1..12 and update page_shell.ts doc comment
