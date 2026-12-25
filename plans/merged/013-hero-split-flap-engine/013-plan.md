# Campaign 013: Split-Flap Engine, Character Diffing & Motion Primitives

## Metadata

- Milestone: M7 — Home Hero · Linear × Split-Flap Dispatch Board
- Domain: frontend
- Lifecycle: discovery
- Status: merged (`dev`)
- Owner: TBD
- Source revision: `HEAD`
- Target: `reader/frontend/src/core/split_flap_model.ts` *(new)*, `reader/frontend/src/components/split_flap.ts` *(new)*, `reader/frontend/src/styles/05b_split_flap.css` *(new)*, `reader/frontend/src/styles/styles.css`, `reader/frontend/tests/unit.test.ts`, `reader/static/dist/`
- Branch or PR: `feat/c013-hero-split-flap-engine`
- Depends on: `002` (merged)
- Line budget: 1,150 changed lines (600 + 550)

## Description

Build a standalone, zero-dependency, strictly typed **mechanical split-flap (Solari departure-board) engine** as a reusable frontend primitive — complete with pure per-character diffing, an interruptible rapid-target coalescing state machine, offline Washington D.C. (ET) 8:45 AM Federal Register schedule math, GPU-composited 3D CSS keyframes, and thorough Node unit tests. Does **not** touch `views/home.ts` yet.

## Source evidence

- `design.md` — Obsidian Editorial Newsroom tokens (`01_tokens.css`), strict 4px spacing scale, GPU-only `transform` + `opacity` motion, `html[data-motion="less"]` immediate settle, zero color literals outside `:root`.
- `AGENTS.md` #1 (build stamp), #7 (`escapeHtml`, strict TS with no `any`, no inline handlers, tokens only), #12 (CSP — zero external animation libraries, zero `<style>` blocks).

## Scope

### Stage 1 — Pure split-flap model, diffing & ET Register clock (`600` lines)
- Create `reader/frontend/src/core/split_flap_model.ts` *(new)*:
  - `normalizeFlapText(raw, width, align)` — pads/truncates cleanly with uppercase/tabular-safe characters.
  - `diffFlapCells(prev, next, width, align)` — returns only the cell indices whose character actually changed so unchanged digits stay still.
  - `createFlapQueue()` — pure state machine that coalesces rapid back-to-back target updates (`"001" → "002" → "005"`) so in-flight flips always settle cleanly on the latest target with zero stuck state.
  - `registerScheduleState(now: Date)` — pure offline calculator using `Intl.DateTimeFormat` in `America/New_York` returning `{ clockEt, statusLabel, countdownLabel, isOpen }` for the daily 8:45 AM ET Federal Register Public Inspection desk.
- Add comprehensive Node unit tests in `reader/frontend/tests/unit.test.ts`.

### Stage 2 — Split-flap DOM component & GPU-composited CSS (`550` lines)
- Create `reader/frontend/src/components/split_flap.ts` *(new)*:
  - Renders anodized-aluminum split-flap rows with visual cells marked `aria-hidden="true"` and **one** sibling `.sr-only` text node for screen readers.
  - Drives staggered two-phase flip transitions (`top-fold` + `bottom-unfold`) via CSS classes + clean timer disposal (`destroy()`).
  - Respects `prefers-reduced-motion: reduce` and `html[data-motion="less"]` (100ms opacity snap, zero 3D rotation).
- Create `reader/frontend/src/styles/05b_split_flap.css` *(new)*, imported in `reader/frontend/src/styles/styles.css`:
  - Uses `:root` tokens only (zero hex literals), 1px hinge slit, subtle top specular hairline, `perspective: 400px`, `backface-visibility: hidden`, `contain: layout style`, and explicit `transform` / `opacity` keyframes only.
  - No `transition: all`, no `width`/`height` animations.
- Rebuild `reader/static/dist/` (`npm run build`).

## Out of scope

- Wiring the component into the Home hero (`Campaign 014`).
- Modifying `views/home.ts`, non-hero Home bands, or any other route.
- Audio/sound effects or external animation libraries.

## Target behavior

A reusable, unit-tested, CSP-compliant split-flap primitive exists in the repo and can be mounted anywhere with zero layout thrash, zero stuck half-flipped states, clean screen-reader output, and instant reduced-motion fallback.

## Effects

- Data and migration: None.
- Security and authorization: Zero external scripts, zero inline event handlers, zero `<style>` tags (`AGENTS.md` #12).
- UI and interaction: Inert until mounted in Campaign `014`; zero visual change to existing screens.
- Failure and recovery: Clean `destroy()` clears all active timers; deleting the new files reverts cleanly.

## Acceptance criteria

- [x] `diffFlapCells` flips only changed indices; `createFlapQueue` coalesces rapid target changes deterministically.
- [x] `registerScheduleState` passes unit tests for weekday pre-8:45 ET, post-8:45 ET, and weekend edge cases.
- [x] Visual flap cells are `aria-hidden="true"` with a single `.sr-only` readout node.
- [x] `05b_split_flap.css` uses only `:root` tokens, GPU-only `transform`/`opacity`, `contain: layout style`, and passes `sloplint --genre editorial --scope app` with 0 `FAIL` / 0 `WARN` *(zero new findings from the new file; the 7 pre-existing WARN are F7/F24 advisories in other files)*.
- [x] `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build`, `test_build_stamp.py`, and `make check` pass.

## Risks

- Rapid successive updates could orphan `setTimeout` handles if not tracked per cell; `createFlapQueue` + `destroy()` prevents leaks and stuck states.

## Rollback

Revert PR and rebuild `reader/static/dist/`.

## Definition of done

- [ ] Every acceptance criterion has recorded evidence.
- [ ] No placeholder or stub is presented as complete behavior.
- [ ] No secrets or sensitive evidence are committed.

## Stages

Stages and parts (`phase-013-0001/`) will be detailed when Campaign `013` is promoted from `draft` to `ready`.
