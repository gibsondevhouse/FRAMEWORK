# Campaign index

> Live dashboard of active, ready, and completed campaigns.

## Current milestone

- **M6 — Calendar · Federal Deadlines & Regulatory Timeline:** a local-first deadline calendar across the federal frameworks, with `GET /api/calendar`, `#/calendar` Month Grid, Upcoming Radar and RFC 5545 `.ics` export.

## In progress now

| Lane | Campaign | Stage | Part | Branch or PR | Files it touches | Next action |
| --- | --- | --- | --- | --- | --- | --- |
| calendar | 010 — Calendar Backend API & Month Grid UI | 002 `push-ready` | — | `claude/calendar-plans-10-11-12-28614d` | `reader/app/calendar.py`, `reader/app/routers/calendar.py`, `schemas.py`, `main.py`, tests, snapshots, docs, `frontend/src/{core,views}`, `13_calendar.css`, `static/dist/` | Open the PR and merge into `dev` |
| calendar | 011 — Upcoming Deadline Radar, Faceted Filters & Cross-App Integration | 002 `push-ready` | — | `claude/calendar-plans-10-11-12-28614d` | `calendar.py`, `schemas.py`, snapshots, nav/Home, `calendar_model.ts`, `calendar.ts`, `13_calendar.css`, baselines, docs | Open the PR and merge into `dev` |
| calendar | 012 — iCalendar (.ics) Export & Multi-Framework Expansion | 002 `push-ready` | — | `claude/calendar-plans-10-11-12-28614d` | `calendar_ics.py`, `calendar.py`, snapshots, `calendar_model.ts`, `calendar.ts`, `13_calendar.css`, baselines, docs | Open the PR and merge into `dev` |

## Active campaigns

None yet.

## Ready to start

None yet.

## Draft campaigns

- [003 — Home Broadsheet Front Page & First-Run Welcome](active/003-home-broadsheet-welcome/003-plan.md) (`M2`, depends on: `002`)
- [004 — Ranked Editorial Newsroom](active/004-editorial-newsroom/004-plan.md) (`M2`, depends on: `002`)
- [005 — Serif Reader System, Sticky Offsets & Corpus Staging](active/005-serif-readers-staging/005-plan.md) (`M3`, depends on: `002`)
- [006 — Constitution & Public Law Text Integrity and Reader Craft](active/006-constitution-plaw-craft/006-plan.md) (`M3`, depends on: `005`)
- [007 — Canonical Corpus Counts & Library Editorial Overhaul](active/007-corpus-counts-library/007-plan.md) (`M4`, depends on: `003`)
- [008 — Search, Workspaces, Settings & Help/Data Sources Unification](active/008-search-workspaces-settings-help/008-plan.md) (`M4`, depends on: `002`)
- [009 — Hallmark Zero-Gate Sweep, Responsive QA & Playwright Baseline Lock](active/009-hallmark-sweep-baselines/009-plan.md) (`M5`, depends on: `004, 006, 007, 008`)

## Done

- [001 — Design Tokens, Base Primitives & Floor Gate Zero](merged/001-tokens-primitives-floor-gates/001-plan.md) (`M1`, `merged` in `298682c`, stages: `2`, budget: `1,100` lines)
- [002 — Unified Masthead, Underline Switchboard & Global Chrome](merged/002-masthead-switchboard-chrome/002-plan.md) (`M1`, `merged` in `69789ee`, stages: `2`, budget: `1,050` lines)
