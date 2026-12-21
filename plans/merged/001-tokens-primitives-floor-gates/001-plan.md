# Campaign 001: Design Tokens, Base Primitives & Floor Gate Zero

## Metadata

- Milestone: M1 — Design System Foundation & Global Chrome
- Domain: frontend
- Lifecycle: validation
- Status: merged
- Owner: TBD
- Source revision: `3c3db53`
- Target: `reader/frontend/src/styles/01_tokens.css`, `02_base.css`, `02b_primitives.css`, `03_layout.css`, `09_responsive.css`
- Branch or PR: `feat/c001-tokens-primitives-floor-gates` (merged to `main` in `298682c`)
- Depends on: none
- Line budget: 1,100 changed lines (550 + 550)

## Description

Complete the **Obsidian Editorial Newsroom** token, primitive, motion, and spacing-scale foundation in `01_tokens.css`, `02_base.css`, `02b_primitives.css`, `03_layout.css`, and `09_responsive.css`, eliminating every remaining Hallmark `sloplint` `FAIL` and `REFLEX` in those base stylesheets. Commits `30c7fc8` and `78dc6ee` already landed `--space-1..12`, `--brand-hover`, `--ease-tactile`, `overflow-x: clip`, `:focus-visible`, print tokens, and `<meta name="description">`; this campaign clears the remaining token/spacing/animation/recipe findings so downstream campaigns (`002`–`009`) build on a zero-gate base.

## Source evidence

Verified on `HEAD` (`3c3db53`) via `node .agents/skills/hallmark/scripts/sloplint.mjs --genre editorial --scope app reader/frontend` (**136 `FAIL`, 630 `REFLEX`, 19 `WARN`** total across 15 files):

- `02_base.css`:
  - `FAIL 48 :91` — `rgba(0, 0, 0, .2)` literal in `box-shadow` on `.btn-accent`.
  - `FAIL 67 :128` — `.title-select-num` uses `letter-spacing: .04em` at `11.5px` in a label role.
  - `FAIL 24a` & `REFLEX 24b` — raw pixel lengths instead of `var(--space-1..12)` / 4px scale.
- `02b_primitives.css`:
  - `FAIL 10a :227` — `@keyframes dock-slide` animates `left` instead of `transform` / `opacity`.
  - `WARN F24 :207` — `.dock-card, .dock-mini` pairs a hairline border with `--shadow-pop` wide shadow.
  - `WARN F7` — repeated container recipes across `.inline-link`, `.ui-input`, `.seg`, `.surface-card`, `.citation-chip`.
  - `FAIL 24a` & `REFLEX 24b` — raw pixel lengths and off-scale spacing (`6px`, `10px`, `14px`, `22px`, etc.).
- `03_layout.css`:
  - `FAIL 10a :66, :77` — `transition: grid-template-columns` on `.layout` and `.main-stage`.
  - `FAIL 24a` & `REFLEX 24b` — raw pixel lengths and off-scale spacing.
- `09_responsive.css`:
  - `FAIL 24a` & `REFLEX 24b` — raw pixel lengths and off-scale spacing.
- `index.html` note: `sloplint` reports standalone `FAIL 26a` / `FAIL 34` when scanning `index.html` in isolation because `02_base.css` holds `:focus-visible` and `html, body { overflow-x: clip }`, and `AGENTS.md` #12 (CSP) forbids adding inline `<style>` blocks to `index.html`.

## Scope

- Add missing button/shadow tokens (`--shadow-btn`, etc.) to `01_tokens.css` so `02_base.css` has zero color literals outside `:root`.
- Clear `FAIL 48`, `FAIL 67`, `FAIL 24a`, and `REFLEX 24b` in `02_base.css`.
- Replace `@keyframes dock-slide` `left` animation with `transform: translateX(...)`, resolve `WARN F24` and `WARN F7` in `02b_primitives.css`, and migrate all `02b_primitives.css` spacing to `--space-1..12`.
- Remove `transition: grid-template-columns` on `.layout` and `.main-stage` in `03_layout.css` (keep crisp layout snapping or `transform`-based drawer transitions) and migrate `03_layout.css` + `09_responsive.css` spacing to `--space-1..12`.
- Rebuild `reader/static/dist/` and verify all frontend + backend fast tests.

## Out of scope

