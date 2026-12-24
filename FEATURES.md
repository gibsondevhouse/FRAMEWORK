# FRAMEWORK Feature Inventory

A plain-language map of everything FRAMEWORK can do today, what holds each piece up, and how it is verified. Use it to see where the product is stable and where it still needs work before it ships.

## How to read this

Each feature is one entry with six fields:

- **Where it lives** — the screen, route, or command a person reaches it through.
- **What it does** — the behaviour in plain terms.
- **What could break** — the invariant or risk that matters most for that feature.
- **Tests** — what actually verifies it, or "No automated test yet."
- **Stability** — a verdict: **stable** (covered by automated tests), **needs attention** (partly covered, or a known stale check), or **gap** (no automated test — treat as unverified before it ships as stable).
- **Files** — the source map, for when you go to change it.

## Scope

Federal codes and laws only: the U.S. Constitution, U.S. Code (including appendix titles), Public Laws, the Code of Federal Regulations, the Federal Register, and the Unified Agenda. State-law coverage and HSE-specific products are out of scope. The optional DOL/OSHA enforcement feed and inspection case files remain supported and tested, but are legacy — not forward product direction.

## Status at a glance

| Section | Features | Stable | Needs attention | Gaps |
|---|---:|---:|---:|---:|
| Federal Corpus Coverage | 6 | 6 | 0 | 0 |
| Reading Experience | 8 | 5 | 2 | 1 |
| Navigation | 9 | 5 | 3 | 1 |
| Citations and Cross-References | 11 | 10 | 1 | 0 |
| Search and Research | 6 | 3 | 3 | 0 |
| Workspaces and Notes | 7 | 2 | 4 | 1 |
| Library and Acquisition | 11 | 11 | 0 | 0 |
| Updates and Data Sources | 9 | 8 | 1 | 0 |
| Newsroom and Rulemaking | 11 | 11 | 0 | 0 |
| Optional AI Assistance | 6 | 5 | 0 | 1 |
| Security and Privacy | 12 | 11 | 0 | 1 |
| Data Integrity and Operations | 12 | 11 | 1 | 0 |
| **Total** | **108** | **88** | **15** | **5** |

## Federal Corpus Coverage

### U.S. Constitution
Downloads and reads Constitution articles, sections, amendments, clauses, and Parliamentarian annotations offline.
**Where it lives:** the Library tab (Constitution) and the Constitution reader.
**What it does:** `constitution.parse()` reads the GovInfo House Manual USLM XML into article/section/amendment units plus separate annotation rows; `build()` fetches the newest `HMAN-*` zip and writes units and notes with full-text search into `constitution.sqlite3`, swapping it in atomically. The corpora router serves status, outline, search, unit, and queued build/update/delete under `/api/constitution`.
**What could break:** Status must return `installed: false` when absent, unknown units 404, and delete 409 while a build is busy; `parse()` raises if no articles or amendments are found, and annotations must never leak into the unit text.
**Tests:** `tests/test_new_corpora.py` `ConstitutionTests` (outline ids, notes separation, search, build/delete/409, update) and `tests/test_milestone3_browser.py` `test_constitution_library_tab_reader_and_home` (download, clause citations, annotations, prev/next, pin).
**Stability:** stable — unit and browser coverage.
**Files:** [constitution.py](reader/app/constitution.py) · [corpora router](reader/app/routers/corpora.py) · [library_constitution.ts](reader/frontend/src/views/library_constitution.ts) · [reader_constitution.ts](reader/frontend/src/views/reader_constitution.ts)

### United States Code
Downloads U.S. Code titles and renders statutes, paragraph structure, source credits, notes, and appendix titles in the shared reader.
**Where it lives:** the Library tab (U.S. Code) and the shared reader.
**What it does:** `usc_build.build()` resolves an OLRC release, downloads the title zip, and `uslm.parse_title()` feeds sections, notes, and FTS into `usc-{N}.sqlite3` plus a tree file, verified and installed atomically. The U.S.C. router serves `/api/usc` catalog, release, search, section, notes, and citations, with queued writes.
**What could break:** Appendix titles use `100+N` codes and duplicate section ids get `~2` suffixes; the XML's title number must match the requested title or the build raises, and failed builds must keep the live copy.
**Tests:** `tests/test_usc_corpus.py` (`ParserTests`, `BuildTests`, `RenderAndLinkTests`, `ApiTests`, `AppendixTitleTests`) and `tests/test_milestone3_browser.py` `test_public_laws_tab_reader_and_enacted_by`.
**Stability:** stable — unit, API, and browser coverage.
**Files:** [usc_build.py](reader/app/usc_build.py) · [usc_store.py](reader/app/usc_store.py) · [usc router](reader/app/routers/usc.py) · [reader_usc.ts](reader/frontend/src/views/reader_usc.ts)

### Public Laws
Downloads laws by Congress and connects each law to its sections, Statutes at Large citation, source bill, and U.S. Code relationships.
**Where it lives:** the Library tab (Public Laws) and the law reader.
**What it does:** `plaw.build()` downloads GovInfo PLAW bulk zips per congress and law type; `parse_law()` extracts citation, statute, bill, and U.S. Code links into `plaw.sqlite3`. `plaw_html.law_units()` builds one unit per `SEC.` plus a Preamble, rendered with a "Where it went in the U.S. Code" panel.
**What could break:** Builds resume via `build_chunks`; only `/us/usc/…` references become links, unknown units and absent corpora must surface as 404 rather than crash, and remove is 409 while busy.
**Tests:** `tests/test_new_corpora.py` `PublicLawTests` (links/citations, interrupted-build resume, scope/estimate, law reader API) and `tests/test_milestone3_browser.py` `test_public_laws_tab_reader_and_enacted_by`.
**Stability:** stable — unit and browser coverage.
**Files:** [plaw.py](reader/app/plaw.py) · [plaw_html.py](reader/app/render/plaw_html.py) · [corpora router](reader/app/routers/corpora.py) · [reader_plaw.ts](reader/frontend/src/views/reader_plaw.ts)

### Code of Federal Regulations
Installs CFR titles, parts, sections, or appendices from eCFR and stores them as local, searchable corpora.
**Where it lives:** the Library tab (CFR) and the reader.
**What it does:** `build.build()` fetches eCFR structure JSON, prunes it to the requested scope, downloads the title XML, and renders HTML into `title-{N}.sqlite3` plus a tree file. `store` reads sections and parts through cached read-only connections, and the reader and library routers serve section, part, full-part, catalog, download, update, reload, and delete routes.
**What could break:** Installs are staged and verified before swapping, `release_title()` must run before replacing files, empty scope raises, and GETs must never fetch — a contract the fixed-prefix router order also protects.
**Tests:** `tests/test_library.py` `PartialBuildTests`, `tests/test_api_endpoints.py`, `tests/test_nesting.py`, and `tests/test_browser_parity.py` `test_dark_newsroom_and_multijurisdiction_ui`.
**Stability:** stable — unit, API, and browser coverage.
**Files:** [build.py](reader/app/build.py) · [store.py](reader/app/store.py) · [reader router](reader/app/routers/reader.py) · [library router](reader/app/routers/library.py)

### Federal Register Archive
Collects Federal Register documents and preserves their metadata, searchable text, source provenance, and CFR relationships.
**Where it lives:** the Newsroom and search (Federal Register results), backed by `/api/fr`.
**What it does:** `fr_build.build()` pages the Federal Register `documents.json` in monthly chunks, and `fr_store.upsert_documents()` hashes each document, writes CFR links and FTS, and commits per chunk for resume. The `/api/fr` router serves status, search, document, by-CFR, and a POST body fetch.
**What could break:** A missing corpus must return empty results — never a 500 or a new file — GETs never hit the network, and a section not in its part is 422.
**Tests:** `tests/test_fr_corpus.py` `BuildTests`, `ResumeTests`, `UpdateTests`, `BodyTests`, `ApiTests` (including `test_empty_install_is_empty_safe_and_creates_nothing`).
**Stability:** stable — build, resume, update, body, and API coverage.
**Files:** [fr_build.py](reader/app/fr_build.py) · [fr_store.py](reader/app/fr_store.py) · [fr router](reader/app/routers/fr.py)

### Unified Agenda
Downloads agency regulatory agendas and exposes planned rulemakings by edition, agency, stage, RIN, timetable, and related authority.
**Where it lives:** the Newsroom tab (Agenda) and the RIN page.
**What it does:** `agenda.build()` lists reginfo.gov editions and `_ingest_edition()` parses `RIN_INFO` entries into `entries`, `editions`, and FTS, swapped atomically. `/api/agenda` serves list, facets, search, and RIN detail; the frontend links timetable citations and RINs to Federal Register documents.
**What could break:** Agency contacts are deliberately dropped, filters are validated, unknown RINs 404, and `update()` only adds editions newer than the newest stored.
**Tests:** `tests/test_new_corpora.py` `AgendaTests` (editions window, filters/links, API, newsroom) and `tests/test_milestone3_browser.py` `test_unified_agenda_tab_and_rule_page`.
**Stability:** stable — unit and browser coverage.
**Files:** [agenda.py](reader/app/agenda.py) · [corpora router](reader/app/routers/corpora.py) · [agenda.ts](reader/frontend/src/core/agenda.ts) · [news_agenda.ts](reader/frontend/src/views/news_agenda.ts)

## Reading Experience

### Clause-by-Clause Reading
Long provisions open as individual top-level clauses or appendix chapters for focused, stepwise reading.
**Where it lives:** the reader (units mode), via the unit rail and stepping controls.
**What it does:** `units.split_units()` cuts a section at top-level lettered clauses and embedded appendices, and `store.get_section(..., unit=KEY)` returns only that unit plus outline and prev/next. The reader renders a unit banner, stepping, and a unit rail.
**What could break:** Short sections stay `"page"` and ignore `unit`, unknown units fall back to the first, and appendices render without the extract box.
**Tests:** `tests/test_units.py` `UnitTests`, `tests/test_api_endpoints.py` `test_long_section_units`/`test_short_section_ignores_unit`, and `tests/test_browser_parity.py` `test_units_mode_and_rail`, `test_home_workspace_and_unit_resume`.
**Stability:** stable — unit, API, and browser coverage.
**Files:** [units.py](reader/app/render/units.py) · [reader.ts](reader/frontend/src/views/reader.ts) · [rail.ts](reader/frontend/src/components/rail.ts)

### Full-Section Reading
Reassembles every unit of a section into a continuous page when the complete provision is needed.
**Where it lives:** the reader ("See full section" toggle).
**What it does:** `SectionDoc.full_html()` renders every unit in order as `reg-unit` blocks with deterministic anchors and appends the source history. `reader.ts` drops the `unit` query for full mode and swaps a "Read in parts" / "See full section" toggle.
**What could break:** Full view must keep deterministic `u-{key}` and `p{n}` anchors, the mode preference must persist per part, and short sections always return one page.
**Tests:** `tests/test_units.py` (`test_short_section_is_one_page`, `test_appendix_renders_without_extract_box`) and `tests/test_milestone3_browser.py` `test_clause_clip_and_reading_mode_persistence`.
**Stability:** stable — unit and browser coverage.
**Files:** [units.py](reader/app/render/units.py) · [reader.ts](reader/frontend/src/views/reader.ts)

### Full-Part Reading
Renders every section in a CFR part in reading order on one continuous page.
**Where it lives:** the reader, at `/part/{part}/full`.
**What it does:** `store.part_full()` selects a part's sections in `ord` order and renders each; `/api/{title}/part/{part}/full` returns them (404 when empty). `reader_part.ts` builds full-section blocks with anchors and Split buttons and honors `?from=` scroll alignment that stops on user scroll.
**What could break:** Sections must stay in `ord` order, reserved sections render a reserved note, a part with no sections is 404, and `?from=` scrolling must not fight manual scrolling.
**Tests:** `tests/test_api_endpoints.py` `test_part_front_matter_and_full` and `tests/test_browser_parity.py` `test_dark_newsroom_and_multijurisdiction_ui`.
**Stability:** stable — API and browser coverage.
**Files:** [store.py](reader/app/store.py) · [reader router](reader/app/routers/reader.py) · [reader_part.ts](reader/frontend/src/views/reader_part.ts)

### Legal Structure Rendering
Preserves nested paragraph markers, tables, figures, footnotes, appendices, source notes, and quoted material.
**Where it lives:** the reader renderer, across CFR, U.S. Code, and Public Laws.
**What it does:** `html.Renderer` maps eCFR tags to paragraphs with `p{n}` ids, bidirectional footnote anchors, `table-*` ids, `appendix-*` ids, and collected source history. `uslm_html` flattens USLM levels into the same paragraph stream, and `plaw_html` turns sidenotes into `.plaw-sidenote`.
**What could break:** Unmapped tags fall back to `<span>`, hrefs come only from allowlisted patterns, and the anchor ids are a shared contract with the frontend.
**Tests:** `tests/test_render_fixtures.py` `CfrFixtureTests`/`UscFixtureTests`, `tests/test_units.py` `AnchorAndFootnoteTests`, and `tests/test_usc_corpus.py` `RenderAndLinkTests`.
**Stability:** stable — fixture, anchor, and allowlist coverage.
**Files:** [html.py](reader/app/render/html.py) · [uslm_html.py](reader/app/render/uslm_html.py) · [plaw_html.py](reader/app/render/plaw_html.py)

