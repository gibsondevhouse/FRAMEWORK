# Campaign 004: Ranked Editorial Newsroom

## Metadata

- Milestone: M2 — Broadsheet Front Page & Editorial Newsroom
- Domain: frontend
- Lifecycle: implementation
- Status: merged (`dev`)
- Owner: TBD
- Source revision: `HEAD`
- Target: `reader/frontend/src/styles/10_news.css`, `reader/frontend/src/views/news.ts`, `news_fr.ts`, `news_agenda.ts`, `news_case.ts`, `core/news_format.ts`, `components/news_activity.ts`
- Branch or PR: `feat/c004-editorial-newsroom`
- Depends on: `002`
- Line budget: 1,600–2,200 changed lines

## Description

Recompose Newsroom (`#/news`), FR preamble (`news_fr.ts`), Unified Agenda (`news_agenda.ts`), and Enforcement Case File (`news_case.ts`) into a ranked editorial desk matching `design.md`. Replaces the sans-serif H1, wrapping 7-tab pill bar, routine Paperwork Reduction Act hero + key-value table, and 3px colored card stripes with a `.pg` serif masthead, single-line underline tabs, a Lead Story ranked by editorial weight with a dek, a Secondary column, and a Wire rail.

## Source evidence

- `frnt-nd-audit.md`:
  - `10_news.css:11,33-37,114,146` (wrapping `Unified Agenda` pill, sans-serif H1, `100vw`).
  - `10_news.css:27,97-105,110` (tracked-caps eyebrows, 3px colored side stripes `Gate 3`, color literals `Gate 48`).
  - `views/news.ts`: routine OMB Paperwork notice given lead hero treatment with 3-row key-value table; enforcement cards linking to `#/library/29` when Title 29 is uninstalled; `·` template chains (`Gate 63`).
- `design.md`: Composition per route — **Newsroom `#/news`**.

## Scope

- Adopt the `.pg` serif masthead and single-line underline category tabs with counts (preventing `Unified Agenda` 2-row wrapping) in `10_news.css` and `views/news.ts`.
- Rank the Newsroom Lead Story by editorial weight (e.g., final/proposed rules & major notices over routine PRA notices) with an editorial dek instead of a key-value table, flanked by Secondary and Wire columns separated by 1px hairlines.
- Remove 3px colored card stripes, tracked-caps mono eyebrows (`NOTICE`, etc.), `100vw`, color literals, and `·` chains across `news.ts`, `news_fr.ts`, `news_agenda.ts`, `news_case.ts`, and `news_format.ts`.
- Guard enforcement/citation links to uninstalled CFR titles so they route cleanly to the Library/install flow rather than broken `#/library/29` assumptions.

## Out of scope

- Backend FR/DOL/Agenda ingestion or API payload changes.
- Home (`#/`) or Legal Readers (Campaigns `003`, `005`, `006`).

## Target behavior

`#/news` and its sub-views (`news_fr`, `news_agenda`, `news_case`) read as an authoritative regulatory newsroom with clear editorial hierarchy, single-line category tabs, and zero Floor/Reflex card-soup violations.

## Effects

- Data and migration: None.
- Security and authorization: Preserves `AGENTS.md` #7 (`safeHttpUrl`, `escapeHtml`) and #12 (CSP).
- UI and interaction: Tab switching, desk/agency filters, FR preamble reader, and case-file clipping remain fully functional.
- Failure and recovery: Isolated to `news*` modules and `10_news.css`.

## Acceptance criteria

- [x] Newsroom category tabs sit on a single horizontal underline rule with no `Unified Agenda` 2-row orphan.
- [x] Lead story is ranked by editorial weight and renders an editorial dek instead of a 3-row key-value table.
- [x] Zero 3px card stripes, color literals, `100vw`, or tracked-caps eyebrows in `10_news.css`.
- [x] `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build` passes; `test_news_frontend.py` and fast pytest suite pass.

## Risks

- `test_news_frontend.py` or `test_api_snapshots.py` may assert specific Newsroom DOM/formatter helpers; run `test_news_frontend.py` early in Stage 1.

## Rollback

Revert PR and rebuild `reader/static/dist/`.

## Definition of done

- [ ] Every acceptance criterion has evidence.
- [ ] No placeholder or stub is presented as complete behavior.
- [ ] No secrets or sensitive evidence are committed.

## Stages

Stages and parts (`phase-004-0001/`) will be detailed when Campaign `004` is promoted from `draft` to `ready`.
