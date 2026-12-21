# Campaign 002: Unified Masthead, Underline Switchboard & Global Chrome

## Metadata

- Milestone: M1 — Design System Foundation & Global Chrome
- Domain: frontend
- Lifecycle: validation
- Status: merged
- Owner: TBD
- Source revision: `d296e2c`
- Target: `reader/frontend/src/styles/04_sidebar.css`, `05a_page_system.css`, `08_chat.css`, `reader/frontend/src/components/page_shell.ts`, `title_switcher.ts`, `chat.ts`, `rail.ts`, `sidebar.ts`, with supporting `#title-pop` width and citation-chip hairline tweaks in `02_base.css`, `02b_primitives.css`, `09_responsive.css`
- Branch or PR: `feat/c002-masthead-switchboard-chrome` (merged to `main` in `69789ee`)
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

- [x] `sloplint --genre editorial --scope app reader/frontend` reports `0 FAIL`, `0 REFLEX 24b`, and `0 WARN` for `04_sidebar.css`, `05a_page_system.css`, and `08_chat.css`.
- [x] Chrome TS components (`title_switcher.ts`, `chat.ts`, `rail.ts`, `sidebar.ts`) have 0 UI `·` metadata joins and 0 avoidable inline `style=""` attributes.
- [x] `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build` passes and `reader/static/dist/` is committed.
- [x] `test_build_stamp.py` and fast `pytest` suite pass.

## Risks

- Changing `#tree-filter` or `.side-nav-tab` visual recipes (`WARN F7`) could slightly alter sidebar header height; verify sidebar scroll/sticky alignment in `reader_part` and `reader` views.

## Rollback

Revert PR and rebuild `reader/static/dist/`.

## Definition of done

- [x] Every acceptance criterion has evidence.
- [x] No placeholder or stub is presented as complete behavior.
- [x] No secrets or sensitive evidence are committed.

## Evidence

- `node .agents/skills/hallmark/scripts/sloplint.mjs --genre editorial --scope app reader/frontend`: `04_sidebar.css`, `05a_page_system.css`, and `08_chat.css` report 0 findings (0 `FAIL`, 0 `REFLEX`, 0 `WARN`). `.side-nav-tab` is sentence-case 12px `--w-medium` with no tracking; `#tree-filter` uses `--r-8` and `--space-2`; the sidebar tray/tabs use concentric capsule radii (`--r-10` / `--r-8`) so both `WARN F7` groups in `04_sidebar.css` clear by role. `.md table` carries `font-variant-numeric: tabular-nums`, `.suggestions button` uses a `--field` hairline instead of `--card-bg`/`--card-top`, and `.setup-card` uses `--raise` with a `--line` border. Campaign totals moved from 95 `FAIL` / 549 `REFLEX` / 13 `WARN` to 67 `FAIL` / 497 `REFLEX` / 11 `WARN`; the Campaign 001 stylesheets keep 0 findings (only the 3 expected `REFLEX 7b` print-token hits in `09_responsive.css`).
- Chrome TS: `title_switcher.ts`, `chat.ts`, `rail.ts`, and `sidebar.ts` have no multi-dot metadata chains. Tooltips, rail unit names, and corpus page titles use an em dash; chat audit fields and sidebar agency/heading meta render as separate spans (hairline columns for sidebar meta, built by one `agencyMetaHtml` helper); citation chips split cite and name with a hairline; the linked-CFR status label in `corpora.ts` uses an em dash. Remaining `·` are single byline dots allowed by Gate 63: the two `· FRAMEWORK` tab-title suffixes and the one corpus-kicker separator. `rail.ts` keeps two dynamic CSS custom property `style=""` attributes (`--w` bar width and `--rows` unit count); no avoidable inline styles remain. `page_shell.ts`'s header comment now describes single-line underline tabs and a hairline tab lead.
- `#title-pop` width and row layout: `.title-pop` was `width: min(348px, 100%)`, which resolved against the narrow `.title-menu` trigger (`max-width: 280px`) and squeezed `.tm-name`, and the row kept `.tm-num`/`.tm-meta` on the same nowrap line. `.title-pop` is now `width: 380px` in `02_base.css` with no `max-width`, and at `≤ 600px` (`09_responsive.css`) it becomes a fixed sheet under the topbar with `left`/`right: var(--space-2)`. `.tm-item` is a two-line grid (name first, `.tm-num`/`.tm-meta` in a secondary `.tm-sub` line) with wrapping names instead of ellipsis; `.tm-download` stays a single flex row. Measured with Playwright against the built app at 1280, 768, 601, 390 and 320px: every `.tm-name` has 0 horizontal overflow (scrollWidth = clientWidth, `text-overflow: clip`), gets 232–308px, and the longest wraps to two lines at 320px; the popover measures 380px wide at 601px and above, and left/right 8px at 390px (374px wide) and 320px (304px wide). The `.setup-card` background measures `rgb(17, 17, 20)` against the chat panel's `rgb(11, 11, 13)`.
- `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build`: `tsc` exit 0; `oxlint` 0 warnings / 0 errors; 27/27 tests pass; Vite rebuilt `reader/static/dist/` (`app.css`, `app.js`, `build-stamp.json` sha256 `171a0bc8a955ba8b3bc1dea4de0432b002830f6c5daafb6a0f0f788ecf7a4e8d`).
- Python: `tests/test_build_stamp.py` 2 passed; `tests/test_dependency_locks.py` 13 passed; fast suite 711 passed, 5 skipped, 558 subtests passed, with the same 1 pre-existing Windows-only failure (`tests/test_backup.py::BackupTests::test_restore_needs_confirmation_and_replaces_files_after_a_safety_copy`, `PermissionError` on `os.replace`) seen on `main` before Campaign 002. Functional browser checks `test_dark_newsroom_and_multijurisdiction_ui` and `test_chat_panel_toggle` pass (2 passed).
- Branch: `feat/c002-masthead-switchboard-chrome`, merged into `main` in merge commit `69789ee` (started from `main` at `8c2f99b`, whose only change since `d296e2c` was the Campaign 002 plan/index files). Part commits: `13fd85c` (`04_sidebar.css`), `254310c` (`05a_page_system.css` + `page_shell.ts`), `c3fe315` (`08_chat.css`), `2747cc5` (chrome TS metadata, `#title-pop` width, citation-chip hairline, rebuilt dist), `f260009` (two-line `.tm-item` layout, mobile sheet margins, capsule sidebar tabs, `.setup-card` surface, shared sidebar meta helper, rebuilt dist), plus the plan-status commits.

## Stages

- [x] [Stage 001: Sidebar & Shared Page System Zero-Gate Cleanup](phase-002-0001/phase-001.md)
- [x] [Stage 002: Chat Stylesheet, Chrome TS Punctuation Sweep & Build Verification](phase-002-0002/phase-002.md)