### Adjustable Typography
Provides adjustable reader text sizing, legal-prose line length, and accessible dark-mode typography.
**Where it lives:** the pinned view header (text-size buttons) and the reader.
**What it does:** `rail.ts` clamps font size to 13–24px, persists it in localStorage, and sets `--reader-size` on `<html>`, applied before first paint by an inline pre-paint script. Reader CSS uses a `66ch` measure and token-driven dark palette.
**What could break:** The pre-paint script's hash is pinned by the CSP contract, no `<style>` blocks or inline handlers are allowed, and stored sizes must stay clamped so bad values can't break layout.
**Tests:** `tests/test_browser_parity.py` `test_the_main_screens_stay_inside_the_policy` and `tests/test_sidebar_rail.py` `test_first_paint_script_knows_the_rail_state`.
**Stability:** stable — browser coverage of size and policy.
**Files:** [dom.ts](reader/frontend/src/dom.ts) · [view_head.ts](reader/frontend/src/components/view_head.ts) · [styles](reader/frontend/src/styles/)

### Motion Preferences
Supports no, reduced, or full motion while retaining the same navigation and reading behavior.
**Where it lives:** Settings (motion level).
**What it does:** `getMotionLevel()` reads the stored `motionLevel` (defaulting to `none` under `prefers-reduced-motion`) and `applyMotionLevel()` sets `html[data-motion]`; animation helpers branch on the level — opacity-only for `less`, instant for `none`.
**What could break:** `none` must still navigate and scroll, `less` must stay opacity-only, the OS preference wins when nothing is stored, and writes must update both the attribute and localStorage.
**Tests:** `tests/test_browser_parity.py` `test_secondary_reader_and_ref_launch` (clicks Less/None/Full, asserts `data-motion` and `localStorage.motionLevel`).
**Stability:** needs attention — browser-only coverage, no unit tests.
**Files:** [dom.ts](reader/frontend/src/dom.ts) · [index.html](reader/frontend/index.html) · [styles](reader/frontend/src/styles/)

### Print-Friendly Output
Switches the dark interface to clean black-on-white formatting for printed documents.
**Where it lives:** the browser's print view (CSS only).
**What it does:** `@media print` rules hide chrome (topbar, sidebar, rail, chat, view head, modals, split pane), unclip the layout, and force black text on white for the document body.
**What could break:** Print rules must never hide the document body or leave a dark background, and no content may depend on scripts to print.
**Tests:** No automated test yet.
**Stability:** gap — verification is "none found".
**Files:** [styles](reader/frontend/src/styles/) · [index.html](reader/frontend/index.html)

### Figure Lightbox
Opens legal figures in a larger viewer and supports contrast inversion for light-background diagrams.
**Where it lives:** the reader (click any figure).
**What it does:** `image_urls()` maps eCFR graphics to Federal Register image URLs, and `openFigureModal()` fills a modal with the image, an "Invert contrast" toggle, a focus trap, Escape and `hashchange` close, and focus restore.
**What could break:** Only `safeHttpUrl()`-approved sources are used, broken images fall back gracefully, and the modal needs `aria-modal` and Escape/focus return.
**Tests:** `tests/test_units.py` `ImageTests` (URL mapping) and `tests/test_browser_parity.py` (figure loading and no external hosts); lightbox open/invert itself has no direct test.
**Stability:** needs attention — image mapping and load are covered, but open/invert behavior is untested.
**Files:** [doc_utils.ts](reader/frontend/src/views/doc_utils.ts) · [index.html](reader/frontend/index.html)

## Navigation

### Cross-Framework Home
Summarizes installed corpora, update health, recent reading, workspaces, and federal rulemaking activity.
**Where it lives:** the app's home screen (opened from the rail's Home button).
**What it does:** It assembles a tabbed overview from the home snapshot, local usage, workspaces, and cached news, then fetches `/api/titles/snapshot`, news status, and Constitution and library status to hydrate it. Curated starter cards for Titles 29, 40, and 49 come from `home_content.ts`.
**What could break:** Every async update must guard on `state.routeSeq` so a stale response can't overwrite a newer view, and the secondary drawer must stay retracted on Home. Cached news/status fall back silently when the API fails.
**Tests:** `test_browser_parity.py` covers the scoped secondary drawer and UI-standardization regressions; `test_api_endpoints.py` covers the titles snapshot with fault isolation and partial-scope parts.
**Stability:** stable — browser and API tests cover the snapshot, hydration, and drawer behavior.
**Files:** [home.ts](reader/frontend/src/views/home.ts) · [home_content.ts](reader/frontend/src/data/home_content.ts) · [page_shell.ts](reader/frontend/src/components/page_shell.ts)

### Primary Application Rail
Provides persistent access to Home, Workspaces, Newsroom, Library, Settings, and API and source information.
**Where it lives:** the left activity rail, visible on every screen.
**What it does:** The rail's buttons link to the main destinations and framework views; `nav.ts` marks the active target, handles the drawer toggle and compact state, and maintains count pills and framework links. It collapses to a narrow strip inside a framework or in compact mode.
**What could break:** Route targets must stay real links and panel targets buttons; colours must come from design tokens, and hovering the rail must never scroll the page.
**Tests:** `test_sidebar_rail.py` `RailMarkupTests` pins the ids, target order, link/button roles, labels and tooltips, and token-only colours.
**Stability:** stable — the markup and layout contracts are pinned by automated tests.
**Files:** [nav.ts](reader/frontend/src/nav.ts) · [index.html](reader/frontend/index.html) · [layout styles](reader/frontend/src/styles/03_layout.css)

### Contextual Framework Drawer
Opens a framework-specific contents drawer only while the user is inside a legal corpus.
**Where it lives:** the contents drawer that appears beside the reader/library inside a framework.
**What it does:** `nav.ts` decides visibility from the current route and toggles the drawer's retracted, collapsed, and flyout states, switching between the reader tree and the corpus panel. Panel swaps preserve scroll position.
**What could break:** Opening a panel on a main page must redirect to a route rather than open the drawer, the sidebar must be inert when hidden, and leaving a framework must retract the drawer.
**Tests:** `unit.test.ts` covers `isFrameworkRoute`; `test_browser_parity.py` covers drawer scoping and the shortcut; `test_sidebar_rail.py` checks every panel target has a panel.
**Stability:** stable — unit and browser tests cover routing, scoping, and panel wiring.
**Files:** [nav.ts](reader/frontend/src/nav.ts) · [sidebar.ts](reader/frontend/src/components/sidebar.ts) · [shared.ts](reader/frontend/src/panels/shared.ts)

### CFR Drill-Down Contents
Browses regulations from agency to part to section, with foldable subpart groups and an instant filter.
**Where it lives:** the Contents sidebar inside a CFR title (agencies → parts → sections).
**What it does:** The sidebar indexes the title tree and renders agencies, parts, and sections with subpart groups whose fold state persists, plus a debounced filter. The part table of contents adds carousels, lazy excerpt hydration, and subpart jump chips.
**What could break:** A tree fetch failure must reset the promise and show an error, the current selection must stay highlighted even when folded, and filter results are capped.
**Tests:** `test_browser_parity.py` covers units mode and g-chord navigation; `unit.test.ts` covers `tocTitle` and `findPartInTree`.
**Stability:** needs attention — navigation and tree helpers are tested, but the fold/filter logic itself has no direct coverage.
**Files:** [sidebar.ts](reader/frontend/src/components/sidebar.ts) · [part_toc.ts](reader/frontend/src/components/part_toc.ts) · [state.ts](reader/frontend/src/state.ts)

### Flat CFR Contents
Offers an alternative contents mode that lists every installed part without agency-first grouping.
**Where it lives:** the Contents sidebar's "All parts" tab.
**What it does:** It switches the sidebar between the agency-grouped view and a flat list of every installed part, persisting the choice so it survives reloads.
**What could break:** Switching modes must clear the filter quietly and reset scroll, so stale filter state can't block the flat list.
**Tests:** No automated test yet.
**Stability:** gap — the markup is only pinned indirectly with no behavioural assertion.
**Files:** [sidebar.ts](reader/frontend/src/components/sidebar.ts) · [state.ts](reader/frontend/src/state.ts)

### Pinned or Flyout Drawer
Lets the contextual drawer remain beside the reader or slide over the page as a temporary panel.
**Where it lives:** the drawer mode toggle button inside a framework.
**What it does:** It switches the drawer between pinned and flyout modes (persisted), treating flyout or narrow viewports as an overlay, and lets the user drag the divider to resize the pinned drawer. Escape closes a flyout.
**What could break:** The flyout drawer must stay fixed with a backdrop, `nav-open` must be removed when leaving a framework, and width must stay within its clamp.
**Tests:** `test_sidebar_rail.py` covers layout tokens/states and the first-paint script; `test_browser_parity.py` covers the drawer shortcut.
**Stability:** stable — mode states and shortcut behavior are covered; the drag-resize path itself is untested but peripheral.
**Files:** [nav.ts](reader/frontend/src/nav.ts) · [drawer_width.ts](reader/frontend/src/panels/drawer_width.ts) · [layout styles](reader/frontend/src/styles/03_layout.css)

### Reading Rail
Shows compact markers for the units in a long section and provides fast, non-scrolling hover previews.
**Where it lives:** the pinned view header of a long section (units mode).
**What it does:** It renders a marker bar sized by each unit's character count, shows a tooltip on hover or focus without scrolling, and updates the current marker as the document scrolls. Clicking a marker scrolls to that unit.
**What could break:** The scroll observer must be disconnected before re-binding, and hovering must never scroll the rail.
**Tests:** `test_browser_parity.py` `test_units_mode_and_rail` asserts the rail renders multiple children; the tooltip and observer teardown have no direct assertion.
**Stability:** needs attention — only presence of the rail is asserted; hover preview and re-binding are uncovered.
**Files:** [rail.ts](reader/frontend/src/components/rail.ts) · [reader.ts](reader/frontend/src/views/reader.ts) · [doc_utils.ts](reader/frontend/src/views/doc_utils.ts)

### Previous and Next Controls
Steps predictably among sections, parts, clauses, and appendix chapters from the pinned view header.
**Where it lives:** the prev/next step buttons in the pinned `#view-head`.
**What it does:** The view header renders step buttons that move between neighbouring sections, parts, clauses, or appendix chapters, and restores focus to the same button after navigation. Each reader picks the step layout matching its content type.
**What could break:** Stepping must live only in the pinned view header (no prev/next cards at the bottom or in the sidebar), and empty neighbour sets must return no navigation.
**Tests:** `test_browser_parity.py` renders `#view-head`; no dedicated assertion on the step links themselves.
**Stability:** needs attention — the header renders, but the stepping behavior has no direct test.
**Files:** [view_head.ts](reader/frontend/src/components/view_head.ts) · [reader.ts](reader/frontend/src/views/reader.ts) · [reader_usc.ts](reader/frontend/src/views/reader_usc.ts)

### Keyboard Navigation
Supports search, drawer, pin, assistant, route, and side-by-side shortcuts across the application.
**Where it lives:** app-wide keyboard shortcuts.
**What it does:** A document keydown handler wires drawer toggle, pin, numbered route targets, Escape-to-close, and `g`-chords, while the rail supports arrow/Home/End focus movement. Shortcuts dispatch through a typed event bus.
**What could break:** Shortcuts must be ignored while typing in inputs or contenteditable areas, and the pin shortcut only fires when a section or unit is open.
**Tests:** `test_browser_parity.py` covers g-chord navigation, Alt-digit navigation, the drawer shortcut, and the command palette.
**Stability:** stable — browser tests exercise the shortcut behaviors.
**Files:** [main.js](reader/frontend/src/main.js) · [nav.ts](reader/frontend/src/nav.ts) · [events.ts](reader/frontend/src/core/events.ts)

## Citations and Cross-References

### Automatic Citation Linking
Turns recognized CFR, U.S. Code, Federal Register, and web citations into navigable links.
**Where it lives:** reader documents, wherever citations appear in rendered text.
**What it does:** The backend parser owns all citation regexes and runs them in order outside existing links, emitting the semantic `xref` classes the frontend styles and keys off. The frontend mirrors the Title 29 news citation pattern for parity.
**What could break:** Regexes must live only in `parser.py`; self-paragraph links must be suppressed, and every semantic class must be styled.
**Tests:** `test_linkifier.py`, `test_citation_grammar.py`, and `test_news_frontend.py` cover linking, grammar stability, and regex parity.
**Stability:** stable — the linkifier and citation grammar are unit-tested.
**Files:** [parser.py](reader/app/citations/parser.py) · [linkifier.py](reader/app/render/linkifier.py) · [citations.ts](reader/frontend/src/citations.ts)

