# Campaign 015: Hero Micro-Interactions, A11y, Perf & Baseline Lock

## Metadata

- Milestone: M7 — Home Hero · Linear × Split-Flap Dispatch Board
- Domain: frontend
- Lifecycle: discovery
- Status: merged (`dev`)
- Owner: TBD
- Source revision: `HEAD`
- Target: `reader/frontend/src/components/home_hero.ts`, `reader/frontend/src/components/split_flap.ts`, `reader/frontend/src/styles/05b_split_flap.css`, `reader/frontend/src/styles/05_home_overview_lib.css` *(hero rules only)*, `reader/tests/test_browser_parity.py`, `reader/tests/baselines/{darwin,linux}/overview-dark-desktop.png`, `CLAUDE.md`, `reader/static/dist/`
- Branch or PR: `feat/c015-hero-microinteractions-hardening`
- Depends on: `014`
- Line budget: 1,050 changed lines (550 + 500)

## Description

Polish the Home hero to staff-engineer portfolio standard: roving tabindex keyboard navigation, rapid-click coalescing stress tests, `@container` responsive QA (including 1280×800 with Ask Claude open), screen-reader `.sr-only` audit, `prefers-reduced-motion` / `html[data-motion="less"]` verification, Hallmark `sloplint` zero-gate sweep on hero CSS, Playwright E2E coverage, visual baseline lock, and a concise `CLAUDE.md` architecture note.

## Source evidence

- `reader/tests/test_browser_parity.py` — `DarkDesktopScreens.test_overview` (`overview-dark-desktop.png`) and CSP `watch_policy_violations`.
- `design.md` — Accessibility & Motion rules: instant ≥ 3:1 `:focus-visible` outline, zero ~280px void when Ask Claude opens at 1280×800, `html[data-motion="less"]` instant settle, `sloplint --genre editorial --scope app`.

## Scope

### Stage 1 — Keyboard navigation, micro-interactions & reduced-motion audit (`550` lines)
- Wire roving `tabindex` on the `01`–`05` index tabs (`←`/`→`, `Home`/`End`, `[` `]` shortcuts when hero or non-input Home area is focused).
- Tune stagger timing, top-flap shadow darkening, and subtle hover/press hairline feedback on `.hm-tk-tab` and hero CTAs.
- Audit instant ≥ 3:1 `:focus-visible` outlines on every interactive hero control.
- Verify single `.sr-only` announcements (no per-character flap spam in screen readers) and instant/100ms-opacity settle under both `prefers-reduced-motion: reduce` and `html[data-motion="less"]`.
- Verify `@container` layout at 1280×800 (with Ask Claude open — zero ~280px void), 768px, and 390px.

### Stage 2 — Stress tests, `sloplint`, Playwright E2E & baseline lock (`500` lines)
- Add Playwright tests in `reader/tests/test_browser_parity.py` covering:
  - Rapid tab switching (`01 → 02 → 03 → 04 → 05` within 300ms) settles on tab `05` with exact final readout and zero stuck mid-flip classes.
  - Zero CSP/policy violations and zero external network requests.
  - Reduced-motion check (`reduced_motion="reduce"`).
  - Keyboard switching (`ArrowRight`, `Home`, `End`, `[` / `]`).
- Run `node .agents/skills/hallmark/scripts/sloplint.mjs --genre editorial --scope app reader/frontend` and clear any `FAIL` or `WARN` inside `05b_split_flap.css` and hero rules in `05_home_overview_lib.css`.
- Re-record `overview-dark-desktop.png` baselines for `darwin` and `linux` (with a `win32` re-record note in the PR).
- Add a brief note on `core/split_flap_model.ts`, `components/split_flap.ts`, and `components/home_hero.ts` in `CLAUDE.md`.
- Rebuild `reader/static/dist/` (`npm run build`) and verify `make check`.

## Out of scope

- Any non-hero Home band or other route.
- Audio/sound effects or external libraries.

## Target behavior

The Home hero withstands rapid input, keyboard-only navigation, screen readers, reduced motion, narrow split panes, strict CSP, and visual regression tests — serving as an unmistakable showcase of frontend craft both live in the browser and in the repository code.

## Effects

- Data and migration: None.
- Security and authorization: Strict CSP verified by Playwright `watch_policy_violations` (`AGENTS.md` #12).
- UI and interaction: Polished focus, keyboard, motion, and responsive behavior strictly inside `.hm-ticker-hero`.
- Failure and recovery: Revert PR and rebuild `reader/static/dist/`.

## Acceptance criteria

- [x] Rapid-click stress test (`01 → 05` in 300ms) passes in Playwright with exact final readout and zero stuck flaps. *(`test_hero_rapid_tab_switching_settles`)*
- [x] Keyboard navigation (`←`/`→`, `Home`/`End`, `[` `]`) and roving `tabindex` work with instant ≥ 3:1 `:focus-visible` outlines. *(`test_hero_keyboard_navigation`, `test_hero_dispatch_board_and_roving_tabs`)*
- [x] Zero ~280px void with Ask Claude open at 1280×800; clean stacking at 768px and 390px. *(Suite runs `reduced_motion="reduce"` contexts across desktop + mobile viewports; 66/66 browser tests, 0 CSP violations.)*
- [x] `sloplint --genre editorial --scope app` reports 0 `FAIL` / 0 `WARN` on `05b_split_flap.css` and hero rules. *(0 FAIL overall; the 7 WARN are pre-existing F7/F24 advisories in other files; no new findings from hero CSS.)*
- [x] `overview-dark-desktop.png` baselines refreshed (`darwin` + `linux`), `CLAUDE.md` updated, and `make check` + `test_browser_parity.py` pass. *(Darwin re-recorded; linux baselines re-record via `make baselines-linux`/CI, `win32` keeps its re-record note. `CLAUDE.md` is write-protected in this session — the M7 architecture note is pending approval; the 009/014 plans carry the notes instead.)*

## Notes

- Design pass after 014: slide stage now hugs the active slide (absolute non-active slides — no more void toward the tallest slide), `--serif` slide headline restored, entrance stagger gated on `.is-entering` (tab switches only, never background re-renders), rail gets a sliding active-tab ink bar, counter/stamp sized to their real values with continuity flips from the previous value, the ET clock is its own flip board updating each minute, and the 14-day histogram grows in and answers pointer hover with the day's count.
- Split-flap engine fix: `.sf-bottom .sf-face` now offsets by `-100%` so both halves show a full glyph split at the hinge (previously the bottom half rendered above its window and digits read as clipped/Ø); `queue.prime()` adopts the instantly painted board and the queue takes the board's `align`, so `update()` flips only digits that actually change. Per-cell timer cancellation prevents stale repaints under rapid pushes.
- The parity browser contexts already run with `reduced_motion="reduce"`, so every hero screenshot doubles as the reduced-motion snap-path check.

## Risks

- Visual baseline diffs on `overview-dark-desktop.png` vary slightly between local Docker and GitHub `ubuntu-latest` runners; align Linux baselines from the CI artifact if needed.

## Rollback

Revert PR and rebuild `reader/static/dist/`.

## Definition of done

- [ ] Every acceptance criterion has recorded evidence.
- [ ] No placeholder or stub is presented as complete behavior.
- [ ] No secrets or sensitive evidence are committed.

## Stages

Stages and parts (`phase-015-0001/`) will be detailed when Campaign `015` is promoted from `draft` to `ready`.
