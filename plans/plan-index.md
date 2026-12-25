# Campaign index

> Live dashboard of active, ready, and completed campaigns.

## Sequencing

Milestones landed in order **M2 → M3 → M4 → M6 → M5 → M7**; M1–M7 are complete (2026-12-25).
**M8 — Hosted Feed Service · Automated Ingest, Follows & Chat-First Shell** is the current
milestone; campaigns `016`–`022` run in order (plans are written when each campaign starts).

## Current milestone

- **M8 — Hosted Feed Service · Automated Ingest, Follows & Chat-First Shell:** one hosted server refreshes every served corpus on a schedule behind an integrity gate; subscribers follow whole titles (one CFR title, one U.S.C. title, the Constitution), read a cited section-level change feed, and work from a chat-first assistant that opens each corpus as a mini app — on operator keys or BYOK. First campaign: `016`.

## In progress now

| Lane | Campaign | Stage | Part | Branch or PR | Files it touches | Next action |
| --- | --- | --- | --- | --- | --- | --- |
| ingest | 016 — Automated Hosted Ingest & Integrity Gate (`M8`, `DEV-150`) | push-ready | — | `feat/c016-automated-hosted-ingest` (local commits, no PR yet) | `reader/app/alerts.py`, `reader/app/ingest_schedule.py`, `reader/app/config.py`, `reader/app/main.py`, `docker-compose.yml`, `hosted.env.example`, `reader/tests/test_ingest_schedule.py`, `docs/operations.md`, `CLAUDE.md`, `README.md`, `reader/README.md`, `plans/active/016-automated-hosted-ingest/` | PR review and merge; then start 017 (`DEV-151`) |

## Active campaigns

None.

## Ready to start

None.

## Draft campaigns

- 017 — Section-Level Change Log & Upstream Routing (`M8`, `DEV-151`)
- 018 — Whole-Title Follows, Subscriber Feed & Daily Digest (`M8`, `DEV-152`)
- 019 — Chat-First Shell, Persistent Threads & Role-Aware Landing (`M8`, `DEV-153`)
- 020 — Corpus Mini-App Contract: Tool Packs, Deep Links & Result Cards (`M8`, `DEV-154`)
- 021 — Multi-Provider Assistant Adapter & BYOK (`M8`, `DEV-155`)
- 022 — Perplexity Web-Research Tool & Admin Research Console (`M8`, `DEV-156`)

## Done

- [001 — Design Tokens, Base Primitives & Floor Gate Zero](merged/001-tokens-primitives-floor-gates/001-plan.md) (`M1`, `merged` in `298682c`)
- [002 — Unified Masthead, Underline Switchboard & Global Chrome](merged/002-masthead-switchboard-chrome/002-plan.md) (`M1`, `merged` in `69789ee`)
- [003 — Home Broadsheet Front Page & First-Run Welcome](active/003-home-broadsheet-welcome/003-plan.md) (`M2`, `merged`)
- [004 — Ranked Editorial Newsroom](active/004-editorial-newsroom/004-plan.md) (`M2`, `merged`)
- [005 — Serif Reader System, Sticky Offsets & Corpus Staging](active/005-serif-readers-staging/005-plan.md) (`M3`, `merged`)
- [006 — Constitution & Public Law Text Integrity and Reader Craft](active/006-constitution-plaw-craft/006-plan.md) (`M3`, `merged`)
- [007 — Canonical Corpus Counts & Library Editorial Overhaul](active/007-corpus-counts-library/007-plan.md) (`M4`, `merged`)
- [008 — Search, Workspaces, Settings & Help/Data Sources Unification](active/008-search-workspaces-settings-help/008-plan.md) (`M4`, `merged`)
- [009 — Hallmark Zero-Gate Sweep, Responsive QA & Playwright Baseline Lock](active/009-hallmark-sweep-baselines/009-plan.md) (`M5`, `merged`)
- [010 — Calendar Backend API & Month Grid UI](active/010-calendar-api-month-grid/010-plan.md) (`M6`, `merged`)
- [011 — Upcoming Deadline Radar, Faceted Filters & Cross-App Integration](active/011-calendar-radar-filters-integration/011-plan.md) (`M6`, `merged`)
- [012 — iCalendar (.ics) Export & Multi-Framework Expansion](active/012-calendar-ics-multiframework/012-plan.md) (`M6`, `merged`)
- [013 — Split-Flap Engine, Character Diffing & Motion Primitives](active/013-hero-split-flap-engine/013-plan.md) (`M7`, `merged`)
- [014 — Home Hero Dispatch Board & Live Telemetry Cluster](active/014-hero-dispatch-board-telemetry/014-plan.md) (`M7`, `merged`)
- [015 — Hero Micro-Interactions, A11y, Perf & Baseline Lock](active/015-hero-microinteractions-hardening/015-plan.md) (`M7`, `merged`)