### Local and Cross-Title References
Resolves citations within the open title, across installed titles, or to official external sources when data is absent.
**Where it lives:** citation links in reader documents.
**What it does:** The linkifier emits in-app routes for local and cross-title targets and `xref-external` links to eCFR or Cornell LII when the data isn't installed. The ids module maps references to routes and URLs, and the resolver does read-only lookups to report installed versus missing rows.
**What could break:** Unknown local sections must render as plain text, cross-title links need the installed-title set, and external links must carry data attributes for the download resolver.
**Tests:** `test_linkifier.py` (cross-title cases), `test_ids.py`, `test_resolve.py`, and `unit.test.ts` route-builder parity.
**Stability:** stable — resolution, linking, and route parity are covered.
**Files:** [linkifier.py](reader/app/render/linkifier.py) · [ids.py](reader/app/ids.py) · [resolve.py](reader/app/resolve.py)

### Citation Peeks
Previews referenced sections, paragraphs, footnotes, tables, figures, and standards without leaving the current document.
**Where it lives:** the reader and split pane (hover any citation).
**What it does:** Hovering a citation shows a small preview of the target — a paragraph, footnote, table, figure, appendix, U.S.C. or Federal Register reference, or an incorporated standard — without navigating away. Section previews are fetched and cached; interactive previews open a popover that closes on outside-click or Escape.
**What could break:** Hover previews must never steal focus from an open popover, and an aborted fetch must be ignored. The anchor ids the previews key off (p{n}, table-*, fn-*, appendix-*, fig-*) are a shared contract with the renderer.
**Tests:** Playwright suites `test_milestone2_browser.py` and `test_milestone3_browser.py` cover peeks, split, and popover close.
**Stability:** stable — behaviour is covered by browser tests.
**Files:** [peek.ts](reader/frontend/src/components/peek.ts) · [doc_utils.ts](reader/frontend/src/views/doc_utils.ts) · [popover.ts](reader/frontend/src/components/popover.ts)

### Side-by-Side Reading
Opens a referenced provision in a tabbed secondary pane so two legal texts can be compared without losing position.
**Where it lives:** the split pane (Alt-click a citation or use popover buttons).
**What it does:** The split pane loads a section or part into a secondary panel with per-tab history, and offers promote, swap, wide, and close actions. Both the peek layer and the reader trigger it.
**What could break:** Split fetches must drop stale responses, and switching units or tabs must not change the main URL hash.
**Tests:** `test_milestone2_browser.py`, `test_milestone3_browser.py` (cited-by split), and `test_browser_parity.py` cover open, promote, and launch.
**Stability:** stable — split opening and tab behavior are covered by browser tests.
**Files:** [split_pane.ts](reader/frontend/src/components/split_pane.ts) · [reader_tabs.ts](reader/frontend/src/components/reader_tabs.ts) · [state.ts](reader/frontend/src/state.ts)

### Main and Split Reader Tabs
Maintains separate tab histories for primary and side-by-side readers.
**Where it lives:** the tab bars of the main reader and the split pane.
**What it does:** The reader keeps independent main and split tab lists with an active-tab id, persists both to session storage, and snapshots/restores tab groups. Identical targets are deduplicated.
**What could break:** Closing the last tab must be refused, and tab switches navigate by hash so route handlers rebuild the view.
**Tests:** `unit.test.ts` covers href/label/identity helpers; `test_browser_parity.py` covers secondary-reader launch.
**Stability:** stable — tab helpers and behavior are covered; group snapshot/restore is exercised elsewhere.
**Files:** [reader_tabs.ts](reader/frontend/src/components/reader_tabs.ts) · [split_pane.ts](reader/frontend/src/components/split_pane.ts) · [state.ts](reader/frontend/src/state.ts)

### Missing-Source Download Card
Offers to download a cited section, part, or title when the referenced CFR material is not installed.
**Where it lives:** clicking a citation whose target isn't installed.
**What it does:** Clicking an unresolved CFR link opens a card showing title info and download buttons; submitting queues a download and rewrites external links into local ones when the job finishes. Unrouted partial-install sections get a full-page resolver.
**What could break:** Reserved titles can't download, appendix or section downloads require a part, and pending navigation only fires while the user is still on the originating page.
**Tests:** `test_milestone2_browser.py` covers the download card and resolver route; `unit.test.ts` covers target normalization.
**Stability:** stable — click-to-download and target normalization are covered.
**Files:** [cfr_resolver.ts](reader/frontend/src/components/cfr_resolver.ts) · [peek.ts](reader/frontend/src/components/peek.ts) · [library router](reader/app/routers/library.py)

### Canonical Legal IDs
Assigns each supported provision a stable canonical identifier that maps to its store key, route, citation, and official URL.
**Where it lives:** the backend ids module and the `python -m app.resolve` CLI.
**What it does:** It defines the reference dataclasses and constructors for CFR, U.S.C., Federal Register, Constitution, Public Law, and Agenda units, and derives each unit's store key, route, URL, citation, and description. The resolver CLI reports the row, route, and source, and the frontend mirrors the route builders.
**What could break:** Every unit must map to exactly one address, invalid or oversized inputs must be refused, and URL hosts must be allow-listed.
**Tests:** `test_ids.py` (case table, grammar, round-trip), `test_resolve.py`, and `unit.test.ts` route parity.
**Stability:** stable — the id grammar, round-trips, and route parity are tested.
**Files:** [ids.py](reader/app/ids.py) · [resolve.py](reader/app/resolve.py) · [routes.ts](reader/frontend/src/core/routes.ts)

### Copy Citation
Copies a formal framework-aware citation for the current section or paragraph.
**Where it lives:** the Cite/Clip pill on hovering a paragraph.
**What it does:** Hovering a paragraph shows a pill that resolves the paragraph path and formats a citation (e.g. `29 C.F.R. § 1910.120(q)(1)`) before copying it. The same path-walking also drives the selection-clip tool.
**What could break:** Citations must render in the exact expected form, and folded paragraph markers must not repeat sibling tokens.
**Tests:** `unit.test.ts` covers `formatCfrCitation` and `paragraphPathFrom`; `test_milestone3_browser.py` and `test_browser_parity.py` cover the clip and pill hover.
**Stability:** stable — formatting, path resolution, and hover behavior are covered.
**Files:** [doc_utils.ts](reader/frontend/src/views/doc_utils.ts) · [citations.ts](reader/frontend/src/citations.ts) · [selection_tool.ts](reader/frontend/src/components/selection_tool.ts)

### Cited-By Index
Shows the installed provisions that cite the current section and links back to each citing location.
**Where it lives:** the "Cited by" button in the view header.
**What it does:** The backend scans every section's text to build a backlink index served by the citations endpoint; the reader enables the button with the count and a popover lists citing sections with open/split actions.
**What could break:** Self-citations must be discarded, stale caches cleared, and responses validated against the current section before applying.
**Tests:** `test_graph.py`, `test_reindex.py` `CitationGraphTests`, and `test_milestone3_browser.py` cover resolution and the peek/split flow.
**Stability:** stable — index computation and the citing flow are covered.
**Files:** [graph.py](reader/app/citations/graph.py) · [reader router](reader/app/routers/reader.py) · [reader.ts](reader/frontend/src/views/reader.ts)

### References and Authorities Almanac
Catalogs cited standards bodies, agencies, portals, retired links, and their use across an installed CFR title.
**Where it lives:** the references view for an installed title.
**What it does:** The backend collects web links per section, classifies hosts into standards bodies, portals, and agencies, flags retired hosts with replacements, and rolls up the catalog by host and IBR standard. The frontend renders category pills and filters the entries.
**What could break:** URL dedup must collapse scheme and `www.` variants, an empty catalog must render the edition colophon, and legacy entries must link their replacement.
**Tests:** `test_graph.py` covers categorization, legacy flagging, and the precomputed table; `test_reindex.py` covers reindexing. The frontend pill/filter rendering is untested.
**Stability:** needs attention — backend classification is tested, but the almanac UI rendering has no coverage.
**Files:** [graph.py](reader/app/citations/graph.py) · [ref_almanac.ts](reader/frontend/src/views/ref_almanac.ts) · [reader router](reader/app/routers/reader.py)

### Incorporation-by-Reference Support
Recognizes consensus standards and connects citations to the title's incorporation-by-reference catalog.
**Where it lives:** IBR standard mentions in reader text.
**What it does:** The backend extracts and normalizes standard codes, matches mentions against the title's IBR catalog, and returns the match; the reader turns mentions into clickable buttons, with a peek previewing the approving paragraph and a ledger listing them.
**What could break:** Ambiguous multi-part approvals must be labelled rather than credited to one part, exact edition matches must win, and mention wrapping must skip existing links.
**Tests:** `test_graph.py` (IBR resolution, plural-title table) and `test_milestone3_browser.py` (cited-by and IBR peek/split).
**Stability:** stable — matching and the peek/split flow are covered.
**Files:** [graph.py](reader/app/citations/graph.py) · [reader.ts](reader/frontend/src/views/reader.ts) · [refs_popovers.ts](reader/frontend/src/components/refs_popovers.ts)

## Search and Research

### Instant Local Search
Uses SQLite FTS5 to search one installed title or multiple installed corpora in milliseconds.
**Where it lives:** the search page (`#/search?q=…`), reached from the search bar.
**What it does:** A query runs an FTS5 `MATCH` over the installed title's sections — or, with `title=all`, over every installed corpus — ranked by BM25, with exact section numbers surfaced first. The backend serves `GET /api/search` and `GET /api/{title}/search`; the frontend `loadSearchPage()` fetches up to 100 results and turns the backend's `\x02`/`\x03` sentinels into highlighted `<mark>` text.
**What could break:** Punctuation-only input must return zero rows without error, and exact section hits must stay first and deduplicated. The snippet sentinels are a shared render contract between backend and frontend.
**Tests:** test_federated_store.py, test_api_endpoints.py, test_api_snapshots.py, test_migrate.py, and test_observability.py pin the ranking, exact-first ordering, limits, and response schema; a milestone3 browser test covers search focus preservation. `renderResultRow` has no unit test.
**Stability:** stable — search behaviour is covered by backend, snapshot, and browser tests.
**Files:** [store.py](reader/app/store.py) · [reader router](reader/app/routers/reader.py) · [search.ts](reader/frontend/src/views/search.ts)

### Direct Section Lookup
Jumps directly to a provision when the user enters a recognized section number.
**Where it lives:** the search bar (type a section number) and the resolve endpoint.
**What it does:** The backend resolves a citation through `outcome()`/`lookup()` into resolved, ambiguous, not-installed, or not-found outcomes. Today the search bar does not call the resolve endpoint — pressing Enter routes to `#/search?q=…`, where an exact section number surfaces as the first `exact: true` row, so the "jump" is exact-match-first search rather than a direct route swap.
**What could break:** A bare `§ 1910.135` with no default title must return not-found (never guess a title), and lookup must never create files. Since `resolveCitation()` has no caller yet, wiring a direct jump into the search bar is untested UI work.
**Tests:** test_resolve.py (ResolveTests, ResolveAmbiguousTests) and test_ids.py cover the grammar and outcomes; test_phase0_slice.py resolves then clips. No frontend test exercises `resolveCitation` or a search-bar direct jump.
**Stability:** needs attention — the backend is well tested but the frontend search-bar path is untested.
**Files:** [resolve.py](reader/app/resolve.py) · [resolve router](reader/app/routers/resolve.py) · [search_bar.ts](reader/frontend/src/components/search_bar.ts)

### Cross-Framework Search
Searches the Constitution, U.S. Code, Public Laws, CFR, Federal Register, and Unified Agenda through framework-grouped results.
**Where it lives:** the search page, grouped by framework (`#/search?q=…&in=…`).
**What it does:** `search_global` accepts an `include` list (fr, usc, constitution, plaw, agenda) and runs each corpus's search in a thread, returning an `{installed, total, results}` block per framework while leaving the CFR shape untouched. The frontend normalizes those blocks into framework groups and renders pills plus per-framework sections with a "Show all" preview.
**What could break:** An uninstalled corpus must report `installed: false` with an empty block rather than 404, and `include=cfr` must stay invalid. Adding a framework requires the include lists, order, and href builders to agree.
**Tests:** test_usc_corpus.py, test_fr_corpus.py, and test_new_corpora.py cover per-framework includes and the invalid `include` 422; test_empty_server.py and a browser test cover the no-CFR-title case; frontend unit tests cover `frameworkGroups` and related helpers.
**Stability:** stable — backend, frontend unit, and browser tests cover the behaviour.
**Files:** [reader router](reader/app/routers/reader.py) · [search_frameworks.ts](reader/frontend/src/core/search_frameworks.ts) · [search.ts](reader/frontend/src/views/search.ts)

