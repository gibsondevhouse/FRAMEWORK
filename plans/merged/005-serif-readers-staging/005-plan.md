# Campaign 005: Serif Reader System, Sticky Offsets & Corpus Staging

## Metadata

- Milestone: M3 — Publication-Grade Legal Readers
- Domain: frontend
- Lifecycle: implementation
- Status: merged (`dev`)
- Owner: TBD
- Source revision: `HEAD`
- Target: `reader/frontend/src/styles/07_reader.css`, `reader/frontend/src/views/reader.ts`, `reader_part.ts`, `reader_usc.ts`, `doc_utils.ts`, `components/view_head.ts`, `components/corpora.ts`
- Branch or PR: `feat/c005-serif-readers-staging`
- Depends on: `002`
- Line budget: 1,500–2,000 changed lines

## Description

Bring all primary-law readers (CFR, U.S.C., and Corpus Staging) into the locked `--serif` editorial typography system, fix competing `sticky; top: 0` table headers (`Gate 56`), remove `07_reader.css` Floor `FAIL`s (color literals, `transition: all`, `100vw`, tracked-caps eyebrows), and fix Corpus Staging (`#/corpus/*`) visual defects — while strictly preserving every `AGENTS.md` #9 reader contract.

## Source evidence

- `frnt-nd-audit.md`:
  - `07_reader.css:47` (bold `Geist` sans-serif display headings on all readers).
  - Gate `56`: `07_reader.css:6,274,436,496` (`.view-head`, `.reg-table thead th`, sticky toolbars all use `top: 0`).
  - `07_reader.css`: 5 color literals (`Gate 48`), `transition: all` (`:446,501,733`), `100vw` (`:376`), 9 tracked-caps eyebrow hits (`Gate 54/67`).
  - Corpus Staging (`#/corpus/*`): ~0px top margin above bottom action row, `FR` drawer header repeating `FR FR`, static `Principal Enacted Acts` rows styled to look clickable (`components/corpora.ts`).
- `AGENTS.md` #9: No collapsible sections, inline TOC box, or per-paragraph ticks; no breadcrumb in main panel; no prev/next cards at bottom or in sidebar; no "Getting around" tips box; no badges/chips/per-row tags in Contents sidebar; rail hover never scrolls; `statPill` for sync state only; three reading modes stay.

## Scope

- Update `07_reader.css` so every reader display title and section/part heading uses `--serif` (`-0.02em` tracking, `text-wrap: balance`), while preserving `66ch` measure and `1.66` leading.
- Offset inner sticky headers (`.reg-table thead th`, sticky toolbars) by `var(--view-head-h)` so they never slide behind `#view-head` (`Gate 56`).
- Clean `07_reader.css` of color literals, `transition: all`, `100vw`, and tracked-caps mono eyebrows.
- Fix Corpus Staging (`components/corpora.ts`): add proper top margin above the bottom action row, deduplicate `FR FR` drawer header, and style static `Principal Enacted Acts` rows as non-interactive text unless actionable.

## Out of scope

- Constitution clause-splitting regex & GPO asterisks, and Public Law USLM inline-tag / drawer-badge fixes (Campaign `006`).
- Modifying `AGENTS.md` #9 reader invariants.

## Target behavior

CFR, U.S.C., and Corpus Staging readers present serene, publication-grade serif-led legal pages with non-colliding sticky headers and clean Corpus Staging drawers/rows.

## Effects

- Data and migration: None.
- Security and authorization: Preserves `AGENTS.md` #6 citation classes/anchors, #9 reader invariants, and #12 CSP.
- UI and interaction: Three reading modes (clause by clause, full section, full part), hover peeks, split pane, and `#view-head` stepping remain unchanged in behavior.
- Failure and recovery: Isolated to reader views, `corpora.ts`, and `07_reader.css`.

## Acceptance criteria

- [x] Every reader view uses `--serif` display headings; zero bold sans-serif H1s.
- [x] Inner sticky headers offset by `var(--view-head-h)` (`Gate 56` = 0).
- [x] Zero color literals, `transition: all`, `100vw`, or tracked-caps eyebrows in `07_reader.css`.
- [x] Corpus Staging fixes (`FR FR`, bottom action margin, `Principal Enacted Acts` styling) verified.
- [x] `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build` passes; fast pytest suite passes.

## Risks

- Changing `#view-head` height or sticky offsets can affect scroll-to-anchor (`#p{n}`, `#cl{N}`); verify anchor scroll-margin-top alongside `var(--view-head-h)`.

## Rollback

Revert PR and rebuild `reader/static/dist/`.

## Definition of done

- [ ] Every acceptance criterion has evidence.
- [ ] No placeholder or stub is presented as complete behavior.
- [ ] No secrets or sensitive evidence are committed.

## Stages

Stages and parts (`phase-005-0001/`) will be detailed when Campaign `005` is promoted from `draft` to `ready`.