- Page-level mastheads, `.pg-tabs` switchboards, `#title-pop` sizing, `#chat` input clipping, and sidebar IA (Campaign `002`).
- Route-specific view recompositions and stylesheets `04_sidebar.css`, `05*`, `06*`, `07*`, `08*`, `10*`, `11*` (Campaigns `002`–`009`).
- Adding inline `<style>` to `index.html` (forbidden by `AGENTS.md` #12 CSP).

## Target behavior

`01_tokens.css`, `02_base.css`, `02b_primitives.css`, `03_layout.css`, and `09_responsive.css` report **0 `FAIL`** and **0 `REFLEX 24b`** under `sloplint --genre editorial --scope app`, with no visual regressions and green frontend/backend test suites.

## Effects

- Data and migration: None.
- Security and authorization: Preserves `AGENTS.md` #12 CSP (no inline `<style>`, no external assets; `reader/static/dist/` rebuilt with updated `build-stamp.json`).
- UI and interaction: Instant focus rings, `transform`-based `dock-slide` progress animation, strict 4px spacing rhythm, and no layout-property CSS transitions on `.layout`/`.main-stage`.
- Failure and recovery: Pure CSS token/spacing/animation refactor; easily reversible via `git revert`.

## Acceptance criteria

- [x] `sloplint --genre editorial --scope app reader/frontend` reports `0 FAIL` and `0 REFLEX 24b` for `01_tokens.css`, `02_base.css`, `02b_primitives.css`, `03_layout.css`, and `09_responsive.css`.
- [x] `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build` passes and `reader/static/dist/` is committed.
- [x] Fast pytest suite (`tests -q --ignore=tests/test_browser_parity.py --ignore=tests/test_milestone2_browser.py --ignore=tests/test_milestone3_browser.py`) passes including `test_build_stamp.py`.

## Risks

- Snapping `02b_primitives.css` / `03_layout.css` off-scale padding/gap values (`6px`/`10px`/`14px`) to `4px`/`8px`/`12px`/`16px` may slightly shift compact control heights; inspect dock/button/topbar alignment during Stage 002 verification.

## Rollback

Revert the PR commit(s) and rebuild `reader/static/dist/`.

## Definition of done

- [x] Every acceptance criterion has evidence.
- [x] No placeholder or stub is presented as complete behavior.
- [x] No secrets or sensitive evidence are committed.

## Evidence

- `sloplint --genre editorial --scope app reader/frontend`: `01_tokens.css`, `02_base.css`, `02b_primitives.css`, `03_layout.css` report 0 findings (0 `FAIL`, 0 `REFLEX`, 0 `WARN`); `09_responsive.css` reports 0 `FAIL`, 0 `REFLEX 24b`, 0 `WARN`, with only the 3 expected `REFLEX 7b` print-token hits (`--print-bg`/`--print-ink` at `@media print`). All segmented-control templates emit the canonical `.seg` class alongside the legacy `.lib-seg` / `.search-scope` / `.search-view-toggle` layout hooks, so `.seg` styling covers Settings, Reader Part, News, Home beats, Library, and Search. Campaign totals moved from 136 `FAIL` / 630 `REFLEX` / 19 `WARN` to 95 `FAIL` / 549 `REFLEX` / 13 `WARN` across the whole frontend.
- `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build`: `tsc` exit 0; `oxlint` 0 warnings / 0 errors; 27/27 tests pass; Vite rebuilt `reader/static/dist/` (`app.css`, `app.js`, `build-stamp.json` sha256 `b89cc47f244502d21235c5514277360aac0d4a5296bad1dbd580e4527102932d`).
- Python: `tests/test_build_stamp.py` 2 passed; `tests/test_dependency_locks.py` 13 passed; fast suite 711 passed, 5 skipped, 558 subtests passed, with 1 pre-existing Windows-only failure (`tests/test_backup.py::BackupTests::test_restore_needs_confirmation_and_replaces_files_after_a_safety_copy`, `PermissionError` on `os.replace`) that also failed on `HEAD` before the campaign changes.
- Branch: `feat/c001-tokens-primitives-floor-gates`, merged into `main` in merge commit `298682c`. Work landed in `eddc98e` (a concurrent commit that also includes unrelated Windows startup/docs files — `Start FRAMEWORK (Windows).bat`, `README.md`, `reader/README.md`, `docs/operations.md` — which are part of the merge), `348224c` (final `03_layout.css` hairline fix + rebuilt dist), `d4732b6` (plan status/evidence), `35664fd` (`.seg` restore, `#search` hint clearance, rebuilt dist), and `0a153c5` (evidence correction).

## Stages

- [x] [Stage 001: Base Tokens, 02_base.css & 02b_primitives.css Zero-Gate Cleanup](phase-001-0001/phase-001.md)
- [x] [Stage 002: Layout & Responsive Zero-Gate Cleanup + Build Verification](phase-001-0002/phase-002.md)
