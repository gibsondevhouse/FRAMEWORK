# Campaign 008: Search, Workspaces, Settings & Help/Data Sources Unification

## Metadata

- Milestone: M4 — Library Truth, Search, Workspaces, Settings & Help
- Domain: frontend
- Lifecycle: implementation
- Status: merged (`dev`)
- Owner: TBD
- Source revision: `HEAD`
- Target: `reader/frontend/src/views/search.ts`, `projects.ts`, `data_sources.ts`, `help.ts`, `integrity.ts`, `panels/settings_panel.ts`, `styles/06_panels_proj.css`, `styles/11_settings_help.css`
- Branch or PR: `feat/c008-search-workspaces-settings-help`
- Depends on: `002`
- Line budget: 1,800–2,400 changed lines

## Description

Bring Search (`#/search`), Workspaces (`#/projects`), Settings (`#/settings*`), and Help/Data Sources (`#/help`) onto the unified `.pg` serif masthead and hairline editorial grid system, and resolve every live visual/functional defect on these four routes.

## Source evidence

- `frnt-nd-audit.md`:
  - Search (`#/search?q=safety`): sidebar leaves `Home` highlighted; first Public Law title renders underlined while others do not; sans-serif H1 in narrow `820px` container (`search.ts`, `03_layout.css:283`).
  - Workspaces (`#/projects`): sans-serif H1 with bare `Home` text above it; 3px cyan stripe card; disconnected from `.pg` masthead (`projects.ts`, `06_panels_proj.css:105-125`).
  - Settings (`#/settings*`): double dropdown arrow (`▼` + `v`) on `Template` `<select>` (`data_sources.ts:132`); huge empty void under `CLAUDE` beside tall `APPEARANCE` card (`11_settings_help.css:129`); orphaned controls below `Start from a template` card; `CHECK` tab subtitle truncates.
  - Help (`#/help`): `CFR Library · 0 titles` displays a **green synced dot**; 96px rounded-square icon tiles (`11_settings_help.css:44-49`, `Gate 3`); `.help-footnote p` at `76ch` (`Gate 25`); legacy OSHA-only copy (`help.ts:101`); tracked-caps eyebrows (`11_settings_help.css:30,54,138,156`).
- `design.md`: Composition per route — **Library / Search / Workspaces / Settings / Help**.

## Scope

- Migrate Search, Workspaces, Settings, and Help to the `.pg` serif masthead (`page_shell.ts`), hairline separators, and sentence-case untracked metadata.
- Fix Search sidebar active state (do not leave `Home` highlighted on `#/search`), Public Law result link underline consistency, and container width.
- Remove bare `Home` text and 3px cyan stripe card on Workspaces (`#/projects`, `06_panels_proj.css`).
- Fix Settings double `<select>` arrow (`appearance: none` / custom chevron parity), rebalance `CLAUDE` / `APPEARANCE` grid void, integrate orphaned `Start from a template` controls, and prevent `CHECK` tab truncation.
- Fix Help green synced dot on `0 titles` (fix the predicate per `design.md`), replace 96px icon tiles, cap `.help-footnote p` at `65ch–68ch` (`Gate 25`), update legacy OSHA-only copy to federal-only scope, and clean `11_settings_help.css` color literals/eyebrows.

## Out of scope

- Backend `/api/settings/env` or `/api/search` contract changes.
- Home, Newsroom, Readers, or Library (Campaigns `003`–`007`).

## Target behavior

Search, Workspaces, Settings, and Help share one editorial masthead and hairline layout system, with all reported `<select>`, active-nav, status-dot, measure, and void defects resolved.

## Effects

- Data and migration: None.
- Security and authorization: Preserves `AGENTS.md` #10 (`.env` modal never logs keys) and #12 (CSP).
- UI and interaction: All settings forms, `.env` editing, workspace clipping, and search filtering remain intact.
- Failure and recovery: Isolated to the four utility views and `06_panels_proj.css` / `11_settings_help.css`.

## Acceptance criteria

- [x] Search highlights Search (not Home) in sidebar, uses the serif `doc-title` masthead, and renders Public Law links consistently. *(Rail active-state logic in `nav.ts` matches `#/search`; the search H1 is serif and its container is `1080px` — the audit-era defects were already fixed by the M2/002 redesign; dot chains swept.)*
- [x] Workspaces has a serif masthead, no bare `Home` text, and no 3px colored card stripe. *(Bare `doc-kicker` breadcrumbs removed from both Workspaces pages; `06_panels_proj.css` uses hairline tokens only.)*
- [x] Settings `Template` `<select>` has a single dropdown arrow, no `CLAUDE`/`APPEARANCE` void, no orphaned controls, and no `CHECK` tab truncation. *(`.set-select` is `appearance: none` with one token chevron; the settings grid is a 2-column hairline card grid with `align-items: start`; folio dots → dashes.)*
- [x] Help `0 titles` does not show a green synced dot; `.help-footnote p` is `<= 68ch`; no 96px rounded-square icon tiles or OSHA-only copy. *(Status chips key off real counts; the footnote is `68ch`; Help cards are 40px hairline rows; DOL/OSHA copy is optional-source framed.)*
- [x] `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build` passes; fast pytest suite passes.

## Risks

- `data_sources.ts` and `settings_panel.ts` interact with `.env` modal and template presets; test all Settings sub-tabs manually or via unit tests.

## Rollback

Revert PR and rebuild `reader/static/dist/`.

## Definition of done

- [ ] Every acceptance criterion has evidence.
- [ ] No placeholder or stub is presented as complete behavior.
- [ ] No secrets or sensitive evidence are committed.

## Stages

Stages and parts (`phase-008-0001/`) will be detailed when Campaign `008` is promoted from `draft` to `ready`.
