# FRAMEWORK Features Review — Release Readiness

A comprehensive release-readiness review of FRAMEWORK, written against the shipped
`FEATURES.md` inventory and deep code inspection across the entire backend, frontend,
stylesheets, test suites, and CI scripts. It merges the earlier product review (the four
pre-ship priorities, the "changes since review" milestone, and the inventory change),
everything `FEATURES.md` flags as *needs attention* or *gap*, and every concrete defect
uncovered across two full code-audit passes.

**Verdict:** federal-only scope is right and the core architecture is strong — do **not**
add another corpus or a major screen before release. However, release is blocked by
concrete defects across five areas: (1) workspace and corpus data-loss/corruption paths,
(2) security and sanitization vulnerabilities (cross-scheme CSRF bypass, unvalidated
redirect/pagination hosts leaking `GOVINFO_API_KEY`, raw HTML error injection, `<embed>`
truncation, ZIP bomb header trust), (3) ingestion/SQLite concurrency bugs (USLM
`<reorganizationPlan>` stripping, duplicate U.S.C. ID tree desync, UI resumable builds
defeated by `force=True`, SQLite swap/connection races), (4) broken non-CFR parity (AI
chat failing with 0 CFR titles, appendix title mis-formatting, U.S.C. uppercase citation
truncation), and (5) mobile layout/a11y/print defects and stale Playwright assertions. Fix
all `[blocker]` items and verify all `[must-verify]` items before shipping.

---

## How to read this

`FEATURES.md` is a product inventory and a test map, not proof the tests pass. This review
uses it as the baseline (108 features: 88 stable, 15 *needs attention*, 5 *gaps*) and
adds code-level confirmation for every finding below. Findings are marked:

- **[blocker]** — must be fixed before release (data loss, corruption, security, or core broken path).
- **[must-verify]** — must be exercised end-to-end before the release claim is made.
- **[ux]** — corrects a claim, label, or non-fatal UI bug; no data is lost.
- **[inventory]** — a change to how `FEATURES.md` itself reports state.

---

## 1. Protect research work — workspace & user-data blockers

### 1a. Last-writer-wins across tabs *[blocker]*

`PUT /api/workspaces` is whole-list replacement. `workspaces_store.replace()` deletes every
row and re-inserts the body (`reader/app/workspaces_store.py:241-275`), and the frontend
debounces the full local list up on every edit (`projects_store.ts:310-326`). A second tab
that loaded before the first tab's edit will `PUT` a stale list that omits it; the first
tab's work is silently gone. `test_workspaces.py` actually *pins* this as intended
(`test_put_replaces_whole_list`), so the behavior is tested and still wrong.

**Required:** a per-record merge keyed by `id` + `updated_at`, plus explicit tombstoning
so deleting a workspace isn't resurrected by the merge. **Acceptance tests:** two tabs each
edit a different workspace, both `PUT`; both edits survive. One tab deletes a workspace the
other still has; the delete wins.

### 1b. Hydration clobber on startup *[blocker]*

`hydrateWorkspaces()` adopts the server copy unconditionally whenever it is non-empty
(`projects_store.ts:330-345`), overwriting `localStorage` without comparing timestamps. A
failed debounced save followed by a restart (or a second tab opening) silently replaces
newer unsynced browser edits with the older server copy. Hydration is also all-or-nothing:
the one-time local → server migration fires only when the server is completely empty.

**Required:** a conflict check before adoption — adopt only what is newer per record, and
keep the local copy when it is newer. **Acceptance tests:** edit with the server
unreachable (failed save), restart with the server reachable; the local edit survives.
Server and local diverge on the same record; the newer wins, never a blind overwrite.

### 1c. Import/export is untested, uses `>=`, and merges whole records *[blocker by association]*

Export/import (`projects.ts:40-60`, `301-302`) is the user's manual safety net and the
inventory's one *gap* in the Workspaces section. Two real defects sit in it: merge uses
`>=` on `updated_at` strings (`projects.ts:53`), so equal timestamps or clock skew let the
incoming record win; and nested sections/clips are replaced whole-record rather than merged
field-by-field, with no re-deduplication of sections.

**Required:** field/section-level merge without `>=` clobbering, plus an end-to-end test
that exports a workspace with notes, versioned clips, and populated `tab_groups`, imports
it into a fresh profile, and asserts all three survive intact.

### 1d. Stale Playwright assertions & cross-test `workspaces.sqlite3` leakage *[must-verify]*

Three browser-test defects currently hide because Playwright suites skip without Chromium:

- **Stale clip assertion:** `test_milestone3_browser.py:262-266` asserts clips inside
  `textarea.proj-note` (`assertIn("29 C.F.R. § 1910.135(a)", notes)`), but clips are
  structured `ClipRecord` objects rendered by `renderSectionClips()` (`.proj-clip` /
  `.proj-clip-cite`), no longer written to `textarea.proj-note`.
- **Stale chat-disabled assertion:** `test_browser_parity.py:572`
  (`test_home_and_search_without_a_cfr_title`) asserts `#chat-toggle` is disabled when U.S.C.
  and FR are installed without CFR, but `setReaderEnabled(false)` (`title_switcher.ts:51-53`)
  now sets `dom.chatToggle.disabled = !anyFrameworkInstalled(state.installedFrameworks)`
  (`false`).
- **Shared `workspaces.sqlite3` / `sources.json` test pollution:** Both
  `test_browser_parity.py` (`DarkDesktopScreens.test_overview` at `L1165-1170`) and
  `test_milestone3_browser.py` share one `DATA_DIR` across tests without deleting
  `workspaces.sqlite3` between tests. Workspaces synced by earlier `BehaviorTests` hydrate
  into `DarkDesktopScreens.test_overview` (breaking `overview-dark-desktop.png` baselines
  non-deterministically) and leak into `test_constitution_library_tab_reader_and_home`.
  `test_milestone3_browser.py:344` also deletes `/api/sources/selection` inline instead of
  via `addCleanup`.

**Required:** fix both assertions, reset `workspaces.sqlite3` and `sources` in `tearDown` /
`addCleanup`, and run all three Playwright suites with `REQUIRE_BROWSER=1`.

### 1e. Server sync strips CFR section provenance fields on reload *[blocker]*

`currentSectionRef()` (`projects_store.ts:209-213`) and `activeSplitSectionRef()`
(`split_pane.ts:214-217`) attach `edition`, `fetched_at`, `source_status`, and `ecfr_url`
to pinned `WorkspaceSectionRef` items. However, the SQLite `sections` table in
`workspaces_store.py:39-51` has no columns for those four fields, and `_section()`,
`load()`, and `replace()` (`workspaces_store.py:135-160`, `225-231`, `258-264`) drop them.
After `pushWorkspaces()` syncs and `hydrateWorkspaces()` reloads from the server, every
pinned section loses its edition provenance.

**Required:** numbered migration + schema columns in `workspaces_store.py` (and regenerate
`DATA_DICTIONARY.md`) so section provenance round-trips through `/api/workspaces`.

### 1f. `(title, id)` key collision across CFR/U.S.C. and global `clips.id` PK cause `500 IntegrityError` *[blocker]*

- **Missing `tier` in section identity:** `sections` declares
  `PRIMARY KEY (workspace_id, title, id)` (`workspaces_store.py:50`), and the frontend keys
  sections solely by `(title, id)` (`secKey`, `projectsWith`, `togglePin`,
  `clipToWorkspace` in `projects_store.ts:153-167`, `253`; `unpin` and `.proj-note` in
  `projects.ts:95-97`, `306-308`, `365`). Because CFR and U.S.C. share title numbers `1..50`
  (e.g., `26 U.S.C. § 1` and `26 C.F.R. § 1`), pinning one makes the other read as pinned,
  toggling unpins the wrong corpus, and having both in one workspace crashes
  `PUT /api/workspaces` with `UNIQUE constraint failed`.
- **Global `clips.id` PK & unhandled `IntegrityError`:** `clips` declares `id TEXT PRIMARY KEY`
  globally across all workspaces (`workspaces_store.py:53`), `replace()` inserts `cleaned`
  without deduplicating workspace `id`s, section keys, or clip `id`s (including after
  `_text(..., 80/240)` truncation), and `replace_workspaces()`
  (`routers/workspaces.py:31-37`) catches only `ValueError`. Importing/duplicating a workspace
  with a matching clip ID triggers HTTP 500, and `pushWorkspaces()` (`projects_store.ts:318-320`)
  swallows the error, silently halting server-side persistence.

**Required:** scope `sections` PK by `(workspace_id, tier, title, id)` (and frontend
matching), scope `clips` PK to `(workspace_id, id)` or deduplicate/re-key cleanly, and
return `422` on invalid payloads instead of `500`.

