# Campaign register

> A register of active and archived campaigns.

## Sequencing

Milestones land in order **M2 → M3 → M4 → M6 close-out → M5 → M7**. **M7 is deferred**: campaigns
`013`–`015` start only after M2–M4 are merged, M6 is closed out, and the M5 stability gate is green.

## Milestones

| ID | Goal | Status |
| --- | --- | --- |
| M1 | Design System Foundation & Global Chrome | done |
| M2 | Broadsheet Front Page & Editorial Newsroom | active |
| M3 | Publication-Grade Legal Readers | draft |
| M4 | Library Truth, Search, Workspaces, Settings & Help | draft |
| M5 | Hallmark Zero-Gate Sweep & Baseline Lock | draft |
| M6 | Calendar · Federal Deadlines & Regulatory Timeline | draft |
| M7 | Home Hero · Linear × Split-Flap Dispatch Board | draft |

Next free campaign ID: **016**

## Frontend

| ID | Milestone | Plan | State | Depends on |
| --- | --- | --- | --- | --- |
| 001 | M1 | [Design Tokens, Base Primitives & Floor Gate Zero](merged/001-tokens-primitives-floor-gates/001-plan.md) | merged | none |
| 002 | M1 | [Unified Masthead, Underline Switchboard & Global Chrome](merged/002-masthead-switchboard-chrome/002-plan.md) | merged | 001 |
| 003 | M2 | [Home Broadsheet Front Page & First-Run Welcome](active/003-home-broadsheet-welcome/003-plan.md) | draft | 002 |
| 004 | M2 | [Ranked Editorial Newsroom](active/004-editorial-newsroom/004-plan.md) | draft | 002 |
| 005 | M3 | [Serif Reader System, Sticky Offsets & Corpus Staging](active/005-serif-readers-staging/005-plan.md) | draft | 002 |
| 006 | M3 | [Constitution & Public Law Text Integrity and Reader Craft](active/006-constitution-plaw-craft/006-plan.md) | draft | 005 |
| 007 | M4 | [Canonical Corpus Counts & Library Editorial Overhaul](active/007-corpus-counts-library/007-plan.md) | draft | 003 |
| 008 | M4 | [Search, Workspaces, Settings & Help/Data Sources Unification](active/008-search-workspaces-settings-help/008-plan.md) | draft | 002 |
| 009 | M5 | [Hallmark Zero-Gate Sweep, Responsive QA & Playwright Baseline Lock](active/009-hallmark-sweep-baselines/009-plan.md) | draft | 004, 006, 007, 008 |

## Calendar (Full-Stack)

| ID | Milestone | Plan | State | Depends on |
| --- | --- | --- | --- | --- |
| 010 | M6 | [Calendar Backend API & Month Grid UI](active/010-calendar-api-month-grid/010-plan.md) | active | 002 |
| 011 | M6 | [Upcoming Deadline Radar, Faceted Filters & Cross-App Integration](active/011-calendar-radar-filters-integration/011-plan.md) | draft | 010 |
| 012 | M6 | [iCalendar (.ics) Export & Multi-Framework Expansion](active/012-calendar-ics-multiframework/012-plan.md) | push-ready | 011 |

## Home Hero (M7)

| ID | Milestone | Plan | State | Depends on |
| --- | --- | --- | --- | --- |
| 013 | M7 | [Split-Flap Engine, Character Diffing & Motion Primitives](active/013-hero-split-flap-engine/013-plan.md) | draft | 002 |
| 014 | M7 | [Home Hero Dispatch Board & Live Telemetry Cluster](active/014-hero-dispatch-board-telemetry/014-plan.md) | draft | 013 |
| 015 | M7 | [Hero Micro-Interactions, A11y, Perf & Baseline Lock](active/015-hero-microinteractions-hardening/015-plan.md) | draft | 014 |
