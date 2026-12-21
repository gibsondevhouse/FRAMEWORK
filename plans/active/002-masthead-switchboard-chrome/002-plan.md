# Campaign 002: Unified Masthead, Underline Switchboard & Global Chrome

## Metadata

- Milestone: M1 — Design System Foundation & Global Chrome
- Domain: frontend
- Lifecycle: implementation
- Status: draft
- Owner: TBD
- Source revision: `HEAD`
- Target: `reader/frontend/src/styles/05a_page_system.css`, `04_sidebar.css`, `08_chat.css`, `reader/frontend/src/components/page_shell.ts`, `title_switcher.ts`, `chat.ts`, `rail.ts`, `sidebar.ts`, `reader/frontend/index.html`
- Branch or PR: `feat/c002-masthead-switchboard-chrome`
- Depends on: `001`
- Line budget: 1,500–2,000 changed lines

## Description

Unify the shared `.pg` page masthead and section switchboard across the app, and resolve all global chrome visual and IA defects (`#title-pop`, `#chat`, Home hero flex-basis void, and sidebar `Data Sources` IA collision). Once merged, every page using `page_shell.ts` renders a single hairline-separated editorial masthead with untracked sentence-case metadata and single-line underline tabs that never truncate; Ask Claude opens at 1280×800 without creating a ~280px blank void; `#title-pop` displays installed Constitution and full framework names; and the sidebar `Data Sources` navigation collision is resolved.

## Source evidence

- `frnt-nd-audit.md`:
  - Home/Ask Claude ~280px vertical void: `05a_page_system.css:33,153` (`flex: 1 1 340px` under `@container pg (max-width: 560px)`).
  - Card-inside-card `.pg-tabs` tray + truncated subtitles (4/5 tabs): `05a_page_system.css:44-91`.
  - Tracked-caps eyebrows & glued `>`/`→` links: `05a_page_system.css:25,27,75,159`.
  - Missing `text-wrap: balance` (`F3`): `05a_page_system.css:34`.
  - `#title-pop` fixed `348px` width crushing middle column to `Fai…`, `R…`, `T…` and omitting installed Constitution, plus `F24` hairline+36px shadow: `02_base.css:135-137`, `title_switcher.ts:82`.
  - `#chat` placeholder clipping into bright-white send button (`↑`) that looks active when empty + `10a` transitions: `08_chat.css:30,59`, `chat.ts`.
  - Sidebar `Data Sources` IA collision (`#/help` vs `#/settings/sources`): `index.html:133-136`, `help.ts:101`.
- `design.md`: Surfaces & grid, Typography, Composition, Controls.

## Scope

- Refactor `05a_page_system.css` and `page_shell.ts` to use 1px hairline folio/masthead rows, `--serif` display titles with `text-wrap: balance`, untracked sentence-case metadata, and single-line underline tabs (wrapping or widening cleanly, never truncating with `…`).
- Fix the `flex: 1 1 340px` column-flex bug in `05a_page_system.css` so opening Ask Claude at 1280×800 never produces a ~280px blank vertical void.
- Widen/restructure `#title-pop` in `title_switcher.ts` and `02_base.css` so framework names never crush to 1–3 chars, include the installed Constitution, and fix `F24` shadow/border conflict.
- Fix `#chat` input placeholder clipping and disabled/empty send button state in `08_chat.css` and `chat.ts`, removing `transition: all`.
- Resolve the sidebar `Data Sources` IA collision in `index.html` / `sidebar.ts` / `rail.ts` so `Connections & API Keys` (`#/help`) and `Data sources` (`#/settings/sources`) have distinct, unambiguous labels.

## Out of scope

- Individual view body recompositions for Home, Newsroom, Readers, Library, Search, Workspaces, Settings, and Help (Campaigns `003`–`008`).

## Target behavior

Global shell, masthead, switchboard, title switcher, sidebar, and chat drawer operate cleanly across desktop and compact viewports with zero truncation, zero vertical void, and consistent editorial styling.

## Effects

- Data and migration: None.
- Security and authorization: Preserves `AGENTS.md` #7 (`escapeHtml`, `createPopover`, `icon()`) and #12 (CSP).
- UI and interaction: Keyboard-accessible underline switchboard tabs, accurate `#title-pop` framework list, clear empty vs. ready chat send button state.
- Failure and recovery: Scoped to shell/chrome components; existing routes remain intact.

## Acceptance criteria

- [ ] `.pg-tabs` renders as single-line underline tabs on a 1px horizontal rule with zero `…` subtitle truncation at desktop width.
- [ ] Opening Ask Claude at 1280×800 on Home produces zero ~280px vertical void.
- [ ] `#title-pop` shows installed Constitution and readable framework names without 1–3 char truncation.
- [ ] `#chat` send button visually distinguishes empty/disabled from active state and placeholder never clips into the button.
- [ ] `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build` passes; fast pytest suite passes.

## Risks

- Changing `page_shell.ts` markup affects Home and Library simultaneously; keep exported helper signatures compatible until Campaigns `003` and `007` update their callers.

## Rollback

Revert PR and rebuild `reader/static/dist/`.

## Definition of done

- [ ] Every acceptance criterion has evidence.
- [ ] No placeholder or stub is presented as complete behavior.
- [ ] No secrets or sensitive evidence are committed.

## Stages

Stages and parts (`phase-002-0001/`) will be detailed when Campaign `002` is promoted from `draft` to `ready`.
