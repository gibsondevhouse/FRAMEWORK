# Milestones

> Milestones bound scope across campaigns. Every campaign targets one active milestone.

## Roadmap overview

| ID | Milestone | Status | Campaigns | Target outcome |
| --- | --- | --- | --- | --- |
| [M1](#m1--design-system-foundation--global-chrome) | Design System Foundation & Global Chrome | `done` | `001`, `002` | Every route inherits the locked Obsidian Editorial Newsroom tokens/surfaces/motion from `design.md`; global Floor `FAIL`s, the ~280px Home void, crushed `#title-pop`, `#chat` input clipping, and `Data Sources` IA collision are resolved. |
| [M2](#m2--broadsheet-front-page--editorial-newsroom) | Broadsheet Front Page & Editorial Newsroom | `done` | `003`, `004` | Home (`#/`) and Newsroom (`#/news`) hit the modern news media bar (*FT / Bloomberg / Economist / Politico Pro*): asymmetric broadsheet composition, ranked editorial desk, single-line underline tabs, zero card-soup, and zero `0 0 0 0` onboarding clutter. |
| [M3](#m3--publication-grade-legal-readers) | Publication-Grade Legal Readers | `done` | `005`, `006` | All primary-law readers (Constitution, U.S.C., Public Laws, CFR, Corpus Staging) share serif-led hierarchy, non-colliding sticky headers, intact Constitution Art. I § 2 clauses, clean Public Law USLM inline text, and accurate `Pub. L.` badges — while preserving `AGENTS.md` #9 reader contracts. |
| [M4](#m4--library-truth-search-workspaces-settings--help) | Library Truth, Search, Workspaces, Settings & Help | `done` | `007`, `008` | One canonical source of truth for installed-corpus counts across Home/Library/Welcome/Help; hairline editorial grids and unified `.pg` serif mastheads across `#/library*`, `#/search`, `#/projects`, `#/settings*`, and `#/help`; all remaining live route bugs fixed. |
| [M5](#m5--hallmark-zero-gate-sweep--baseline-lock) | Hallmark Zero-Gate Sweep & Baseline Lock | `done` | `009` | `sloplint --genre editorial --scope app` reaches 0 `FAIL` and clean `REFLEX`/`WARN` counts, all Playwright + CSP + unit/lint/typecheck suites pass, and visual baselines (`tests/baselines/{darwin,win32}/`) + docs are refreshed. |
| [M6](#m6--calendar--federal-deadlines--regulatory-timeline) | Calendar · Federal Deadlines & Regulatory Timeline | `done` | `010`, `011`, `012` | Open-standard, local-first regulatory calendar aggregating Federal Register deadlines, Unified Agenda timetables, and Public Law enactments with Month Grid, Upcoming Radar, cross-app links, and RFC 5545 `.ics` export for Google Calendar, Outlook, and Apple Calendar. |
| [M7](#m7--home-hero--linear--split-flap-dispatch-board) | Home Hero · Linear × Split-Flap Dispatch Board | `done` | `013`, `014`, `015` | Portfolio-grade Home hero section (`.hm-ticker-hero` only): zero-dependency mechanical split-flap telemetry engine, numbered hairline index rail (`01`–`05`), `--serif` editorial headline, live offline D.C. (ET) Register clock & 8:45 AM drop plate, 14-day SVG micro-histogram, keyboard-first micro-interactions, and locked accessibility/motion/baseline verification. |
| [M8](#m8--hosted-feed-service--automated-ingest-follows--chat-first-shell) | Hosted Feed Service · Automated Ingest, Follows & Chat-First Shell | `done` | `016`–`022` | One hosted server refreshes every served federal corpus on a schedule behind an integrity gate; subscribers never download or update — they follow whole titles, read a cited section-level change feed, and work from a chat-first assistant that opens each corpus as a mini app, on operator keys or BYOK. |
| [M9](#m9--editorial-ui-settings-app-shell-home-library--readability) | Editorial UI: Settings, App Shell, Home, Library & Readability | `done` | `DEV-157`–`DEV-158`, `DEV-163`–`DEV-166` | Editorial Obsidian redesign across Settings, outer app shell, Home, Library, Frameworks directories, and four-framework reader readability (plus cross-framework peek cards, `#main-tabs`, and `#split-pane` foundation). |
| [M10](#m10--notifications--byok-integrations) | Notifications & BYOK Integrations | `planned` | `DEV-159`–`DEV-162` | End-to-end regulatory alert dispatch (Email, Web Push, optional SMS) and free ($0) BYOK integrations (Discord webhooks, Telegram Bot API, Linear issue creation). |
| [M11](#m11--reader-side-by-side--assistant-workstation) | Reader, Side-by-Side & Assistant Workstation | `active` | `023`, `024` | Unified Obsidian Editorial workstation across primary reader, `#split-pane`, and `#chat`, followed by runtime hardening, multi-framework context management, and controller sync. |

## Execution sequencing

M1–M9 are complete (`M9` closed with `DEV-166` PR #59 merged in `76e13a8`). **M11 — Reader,
Side-by-Side & Assistant Workstation** is active (`023` → `024`); **M10 — Notifications & BYOK
Integrations** follows.

## M1 — Design System Foundation & Global Chrome

- **Status:** `done`
- **Working toward:** Every route inherits the locked Obsidian Editorial Newsroom tokens, surfaces, and motion rules from [`design.md`](../design.md), and all global Floor `FAIL`s plus chrome-level visual defects are eliminated.
- **In scope:**
  - `01_tokens.css`, `02_base.css`, `02b_primitives.css`, `03_layout.css`, `04_sidebar.css`, `05a_page_system.css`, `08_chat.css`, `09_responsive.css`, `index.html`.
  - `page_shell.ts`, `title_switcher.ts`, `chat.ts`, `rail.ts`, `sidebar.ts`.
  - Fixing the ~280px Home hero vertical void when Ask Claude opens at 1280×800, crushed `#title-pop` middle column and missing Constitution, `#chat` input/send button clipping, and `Data Sources` sidebar IA collision.
- **Explicitly deferred (belongs to M2+):**
  - Recomposing Home (`#/`) and Newsroom (`#/news`) layouts (M2).
  - Reader typography, sticky header offsets, and Constitution/Public Law text fixes (M3).
  - Library, Search, Workspaces, Settings, and Help view overhauls (M4).
- **Exit criteria:**
  - [x] Zero color literals outside `:root` in base/chrome stylesheets.
  - [x] Zero `transition: all`, `width`/`height` animations, or `100vw` sizing in base/chrome stylesheets; `html, body { overflow-x: clip }` active.
  - [x] Instant ≥ 3:1 `:focus-visible` outline on all interactive controls including inputs/selects.
  - [x] Ask Claude opens at 1280×800 with no ~280px vertical void; `#title-pop` displays Constitution and full framework names without 1–3 char truncation.
  - [x] `npx tsc --noEmit`, `npm run lint`, `npm test`, `npm run build`, and fast pytest suite pass.
- **Campaigns:**
  - [001 — Design Tokens, Base Primitives & Floor Gate Zero](merged/001-tokens-primitives-floor-gates/001-plan.md) (`merged`)
  - [002 — Unified Masthead, Underline Switchboard & Global Chrome](merged/002-masthead-switchboard-chrome/002-plan.md) (`merged`)

## M2 — Broadsheet Front Page & Editorial Newsroom

- **Status:** `done`
- **Working toward:** Home (`#/`) and Newsroom (`#/news`) operate as a cohesive modern news media front page and ranked editorial desk.
- **In scope:**
  - Home (`#/`) asymmetric broadsheet recomposition (Lead Briefing + Live Regulatory Wire + horizontal Federal Frameworks shelf + work footprint) and First-Run Welcome (`views/welcome.ts`).
  - Newsroom (`#/news`), FR preamble (`news_fr.ts`), Unified Agenda (`news_agenda.ts`), and Enforcement Case File (`news_case.ts`) editorial desk recomposition.
- **Explicitly deferred (belongs to M3+):**
  - Legal reader typography/parsing (M3).
  - Library catalog counts and utility routes (M4).
- **Exit criteria:**
  - [x] Home removes the carousel-with-dots and `0 0 0 0` onboarding box; folio and counts reflect installed frameworks accurately.
  - [x] Newsroom category tabs sit on a single horizontal underline rule with no `Unified Agenda` 2-row orphan; lead story is ranked by editorial weight with a dek instead of a key-value table.
  - [x] Zero `·` / `→` template joins or 3px colored card stripes in Home and Newsroom.
- **Campaigns:**
  - [003 — Home Broadsheet Front Page & First-Run Welcome](merged/003-home-broadsheet-welcome/003-plan.md) (`merged`)
  - [004 — Ranked Editorial Newsroom](merged/004-editorial-newsroom/004-plan.md) (`merged`)

## M3 — Publication-Grade Legal Readers

- **Status:** `done`
- **Working toward:** Every primary-law reader (Constitution, U.S.C., Public Laws, CFR, Corpus Staging) delivers publication-grade serif-led reading without layout collisions or text-parsing defects.
- **In scope:**
  - `07_reader.css`, CFR/U.S.C. readers (`reader.ts`, `reader_part.ts`, `reader_usc.ts`, `doc_utils.ts`, `view_head.ts`), Corpus Staging (`corpora.ts`).
  - Constitution clause parsing (`constitution_text.ts`, `reader_constitution.ts`) and Public Law reader/USLM inline rendering (`reader_plaw.ts`, `app/render/plaw_html.py`).
- **Explicitly deferred (belongs to M4+):**
  - Library, Search, Workspaces, Settings, Help routes (M4).
  - Final cross-repo Hallmark sweep and baseline re-recording (M5).
- **Exit criteria:**
  - [x] Serif display headings (`--serif`) across all readers; sticky table headers offset by `var(--view-head-h)` (Gate `56`).
  - [x] `Art. I, § 2` Clauses 1–5 parse distinctly with regression tests; raw GPO `* * * * * *` asterisks styled or cleaned.
  - [x] Public Law outline drawer badge reads `Pub. L.` and inline USLM tags render unbroken with proper spacing.
  - [x] All `AGENTS.md` #9 reader invariants preserved.
- **Campaigns:**
  - [005 — Serif Reader System, Sticky Offsets & Corpus Staging](merged/005-serif-readers-staging/005-plan.md) (`merged`)
  - [006 — Constitution & Public Law Text Integrity and Reader Craft](merged/006-constitution-plaw-craft/006-plan.md) (`merged`)

## M4 — Library Truth, Search, Workspaces, Settings & Help

- **Status:** `done`
- **Working toward:** Installed-corpus counts agree everywhere, and all catalog and utility routes match the unified masthead and hairline editorial grid system.
- **In scope:**
  - Canonical installed-corpus count helper and Library (`#/library*`) editorial overhaul, including Part 1910 duplicate headings and dropped glyph fix.
  - Search (`#/search`), Workspaces (`#/projects`), Settings (`#/settings*`), and Help/Data Sources (`#/help`) unification and bug fixes.
- **Explicitly deferred (belongs to M5):**
  - Final `sloplint` zero-gate sweep and Playwright visual baseline refresh.
- **Exit criteria:**
  - [x] Installed-corpus counts (titles, sections, bytes) match across Home, Library, Welcome, and Help. *(Canonical `installedCorpusSummary` in `core/library_meta.ts`; Library wired; Help status chips key off real counts.)*
  - [x] Double `<select>` arrow, `CLAUDE` layout void, green `0 titles` synced dot, sidebar `Home` search highlight, and legacy OSHA-only copy are resolved. *(All verified fixed in `008`; several had already been fixed by the M1/M2 redesign.)*
  - [x] Search, Workspaces, Settings, and Help all use the serif masthead and hairline grid system.
- **Campaigns:**
  - [007 — Canonical Corpus Counts & Library Editorial Overhaul](merged/007-corpus-counts-library/007-plan.md) (`merged`)
  - [008 — Search, Workspaces, Settings & Help/Data Sources Unification](merged/008-search-workspaces-settings-help/008-plan.md) (`merged`)

## M5 — Hallmark Zero-Gate Sweep & Baseline Lock

- **Status:** `done`
- **Working toward:** Full Hallmark audit compliance, zero browser/CSP regressions, and locked visual baselines and documentation.
- **In scope:**
  - Residual spacing (`24b`), template punctuation (`63`), and inline `style=""` sweep across `reader/frontend/src/**`.
  - Responsive/container QA across desktop and compact viewports.
  - Playwright suites (`REQUIRE_BROWSER=1`), baseline refresh (`tests/baselines/{darwin,win32}/`), and docs (`CLAUDE.md`, `README.md`).
- **Explicitly deferred:**
  - None (closes the redesign).
- **Exit criteria:**
  - [x] `sloplint --genre editorial --scope app` reports 0 `FAIL`.
  - [x] `REQUIRE_BROWSER=1` Playwright suites pass with 0 CSP/policy violations.
  - [x] `tests/test_build_stamp.py`, `npx tsc --noEmit`, `npm run lint`, `npm test`, and full `pytest` pass.
- **Campaigns:**
  - [009 — Hallmark Zero-Gate Sweep, Responsive QA & Playwright Baseline Lock](merged/009-hallmark-sweep-baselines/009-plan.md) (`merged`)

## M6 — Calendar · Federal Deadlines & Regulatory Timeline

- **Status:** `done`
- **Linear milestone:** [Calendar · Federal Deadlines & Regulatory Timeline](https://linear.app/gibson-apps/project/framework-ce4bc630db49/overview#milestone-985fadce-787b-4129-9aea-2f43e3809f74) (`985fadce-787b-4129-9aea-2f43e3809f74`, `DEV-144`–`DEV-149`)
- **Working toward:** An open-source, self-hosted regulatory deadline calendar that aggregates dates already stored locally across federal frameworks and exports standard `.ics` files for Google Calendar, Microsoft Outlook, and Apple Calendar with zero OAuth or vendor lock-in.
- **Campaign map:**
  ```text
  002 (merged) ──► 010 (API + Month Grid) ──► 011 (Radar + Filters + Cross-App) ──► 012 (.ics Export + Multi-Framework)
                   DEV-144 + DEV-145          DEV-146 + DEV-147                     DEV-148 + DEV-149
  ```
- **In scope:**
  - Read-only `GET /api/calendar` backend deriving typed events from `fr.sqlite3` (`documents`, `document_cfr`, the system of record) with an `osha_news.sqlite3.articles` overlay limited to Public Inspection rows (`source = 'federal_register_pi'`, date from `scheduled_on`) and recent documents absent from the FR corpus; `dol_osha` rows excluded; stable event ids `{source}:{document_number}:{kind}:{date}` (`DEV-144`).
  - Sidebar `Navigate` entry (`G D`), `#/calendar` cross-framework route (`?date=YYYY-MM-DD`), Month Grid + Day Detail panel, pure helpers in `core/calendar_model.ts` (`DEV-145`).
  - Upcoming Deadline Radar (*This Week*, *Next 30 Days*, *Next 90 Days*) against the server `reference_date`, faceted filters, "My Scope" presets (*Installed Titles*, *My Workspaces*, read-only), and a URL-hash query contract (`DEV-146`).
  - Cross-app jumps (FR preamble, CFR section), plain-text edition freshness note, `GET /api/calendar/summary` feeding a 7-day urgent pill on the `Navigate` Calendar item and a compact Home "Upcoming Deadlines" card (`DEV-147`).
  - RFC 5545 `.ics` export (`GET /api/calendar/export.ics`, single `id` or filtered view, month-precision events excluded) for Google Calendar, Outlook and Apple Calendar (`DEV-148`).
  - Multi-framework expansion: Unified Agenda newest edition only (`timetable_json` dates `MM/DD/YYYY`, month-only `MM/00/YYYY` → `precision: "month"` in a non-collapsible "Projected this month" banner) and Public Laws (`laws.approved_date` ISO → "Enacted this month" list linking `#/law/{id}`), with source chips (`DEV-149`).
  - Docs per `AGENTS.md` on every campaign: `reader/API.md`, `CLAUDE.md`, `README.md`, `reader/README.md`, and `docs/bugs,quirks/README.md` (Agenda date/edition quirks).
- **Explicitly deferred (out of scope for M6):**
  - Workspace clipping of calendar filings (Workspaces have no filing/deadline item kind; needs new schema + migration).
  - Direct Google Calendar / Gmail API OAuth integration.
  - Direct Microsoft Graph API (Outlook email/calendar) OAuth integration.
  - Scheduled SMTP email digests for deadline alerts.
  - Indexes/migrations on `fr.sqlite3` date columns (queries scan `documents`; accepted unless profiling shows > ~150 ms).
- **Exit criteria:**
  - [x] `GET /api/calendar` returns deterministic, filtered events with stable ids, zero network calls, and handles missing stores gracefully; `route_inventory.json` and `get_calendar.json` pin the route and payload.
  - [x] `#/calendar` renders Month Grid, Day Detail, and Upcoming Radar with keyboard navigation, `escapeHtml`, delegated listeners, CSS tokens, and 0 CSP violations; works with zero CFR titles installed.
  - [x] Cross-app jumps, the plain-text freshness note, the 7-day nav pill and the Home "Upcoming Deadlines" card work without violating `AGENTS.md` #9 (no badges in the Contents sidebar; `statPill` stays sync-state only).
  - [x] Exported `.ics` files pass RFC 5545 escaping, 75-octet folding, CRLF and `VALUE=DATE` unit tests and open cleanly in Google Calendar, Outlook and Apple Calendar. *(Unit-level RFC 5545 conformance is verified by `tests/test_calendar_ics.py`; a live import into each vendor's calendar was not exercised.)*
  - [x] Unified Agenda month-precision milestones (`MM/00/YYYY`) render in a non-collapsible "Projected this month" banner (never fake day cells) and Public Law enactments link to `#/law/{id}` in an "Enacted this month" list.
  - [x] Every frontend-touching commit rebuilds and commits `reader/static/dist/`; sidebar and Home baseline drift is re-recorded per platform (`darwin`, `linux` via `make baselines-linux`, with a `win32` re-record note).
- **Campaigns:**
  - [010 — Calendar Backend API & Month Grid UI](merged/010-calendar-api-month-grid/010-plan.md) (`merged`, `DEV-144` + `DEV-145`)
  - [011 — Upcoming Deadline Radar, Faceted Filters & Cross-App Integration](merged/011-calendar-radar-filters-integration/011-plan.md) (`merged`, `DEV-146` + `DEV-147`)
  - [012 — iCalendar (.ics) Export & Multi-Framework Expansion](merged/012-calendar-ics-multiframework/012-plan.md) (`merged`, `DEV-148` + `DEV-149`)

## M7 — Home Hero · Linear × Split-Flap Dispatch Board

- **Status:** `done` (013/014/015 all merged 2026-12-25)
- **Scope boundary:** **Strictly the Home screen hero section (`.hm-ticker-hero`).** Zero changes to non-hero Home bands (`resumeCardHtml`, `workspacesCardHtml`, `deadlinesCardHtml`, `#hm-news`), sidebar chrome, or other routes.
- **Working toward:** Turn the Home hero into a signature, resume-grade piece of frontend engineering — pairing Linear's quiet obsidian hairline architecture with restrained, GPU-composited mechanical split-flap (Solari departure-board) telemetry and `--serif` editorial typography.
- **Campaign map:**
  ```text
  002 (merged) ──► 013 (Split-Flap Engine & Motion Primitives) ──► 014 (Hero Dispatch Board & Telemetry Cluster) ──► 015 (Micro-Interactions, A11y, Perf & Baseline Lock)
  ```
- **In scope:**
  - Zero-dependency, strictly typed split-flap engine (`core/split_flap_model.ts`, `components/split_flap.ts`, `styles/05b_split_flap.css`) with per-character diffing, rapid-target coalescing, and pure ET 8:45 AM Register schedule math.
  - Extracting `.hm-ticker-hero` out of `views/home.ts` into `components/home_hero.ts`, replacing dot carousel + default auto-rotation with numbered hairline index tabs (`01`–`05`) and an opt-in "Live cycle" toggle.
  - Left column: `--serif` editorial headline, split-flap status stamp (`CURRENT` / `STALE` / `CLOSING`), hairline briefing rows, actions.
  - Right column: Split-flap hero counter (changed digits flip in a staggered wave), live offline D.C. (ET) Register clock & 8:45 AM Public Inspection drop plate, and a 14-day inline SVG micro-histogram from real local counts.
  - Footer strip: Linear-style keycap hints (`← →`, `[` `]`, `G D`, `/`) alongside sync state and `Resume § …`.
  - Full hardening: roving tabindex keyboard navigation, rapid-click coalescing stress test, `@container` responsive QA (including 1280×800 with Ask Claude open), `.sr-only` accessibility, `prefers-reduced-motion` / `html[data-motion="less"]` snap fallback, `sloplint` 0 `FAIL` / 0 `WARN` on hero CSS, Playwright E2E tests, and baseline refresh.
- **Explicitly deferred (out of scope for M7):**
  - Non-hero Home bands (`resumeCard`, `workspacesCard`, `deadlinesCard`, `#hm-news`).
  - Mechanical click/flap audio or Web Audio synthesis.
  - External animation libraries (e.g., GSAP / Framer Motion) — violates zero-runtime-bloat & CSP philosophy.
  - New backend schemas or migrations.
- **Exit criteria:**
  - [x] Per-character diffing flips only changed cells; rapid clicks (`01 → 05` in 300ms) coalesce cleanly with zero stuck half-flipped flaps.
  - [x] Only GPU-composited `transform` and `opacity` animate; zero `transition: all`, zero layout thrash, zero color literals outside `:root`, and 0 CSP violations.
  - [x] Screen readers hear one coherent `.sr-only` string (visual flaps `aria-hidden="true"`); reduced-motion modes swap instantaneously/via 100ms opacity fade.
  - [x] Real local data only (no fabricated counters or fake chart bars); works cleanly with zero CFR titles installed.
  - [x] `sloplint --genre editorial --scope app` reports 0 `FAIL` / 0 `WARN` on `05b_split_flap.css` and hero rules; Playwright E2E, unit tests, `test_build_stamp.py`, and `make check` pass; `overview-dark-desktop.png` baselines refreshed (`darwin` + `linux`). *(66/66 browser tests incl. 3 new hero E2E tests; darwin re-recorded, linux via CI.)*
- **Campaigns:**
  - [013 — Split-Flap Engine, Character Diffing & Motion Primitives](merged/013-hero-split-flap-engine/013-plan.md) (`merged`, budget: `1,150` lines)
  - [014 — Home Hero Dispatch Board & Live Telemetry Cluster](merged/014-hero-dispatch-board-telemetry/014-plan.md) (`merged`, budget: `1,450` lines)
  - [015 — Hero Micro-Interactions, A11y, Perf & Baseline Lock](merged/015-hero-microinteractions-hardening/015-plan.md) (`merged`, budget: `1,050` lines)

## M8 — Hosted Feed Service · Automated Ingest, Follows & Chat-First Shell

- **Status:** `done`
- **Linear milestone:** [Hosted Feed Service · Automated Ingest, Follows & Chat-First Shell](https://linear.app/gibson-apps/project/framework-ce4bc630db49/overview#milestone-122a068d-4036-40cf-b65a-f87489f9c75b) (`122a068d-4036-40cf-b65a-f87489f9c75b`, `DEV-150`–`DEV-156`)
- **Working toward:** One hosted server refreshes every served federal corpus on a schedule behind an integrity gate, so subscribers never download or update anything: they follow whole titles, read a cited section-level change feed, and work from a chat-first assistant that opens each corpus as a mini app — on the operator's keys or their own (BYOK).
- **Campaign map:**
  ```text
  016 Ingest ──► 017 Change log ──► 018 Follows & feed ──► 019 Chat-first shell ──► 020 Mini-app contract ──► 021 Providers & BYOK ──► 022 Perplexity web tool
   DEV-150        DEV-151             DEV-152                DEV-153                DEV-154                 DEV-155                DEV-156
  ```
- **In scope:**
  - **Automated hosted ingest:** a compose sidecar or host timer refreshes served corpora (FR incremental daily; CFR/U.S.C./PLAW/Agenda only on a new upstream edition), runs `python -m app.integrity --offline`, promotes on success or alerts and keeps the last good edition. Manual daily loading is not a plan.
  - **Section-level change log:** per-section content hash at build time, diffed against the previous edition, appended to one global `changes(corpus, unit, section_id, kind added|amended|removed, edition_from, edition_to, summary, detected_at)` table; first build writes a baseline; failed/partial builds emit nothing. Upstream documents route to followed titles: FR document → cited CFR titles, Public Law → cited U.S.C. titles, Agenda entry → target CFR title.
  - **Whole-title follows:** a follow is one CFR title, one U.S.C. title, or the Constitution (one unit) — no part/section granularity, so nothing is missed; noise is filtered at the reading layer. `follows`, global `changes`, `follow_seen` watermark; Follow buttons on title page + library cards; subscriber feed grouped by day/part with one-line section diffs and deep links; only what the server serves can be followed; follows start from now.
  - **Chat-first end-user shell:** global persistent threads per account (stored server-side, in backups, deletable/exportable); home = suggestion chips + pinned daily follows digest; role-aware landing (operator console vs subscriber feed); the structured reader/navigator stays; no second frontend yet.
  - **Corpus mini apps:** each corpus exposes a tool pack (search/list/read/diff/follow), a canonical deep-link route and result cards; one orchestrator with corpus-scoped tool packs, never six agents; prose narrates and every claim deep-links into the reader at the exact section.
  - **Providers & BYOK:** one OpenAI-compatible adapter for Ollama Cloud and OpenRouter (Anthropic optional); capability-gated model picker; operator keys metered against `HOSTED_MONTHLY_TOKEN_CAP`; per-account BYOK keys encrypted at rest, masked, never logged, resolution account → platform → error, BYOK uncapped, fixed base-URL allowlist.
  - **Perplexity web tool:** opt-in, cached, quota'd external-web search / link summarizer / operator research console — labeled non-corpus, never the chat brain.
  - **Reuse already-built launch pieces:** hosted mode, Docker/Caddy, accounts, Stripe, backups, alerts, legal pages and the restore drill (`LRNCH` phases `DEV-136`–`DEV-143`).
- **Explicitly deferred (out of scope for M8):**
  - Case law corpus (CourtListener / CAP) until the product-direction line and Contract 8 source allowlist are amended.
  - Part/section-granularity follows, per-follow mute filters, and email digests of follows (in-app feed first; SMTP exists).
  - FR, Public Laws and Unified Agenda as follow units (they route to followed titles instead).
  - A separate admin and subscriber frontend; multi-worker/horizontal scaling.
- **Exit criteria:**
  - [x] A scheduled run with no manual step keeps every served corpus current; a failed or partial build never promotes and raises an alert.
  - [x] Updating a title records added/amended/removed rows per section; first builds emit zero change rows; a killed-and-rerun update yields exactly one set; "what changed in Title 29 since a date" is one query.
  - [x] A subscriber following 29 CFR sees section-level changes grouped by day/part with one-line summaries and deep links, plus FR rules citing the title; unread state is a per-follow watermark.
  - [x] Chat-first home: persistent per-account threads survive reload, backup and restore; suggestion chips + digest thread; citations open the corpus mini app card/reader; zero CSP violations.
  - [x] The assistant answers with tools on Ollama Cloud and OpenRouter through one adapter; the model picker hides non-tool-capable models; BYOK keys are encrypted, masked, never logged and uncapped; platform-key usage counts against the cap.
  - [x] Perplexity, if enabled, is opt-in, cached, quota'd and labeled outside FRAMEWORK; no web answer blends with corpus provenance.
  - [x] `make check`, mypy, `npx tsc --noEmit`, `npm run lint`, `npm test`, build stamp, snapshots, baselines and docs (`CLAUDE.md`, `README.md`, `reader/README.md`, `reader/API.md`, `docs/operations.md`) are green/updated; `route_inventory.json` updated; no `AGENTS.md` contract violated.
- **Campaigns:**
  - [016 — Automated Hosted Ingest & Integrity Gate](merged/016-automated-hosted-ingest/016-plan.md) (`merged`, `DEV-150`)
  - [017 — Section-Level Change Log & Upstream Routing](merged/017-section-change-log/017-plan.md) (`merged`, `DEV-151`)
  - [018 — Whole-Title Follows, Subscriber Feed & Daily Digest](merged/018-whole-title-follows/018-plan.md) (`merged`, `DEV-152`)
  - [019 — Chat-First Shell, Persistent Threads & Role-Aware Landing](merged/019-chat-first-shell/019-plan.md) (`merged`, `DEV-153`)
  - [020 — Corpus Mini-App Contract: Tool Packs, Deep Links & Result Cards](merged/020-corpus-mini-app-contract/020-plan.md) (`merged`, `DEV-154`)
  - [021 — Multi-Provider Assistant Adapter & BYOK](merged/021-multi-provider-byok/021-plan.md) (`merged`, `DEV-155`)
  - [022 — Perplexity Web-Research Tool & Admin Research Console](merged/022-perplexity-web-research/022-plan.md) (`merged`, `DEV-156`)

## M9 — Editorial UI: Settings, App Shell, Home, Library & Readability

- **Status:** `done` (`DEV-166` PR #59 merged in `76e13a8`)
- **Linear milestone:** [M9 · Editorial UI: Settings, App Shell, Home & Library](https://linear.app/gibson-apps/project/framework-ce4bc630db49/overview#milestone-1bfe023b-64e3-43eb-87fd-f85bfe2c6990) (`1bfe023b-64e3-43eb-87fd-f85bfe2c6990`, `DEV-157`–`DEV-158`, `DEV-163`–`DEV-166`)
- **Working toward:** Editorial Obsidian redesign across Settings, outer app shell, Home, Library, Frameworks directories, and four-framework reader readability (plus cross-framework peek cards, `#main-tabs`, and `#split-pane` foundation).
- **Issues:**
  - `DEV-157` — `[SET-1]` Editorial 6-tab Settings redesign, Downloads & Verification workbench, and inline connections (`Done`)
  - `DEV-158` — `[SET-2]` Assistant controller, context compaction & stacked-bar Usage analytics (`Done`)
  - `DEV-163` — `[UI-1]` De-chrome outer app shell around inset main pane (`Done`)
  - `DEV-164` — `[UI-2]` Editorial Home & Library interfaces (`Done`)
  - `DEV-165` — `[UI-3]` Frameworks UI Round 1: vocabulary sweep & 4-framework Library polish (`Done`)
  - `DEV-166` — `[UI-4]` Reader readability across articles, codes, and titles (`Done`, [PR #59](https://github.com/gibsondevhouse/FRAMEWORK/pull/59) merged in `76e13a8`)

## M10 — Notifications & BYOK Integrations

- **Status:** `planned`
- **Linear milestone:** [M10 · Notifications & BYOK Integrations](https://linear.app/gibson-apps/project/framework-ce4bc630db49/overview#milestone-1021c0f6-b9e4-4685-933f-ff8f908c8596) (`1021c0f6-b9e4-4685-933f-ff8f908c8596`, `DEV-159`–`DEV-162`)
- **Working toward:** End-to-end regulatory alert dispatch (Email, Web Push, optional SMS) and free ($0) BYOK integrations (Discord webhooks, Telegram Bot API, Linear issue creation) on top of M8–M9 preferences and `account_keys`.
- **Issues:** `DEV-159` (`[NOTIF-1]`), `DEV-160` (`[NOTIF-2]`), `DEV-161` (`[NOTIF-3]`), `DEV-162` (`[NOTIF-4]`).

## M11 — Reader, Side-by-Side & Assistant Workstation

- **Status:** `active`
- **Linear milestone:** [M11 · Reader, Side-by-Side & Assistant Workstation](https://linear.app/gibson-apps/project/framework-ce4bc630db49/overview#milestone-cffee795-5162-4368-b4b6-e067a7ca2624) (`cffee795-5162-4368-b4b6-e067a7ca2624`, `DEV-167`–`DEV-168`)
- **Working toward:** Turn FRAMEWORK's three core reading and research panes — the primary legal reader, the side-by-side secondary reader (`#split-pane`), and the right-hand Assistant panel (`#chat`) — into one cohesive, calm Obsidian Editorial workstation, followed immediately by runtime hardening, multi-framework context management, and controller synchronization.
- **Campaign map:**
  ```text
  PR #59 (DEV-166) ──► 023 (Reader + Split + Assistant Chat Appearance) ──► 024 (Runtime Hardening + Context + Controller)
                       DEV-167 · feat/reader-split-assistant-ui             DEV-168 · feat/assistant-runtime-context-controller
  ```
- **In scope:**
  - **Campaign `023` (`DEV-167`, active branch `feat/reader-split-assistant-ui` — Appearance & Workstation Ergonomics):**
    - Cohesive sticky reader header stack (`#main-tabs` + `#view-head`), unified `.doc-actions` bar, `#rail` stepping polish, and `#ask-float` selection popover craft across Constitution, U.S.C., Public Laws, and CFR.
    - Editorial parity inside `#split-pane` & `#split-tabs` (four-tier mastheads in `.split-head` / `.split-body`, quiet `.split-tools` strip, pane divider/wide mode ergonomics, unified tab chrome, `@container` multi-pane layout across 1280px–1600px+).
    - Assistant side chat (`#chat`) inset-pane appearance: outer border cleanup alongside `#main-stage`, refined `.chat-head` + overlay model picker trigger + quiet provider/BYOK indicator, editorial `.msg-user` / `.msg-assistant` / `.md` typography, `.tool-activity` research trace pills, `.result-card` deep-link cards, `.chat-empty` prompt starters, `.setup-card`, clean `.chat-context` pill bar, and polished `.chat-input` composer.
  - **Campaign `024` (`DEV-168`, draft follow-up branch `feat/assistant-runtime-context-controller` — Immediately After `023`):**
    - Multi-provider tool-loop resilience (Ollama Cloud & OpenRouter), timeout/retry/pre-stream fallback recovery, SSE cancellation & partial-turn persistence, malformed tool-argument guards, token-cap / rate-limit handling, and zero-leak error surfacing.
    - Multi-framework active-document context injection (Constitution, U.S.C., Public Laws, CFR, plus active `#split-pane` provision context), deterministic token budgeting against model `context_window`, citation-preserving turn compaction, and workspace pin scoping.
    - End-to-end controller state synchronization across `#chat-controller`, `#/chat`, and `#/settings`, per-thread vs default depth/model controls (`Brief` / `Balanced` / `Thorough`), provider priority & fallback telemetry, and live context-meter inspection/compaction actions.
- **Explicitly deferred (out of scope for M11):**
  - Notifications dispatch engine and Discord/Telegram/Linear BYOK integrations (tracked in `M10`).
  - New federal corpora or case-law ingestion.
  - Any reopening of `AGENTS.md` #9 locked reader decisions (no collapsible prose sections, no inline TOC box, no per-paragraph ticks, no main-panel breadcrumbs, no bottom prev/next cards).
- **Exit criteria:**
  - [ ] Primary reader, `#split-pane`, and `#chat` share one visual rhythm, inset-pane surface language, and `@container` behavior at 1280px–1600px+ and mobile widths with zero overflow or CSP violations.
  - [ ] Multi-provider assistant tool loops survive timeouts, malformed arguments, rate limits, and mid-stream cancellation cleanly with zero secret leaks.
  - [ ] Active-document and `#split-pane` context inject cleanly across all four federal frameworks, obey `context_window` budgets, and preserve legal citations across compaction.
  - [ ] Controller settings stay synchronized across `#chat-controller`, `#/chat`, and `#/settings`.
  - [ ] `npx tsc --noEmit`, `npm run lint`, `npm test`, `npm run build`, `ruff check app tests`, `mypy app`, `test_build_stamp.py`, fast pytest, and Playwright E2E pass.
- **Campaigns:**
  - [023 — Reader, Side-by-Side Reader & Assistant Side Chat Appearance](active/023-reader-split-assistant-ui/023-plan.md) (`active`, `DEV-167`)
  - [024 — Assistant Runtime Hardening, Multi-Framework Context & Controller](active/024-assistant-runtime-context-controller/024-plan.md) (`draft`, `DEV-168`, depends on `023`)