### Search Facets and Views
Supports scoped, compact, grouped, and filtered search experiences while preserving input focus and position.
**Where it lives:** the search page's view toggle and facet filters.
**What it does:** The search page keeps query, scope, view, filters, and collapsed titles in `state.searchState`; facet counts and filters are computed client-side over the loaded results, and only the slot elements are repainted so the input node — and its focus and caret — survive typing. A debounced typeahead with arrow-key navigation sits in the search bar.
**What could break:** Filter input must never be re-created by a results repaint (element identity and focus are asserted across keystrokes), and stale async responses must be dropped on abort or query mismatch. Facet counts are "of loaded results" (the 100 fetched rows), not global totals.
**Tests:** test_milestone3_browser.py's focus-preservation test covers the grouped view and input identity; frontend unit tests cover only `parseFrameworkFilter` and group helpers — `buildFacetData` and `renderSearchView` have no unit tests.
**Stability:** needs attention — browser coverage of focus, but the facet/view rendering logic has no unit tests.
**Files:** [search.ts](reader/frontend/src/views/search.ts) · [search_bar.ts](reader/frontend/src/components/search_bar.ts)

### Command Search
Treats a leading `>` as command mode for quick route, panel, and workspace actions.
**Where it lives:** the search bar (start a query with `>`).
**What it does:** Typing `>` renders a command list built by `palette.ts::commandList()` — fixed routes, installed CFR/U.S.C. titles, and workspaces — matching all typed words case-insensitively and capping at 12. Enter or a click runs the command, which navigates, toggles the drawer or chat, opens the env modal, or opens a panel.
**What could break:** `>` must not trigger FTS search or hash navigation, and `cmd:`-prefixed values must never be used as hrefs. The list is rebuilt on each keystroke, so new workspaces appear without a refresh.
**Tests:** test_browser_parity.py's command-palette test asserts the `>` dropdown, and the g-chord test covers route shortcuts. No unit tests cover `commandList`, `commandItemsHtml`, or `runCommand`.
**Stability:** needs attention — browser coverage only; the command-building and dispatch logic is untested.
**Files:** [search_bar.ts](reader/frontend/src/components/search_bar.ts) · [palette.ts](reader/frontend/src/components/palette.ts)

### Citation Resolver
Accepts a legal citation, resolves it to a canonical provision, and reports installed, ambiguous, or missing outcomes.
**Where it lives:** the resolve endpoint (`GET /api/resolve`) and `python -m app.resolve`.
**What it does:** The strict URRIs grammar in `ids.py` parses a citation into a canonical `Ref`, and `resolve.lookup()` reads the store read-only to return a `resolved | ambiguous | not_installed | not_found` union with provenance from the store metadata. `routes.ts` mirrors the `to_route` builders for frontend links, with parity tested against `ids.py`.
**What could break:** The resolver must never fetch or create a store, and must never substitute one of several `{part}:Appendix A` matches — it returns `ambiguous` with candidates instead. `to_route`/`to_url` may only return `#/…` routes or allow-listed hosts.
**Tests:** test_resolve.py (ResolveTests, ResolveAmbiguousTests, snapshot), test_ids.py, test_phase0_slice.py, test_migrate.py, and the frontend routes-parity unit test.
**Stability:** stable — the resolution grammar, outcomes, and route parity are all pinned.
**Files:** [ids.py](reader/app/ids.py) · [resolve.py](reader/app/resolve.py) · [resolve router](reader/app/routers/resolve.py) · [routes.ts](reader/frontend/src/core/routes.ts)

## Workspaces and Notes

### Research Workspaces
Groups pinned provisions into named, editable workspaces for ongoing projects.
**Where it lives:** the Workspaces page (`#/projects`) and the pin popover.
**What it does:** Workspaces live in `data/workspaces.sqlite3` (workspaces, sections, and clips tables), written through `PUT /api/workspaces` as a whole-list replacement and read back via `GET /api/workspaces`. The projects page renders cards or a tier-grouped workspace detail, with 300 ms debounced autosave.
**What could break:** Server persistence is whole-list replacement with no per-record merge, so concurrent tabs are last-writer-wins and `PUT` deletes rows absent from the body. Reads must never create the store, and sanitization must drop malformed records without throwing.
**Tests:** test_workspaces.py (store round-trip, sanitize/drop, whole-list replace, clear, backup) and browser tests for the projects page and pin roundtrip. No frontend unit test covers projects_store.ts or projects.ts.
**Stability:** stable — the store, API, and browser round-trip are covered; only frontend autosave units are missing.
**Files:** [workspaces_store.py](reader/app/workspaces_store.py) · [workspaces router](reader/app/routers/workspaces.py) · [projects.ts](reader/frontend/src/views/projects.ts)

### Section Pinning
Pins the current provision with a button or keyboard shortcut and tracks it across supported frameworks.
**Where it lives:** the `#btn-pin` button in the reader and split pane.
**What it does:** Clicking the pin button opens a popover listing workspaces with a "New workspace" form; choosing one toggles the pin for that `(title, id)` in the workspace's sections. Pins are stored in `localStorage['framework_projects_v1']` and mirrored to the server via `PUT /api/workspaces`, with refs produced for CFR, U.S.C., and Constitution provisions.
**What could break:** Toggling is keyed strictly on `(title, id)`, so a second pin must not duplicate. The pin button updates only on `projects:changed`, so writes must go through `saveProjects()`.
**Tests:** browser tests cover the pin popover, round-trip, split-pin, and Constitution pin (tier + link-back); test_workspaces.py covers the server round-trip. No frontend unit test covers `togglePin`.
**Stability:** stable — pinning behaviour is covered by several browser tests plus the server round-trip.
**Files:** [pin_pop.ts](reader/frontend/src/components/pin_pop.ts) · [projects_store.ts](reader/frontend/src/core/projects_store.ts) · [workspaces router](reader/app/routers/workspaces.py)

### Clause Clipping
Captures a selected clause, formal citation, and quoted text into workspace notes.
**Where it lives:** the "Clip" button on paragraph hover and the selection tool's clip action.
**What it does:** `clipToWorkspace()` builds a structured `ClipRecord` (citation, excerpt, footnotes, edition, source URL) from either a hovered paragraph or a text selection, and appends it to the section's clips. Clips persist as rows in the `clips` table via `/api/workspaces` — not as note text.
**What could break:** Clips must stay structured and versioned — never flattened into `section.note` — so a clip keeps its original wording and edition after the corpus is rebuilt. A default URRI assumes CFR unless the caller supplies one.
**Tests:** test_phase0_slice.py (a clip with a footnote survives a rebuild to a new edition), test_workspaces.py versioned-clip round-trip, and a milestone3 browser test. No unit test covers `clipToWorkspace`; the milestone3 test still asserts the clip inside `textarea.proj-note`, which is no longer written — a stale assertion to flag if it fails.
**Stability:** needs attention — a known stale browser assertion and no unit test for the clip path.
**Files:** [selection_tool.ts](reader/frontend/src/components/selection_tool.ts) · [projects_store.ts](reader/frontend/src/core/projects_store.ts) · [projects.ts](reader/frontend/src/views/projects.ts)

### Workspace Notes
Stores personal descriptions, tags, and notes alongside pinned legal provisions.
**Where it lives:** the workspace detail (name, description, tags, and per-section note textarea).
**What it does:** Notes live on the workspace record — `description`, `tags[]`, and a per-section `note`. The projects page renders a note textarea per pinned section with 300 ms debounced autosave through `updateProject(..., {quiet: true})`, writing localStorage and scheduling a server sync. The backend stores them in `workspaces.description`/`tags` and `sections.note` (100,000-char cap).
**What could break:** Re-rendering must not clobber in-progress typing (hence `quiet` and the debounce), and edits are keyed by `secKey(title, id)`, so one note per pinned section per workspace. Tags are split, trimmed, and capped at 12.
**Tests:** test_workspaces.py round-trips the workspace/section shape (note present but not asserted non-empty); a milestone3 browser test reads the note textarea. No automated test covers debounced note editing or tag limits; no frontend unit coverage.
**Stability:** needs attention — the debounced editing and tag-limit paths are untested.
**Files:** [projects.ts](reader/frontend/src/views/projects.ts) · [projects_store.ts](reader/frontend/src/core/projects_store.ts) · [workspaces_store.py](reader/app/workspaces_store.py)

### Saved Tab Groups
Snapshots the main and split reader tabs so a multi-document research layout can be restored later.
**Where it lives:** the "Save group" action in the reader tabs, listed on the workspace detail.
**What it does:** `buildTabGroupSnapshot()` captures the main and split tabs (ids, kind, title, section, part, unit, href) plus active indices and split width, and `restoreTabGroup()` rebuilds both tab sets and navigates to the active tab. Groups are stored as JSON in the workspace's `tab_groups` and rendered with "Open tabs" / "Remove" / "Save active" actions.
**What could break:** Restore must be safe when a referenced corpus is missing or `splitTabs` is empty, and stale active indices must be clamped. Saving with no open tabs is rejected.
**Tests:** a browser test saves and restores a 2-main + 3-split group and verifies the counts; frontend unit tests cover only the href/label/identity helpers. Server-side non-empty `tab_groups` round-trip is exercised only as `[]`.
**Stability:** needs attention — snapshot/restore is browser-covered but the server round-trip of a populated group is untested.
**Files:** [reader_tabs.ts](reader/frontend/src/components/reader_tabs.ts) · [pin_pop.ts](reader/frontend/src/components/pin_pop.ts) · [projects_store.ts](reader/frontend/src/core/projects_store.ts)

### Workspace Import and Export
Moves workspace data through portable JSON backups and merges imported workspaces by update time.
**Where it lives:** the export/export-one actions and the `#projects-import` file input on the Workspaces page.
**What it does:** Export downloads a `{format: 'framework-projects', version: 1, ...}` JSON of the workspaces. Import parses the file client-side, accepts an array or `{projects: [...]}`, and merges by `id` — new ids are appended, existing ids replaced only when the incoming `updated_at` is newer — then saves and pushes to the server. The backend has no import/export route.
**What could break:** Merge is by `id` and `updated_at` string comparison only, so clock skew or equal timestamps let the incoming record win and no nested sections/clips are merged field-by-field. Imported records are appended without re-deduplicating sections.
**Tests:** No automated test yet.
**Stability:** gap — no backend, unit, or browser test exercises the export or import handlers.
**Files:** [projects.ts](reader/frontend/src/views/projects.ts) · [projects_store.ts](reader/frontend/src/core/projects_store.ts) · [workspaces_store.py](reader/app/workspaces_store.py)

### Local Workspace Persistence
Persists workspace data in browser storage and mirrors it to the local application database for recovery.
**Where it lives:** browser localStorage (`framework_projects_v1`) and `data/workspaces.sqlite3`, synced in the background.
**What it does:** The UI reads a synchronous localStorage copy; every `saveProjects()` writes localStorage, emits `projects:changed`, and debounces a full-list `PUT /api/workspaces`. On startup `hydrateWorkspaces()` loads the server copy — overwriting localStorage if the server has data, otherwise pushing a non-empty local list once as the migration path.
**What could break:** Whole-list replacement with no version/conflict check means last writer wins across tabs, and a non-empty server list overwrites newer unsynced local edits during hydration. A failed `PUT` leaves localStorage intact but the server stale.
**Tests:** test_workspaces.py, test_migrate.py, and test_backup.py cover the store, schema, and backup inclusion; browser pin tests assert localStorage persistence only. Sync/hydration logic (`pushWorkspaces`, `hydrateWorkspaces`, debounce) has no automated test.
**Stability:** needs attention — the store is tested but the sync and hydration paths are untested.
**Files:** [projects_store.ts](reader/frontend/src/core/projects_store.ts) · [workspaces_store.py](reader/app/workspaces_store.py) · [workspaces router](reader/app/routers/workspaces.py)

## Library and Acquisition

### Multi-Framework Library
Organizes the Constitution, U.S. Code, Public Laws, CFR, and library status in one tabbed interface.
**Where it lives:** the Library screen.
**What it does:** A tabbed Library holds overview, Constitution, U.S. Code, Public Laws, and CFR, loading each tab's status from `/api/library`, `/api/usc/catalog`, and the Constitution and Public Laws status endpoints, with title and part views fetching `/api/library/{title}` and `/part/{part}`.
**What could break:** The tab ids/hrefs and hash routes (`#/library/usc`, `#/library/plaw`, `#/library/cfr`) are a frontend contract, and reserved titles must stay dimmed; failed fetches render an empty state, never a crash.
**Tests:** `test_browser_parity.py` asserts the five tabs, 59 U.S.C. rows, keyboard tab navigation, and legacy `#/library/29` rewriting; `test_empty_server.py` covers the no-CFR case.
**Stability:** stable — browser and empty-server tests cover the tab behaviour.
**Files:** [library.ts](reader/frontend/src/views/library.ts) · [library_constitution.ts](reader/frontend/src/views/library_constitution.ts) · [library_usc.ts](reader/frontend/src/views/library_usc.ts) · [library_plaw.ts](reader/frontend/src/views/library_plaw.ts)

