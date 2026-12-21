Analyzed step_2.png
Analyzed step_8.png
Analyzed step_12.png
Analyzed step_24.png
Analyzed step_45.png
Analyzed step_51.png
Analyzed step_53.png
Ran group Hallmark sloplint findings by tier and gate
Analyzed step_4.png
Analyzed step_16.png
Analyzed step_26.png
Analyzed step_30.png
Analyzed step_39.png
Analyzed step_41.png
Analyzed step_47.png
Analyzed step_49.png
Analyzed 09_responsive.css:L1-98
Analyzed 10_news.css:L1-160
Analyzed 11_settings_help.css:L1-160
Ran locate exact CSS and TS lines for observed defects
Analyzed 06_panels_proj.css:L105-125
Analyzed constitution_text.ts:L80-147
Ran verify source line references for Home and Library audit items
Used tool: write_file

# FRAMEWORK — 100% Frontend Audit (Hallmark v2.0.0 & Modern News Media Target)

**Target:** `reader/frontend/` (15 CSS files / 4,679 LOC · 75 TS/JS modules · live app at `http://localhost:8000/`)  
**Target Style:** Polished, modern news media outlet (*Financial Times*, *Bloomberg*, *The Economist*, *NYT*, *Politico Pro*)  
**Audit Mode:** `/hallmark audit` (read-only; zero project files changed)  
**Hallmark Static Baseline (`sloplint --genre editorial --scope app`):** **100 `FAIL` · 655 `REFLEX` · 23 `WARN`** across 15 files, plus **262 middle-dot joins (`·`)**, **30 arrow-glued labels (`→`)**, and **26 inline `style=""` attributes** across TS templates.

---

## 1. The Four-Line Hallmark Read

