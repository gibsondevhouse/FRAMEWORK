# Campaign index

> Live dashboard of active, ready, and completed campaigns.

## Sequencing

Milestones land in order **M2 → M3 → M4 → M6 close-out → M5 → M7**. **M7 is deferred** until
M2–M4 are merged, M6 is closed out, and the M5 stability gate (sloplint zero-gate, responsive
QA, Playwright baselines) is green. No M7 code lands while any M2–M5 campaign is open.

## Current milestone

- **M2 — Broadsheet Front Page & Editorial Newsroom:** recompose Home (`#/`) as an asymmetric broadsheet front page (Lead Briefing, Regulatory Wire, Frameworks shelf, work footprint) and Newsroom (`#/news`) as a ranked editorial desk. First campaign: `003`.

## In progress now

| Lane | Campaign | Stage | Part | Branch or PR | Files it touches | Next action |
| --- | --- | --- | --- | --- | --- | --- |
| broadsheet | 003 — Home Broadsheet Front Page & First-Run Welcome | draft → ready | — | `dev` (local, commit per stage) | `views/home.ts`, `views/welcome.ts`, `data/home_content.ts`, `styles/05_home_overview_lib.css` (Home/Welcome rules), `static/dist/` | Stage 1: broadsheet hero + Regulatory Wire + Frameworks shelf; remove carousel + `0 0 0 0` onboarding |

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
- [013 — Split-Flap Engine, Character Diffing & Motion Primitives](active/013-hero-split-flap-engine/013-plan.md) (`M7` **deferred**, depends on: `002`; starts after M2–M4 merged + M5 gate green)
- [014 — Home Hero Dispatch Board & Live Telemetry Cluster](active/014-hero-dispatch-board-telemetry/014-plan.md) (`M7` **deferred**, depends on: `013`)
- [015 — Hero Micro-Interactions, A11y, Perf & Baseline Lock](active/015-hero-microinteractions-hardening/015-plan.md) (`M7` **deferred**, depends on: `014`)

## Done

- [001 — Design Tokens, Base Primitives & Floor Gate Zero](merged/001-tokens-primitives-floor-gates/001-plan.md) (`M1`, `merged` in `298682c`, stages: `2`, budget: `1,100` lines)
- [002 — Unified Masthead, Underline Switchboard & Global Chrome](merged/002-masthead-switchboard-chrome/002-plan.md) (`M1`, `merged` in `69789ee`, stages: `2`, budget: `1,050` lines)
