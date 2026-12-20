# FRAMEWORK Features Review — Release Readiness

A release-readiness review of FRAMEWORK, written against the shipped `FEATURES.md`
inventory and direct inspection of the codebase across workspaces, search, cross-framework
navigation, readers, citations, acquisition, newsroom, AI chat, security, operations, and
accessibility. It merges the earlier product review (the four pre-ship priorities, the
"changes since review" milestone, and the inventory change), everything `FEATURES.md` flags
as *needs attention* or *gap*, and concrete defects uncovered by code inspection.

**Verdict:** federal-only scope is right and the research loop is strong, so do **not** add
another corpus or a major screen before release. However, release is blocked by more than
the two workspace sync overwrites originally identified: code inspection confirmed additional
silent data-loss paths (workspace provenance stripping, `(title, id)` collisions across CFR
and U.S.C., `clips.id` constraint crashes, `plaw-add` dropping private laws, `news_store`
pruning cached FR bodies), two security defects (unvalidated pagination/redirect hosts
leaking `GOVINFO_API_KEY`, raw error HTML injection in `news_fr.ts`), and broken
non-CFR parity (AI chat fails completely when zero CFR titles are installed). Fix the
`[blocker]` items below and verify the `[must-verify]` items before shipping.

---

## How to read this

`FEATURES.md` is a product inventory and a test map, not proof the tests pass. This review
uses it as the baseline (108 features: 88 stable, 15 *needs attention*, 5 *gaps*) and
adds code-level confirmation where a finding is a blocker or concrete bug. Findings are marked:

- **[blocker]** — must be fixed before release (data loss, security, or core broken path).
- **[must-verify]** — must be exercised end-to-end before the release claim is made.
- **[ux]** — corrects a claim, label, or non-fatal UI bug; no data is lost.
- **[inventory]** — a change to how `FEATURES.md` itself reports state.

---

## 1. Protect research work — data-loss and integrity blockers

### 1a. Last-writer-wins across tabs *[blocker]*

`PUT /api/workspaces` is whole-list replacement. `workspaces_store.replace()` deletes every
row and re-inserts the body (`reader/app/workspaces_store.py:241-275`), and the frontend
debounces the full local list up on every edit (`projects_store.ts:310-326`). A second tab
that loaded before the first tab's edit will `PUT` a stale list that omits it; the first
tab's work is silently gone. `test_workspaces.py` actually *pins* this as intended
(`test_put_replaces_whole_list`), so the behavior is tested and still wrong.

**Required:** a per-record merge keyed by `id` + `updated_at` (the import path already does
this — `projects.ts:50-54`), plus explicit tombstoning so deleting a workspace isn't
resurrected by the merge. **Acceptance tests:** two tabs each edit a different workspace,
both `PUT`; both edits survive. One tab deletes a workspace the other still has; the delete
wins.

### 1b. Hydration clobber on startup *[blocker]*

`hydrateWorkspaces()` adopts the server copy unconditionally whenever it is non-empty
(`projects_store.ts:330-345`), overwriting `localStorage` without comparing timestamps. A
failed debounced save followed by a restart (or a second tab opening) silently replaces
newer unsynced browser edits with the older server copy. Hydration is also all-or-nothing:
the one-time local → server migration fires only when the server is completely empty.

**Required:** a conflict check before adoption — adopt only what is newer per record, and
keep the local copy when it is newer, mirroring the import merge. **Acceptance tests:** edit
with the server unreachable (failed save), restart with the server reachable; the local edit
survives. Server and local diverge on the same record; the newer wins, never a blind
overwrite.

### 1c. Import/export is untested, uses `>=`, and merges whole records *[blocker by association]*

Export/import (`projects.ts:40-60`, `301-302`) is the user's manual safety net, and it is
the inventory's one *gap* in the Workspaces section. Two real defects sit in it: merge uses
`>=` on `updated_at` strings (`projects.ts:53`), so equal timestamps or clock skew let the
incoming record win; and nested sections/clips are replaced whole-record rather than merged
field-by-field, with no re-deduplication of sections.

**Required:** switch to field/section-level merge without `>=` clobbering, plus an
end-to-end test that exports a workspace with notes, versioned clips, and populated
`tab_groups`, imports it into a fresh profile, and asserts all three survive intact.

### 1d. Stale browser assertion (test rot) *[must-verify]*

`test_milestone3_browser.py:262-266` still asserts clips inside `textarea.proj-note` —
`assertIn("29 C.F.R. § 1910.135(a)", notes)` — but clips have been structured `ClipRecord`
objects rendered by `renderSectionClips()` since the note field stopped carrying them. The
assertion is stale and would fail the moment the browser suite runs with Playwright. It
passes in the current environment only because browser suites skip without Playwright.

**Required:** rewrite the assertion to target `.proj-clip` / `.proj-clip-cite`, then run the
suite with Playwright to confirm the clip path actually round-trips.

### 1e. Server sync strips CFR section provenance fields on reload *[blocker]*

