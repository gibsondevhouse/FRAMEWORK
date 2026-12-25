# Campaign 007: Canonical Corpus Counts & Library Editorial Overhaul

## Metadata

- Milestone: M4 — Library Truth, Search, Workspaces, Settings & Help
- Domain: frontend
- Lifecycle: implementation
- Status: merged (`dev`)
- Owner: TBD
- Source revision: `HEAD`
- Target: `reader/frontend/src/core/library_meta.ts`, `views/library.ts`, `library_usc.ts`, `library_constitution.ts`, `library_plaw.ts`, `styles/05_home_overview_lib.css` *(Library rules)*
- Branch or PR: `feat/c007-corpus-counts-library`
- Depends on: `003`
- Line budget: 1,800–2,400 changed lines

## Description

Establish one canonical source of truth for installed-corpus counts (titles, sections, bytes across Constitution, U.S.C., Public Laws, and CFR) and overhaul `#/library*` into the hairline editorial grid system from `design.md`. Fixes the Library Overview KPI lie (`0 titles / 0 Sections / 0 B` when Constitution and 2,204 Public Laws are installed), U.S.C. `0 of 53` vs. 54/tracked discrepancy, CFR `0 of 49` vs. Welcome's `50 titles` discrepancy, truncated tab subtitles/bundle footers, Part 1910 duplicate headings (`General — General`, `[Reserved] · Reserved`), and the dropped glyph (`3,′-Dichlorobenzidine`).

## Source evidence

- `frnt-nd-audit.md`:
  - Library (`#/library*`): Overview KPIs report `0 titles / 0 Sections / 0 B` despite installed Constitution (932 KB) and 2,204 Public Laws (318 MB); U.S.C. says `0 of 53` while Home/Sidebar show 3 tracked statutes; CFR says `0 of 49` vs. Welcome `50 titles`; tab subtitles and bundle footers truncate (`05a_page_system.css:84-91`); Part 1910 duplicates headings and drops a glyph (`3,′-Dichlorobenzidine`); `·` chains (`Gate 63`); `F7` identical card recipe.
- `design.md`: Composition per route — **Library**.

## Scope

- Create/centralize a canonical installed-corpus summary helper in `core/library_meta.ts` (consuming `/api/frameworks`, `/api/library`, `/api/usc/catalog`, `/api/constitution/status`, `/api/plaw/status` consistently) and wire Library Overview + tab KPIs to it.
- Reconcile U.S.C. (`of 54` main titles per `CLAUDE.md`) and CFR (`of 49` active / `50` incl. reserved Title 35) counts across Library and Welcome.
- Refactor `views/library.ts`, `library_usc.ts`, `library_constitution.ts`, `library_plaw.ts`, and Library CSS in `05_home_overview_lib.css` to replace card-soup (`F7`) and `·` chains (`Gate 63`) with hairline grids, sentence-case metadata, and non-truncating bundle footers.
- Fix Part 1910 duplicate headings (`General — General`, `[Reserved] · Reserved`) and the dropped glyph (`3,′-Dichlorobenzidine`) in Library/tree formatting.

## Out of scope

- Backend `/api/library` schema changes (unless a small read-only field fix is needed for Part 1910).
- Search, Workspaces, Settings, and Help views (Campaign `008`).

## Target behavior

Installed-corpus counts agree everywhere across the app; `#/library*` renders as an editorial catalog with hairline columns, zero truncated footers, and clean Part 1910 headings/glyphs.

## Effects

- Data and migration: None.
- Security and authorization: Preserves `AGENTS.md` #7, #9 (`statPill` for sync state only), and #12 (CSP).
- UI and interaction: Download, update, batch-download, cancel, and two-click remove flows remain intact.
- Failure and recovery: Verified by frontend unit tests and `test_library_front_page.py`.

## Acceptance criteria

- [x] Library Overview KPIs accurately include installed Constitution, Public Laws, U.S.C., and CFR counts and bytes.
- [x] U.S.C. (`54` main titles) and CFR counts are consistent across Home, Library, Welcome, and Help.
- [x] Part 1910 duplicate headings and dropped glyph (`3,′-Dichlorobenzidine`) are fixed.
- [x] Zero truncated bundle footers, card-soup `F7` containers, or `·` chains in `#/library*`.
- [x] `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build` passes; fast pytest suite passes.

## Risks

- `05_home_overview_lib.css` also styles Home (`003`); verify Home routes after Library CSS cleanup.

## Rollback

Revert PR and rebuild `reader/static/dist/`.

## Definition of done

- [ ] Every acceptance criterion has evidence.
- [ ] No placeholder or stub is presented as complete behavior.
- [ ] No secrets or sensitive evidence are committed.

## Stages

Stages and parts (`phase-007-0001/`) will be detailed when Campaign `007` is promoted from `draft` to `ready`.
