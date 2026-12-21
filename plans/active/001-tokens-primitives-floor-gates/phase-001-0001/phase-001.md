# Stage 001: Base Tokens, 02_base.css & 02b_primitives.css Zero-Gate Cleanup

- Campaign: [001](../001-plan.md)
- Status: push-ready
- Depends on: none
- Line budget: 550 changed lines (220 + 330)

## Description

Eliminate every `FAIL`, `REFLEX`, and `WARN` in `02_base.css` and `02b_primitives.css` by adding missing shadow tokens to `01_tokens.css`, replacing raw pixel spacing with `var(--space-1..12)`, removing label tracking on `.title-select-num`, converting `@keyframes dock-slide` to `transform`, and differentiating container recipes (`F7`/`F24`).

## Entry state

- `HEAD` at `3c3db53` (`tsc`, `oxlint`, `npm test` 27/27 green).
- `02_base.css` has `FAIL 48 :91`, `FAIL 67 :128`, `FAIL 24a`, and `REFLEX 24b`.
- `02b_primitives.css` has `FAIL 10a :227`, `FAIL 24a`, `REFLEX 24b`, `WARN F7`, and `WARN F24`.

## Exit state

- `sloplint --genre editorial --scope app reader/frontend` reports `0 FAIL`, `0 REFLEX 24b`, and `0 WARN` on `01_tokens.css`, `02_base.css`, and `02b_primitives.css`.
- `npx tsc --noEmit`, `npm run lint`, and `npm test` pass.

## Scope and exclusions

- In scope: `01_tokens.css`, `02_base.css`, `02b_primitives.css`.
- Excluded: `03_layout.css`, `09_responsive.css`, `reader/static/dist/` rebuild (Stage 002).

## Target files and modules

- `reader/frontend/src/styles/01_tokens.css`
- `reader/frontend/src/styles/02_base.css`
- `reader/frontend/src/styles/02b_primitives.css`

## Contracts preserved

- `AGENTS.md` #7 (tokens in `01_tokens.css`), #9 (`statPill` for sync state only), #12 (CSP).

## Validation

- `node .agents/skills/hallmark/scripts/sloplint.mjs --genre editorial --scope app reader/frontend` (inspect output for `01_tokens.css`, `02_base.css`, `02b_primitives.css`).
- `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test`.

## Evidence

- `node .agents/skills/hallmark/scripts/sloplint.mjs --genre editorial --scope app reader/frontend`: `01_tokens.css` 0 findings, `02_base.css` 0 findings, `02b_primitives.css` 0 findings (0 `FAIL`, 0 `REFLEX 24b`, 0 `WARN`). `.btn-accent` now uses `--shadow-btn`; `.title-select-num` tracking removed; all base/primitive spacing uses `--space-1..12`; `dock-slide` animates `transform: translateX(-100% → 286%)`; `.dock-card`/`.dock-mini` rely on `--shadow-pop` elevation (border removed); shared recipes differentiated by role (`.inline-link`, `.ui-input`, `.tm-search`, canonical `.seg`, `.surface-card`, `.metric-card`, `.citation-chip`, `kbd`, `.title-select`, `.skel-card`); every segmented-control template emits `.seg` alongside the legacy `.lib-seg` / `.search-scope` / `.search-view-toggle` layout hooks.
- `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test`: `tsc` exit 0; `oxlint` 0 warnings / 0 errors across 78 files; 27/27 frontend tests pass.

## Risks and rollback

- Changing `.dock-slide` from `left` to `transform: translateX(...)` requires `.dock-fill.is-indeterminate` to start at `left: 0` with `width: 35%` and translate from `-100%` to `286%` (or `translate3d`); verify visually or via unit/DOM geometry. Rollback via `git checkout -- reader/frontend/src/styles/`.

## Parts

Parts register: [001-0001-parts.md](001-0001-parts.md)

- [x] 001: Add missing semantic tokens in 01_tokens.css and clear 02_base.css gates
- [x] 002: Fix dock-slide animation, F24/F7 warnings, and spacing scale in 02b_primitives.css