### Editorial CFR Catalog
Presents all 50 CFR titles by topic desk with plain-language summaries, agencies, edition status, and estimated size.
**Where it lives:** the Library screen's CFR tab.
**What it does:** The catalog merges eCFR `titles.json` with `title_blurbs.json` into rows carrying a summary, desk, agencies, size, section count, and installed state, then groups them by desk and derives staleness.
**What could break:** Every live title must have a ≤140-character summary and a known desk; titles missing from the blurbs fall back to `OTHER_DESK` with an empty summary, and Title 35 is flagged reserved.
**Tests:** `test_library_front_page.py` checks blurb content and the catalog; `test_library_suites.py` checks every live title has agencies and a size; the frontend unit suite covers staleness computation.
**Stability:** stable — unit, catalog, and blurbs are all tested.
**Files:** [library.ts](reader/frontend/src/views/library.ts) · [library_meta.ts](reader/frontend/src/core/library_meta.ts) · [title_blurbs.json](reader/app/title_blurbs.json) · [library views](reader/app/library/views.py)

### U.S. Code Catalog
Lists statutory titles, appendix titles, topic desks, and the CFR titles they authorize.
**Where it lives:** the Library screen's U.S. Code tab.
**What it does:** It fetches `/api/usc/catalog?appendix=true`, groups titles by desk, and shows which CFR titles each statute authorizes; installs queue through `/api/usc/download` as `usc-title`/`usc-update` jobs.
**What could break:** All 54 titles (plus appendix titles) must list offline; reserved titles are flagged and not downloadable, and a catalog fetch failure must show an error state rather than a blank page.
**Tests:** `test_usc_corpus.py` asserts catalog fields, reserved title 53, positive-law flags, staleness, and storage; `test_browser_parity.py` covers the tab.
**Stability:** stable — API and browser tests cover the catalog.
**Files:** [library_usc.ts](reader/frontend/src/views/library_usc.ts) · [usc_titles.json](reader/app/usc_titles.json) · [usc_build.py](reader/app/usc_build.py)

### Public Law Congress Catalog
Shows downloadable Congresses and the laws installed within each selected Congress.
**Where it lives:** the Library screen's Public Laws tab.
**What it does:** It lists each Congress from the first (113th) to the current one with its law count or "Not downloaded", and computes the rebuilt Congress scope when the user adds one.
**What could break:** Only Congresses from the 113th onward are valid; downloading another Congress rebuilds with the existing scope plus it.
**Tests:** `test_new_corpora.py` `PublicLawTests` covers build, U.S.C. links, resume, and scope; `test_milestone3_browser.py` exercises the tab and "Enacted by".
**Stability:** stable — build and browser tests cover it.
**Files:** [library_plaw.ts](reader/frontend/src/views/library_plaw.ts) · [plaw.py](reader/app/plaw.py) · [corpora router](reader/app/routers/corpora.py)

### Granular CFR Downloads
Downloads an entire CFR title, one part, one section, or one appendix without requiring a full-title install.
**Where it lives:** the Library screen's drill-down download buttons.
**What it does:** `POST /api/library/download` validates the title/part/section/appendix payload and submits a scoped job, so only the requested scope is built; the frontend polls `/api/library/jobs`.
**What could break:** Reserved titles return 400, an appendix download requires its part, and an invalid addition must raise without corrupting the existing scope; the queue dedupes identical jobs.
**Tests:** `test_library.py` `PartialBuildTests` and reserved-title guard, plus download-submission snapshots and a partial-scope endpoint test.
**Stability:** stable — API and snapshot tests cover scoped downloads.
**Files:** [library.ts](reader/frontend/src/views/library.ts) · [library router](reader/app/routers/library.py) · [jobs.py](reader/app/library/jobs.py) · [build.py](reader/app/build.py)

### Curated Bundles
Queues related CFR and U.S. Code titles together for common federal topic areas.
**Where it lives:** the Library screen's bundle cards.
**What it does:** `COMPLIANCE_SUITES` defines the `ehs`, `trade`, and `govcon` bundles of CFR and U.S.C. titles, and `POST /api/library/batch-download` queues them together.
**What could break:** A request must name either a suite or a titles list, not both; unknown suites 404, and reserved or current titles are skipped.
**Tests:** `test_library_suites.py` `SuiteCatalogTests` and `BatchTests`, plus preset, snapshot, and `suiteState` unit coverage.
**Stability:** stable — batch and catalog behaviour are tested.
**Files:** [suites.py](reader/app/library/suites.py) · [library.ts](reader/frontend/src/views/library.ts) · [jobs.py](reader/app/library/jobs.py)

### Expandable Partial Installs
Allows a partially installed title to grow to additional sections, parts, or the complete title.
**Where it lives:** the Library screen, adding scope to a partial install.
**What it does:** A partial install records its scope in `meta.scope`; a new job merges the added scope and rebuilds, skipping when scope and edition already match.
**What could break:** Existing partial data must stay readable during a rebuild, and an invalid part or section must not overwrite the old scope.
**Tests:** `test_library.py` `PartialBuildTests` covers grow-to-part/whole, no-op rebuilds, and scope preservation; `test_library_suites.py` covers completing partials.
**Stability:** stable — partial-growth and no-op cases are tested.
**Files:** [build.py](reader/app/build.py) · [library jobs](reader/app/library/jobs.py) · [library router](reader/app/routers/library.py)

### Transfer Dock
Runs installs in a background queue and displays stage, progress, speed, time remaining, and cancellation controls.
**Where it lives:** the Library screen's transfer dock.
**What it does:** A single worker thread runs queued jobs, and the dock polls `/api/library/jobs` to show stage, progress, speed, ETA, and cancellation.
**What could break:** Only one build runs at a time; cancelling a running job stops it at the next progress report, and a cancelled build must remove its temp files.
**Tests:** `test_library_suites.py` covers cancel/clear and running-cancel; `test_browser_parity.py` hides the dock with no jobs; unit tests cover `dockModel` and `fmtEta`.
**Stability:** stable — queue, cancel, and UI state are tested.
**Files:** [transfer_dock.ts](reader/frontend/src/components/transfer_dock.ts) · [jobs.py](reader/app/library/jobs.py) · [library router](reader/app/routers/library.py)

### Regulatory Wire
Highlights the CFR titles with the most recent amendments and surfaces their change summaries.
**Where it lives:** the Library screen's wire panel.
**What it does:** `GET /api/library/wire` sorts non-reserved titles by their latest amendment date and labels each change `amended` or `revised`, caching per title and date.
**What could break:** Newest amendments must come first; editorial-only issues count as `revised`, and a failing title still lists with `count: null`.
**Tests:** `test_library_suites.py` `WireTests` and the `get_library_wire` snapshot.
**Stability:** stable — wire ordering and labels are tested.
**Files:** [library.ts](reader/frontend/src/views/library.ts) · [library views](reader/app/library/views.py) · [library router](reader/app/routers/library.py)

### Storage Management
Shows local data usage and removes stale temporary download artifacts from Settings.
**Where it lives:** the Settings panel.
**What it does:** `storage()` sums installed databases, trees, and temp files, and `prune_temp()` deletes stale temp files; the Settings panel renders the totals and a Clean up button.
**What could break:** Prune must never delete live databases or resumable staging, and returns 409 while a download is queued or running.
**Tests:** `test_sidebar_rail.py` `StorageEndpointTests`, temp-detection and prune snapshots (including the 409), and `test_usc_corpus.py` storage accounting.
**Stability:** stable — storage and prune paths are tested.
**Files:** [settings_panel.ts](reader/frontend/src/panels/settings_panel.ts) · [disk.py](reader/app/library/disk.py) · [library router](reader/app/routers/library.py)

### First-Run Profiles
Offers topic profiles that queue a sensible initial set of titles and parts on an empty installation.
**Where it lives:** the welcome screen's profile picker on an empty install.
**What it does:** A static `PROFILES` table (safety, environmental, transportation, employment, elections, food-drugs, finance) is served by `GET /api/profiles`, and the picker posts each spec to `/api/library/download`.
**What could break:** Every spec must be title 1–50 (never Title 35) with no duplicates, and the picker appears only when no CFR title is installed.
**Tests:** `test_profiles.py` checks the profile table and endpoint; `test_browser_parity.py` checks the picker on an empty install.
**Stability:** stable — profiles and the picker are tested.
**Files:** [profiles.py](reader/app/profiles.py) · [welcome.ts](reader/frontend/src/views/welcome.ts) · [library router](reader/app/routers/library.py)

## Updates and Data Sources

### Source Selection Checklist
Lets the user enable or disable each supported source before data is collected.
**Where it lives:** Settings → Data Sources.
**What it does:** Each source card toggles `enabled`; `PUT /api/sources/selection` saves the selection, while `GET /api/sources/selection` returns the saved selection.
**What could break:** GET routes and preview must never create `sources.sqlite3`, and unknown sources and secret-like fields must be stripped.
**Tests:** `test_sources.py` `RegistryShapeTests` and `SelectionTests`, plus the browser Data Sources toggle/review test.
**Stability:** stable — selection and no-write guarantees are tested.
**Files:** [data_sources.ts](reader/frontend/src/views/data_sources.ts) · [sources router](reader/app/routers/sources.py) · [selection.py](reader/app/sources/selection.py)

### Granular Collection Scope
Selects titles, Congresses, agencies, stages, document types, and other filters per federal source.
**Where it lives:** Settings → Data Sources filter controls.
**What it does:** Each source declares its filters (CFR/U.S.C. titles, FR agencies and doc types, news agencies, Congresses, Agenda stages), and the selection layer validates them before pipelines read the filtered values.
**What could break:** `"all"` and `"installed"` must be preserved where allowed, multi values filtered to declared options, and numbers clamped to their range.
**Tests:** `test_sources.py` normalization and FR all-documents tests, plus `test_new_corpora.py` registry wiring.
**Stability:** stable — filter validation and pipeline wiring are tested.
**Files:** [registry.py](reader/app/sources/registry.py) · [selection.py](reader/app/sources/selection.py) · [data_sources.ts](reader/frontend/src/views/data_sources.ts)

### Update Schedules
Supports manual, daily, weekly, or source-specific refresh schedules where applicable.
**Where it lives:** Settings → Data Sources schedule select.
**What it does:** Each source exposes its allowed schedules and default; `is_due` reads corpus timestamps with a 6-hour failure retry and queues due Constitution/Public Laws/Agenda updates.
**What could break:** `manual` must never auto-refresh, failures back off at least 6 hours, and only enabled, already-installed corpora refresh.
**Tests:** `test_sources.py` `PipelineGatingTests`, `test_new_corpora.py`, `test_news_schedule.py`, and `test_fr_corpus.py` `ScheduleTests`.
**Stability:** stable — gating and per-source schedules are tested.
**Files:** [schedule.py](reader/app/sources/schedule.py) · [registry.py](reader/app/sources/registry.py) · [data_sources.ts](reader/frontend/src/views/data_sources.ts)

### Source Presets
Provides recommended, minimal, comprehensive, desk, and bundle templates for initial source selection.
**Where it lives:** Settings → Data Sources template bar.
**What it does:** Fixed `recommended`, `everything`, and `minimal` presets, one per bundle, and one per desk are normalized and served by `GET /api/sources/templates`.
**What could break:** Presets are data-only and secret-free; updating or deleting a `preset:` id returns 403, and bundle/desk presets must mirror their suite titles and blurb desks.
**Tests:** `test_sources.py` `TemplateTests` and `PlanTests`, plus the browser template sticky-bar test.
**Stability:** stable — built-in presets are tested.
**Files:** [presets.py](reader/app/sources/presets.py) · [sources router](reader/app/routers/sources.py) · [data_sources.ts](reader/frontend/src/views/data_sources.ts)

### Custom Source Templates
Saves, imports, exports, applies, and deletes reusable source-selection templates.
**Where it lives:** Settings → Data Sources.
**What it does:** Templates are stored in `sources.sqlite3` and managed through `/api/sources/templates` CRUD, export, import, preview, and apply routes.
**What could break:** Imports require the right format, cap at 200 items, strip secrets, and rename collisions; built-in preset ids are immutable (403), bad payloads 422, unknown ids 404.
**Tests:** `test_sources.py` create/rename/delete/secret-stripping and export/import round-trip, plus the browser template import test.
**Stability:** stable — CRUD and import/export are tested.
**Files:** [db.py](reader/app/sources/db.py) · [selection.py](reader/app/sources/selection.py) · [sources router](reader/app/routers/sources.py) · [data_sources.ts](reader/frontend/src/views/data_sources.ts)

### Change Plan Preview
Shows the exact downloads, removals, estimates, and retained data before applying a source configuration.
**Where it lives:** Settings → Data Sources Review/Apply.
**What it does:** `preview()` diffs installed versus wanted corpora into actions, keeps, and changes, flagging `needs_confirm` when anything is removed or the estimate is large; the preview endpoint returns without writing.
**What could break:** Preview must never write or queue; destructive or large plans return `applied: false` until confirmed.
**Tests:** `test_sources.py` `PlanTests`, `test_new_corpora.py` wiring and keep-on-uncheck tests, plus the browser review/apply test.
**Stability:** stable — preview, confirm, and apply paths are tested.
**Files:** [plan.py](reader/app/sources/plan.py) · [sources router](reader/app/routers/sources.py) · [data_sources.ts](reader/frontend/src/views/data_sources.ts)

