# Stage 002: Layout & Responsive Zero-Gate Cleanup + Build Verification

- Campaign: [001](../001-plan.md)
- Status: push-ready
- Depends on: [Stage 001](../phase-001-0001/phase-001.md)
- Line budget: 550 changed lines (300 + 250)

## Description

Eliminate `grid-template-columns` transitions (`FAIL 10a`) and raw/off-scale spacing (`FAIL 24a`, `REFLEX 24b`) in `03_layout.css` and `09_responsive.css`, then rebuild `reader/static/dist/` and run the full frontend and fast Python test suites to close Campaign `001`.

## Entry state

- Stage 001 complete (`01_tokens.css`, `02_base.css`, `02b_primitives.css` clean).
- `03_layout.css` has `FAIL 10a :66, :77` plus `24a`/`24b`.
- `09_responsive.css` has `24a`/`24b`.

## Exit state

- `01_tokens.css`, `02_base.css`, `02b_primitives.css`, `03_layout.css`, and `09_responsive.css` all report `0 FAIL` and `0 REFLEX 24b`.
- `reader/static/dist/` rebuilt and verified against `test_build_stamp.py` and the fast pytest suite.

## Scope and exclusions

- In scope: `03_layout.css`, `09_responsive.css`, `reader/static/dist/`.
- Excluded: `04_sidebar.css`, `05*`, `07_reader.css`, `10_news.css`, `11_settings_help.css` (Campaigns `002`–`009`).

## Target files and modules

- `reader/frontend/src/styles/03_layout.css`
- `reader/frontend/src/styles/09_responsive.css`
- `reader/static/dist/*`

## Contracts preserved

- `AGENTS.md` #1 (build stamp), #7 (`@container` / layout), #12 (CSP).

## Validation

- `node .agents/skills/hallmark/scripts/sloplint.mjs --genre editorial --scope app reader/frontend`
- `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build`
- `cd reader && ..\.venv\Scripts\python -m pytest tests -q --ignore=tests/test_browser_parity.py --ignore=tests/test_milestone2_browser.py --ignore=tests/test_milestone3_browser.py`

## Evidence

- `node .agents/skills/hallmark/scripts/sloplint.mjs --genre editorial --scope app reader/frontend`: `03_layout.css` and `09_responsive.css` report 0 `FAIL`, 0 `REFLEX 24b`, 0 `WARN`; `09_responsive.css` keeps only the 3 expected `REFLEX 7b` print-token hits (`--print-bg`/`--print-ink`). `.layout` and `.main-stage` no longer transition `grid-template-columns`; `.main` margin-left transition and wide-shadow hairline borders on `.search-dropdown`/`.ar-btn::after`/flyout `.sidebar` resolved; `#search` keeps its original 44px right hint clearance via `calc(var(--space-8) + var(--space-1))`.
- `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build`: `tsc` exit 0; `oxlint` 0 warnings / 0 errors; 27/27 tests pass; Vite rebuilt `reader/static/dist/` (`app.css`, `app.js`, `build-stamp.json`).
- Python: `tests/test_build_stamp.py` 2 passed; `tests/test_dependency_locks.py` 13 passed; fast pytest run 711 passed, 5 skipped, 558 subtests passed, 1 pre-existing Windows-only failure in `tests/test_backup.py` (`PermissionError` on `os.replace`, reproduced on unchanged `HEAD`).

## Risks and rollback

- Removing `transition: grid-template-columns` on `.layout` and `.main-stage` makes drawer/split-pane toggling instant instead of animating grid tracks; this is intentional per Gate `10a` and `design.md` ("calm, never animate layout properties"). Rollback via `git revert`.

## Parts

Parts register: [001-0002-parts.md](001-0002-parts.md)

- [x] 001: Remove grid-template-columns transitions and migrate spacing in 03_layout.css
- [x] 002: Migrate 09_responsive.css spacing, rebuild static/dist, and verify Campaign 001
