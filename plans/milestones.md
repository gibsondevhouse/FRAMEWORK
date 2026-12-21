# Milestones

> Milestones bound scope across campaigns. Every campaign targets one active milestone.

## Roadmap overview

| ID | Milestone | Status | Campaigns | Target outcome |
| --- | --- | --- | --- | --- |
| [M1](#m1--design-system-foundation--global-chrome) | Design System Foundation & Global Chrome | `active` | `001`, `002` | Every route inherits the locked Obsidian Editorial Newsroom tokens/surfaces/motion from `design.md`; global Floor `FAIL`s, the ~280px Home void, crushed `#title-pop`, `#chat` input clipping, and `Data Sources` IA collision are resolved. |
| [M2](#m2--broadsheet-front-page--editorial-newsroom) | Broadsheet Front Page & Editorial Newsroom | `draft` | `003`, `004` | Home (`#/`) and Newsroom (`#/news`) hit the modern news media bar (*FT / Bloomberg / Economist / Politico Pro*): asymmetric broadsheet composition, ranked editorial desk, single-line underline tabs, zero card-soup, and zero `0 0 0 0` onboarding clutter. |
| [M3](#m3--publication-grade-legal-readers) | Publication-Grade Legal Readers | `draft` | `005`, `006` | All primary-law readers (Constitution, U.S.C., Public Laws, CFR, Corpus Staging) share serif-led hierarchy, non-colliding sticky headers, intact Constitution Art. I § 2 clauses, clean Public Law USLM inline text, and accurate `Pub. L.` badges — while preserving `AGENTS.md` #9 reader contracts. |
| [M4](#m4--library-truth-search-workspaces-settings--help) | Library Truth, Search, Workspaces, Settings & Help | `draft` | `007`, `008` | One canonical source of truth for installed-corpus counts across Home/Library/Welcome/Help; hairline editorial grids and unified `.pg` serif mastheads across `#/library*`, `#/search`, `#/projects`, `#/settings*`, and `#/help`; all remaining live route bugs fixed. |
| [M5](#m5--hallmark-zero-gate-sweep--baseline-lock) | Hallmark Zero-Gate Sweep & Baseline Lock | `draft` | `009` | `sloplint --genre editorial --scope app` reaches 0 `FAIL` and clean `REFLEX`/`WARN` counts, all Playwright + CSP + unit/lint/typecheck suites pass, and visual baselines (`tests/baselines/{darwin,win32}/`) + docs are refreshed. |

## M1 — Design System Foundation & Global Chrome

- **Status:** `active`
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
  - [ ] Zero color literals outside `:root` in base/chrome stylesheets.
  - [ ] Zero `transition: all`, `width`/`height` animations, or `100vw` sizing in base/chrome stylesheets; `html, body { overflow-x: clip }` active.
  - [ ] Instant ≥ 3:1 `:focus-visible` outline on all interactive controls including inputs/selects.
  - [ ] Ask Claude opens at 1280×800 with no ~280px vertical void; `#title-pop` displays Constitution and full framework names without 1–3 char truncation.
  - [ ] `npx tsc --noEmit`, `npm run lint`, `npm test`, `npm run build`, and fast pytest suite pass.
- **Campaigns:**
  - [001 — Design Tokens, Base Primitives & Floor Gate Zero](merged/001-tokens-primitives-floor-gates/001-plan.md) (`merged`)
  - [002 — Unified Masthead, Underline Switchboard & Global Chrome](active/002-masthead-switchboard-chrome/002-plan.md) (`pr-ready`)

## M2 — Broadsheet Front Page & Editorial Newsroom

- **Status:** `draft`
- **Working toward:** Home (`#/`) and Newsroom (`#/news`) operate as a cohesive modern news media front page and ranked editorial desk.
- **In scope:**
  - Home (`#/`) asymmetric broadsheet recomposition (Lead Briefing + Live Regulatory Wire + horizontal Federal Frameworks shelf + work footprint) and First-Run Welcome (`views/welcome.ts`).
  - Newsroom (`#/news`), FR preamble (`news_fr.ts`), Unified Agenda (`news_agenda.ts`), and Enforcement Case File (`news_case.ts`) editorial desk recomposition.
- **Explicitly deferred (belongs to M3+):**
  - Legal reader typography/parsing (M3).
  - Library catalog counts and utility routes (M4).
- **Exit criteria:**
  - [ ] Home removes the carousel-with-dots and `0 0 0 0` onboarding box; folio and counts reflect installed frameworks accurately.
  - [ ] Newsroom category tabs sit on a single horizontal underline rule with no `Unified Agenda` 2-row orphan; lead story is ranked by editorial weight with a dek instead of a key-value table.
  - [ ] Zero `·` / `→` template joins or 3px colored card stripes in Home and Newsroom.
- **Campaigns:**
  - [003 — Home Broadsheet Front Page & First-Run Welcome](active/003-home-broadsheet-welcome/003-plan.md) (`draft`)
  - [004 — Ranked Editorial Newsroom](active/004-editorial-newsroom/004-plan.md) (`draft`)

## M3 — Publication-Grade Legal Readers

- **Status:** `draft`
- **Working toward:** Every primary-law reader (Constitution, U.S.C., Public Laws, CFR, Corpus Staging) delivers publication-grade serif-led reading without layout collisions or text-parsing defects.
- **In scope:**
  - `07_reader.css`, CFR/U.S.C. readers (`reader.ts`, `reader_part.ts`, `reader_usc.ts`, `doc_utils.ts`, `view_head.ts`), Corpus Staging (`corpora.ts`).
  - Constitution clause parsing (`constitution_text.ts`, `reader_constitution.ts`) and Public Law reader/USLM inline rendering (`reader_plaw.ts`, `app/render/plaw_html.py`).
- **Explicitly deferred (belongs to M4+):**
  - Library, Search, Workspaces, Settings, Help routes (M4).
  - Final cross-repo Hallmark sweep and baseline re-recording (M5).
- **Exit criteria:**
  - [ ] Serif display headings (`--serif`) across all readers; sticky table headers offset by `var(--view-head-h)` (Gate `56`).
  - [ ] `Art. I, § 2` Clauses 1–5 parse distinctly with regression tests; raw GPO `* * * * * *` asterisks styled or cleaned.
  - [ ] Public Law outline drawer badge reads `Pub. L.` and inline USLM tags render unbroken with proper spacing.
  - [ ] All `AGENTS.md` #9 reader invariants preserved.
- **Campaigns:**
  - [005 — Serif Reader System, Sticky Offsets & Corpus Staging](active/005-serif-readers-staging/005-plan.md) (`draft`)
  - [006 — Constitution & Public Law Text Integrity and Reader Craft](active/006-constitution-plaw-craft/006-plan.md) (`draft`)

## M4 — Library Truth, Search, Workspaces, Settings & Help

- **Status:** `draft`
- **Working toward:** Installed-corpus counts agree everywhere, and all catalog and utility routes match the unified masthead and hairline editorial grid system.
- **In scope:**
  - Canonical installed-corpus count helper and Library (`#/library*`) editorial overhaul, including Part 1910 duplicate headings and dropped glyph fix.
  - Search (`#/search`), Workspaces (`#/projects`), Settings (`#/settings*`), and Help/Data Sources (`#/help`) unification and bug fixes.
- **Explicitly deferred (belongs to M5):**
  - Final `sloplint` zero-gate sweep and Playwright visual baseline refresh.
- **Exit criteria:**
  - [ ] Installed-corpus counts (titles, sections, bytes) match across Home, Library, Welcome, and Help.
  - [ ] Double `<select>` arrow, `CLAUDE` layout void, green `0 titles` synced dot, sidebar `Home` search highlight, and legacy OSHA-only copy are resolved.
  - [ ] Search, Workspaces, Settings, and Help all use the `.pg` serif masthead and hairline grid system.
- **Campaigns:**
  - [007 — Canonical Corpus Counts & Library Editorial Overhaul](active/007-corpus-counts-library/007-plan.md) (`draft`)
  - [008 — Search, Workspaces, Settings & Help/Data Sources Unification](active/008-search-workspaces-settings-help/008-plan.md) (`draft`)

## M5 — Hallmark Zero-Gate Sweep & Baseline Lock

- **Status:** `draft`
- **Working toward:** Full Hallmark audit compliance, zero browser/CSP regressions, and locked visual baselines and documentation.
- **In scope:**
  - Residual spacing (`24b`), template punctuation (`63`), and inline `style=""` sweep across `reader/frontend/src/**`.
  - Responsive/container QA across desktop and compact viewports.
  - Playwright suites (`REQUIRE_BROWSER=1`), baseline refresh (`tests/baselines/{darwin,win32}/`), and docs (`CLAUDE.md`, `README.md`).
- **Explicitly deferred:**
  - None (closes the redesign).
- **Exit criteria:**
  - [ ] `sloplint --genre editorial --scope app` reports 0 `FAIL`.
  - [ ] `REQUIRE_BROWSER=1` Playwright suites pass with 0 CSP/policy violations.
  - [ ] `tests/test_build_stamp.py`, `npx tsc --noEmit`, `npm run lint`, `npm test`, and full `pytest` pass.
- **Campaigns:**
  - [009 — Hallmark Zero-Gate Sweep, Responsive QA & Playwright Baseline Lock](active/009-hallmark-sweep-baselines/009-plan.md) (`draft`)