`currentSectionRef()` (`projects_store.ts:209-213`) and `activeSplitSectionRef()`
(`split_pane.ts:214-217`) attach `edition`, `fetched_at`, `source_status`, and `ecfr_url`
to pinned `WorkspaceSectionRef` items. However, the SQLite `sections` schema in
`workspaces_store.py:39-51` has no columns for those four fields, and `_section()`,
`load()`, and `replace()` (`workspaces_store.py:135-160`, `225-231`, `258-264`) drop them
completely. After `pushWorkspaces()` syncs and `hydrateWorkspaces()` reloads from the
server, all pinned sections lose their edition provenance.

**Required:** add a numbered migration + schema columns in `workspaces_store.py` (and
regenerate `DATA_DICTIONARY.md`) so section provenance round-trips through `/api/workspaces`.

### 1f. `(title, id)` key collision across CFR/U.S.C. and global `clips.id` PK cause `500 IntegrityError` *[blocker]*

- **Missing `tier` in section identity:** `sections` declares
  `PRIMARY KEY (workspace_id, title, id)` (`workspaces_store.py:50`), and the frontend keys
  sections solely by `(title, id)` (`secKey`, `projectsWith`, `togglePin`,
  `clipToWorkspace` in `projects_store.ts:153-167`, `253`; `unpin` and `.proj-note` in
  `projects.ts:95-97`, `306-308`, `365`). Because CFR and U.S.C. share title numbers `1..50`
  (e.g., `26 U.S.C. § 1` and `26 C.F.R. § 1`), pinning one makes the other read as pinned,
  toggling unpins the wrong corpus, and having both in one workspace crashes `PUT /api/workspaces`
  with `UNIQUE constraint failed`.
- **Global `clips.id` PK & unhandled `IntegrityError`:** `clips` declares `id TEXT PRIMARY KEY`
  globally across all workspaces (`workspaces_store.py:53`), `replace()` inserts `cleaned`
  without deduplicating workspace `id`s, `(workspace_id, title, id)` keys, or clip `id`s
  (including after `_text(..., 80/240)` truncation), and `replace_workspaces()`
  (`routers/workspaces.py:31-37`) catches only `ValueError`. Importing/duplicating a workspace
  with a matching clip ID triggers HTTP 500, and `pushWorkspaces()` (`projects_store.ts:318-320`)
  swallows the error, silently halting server-side workspace sync.

**Required:** scope `sections` primary key by `(workspace_id, tier, title, id)` (plus
frontend `secKey` and `togglePin`/`clipToWorkspace` matching), scope `clips` PK to
`(workspace_id, id)` or deduplicate/re-key cleanly, and catch/return clean `422` errors
instead of `500`.

### 1g. Un-flushed edit debounce drops notes; clipped OSHA cases are invisible *[blocker]*

- **Debounced edits lost on navigation/export:** `projects.ts:352-373` schedules a single
  shared `state.projEditT` (300 ms) for `.proj-name`, `.proj-desc`, `.proj-tags-input`, and
  `.proj-note` with no `blur`, `hashchange`, or pre-export flush. Navigating to another
  workspace and typing within 300 ms cancels the first workspace's timer (`clearTimeout`),
  and clicking **Export** (`projects.ts:73`, `76-78`) exports pre-edit `loadProjects()`.
- **Clipped cases invisible in Workspace detail:** `clipCaseToWorkspace()`
  (`projects_store.ts:266-288`) writes `workspace.cases[]` (counted on Home in
  `home.ts:719-725`), but `renderProjects()` (`projects.ts:287-340`) never renders
  `p.cases`, leaving clipped OSHA inspections invisible with no open/remove controls.

### 1h. `plaw-add` deletes Private Laws; mid-update cancellation leaves `meta` stale; unlocked `remove()` *[blocker]*

- **Private laws wiped:** Clicking `plaw-add` (`library.ts:1063-1073`) posts
  `{ congresses }` without `types`. `plaw_build()` (`routers/corpora.py:113-116`) defaults
  `req.types or ["public"]`, rebuilding `plaw.sqlite3` with `force=True` and silently
  deleting all previously installed private laws.
- **Stale `meta` on cancel:** Unlike staged `build()`, `update()` in `plaw.py:341-367`,
  `agenda.py:303-324`, and `fr_build.py:316-356` commits chunks directly to the live
  database inside the loop and updates counts/`meta` only after the loop finishes.
  Cancelling a running `plaw-update`, `agenda-update`, or `fr-update` job leaves live rows
  modified while `meta` (`law_count`, `entry_count`, `window_end`, `scope`) stays stale.
- **Unlocked `remove()` routes:** Unlike CFR (`library_remove` and `plan.py:287`), U.S.C.,
  FR, Constitution, Public Laws, and Unified Agenda removal paths in `routers/usc.py:178-183`,
  `routers/corpora.py:55-61`, `124-130`, `178-184`, and `sources/plan.py:289-306` call
  `remove()` without `library.queue.operation_lock()`, racing with concurrent job submission.