### 1g. Un-flushed edit debounce drops notes; clipped OSHA cases are invisible *[blocker]*

- **Debounced edits lost on navigation/export:** `projects.ts:352-373` schedules a single
  shared `state.projEditT` (300 ms) for `.proj-name`, `.proj-desc`, `.proj-tags-input`, and
  `.proj-note` with no `blur`, `hashchange`, or pre-export flush. Navigating to another
  workspace and typing within 300 ms cancels the first workspace's timer, and clicking
  **Export** (`projects.ts:73`, `76-78`) exports pre-edit `loadProjects()`.
- **Clipped cases invisible in Workspace detail:** `clipCaseToWorkspace()`
  (`projects_store.ts:266-288`) writes `workspace.cases[]` (counted on Home in
  `home.ts:719-725`), but `renderProjects()` (`projects.ts:287-340`) never renders
  `p.cases`, leaving clipped OSHA inspections invisible with no open/remove controls.

---

## 2. Security, sanitization & CI hardening

### 2a. Cross-scheme (`http` ↔ `https`) CSRF guard bypass in `security.py` *[blocker]*

In `reader/app/security.py:293-303` (`check_request`), the `Sec-Fetch-Site` check sits
inside an `else:` branch (`L299-302`), so whenever an `Origin` header is present,
`Sec-Fetch-Site: cross-site` is completely ignored. Meanwhile `same_origin()` (`L131-149`)
intentionally ignores scheme (`http` vs `https`) by stripping `:80`/`:443` in
`_authority()` to support TLS reverse proxies. If FRAMEWORK runs behind HTTPS on port 443
(or locally between `http://localhost` and `https://localhost`), a cross-scheme POST sends
`Origin: http://<host>` + `Sec-Fetch-Site: cross-site` and passes `check_request()` —
allowing cross-site form POSTs against body-less state-changing routes
(`/api/library/jobs/clear`, `/api/library/update-all`, `/api/library/reload`,
`/api/library/storage/prune`, `/api/fr/update`, `/api/news/refresh`, `/api/usc/update-all`).

**Required:** always enforce `Sec-Fetch-Site` when present (not only when `Origin` is
absent).

### 2b. SSRF & secret leak via unvalidated pagination URLs & `follow_redirects=True` *[blocker]*

- `govinfo.fr_package_documents()` (`reader/app/govinfo.py:38-40`, `51-62`, `88-91`)
  assigns `url = page.get("nextPage")` with **no host or scheme check**, and `_get()` merges
  `api_key` into `httpx.URL(url)` on a client created with `follow_redirects=True`. A
  spoofed `nextPage` or 30x redirect sends `GOVINFO_API_KEY` to an arbitrary host.
- `fr_client.paginate()` (`reader/app/fr_client.py:67-71`, `184-214`) similarly follows
  `page.get("next_page_url")` with `follow_redirects=True` without checking `is_fr_host()`.
- `gov_http.client()` (`reader/app/gov_http.py:51-60`) and `usc_client.client()`
  (`reader/app/usc_client.py:72-77`, `158-166`) validate only the initial URL while setting
  `follow_redirects=True`, allowing a 30x redirect to bypass `ALLOWED_HOSTS` / `BASE`
  (including redirecting to `http://127.0.0.1:...`).
- In `gov_http._retry_after()` (`gov_http.py:72-89`), numeric `Retry-After` values are
  returned unclamped (`float(v)` at `L77`). A negative header (e.g. `Retry-After: -5`) or
  `NaN` crashes `time.sleep()` (`L111`, `L159`) with unhandled `ValueError`.

**Required:** validate every pagination URL and redirect target against allow-listed HTTPS
hosts (disable blind `follow_redirects=True`), and clamp numeric `Retry-After` to `>= 0.0`
(rejecting `NaN`/`inf`).

### 2c. Unescaped error HTML injection in FR Preamble Reader *[blocker]*

`emptyStateHtml()` (`reader/frontend/src/components/ui.ts:71-77`) escapes `title` but
interpolates `body` raw. `loadFrDocument()` (`reader/frontend/src/views/news_fr.ts:98-106`)
passes `err.message` (from server JSON `detail`) straight into `body` without `escapeHtml()`.
CSP `script-src` blocks inline scripts, but HTML/UI spoofing and `img.federalregister.gov`
image injection into `dom.view` succeed.

**Required:** escape `msg` with `escapeHtml(msg)` in `news_fr.ts`.

### 2d. `FrSanitizer` truncates documents on `<embed>` and 500s on malformed `href`s *[blocker]*

In `reader/app/fr_client.py:245`, `256-295` (`FrSanitizer`, `sanitize_fr_html`):

- `"embed"` is in `_DROP_CONTENT_TAGS`, so `handle_starttag()` increments `_drop_depth += 1`
  (`L258-260`). Because `<embed>` is an HTML5 void element with no closing `</embed>`,
  `_drop_depth` never returns to 0 and the entire remainder of the Federal Register preamble
  is silently dropped.
- `handle_starttag()` calls `urlparse(val)` (`L273`) without catching `ValueError`. A
  malformed bracketed URL (e.g. `href="http://[bad"`) raises unhandled `ValueError` (HTTP
  500 on `GET /api/news/fr/{doc_num}` or crash in `fr_build.fetch_body()`).

### 2e. ZIP bomb cap bypass in `constitution.py` and `plaw.py` *[blocker]*

Unlike `usc_build._extract_xml()` (which streams and checks decompressed bytes), both
`constitution.py:209-211` and `plaw.py:247-250` check only the untrusted ZIP metadata header
`zf.getinfo(name).file_size > MAX_XML_BYTES` before calling `zf.read(name)` directly into
RAM. A crafted ZIP with a forged `file_size` header bypasses the cap.

### 2f. CI SBOM and secret-scanner gaps *[must-verify]*

- `.github/scripts/generate_sbom.py:7, 29, 81-102`: `npm_components()` never extracts
  `integrity` hashes from `package-lock.json` despite its docstring, only inspects direct
  `dependencies` (skipping transitive runtime packages), and `_PIN` (`L29`) lacks optional
  extras `(?:\[[^\]]*\])?` while silently skipping unmatched lines.
- `.github/scripts/scan_secrets.py:47-60`: `scan_text()` calls `pattern.search(line)`
  instead of `finditer(line)`. A placeholder `secret-assignment` earlier on a line triggers
  `continue` (`L57-58`) and skips any real secret later on the same line.

---

## 3. Data ingestion, builds, SQLite concurrency & operational integrity

### 3a. USLM `<reorganizationPlan>` destructive stripping & duplicate U.S.C. ID tree desync *[blocker]*

- **Nested leaves/levels stripped out of `<reorganizationPlan>`:** In
  `reader/app/ingest/uslm.py:27-33`, `155-215` (`parse_title`), `LEAVES` includes
  `"reorganizationPlan"` and `LEVELS` includes `"part"`, etc., but `parse_title()` tracks
  only `quoted` (`<quotedContent>` depth), not whether parsing is currently inside a leaf.
  In Title 5 Appendix (`5a`), `<reorganizationPlan>` elements contain direct `<part>` and
  `<section>` children; `parse_title()` emits each child `<section>` as an independent
  top-level leaf (colliding on `"1"`, `"2"`, …), promotes `<part>` into the tree, and calls
  `el.clear(); parent.remove(el)` (`L198-200`, `L213-215`), leaving the
  `<reorganizationPlan>` itself empty.
- **Duplicate U.S.C. section IDs unreachable from TOC:** `uslm.py:194-197` appends
  `{"t": "section", "id": rec["id"], ...}` to the tree **before** calling `on_section(rec)`.
  `usc_build.py:150-158` then renames duplicate IDs to `f"{sid}~{k}"` in SQLite without
  updating the tree node, so `usc-tree-{N}.json` points both TOC entries to the unsuffixed
  first section while `~2` is unreachable from Contents.

### 3b. Resumable builds defeated in the UI queue & orphaned `.tmp` files unprunable *[blocker]*

- `plaw.run_job()` (`plaw.py:546-550`), `agenda.run_job()` (`agenda.py:521-526`), and
  `fr_build.run_job()` (`fr_build.py:451-457`) all pass `force=True` on `*-build` jobs,
  which sets `pending = None` and deletes `*.sqlite3.tmp` on retry — defeating resumable
  builds from the UI. `fr_build.build()` (`fr_build.py:257-258`) also requires
  `years is None` to resume, so CLI re-runs passing `--years` discard staged progress too.
