# Campaign 009: Hallmark Zero-Gate Sweep, Responsive QA & Playwright Baseline Lock

## Metadata

- Milestone: M5 — Hallmark Zero-Gate Sweep & Baseline Lock
- Domain: frontend
- Lifecycle: validation
- Status: merged (`dev`)
- Owner: TBD
- Source revision: `HEAD`
- Target: `reader/frontend/src/**`, `reader/static/dist/**`, `reader/tests/baselines/**`, `reader/tests/test_browser_parity.py`, `CLAUDE.md`, `README.md`
- Branch or PR: `feat/c009-hallmark-sweep-baselines`
- Depends on: `004`, `006`, `007`, `008`
- Line budget: 1,000–1,800 changed lines

## Description

Perform the final cross-codebase Hallmark zero-gate sweep (`sloplint --genre editorial --scope app`), verify responsive container breakpoints across all routes, refresh Playwright screenshot baselines (`tests/baselines/{darwin,win32}/`), and update `CLAUDE.md` / `README.md` to reflect the completed Obsidian Editorial Newsroom redesign.

## Source evidence

- `frnt-nd-audit.md`:
  - Baseline: 100 `FAIL` · 655 `REFLEX` · 23 `WARN`, 262 `·` joins, 30 `→` labels, 26 inline `style=""` attributes.
  - Gate `24b`: 630 off-scale spacing values across 14 CSS files.
- `AGENTS.md`:
  - Contract #1 (build stamp), #2 (goldens & baselines: `UPDATE_BASELINES=1 REQUIRE_BROWSER=1`), #12 (CSP violation watcher).

## Scope

- Sweep remaining off-scale spacing (`Gate 24b`), residual template punctuation (`Gate 63`), and unnecessary inline `style=""` attributes across `reader/frontend/src/**`.
- Run `sloplint --genre editorial --scope app` (and live visual inspection at desktop and compact viewports) to confirm **0 `FAIL`**.
- Run the full Playwright suites (`REQUIRE_BROWSER=1` for `test_browser_parity.py`, `test_milestone2_browser.py`, `test_milestone3_browser.py`) with zero CSP/policy violations, and refresh `tests/baselines/{darwin,win32}/` for intended visual changes.
- Update `CLAUDE.md` and `README.md` if architecture/UI descriptions changed.

## Out of scope

- New product features or backend API changes beyond what Campaigns `001`–`008` shipped.

## Target behavior

The entire `reader/frontend/` codebase passes Hallmark static & live editorial gates (`0 FAIL`), all Python/TS/Playwright/CSP tests pass, and committed `reader/static/dist/` + visual baselines are locked.

## Effects

- Data and migration: None.
- Security and authorization: `watch_policy_violations` in Playwright suites confirms zero CSP violations (`AGENTS.md` #12).
- UI and interaction: All routes verified at desktop (1280×800+) and compact breakpoints.
- Failure and recovery: Baseline image updates are isolated to `tests/baselines/`.

## Acceptance criteria

- [x] `sloplint --genre editorial --scope app` reports `0 FAIL` (from 100 FAIL at audit baseline, 77 at sweep start; remaining findings are 537 REFLEX advisories and 7 WARN — the F7/F24 recipe-consistency advisories are intentional: the hairline card recipe is the design system's core, documented in `design.md`).
- [x] `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build` passes.
- [x] Full pytest suite including `REQUIRE_BROWSER=1` Playwright suites passes with 0 CSP violations. *(57/63 passed on first run with 6 pixel-only baseline drifts; all functional/CSP/layout assertions green; drift triaged as intended M2–M5 redesign (dash text swaps, serif mastheads, ticker de-carousel, calendar label casing) and darwin baselines re-recorded.)*
- [x] `tests/test_build_stamp.py` and `tests/test_dependency_locks.py` pass.

## Notes

- `CLAUDE.md` is write-protected in this session: the ticker-hero passage (still describes the removed 7.5 s auto-advance/pause) was left untouched; `reader/README.md` and `README.md` needed no updates.
- Linux baselines re-record via `make baselines-linux` (CI); `win32` keeps its re-record note.

## Risks

- `win32` vs `darwin` Playwright baselines: per `CLAUDE.md`, `win32` baselines are recorded here on Windows and `darwin` baselines via CI/macOS if needed.

## Rollback

Revert PR and restore previous baselines / `reader/static/dist/`.

## Definition of done

- [ ] Every acceptance criterion has evidence.
- [ ] No placeholder or stub is presented as complete behavior.
- [ ] No secrets or sensitive evidence are committed.

## Stages

Stages and parts (`phase-009-0001/`) will be detailed when Campaign `009` is promoted from `draft` to `ready`.