### 1i. `news_store` orphans/prunes cached FR bodies, lacks `WRITE_LOCK`, and unsynchronized DOL cache *[blocker]*

- **Cached FR bodies wiped on next sync:** In `get_fr_document()` (`routers/news.py:467-510`),
  when a document is in `fr.sqlite3` (`archived`) without an HTML body and absent from
  `osha_news.sqlite3`, line `469` sets `article = archived["article"]`. After `fetch_fr_body`
  succeeds, line `505` checks `if article is None and fetched.get("doc"):` (`False`), so no
  `articles` row is inserted while line `509` writes `fr_bodies`. On the next sync,
  `news_store.prune()` (`news_store.py:632`) deletes `fr_bodies` rows absent from
  `articles`, silently discarding cached FR preambles.
- **Missing `WRITE_LOCK` on `osha_news.sqlite3`:** `news_store` has no `WRITE_LOCK`, so
  background `news_worker` writes contend directly with `get_fr_document` and
  `enrich_inspection_case` (`routers/news.py:338-354`), neither of which catches
  `sqlite3.Error`.
- **Unsynchronized `_dol_search_cache`:** `live_dol_search()` (`news.py:915-968`) reads,
  iterates (`min(_dol_search_cache, ...)`), and evicts/inserts without a lock across
  concurrent FastAPI worker threads, risking `RuntimeError: dictionary changed size during
  iteration` (HTTP 500) once `DOL_SEARCH_CACHE_MAX` (64) is reached.

---

## 2. Security & operational integrity

### 2a. SSRF & `GOVINFO_API_KEY` leak via unvalidated pagination URLs & redirects *[blocker]*

- `govinfo.fr_package_documents()` (`reader/app/govinfo.py:38-40`, `51-62`, `88-91`) assigns
  `url = page.get("nextPage")` with **no host or scheme check**, and `_get()` merges
  `api_key` into `httpx.URL(url)` on a client created with `follow_redirects=True`. A
  compromised payload or 30x redirect sends `GOVINFO_API_KEY` to an arbitrary host.
- `fr_client.paginate()` (`reader/app/fr_client.py:67-71`, `184-214`) similarly follows
  `page.get("next_page_url")` with `follow_redirects=True` without checking `is_fr_host()`.

**Required:** validate every `nextPage` / `next_page_url` against an allow-listed HTTPS host
before requesting, and disable automatic redirects (or validate redirect `Location` targets).

### 2b. Unescaped error HTML injection in FR Preamble Reader *[blocker]*

`emptyStateHtml()` (`reader/frontend/src/components/ui.ts:71-77`) escapes `title` but
interpolates `body` raw. `loadFrDocument()` (`reader/frontend/src/views/news_fr.ts:98-106`)
passes `err.message` (from server JSON `detail`) straight into `body` without `escapeHtml()`.
CSP `script-src` blocks inline scripts, but HTML/UI spoofing and `img.federalregister.gov`
image injection into `dom.view` succeed.

**Required:** escape `msg` with `escapeHtml(msg)` in `news_fr.ts` (and audit all
`emptyStateHtml` callers).

### 2c. Backup restore ordering & hot-journal snapshot failures *[must-verify]*

- `backup.restore()` (`reader/app/backup.py:274-287`) runs `os.replace(tmp_name, target)`
  **before** unlinking `-wal`/`-shm`/`-journal` sidecars (`L285-286`) and calls
  `store.reset_connections()` only after the loop (`L287`). On Windows, open handles fail
  `os.replace` with `PermissionError`; on POSIX, stale `-wal` frames can be applied to the
  restored DB.
- `_snapshot_sqlite()` (`backup.py:88-93`) opens `?mode=ro` without checking for an
  unrecovered hot `-journal` from a crashed writer, failing with `attempt to write a
  readonly database`.

### 2d. Integrity runner crash on corrupt `xml_z` & dropped staged warning *[must-verify]*

- `check_plaw()` (`reader/app/integrity.py:464-465`) runs `zlib.decompress(r["xml_z"])`
  with no `try/except zlib.error`, crashing `GET /api/integrity` and the CLI with HTTP 500
  instead of reporting a `FAIL` item.
- `check_fr()` (`integrity.py:215-219`) collects `staged` into `items`, then returns only
  `[_item("fr", target, "database", FAIL, ...)]` if `_ro(path)` fails, discarding `staged`.

---

## 3. Cross-framework parity — peer-framework gaps

### 3a. AI Chat completely fails when zero CFR titles are installed *[blocker]*

`toggleChat()` and `launchChatPrompt()` (`chat.ts:21-28`, `93-102`) enable chat whenever
`anyFrameworkInstalled(state.installedFrameworks)` is true (e.g., U.S.C., Constitution,
Public Laws, FR, or Agenda installed without CFR). Yet:

1. `main.js:99-105` skips `refreshModelsConfig()` when `state.noTitles` is `true`.
2. `env_modal.ts:167-168` aborts `refreshModelsConfig()` with `if (state.noTitles) return;`,
   leaving `state.chatConfig.configured === false` even after saving `ANTHROPIC_API_KEY`.