- Meanwhile `library/disk.py:71-78` excludes `RESUMABLE_STAGING` (`fr.sqlite3.tmp`,
  `plaw.sqlite3.tmp`, `agenda.sqlite3.tmp`) from `_is_temp()`, `storage()`, and
  `prune_temp()`, and `plaw.remove()` / `agenda.remove()` / `plan.py:299` never unlink them.
  Cancelled/abandoned builds leak multi-hundred-MB staging files invisible to Storage
  Management and unremovable from the app.

### 3c. `plaw-add` drops Private Laws; mid-update cancellation & duplicate FTS/release bugs *[blocker]*

- **Private laws wiped:** Clicking `plaw-add` (`library.ts:1063-1073`) posts
  `{ congresses }` without `types`. `plaw_build()` (`routers/corpora.py:113-116`) defaults
  `req.types or ["public"]`, rebuilding `plaw.sqlite3` and silently deleting installed
  private laws.
- **Stale `meta` on mid-update cancel:** `update()` in `plaw.py:341-367`,
  `agenda.py:303-324`, and `fr_build.py:316-356` commits chunks directly to the live DB
  inside the loop and updates counts/`meta` only after the loop completes. Cancelling
  mid-update leaves live rows updated while `meta` (`law_count`, `entry_count`,
  `window_end`, `scope`) stays stale.
- **Duplicate FTS rows on duplicate IDs:** `plaw.py:258-269` (`_ingest_chunk`) and
  `agenda.py:218-227` (`_ingest_edition`) run `INSERT OR REPLACE` into the main table and
  unconditionally `INSERT INTO *_fts` without deleting replaced FTS rows, duplicating search
  hits and inflating chunk counts.
- **Wrong global U.S.C. `release_point`:** `usc_client.parse_release_page()`
  (`usc_client.py:80-102`) overwrites `release, congress, law` on every title link in
  document order. If a late title (e.g., Title 54) is held back at an older/suffixed release
  point, `info["release_point"]` becomes that held-back title's release point, mis-stamping
  other titles and breaking fallback URLs in `zip_url()` (`L154-155`).

### 3d. Paired swap crash on first install, build temp leaks & `fr_build.fetch_body` crash *[blocker]*

- **`_swap_paired()` crashes on fresh install:** In `build.py:304-328` (used by both CFR and
  U.S.C. installs), `prev_db` is created only when `target_db.exists()` (`L312`). If tree
  replacement fails at `L323` on a fresh install, `L325` unconditionally rolls back via
  `_replace_with_retry(prev_db, target_db, release)` — raising `FileNotFoundError` and
  leaving `target_db` on disk with no tree JSON.
- **`fr_build.fetch_body()` recreates corrupt empty `fr.sqlite3`:** `fr_build.py:403-432`
  downloads over HTTP outside `WRITE_LOCK`, then calls `fr_store.connect()` + `save_body()`.
  If `fr.sqlite3` was deleted mid-download, `connect()` creates a fresh empty `fr.sqlite3`
  and `save_body()` crashes with unhandled `sqlite3.IntegrityError` (HTTP 500), leaving a
  broken empty DB on disk.
- **Temp XML leaks in `build.py`:** The multi-piece download loop (`build.py:449-465`) sits
  outside the `try/except` (`L470`), `library/jobs.py:134` only cleans up when
  `cancelled=True`, and `build.py:591-597` unlinks `tmp_db`/`tmp_tree` on verify/swap error
  but forgets `xml_paths` even when `keep_xml=False`.

### 3e. SQLite connection lifecycle, TOCTOU & cache races *[blocker]*

- **`store.read_db()` closed/unlocked handle race:** `store.py:70-101` looks up `lock` from
  `_con_locks` after `db(title)`. If `release_title()` runs concurrently, `read_db()` either
  yields a closing DB without a lock (`lock is None`) or waits on `lock` and yields an
  already-closed connection (`ProgrammingError`, HTTP 500).
- **`store.db()` TOCTOU creates 0-byte `title-{N}.sqlite3`:** `store.py:55-65` opens
  `sqlite3.connect(path)` in read-write mode (no `?mode=ro`) before `PRAGMA query_only=ON`;
  if `library.remove()` unlinks the DB between `L55` and `L57`, `db()` recreates a 0-byte DB
  on disk. It also leaks `con` on `PRAGMA` error or if `begin_swap`/`end_swap` runs between
  `L50` and `L62`.
- **Stale cache poisoning across swaps:** `store.py:186-248`, `286-355` and `graph.py`
  guard cache writes only with `if not _is_swapping(title):` (no `_generation[title]`
  snapshot), so a slow read started before `begin_swap()` can populate the cache with
  pre-swap data after `end_swap()` finishes.
- **`usc_store.known_ids()` permanently caches `frozenset()` on transient error:**
  `usc_store.py:118-162` yields `None` when `read_con()` catches `sqlite3.Error`, and
  `known_ids()` falls through and caches `_known_ids[(DATA_DIR, t)] = frozenset()` forever,
  breaking all local U.S.C. links and `cited_by` for that title until cache clear.
- **`constitution`, `plaw`, `agenda` `read_con()` & `sources/db.py` `_read()` crash on
  TOCTOU/corrupt DB:** `constitution.py:258-269`, `plaw.py:388-399`, `agenda.py:345-356`,
  and `sources/db.py:53-76`, `102-124` call `sqlite3.connect(...?mode=ro)` / `PRAGMA`
  outside `try/except sqlite3.Error` (500 on concurrent delete or corrupt/hot-journal DB,
  and handle leak if `PRAGMA` fails). `sources/db.py:141-154` (`update_template`) also reads
  `get_template(tid)` before acquiring `WRITE_LOCK`, and `sources/selection.py:139-148`
  (`derived`) parses `plaw`/`agenda` meta JSON/int without `except ValueError`.
- **`reload_installed()` & unlocked `remove()` / sidecar gaps:** `library/disk.py:155-167`
  (`reload_installed`) only releases currently listed `installed_titles()`, leaving open
  handles to externally deleted CFR DBs. Non-CFR `remove()` routes (`routers/usc.py:178-183`,
  `routers/corpora.py:55-61`, `124-130`, `178-184`, `sources/plan.py:289-306`) omit
  `library.queue.operation_lock()`, none of the `remove()` functions clean SQLite sidecars
  (`-wal`/`-shm`/`-journal`) or `constitution.xml`, non-CFR `remove()` lacks Windows
  `PermissionError` retries, and `build.py:224-235` (`_replace_with_retry`) unlinks
  sidecars after `src.replace(dest)`.

### 3f. `news_store` orphans/prunes cached FR bodies, lacks `WRITE_LOCK`, & unsynchronized DOL cache *[blocker]*

- **Cached FR bodies wiped on next sync:** In `get_fr_document()`
  (`routers/news.py:467-510`), when a document exists in `fr.sqlite3` (`archived`) without
  an HTML body and absent from `osha_news.sqlite3`, `L469` sets `article = archived["article"]`.
  After fetching, `L505` checks `if article is None and fetched.get("doc"):` (`False`), so
  `fr_bodies` is written without an `articles` row — and `news_store.prune()`
  (`news_store.py:632`) deletes every `fr_bodies` row missing from `articles`.
- **Missing `WRITE_LOCK` on `osha_news.sqlite3`:** Background `news_worker` writes contend
  directly with `get_fr_document` and `enrich_inspection_case` (`routers/news.py:338-354`),
  neither of which catches `sqlite3.Error`.
- **Unsynchronized `_dol_search_cache`:** `live_dol_search()` (`news.py:915-968`) iterates
  (`min(_dol_search_cache, ...)`) and mutates `_dol_search_cache` without a lock across
  concurrent FastAPI worker threads, risking `RuntimeError: dictionary changed size during
  iteration` (HTTP 500) at 64 entries.

### 3g. Home "Rebuild" button for unreadable/corrupt CFR databases always fails *[blocker]*

When a CFR title DB is corrupt (`t.unreadable === true`), Home renders a **Rebuild** button
(`home.ts:222-233`, `848-849`) wired to `data-hm-act="update-title"` (`POST /api/library/{t}/update`).
On the backend, `library/disk.py:10-16` (`installed()`) returns `None` for unreadable DBs,
and `library/jobs.py:266-268` raises `ValueError("Title N isn't installed")` for `kind == "update"`.
**Update all** (`home.ts:2235`) calls `/api/library/update-all` (`outdated()`), which also
skips unreadable titles. Rebuilding a corrupt title must post to `/api/library/download`.

### 3h. Backup, Integrity & CFR router operational hazards *[must-verify]*