1. **What it is for:** A local-first federal legal intelligence workstation and regulatory newsroom for practitioners tracking the U.S. Constitution, U.S. Code, Public Laws, CFR, and daily Federal Register filings — the core job is reading and cross-referencing primary federal law alongside live rulemaking.
2. **What works and stays:** The obsidian low-glare reading ground (`--bg: #070708`, `--panel: #0B0B0D`), self-hosted variable `Geist` UI typography with tabular numerals (`font-variant-numeric: tabular-nums`), the luminance-balanced 9-tier OKLCH authority color system (`--ref-const`, `--ref-usc`, `--ref-cfr`, `--ref-fr`), and the collapsible primary sidebar that compacts to a 52px icon rail inside reader views.
3. **What reads as generated (worst tells by gate):** A split-brain SaaS-dashboard identity wearing an editorial costume — **three incompatible page-header systems** (serif `.pg` mastheads on Home/Library/Settings vs. bold sans-serif SaaS headers on Newsroom/Workspaces/Search/Help/Readers), **card-inside-card nesting** (Floor `4`), **38 tracked-caps mono eyebrows** (Floor `54` & `67`), **262 middle-dot meta chains** (Floor `63`), **one rounded-12px dark card recipe stamped across 20 selectors** (Finish `F7`), **3px colored left stripes** on cards (Reflex `3`), and **630 off-scale spacing values** (Reflex `24b`).
4. **What is broken right now (live visual defects):** Opening Ask Claude at 1280×800 creates an **~280px blank black vertical void** in the Home hero ([05a_page_system.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/05a_page_system.css#L33)); the Topbar Title Switcher crushes framework names to **1–3 characters** (`Fai…`, `R…`, `T…`) and omits the installed Constitution ([02_base.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/02_base.css#L135), [title_switcher.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/components/title_switcher.ts#L82)); Data Sources renders **double dropdown arrows** (`▼` + `v`) on its Template `<select>` ([data_sources.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/views/data_sources.ts#L132)); `Art. I, § 2` swallows Clauses 3–5 inside Clause 2 ([constitution_text.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/core/constitution_text.ts#L139)); Public Law reader mislabels its outline drawer as `U.S.C.` and breaks inline USLM tags mid-sentence; Newsroom wraps `Unified Agenda` onto a 2-row orphan inside its pill tray ([10_news.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/10_news.css#L34)); and installed-corpus counts contradict each other across Home, Library, Welcome, and Help.

---

## 2. Critique Against a Polished, Modern News Media Outlet

| Dimension | Modern News Media Standard | FRAMEWORK Current State | Severity |
| --- | --- | --- | --- |
| **Typographic Voice** | One unmistakable editorial hierarchy: a distinct display serif on **every** page title, story headline, and reader heading, paired with a crisp sans for UI/metadata and a disciplined reading body. | **Split across 3 systems:** `Iowan Old Style` serif on Home, Library, and Settings ([05a_page_system.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/05a_page_system.css#L35)); bold `Geist` sans on Newsroom, Workspaces, Search, Help, and **all** Readers ([07_reader.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/07_reader.css#L47), [10_news.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/10_news.css#L114)). Even the U.S. Constitution reader uses sans-serif for both display title and text. | **Critical** |
| **Surface & Grid Discipline** | Surfaces separated by **1px hairline rules and column gutters**, not rounded SaaS cards. Boxes are rare and reserved for interactive widgets or callouts. | **Card soup:** Nearly every section, KPI, news item, workspace, and tab tray uses the identical `12px`-radius gradient card (`var(--card-bg)` + `border` + inset highlight — `F7` fires on **20 selectors**). Home's Workspaces and Start-Here modules even nest cards inside cards. | **Critical** |
| **Front-Page & Newsroom Hierarchy** | Asymmetric broadsheet composition: one dominant **Lead Story** ranked by editorial weight, flanked by a tighter secondary column and a scannable **Wire / Briefs** rail. | **Home (`#/`)** opens with a **carousel + dot pagination + Pause button**, followed by a "Start here" onboarding box displaying **four giant zeros (`0 0 0 0`)**, then 3 identical Federal Register cards. **Newsroom (`#/news`)** gives a routine OMB Paperwork Reduction Act notice full-width hero treatment with a 3-row key-value table (`Action / CFR / Dates`), followed by uniform 2-column cards. | **Critical** |
| **Editorial Metadata & Chrome** | Quiet, scannable datelines and section slugs in sentence case; no SaaS pill clutter or glowing dots. | Uppercase mono eyebrows (`NOTICE · 91 FR 83317`, `BUNDLE · CORE COMPLIANCE`, `U.S.C. · STATUTES`), glowing 6px dots, 3px colored left bars on cards, and pervasive middle-dot chains. | **High** |
| **Navigation & Switchboards** | Compact single-line section tabs on a horizontal rule; labels never truncate. | Oversized 5-card "cushioned switchboard" trays ([05a_page_system.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/05a_page_system.css#L44-L91)) where **4 of 5 tab subtitles truncate with `…`** at desktop width (`Code of Federal Regulatio…`, `Release point not checked…`, `7 Congresses · since the 11…`). | **High** |
| **Long-Form Reading Experience** | Serene typographic page with clear hierarchy, clean clause separation, and subtle marginalia. | `66ch` measure and `1.66` leading are comfortable, but display titles lack serif authority, Constitution Clauses 3–5 merge into Clause 2 with raw `* * * * * *` GPO asterisks, and Public Law inline USLM tags break mid-sentence. | **Medium–High** |

---

## 3. Hallmark Gate Findings by Tier

### A. Floor Gates (`FAIL` — Non-Waivable, 100 Static + Judged Live)

| Gate | Count | Exact `file:line` Evidence | Finding & Fix |
| --- | --- | --- | --- |
| **4** (Card inside card) | Live judged | [home.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/views/home.ts#L513) (`Workspaces` outer card → `Untitled workspace` inner card; `Start here` card → `0/0/0/0` inner box); [05a_page_system.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/05a_page_system.css#L44-L68) (`.pg-tabs` tray → bordered `.pg-tab` cards) | Drop one containment layer: separate sections and tab bars with 1px hairlines instead of boxes inside boxes. |
| **7a / 48** (Pure `#000`/`#fff` & literal colors outside tokens) | **20 FAILs** (3 `7a`, 17 `48`) | [09_responsive.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/09_responsive.css#L93-L96) (`#fff`, `#000`, `#444`); [02_base.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/02_base.css#L47); [02b_primitives.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/02b_primitives.css#L68); [05a_page_system.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/05a_page_system.css#L67); `05_home_overview_lib.css` (2), `07_reader.css` (5), `10_news.css` (2), `11_settings_help.css` (1) | Lift all color literals into `:root` tokens in [01_tokens.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/01_tokens.css). |
| **10a** (`transition: all` & layout-property animations) | **23 FAILs** | [02_base.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/02_base.css#L112) & `:124`; [02b_primitives.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/02b_primitives.css#L142), `:201`, `:230` (`width`); [03_layout.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/03_layout.css#L13), `:27`, `:164` (`height`); `05_home_overview_lib.css` (`:913, :1183, :1460, :1665`); `07_reader.css` (`:446, :501, :733`); `08_chat.css` (`:30, :59`) | List explicit properties (`color`, `background-color`, `border-color`, `opacity`, `transform`); animate `transform: scaleX/Y()` instead of `width`/`height`. |
| **15** (Fading focus ring) | **2 FAILs** | [05_home_overview_lib.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/05_home_overview_lib.css#L1382) (`.welcome-card` transitions `box-shadow` used for `:focus-visible`) | Use an instant `outline` for `:focus-visible`, never a transitioned `box-shadow`. |
| **26a** (Focus-visible coverage) | **1 FAIL** | [02_base.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/02_base.css#L23) suppresses `outline` on all `input/textarea/select:focus-visible` | Ensure every interactive element has an instant ≥ 3:1 `:focus-visible` ring. |
| **34** (`100vw` / missing `overflow-x: clip`) | **5 FAILs** | [02_base.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/02_base.css#L3) (missing `overflow-x: clip` on `html, body`); [03_layout.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/03_layout.css#L230), `:260`; [09_responsive.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/09_responsive.css#L42), `:59`; [10_news.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/10_news.css#L146); `05_home_overview_lib.css:1655`; `07_reader.css:376` | Add `overflow-x: clip` to `html, body` and replace `100vw` with `100%`. |
| **39a** (Disabled by opacity alone) | **3 FAILs** | [05_home_overview_lib.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/05_home_overview_lib.css#L1386) (`.welcome-card:disabled`) | Pair opacity with `cursor: not-allowed` and muted border/fill. |
| **54 & 67** (Eyebrows & tracked uppercase labels) | **38 FAILs** (`67`) + live eyebrows | [02_base.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/02_base.css#L129), `:158`; [02b_primitives.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/02b_primitives.css#L129), `:184`; [05a_page_system.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/05a_page_system.css#L25), `:75`, `:159`; [10_news.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/10_news.css#L27), `:110`; [11_settings_help.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/11_settings_help.css#L30), `:54`, `:138`, `:156`; `05_home_overview_lib.css` (9), `07_reader.css` (9) | Set labels, kickers, badges, and table heads in body face, sentence case, untracked; cut inert eyebrows (`Start here`, `Templates`, `FRAMEWORK Settings · Help`). |
| **56** (Competing `sticky; top: 0`) | **1 FAIL** | [07_reader.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/07_reader.css#L6), `:274`, `:436`, `:496` (`.view-head`, `.reg-table thead th`, sticky toolbars all use `top: 0`) | Offset inner sticky headers by `var(--view-head-h)` so table headers don't slide behind `#view-head`. |
| **62** (Hidden at rest) | **7 FAILs** | [05_home_overview_lib.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/05_home_overview_lib.css#L665) (`.hm-tk-progress` and 6 other selectors set `opacity: 0` without `.js` scoping) | Keep content visible by default or scope under `.js` / `@starting-style`. |
| **63** (Template punctuation) | **262 `·` + 30 `→` in TS** | Across `views/home.ts`, `views/library.ts`, `views/news.ts`, `views/help.ts`, [05a_page_system.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/05a_page_system.css#L27) (`Open Newsroom >`, `Read preamble >`, `·` chains) | Replace middle-dot chains with columns/hairlines; remove glued `>`/`→` from link labels; keep status dots strictly for sync state. |

### B. Reflex Gates (`REFLEX` — 655 Static + Judged Live)

- **Gate `24b` (630 hits):** Off-scale spacing across all 14 feature CSS files (`6px`, `10px`, `14px`, `18px`, `22px`) — introduce `--space-1`..`--space-12` on a strict 4px/8px scale in [01_tokens.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/01_tokens.css).
- **Gate `3` (2 static WARNs + live):** 3px colored side stripes ([02b_primitives.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/02b_primitives.css#L189-L193), [10_news.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/10_news.css#L97-L105)) and 96px rounded-square icon tiles on Help ([11_settings_help.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/11_settings_help.css#L44-L49)).
- **Gate `7b` (12 hits):** `--brand-hover: #FFFFFF` ([01_tokens.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/01_tokens.css#L105)) resolves to pure white; tint subtly warm (`#F5F4F0`).
- **Gate `12` (7 hits):** Overshoot easing `--ease-tactile: cubic-bezier(.28, .85, .32, 1.06)` ([01_tokens.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/01_tokens.css#L71)) on buttons/tabs; switch to crisp exponential ease-out.
- **Gate `64` (4 hits + live):** Monospace used as costume on non-code labels (`DESK`, `BUNDLE`, `NOTICE`, `GEN`, `DATA`, `CHECK`). Reserve `--mono` for citations, section numbers, statute codes, and keybindings.
- **Gate `11` (1 WARN, 3 selectors):** Uniform hover lift (`translateY(-1px)` + shadow + border + background simultaneously) on `.surface-card.is-interactive` ([02b_primitives.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/02b_primitives.css#L82-L85)).
- **Gate `25` (1 WARN):** `.help-footnote p` at `76ch` ([11_settings_help.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/11_settings_help.css#L85)); cap at `65ch–68ch`.

### C. Finish Checks (`WARN` — 23 Static + Live Craft)

- **`F7` (11 hits, 20 selectors):** One container recipe stamped across cards, metrics, news items, settings, and help.
- **`F3` (1 hit):** Missing `text-wrap: balance` on `.pg-display`, `.pg-lead-title`, `.home-hero h1` ([05a_page_system.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/05a_page_system.css#L34)).
- **`F24` (1 hit):** Hairline border under a 36px shadow blur on `.title-pop` ([02_base.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/02_base.css#L137)).
- **`F23` (1 hit):** Missing `<meta name="description">` in [index.html](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/index.html#L1-L10).

---

## 4. Route-by-Route Live Defect Register

| Route | Live Visual / Functional Defect | Exact Source |
| --- | --- | --- |
| **Home (`#/`)** | **~280px blank vertical void** when Ask Claude opens at 1280×800 (`flex: 1 1 340px` turns `flex-basis: 340px` into vertical height when `@container pg (max-width: 560px)` sets `flex-direction: column`); four giant `0 0 0 0` onboarding counters; folio says `4 federal frameworks · U.S.C. · CFR · FR` with 0 CFR installed and Constitution omitted; inconsistent primary CTA fill across tabs; 4/5 tab subtitles truncate. | [05a_page_system.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/05a_page_system.css#L33), [L153](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/05a_page_system.css#L153), [home.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/views/home.ts#L513) |
| **Newsroom (`#/news`)** | 7-tab pill bar wraps `Unified Agenda` onto a 2nd row inside `.lib-seg`; routine OMB Paperwork notice gets lead hero treatment; sans-serif H1 breaks continuity with `.pg` serif mastheads; enforcement cards link to `#/library/29` when Title 29 is uninstalled. | [10_news.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/10_news.css#L11), [L33-L37](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/10_news.css#L33-L37), [news.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/views/news.ts) |
| **Library (`#/library*`)** | Overview KPIs report `0 titles / 0 Sections / 0 B` despite installed Constitution (932 KB) and 2,204 Public Laws (318 MB); U.S.C. says `0 of 53` while Home/Sidebar show 3 tracked U.S.C. statutes; CFR says `0 of 49` vs. Welcome's `50 titles`; tab subtitles and bundle footers truncate; Part 1910 duplicates headings (`General — General`, `[Reserved] · Reserved`) and drops a glyph (`3,′-Dichlorobenzidine`). | [library.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/views/library.ts), [library_usc.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/views/library_usc.ts), [05a_page_system.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/05a_page_system.css#L84-L91) |
| **Constitution (`#/constitution/*`)** | `Art. I, § 2` merges Clauses 3–5 into Clause 2 because `(?=[A-Z“"])` fails on `3 [Representatives…`; raw GPO `* * * * * *` asterisks render unstyled; sans-serif title and body. | [constitution_text.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/core/constitution_text.ts#L139), [07_reader.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/07_reader.css#L47) |
| **Public Law (`#/law/119-160`)** | Outline drawer badge wrongly reads `U.S.C.` instead of `Pub. L.`; inline USLM tags break mid-sentence (`is amended / by / adding`); missing space in `Dec. 9, 2026[H.R. 5235]`. | [reader_plaw.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/views/reader_plaw.ts) |
| **Corpus Staging (`#/corpus/*`)** | ~0px top margin above bottom action row (`Open Official U.S.C.`, `Open Newsroom >`); `FR` drawer header repeats `FR FR`; static `Principal Enacted Acts` rows look clickable. | [title_switcher.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/components/title_switcher.ts) |
| **Search (`#/search?q=safety`)** | Sidebar leaves `Home` highlighted; first Public Law title renders underlined while others do not; sans-serif H1 in narrow `820px` container. | [search.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/views/search.ts), [03_layout.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/03_layout.css#L283) |
| **Workspaces (`#/projects`)** | Sans-serif H1 with bare `Home` text above it; 3px cyan stripe card; disconnected from `.pg` masthead system. | [projects.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/views/projects.ts) |
| **Settings (`#/settings*`)** | Double dropdown arrow (`▼` + `v`) on `Template` `<select>` in `#/settings/sources`; huge empty void under `CLAUDE` beside tall `APPEARANCE` card in `#/settings`; orphaned controls below `Start from a template` card; `CHECK` tab subtitle truncates. | [data_sources.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/views/data_sources.ts#L132), [11_settings_help.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/11_settings_help.css#L129) |
| **Help / Data Sources (`#/help`)** | IA collision: sidebar `Data Sources` links to `#/help` (`Connections & API Keys`) while Settings also has `Data sources` (`#/settings/sources`); `CFR Library · 0 titles` displays a **green synced dot**; legacy OSHA-only copy. | [help.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/views/help.ts#L101), [index.html](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/index.html#L133-L136) |
| **Chrome (`#title-pop`, `#chat`)** | Fixed `348px` `.title-pop` crushes middle column to `Fai…`, `R…`, `T…` and omits installed Constitution; Ask Claude placeholder clips into the bright-white send button (`↑`), which looks active when empty. | [02_base.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/02_base.css#L135), [title_switcher.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/components/title_switcher.ts#L82), [08_chat.css](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/styles/08_chat.css) |

---

## 5. Lightest Depth That Settles These Findings

- **`polish`** settles the broken bugs and Floor FAILs only (~280px Home void, crushed Title Switcher + missing Constitution, double `<select>` arrow, `Art. I, § 2` clause regex, green `0 titles` dot, Newsroom tab wrap, `transition: all`, `100vw`, `overflow-x: clip`, color literals, sticky offsets). It **will not** fix the split-brain typography, card-soup surfaces, or flat SaaS front-page/newsroom hierarchy.
- **`restyle`** settles the entire visual system while keeping current layouts: one unified modern-newsroom serif/sans type system across **all** routes, 1px hairline grids replacing nested cards and 3px colored stripes, sentence-case untracked metadata replacing tracked-caps mono eyebrows and `·` chains, and a strict 4px spacing scale.
- **`full` redesign** *(recommended to genuinely hit the modern news media outlet bar)*: everything in `restyle`, plus recomposing **Home (`#/`)** into an asymmetric broadsheet front page (Lead Briefing + Live Regulatory Wire + horizontal Federal Frameworks shelf, replacing the carousel and `0/0/0/0` box), **Newsroom (`#/news`)** into a ranked editorial desk (Lead + Secondary + Wire, single-line underline tabs, editorial deks instead of key-value tables), **Readers** into publication-grade serif-led legal pages, and deduplicating `Data Sources` IA and installed counts — while preserving 100% of existing routes, tests, and wiring.

Would you like to proceed with a **`polish`**, **`restyle`**, or **`full`** Hallmark redesign (and if `full`, should we lock a `design.md` first so every route shares one newsroom system)?