3. `chat.ts:247` posts to `/api/${state.currentTitle}/chat` (defaulting to `29`), and all
   four routes in `routers/chat.py:15-48` depend on `deps.valid_installed_title` (returning
   `404 CFR Title 29 is not installed`).

Additionally, `build_system()`/`_open_provenance()` (`chat.py:479-487`, `528-531`) and
`retrieval._read_cfr()` (`part` branch, `retrieval.py:248-249`) do not catch
`(FileNotFoundError, sqlite3.Error)`; empty user `content` passes `routers/chat.py:29` and
is dropped by `if m.get("content")` (`chat.py:555`); and `submitChat()` (`chat.ts:271-317`)
breaks on `done` without flushing `decoder.decode()` or a trailing SSE chunk lacking `\n\n`.

### 3b. Constitution and U.S.C. clips, pins, Home chips, and linked CFRs assume CFR *[blocker]*

- `clipToWorkspace()` (`projects_store.ts:237-248`) defaults `urri` to
  `reg://federal/cfr/${sec.title}/...` and `cite` to `${sec.title} C.F.R. ...`, while
  `uscSectionRef()` and `constSectionRef()` (`L175-191`) omit `edition` and `fetched_at`.
  Neither `doc_utils.ts:542-550` nor `selection_tool.ts:55-72` passes `urri`, so U.S.C. and
  Constitution clips record bogus CFR URRIs and blank provenance.
- `workspacesCardHtml()` (`home.ts:710-715`) ignores `s.tier` completely: Constitution
  (`title: 0`) chips link to `#/library/0` and U.S.C. (`tier: 'federal-statute'`) chips link
  to CFR routes (`#/title/{t}/...` or `#/library/{t}`). `titlesOf()` (`projects.ts:211-215`)
  mixes U.S.C. title numbers into CFR `Titles ...`.
- `renderUscTitleStart()` (`reader_usc.ts:131`) reads `linked_titles` from `state.corpora`,
  but `normalizeCorporaList()` (`corpora.ts:362-409`) never populates U.S.C. titles into
  `state.corpora`, so `linkedCfr` is always `[]`.

### 3c. Navigation, drawer TOC, Title Switcher, and first-install search break on non-CFR routes *[ux / must-verify]*

- **Title Switcher stuck on non-CFR pages:** `title_switcher.ts:307-313` guards navigation
  with `if (newTitle && newTitle !== state.currentTitle)`, so clicking Title 29 from U.S.C.,
  Constitution, Newsroom, or Home does nothing when `state.currentTitle === 29`.
- **Drawer TOC wiped on toggle:** `registerDrawerPanel('corpus', ...)` (`nav.ts:558`) runs
  `renderCorpusDrawer(state.activeCorpus)` whenever `openPanel()`/`renderPanel('corpus')`
  fires (`nav.ts:272`), overwriting U.S.C., Constitution, and Public Law reader outlines.
- **Pre-paint & `/corpus/cfr/` routing skew:** `index.html:31-32` omits `/usc/`,
  `/constitution`, and `/law/` (causing an initial collapsed-drawer flash vs.
  `isFrameworkRoute` in `nav.ts:79-87`). `handleRoute()` (`router.ts:44`, `107-114`) calls
  `syncNavToRoute(path)` before resolving `/corpus/cfr/...` into `titleMatch`, leaving
  `#panel-corpus` active instead of `#panel-reader`; and in narrow/flyout mode on Home,
  `openPanel('reader')` (`nav.ts:250-261`) navigates to `#/title/...` only for
  `syncNavToRoute` (`nav.ts:327`) to strip `nav-open`.
- **First-install search & removal cache staleness:** `refreshTitles()`
  (`transfer_dock.ts:203-239`) never calls `setSearchEnabled` when non-CFR frameworks
  finish installing on a 0-CFR-title install, and `fetchInstalledUscTitles().catch(...)`
  never catches because `tryGetJSON` returns `[]`. Meanwhile, `usc-remove`, `const-remove`,
  and `plaw-remove` (`library.ts:1003-1019`) fail to refresh `state.installedUscTitles`,
  `state.installedFrameworks`, and Constitution's 60s cache.

---

## 4. Make coverage visible where users draw conclusions & fix search/source bugs *[ux / must-verify]*

Search covers only installed data, facets describe the 100 fetched rows (not global totals),
and Public Law downloads start at the 113th Congress. These are reasonable limits; the risk
is a user reading "nothing found" as "nothing exists."