- **Backup restore & snapshot (`backup.py:88-93`, `274-287`):** `restore()` calls
  `os.replace()` before unlinking `-wal`/`-shm`/`-journal` sidecars and before calling
  `store.reset_connections()` (Windows `PermissionError` on open handles; POSIX WAL replay
  window). `_snapshot_sqlite()` opens `?mode=ro` without checking for an unrecovered hot
  journal.
- **Integrity runner (`integrity.py:215-219`, `464-465`):** `check_plaw()` calls
  `zlib.decompress(r["xml_z"])` without `except zlib.error` (crashing `/api/integrity` and
  CLI with 500 instead of `FAIL`), and `check_fr()` drops `staged` warnings if `_ro(path)`
  fails.
- **Unguarded CFR reader routes (`routers/reader.py:160`, `247-271`):** `search_global`,
  `search_title`, `get_title_references`, and `get_section_citations` do not catch
  `(FileNotFoundError, sqlite3.Error)` (unlike `get_title_section`/`get_title_part`),
  returning 500 instead of 404/503 on corrupt/locked/removed DBs.

---

## 4. Cross-framework parity — peer-framework gaps

### 4a. AI Chat completely fails when zero CFR titles are installed *[blocker]*

`toggleChat()` and `launchChatPrompt()` (`chat.ts:21-28`, `93-102`) enable chat whenever
`anyFrameworkInstalled(state.installedFrameworks)` is true, yet:

1. `main.js:99-105` skips `refreshModelsConfig()` when `state.noTitles` is `true`.
2. `env_modal.ts:167-168` aborts `refreshModelsConfig()` with `if (state.noTitles) return;`,
   leaving `state.chatConfig.configured === false` even after saving `ANTHROPIC_API_KEY`.
3. `chat.ts:247` posts to `/api/${state.currentTitle}/chat` (default `29`), and all four
   routes in `routers/chat.py:15-48` require `deps.valid_installed_title` (returning `404`).

Additionally, `build_system()`/`_open_provenance()` (`chat.py:479-487`, `528-531`) and
`retrieval._read_cfr()` (`part` branch, `retrieval.py:248-249`) do not catch
`(FileNotFoundError, sqlite3.Error)`; empty user `content` passes `routers/chat.py:29` and
is dropped by `if m.get("content")` (`chat.py:555`); and `submitChat()` (`chat.ts:271-317`)
breaks on `done` without flushing `decoder.decode()` or any trailing SSE chunk lacking `\n\n`.

### 4b. Constitution and U.S.C. clips, pins, Home, and Title Start assume CFR *[blocker]*

- **Wrong URRI & blank provenance on clips:** `clipToWorkspace()`
  (`projects_store.ts:237-248`) defaults `urri` to `reg://federal/cfr/${sec.title}/...` and
  `cite` to `${sec.title} C.F.R. ...`, while `uscSectionRef()` and `constSectionRef()`
  (`L175-191`) omit `edition` and `fetched_at`. Neither `doc_utils.ts:542-550` nor
  `selection_tool.ts:55-72` passes `urri`.
- **Missing `s.tier` filter across Home, Workspaces & Title Start:** `workspacesCardHtml()`
  (`home.ts:710-715`) links Constitution pins (`title: 0`) to `#/library/0` and U.S.C. pins
  to CFR routes; `titleLivingSignalHtml()` (`home.ts:770`), `cfrCardHtml()` (`home.ts:828`),
  `renderCfrTabHtml()` (`home.ts:1465-1466`), `titlesOf()` (`projects.ts:211-215`), and
  `titleDeskRailHtml()` (`core.ts:374-396`) all match `s.title === titleNum` (or all
  sections) without checking `s.tier`, putting U.S.C. pins onto 29 CFR Start with 404 CFR
  links and counting non-CFR pins in CFR KPIs.
- **Empty U.S.C. `linkedCfr`:** `renderUscTitleStart()` (`reader_usc.ts:131`) reads
  `linked_titles` from `state.corpora`, but `normalizeCorporaList()` (`corpora.ts:362-409`)
  never populates U.S.C. entries into `state.corpora`, so `linkedCfr` is always `[]`.

### 4c. U.S.C. appendix titles (`5a`, `11a`, `18a`, `28a` → `100 + N`) mis-cited and unsearchable in `cited_by` *[blocker]*

- `usc_citations.cited_by()` (`usc_citations.py:28-100`) formats `/us/usc/t{title}/s{sid}`
  (`/us/usc/t105/...`), queries FTS for `"105 u s c"`, searches `instr(xml, "105 U.S.C")`,
  and returns `"citation": "105 U.S.C. ..."` — always finding 0 citers for appendix titles.
- `routers/usc.py:103, 114, 153, 226, 230, 231, 241` formats `f"{title} U.S.C."` verbatim
  (`"105 U.S.C. 3"`) instead of `usc_client.title_label(title)` / `"5 U.S.C. App."`, and
  `section_page()` uses HTML `escape()` instead of `urllib.parse.quote()` on section IDs in
  `href`s (and `_section_payload`/`get_level_notes` lack `sqlite3.Error`/`ET.ParseError`
  guards).
- `reader_usc.ts:431` (`openUscCitedBy`) formats citing U.S.C. sections as
  `${u.title} U.S.C. ${u.label}` instead of `${uscCite(u.title)} ${u.label}`.

### 4d. Non-CFR navigation, drawer TOC wipe, Title Switcher, & stale caches *[ux / must-verify]*

- **Title Switcher stuck on non-CFR pages:** `title_switcher.ts:307-313` refuses to navigate
  when `newTitle === state.currentTitle`, so clicking Title 29 from U.S.C./Constitution/Home/News
  does nothing if `state.currentTitle === 29`.
- **Drawer TOC wiped on toggle:** `registerDrawerPanel('corpus', ...)` (`nav.ts:558`) runs
  `renderCorpusDrawer(state.activeCorpus)` on `openPanel()`/`renderPanel('corpus')`
  (`nav.ts:272`), overwriting U.S.C., Constitution, and Public Law reader outlines.
- **Pre-paint & `/corpus/cfr/` routing skew:** `index.html:31-32` omits `/usc/`,
  `/constitution`, and `/law/` (collapsed-drawer flash vs. `isFrameworkRoute` in
  `nav.ts:79-87`). `router.ts:44`, `107-114` calls `syncNavToRoute(path)` before resolving
  `/corpus/cfr/...`, leaving `#panel-corpus` active instead of `#panel-reader`; in narrow
  flyout mode on Home, `openPanel('reader')` (`nav.ts:250-261`) navigates to `#/title/...`
  only for `syncNavToRoute` (`nav.ts:327`) to strip `nav-open`.
- **First-install search & removal cache staleness:** `refreshTitles()`
  (`transfer_dock.ts:203-239`) never calls `setSearchEnabled` when non-CFR frameworks finish
  installing on a 0-CFR-title install (and `fetchInstalledUscTitles()` returns `[]` on error
  without rejecting, wiping `state.installedUscTitles`). Removing U.S.C., Constitution, or
  Public Laws (`library.ts:1003-1019`) or Unified Agenda (`news_agenda.ts:394-406`) fails to
  refresh `state.installedFrameworks` / `state.installedUscTitles` / Constitution's 60s
  cache / search-and-chat availability. In `reader_usc.ts:344, 362`, module-level
  `citedCache` and `lawsCache` are never cleared on installs/removals; `renderUscNode()`
  (`L190-193`) omits `setViewHead('')` on "Chapter not found"; and neither
  `renderUscTitleStart` nor `renderUscNode` updates `document.title`.

---

## 5. Coverage visibility, search, citations & Data Sources

### 5a. Make coverage visible where users draw conclusions *[ux / must-verify]*

Search covers only installed data, facets describe the 100 fetched rows (not global totals),
and Public Law downloads start at the 113th Congress. These are reasonable limits; the risk
is a user reading "nothing found" as "nothing exists."

- `GET /api/search` and `/api/{title}/search` return no "searched scope / edition /
  omissions" signal — nothing distinguishes *not installed*, *outside coverage*, and *no
  match* in the payload the UI renders.
- `/api/resolve` produces the four-way `resolved | ambiguous | not_installed | not_found`
  union, but the search bar never calls it (`resolveCitation()` has no caller).

**Required before release:** show searched scope and edition in the reader and search
results; wire the resolver into the search bar; and offer an official-source link for
material outside local coverage.

### 5b. Backend search defects across CFR, U.S.C., FR, Newsroom & Constitution *[blocker / ux]*

- **`GET /api/search` 404s when `title` is omitted without Title 29:** `routers/reader.py:155-158`
  defaults omitted `title` to `config.DEFAULT_TITLE` (`29`) instead of `"all"` (contradicting
  its docstring), failing with `404` on non-Title-29 or non-CFR installs even when
  `include=constitution` is passed.
