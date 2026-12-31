# Campaign 023: Reader, Side-by-Side Reader & Assistant Side Chat Appearance

## Metadata

- Milestone: M11 — Reader, Side-by-Side & Assistant Workstation
- Linear issue: `DEV-167` (`[RDR-1]`)
- Domain: frontend
- Lifecycle: implementation
- Status: in-review
- Owner: TBD
- Source revision: `76e13a8` (`main`, [PR #59](https://github.com/gibsondevhouse/FRAMEWORK/pull/59) merged)
- Target: `reader/frontend/index.html`, `reader/frontend/src/styles/03_layout.css`, `reader/frontend/src/styles/07_reader.css`, `reader/frontend/src/styles/08_chat.css`, `reader/frontend/src/styles/16_cards.css`, `reader/frontend/src/styles/17_external_web.css`, `reader/frontend/src/components/view_head.ts`, `reader/frontend/src/components/rail.ts`, `reader/frontend/src/components/reader_tabs.ts`, `reader/frontend/src/components/split_pane.ts`, `reader/frontend/src/components/chat.ts`, `reader/frontend/src/components/result_cards.ts`, `reader/frontend/src/views/reader.ts`, `reader/frontend/src/views/reader_constitution.ts`, `reader/frontend/src/views/reader_usc.ts`, `reader/frontend/src/views/reader_plaw.ts`, `reader/static/dist/`
- Branch or PR: `feat/reader-split-assistant-ui`
- Depends on: `DEV-166` (`76e13a8`)
- Line budget: 1,650 changed lines (500 + 600 + 550)

## Description

Bring FRAMEWORK's primary legal reader, side-by-side secondary reader (`#split-pane`), and right-hand Assistant side chat (`#chat`) into one calm, cohesive **Obsidian Editorial Newsroom** workstation (`design.md`). This campaign is strictly visual and ergonomic — runtime hardening, multi-framework context management, and controller synchronization immediately follow in Campaign `024` (`DEV-168`).

## Source evidence

- `reader/frontend/index.html` (`#main-stage`, `#main-tabs`, `#view-head`, `#split-pane`, `#chat`, `#ask-float`)
- `reader/frontend/src/styles/03_layout.css` (`.layout`, `.main-stage`, `.is-split`, `.is-split-wide`, `.chat`)
- `reader/frontend/src/styles/07_reader.css` (`.reader-tabs`, `.split-head`, `.split-tools`, `.split-body`, `.doc-actions`, `#rail`)
- `reader/frontend/src/styles/08_chat.css` (`.chat`, `.chat-head`, `.chat-messages`, `.msg-*`, `.tool-activity`, `.chat-context`, `.chat-controller`, `.chat-input`, `.md`)
- `reader/frontend/src/components/split_pane.ts`, `reader_tabs.ts`, `chat.ts`, `rail.ts`, `view_head.ts`, `result_cards.ts`
- Contracts: `AGENTS.md` #1 (build stamp), #7 (frontend rules), #9 (locked reader decisions), #12 (CSP).

## Scope

### Stage 001 — Primary Reader Chrome & Navigation Ergonomics (500 lines)
- Cohesive sticky header stack (`#main-tabs` + `#view-head`), unified `.doc-actions` bar spacing/typography across Constitution, U.S.C., Public Laws, and CFR.
- `#rail` clause/section stepping polish and `#ask-float` text-selection popover craft.
- Preserve every `AGENTS.md` #9 reader invariant (no collapsible primary sections, no inline TOC box, no per-paragraph ticks, no main-panel breadcrumbs, no bottom prev/next cards).

### Stage 002 — Side-by-Side Reader (`#split-pane` & `#split-tabs`) Editorial Parity (600 lines)
- Bring `#split-pane` to full visual parity with the primary reader: four-tier mastheads inside `.split-head` / `.split-body`, quiet `.split-tools` action bar, smooth pane transition/wide mode, and unified `#main-tabs` / `#split-tabs` chrome.
- Refine `@container` breakpoints and multi-pane proportions when Contents drawer + main reader + `#split-pane` + `#chat` coexist across 1280px–1600px+ and mobile widths.

### Stage 003 — Assistant Side Chat (`#chat`) Appearance & Verification (550 lines)
- Integrate `#chat` as a calm inset pane alongside `#main-stage` without competing outer border lines.
- Polish `.chat-head` (model picker trigger, quiet provider/BYOK badge, icon controls), editorial `.msg-user` / `.msg-assistant` / `.md` typography, streaming indicator, `.tool-activity` research trace pills, `.result-card` deep-link cards, `.chat-empty` prompt starters, `.setup-card`, `.chat-context` pill bar, and `.chat-input` composer.
- Rebuild `reader/static/dist/`, verify Playwright E2E, and inspect live screenshots across 1280px–1600px+ and mobile.

## Out of scope

- Assistant runtime/streaming hardening, tool-loop retries, cancellation, and error recovery (`024` / `DEV-168`).
- Multi-framework and `#split-pane` context injection engine or compaction logic (`024` / `DEV-168`).
- Controller state synchronization across `#chat-controller`, `#/chat`, and `#/settings` (`024` / `DEV-168`).
- Notification dispatch or BYOK integrations (`M10`).

## Target behavior

Opening a provision, a side-by-side reference, and the Assistant panel side by side feels like one calm editorial publication desk: aligned headers, quiet hairline dividers, zero cramped chrome or overlapping borders, sharp serif/sans hierarchy, and responsive `@container` reflow.

## Effects

- **Data and migration:** None.
- **Security and authorization:** Pure frontend appearance; preserves `escapeHtml`, `safeHttpUrl`, delegated listeners, and CSP (zero `<style>` blocks, zero inline handlers, zero external URLs).
- **Expected goldens / baselines to move:** `reader/static/dist/*` (and any intentionally improved reader/split/chat screenshot baselines, reviewed visually before updating).

## Acceptance criteria

- [x] Sticky `#main-tabs` + `#view-head` and `.doc-actions` align cleanly across Constitution, U.S.C., Public Laws, and CFR.
- [x] `#split-pane` and `#split-tabs` match primary reader typography, spacing, and quiet toolbars across all four frameworks.
- [x] `#chat` sits cleanly as an inset pane with polished header, messages, Markdown, tool activity, result cards, context strip, and composer.
- [x] Multi-pane layouts (drawer + main + split + chat) reflow smoothly at 1280px–1600px+ and 390px mobile with zero horizontal overflow.
- [x] `npx tsc --noEmit && npm run lint && npm test && npm run build`, `ruff check app tests && mypy app`, `pytest tests/test_build_stamp.py -q`, and Playwright E2E pass with zero CSP violations.

## Evidence

- **Frontend gates (`reader/frontend`):** `npx tsc --noEmit`, `npm run lint` (`0` warnings/errors), `npm test` (`77/77` passed), `npm run build` (`vite build` into `reader/static/dist/`).
- **Backend gates (`reader/`):** `ruff check app tests` (`All checks passed!`), `mypy app` (`0` issues across 119 files), `pytest tests/test_build_stamp.py -q` (`2 passed`), fast non-browser `pytest` (`1001 passed, 620 subtests passed`; `11` sandbox-only failures were `test_hosted_browser.py` needing loopback, re-run outside sandbox below).
- **Playwright E2E (`REQUIRE_BROWSER=1`):**
  - `tests/test_milestone2_browser.py`, `tests/test_milestone3_browser.py`, `tests/test_hosted_browser.py`: `24 passed in 58.33s`.
  - `tests/test_browser_parity.py`: `53 passed, 10 subtests passed in 30.06s` (zero CSP violations).
  - Refreshed Darwin visual baselines: `reader/tests/baselines/darwin/section-units-dark-desktop.png` and `section-units-dark-mobile.png`.
  - **Note on Linux baselines:** `make baselines-linux` in Docker failed transiently while fetching `deb.debian.org:80` apt packages for Chromium (`Failed to fetch ... Unable to connect to deb.debian.org:http`), leaving `reader/tests/baselines/linux/*.png` untouched. Refresh `linux/section-units-dark-{desktop,mobile}.png` via CI `failing-screens-ubuntu-latest` artifact, `workflow_dispatch` (`record_baselines=true`), or a retry of `make baselines-linux`.
- **Follow-up — New Tab buttons & Empty-State New Tab (`#main-tabs`, `#split-tabs`, `#/tab/new`):**
  - Added `+` New Tab buttons on both `#main-tabs` (always visible on active reader routes even at 1 tab, plus a quiet `Side-by-side` launcher when `#split-pane` is closed) and `#split-tabs`, opening an editorial Empty-State New Tab (`components/new_tab_view.ts`) with live citation/cross-framework search omnibox, recently read provisions, workspace pins, and 2×2 (1-col narrow) framework quick-launch grid.
  - Collapsed `.reader-tabs-save` to icon-only alongside `.reader-tabs-split-btn` under `@container main (max-width: 520px)` and `@container split (max-width: 440px)` (with accessible `aria-label`s) and suppressed nested `:focus-visible` outline on `.nt-input` inside `.nt-omnibox`.
  - Verified: `tsc --noEmit`, `oxlint` (`0` warnings/errors), `78/78` frontend unit tests, `vite build`, `ruff check app tests`, `mypy app` (`0` issues in 119 files), `test_build_stamp.py` (`2/2`), `test_milestone2_browser.py` + `test_milestone3_browser.py` + `test_hosted_browser.py` (`24/24`), `test_browser_parity.py` (`54 passed, 10 subtests passed`), live `1440×900` and `390×844` visual QA (`0` console errors, `0` CSP violations, zero clipping/overflow), and refreshed Darwin baselines (`section-units-dark-{desktop,mobile}.png`).
- **Follow-up — Hardening, refactoring, dead-CSS pruning & Linux baselines (`DEV-167`):**
  - Added shared `workspaceTierToRefTier` / `refTierToWorkspaceTier` (`core/projects_store.ts`), `constUnitNameById` (`core/constitution_text.ts`), and `hasActiveMainReader` / `activeMainReaderTarget` / `savableTabCounts` / `hasSavableReaderTabs` (`components/reader_tabs.ts`).
  - Deduplicated `captureCurrentRouteToMainTabIfEmpty` and `swapSplitWithMain`, guarded empty tabs across `promoteSplitToMain`, `moveActiveSplitToMainTab`, `copy`, `suggestTabGroupName`, `openSaveTabGroupMenu`, and `selection_tool.ts`, routed all four frameworks through `parseSplitTargetFromHref` in `#split-pane`, fixed non-CFR `open-split` workspace pins in `views/projects.ts`, hardened `new_tab_view.ts` detached-DOM guards and pin heading enrichment, and pruned dead `#model-select` and `.typing` CSS plus double focus outline on `.chat-input textarea`.
  - Refreshed Linux baselines (`reader/tests/baselines/linux/section-units-dark-{desktop,mobile}.png`) from CI run `52453066427` artifact `failing-screens-ubuntu-latest` after visual inspection.
- **Follow-up — CFR defined terms, appendix separation, upright broadside figures & offline figure cache (`DEV-167`):**
  - Styled lead-in defined terms (`.reg-p > em.def-term` in `07_reader.css` / `enhanceCfrSectionDom`) with restrained `--fg-strong` + semibold emphasis.
  - Added editorial `.cfr-appendix-banner` headers (`parseCfrAppendixHeading`) and `.is-appendix-start` / `.is-appendix-chapter` separators for embedded CFR appendices.
  - Added offline figure storage (`app/figures.py`, `data/figures.sqlite3`, `app/routers/figures.py`: `GET /api/figures/status`, `POST /api/figures/cache`, `GET /api/figures/{figure_id}` with ETag/304 & `X-Figure-Rotation`), registered in `migrate.py`, `schema_doc.py`, `DATA_DICTIONARY.md`, `library/disk.py` (`figures_bytes`), and `build.py`, plus automatic on-view background caching (`ensureOfflineFigures`) and pure-stdlib/canvas 90° CW upright rotation (`detectSidewaysImagePixels`, `bindFigureOrientationHandler`, and `Rotate 90°` in `#figure-modal`).
- **Follow-up — App-wide figure parity, FR preamble graphics, peek/modal unification & bulk sync (`DEV-167`):**
  - Broadened `_FR_ID_CORE` in `app/figures.py` and `app/render/html.py` to recover variant/trailing-letter FR graphic IDs (`er22de11.011a.gif`, `er27fe14cfr.007.gif`, `ec01au913c.117.gif`); shared `figures.render_figure_html` and added `rewrite_fr_body_figures` / `specs_from_fr_html` so FR preambles (`app/routers/news.py`, `FrSanitizer` allowing only `img.federalregister.gov` and `/api/figures/*` `<img>` tags) render, recover previously stripped `.document-graphic-link` anchors, and hot-cache graphics offline.
  - Added idempotent `bindBrokenImageFallback`, `bindFigureClickModal`, chunked `ensureOfflineFigures` (with `{ids}` support for non-CFR views), upright peek previews with **Open figure** action in `components/peek.ts`, and shared `enhanceDefinedTerms` across CFR, U.S.C., and Public Laws.
  - Added mtime-cached `figures.coverage()`, `figures-sync` queue job (key `5000`), `GET /api/figures/status?coverage=true`, `POST /api/figures/sync`, **Offline regulatory figures** row in Settings (`Library & storage` -> **Disk space** and `settings_panel.ts`), and `figures-sync` telemetry/labels in Transfer Dock and `#/settings/downloads`.
- **Live multi-pane browser QA (`http://127.0.0.1:8000/?nocache=rdr023b#/title/29/section/1910.1200`):**
  - Verified `1440×900` (3-pane: `#main` + `#split-pane` with `7 U.S.C. 136` + `#chat`), `1280×800` (compact 3-pane), and `390×844` (mobile reader + docked `#chat`) with `0` console errors, `0` CSP violations, `0` failed network requests, zero horizontal overflow, and zero overlap after moving `#chat-model-trigger` + `#model-source-badge` into `.chat-model-bar` and summarizing `> 5` CFR titles in `.chat-empty p` as `49 CFR titles`.