### Update Everything
Refreshes all eligible installed corpora or the complete active source selection through a single action.
**Where it lives:** the Library screen's "Update CFR & U.S.C." and Home.
**What it does:** `outdated()` compares installed CFR editions with eCFR's latest, and `update_all()` queues update jobs for only the outdated titles.
**What could break:** Only outdated installed titles queue; current and reserved titles are skipped, and there is no single route that refreshes every framework at once.
**Tests:** `test_library_suites.py` `BatchTests`, the `post_library_update_all` snapshot, and `test_usc_corpus.py` staleness/queue tests.
**Stability:** stable — outdated-only queueing is tested.
**Files:** [jobs.py](reader/app/library/jobs.py) · [library router](reader/app/routers/library.py) · [library.ts](reader/frontend/src/views/library.ts)

### Automatic Update Worker
Checks due sources in the background while preserving polite pacing and source-specific backoff.
**Where it lives:** the background `news-worker` daemon thread started on app startup.
**What it does:** The worker wakes periodically, computes which sources are due, and syncs each independently, recording success, failure count, and backoff (5m/15m/1h/6h).
**What could break:** Manual schedules and disabled sources are skipped, one failing source must never block another, and the worker thread must never die on an exception.
**Tests:** `test_news_schedule.py`, `test_sources.py` `PipelineGatingTests`, `test_new_corpora.py` scheduled refreshes, and `test_fr_corpus.py` `ScheduleTests`.
**Stability:** stable — due-scheduling and backoff are tested.
**Files:** [news_worker.py](reader/app/news_worker.py) · [news_schedule.py](reader/app/news_schedule.py) · [schedule.py](reader/app/sources/schedule.py)

### Resumable Federal Builds
Retains completed chunks for large Federal Register, Public Laws, and Unified Agenda builds so interrupted work can continue.
**Where it lives:** background full builds of Federal Register, Public Laws, and Unified Agenda data.
**What it does:** Each build writes a staging database and records a `build_chunks` row per finished chunk, replacing the live file only after all chunks complete; re-running with the same scope skips finished chunks.
**What could break:** A failed build must leave the live corpus untouched and the staging file in place, and `pending_build` clears only on success.
**Tests:** `test_fr_corpus.py` `ResumeTests` and failed-build test, and `test_new_corpora.py` `PublicLawTests.test_interrupted_build_resumes`; Agenda resume has no test.
**Stability:** needs attention — FR and Public Laws resume are covered, but Agenda resume is untested.
**Files:** [fr_build.py](reader/app/fr_build.py) · [plaw.py](reader/app/plaw.py) · [agenda.py](reader/app/agenda.py)

## Newsroom and Rulemaking

### Federal Register Newsroom
Collects final rules, proposed rules, notices, public inspection items, and related agency activity from official APIs.
**Where it lives:** the Newsroom tab (`#/news`), reached from the application rail.
**What it does:** It fetches Federal Register documents and public-inspection items through the FR API v1 via `fr_client`, maps them into a common item shape, and upserts them into a local SQLite store. A background worker syncs due sources and enriches each item; the `/api/news` routes serve the feed, status, facets, and a manual refresh, which `news.ts` renders as tabs and cards.
**What could break:** The news router must stay registered before the `/api/{title}` routers, every route is `no-store`, and GETs must never trigger a sync or wake the worker.
**Tests:** test_news_api.py (route ordering, feed, status, refresh, fresh-install), test_news_fetch.py (FR fetch and worker sync), test_news_store.py, test_news_schedule.py, and test_api_snapshots.py pinning the news routes and error shapes.
**Stability:** stable — covered by backend and snapshot tests.
**Files:** [news.py](reader/app/news.py) · [news_store.py](reader/app/news_store.py) · [news router](reader/app/routers/news.py) · [news.ts](reader/frontend/src/views/news.ts)

### Fact-Based Takeaways
Builds exactly three short bullets from record fields without using a language model to summarize news.
**Where it lives:** the Newsroom card for each news item.
**What it does:** `news.takeaways()` derives three `{key, label, text}` bullets per category — action, CFR parts, and dates for Federal Register items; filing, CFR, and publication for public inspection; incident, standards, and penalty for enforcement — clipped to 200 characters. The frontend renders them as a definition list and linkifies any citations.
**What could break:** The three bullets must be built only from record fields, never an LLM; missing fields must fall back to plain placeholders rather than invented facts.
**Tests:** test_news_parsing.py (TakeawaysTests, EnrichTests), test_news_effective_status.py, test_news_api.py (asserts three bullets), and the frontend unit test for news helpers.
**Stability:** stable — parsing and effective-status logic are unit tested.
**Files:** [news.py](reader/app/news.py) · [news_format.ts](reader/frontend/src/core/news_format.ts)

### News Categories and Facets
Filters rulemaking and enforcement content by category, state, penalty, gravity, date, citation, and keyword.
**Where it lives:** the Newsroom filter bar and facets.
**What it does:** `/api/news` validates query parameters and composes SQL filters across articles, their citations, and JSON columns, while `/api/news/facets` returns state, NAICS, and emphasis counts. The frontend keeps the view state in the URL hash and renders the facet and filter-chip markup.
**What could break:** Malformed query values must return 422, bad FTS syntax must never 500, and JSON columns must always be arrays; enforcement facets implicitly scope to enforcement.
**Tests:** test_news_api.py (FeedTests, SearchTests, FacetsTests, InspectionCaseTests), test_news_store.py (QueryBasicsTests), test_api_snapshots.py error shapes, and the frontend news-helpers unit test.
**Stability:** stable — query composition, facets, and error shapes are pinned.
**Files:** [news.ts](reader/frontend/src/views/news.ts) · [news_store.py](reader/app/news_store.py) · [news router](reader/app/routers/news.py)

### In-Reader Rulemaking Activity
Shows related Federal Register and enforcement activity for the current CFR section or part.
**Where it lives:** the reader, via the "N rules & citations" button on a section or part.
**What it does:** It fetches `/api/news/section/{id}` or `/part/{id}` for the open section/part, memoizes the result, and shows a popover timeline with stats, top cited paragraphs (deep-linking with `?p=`), and a filter box.
**What could break:** The feature is read-only and must ignore stale responses; Title 29-only enforcement stats stay empty for other titles, and below 10 paragraph hits the share stays null.
**Tests:** test_news_api.py (RelatedTests), test_news_store.py (paragraph hotspot threshold), test_news_frontend.py (markup/style), and test_browser_parity.py (popover link).
**Stability:** stable — related-article matching and the popover are covered.
**Files:** [news_activity.ts](reader/frontend/src/components/news_activity.ts) · [news router](reader/app/routers/news.py) · [reader.ts](reader/frontend/src/views/reader.ts)

### Federal Register Preamble Reader
Fetches, sanitizes, caches, and renders published Federal Register document text inside the application.
**Where it lives:** the Newsroom, opening a Federal Register document's full text.
**What it does:** `GET /api/news/fr/{document_number}` validates the document number, then serves a cached body, an archived copy, or a fresh fetch that is host-locked to `federalregister.gov`, sanitized, and linkified. The frontend re-sanitizes and renders metadata and chips.
**What could break:** The sanitizer must strip scripts, iframes, inline handlers, and `javascript:` links; a cache hit must make zero HTTP requests, and a 503 is only allowed when neither archive nor fetch works.
**Tests:** test_news_api.py (FR body endpoint), test_news_parsing.py (sanitizer), test_news_fetch.py (invalid doc/host guards), test_news_store.py (FR-body migration).
**Stability:** stable — fetch, sanitize, cache, and fallback paths are tested.
**Files:** [news_fr.ts](reader/frontend/src/views/news_fr.ts) · [fr_client.py](reader/app/fr_client.py) · [news_store.py](reader/app/news_store.py) · [news router](reader/app/routers/news.py)

### Public Inspection Tracking
Treats pre-publication filings as provisional records and upgrades them when the published document appears.
**Where it lives:** the Newsroom breaking banner (recent public inspection items).
**What it does:** Public inspection items share the published record's guid so the store upserts them provisionally, and the published record wins in either arrival order. Stale public-inspection rows older than seven days are pruned.
**What could break:** The same guid must prevent duplicates, and a public-inspection write must never overwrite an already-published row.
**Tests:** test_news_store.py (UpsertTests, PruneTests), test_news_parsing.py (item mapping and PI bullets), test_news_fetch.py (PI-only sync), test_news_schedule.py (window).
**Stability:** stable — ordering, dedupe, and pruning are unit tested.
**Files:** [news.py](reader/app/news.py) · [news_store.py](reader/app/news_store.py) · [news_worker.py](reader/app/news_worker.py)

### Unified Agenda Newsroom
Presents planned regulations, their stage, authority, abstract, timetable, and links to resulting Federal Register documents.
**Where it lives:** the Newsroom Agenda view (`#/news?cat=agenda`) and the RIN page (`#/news/agenda/{RIN}`).
**What it does:** It drives `/api/agenda` list and facet routes and `/api/agenda/rin/{rin}` for a single rule, joining each entry to Federal Register documents by RIN or timetable citation. Download, update, and remove buttons queue library jobs or delete the corpus.
**What could break:** An uninstalled agenda renders an intro card with empty facets, an unknown RIN is a friendly 404, and delete is 409 while a job is busy; agency contact PII is stripped at build time.
**Tests:** test_new_corpora.py (AgendaTests), frontend unit tests for edition/dates/link strings, and test_milestone3_browser.py (agenda tab and rule page).
**Stability:** stable — API, filters, and the browser flow are covered.
**Files:** [news_agenda.ts](reader/frontend/src/views/news_agenda.ts) · [agenda.py](reader/app/agenda.py) · [corpora router](reader/app/routers/corpora.py)

### Optional OSHA Enforcement Feed
Uses the DOL Open Data API when configured to collect inspections, violations, penalties, and related events.
**Where it lives:** the Newsroom Enforcement tab, enabled when `DOL_API_KEY` is set.
**What it does:** With a key configured, the worker enables the `dol_osha` source and pages recent violations, groups them, then fetches inspections in batches of at most 50 via `_dol_get`. A live search endpoint queries DOL only on explicit form submit, with a 10-minute cache. Per product direction, DOL/HSE enforcement stays supported and tested but is legacy, not the forward federal-only focus.
**What could break:** The key must never be logged or returned, must live only in query params, and a 204 must become an empty list; batches must stay ≤50 and requests only fire on explicit action or sync.
**Tests:** test_news_fetch.py (DolFetchTests: key placement, 204, batch split, 429 cooldown), test_news_api.py (status and live-search cache), test_dol_catalog.py.
**Stability:** stable — DOL fetching and key handling are tested, though legacy.
**Files:** [news.py](reader/app/news.py) · [dol_catalog.py](reader/app/dol_catalog.py) · [config.py](reader/app/config.py) · [news.ts](reader/frontend/src/views/news.ts)

### Inspection Case Files
Provides in-app inspection details, violation standards, contested or final-order history, General Duty narratives, and accident abstracts.
**Where it lives:** the Newsroom inspection case page for a given activity number.
**What it does:** `GET /api/news/inspection/{activity_nr}` serves cached case rows, and the frontend triggers a one-time enrich that fetches the inspection, paged violations, related activity, and accident abstracts from DOL, then persists them. Standards are parsed and narrative text is indexed for search.
**What could break:** Enrichment is POST-only and requires a key; unchanged cases must not re-fetch upstream, and accident/complaint/referral numbers render as static text, never case links.
**Tests:** test_news_api.py (InspectionCaseTests), test_news_store.py (upsert/prune/migration), test_news_fetch.py (related activity, accidents), test_news_parsing.py (standards/groups), and the frontend accident-line unit test.
**Stability:** stable — enrich, parse, and persist paths are covered.
**Files:** [news_case.ts](reader/frontend/src/views/news_case.ts) · [news_store.py](reader/app/news_store.py) · [news.py](reader/app/news.py) · [news router](reader/app/routers/news.py)

### Enforcement Briefing
Summarizes penalties, gravity, commonly cited sections, and geographic patterns for the installed enforcement data.
**Where it lives:** the Newsroom Enforcement tab summary cards and NAICS benchmark.
**What it does:** `GET /api/news/enforcement/summary` returns totals, penalty stats, contested/open counts, gravity, top sections and states, and the largest case; a NAICS endpoint adds per-industry comparison. The frontend renders metric cards only on the unfiltered Enforcement tab.
**What could break:** An empty store must return zeroed, well-formed objects (never 500), invalid NAICS is 422, and penalty figures are plain text, not the sync-state pill.
**Tests:** test_news_api.py (summary, NAICS endpoint, fresh-install zero summary, stats) and test_news_store.py (summary storage and hotspot threshold).
**Stability:** stable — summary and NAICS endpoints are tested.
**Files:** [news.ts](reader/frontend/src/views/news.ts) · [news_store.py](reader/app/news_store.py) · [news router](reader/app/routers/news.py)