- **CFR & Newsroom exact lookup ignores title mismatch & `part` filter:**
  `store.normalize_id()` (`store.py:261-268`) strips *any* leading `<N> CFR` without
  checking `title` (searching `"29 CFR 1.1"` returns `40 CFR 1.1` as `exact: True`), and
  `search_single_title()` (`store.py:539-562`) adds exact matches *before* checking `part`.
  Newsroom search (`news_store.py:736-755`) hits the same strip and queries Title 29 for
  `"40 CFR 261.3"`.
- **U.S.C. search misses en-dash IDs & under-reports `total`:** `usc_store.search_title()`
  (`usc_store.py:254-298`) omits the en-dash `OR id = ?` fallback (`get_section` at
  `L210-215`), strips any `^\d+ U.S.C.` prefix without checking `title`, and counts only
  `sections_fts` in `total` (ignoring `exact` and `notes_fts` hits).
- **FR archive search ignores filters/offset, double-counts `total`, exceeds `limit`, and
  drops standalone `part`:** `fr_store.search()` (`fr_store.py:454-460`, `479-528`) runs
  exact doc-number / FR-citation queries ignoring all `where` filters and `offset`, computes
  `total + len(exact)` without subtracting FTS overlap, returns `exact + results` without
  slicing to `limit`, and `_filters()` ignores `part` unless `title is not None`.
- **Constitution search exceeds `limit`:** `constitution.search()`
  (`constitution.py:303-320`) appends up to `limit` unit rows + `limit` note rows without
  slicing `out[:limit]`, returning up to `2 * limit` results when `include_notes=True`.

### 5c. Citation parser, resolver & USLM/PLaw renderer bugs *[blocker]*

- **Uppercase U.S.C. citations truncated & mis-linked:** `USC_RE` (`citations/parser.py:55-60`)
  compiles with `re.IGNORECASE`, matching real statutes like `26 U.S.C. 409A` or
  `18 U.S.C. 1028A`, but `parse_usc_targets()` (`parser.py:328`) and the fallback `re.sub`
  (`render/linkifier.py:274`) omit `re.IGNORECASE`. `26 U.S.C. 409A` links to
  `26 U.S.C. § 409` with orphaned `A`, and `26 U.S.C. 409A-1` splits into two wrong links
  (`409` and `1`).
- **USLM flattener leaks `self.carry` across paragraphs:** In `render/uslm_html.py:145-158`,
  `193-199` (`_FlatBody.flush`/`level`), when a bare parent `<num>` (e.g. `(a)`) moves into
  `self.carry` and its child level has `<content>` with no `<num>`, `flush()` neither emits
  nor clears `self.carry` — dropping `(a)` from `p1` and prefixing `(a)` onto a later
  sibling (`(a)(b)`).
- **Public Law preamble scrambles `<sidenote>` tails:** `render/plaw_html.py:54-65`
  (`_plain_block`) appends `c.tail` to `parent.text` instead of the preceding sibling's
  `.tail`, moving trailing text before preceding inline elements like `<shortTitle>`.
