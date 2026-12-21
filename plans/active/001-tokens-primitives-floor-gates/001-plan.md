# Campaign 001: Design Tokens, Base Primitives & Floor Gate Zero

## Metadata

- Milestone: M1 — Design System Foundation & Global Chrome
- Domain: frontend
- Lifecycle: implementation
- Status: draft
- Owner: TBD
- Source revision: `HEAD`
- Target: `reader/frontend/src/styles/01_tokens.css`, `02_base.css`, `02b_primitives.css`, `03_layout.css`, `09_responsive.css`, `reader/frontend/index.html`
- Branch or PR: `feat/c001-tokens-primitives-floor-gates`
- Depends on: none
- Line budget: 1,200–1,600 changed lines

## Description

Establish the locked **Obsidian Editorial Newsroom** token, primitive, motion, and accessibility foundation from `design.md` and eliminate global Hallmark Floor `FAIL`s across the base stylesheets and `index.html`. Once merged, every route inherits a strict 4px spacing scale, `:root`-only color tokens, explicit property transitions (zero `transition: all` or `width`/`height` animations), instant `>= 3:1` `:focus-visible` outlines, `overflow-x: clip`, and hairline-first surface primitives without 3px colored side stripes or uniform card hover lifts.

## Source evidence

- `frnt-nd-audit.md`:
  - Gates `7a` / `48`: 20 color-literal `FAIL`s (`09_responsive.css:93-96`, `02_base.css:47`, `02b_primitives.css:68`, etc.).
  - Gate `7b`: `--brand-hover: #FFFFFF` (`01_tokens.css:105`).
  - Gate `10a`: `transition: all` and `width`/`height` animations (`02_base.css:112,124`, `02b_primitives.css:142,201,230`, `03_layout.css:13,27,164`).
  - Gate `12`: overshoot easing `--ease-tactile` (`01_tokens.css:71`).
  - Gate `26a`: suppressed `:focus-visible` outline on `input/textarea/select` (`02_base.css:23`).
  - Gate `34`: missing `overflow-x: clip` on `html, body` (`02_base.css:3`) and `100vw` (`03_layout.css:230,260`, `09_responsive.css:42,59`).
  - Gate `24b`: off-scale spacing values; Gate `3`: 3px colored side stripes (`02b_primitives.css:189-193`); Gate `11`: uniform hover lift (`02b_primitives.css:82-85`); Finish `F23`: missing `<meta name="description">` (`index.html:1-10`).
- `design.md`: Tokens, Surfaces & grid, Controls, Motion, Accessibility & robustness.

## Scope

- Add `--space-1`..`--space-12` (4px scale) and warm `--brand-hover: #F5F4F0` in `01_tokens.css`; replace overshoot `--ease-tactile` with crisp exponential ease-out.
- Lift all `#fff`/`#000`/`#444` and other color literals in `02_base.css`, `02b_primitives.css`, `03_layout.css`, `09_responsive.css` into `:root` tokens.
- Replace `transition: all` and `width`/`height` transitions in base/layout primitives with explicit property transitions and `transform: scaleX/Y()`.
- Restore instant `>= 3:1` `:focus-visible` outline on `input`, `textarea`, `select`, and interactive controls; add `html, body { overflow-x: clip }` and replace `100vw` with `100%`.
- Refactor `.surface-card` / primitive card recipes in `02b_primitives.css` to support hairline-separated editorial surfaces, drop 3px colored side stripes, and remove uniform `translateY(-1px)` + shadow hover lift.
- Add `<meta name="description">` to `reader/frontend/index.html`.

## Out of scope

- Page-level mastheads, `.pg-tabs` switchboards, `#title-pop`, `#chat`, and sidebar IA (Campaign `002`).
- Route-specific view recompositions (Campaigns `003`–`008`).

## Target behavior

Base tokens, layout containers, and UI primitives conform to `design.md` with zero Floor `FAIL`s in the base/layout stylesheets, while preserving existing DOM structure and route behavior for downstream campaigns.

## Effects

- Data and migration: None.
- Security and authorization: Preserves `AGENTS.md` #12 CSP (no inline `<style>` or external assets; `index.html` build-stamp and SHA-256 hash updated via `npm run build`).
- UI and interaction: Instant focus rings, calm non-overshoot transitions, no horizontal viewport overflow, and hairline-ready primitives.
- Failure and recovery: Pure CSS + `<meta>` tag change; easily reversible via `git revert`.

## Acceptance criteria

- [ ] Zero color literals outside `:root` in `02_base.css`, `02b_primitives.css`, `03_layout.css`, `09_responsive.css`.
- [ ] Zero `transition: all`, `width`/`height` animations, or `100vw` in those files; `html, body { overflow-x: clip }` verified.
- [ ] `<meta name="description">` present in `reader/frontend/index.html`.
- [ ] `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build` passes and `reader/static/dist/` is updated.
- [ ] Fast pytest suite (`tests -q --ignore=tests/test_browser_parity.py --ignore=tests/test_milestone2_browser.py --ignore=tests/test_milestone3_browser.py`) passes including `test_build_stamp.py`.

## Risks

- Changing primitive card classes in `02b_primitives.css` could shift spacing on untouched views before M2–M4; mitigate by keeping legacy spacing aliases or scoped helpers until downstream campaigns migrate each view.

## Rollback

Revert the PR commit(s) and rebuild `reader/static/dist/`.

## Definition of done

- [ ] Every acceptance criterion has evidence.
- [ ] No placeholder or stub is presented as complete behavior.
- [ ] No secrets or sensitive evidence are committed.

## Stages

Stages and parts (`phase-001-0001/`) will be detailed when Campaign `001` is promoted from `draft` to `ready`.
