# Campaign 002: Unified Masthead, Underline Switchboard & Global Chrome

## Metadata

- Milestone: M1 — Design System Foundation & Global Chrome
- Domain: frontend
- Lifecycle: implementation
- Status: ready
- Owner: TBD
- Source revision: `d296e2c`
- Target: `reader/frontend/src/styles/04_sidebar.css`, `05a_page_system.css`, `08_chat.css`, `reader/frontend/src/components/page_shell.ts`, `title_switcher.ts`, `chat.ts`, `rail.ts`, `sidebar.ts`
- Branch or PR: `feat/c002-masthead-switchboard-chrome`
- Depends on: `001` (merged in `298682c`)
- Line budget: 1,050 changed lines (500 + 550)

## Description

Finish the **Obsidian Editorial Newsroom** masthead, sidebar, and global chrome cleanup on `HEAD` (`d296e2c`). Earlier commits (`30c7fc8`, `78dc6ee`) already landed the Home ~280px flex-basis fix, single-line underline `.pg-tabs`, Constitution in `#title-pop`, disabled empty `#chat` send button, and `Connections & keys` sidebar rename. This campaign clears all remaining Hallmark `sloplint` `FAIL`/`REFLEX`/`WARN` findings in `04_sidebar.css`, `05a_page_system.css`, and `08_chat.css`, updates the stale `page_shell.ts` doc comment, sweeps UI `·` chains and unnecessary inline `style=""` attributes across the chrome TypeScript components, and verifies `#title-pop` width.

## Source evidence

Verified on `HEAD` (`d296e2c`) via `node .agents/skills/hallmark/scripts/sloplint.mjs --genre editorial --scope app reader/frontend`:

- `04_sidebar.css`:
  - `FAIL 67 :13` — `.side-nav-tab` uses `text-transform: uppercase; letter-spacing: .06em` at `11px` in a label role.
  - `FAIL 24a` & `REFLEX 24b` (11 hits) — raw/off-scale spacing (`9px`, `6px`, `10px`, `5px`, `3px`, `4px`).
  - `WARN F7 :3, :13` — repeated container recipe on `#tree-filter` and `.side-nav-tab`.
- `05a_page_system.css`:
  - `FAIL 24a` & `REFLEX 24b` (20 hits) — raw/off-scale spacing (`22px`, `18px`, `6px`, `10px`, `14px`, `5px`, `3px`).
  - `components/page_shell.ts:5` — stale comment still refers to "cushioned tab switchboard" and "tab lead card".
- `08_chat.css`:
  - `FAIL 24a` & `REFLEX 24b` (21 hits) — raw/off-scale spacing (`10px`, `6px`, `14px`, `18px`, `5px`, `7px`, `9px`, `3px`).
  - `WARN F6 :80` — `.md table` at display size missing `font-variant-numeric: tabular-nums`.
  - `.suggestions button` (`:27-31`) and `.setup-card` (`:34`) still use `--card-bg` + `--card-top` card-soup styling.
- Chrome TS components (`components/`):
  - UI `·` chains (`Gate 63`) in `title_switcher.ts` (8), `chat.ts` (2), `rail.ts` (1), `sidebar.ts` (2).
  - Inline `style=""` attributes in `rail.ts` (2 hits).
  - `#title-pop` width (`02_base.css:134`, `width: min(348px, 100%)`): verify no 1–3 char truncation of framework names at desktop and compact widths.

## Scope

- Clear `FAIL 67`, `WARN F7`, `FAIL 24a`, and `REFLEX 24b` in `04_sidebar.css` (make `.side-nav-tab` sentence-case untracked and differentiate `#tree-filter`/`.side-nav-tab` recipes).
- Migrate all raw/off-scale spacing in `05a_page_system.css` to `var(--space-1..12)` and update `components/page_shell.ts` comments.
- Clear `FAIL 24a`, `REFLEX 24b`, and `WARN F6` in `08_chat.css`, and refine `.suggestions button` / `.setup-card` away from generic `--card-bg` card-soup.
- Sweep UI `·` chains in `title_switcher.ts`, `chat.ts`, `rail.ts`, and `sidebar.ts`, remove/replace unnecessary inline `style=""` in `rail.ts`, and verify `#title-pop` width.
- Rebuild `reader/static/dist/` and verify all frontend + backend fast tests.

## Out of scope

- Route-specific view recompositions for Home, Newsroom, Readers, Library, Search, Workspaces, Settings, and Help (Campaigns `003`–`008`).

## Target behavior

`04_sidebar.css`, `05a_page_system.css`, and `08_chat.css` report **0 `FAIL`**, **0 `REFLEX 24b`**, and **0 `WARN`** under `sloplint --genre editorial --scope app`, chrome TS components have clean sentence-case metadata without `·` chains, and `#title-pop` renders full framework names cleanly.

## Effects

- Data and migration: None.
- Security and authorization: Preserves `AGENTS.md` #7 (`escapeHtml`, `createPopover`, `icon()`) and #12 (CSP).
- UI and interaction: Sentence-case sidebar tabs, tabular figures in chat markdown tables, clean chrome metadata separators, and verified `#title-pop` sizing.
- Failure and recovery: Scoped to global chrome stylesheets and 5 component files; easily reversible via `git revert`.

## Acceptance criteria

- [ ] `sloplint --genre editorial --scope app reader/frontend` reports `0 FAIL`, `0 REFLEX 24b`, and `0 WARN` for `04_sidebar.css`, `05a_page_system.css`, and `08_chat.css`.
- [ ] Chrome TS components (`title_switcher.ts`, `chat.ts`, `rail.ts`, `sidebar.ts`) have 0 UI `·` metadata joins and 0 avoidable inline `style=""` attributes.
- [ ] `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build` passes and `reader/static/dist/` is committed.
- [ ] `test_build_stamp.py` and fast `pytest` suite pass.

## Risks

- Changing `#tree-filter` or `.side-nav-tab` visual recipes (`WARN F7`) could slightly alter sidebar header height; verify sidebar scroll/sticky alignment in `reader_part` and `reader` views.

## Rollback

Revert PR and rebuild `reader/static/dist/`.

## Definition of done

- [ ] Every acceptance criterion has evidence.
- [ ] No placeholder or stub is presented as complete behavior.
- [ ] No secrets or sensitive evidence are committed.

## Stages

- [ ] [Stage 001: Sidebar & Shared Page System Zero-Gate Cleanup](phase-002-0001/phase-001.md)
- [ ] [Stage 002: Chat Stylesheet, Chrome TS Punctuation Sweep & Build Verification](phase-002-0002/phase-002.md)