- **`/api/resolve` FR route, part-qualified appendices & SQL `LIKE` wildcards:**
  `routers/resolve.py:31-52`, `95-118` returns `"route": null` for resolved FR page
  citations (ignoring `resolve.report()`'s document route at `resolve.py:64-66`), returns
  `not_found` for uniquely part-qualified CFR appendices (`len(candidates) == 1`), returns
  raw DB row dicts in `candidates` (`L117`) instead of `_candidate()` objects, and uses
  `id LIKE '%:' || ?` with no `ESCAPE` clause (so `_`/`%` act as wildcards).

### 5d. Frontend search & Data Sources bugs *[ux]*

- **Search phrase filter breaks on `\x02`/`\x03` markers & mismatched All pill:**
  `search.ts:35-47` (`buildFacetData`) checks `.includes(qText)` on raw `r.snippet` without
  stripping `\x02`/`\x03` highlight sentinels, so typing a multi-word phrase crossing a
  highlighted word hides matching results. Line `291` also shows `rawResults.length`
  (unfiltered) on the "Titles → All" pill while sibling Title pills show filtered counts.
- **Topbar dropdown stays open & drops `dol_mode`:** `search_bar.ts:84-93`, `177-189`
  closes the dropdown only on `.sd-cmd` clicks (leaving it open when clicking regular result
  links or `.sd-dol-hint`), and `.sd-dol-hint`'s `href` omits `&dol_mode=${mode}` that
  pressing `Enter` appends (`L160-162`).
- **Data Sources filter sort mismatch, empty `"installed"` fallback & stale UI flags:**
  `sources/plan.py:54-66`, `150` compares unsorted `fr_want["filters"]` against sorted
  `fr.sqlite3` `meta["filters"]`, scheduling unnecessary FR rebuilds; with 0 CFR titles
  installed, `cfr_titles: "installed"` produces `titles: []`, which `fr_build.build`
  (`fr_build.py:255`) expands via `titles or default_titles()` to `[0]` (all documents);
  empty `congresses: []` crashes `plaw.resolve_scope` (`plaw.py:191-193`); and
  `data_sources.ts:335-338`, `500-501` leaves `ds.removeUnselected` armed after `Back` /
  `Discard` and never clears `ds.templateName` after manual checklist edits.

---

## 6. Verify the offline promise end to end *[must-verify]*

The inventory describes offline reading but three concrete paths break it:

- **Figures** map to Federal Register image URLs (`image_urls()` →
  `img.federalregister.gov`, `FEATURES.md` "Figure Lightbox"), and the CSP allows only that
  host — so figures are remote by design and blank offline.
- **Preambles** are served from cache/archive *or a fresh fetch* (`FEATURES.md` "Federal
  Register Preamble Reader", `news_fr.ts`); opening an uncached preamble triggers a network
  fetch, so not all reading is offline.
- **"Update everything"** overpromises: `update_all()` queues only outdated installed **CFR**
  titles (`FEATURES.md` "Update Everything"); the Library button (`library.ts:1051-1062`)
  chains CFR + U.S.C. `update-all`, still omitting Constitution, Public Laws, FR, and Agenda. *[ux]*

**Required before release:** a network-blocked browser test after installation that
exercises figures and preambles; clearly mark what is not cached; rename the action to match
what it updates unless it actually covers every collection.

---

## 7. Readers, Newsroom UI, keyboard workflow, responsive CSS & print

### 7a. Reader & citation interaction bugs *[ux / must-verify]*

- **Dead cross-unit `xref-local` clicks & peeks:** `reader.ts:90-95` and
  `split_pane.ts:734-739` call `preventDefault()` on `a.xref-local[data-local-para]` and
  search only the active DOM, failing silently in Units mode when the target paragraph lives
  in another unit; `renderLocalParaPeek()` (`peek.ts:77-80`) returns `null` across units.
- **Full Part view duplicate IDs jump to/preview the wrong section:** `reader_part.ts:163-177`,
  `211` and `openSplitPart()` concatenate sections that each emit un-namespaced IDs (`p1`,
  `fn-1`, `table-1`, `appendix-a`). Click/hover handlers and `enhanceDomAnchors` search from
  `dom.view`/`dom.splitPane` instead of scoping to `trigger.closest('.full-section')`, so
  local paragraph links, footnotes, and tables in later sections jump to and preview the
  first section in the part.
- **`enhanceDomAnchors()` mis-links prefix-sharing tables/figures/appendices:**
  `doc_utils.ts:226-227` builds the regex alternation without sorting target keys descending
  by length, so when `Table 1` precedes `Table 1-A`, references to `Table 1-A` link only
  `Table 1` and jump to the wrong table.
- **Local U.S.C. ledger & peek mismatch:** `refs_popovers.ts:115-145`, `175-176` rewrites
  `/usc/{t}/{s}` to `#/usc/...` while keeping `external: el.getAttribute('target') === '_blank'`,
  opening in-app U.S.C. links in a new browser tab; `renderUscPeek()` (`peek.ts:220-234`)
  parses only Cornell LII URLs, mislabeling local `/usc/` links.
- **`peek.ts` poisons `|full` cache with Unit 1:** `openSectionHrefPeek()`
  (`peek.ts:276-277`, `309-315`) fetches `?unit=` (Unit 1 only) for bare section links but
  caches it under `${title}|${section}|full`, serving Unit 1 when callers ask for `|full`.
- **Part TOC stepper 404 & stuck preview:** `firstSectionOf()` (`view_head.ts:25-38`) does
  not skip `[Reserved]` (`c.r`) sections (omitted from SQLite by `build.py:520-524`),
  sending "Next section" to a 404. `hydrateSlideExcerptNow()` (`part_toc.ts:287-309`) does
  not clear `slide.dataset.queued` when `fetchSectionCached()` returns `null` (`client.ts:184`),
  stalling cards permanently at `"Loading preview…"`.
- **`findParagraphElement` & Reference Almanac glitches:** `doc_utils.ts:107-112` fails to
  reset `ti` on sibling `lvl > 1` paragraphs; `ref_almanac.ts:189-206` stays on an empty
  `all` tab when `webTotal === 0 && ibrTotal > 0`.

### 7b. Split pane, tab groups, selection tool, sidebar & async UI races *[blocker / ux]*

- **Split-pane Back button corrupts `targetTab` identity:** `split_pane.ts:449-466`,
  `531-533`, `698-705` passes `tabId: tab.id` on Back, skipping `Object.assign(targetTab, ...)`
  while overwriting `targetTab.label`/`heading` — leaving `sectionId`/`partId`/`kind`/`title`
  stuck on the forward document when switching tabs or saving tab groups.
- **Split Swap & Full Part leak:** `swapSplitWithMain()` (`split_pane.ts:221-235`) drops
  U.S.C./Constitution/PLaw main views; `openSplitPane()` (`L440-442`) fails to clear
  `activeSplitDoc` before `openSplitPart()`, leaking stale Cite/Clip tools onto Full Part
  split views; `restoreTabGroup()` (`reader_tabs.ts:334-357`) leaves the user stranded on
  Home/Workspaces when `mainTabs` is `[]`.
- **`selection_tool.ts` mis-files Split Part clips & bypasses disabled Chat:**
  `selection_tool.ts:14-41`, `55-85` falls back to `currentSectionRef()` (main pane) when
  clipping from a Split Part view, omits provenance (`edition`, `fetched_at`, `sourceUrl`)
  on selection clips, and opens `#ask-float` on any `dom.view` text (Home, Library, Welcome),
  where Explain/Ask calls `openChat()` directly and bypasses `anyFrameworkInstalled()`.
- **Concurrent `switchTitle()` / `ensureTreeLoaded()` race corrupts `treeIdx`:**
  `sidebar.ts:100-144`, `188-227` has no `AbortSignal` or `currentTitle` check after
  `fetchTitleTree`, and `indexTree()` appends into `treeIdx` without clearing. A slow prior
  title fetch resolving after a fast switch concatenates two titles in the sidebar (or
  rejecting overwrites the newer title's sidebar with an error).
- **Other async UI races & dock/Home sync misses:** `refreshLibrary()` (`library.ts:237-244`)
  lacks `state.routeSeq`/`.lib` guards; `loadIntegrity()` (`integrity.ts:78-88`) lacks an
  `AbortSignal`/sequence guard; `cfr_resolver.ts:364-370`, `451-455` collides with
  `.resolver-card` on corpus staging pages (`title_switcher.ts:367`); `updateDock()`
  (`transfer_dock.ts:142-156`) freezes `.dock-phase-text` for non-CFR jobs until
  `"Installing"`; and Home's `download-title`/`update-title` (`home.ts:2198-2222`) omit
  `state.jobsSeenActive.add(job.id)`, missing instant job completions.

### 7c. Newsroom, Unified Agenda & Home UI bugs *[ux]*

- **In-place filtering races & uncancelled 250 ms timers:** `setNewsView(..., { replace: true })`
  (`news.ts:243-251`), `setAgendaView()` (`news_agenda.ts:217-220`), and DOL archive submit
  (`news.ts:1016-1028`) invoke loaders without bumping `state.routeSeq` or aborting prior
  fetches, so slower earlier responses overwrite newer filters. Uncancelled `state.newsQTimer`
  (`news.ts:983`) and `qTimer` (`news_agenda.ts:425`) fire after route changes to hijack
  navigation back to `#/news`, and `Escape` in `#news-q` (`news.ts:992-996`) fails to
  `clearTimeout(state.newsQTimer)`.
- **Enforcement filters persist across FR tabs → 0 results:** Clicking FR tabs
  (`news.ts:912-916`) preserves enforcement-only params (`state`, `gravity`, etc.), causing
  `news_store.py:694-696`, `734-735` to query `a.category = 'rules' AND a.category = 'enforcement'`
  (always 0 rows with hidden facet controls).
- **`news:refresh` clobbers Agenda & `/news/*` detail pages:** `refreshNewsCommand()`
  (`news.ts:435-448`) checks only `routeTarget() === 'news'`, overwriting Unified Agenda,
  FR preamble, or OSHA case views when `watchNewsSync` finishes.
- **Permanent empty facets & unthrottled pagination:** `newsState.facets` (`news.ts:331-333`)
  is cached permanently even if fetched empty before first DOL sync completes; **Load more**
  (`news_agenda.ts:222-238`, `news.ts:889-906`) is unthrottled (double-clicking duplicates
  rows and corrupts offsets); `.news-pop-foot` (`news_activity.ts:124`) lacks `data-pop-nav`
  so `#news-pop` stays open after clicking "See all in News".
- **OSHA Case & Home FR tab display bugs:** `citationStatusText()` (`news_case.ts:137`)
  omits `abate_complete === 'Y'` (mislabeled `"Abate due"` vs. `L201`); failed enrichment
  (`news_case.ts:495-496`) only re-enables the first `[data-ins-act="enrich"]` button,
  leaving `"Load citations from DOL"` permanently disabled; and `renderFrTabHtml()`
  (`home.ts:1727-1756`) falls back to all `frArticles` under a 0-count category's heading.

### 7d. Keyboard, focus & ARIA defects *[must-verify]*

- **Hover-only Cite/Clip & peeks:** Citation peeks and the Cite/Clip pill (`peek.ts`,
  `doc_utils.ts`) have no documented or tested keyboard path.
- **Zero focus ring on native form controls (WCAG 2.4.7):** `02_base.css:23` sets
  `input:focus-visible, textarea:focus-visible, select:focus-visible { outline: none; }`,
  leaving `.set-range`, `.chat-context input`, `.ds-radio input`, `.ds-check input`,
  `.env-clear-check input`, `.env-toggle-row input`, and `.dol-archive-form select` with no
  visible keyboard focus indicator.
- **Detached anchor & leaked `aria-expanded`:** `updatePinButton()` (`pin_pop.ts:29-36`)
  replaces `#btn-pin` via `outerHTML` while `#pin-pop` is open (detaching `returnFocus` and
  resetting `aria-expanded="false"`); `createPopover().open()` (`popover.ts:183-208`) does
  not clear `aria-expanded="true"` on the previous anchor when moved to a new button.
- **Off-screen & `aria-hidden` mismatches:** `positionCarousel()` (`part_toc.ts:361-386`)
  leaves off-screen `aria-hidden="true"` slide links focusable and never clears
  `aria-hidden="true"` in compact/filter mode; `.rail-pop` (`rail.ts:59`,
  `07_reader.css:343-356`) becomes `pointer-events: auto` while retaining `aria-hidden="true"`.

### 7e. Mobile/tablet responsive & undefined CSS token bugs *[blocker / ux]*

- **Chat input buried on mobile/tablet (`<= 900px`) *[blocker]*:** In
  `09_responsive.css:12-18`, `37`, `42`, line `37` sets `.chat { bottom: var(--bar-h); }`,
  but line `42` immediately overrides it with `bottom: 0; z-index: var(--z-drawer)` (`26`),
  putting `.chat-input` and `.send-btn` behind the fixed 52px `.activity-rail` (`z-index: 28`).
- **Persisted Wide Split Pane breaks mobile stacking (`<= 900px`):** `03_layout.css:80`
  (`.main-stage.is-split.is-split-wide`, specificity `0,3,0`) beats `09_responsive.css:9`
  (`.main-stage.is-split`, specificity `0,2,0`), and the wide toggle is hidden under `760px`,
  trapping narrow viewports in a squished side-by-side grid.
- **Undefined CSS custom properties:** `10_news.css:319, 326, 335` uses undefined
  `--ls-tight`, `--prose-measure`, and `--surface-2`; `07_reader.css:62` uses
  `var(--warn-bg, var(--bg-2))` where both tokens are undefined.

### 7f. Print CSS defects *[must-verify]*

Print output has no automated test (`FEATURES.md` "Print-Friendly Output" — *gap*) and
breaks in three concrete ways (`09_responsive.css:89-98`, `03_layout.css:74-80`,
`07_reader.css:239-275`):

- **Split-pane print squish & stray chrome:** `.main-stage.is-split` keeps its 56%/48% grid
  column when `.split-pane` is hidden, leaving half the printed page blank; `.reader-tabs`
  (`#main-tabs`) and `.para-tools` are not hidden in `@media print`.
- **Dark-theme surfaces in print:** `@media print` omits `.usc-note-card`, `.reg-callout`,
  `.reg-footnotes`, `.reg-table th`, sticky `thead th`, and `.plaw-sec-head`, leaving dark
  backgrounds and low-contrast text.
- **Clipped tables:** `.table-wrap` keeps `overflow: auto; max-height: min(72vh, 680px)`,
  truncating tall tables in printed/PDF output.

---

## 8. What the inventory already flags (the 15 *needs attention* + 5 *gaps*)

The priorities and verified bugs above sit on top of these. Grouped by where they bite:

**Workspaces & Notes** — the weakest area (2 stable of 7; 4 *needs attention*, 1 *gap*):
- *Clause Clipping* — stale browser assertion (§1d) and no unit test for `clipToWorkspace`.
- *Workspace Notes* — debounced editing and tag limits untested (plus §1g flush loss).
- *Saved Tab Groups* — server round-trip of a populated group exercised only as `[]` (plus §7b empty-`mainTabs` restore).
- *Local Workspace Persistence* — sync/hydration/debounce paths untested (§1a/1b/1e/1f).
- *Workspace Import and Export* — **gap**, no test (§1c).

**Search & Research** (3 *needs attention*): *Direct Section Lookup* (resolver unwired),
*Search Facets and Views* (facet/render logic untested), *Command Search* (command
build/dispatch untested).

**Navigation** (3 *needs attention*, 1 *gap*): *CFR Drill-Down Contents* (fold/filter
untested), *Reading Rail* (hover preview/observer teardown untested), *Previous/Next*
(stepping behavior untested), *Flat CFR Contents* — **gap**.

**Reading Experience** (2 *needs attention*, 1 *gap*): *Motion Preferences*
(browser-only), *Figure Lightbox* (open/invert untested — ties into §6), *Print-Friendly
Output* — **gap** (ties into §7f).

**Citations** (1 *needs attention*): *References and Authorities Almanac* (UI rendering
untested).

**Updates** (1 *needs attention*): *Resumable Federal Builds* (Agenda resume untested; plus
§3b UI `force=True` bug).

**Data Integrity** (1 *needs attention*): *Data Integrity Dashboard* (API tested, UI not).

**AI Assistance** (1 *gap*): *Selection-Based Questions* (ask/explain prefill untested; plus
§7b `selection_tool.ts` bugs).

**Security** (1 *gap*): *Private Vulnerability Reporting* — the SECURITY.md policy has no
automated test. See §11 on why a *gap* here is not the same severity as a *gap* in a data
path.

---

## 9. Additional product & doc findings

1. **The assistant never sees workspace notes.** `chat.py` emits a `context_manifest` with a
   hard-coded `"workspace notes excluded"` flag (`FEATURES.md` "Context Manifest", marked
   *stable* because the flag is truthful). The truthful flag masks a real product gap: the
   thing workspaces are for — the user's notes — is invisible to the assistant.
2. **"Changes since last review" needs a pin-time text snapshot, not just a diff.** Pinned
   *sections* store metadata (`edition`, `fetched_at`, `source_status`, `ecfr_url`,
   currently stripped on server sync per §1e) but **not their text** — only *clips* snapshot
   text (`ClipRecord.excerpt` + `edition`). The CFR store keeps only the current edition, so
   after an update the prior text is gone.
3. **Minor doc/code skews:** `FEATURES.md` says the workspace server sync debounce is
   300 ms, while `scheduleWorkspaceSync` uses 400 ms (`projects_store.ts:323`; note autosave
   is 300 ms). And "Update everything" (§6) is marked *stable* despite narrower behavior.

---

## 10. The feature to add next — "Changes since last review"

Put "Changes since last review" inside each workspace, starting with pinned CFR sections.
After an update, show which pinned provisions changed, let the user compare prior and
current text, and distinguish an actual text change from a related filing or future
amendment.

- The eCFR timeline is the right benchmark: it separates cross-reference-only entries from
  content changes and supports date-to-date comparisons.
- Data-model prerequisite: pin-time text snapshots for sections (see §9.2) and preserving
  section provenance through server sync (§1e).
- This connects the Newsroom/Regulatory Wire activity surfaces to the workspaces that
  capture what matters.

---

## 11. Change the inventory itself *[inventory]*

`FEATURES.md` currently competes two different things on one scale: a record can be *stable*
because its storage round-trip is tested while a sibling entry documents a silent-overwrite
risk in the same workflow; and `SECURITY.md` is marked a *gap* only because it has no
automated test.

1. **Add a release-blocker field** to each entry, independent of the stability verdict, so a
   silent data-loss or security finding is never hidden inside a *stable* label.
2. **Add an end-to-end acceptance check** per core workflow (research loop, workspace sync,
   offline read, keyboard clip loop).
3. **Split "test coverage" from "release severity"** so a *gap* in a data path outranks a
   *gap* in a prose policy.

---

## Release acceptance checklist

### Workspaces & user data (§1)
- [ ] `PUT /api/workspaces` merges per record (`id` + `updated_at`) with explicit deletes — two-tab edits survive, deletes win (§1a).
- [ ] `hydrateWorkspaces` never overwrites newer local data with older server data (§1b).
- [ ] Export → import merges field-by-field without `>=` clobber and round-trips notes, versioned clips, and populated tab groups into a fresh profile (automated test, §1c).
- [ ] `test_milestone3_browser.py` clip assertion & `test_browser_parity.py:572` `#chat-toggle` assertion fixed, `workspaces.sqlite3` / `sources` isolated across tests, and Playwright suites run green with `REQUIRE_BROWSER=1` (§1d).
- [ ] `workspaces_store.py` persists section provenance (`edition`, `fetched_at`, `source_status`, `ecfr_url`), keys `sections` by `(workspace_id, tier, title, id)`, and avoids global `clips.id` PK / unhandled `IntegrityError` 500s (§1e, §1f).
- [ ] `projects.ts` flushes debounced edits on blur/route-change/export and renders clipped `cases` (§1g).

### Security, sanitization & CI (§2)
- [ ] `security.py` enforces `Sec-Fetch-Site` even when `Origin` is present (§2a).
- [ ] `govinfo.py`, `fr_client.py`, `gov_http.py`, and `usc_client.py` validate pagination URLs and redirect targets against allow-listed HTTPS hosts; `gov_http._retry_after()` clamps negative/NaN values (§2b).
- [ ] `news_fr.ts` escapes `err.message` before passing to `emptyStateHtml()` (§2c).
- [ ] `FrSanitizer` handles void `<embed>` without dropping document remainder and catches `ValueError` on malformed `href`s (§2d).
- [ ] `constitution.py` and `plaw.py` stream-cap ZIP decompression bytes instead of trusting `file_size` headers (§2e).
- [ ] `.github/scripts/generate_sbom.py` emits npm `integrity` hashes & transitive runtime deps and parses extras; `scan_secrets.py` uses `finditer` (§2f).

### Ingestion, builds, SQLite concurrency & ops (§3)
- [ ] `ingest/uslm.py` tracks leaf depth so `<reorganizationPlan>` keeps its child `<part>`/`<section>` elements; `usc_build.py` syncs `~2` duplicate IDs into `usc-tree-{N}.json` (§3a).
- [ ] UI `fr-build`, `plaw-build`, and `agenda-build` resume staged builds instead of forcing wipe, `fr_build.build` resumes with explicit `years`, and abandoned staging `.tmp` files can be seen and pruned (§3b).
- [ ] `plaw-add` preserves `types`; `plaw`/`agenda`/`fr_build` `update()` keeps `meta` consistent on cancel; FTS deletes replaced rows before insert; `usc_client.parse_release_page()` doesn't overwrite global `release_point` with held-back titles (§3c).
- [ ] `_swap_paired()` handles first-install tree-swap errors without `FileNotFoundError`; `fr_build.fetch_body()` doesn't recreate empty `fr.sqlite3` or 500 on delete/rebuild; `build.py` cleans up temp XMLs and `tracemalloc` on all error paths (§3d).
- [ ] `store.read_db()`/`db()`/`clear_caches` fix close race, 0-byte DB creation TOCTOU, and generation-checked cache swaps; `usc_store.known_ids()` doesn't cache transient `None`; `constitution`/`plaw`/`agenda` `read_con()` and `sources/db.py` `_read()`/`update_template()`/`selection.derived()` are fault-isolated; `reload_installed()` releases deleted titles; all `remove()` routes hold `operation_lock()`, remove sidecars, and retry on Windows (§3e).
- [ ] `get_fr_document()` prevents `news_store.prune()` from wiping archived FR bodies; `news_store` uses a write lock; `live_dol_search` locks `_dol_search_cache` (§3f).
- [ ] Home **Rebuild** for unreadable CFR DBs posts to `/api/library/download` instead of `/update` (§3g).
- [ ] `backup.restore()` resets connections & sidecars safely; `integrity.check_plaw()` handles corrupt `xml_z` & `check_fr()` preserves `staged`; all CFR reader routes catch `(FileNotFoundError, sqlite3.Error)` (§3h).

### Cross-framework parity (§4)
- [ ] AI Chat works end-to-end with zero CFR titles installed, handles corrupt/missing CFR DBs, rejects empty user content, and flushes trailing SSE chunks (§4a).
- [ ] Constitution and U.S.C. clips/pins/Home/Title Start carry correct URRIs, provenance, and `s.tier` filtering; `renderUscTitleStart` populates `linkedCfr` (§4b).
- [ ] U.S.C. appendix titles (`5a`, `11a`, `18a`, `28a`) work properly in `usc_citations.cited_by()`, `routers/usc.py` (with URL-encoded hrefs), and `reader_usc.ts` (§4c).
- [ ] Title Switcher, Corpus drawer TOC, pre-paint script, `/corpus/cfr/` routing, non-CFR first-install search, removal cache invalidation (`library.ts`, `news_agenda.ts`, `reader_usc.ts`), and U.S.C. view-head/title updates work cleanly (§4d).

### Search, citations, Data Sources & offline (§5–§6)
- [ ] Search & reader show searched scope/edition and distinguish not-installed vs. no-match; resolver wired into search bar (§5a).
- [ ] `GET /api/search` defaults omitted `title` to `"all"`; CFR/Newsroom/U.S.C./FR/Constitution search filter, title-prefix, en-dash, `total`, `limit`, and standalone `part` bugs fixed (§5b).
- [ ] Uppercase U.S.C. citations (`26 U.S.C. 409A`), `uslm_html` `self.carry`, `plaw_html` `<sidenote>` tails, and `/api/resolve` FR route/appendix/LIKE bugs fixed (§5c).
- [ ] `#sf-text` sentinel stripping, Titles "All" count, topbar dropdown close + `dol_mode`, and Data Sources sort/empty-installed/stale-flag bugs fixed (§5d).
- [ ] Network-blocked browser test verifies figures & preambles or marks uncached items; "Update everything" renamed/aligned with actual scope (§6).

### Readers, Newsroom, keyboard, responsive & print (§7, §11)
- [ ] Cross-unit `xref-local`, Full Part scoped IDs, `enhanceDomAnchors` longest-first sorting, local `/usc/` ledger/peek, `peek.ts` `|full` cache key, Part TOC `[Reserved]` stepper & stalled previews, `findParagraphElement` reset, and Almanac empty-`all` tab fixed (§7a).
- [ ] Split-pane Back tab corruption, Swap/Full Part leaks, empty-`mainTabs` restore, `selection_tool.ts` Split Part & non-reader activation, `switchTitle()`/`ensureTreeLoaded()` race, `refreshLibrary`/`loadIntegrity`/`cfr_resolver` races, frozen non-CFR dock phase, and Home `jobsSeenActive` fixed (§7b).
- [ ] Newsroom/Agenda `routeSeq`/debounce races, Enforcement→FR tab filter carryover, `news:refresh` clobber, stuck empty `newsState.facets`, unthrottled "Load more", `.news-pop-foot` close, OSHA `abate_complete === 'Y'` / disabled button, and Home FR 0-count fallback fixed (§7c).
- [ ] Keyboard-only pass (search → cite → clip → return), visible focus rings on all form controls (WCAG 2.4.7), `pin_pop`/`popover`/`part_toc`/`rail` ARIA/focus fixes, mobile Chat input un-buried + wide split mobile override + missing CSS tokens, and `@media print` (split layout, `#main-tabs`/`.para-tools`, dark surfaces, `.table-wrap`) fixed and verified (§7d–§7f).
- [ ] `FEATURES.md` gains release-blocker and per-workflow acceptance fields (§11).

---

## What I verified vs. took on trust

**Verified directly in code:**
- **Workspaces & sync:** `workspaces_store.py:25-280`, `routers/workspaces.py:1-43`, `projects_store.ts:1-35`, `140-345`, `projects.ts:35-65`, `70-389`, `pin_pop.ts:20-195`, `reader_tabs.ts:320-365`, `selection_tool.ts:10-80`.
- **Security, sanitization, HTTP & CI:** `security.py:125-315`, `govinfo.py:1-111`, `fr_client.py:60-300`, `gov_http.py:45-165`, `usc_client.py:65-170`, `news_fr.ts:70-107`, `ui.ts:60-95`, `.github/scripts/generate_sbom.py:1-110`, `.github/scripts/scan_secrets.py:40-70`.
- **Ingest, builds, stores, library, sources & ops:** `ingest/uslm.py:25-220`, `build.py:200-335`, `445-605`, `usc_build.py:145-270`, `usc_store.py:115-305`, `usc_citations.py:25-100`, `constitution.py:200-335`, `plaw.py:185-205`, `240-280`, `335-405`, `525-560`, `agenda.py:210-535`, `fr_store.py:450-535`, `fr_build.py:90-265`, `310-365`, `400-465`, `store.py:40-575`, `library/disk.py:1-167`, `library/jobs.py:125-280`, `sources/db.py:50-160`, `sources/selection.py:130-160`, `sources/plan.py:50-310`, `backup.py:75-300`, `integrity.py:205-485`.
- **Renderers, citations, chat, news & routers:** `citations/parser.py:50-345`, `render/linkifier.py:250-285`, `render/uslm_html.py:140-220`, `render/plaw_html.py:50-75`, `resolve.py:45-80`, `routers/resolve.py:30-125`, `routers/reader.py:140-275`, `routers/usc.py:100-247`, `routers/corpora.py:45-184`, `routers/chat.py:1-48`, `chat.py:470-575`, `retrieval.py:230-280`, `news.py:905-980`, `routers/news.py:325-518`, `news_store.py:225-250`, `605-775`.
- **Frontend views, components, styles & browser tests:** `main.js:80-120`, `index.html:15-45`, `router.ts:35-175`, `nav.ts:75-345`, `545-575`, `api/client.ts:170-195`, `chat.ts:1-330`, `env_modal.ts:150-190`, `sidebar.ts:100-230`, `title_switcher.ts:40-65`, `295-380`, `corpora.ts:360-420`, `search_bar.ts:75-195`, `search.ts:30-300`, `split_pane.ts:25-45`, `200-240`, `430-750`, `cfr_resolver.ts:355-456`, `refs_popovers.ts:110-185`, `peek.ts:70-325`, `popover.ts:180-225`, `view_head.ts:20-45`, `part_toc.ts:285-315`, `355-395`, `rail.ts:50-70`, `news_activity.ts:115-165`, `transfer_dock.ts:60-242`, `reader.ts:80-110`, `reader_part.ts:160-220`, `reader_usc.ts:120-445`, `doc_utils.ts:90-125`, `215-240`, `535-556`, `ref_almanac.ts:180-215`, `core.ts:370-405`, `home.ts:218-240`, `695-855`, `1458-1478`, `1720-1795`, `2190-2240`, `library.ts:230-260`, `970-1085`, `data_sources.ts:330-385`, `495-560`, `integrity.ts:70-89`, `news.ts:240-450`, `885-1031`, `news_agenda.ts:180-245`, `390-430`, `news_case.ts:130-210`, `480-505`, `02_base.css:15-35`, `03_layout.css:70-88`, `07_reader.css:55-75`, `235-360`, `09_responsive.css:1-98`, `10_news.css:310-345`, `test_browser_parity.py:535-578`, `1150-1185`, `test_milestone3_browser.py:245-280`, `330-355`.

**Taken from `FEATURES.md` (already code-referenced there):**
- Figure URL mapping (`image_urls()` → `img.federalregister.gov`), 113th-Congress Public Law
  floor, and the 15/5 *needs-attention*/*gap* split.

**Checks observed:**
- Non-browser backend tests (`pytest tests -q` ignoring the 3 browser suites): `716 passed, 558 subtests`.
- Frontend unit tests (`npm test`): `27 passed`.
- Static checks: `ruff check app tests`, `mypy app`, `npx tsc --noEmit`, and `npm run lint` (`oxlint`) all passed with 0 errors.
- Playwright browser suites (`REQUIRE_BROWSER=1`) could not launch Chromium in this environment (Chromium binary unavailable at `/Users/gibdevlite/Library/Caches/ms-playwright/...`).