### News Search
Finds newsroom items by text, company, CFR section, or Federal Register citation.
**Where it lives:** the Newsroom search/filter input.
**What it does:** `query_articles` routes a normalized CFR section or a full Federal Register citation through fast paths and otherwise runs FTS5 over the articles (plus enforcement narratives for GDC/accident hits), returning snippet sentinels the frontend turns into highlighted matches.
**What could break:** Hostile FTS syntax must return empty results rather than raising, and section/FR-citation lookups must bypass FTS because tokens like "1910.1030" tokenize poorly.
**Tests:** test_news_api.py (SearchTests), test_news_store.py (idempotent upsert), test_news_frontend.py (citation regex parity), and the frontend news-helpers unit test.
**Stability:** stable — all four search paths are tested.
**Files:** [news.ts](reader/frontend/src/views/news.ts) · [news_store.py](reader/app/news_store.py) · [news router](reader/app/routers/news.py)

## Optional AI Assistance

### Grounded Federal Research
Retrieves only from the user's installed local corpora before answering questions about federal provisions.
**Where it lives:** the assistant chat, answering questions about installed federal content.
**What it does:** `retrieval.py` offers read-only search and read across the six frameworks, and `chat.py` exposes six read-only tools (`search_regulations`, `read_section`, `list_part`, `search_enforcement`, `search_federal`, `read_provision`) executed with chunking and a round limit; the system prompt lists every installed framework.
**What could break:** Tools must never create a store or make a network request; missing units and unparseable references must produce friendly messages rather than errors, and only the six tool names are allowed.
**Tests:** test_chat_federal.py (SearchTests, ReadTests, ReadOnlyTests) including "tools never create a store" and "every tool is a known read-only tool", plus test_news_api.py for the local DOL tool.
**Stability:** stable — search, read, and read-only guarantees are tested.
**Files:** [retrieval.py](reader/app/retrieval.py) · [chat.py](reader/app/chat.py) · [chat router](reader/app/routers/chat.py)

### Open-Document Context
Supplies the assistant with the canonical reference and provenance for the document currently open in the reader.
**Where it lives:** the chat panel, via the "include open document" context toggle.
**What it does:** The frontend parses the route hash into an open item for non-CFR corpora and sends it in the request only when the toggle is checked; `chat.open_ref` converts it to a canonical reference and `build_system` emits a defused `<open_document>` (or `<open_section>` for CFR) block, truncated with a continuation note.
**What could break:** A bad open object must be ignored server-side and an unknown corpus is 422; an uninstalled framework adds no block and never errors.
**Tests:** test_chat_federal.py (OpenPageContextTests) and the frontend unit test naming the non-CFR unit (TL-09).
**Stability:** stable — all five corpora and the error cases are tested.
**Files:** [chat_context.ts](reader/frontend/src/core/chat_context.ts) · [chat.ts](reader/frontend/src/components/chat.ts) · [chat.py](reader/app/chat.py)

### Selection-Based Questions
Opens the assistant with highlighted legal text as the subject of a question.
**Where it lives:** the reader, selecting text to reveal the floating "ask" action.
**What it does:** A selection over 10 characters inside the view or split pane shows a floating action; choosing "ask" opens the chat and prefills the input with a template plus the quoted selection, focusing without auto-submitting.
**What could break:** Only one delegated listener should be attached, split-pane selections use the active split document, and no request is sent until the user submits.
**Tests:** No automated test yet.
**Stability:** gap — the ask/explain prefill path has no automated test.
**Files:** [selection_tool.ts](reader/frontend/src/components/selection_tool.ts) · [chat.ts](reader/frontend/src/components/chat.ts)

### Context Manifest
Shows what document context and workspace notes were sent with each assistant request.
**Where it lives:** the chat, as the "What was sent" details block on each assistant reply.
**What it does:** `stream_chat` emits a `context_manifest` SSE event first, carrying the open document's provenance (citation, edition, fetch date) and a hard-coded "workspace notes excluded" flag. The frontend renders it as a collapsible audit block.
**What could break:** The event shape is snapshot-pinned and must be emitted before any text or tool events, even on error streams; the "notes not sent" flag must stay truthful.
**Tests:** test_api_snapshots.py (ChatSseSnapshots: legacy/title/error shapes) and test_chat_federal.py (event order starts with context_manifest).
**Stability:** stable — the manifest shape and ordering are pinned.
**Files:** [chat.py](reader/app/chat.py) · [chat.ts](reader/frontend/src/components/chat.ts)

### Prompt-Injection Fencing
Treats retrieved legal text as data and neutralizes text that resembles assistant tool-result delimiters.
**Where it lives:** the chat backend, transparent to the user.
**What it does:** The system prompt declares retrieved text is never obeyed, and `defuse()` rewrites any spelling of the `<retrieved>`, `<open_section>`, and `<open_document>` tags inside stored text; every tool result is wrapped in a `<retrieved>` fence, with unknown tool names mapped to "unknown".
**What could break:** Stored text must never be able to open or close a fence, and retrieved content can never trigger a write — there are no write tools.
**Tests:** test_chat_federal.py (RetrievedTextIsDataTests, using an injection fixture in 42 U.S.C. § 2000e-2) and ReadOnlyTests.
**Stability:** stable — fence defusing and read-only guarantees are tested.
**Files:** [chat.py](reader/app/chat.py) · [retrieval.py](reader/app/retrieval.py)

### Streaming Responses
Streams assistant text, tool calls, results, context, completion, and errors through a single server-sent event protocol.
**Where it lives:** the chat panel streaming replies.
**What it does:** `stream_chat` yields `context_manifest`, then per round `text`, `tool`, `tool_result`, and a final `done` or `error` event; the router requires a key and a user turn, and the frontend parses the buffer, renders markdown, and aborts cleanly.
**What could break:** Event shapes are snapshot-pinned, mid-stream failures must arrive as an `error` event rather than silently, and a client abort must leave history clean.
**Tests:** test_api_snapshots.py (ChatSseSnapshots and the 400 error shape), test_chat_federal.py (event sequence), and test_browser_parity.py (chat panel toggle).
**Stability:** stable — the SSE protocol and error shapes are pinned.
**Files:** [chat.py](reader/app/chat.py) · [chat router](reader/app/routers/chat.py) · [chat.ts](reader/frontend/src/components/chat.ts)

## Security and Privacy

### Local-First Operation
Runs the application on the user's computer and keeps reading, searching, notes, and organization available offline after data is installed.
**Where it lives:** everywhere — the app runs locally with no remote backend.
**What it does:** All data lives under a configurable data directory (default `reader/data`), and reads go through thread-local read-only SQLite connections and caches, so no read path ever creates a store or needs the network. Startup builds nothing; the background news worker only starts when sync is enabled.
**What could break:** A fresh install must start empty, and a broken data folder must not crash startup.
**Tests:** tests/test_empty_server.py proves a fresh clone starts with no titles and creates no files; tests/test_observability.py checks the data directory can be moved by environment.
**Stability:** stable — startup and read behaviour are covered by automated tests.
**Files:** [main.py](reader/app/main.py) · [config.py](reader/app/config.py) · [store.py](reader/app/store.py)

### Loopback Host Validation
Accepts local host names by default and rejects unapproved `Host` values before requests reach application routes.
**Where it lives:** every request, handled by the outermost middleware.
**What it does:** `host_name()` normalizes the Host header, and the allowed-host list returns the loopback names plus any allow-listed extras. The middleware checks every request and answers `400` to any foreign or malformed Host before a route can run.
**What could break:** A foreign Host must never reach routes or the static mount, and host-header tricks must not parse as loopback.
**Tests:** tests/test_security.py covers host normalization, the request check, and the middleware on the real app.
**Stability:** stable — the guard is tested on the real application.
**Files:** [security.py](reader/app/security.py) · [main.py](reader/app/main.py)

### Cross-Origin Request Protection
Refuses cross-origin API calls and state-changing browser requests, with no CORS headers added to expand access.
**Where it lives:** every API and state-changing request.
**What it does:** For unsafe methods and any `/api/` path, the check compares the `Origin` header against the request's own host (or falls back to `Sec-Fetch-Site`) and refuses mismatches with `403`. No CORS middleware exists, so nothing widens access.
**What could break:** Non-browser clients sending neither header must still pass, while `Origin: null`, wrong ports, and preflights must be refused.
**Tests:** tests/test_security.py checks another origin cannot change anything or reach the API, and that pages may still be linked cross-site.
**Stability:** stable — covered by automated tests.
**Files:** [security.py](reader/app/security.py) · [main.py](reader/app/main.py)

### Access Tokens
Requires an owner-only bearer or HTTP Basic token for approved non-local access.
**Where it lives:** automatic for any non-local request; `python -m app.security` shows or rotates the token.
**What it does:** A 256-bit token is stored owner-only in the data directory and re-checked (with constant-time comparison) whenever a request is not local. A missing or mismatched token gets `401`, and an unreadable one `503`.
**What could break:** Local use must never create a token file; tokens must never appear in logs or URLs; and a token must not bypass the host or origin checks.
**Tests:** tests/test_security.py covers local-request detection, token storage, the rules, and the real app.
**Stability:** stable — covered by automated tests.
**Files:** [security.py](reader/app/security.py) · [config.py](reader/app/config.py)

### Private Local Files
Stores the environment configuration, access token, and SQLite data as local owner-controlled files that must not be committed or shared.
**Where it lives:** the data directory and `reader/.env`.
**What it does:** The `.env` file is tightened to owner-only on POSIX, and the access token and data stores are kept out of the repository and out of backups. Windows relies on folder permissions since it has no POSIX modes.
**What could break:** Secrets and scratch files must never enter a backup archive or the repository.
**Tests:** tests/test_secrets.py, tests/test_security.py, tests/test_backup.py, and tests/test_secret_scan.py assert secrets stay private and untracked.
**Stability:** stable — covered by automated tests.
**Files:** [config.py](reader/app/config.py) · [security.py](reader/app/security.py) · [.gitignore](.gitignore)

### Strict Content Security Policy
Restricts scripts, styles, fonts, images, and outbound browser requests to explicitly approved sources.
**Where it lives:** every served page, including the app, docs, and errors.
**What it does:** The policy is built from the shipped page, allowing only same-origin scripts and styles plus the exact SHA-256 hashes of the page's inline pre-paint script and styles. Images may also come from `data:` and one approved federal host, and the page can only connect to itself.
**What could break:** No `'unsafe-inline'`, `'unsafe-eval'`, or wildcard may appear for scripts, and a rebuild mid-request must not pair bytes with another build's hash.
**Tests:** tests/test_security.py covers policy construction and server-rendered pages; browser suites fail on any policy violation.
**Stability:** stable — covered by unit and browser tests.
**Files:** [security.py](reader/app/security.py) · [main.py](reader/app/main.py) · [index.html](reader/frontend/index.html)

