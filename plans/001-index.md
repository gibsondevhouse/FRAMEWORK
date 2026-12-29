# Campaign register

> A register of active and archived campaigns.

## Sequencing

M1–M8 are complete. **M9** is wrapping with `DEV-166` ([PR #59](https://github.com/gibsondevhouse/FRAMEWORK/pull/59) open to `main`). **M11 — Reader, Side-by-Side & Assistant Workstation** is the active milestone: Campaign `023` (`DEV-167`) polishes the primary reader, `#split-pane`, and `#chat` side panel appearance, immediately followed by Campaign `024` (`DEV-168`) for runtime hardening, context management, and controller synchronization. **M10 — Notifications & BYOK Integrations** follows as planned.

## Milestones

| ID | Goal | Status |
| --- | --- | --- |
| M1 | Design System Foundation & Global Chrome | done |
| M2 | Broadsheet Front Page & Editorial Newsroom | done |
| M3 | Publication-Grade Legal Readers | done |
| M4 | Library Truth, Search, Workspaces, Settings & Help | done |
| M5 | Hallmark Zero-Gate Sweep & Baseline Lock | done |
| M6 | Calendar · Federal Deadlines & Regulatory Timeline | done |
| M7 | Home Hero · Linear × Split-Flap Dispatch Board | done |
| M8 | Hosted Feed Service · Automated Ingest, Follows & Chat-First Shell | done |
| M9 | Editorial UI: Settings, App Shell, Home, Library & Readability | in-review |
| M10 | Notifications & BYOK Integrations | planned |
| M11 | Reader, Side-by-Side & Assistant Workstation | active |

Next free campaign ID: **025**

## Frontend

| ID | Milestone | Plan | State | Depends on |
| --- | --- | --- | --- | --- |
| 001 | M1 | [Design Tokens, Base Primitives & Floor Gate Zero](merged/001-tokens-primitives-floor-gates/001-plan.md) | merged | none |
| 002 | M1 | [Unified Masthead, Underline Switchboard & Global Chrome](merged/002-masthead-switchboard-chrome/002-plan.md) | merged | 001 |
| 003 | M2 | [Home Broadsheet Front Page & First-Run Welcome](merged/003-home-broadsheet-welcome/003-plan.md) | merged | 002 |
| 004 | M2 | [Ranked Editorial Newsroom](merged/004-editorial-newsroom/004-plan.md) | merged | 002 |
| 005 | M3 | [Serif Reader System, Sticky Offsets & Corpus Staging](merged/005-serif-readers-staging/005-plan.md) | merged | 002 |
| 006 | M3 | [Constitution & Public Law Text Integrity and Reader Craft](merged/006-constitution-plaw-craft/006-plan.md) | merged | 005 |
| 007 | M4 | [Canonical Corpus Counts & Library Editorial Overhaul](merged/007-corpus-counts-library/007-plan.md) | merged | 003 |
| 008 | M4 | [Search, Workspaces, Settings & Help/Data Sources Unification](merged/008-search-workspaces-settings-help/008-plan.md) | merged | 002 |
| 009 | M5 | [Hallmark Zero-Gate Sweep, Responsive QA & Playwright Baseline Lock](merged/009-hallmark-sweep-baselines/009-plan.md) | merged | 004, 006, 007, 008 |

## Calendar (Full-Stack)

| ID | Milestone | Plan | State | Depends on |
| --- | --- | --- | --- | --- |
| 010 | M6 | [Calendar Backend API & Month Grid UI](merged/010-calendar-api-month-grid/010-plan.md) | merged | 002 |
| 011 | M6 | [Upcoming Deadline Radar, Faceted Filters & Cross-App Integration](merged/011-calendar-radar-filters-integration/011-plan.md) | merged | 010 |
| 012 | M6 | [iCalendar (.ics) Export & Multi-Framework Expansion](merged/012-calendar-ics-multiframework/012-plan.md) | merged | 011 |

## Home Hero (M7)

| ID | Milestone | Plan | State | Depends on |
| --- | --- | --- | --- | --- |
| 013 | M7 | [Split-Flap Engine, Character Diffing & Motion Primitives](merged/013-hero-split-flap-engine/013-plan.md) | merged | 002 |
| 014 | M7 | [Home Hero Dispatch Board & Live Telemetry Cluster](merged/014-hero-dispatch-board-telemetry/014-plan.md) | merged | 013 |
| 015 | M7 | [Hero Micro-Interactions, A11y, Perf & Baseline Lock](merged/015-hero-microinteractions-hardening/015-plan.md) | merged | 014 |

## Hosted Feed Service (M8)

Campaign plans are written when each campaign starts; Linear issues `DEV-150`–`DEV-156`.

| ID | Milestone | Plan | State | Depends on |
| --- | --- | --- | --- | --- |
| 016 | M8 | [Automated Hosted Ingest & Integrity Gate](merged/016-automated-hosted-ingest/016-plan.md) (`DEV-150`) | merged | none |
| 017 | M8 | [Section-Level Change Log & Upstream Routing](merged/017-section-change-log/017-plan.md) (`DEV-151`) | merged | 016 |
| 018 | M8 | [Whole-Title Follows, Subscriber Feed & Daily Digest](merged/018-whole-title-follows/018-plan.md) (`DEV-152`) | merged | 017, 019 |
| 019 | M8 | [Chat-First Shell, Persistent Threads & Role-Aware Landing](merged/019-chat-first-shell/019-plan.md) (`DEV-153`) | merged | 016 |
| 020 | M8 | [Corpus Mini-App Contract: Tool Packs, Deep Links & Result Cards](merged/020-corpus-mini-app-contract/020-plan.md) (`DEV-154`) | merged | 017, 018, 019 |
| 021 | M8 | [Multi-Provider Assistant Adapter & BYOK](merged/021-multi-provider-byok/021-plan.md) (`DEV-155`) | merged | 016 |
| 022 | M8 | [Perplexity Web-Research Tool & Admin Research Console](merged/022-perplexity-web-research/022-plan.md) (`DEV-156`) | merged | 021 |

## Reader, Side-by-Side & Assistant Workstation (M11)

Linear milestone `cffee795-5162-4368-b4b6-e067a7ca2624`; issues `DEV-167`–`DEV-168`.

| ID | Milestone | Plan | State | Depends on |
| --- | --- | --- | --- | --- |
| 023 | M11 | [Reader, Side-by-Side Reader & Assistant Side Chat Appearance](active/023-reader-split-assistant-ui/023-plan.md) (`DEV-167`) | active | `DEV-166` (PR #59) |
| 024 | M11 | [Assistant Runtime Hardening, Multi-Framework Context & Controller](active/024-assistant-runtime-context-controller/024-plan.md) (`DEV-168`) | draft | 023 |