- `GET /api/search` and `/api/{title}/search` return no "searched scope / edition /
  omissions" signal — nothing distinguishes *not installed*, *outside coverage*, and *no
  match* in the payload the UI renders (`FEATURES.md` "Instant Local Search", "Direct
  Section Lookup").
- The resolver (`resolve.py` → `/api/resolve`) *does* produce the four-way
  `resolved | ambiguous | not_installed | not_found` union, but the search bar never calls
  it — `resolveCitation()` has no caller (`FEATURES.md` "Direct Section Lookup"). Direct
  lookup is exact-match-first search, not a resolved jump, so "not installed" vs "no such
  provision" is never surfaced to the user.

**Additional search & Data Sources bugs confirmed in code:**

- **CFR exact lookup ignores title mismatch & `part` filter:** `store.normalize_id()`
  (`store.py:261-268`) strips *any* leading `<N> CFR` without verifying it equals `title`
  (so searching `"29 CFR 1.1"` returns `40 CFR 1.1` as `exact: True`), and
  `search_single_title()` (`store.py:539-562`) adds the exact match *before* checking
  `part`. Newsroom search (`news_store.py:736-755`) hits the same `normalize_id()` strip and
  queries Title 29 when searching `"40 CFR 261.3"` without an explicit `cfr_title`.
- **U.S.C. search misses en-dash IDs & under-reports `total`:** `usc_store.search_title()`
  (`usc_store.py:254-298`) queries only `WHERE id = ?` (missing the en-dash `OR id = ?`
  check in `get_section()` at `L210-215`), strips any `^\d+ U.S.C.` prefix, and counts
  only `sections_fts` in `total` (ignoring `exact` and `notes_fts` hits).
- **Topbar dropdown stays open & drops `dol_mode`:** `search_bar.ts:84-93`, `177-189`
  closes the dropdown only on `.sd-cmd` clicks (not regular `<a class="sd-item">` or
  `.sd-dol-hint` links), and `.sd-dol-hint`'s `href` omits `&dol_mode=${mode}` that
  pressing `Enter` appends (`L160-162`).
- **Data Sources filter sort mismatch, empty `"installed"` fallback & stale UI flags:**
  `sources/plan.py:54-66`, `150` compares unsorted `fr_want["filters"]` against sorted
  `fr.sqlite3` `meta["filters"]`, triggering unnecessary FR rebuilds; when 0 CFR titles are
  installed, `cfr_titles: "installed"` produces `titles: []`, which `fr_build.build`
  (`fr_build.py:255`) expands via `titles or default_titles()` to `[0]` (all documents);
  empty `congresses: []` crashes `plaw.resolve_scope` (`plaw.py:191-193`); and
  `data_sources.ts:335-338`, `500-501` leaves `ds.removeUnselected` armed after `Back` /
  `Discard` and never clears `ds.templateName` on manual edits.

**Required before release:** show searched scope and edition in the reader and search
results; wire the resolver into the search bar so not-installed and outside-coverage are
distinguished from no-match, and offer an official-source link for material outside local
coverage rather than expanding archives; fix the title-prefix, `part`, en-dash, dropdown,
and Data Sources filter bugs above.

---

## 5. Verify the offline promise end to end *[must-verify]*

The inventory describes offline reading but three concrete paths break it:

- **Figures** map to Federal Register image URLs (`image_urls()` →
  `img.federalregister.gov`, `FEATURES.md` "Figure Lightbox"), and the CSP allows only that
  host — so figures are remote by design and blank offline.
- **Preambles** are served from cache/archive *or a fresh fetch* (`FEATURES.md` "Federal
  Register Preamble Reader", `news_fr.ts`); opening an uncached preamble triggers a network
  fetch, so not all reading is offline.
- **"Update everything"** overpromises: `update_all()` queues only outdated installed **CFR**
  titles (`FEATURES.md` "Update Everything"); there is no single route that refreshes every
  framework. The name implies coverage it does not have. *[ux]* (Note: in `library.ts:1051-1062`,
  the Library button chains CFR + U.S.C. `update-all`, still omitting Constitution, Public
  Laws, FR, and Agenda.)

**Required before release:** a network-blocked browser test after installation that
exercises figures and preambles; clearly mark what is not cached; rename the action
*Update installed CFR titles* (or *CFR & U.S. Code*) unless it actually covers all
collections.

---

## 6. Core workflow without a mouse, reader/citation bugs & print *[must-verify / ux]*

Keyboard shortcuts, focus handling, and motion preferences exist and are documented, but the
cite/clip loop is hover-driven, print is unverified and incomplete, and several reader/UI
paths have verified defects:

- **Hover-driven cite/clip:** Citation peeks and the Cite/Clip pill are hover-driven
  (`peek.ts`, `doc_utils.ts`, `FEATURES.md` "Citation Peeks", "Copy Citation") — no keyboard
  path is documented or tested.
- **Dead cross-unit `xref-local` clicks & peeks:** `reader.ts:90-95` and
  `split_pane.ts:734-739` call `preventDefault()` on `a.xref-local[data-local-para]` and
  search only the active DOM, failing silently in Units mode when the target paragraph lives
  in another unit; `renderLocalParaPeek()` (`peek.ts:77-80`) returns `null` across units.
- **Local U.S.C. ledger & peek mismatch:** `collectOutgoingRefs()`
  (`refs_popovers.ts:115-145`, `175-176`) rewrites `/usc/{t}/{s}` to `#/usc/...` while
  keeping `external: el.getAttribute('target') === '_blank'`, opening in-app U.S.C. links in
  a new browser tab; `renderUscPeek()` (`peek.ts:220-234`) parses only Cornell LII URLs,
  mislabeling local `/usc/` links.
- **`/api/resolve` omits FR document route:** `routers/resolve.py:107-115` returns
  `"route": ids.to_route(ref)` (`None` for FR page citations) instead of using the matched
  document route computed by `resolve.report()` (`resolve.py:64-66`).
- **Split pane & tab-group defects:** `swapSplitWithMain()` (`split_pane.ts:221-235`) drops
  U.S.C./Constitution/PLaw main views; `openSplitPane()` (`L440-442`) fails to clear
  `activeSplitDoc` before `openSplitPart()`, leaking stale Cite/Clip tools onto Full Part
  split views; `restoreTabGroup()` (`reader_tabs.ts:334-357`) leaves the user stranded on
  Home/Workspaces when `mainTabs` is `[]` (e.g., groups saved from Home's Side-by-side).
- **Async UI races & shared selectors:** `refreshLibrary()` (`library.ts:237-244`) lacks
  `state.routeSeq`/`.lib` guards; `loadIntegrity()` (`integrity.ts:78-88`) lacks an
  `AbortSignal`/sequence guard; `cfr_resolver.ts:364-370`, `451-455` keys `activePageCtx` on
  `.resolver-card`, colliding with `renderCorpusStaging()` (`title_switcher.ts:367`).
- **Dock phase freeze, popover & almanac glitches:** `updateDock()`
  (`transfer_dock.ts:142-156`) never updates `.dock-phase-text` in its fast patch branch
  when `dock.key` stays `-1|true` across non-CFR phases; `.news-pop-foot`
  (`news_activity.ts:124`) lacks `data-pop-nav` so `#news-pop` stays open after clicking
  "See all in News"; `findParagraphElement()` (`doc_utils.ts:107-112`) fails to reset `ti`
  on sibling `lvl > 1` paragraphs; `ref_almanac.ts:189-206` stays on an empty `all` tab
  when `webTotal === 0 && ibrTotal > 0`.
- **Focus & ARIA defects:**
  - `updatePinButton()` (`pin_pop.ts:29-36`) replaces `#btn-pin` via `outerHTML` while
    `#pin-pop` is open, detaching `returnFocus` and resetting `aria-expanded="false"`.
  - `positionCarousel()` (`part_toc.ts:361-386`) leaves off-screen `aria-hidden="true"` slide
    links keyboard-focusable and fails to remove `aria-hidden="true"` when switching into
    compact or filtered view.
  - `.rail-pop` (`rail.ts:59`, `07_reader.css:343-356`) becomes `pointer-events: auto` while
    keeping `aria-hidden="true"`.
- **Print CSS gaps (`[must-verify]`):** Print output has no automated test (`FEATURES.md`
  "Print-Friendly Output" — *gap*). `@media print` (`09_responsive.css:89-98`) omits
  `.usc-note-card`, `.reg-callout`, `.reg-footnotes`, `.reg-table th`, sticky `thead th`,
  and `.plaw-sec-head` (leaving dark-theme `--card`/`--field`/`--fg-2`/`--fg-3` tokens),
  and leaves `.table-wrap`'s `overflow: auto; max-height: min(72vh, 680px)`
  (`07_reader.css:259-275`) active, clipping tall tables.

**Required before release:** verify search → follow citation → clip → return to the same
spot using only the keyboard, confirm visible focus and readable output at zoom, fix the
reader/focus/ARIA defects above, and fix/verify `@media print` for U.S.C., notes, callouts,
and tables. WCAG 2.2 is a reasonable baseline.

---

## 7. What the inventory already flags (the 15 *needs attention* + 5 *gaps*)

The priorities and verified bugs above sit on top of these. Grouped by where they bite:

**Workspaces & Notes** — the weakest area (2 stable of 7; 4 *needs attention*, 1 *gap*):
- *Clause Clipping* — stale browser assertion (§1d) and no unit test for `clipToWorkspace`.
- *Workspace Notes* — debounced editing and tag limits untested (plus §1g flush loss).
- *Saved Tab Groups* — server round-trip of a populated group exercised only as `[]` (plus §6 empty-`mainTabs` restore).
- *Local Workspace Persistence* — sync/hydration/debounce paths untested (this *is* §1a/1b/1e/1f).
- *Workspace Import and Export* — **gap**, no test (§1c).

**Search & Research** (3 *needs attention*): *Direct Section Lookup* (resolver unwired),
*Search Facets and Views* (facet/render logic untested), *Command Search* (command
build/dispatch untested).

**Navigation** (3 *needs attention*, 1 *gap*): *CFR Drill-Down Contents* (fold/filter
untested), *Reading Rail* (hover preview/observer teardown untested), *Previous/Next*
(stepping behavior untested), *Flat CFR Contents* — **gap**.

**Reading Experience** (2 *needs attention*, 1 *gap*): *Motion Preferences*
(browser-only), *Figure Lightbox* (open/invert untested — ties into §5), *Print-Friendly
Output* — **gap** (ties into §6).

**Citations** (1 *needs attention*): *References and Authorities Almanac* (UI rendering
untested).

**Updates** (1 *needs attention*): *Resumable Federal Builds* (Agenda resume untested).

**Data Integrity** (1 *needs attention*): *Data Integrity Dashboard* (API tested, UI not).

**AI Assistance** (1 *gap*): *Selection-Based Questions* (ask/explain prefill untested).

**Security** (1 *gap*): *Private Vulnerability Reporting* — the SECURITY.md policy has no
automated test. See §10 on why a *gap* here is not the same severity as a *gap* in a data
path.

---

## 8. Additional product & doc findings

1. **The assistant never sees workspace notes.** `chat.py` emits a `context_manifest` with a
   hard-coded `"workspace notes excluded"` flag (`FEATURES.md` "Context Manifest", marked
   *stable* because the flag is truthful). The truthful flag masks a real product gap: the
   thing workspaces are for — the user's notes — is invisible to the assistant. This is the
   same seam the "changes since review" milestone points at: workspaces capture what the
   user cares about, but nothing downstream consumes it.
2. **"Changes since last review" is feasible but needs a new snapshot, not just a diff.**
   Pinned *sections* store metadata (`edition`, `fetched_at`, `source_status`, `ecfr_url`,
   currently stripped on server sync per §1e) but **not their text** — only *clips* snapshot
   text (`ClipRecord.excerpt` + `edition`). The CFR store keeps only the current edition, so
   after an update the prior text is gone. A "what changed since I pinned this" view
   therefore requires pinning-time text snapshots (the clip pattern proves the approach) and
   a diff against the current store, keyed to the eCFR timeline's cross-reference-only vs.
   content-change distinction.
3. **Two minor doc/code skews worth reconciling** (not bugs): `FEATURES.md` says the
   workspace server sync debounce is 300 ms but `scheduleWorkspaceSync` uses 400 ms
   (`projects_store.ts:323`); the note autosave is the 300 ms one. And the "Update
   everything" label (see §5) is the clearest case of the inventory calling a thing *stable*
   while its prose describes a narrower behavior.

---

## 9. The feature to add next — "Changes since last review"

Put "Changes since last review" inside each workspace, starting with pinned CFR sections.
After an update, show which pinned provisions changed, let the user compare prior and
current text, and distinguish an actual text change from a related filing or future
amendment.

- The eCFR timeline is the right benchmark: it separates cross-reference-only entries from
  content changes and supports date-to-date comparisons.
- Data-model prerequisite: pin-time text snapshots for sections (see §8.2) — clips already
  prove the versioning pattern, but pinned sections must start carrying their text (and
  server storage must stop stripping section provenance per §1e).
- This is the concrete reason to come back: *"I pinned these provisions for a project. What
  changed since I last reviewed them?"* It connects the Newsroom/Regulatory Wire activity
  surfaces to the workspaces that capture what matters — a connection the current workflow
  does not make.

---

## 10. Change the inventory itself *[inventory]*

`FEATURES.md` currently competes two different things on one scale: a record can be *stable*
because its storage round-trip is tested while a sibling entry documents a silent-overwrite
risk in the same workflow; and the private vulnerability-reporting policy is marked a *gap*
only because it has no automated test. Those are not the same severity.

1. **Add a release-blocker field** to each entry, independent of the stability verdict, so a
   "silent data loss" or security finding is never hidden inside a *stable* label.
2. **Add an end-to-end acceptance check** per core workflow (research loop, workspace sync,
   offline read, keyboard clip loop), so *stable* means "the workflow was exercised end to
   end", not "a component round-trips".
3. **Split "test coverage" from "release severity"** as the review asks; keep the test map,
   but let a *gap* in a data path outrank a *gap* in a prose policy.

---

## Release acceptance checklist

- [ ] `PUT /api/workspaces` merges per record (`id` + `updated_at`) with explicit deletes —
      two-tab edits survive, deletes win (§1a).
- [ ] `hydrateWorkspaces` never overwrites newer local data with older server data —
      failed-save-then-restart keeps the local edit (§1b).
- [ ] Export → import merges field-by-field without `>=` clobber and round-trips notes,
      versioned clips, and populated tab groups into a fresh profile (automated test, §1c).
- [ ] `test_milestone3_browser.py` clip assertion rewritten to the structured clip markup and
      run with Playwright (§1d).
- [ ] `workspaces_store.py` persists section `edition`, `fetched_at`, `source_status`, and
      `ecfr_url`; keys `sections` by `tier` as well as `(workspace_id, title, id)`; and
      avoids global `clips.id` PK / unhandled `IntegrityError` 500s (§1e, §1f).
- [ ] `projects.ts` flushes debounced edits on blur/route-change/export and renders clipped
      `cases` (§1g).
- [ ] `plaw-add` preserves `types` (private laws); `plaw`/`agenda`/`fr_build` `update()`
      leaves `meta` consistent on cancel; non-CFR `remove()` routes hold
      `library.queue.operation_lock()` (§1h).
- [ ] `get_fr_document()` ensures archived FR bodies are not pruned by `news_store.prune()`,
      `news_store` uses a write lock, and `live_dol_search` synchronizes `_dol_search_cache`
      (§1i).
- [ ] `govinfo.py` and `fr_client.py` validate `nextPage` / `next_page_url` hosts and do not
      forward secrets on redirects; `news_fr.ts` escapes `err.message` (§2a, §2b).
- [ ] `backup.restore()` resets connections and removes WAL/journal sidecars safely before
      replacing DB files; `check_plaw()` handles corrupt `xml_z` without crashing (§2c, §2d).
- [ ] AI Chat works end-to-end when zero CFR titles are installed, handles missing/corrupt
      CFR DBs cleanly, and flushes trailing SSE chunks (§3a).
- [ ] Constitution and U.S.C. clips/pins/Home chips use their own URRI/tier/routes; Title
      Switcher, Corpus drawer, pre-paint script, non-CFR first-install search, and removal
      cache invalidation work cleanly across peer frameworks (§3b, §3c).
- [ ] Search results and the reader show searched scope, edition, and not-installed vs.
      no-match; resolver wired into the search bar; title-prefix, `part`, en-dash, topbar
      dropdown, and Data Sources filter/state bugs fixed (§4).
- [ ] Network-blocked browser test after install: figures and preambles verified or clearly
      marked uncached; "Update everything" renamed to match what it updates (§5).
- [ ] Keyboard-only pass: search → cite → clip → return, with visible focus and readable
      zoom; cross-unit `xref-local`, local `/usc/` peek/ledger, `/api/resolve` FR route,
      split swap/part tools, empty-`mainTabs` restore, dock phase text, carousel/pin/rail
      ARIA, and `@media print` for U.S.C./notes/tables fixed and verified (§6).
- [ ] `FEATURES.md` gains the release-blocker field and per-workflow acceptance checks (§10).

---

## What I verified vs. took on trust

**Verified directly in code:**
- Workspaces & sync (`workspaces_store.py:25-280`, `routers/workspaces.py:1-43`,
  `projects_store.ts:140-345`, `projects.ts:70-389`, `pin_pop.ts:20-195`,
  `reader_tabs.ts:320-365`, `selection_tool.ts:50-80`, `test_milestone3_browser.py:262-266`).
- Security & operational paths (`govinfo.py:1-111`, `fr_client.py:60-230`,
  `news_fr.ts:70-107`, `ui.ts:60-95`, `backup.py:75-300`, `integrity.py:205-485`,
  `news.py:905-980`, `routers/news.py:325-518`, `news_store.py:225-250`, `605-775`).
- Chat & retrieval (`routers/chat.py:1-48`, `chat.py:470-575`, `retrieval.py:230-280`,
  `chat.ts:1-330`, `env_modal.ts:150-190`, `main.js:80-120`).
- Search, resolution, readers, citations, navigation, library, data sources, & CSS
  (`store.py:255-575`, `usc_store.py:170-305`, `search_bar.ts:75-195`,
  `resolve.py:45-80`, `routers/resolve.py:95-125`, `title_switcher.ts:295-380`,
  `nav.ts:75-345`, `545-575`, `index.html:15-45`, `router.ts:35-175`,
  `split_pane.ts:25-45`, `200-240`, `430-525`, `725-750`, `cfr_resolver.ts:355-456`,
  `refs_popovers.ts:110-185`, `peek.ts:70-245`, `reader.ts:80-110`,
  `part_toc.ts:355-395`, `doc_utils.ts:90-125`, `535-556`, `ref_almanac.ts:180-215`,
  `library.ts:230-260`, `970-1085`, `transfer_dock.ts:60-242`, `plaw.py:185-205`,
  `335-375`, `agenda.py:295-330`, `fr_build.py:90-265`, `310-365`,
  `sources/plan.py:50-310`, `data_sources.ts:330-385`, `495-560`,
  `routers/usc.py:170-190`, `routers/corpora.py:45-184`, `corpora.ts:360-420`,
  `reader_usc.ts:120-145`, `integrity.ts:70-89`, `news_activity.ts:115-165`,
  `home.ts:695-735`, `rail.ts:50-70`, `07_reader.css:235-360`, `09_responsive.css:80-98`).

**Taken from `FEATURES.md` (already code-referenced there):**
- Figure URL mapping (`image_urls()` → `img.federalregister.gov`), 113th-Congress Public Law
  floor, and the 15/5 *needs-attention*/*gap* split.

**Test runs observed:**
- Non-browser backend tests (`pytest tests -q` ignoring the 3 browser suites): `716 passed,
  558 subtests`. Frontend unit tests (`npm test`): `27 passed`. Playwright browser suites
  were not run in this pass.