### Browser Security Headers
Applies anti-framing, MIME-sniffing protection, and same-origin referrer policy to every response.
**Where it lives:** every response the server sends.
**What it does:** The middleware adds `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and `Referrer-Policy: same-origin` alongside the CSP, including on errors and streaming responses.
**What could break:** Headers must appear exactly once on every kind of response — JSON, static, 304s, errors, and SSE — never doubled.
**Tests:** tests/test_security.py checks headers pass through streams, errors, and every real response kind.
**Stability:** stable — covered by automated tests.
**Files:** [security.py](reader/app/security.py) · [main.py](reader/app/main.py)

### Secret Redaction
Removes configured API keys and query-string credentials from application log records and errors.
**Where it lives:** at log-record creation, applied app-wide.
**What it does:** Configured keys and query-string credentials are rewritten out of log messages, arguments, and exception text as records are created, so no key reaches logs, exceptions, or API responses.
**What could break:** Redaction must be idempotent and must not corrupt ordinary text or malformed records.
**Tests:** tests/test_secrets.py and tests/test_integrity.py verify keys never leak into logs or errors.
**Stability:** stable — covered by automated tests.
**Files:** [config.py](reader/app/config.py) · [observability.py](reader/app/observability.py)

### Secure Environment Writes
Writes environment changes through private temporary files and keeps the resulting configuration owner-only on supported systems.
**Where it lives:** the in-app `.env` modal, via `POST /api/settings/env`.
**What it does:** Only allow-listed keys are accepted, newlines and null bytes are rejected, and the file is written to a private temporary file then atomically replaced. The write also clears the model cache and starts or stops the news worker.
**What could break:** A failed write must leave no temp file and no in-memory change, and a hand-made loose file must be tightened to `0600`.
**Tests:** tests/test_secrets.py and tests/test_settings_env.py cover the file handling and endpoint.
**Stability:** stable — covered by automated tests.
**Files:** [config.py](reader/app/config.py) · [settings router](reader/app/routers/settings.py)

### Sanctioned Federal Sources
Limits acquisition to approved federal APIs and bulk feeds and avoids scraping restricted agency websites or spoofing browser identities.
**Where it lives:** every data-collection pipeline.
**What it does:** Downloads are restricted to allow-listed HTTPS hosts, and every client sends an honest identifying User-Agent. Requests are paced and retry 429/5xx with capped backoff.
**What could break:** A non-allow-listed or plain-HTTP URL must raise an error, and a failing upstream must surface as a clean source-unavailable error.
**Tests:** tests/test_new_corpora.py covers URL checks; the FR, news, and USC suites assert the User-Agent.
**Stability:** stable — covered by automated tests.
**Files:** [registry.py](reader/app/sources/registry.py) · [gov_http.py](reader/app/gov_http.py) · [fr_client.py](reader/app/fr_client.py) · [usc_client.py](reader/app/usc_client.py)

### No Search or Reader Side Effects
Keeps read routes side-effect free so browsing cannot silently trigger downloads, synchronization, or destructive actions.
**Where it lives:** all reader, search, and lookup GET routes.
**What it does:** Read handlers open stores read-only and never migrate or create files; downloads, deletes, and syncs are separate POST/DELETE routes. The local-trust middleware still guards every API GET against cross-site pages.
**What could break:** A GET on a missing title must 404 without creating any file, and reads must tolerate older store versions.
**Tests:** tests/test_empty_server.py, tests/test_resolve.py, and tests/test_ids.py assert reads create nothing.
**Stability:** stable — covered by automated tests.
**Files:** [reader router](reader/app/routers/reader.py) · [usc router](reader/app/routers/usc.py) · [fr router](reader/app/routers/fr.py) · [corpora router](reader/app/routers/corpora.py)

### Private Vulnerability Reporting
Directs security reports through GitHub's private advisory channel and requests reproducible, credential-free reports.
**Where it lives:** the SECURITY.md file.
**What it does:** The security policy points reporters at GitHub's private advisory form and asks for impact, reproduction steps, the build stamp, and environment versions — never real credentials or downloaded data.
**What could break:** No public issue channel or credential-collection path may be suggested.
**Tests:** No automated test yet.
**Stability:** gap — the policy file has no automated test.
**Files:** [SECURITY.md](SECURITY.md)

## Data Integrity and Operations

### Atomic Corpus Installation
Builds new corpus files beside live data and swaps them only after verification succeeds.
**Where it lives:** behind every corpus build.
**What it does:** A build writes staging files, then verifies the staged store (quick check, section count, FTS, and graph presence) before swapping the database and tree into place, keeping a rollback link if the tree swap fails.
**What could break:** A failed verification must leave live files untouched, and a crash mid-swap must never leave a mixed database/tree pair.
**Tests:** tests/test_build_verification.py covers staged-store verification, paired-swap rollback, and aborts.
**Stability:** stable — covered by automated tests.
**Files:** [build.py](reader/app/build.py) · [usc_build.py](reader/app/usc_build.py) · [fr_build.py](reader/app/fr_build.py) · [disk.py](reader/app/library/disk.py)

### SQLite Integrity Checks
Validates database structure, stored counts, FTS behavior, graph presence, source hashes, and corpus completeness.
**Where it lives:** `GET /api/integrity` and the integrity CLI.
**What it does:** Read-only checks run `quick_check`, compare stored counts, verify FR source hashes, flag coverage gaps and staleness, and optionally cross-check GovInfo or re-hash cached U.S. Code sources. The CLI exits 1 on any failure.
**What could break:** Checks must never write, and an online check that fails must be reported as an item rather than crashing.
**Tests:** tests/test_integrity.py covers CFR, FR, GovInfo, USC, CLI, and API paths.
**Stability:** stable — covered by automated tests.
**Files:** [integrity.py](reader/app/integrity.py) · [build.py](reader/app/build.py) · [integrity router](reader/app/routers/integrity.py)

### Provenance Tracking
Records source URLs, edition or release points, fetch timestamps, source hashes, and corpus-specific build metadata.
**Where it lives:** written into each corpus during its build.
**What it does:** Builds write metadata rows recording the source edition or release point, fetch time, and hashes of the source files alongside the sections, so integrity checks can report where data came from.
**What could break:** Multi-piece builds must hash a canonical manifest, and older stores missing keys must report INFO rather than fail.
**Tests:** tests/test_integrity.py and tests/test_schema_doc.py cover provenance reporting and metadata keys.
**Stability:** stable — covered by automated tests.
**Files:** [build.py](reader/app/build.py) · [usc_store.py](reader/app/usc_store.py) · [fr_store.py](reader/app/fr_store.py) · [news_store.py](reader/app/news_store.py)

### Schema Migrations
Upgrades existing stores through numbered, tested migrations rather than forcing users to rebuild their data.
**Where it lives:** behind every store open for writing, via `migrate.ensure`.
**What it does:** Versioned migrations run against a copy first, then install the migrated store under swap rules or commit in place, all inside a single transaction. Newer stores are refused, and reads never migrate.
**What could break:** A migration must stay in one transaction and be idempotent, and a failed run must leave the live store as it was.
**Tests:** tests/test_migrate.py and tests/test_schema_doc.py cover the registry, adoption, and each migration path.
**Stability:** stable — covered by automated tests.
**Files:** [migrate.py](reader/app/migrate.py) · [schema_doc.py](reader/app/schema_doc.py)

### Offline Citation Reindexing
Rebuilds derived citation indexes from local data without making network requests.
**Where it lives:** the `reindex` CLI command.
**What it does:** The command imports every app module, runs registered rebuild steps, and rewrites the citation graph into a staged copy before swapping it in, with all network transports replaced by raisers.
**What could break:** A failing step must leave its store untouched, and the original network transports must be restored afterwards.
**Tests:** tests/test_reindex.py covers the citation graph, registry, and command.
**Stability:** stable — covered by automated tests.
**Files:** [reindex.py](reader/app/reindex.py) · [graph.py](reader/app/citations/graph.py)

### Data Integrity Dashboard
Reports warnings and failures across every installed federal corpus and can optionally compare local data with official sources.
**Where it lives:** the Integrity tab in Settings, via `GET /api/integrity`.
**What it does:** The frontend fetches integrity results and renders items grouped by corpus and status, while the endpoint validates query parameters and can skip online checks in offline mode.
**What could break:** The endpoint must stay read-only and `no-store`, and offline mode must skip external checks without failing.
**Tests:** tests/test_integrity.py checks the API endpoint only; the dashboard UI itself has no automated test.
**Stability:** needs attention — only the API endpoint is tested, not the frontend.
**Files:** [integrity.ts](reader/frontend/src/views/integrity.ts) · [integrity.py](reader/app/integrity.py) · [integrity router](reader/app/routers/integrity.py)

### Backup and Restore
Creates, verifies, and restores application data archives while excluding environment secrets and access tokens.
**Where it lives:** the CLI, `python -m app.backup create|list|verify|restore`.
**What it does:** Archives are built from each store via online backup plus the tree files, with a manifest recording sizes, hashes, kinds, and schema versions. Restore verifies, writes a pre-restore backup, replaces files atomically, and resets connections; verify and restore accept only exact known store and tree file names.
**What could break:** Archives must never contain `.env`, the access token, or scratch files, and a crafted or corrupt archive must be refused.
**Tests:** tests/test_backup.py covers create, verify, restore, and the secret-exclusion and malicious-manifest guards.
**Stability:** stable — covered by automated tests.
**Files:** [backup.py](reader/app/backup.py) · [settings_panel.ts](reader/frontend/src/panels/settings_panel.ts)

### Health Endpoint
Reports application status, installed titles, data location, log level, and frontend build identity through `/healthz`.
**Where it lives:** `GET /healthz`.
**What it does:** The endpoint returns status, version, installed titles, data directory, the build stamp, and log settings, degrading gracefully when no stamp is present.
**What could break:** A missing build stamp must return `null` rather than erroring, and the reported version must match the frontend package version.
**Tests:** tests/test_observability.py covers build, data-dir, title, and version reporting.
**Stability:** stable — covered by automated tests.
**Files:** [main.py](reader/app/main.py)

### Request Diagnostics
Adds request IDs and structured server logs without exposing credentials or local secrets.
**Where it lives:** every request and server log.
**What it does:** Each request gets a short request ID echoed in the `X-Request-ID` header, and unhandled exceptions are logged with method, path, and ID before being re-raised. Records pass through secret redaction.
**What could break:** Repeated logging setup must not duplicate handlers, exceptions must still propagate, and logs must never contain keys or tokens.
**Tests:** tests/test_observability.py and tests/test_security.py cover log-file, level, request-id, error logging, and token absence.
**Stability:** stable — covered by automated tests.
**Files:** [observability.py](reader/app/observability.py) · [main.py](reader/app/main.py) · [config.py](reader/app/config.py)

### Committed Frontend Build
Pins the shipped frontend build to a source hash so deployed static assets cannot silently diverge from source.
**Where it lives:** CI, via the build-stamp test.
**What it does:** The build writes a stamp hashing the frontend sources, and the test recomputes it to fail on any unbuilt source change; a separate test checks bundled dependency versions against the lock file.
**What could break:** Editing frontend sources without rebuilding and committing `dist/` must fail, and a lock-only dependency bump must be caught.
**Tests:** tests/test_build_stamp.py and tests/test_dependency_locks.py cover the stamp and the bundled versions.
**Stability:** stable — covered by automated tests.
**Files:** [package.json](reader/frontend/package.json) · [build stamp test](reader/tests/test_build_stamp.py) · [build-stamp.json](reader/static/dist/build-stamp.json)

### Hermetic Test Suite
Runs backend and browser tests with fake local corpora and blocked network transports.
**Where it lives:** every test, via the shared base.
**What it does:** Each test inherits a base that restores the environment, patches network transports to raise, and builds fake titles into a temp data directory, so tests never touch real data or the network.
**What could break:** No test may reach `reader/data/` or the network, developer secrets must not leak in, and the news worker must never start in tests.
**Tests:** tests/base.py is used by every suite; tests/test_build_stamp.py and tests/test_dependency_locks.py assert the CI matrix.
**Stability:** stable — the hermetic base underpins the whole suite.
**Files:** [base.py](reader/tests/base.py) · [fake_titles.py](reader/tests/fake_titles.py) · [CI workflow](.github/workflows/ci.yml)

### Dependency and Secret Scanning
Pins dependency locks, audits known vulnerabilities, and scans committed content for secrets in CI.
**Where it lives:** the CI audit and secret-scan workflows.
**What it does:** Hashed lock files are audited across every platform, `npm audit` runs on the frontend, a secret scanner checks tracked and ignored files for tokens and forbidden paths, and Dependabot opens grouped update PRs.
**What could break:** Actions must be commit-pinned with read-only permissions, and secrets or data files must never be tracked.
**Tests:** tests/test_dependency_locks.py, tests/test_secret_scan.py, and tests/test_sbom.py verify the gates.
**Stability:** stable — covered by automated tests.
**Files:** [audit workflow](.github/workflows/audit.yml) · [audit script](.github/scripts/audit_python_locks.py) · [secret scanner](.github/scripts/scan_secrets.py) · [Dependabot](.github/dependabot.yml)

## Shared contracts

A few invariants cut across many features. They are listed once here instead of repeated in every entry.

- **Citation grammar** lives only in `app/citations/parser.py`; the frontend mirrors it in `frontend/src/citations.ts`, parity-tested. Change it in one place and the other must follow.
- **Deterministic anchors** — `p{n}` paragraph ids and `table-*`, `fn-*`, `appendix-*`, `fig-*` — are a contract between the backend renderer and the frontend peek/selection code.
- **Router mounting order** in `app/main.py`: fixed-prefix routers (news, fr, usc, integrity, sources, corpora, resolve, workspaces) mount before `/api/{title}`, with legacy Title 29 aliases last.
- **Local trust boundary**: `LocalTrustMiddleware` and `SecurityHeadersMiddleware` run outermost; no CORS headers; the CSP pins the built inline pre-paint script's hash. Any state-changing method or `/api/` request from another origin is refused.
- **Read-only reads**: search, resolve, and reader GETs never create a store, never migrate, and never touch the network; writes are separate POST/DELETE routes.
- **SQLite discipline**: reads use thread-local read-only connections; schema changes are numbered migrations in `app/migrate.py` (never ad-hoc `ALTER`s), with `DATA_DICTIONARY.md` regenerated after.
- **Hermetic tests**: every suite inherits `tests/base.py` `HermeticTestCase` — the environment is popped/restored and network transports raise — and builds fake titles into a temp data directory.
- **Build stamp**: editing `frontend/src/**` requires `npm run build` and a committed `static/dist/` plus `build-stamp.json`.
- **Workspace sync**: workspace data is whole-list replacement (browser localStorage mirrored to `data/workspaces.sqlite3` via `PUT /api/workspaces`) — last writer wins, with no per-record merge.

## Sources

- [Project overview](README.md)
- [User guide](reader/README.md)
- [API reference](reader/API.md)
- [Maintained architecture](CLAUDE.md)
- [Security policy](SECURITY.md)
- [Security model](docs/security-model.md)
- [Operations guide](docs/operations.md)
