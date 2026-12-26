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
| follows | 018 — Whole-Title Follows, Subscriber Feed & Daily Digest (`M8`, `DEV-152`) | active | — | `feat/c018-whole-title-follows` | `reader/app/follows_store.py`, `reader/app/follows.py`, `reader/app/routers/follows.py`, `reader/app/{schemas,main,hosted,accounts,backup,migrate,schema_doc}.py`, `reader/frontend/src/{core/follows.ts,views/feed.ts,views/chat_home.ts,views/core.ts,views/library*.ts,styles/15_feed.css,router.ts,nav.ts,state.ts,main.js}`, `reader/static/dist/`, `reader/tests/{test_follows,test_hosted_browser,test_browser_parity,test_migrate}.py`, `reader/tests/snapshots/route_inventory.json`, `reader/DATA_DICTIONARY.md`, `plans/active/018-whole-title-follows/` | implement stages 001–002; then 020 (`DEV-154`) |

## Active campaigns

- **018 — Whole-Title Follows, Subscriber Feed & Daily Digest** (`M8`, `DEV-152`) — `feat/c018-whole-title-follows`: `follows.sqlite3`, whole-title follows, `/api/feed` + `/api/feed/digest`, follow buttons + `#/feed`, chat-home digest slot.

## Ready to start


## Draft campaigns

- 020 — Corpus Mini-App Contract: Tool Packs, Deep Links & Result Cards (`M8`, `DEV-154`)
- 021 — Multi-Provider Assistant Adapter & BYOK (`M8`, `DEV-155`)
- 022 — Perplexity Web-Research Tool & Admin Research Console (`M8`, `DEV-156`)

## Done

- [001 — Design Tokens, Base Primitives & Floor Gate Zero](merged/001-tokens-primitives-floor-gates/001-plan.md) (`M1`, `merged` in `298682c`)
- [002 — Unified Masthead, Underline Switchboard & Global Chrome](merged/002-masthead-switchboard-chrome/002-plan.md) (`M1`, `merged` in `69789ee`)
- [003 — Home Broadsheet Front Page & First-Run Welcome](merged/003-home-broadsheet-welcome/003-plan.md) (`M2`, `merged`)
- [004 — Ranked Editorial Newsroom](merged/004-editorial-newsroom/004-plan.md) (`M2`, `merged`)
- [005 — Serif Reader System, Sticky Offsets & Corpus Staging](merged/005-serif-readers-staging/005-plan.md) (`M3`, `merged`)
- [006 — Constitution & Public Law Text Integrity and Reader Craft](merged/006-constitution-plaw-craft/006-plan.md) (`M3`, `merged`)
- [007 — Canonical Corpus Counts & Library Editorial Overhaul](merged/007-corpus-counts-library/007-plan.md) (`M4`, `merged`)
- [008 — Search, Workspaces, Settings & Help/Data Sources Unification](merged/008-search-workspaces-settings-help/008-plan.md) (`M4`, `merged`)
- [009 — Hallmark Zero-Gate Sweep, Responsive QA & Playwright Baseline Lock](merged/009-hallmark-sweep-baselines/009-plan.md) (`M5`, `merged`)
- [010 — Calendar Backend API & Month Grid UI](merged/010-calendar-api-month-grid/010-plan.md) (`M6`, `merged`)
- [011 — Upcoming Deadline Radar, Faceted Filters & Cross-App Integration](merged/011-calendar-radar-filters-integration/011-plan.md) (`M6`, `merged`)
- [012 — iCalendar (.ics) Export & Multi-Framework Expansion](merged/012-calendar-ics-multiframework/012-plan.md) (`M6`, `merged`)
- [013 — Split-Flap Engine, Character Diffing & Motion Primitives](merged/013-hero-split-flap-engine/013-plan.md) (`M7`, `merged`)
- [014 — Home Hero Dispatch Board & Live Telemetry Cluster](merged/014-hero-dispatch-board-telemetry/014-plan.md) (`M7`, `merged`)
- [015 — Hero Micro-Interactions, A11y, Perf & Baseline Lock](merged/015-hero-microinteractions-hardening/015-plan.md) (`M7`, `merged`)
- [016 — Automated Hosted Ingest & Integrity Gate](merged/016-automated-hosted-ingest/016-plan.md) (`M8`, `DEV-150`, `merged` in `f0d1f45`)
- [017 — Section-Level Change Log & Upstream Routing](merged/017-section-change-log/017-plan.md) (`M8`, `DEV-151`, `merged` in `378b7ce`)
- [019 — Chat-First Shell, Persistent Threads & Role-Aware Landing](merged/019-chat-first-shell/019-plan.md) (`M8`, `DEV-153`, `merged` in `490b5b6`)
