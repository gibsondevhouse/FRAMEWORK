# Stage 002: Layout & Responsive Zero-Gate Cleanup + Build Verification

- Campaign: [001](../001-plan.md)
- Status: ready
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

- Recorded upon stage completion.

## Risks and rollback

- Removing `transition: grid-template-columns` on `.layout` and `.main-stage` makes drawer/split-pane toggling instant instead of animating grid tracks; this is intentional per Gate `10a` and `design.md` ("calm, never animate layout properties"). Rollback via `git revert`.

## Parts

Parts register: [001-0002-parts.md](001-0002-parts.md)

- [ ] 001: Remove grid-template-columns transitions and migrate spacing in 03_layout.css
- [ ] 002: Migrate 09_responsive.css spacing, rebuild static/dist, and verify Campaign 001
