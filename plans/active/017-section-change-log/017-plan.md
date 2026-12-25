# Campaign 017: Section-Level Change Log & Upstream Routing

## Metadata

- Milestone: M8 — Hosted Feed Service · Automated Ingest, Follows & Chat-First Shell
- Linear issue: `DEV-151` (`[HOST-2]`)
- Domain: backend
- Lifecycle: validation
- Status: pr-ready
- Owner: TBD
- Source revision: `8f31573` (`dev`, after Campaign `016` merged at `f0d1f45` and archived under `plans/merged/016-automated-hosted-ingest/`)
- Target: `reader/app/changes_store.py` *(new)*, `reader/app/changes.py` *(new)*, `reader/app/migrate.py`, `reader/app/schema_doc.py`, `reader/app/backup.py`, `reader/app/build.py`, `reader/app/usc_build.py`, `reader/app/constitution.py`, `reader/app/fr_build.py`, `reader/app/plaw.py`, `reader/app/agenda.py`, `reader/app/ingest_schedule.py`, `reader/DATA_DICTIONARY.md`, `reader/tests/store_baselines.json`, `reader/tests/test_migrate.py`, `reader/tests/test_changes.py` *(new)*, plus merge-order docs (`CLAUDE.md`, `README.md`, `reader/README.md`)
- Branch or PR: `feat/c017-section-change-log`
- Depends on: `016` (`merged` on `dev` at `f0d1f45`)
- Line budget: 1,500 changed lines (800 + 700)

## Description

Compute a normalized per-section content hash for CFR and U.S.C. sections at build time, diff against the previous edition's baseline, and append real legal changes (`added` | `amended` | `removed`) to ONE global append-only `changes.sqlite3` store — one computation serving every future follower. Also route upstream documents to the titles they cite (Federal Register → cited CFR titles, Public Laws → cited U.S.C. titles, Unified Agenda → target CFR titles) using existing citation/link tables. Formatting-only edits (whitespace, link markup) are normalized away so they never emit false rows. First builds write baselines only (zero change rows), failed or partial builds emit nothing, and killed-and-rerun updates are strictly idempotent.

**Zero new HTTP routes** in this campaign (`main.py`, `schemas.py`, `route_inventory.json`, and all frontend files stay untouched) so Campaign `017` runs cleanly in parallel with Campaign `019`. Campaign `018` (`DEV-152`) consumes `changes_store.query_changes(...)` and exposes the subscriber feed API and UI.

## Source evidence

- Linear issue `DEV-151` (`[HOST-2]`, Milestone `122a068d-4036-40cf-b65a-f87489f9c75b`).
- `reader/app/ingest_schedule.py:509` — `build_target(target, check, now)` dispatches `cfr`, `usc`, `fr`, `constitution`, `plaw`, `agenda`.
- `reader/app/ingest_schedule.py:553` — `process_target(target, now, dry_run)` runs `snapshot_target` → `build_target` → `integrity_gate` → `discard_snapshots`. Change recording runs **only after** `integrity_gate(target)` returns `None` and `discard_snapshots(target)` finishes.
- `reader/app/build.py:47` — CFR `sections` table (`id`, `kind`, `ord`, `part`, `label`, `title`, `reserved`, `path`, `ecfr_path`, `xml`, `text`); `build.py:250` `verify_staged_store`, `build.py:312` `_swap_paired`, `build.py:354` `build`, `build.py:374` `_build_impl` (`scope is not None` branches at lines `428`, `456`, `460`, `489`, `605`), `build.py:631` `verify_staged_store(tmp_db, tree, corpus="cfr")`.
- `reader/app/usc_store.py:35` — U.S.C. `sections` table (`id`, `identifier`, `kind`, `ord`, `chapter`, `label`, `heading`, `path`, `status`, `xml`, `text`, `source_credit`).
- `reader/app/usc_build.py:83` — `build(...)`, `usc_build.py:196` imports `_swap_paired, verify_staged_store`, `usc_build.py:197` `verify_staged_store(db_tmp, tree, corpus="usc")`.
- `reader/app/constitution.py:44` — Constitution `units` table; `constitution.py:190` `build(...)`.
- `reader/app/fr_store.py:103` — `document_cfr(document_number, title, part, section, source)` with index `document_cfr_lookup` (`fr_store.py:111`).
- `reader/app/plaw.py:57` — `law_usc` table with index `law_usc_by_section` (`plaw.py:61`); `plaw.py:315` `build(...)`, `plaw.py:355` `update(...)`.
- `reader/app/agenda.py:55` — `entries.cfr_json` column; `agenda.py:267` `build(...)`, `agenda.py:305` `update(...)`.
- `reader/app/citations/parser.py` & `reader/app/ids.py` — canonical citation grammar and `to_route(...)` deep-link builders (reused, never duplicated).
- `reader/app/migrate.py:187` — `KINDS: dict[str, StoreKind]`; `migrate.py:222` `MIGRATIONS: dict[str, list[Migration]]`.
- `reader/app/schema_doc.py:35` — `STORES` registry driving `reader/DATA_DICTIONARY.md` (`python -m app.schema_doc --check`).
- `reader/app/backup.py:46` — `CRITICAL_KINDS = frozenset({"accounts", "workspaces", "sources"})`; `backup.py:77` `store_kind(name)` automatically recognizes every non-`{N}` store registered in `migrate.KINDS`.
- `reader/tests/test_migrate.py:30,40,156,193,223,318` — asserts `set(migrate.MIGRATIONS) == set(migrate.KINDS)`, `set(BASELINES) - {"_note"} == set(migrate.KINDS)`, and checks `db_path()` alignment for each store.
- `reader/tests/store_baselines.json` — frozen schema baseline keys: `cfr`, `usc`, `fr`, `news`, `constitution`, `plaw`, `agenda`, `sources`, `workspaces`, `accounts`.

## Scope

### Stage 001 — `changes.sqlite3` Store, Hasher, Diff Engine & Upstream Routing (800 lines)
- **Part 001 (280 lines):** Create `reader/app/changes_store.py` (`SCHEMA_VERSION = 1`, tables `corpus_baselines`, `section_baselines`, `changes`, `upstream_seen`; every key/source column on `changes` is `NOT NULL DEFAULT ''` with sentinel values: section rows use `source_corpus='corpus'`, `source_id=section_id`; routed rows use `section_id=''`, `edition_from=''`, `edition_to=''` — SQLite `UNIQUE` treats NULLs as distinct, so non-NULL sentinels are what make `INSERT OR IGNORE` truly idempotent; `db_path()`, `connect(readonly=...)`, `read_con()`, `query_changes(...)`). Register `StoreKind("changes", "Section change log", "changes.sqlite3", "inplace", _changes_schema)` in `reader/app/migrate.py` (`KINDS` + `MIGRATIONS`), add `"changes"` to `reader/app/schema_doc.py` `STORES` **and one `TABLES["changes"]` line per new table** (`tests/test_schema_doc.py` fails when any table lacks a description), add `"changes"` baseline to `reader/tests/store_baselines.json`, add `"changes"` to hardcoded lists in `reader/tests/test_migrate.py`, and regenerate `reader/DATA_DICTIONARY.md` with `python -m app.schema_doc`.
- **Part 002 (290 lines):** Create `reader/app/changes.py` with:
  - Exact normalization rule `normalize_text(text)`: strip bounded HTML/XML tags (`<[^>]{0,200}>`; also tolerate malformed text so a literal `<` never swallows a paragraph), strip inline hyperlink attributes/anchors while keeping visible text, unescape HTML entities (`html.unescape`), convert Unicode dashes/non-breaking spaces to ASCII equivalents, lowercase? **No — preserve case** (legal capitalization can carry meaning, e.g. defined terms or proper nouns), collapse all whitespace runs to single ASCII space, and strip leading/trailing whitespace.
  - `content_hash(text) -> str`: SHA-256 hex digest of UTF-8 encoded `normalize_text(text)`.
  - Deterministic one-line summary builder `summarize_change(kind, label, old_text, new_text)` (no LLM): e.g. `"§ 1910.132 — amended: added paragraph (h)(3)"`, `"§ 1910.132 — amended: removed paragraph (b)(2)"`, `"§ 1910.132 — amended: text revised"`, `"§ 1910.135 — added"`, `"§ 1910.135 — removed"`. Detects paragraph-marker additions/removals using `re.compile(r"\([a-z0-9]+\)", re.I)` / leading line markers when possible, with clean fallback.
  - `record_corpus_diff(corpus, unit, edition_to, sections, *, detected_at=None) -> dict`: first build writes `corpus_baselines` + `section_baselines` only (`baselined=True`, 0 `changes` rows); later builds compute `added` / `amended` / `removed`, attach canonical section ID and deep-link `route` via `app/ids.py`, insert via `INSERT OR IGNORE` under `UNIQUE (corpus, unit, section_id, kind, edition_to, source_corpus, source_id)` using non-NULL sentinel values (section rows: `source_corpus='corpus'`, `source_id=section_id`; routed rows: `section_id=''`, `edition_from=''`, `edition_to=''`) so SQLite's NULL-distinct `UNIQUE` semantics cannot let duplicates through, and atomically update baselines in one SQLite transaction.
- **Part 003 (230 lines):** Add upstream routing helpers to `reader/app/changes.py`:
  - `record_fr_routing(...)`: reads `fr_store.document_cfr` joined with `documents` → routes each newly seen FR document to its cited CFR titles (`corpus="cfr"`, `unit=str(title)`, `kind="routed"`, `source_corpus="fr"`, `source_id=document_number`).
  - `record_plaw_routing(...)`: reads `plaw.law_usc` joined with `laws` → routes each newly seen Public Law to its cited U.S.C. titles (`corpus="usc"`, `unit=str(title)`, `kind="routed"`, `source_corpus="plaw"`, `source_id=law_id`).
  - `record_agenda_routing(...)`: reads `agenda.entries.cfr_json` (newest edition only) → routes each newly seen RIN/edition entry to target CFR titles (`corpus="cfr"`, `unit=str(title)`, `kind="routed"`, `source_corpus="agenda"`, `source_id=f"{rin}:{edition}"`).
  - First run per `source_corpus` populates `upstream_seen` only (0 historical flood rows); incremental runs insert via `INSERT OR IGNORE`.
  - `record_target(target, edition_after)` dispatcher reading the newly promoted store on disk and skipping partial CFR titles (`meta.scope` present).

### Stage 002 — Builder/Scheduler Integration, Hermetic Tests & Docs (700 lines)
- **Part 001 (260 lines):** Wire `record_changes: bool = True` into `build.py` (skip when `scope is not None` — lines `428`/`605` — and record only after `_swap_paired` succeeds), `usc_build.py` (after `_swap_paired`), `constitution.py` (`build`), `fr_build.py` (`build`/`update`), `plaw.py` (`build`/`update`), and `agenda.py` (`build`/`update`). Wire `ingest_schedule.py`: `build_target` (`L509`) passes `record_changes=False`; `process_target` (`L553`) calls `changes.record_target(target, edition_after)` **only after** `integrity_gate(target)` returns `None` and `discard_snapshots(target)` succeeds. Log/alert on change-log error without rolling back an already-verified corpus promotion.
- **Part 002 (440 lines):** Create `reader/tests/test_changes.py` (`HermeticTestCase`, zero network, temp `DATA_DIR`):
  - First build of CFR, U.S.C., and Constitution writes baseline only (0 `changes` rows).
  - Whitespace-only and HTML/XML link-markup-only edits emit 0 `amended` rows.
  - Added, amended (including paragraph `(h)(3)` summary check), and removed sections emit exact rows with canonical `section_id` and `route`.
  - Crash-between-record-and-swap + rerun yields exactly 1 set of rows (idempotent `UNIQUE` + `INSERT OR IGNORE`).
  - Partial CFR build (`scope is not None`) emits 0 rows.
  - Failed build and failing `integrity_gate` inside `ingest_schedule.process_target` emit 0 rows.
  - Upstream routing: FR → CFR, Public Law → U.S.C., Agenda → CFR (baseline 0 rows; incremental emits once; re-read emits 0 duplicates).
  - Single indexed query check (`EXPLAIN QUERY PLAN`) for "what changed in Title 29 since `<date>`".
  - `backup.create()` + `backup.verify()` + `backup.restore()` round-trip covers `changes.sqlite3`.
  - Update merge-order docs: `CLAUDE.md`, `README.md`, `reader/README.md`.

## Out of scope

- Any new HTTP route or router (zero edits to `app/main.py`, `app/schemas.py`, `tests/snapshots/route_inventory.json`). Campaign `018` (`DEV-152`) exposes the subscriber feed API and UI.
- Whole-title follows, `follow_seen` watermarks, and `#/feed` UI (Campaign `018`).
- Chat-first shell, persistent threads, corpus mini-app cards, BYOK, Perplexity (Campaigns `019`–`022`).
- Any frontend source or `reader/static/dist/` edit.
- Full word-level redline HTML diffs (content-hash detection + deterministic one-line summary only).

## Target behavior

Every promoted whole-title CFR, U.S.C., or Constitution build (whether via `ingest_schedule.py` or manual CLI) updates `data/changes.sqlite3` atomically: first builds write a silent baseline, subsequent builds emit idempotent `added` / `amended` / `removed` rows with canonical section IDs, deep-link routes, and deterministic one-line summaries, ignoring whitespace/markup-only churn. Incremental FR, Public Law, and Agenda updates route upstream citations to their target titles. Querying "what changed in Title 29 since `<date>`" is a single indexed query on `changes.sqlite3`.

## Effects

- **Data and migration:** Adds new store `data/changes.sqlite3` (`StoreKind("changes", ...)`, `SCHEMA_VERSION = 1`), registered in `migrate.KINDS`/`MIGRATIONS`, `schema_doc.STORES`, `tests/store_baselines.json`, `tests/test_migrate.py`, and `reader/DATA_DICTIONARY.md`. No migrations to existing corpus DBs.
- **Backup:** Full backups (`app.backup.create()`) automatically archive `changes.sqlite3` via `migrate.KINDS` lookup in `backup.store_kind(name)` (`backup.py:77`). `CRITICAL_KINDS` stays `{"accounts", "workspaces", "sources"}` (no change to `backup.py:46` — avoids colliding with Campaign `019`).
- **Security and authorization:** Zero HTTP surface added; zero external network calls; zero secrets touched; summaries use deterministic local record fields (no LLM).
- **Failure and recovery:** Failed, partial, or integrity-rejected builds never write to `changes.sqlite3`. If recording fails after a verified promotion, the corpus DB remains live and alerting logs the error; re-running `changes.record_target(...)` is idempotent.
- **Resource usage:** Single SHA-256 pass over section text per promoted edition; negligible RAM overhead because sections stream from the staged/promoted SQLite DB.

## Acceptance criteria

- [x] `changes.sqlite3` is registered in `migrate.KINDS` & `MIGRATIONS`, `schema_doc.STORES`, `tests/store_baselines.json`, and `tests/test_migrate.py`; `python -m app.schema_doc --check` passes.
- [x] First build writes baseline only (0 rows in `changes`); whitespace/link-markup-only edits emit 0 rows; partial CFR builds emit 0 rows; failed and integrity-rejected builds emit 0 rows.
- [x] Added/amended/removed rows include canonical `section_id`, deep-link `route`, and deterministic one-line `summary` (including paragraph detection for `"§ 1910.132 — amended: added paragraph (h)(3)"`); interrupted rerun yields exactly 1 set of rows.
- [x] FR → CFR (`fr_store.document_cfr`), Public Law → U.S.C. (`plaw.law_usc`), and Agenda → CFR (`agenda` `cfr_json`) route upstream documents once after baseline.
- [x] Single indexed query returns "what changed in Title 29 since `<date>`" (verified with `EXPLAIN QUERY PLAN` in `test_changes.py`).
- [x] Full `app.backup` round-trip includes `changes.sqlite3`.
- [x] Zero HTTP routes, frontend files, `main.py`, `schemas.py`, `chat.py`, `accounts.py`, or `hosted.py` touched.
- [x] `ruff check app tests`, `mypy app`, `python -m app.schema_doc --check`, `tests/test_changes.py`, `tests/test_migrate.py`, and full non-browser pytest suite pass.

## Decisions taken

1. **Dedicated `changes.sqlite3` store** (instead of adding tables to every `title-*.sqlite3` or `fr.sqlite3`): satisfies "one global append-only change log" so "what changed in Title 29 since `<date>`" is one indexed query across both section diffs and routed upstream documents, and avoids migrating 50+ per-title databases.
2. **Zero HTTP routes in `017`**: Campaign `018` owns the feed/follows API and UI; keeping `017` route-free eliminates any merge conflict with `019` on `main.py`, `schemas.py`, and `route_inventory.json`.
3. **Preserve case during hash normalization**: only tags/link markup, HTML entities, Unicode dash/NBSP variants, and whitespace runs are normalized; case is preserved because capitalization carries legal meaning.
4. **Do NOT add `"changes"` to `backup.CRITICAL_KINDS`**: `changes.sqlite3` is included in full backups automatically via `store_kind()`, while `--only critical` stays reserved for subscriber-irreplaceable state (`accounts`, `workspaces`, `sources`, and `019`'s `chats`). This also prevents merge conflicts with `019` on `backup.py:46`.
5. **Post-integrity-gate recording in `ingest_schedule.py`**: `build_target` passes `record_changes=False`, and `process_target` records diffs only after `integrity_gate(target)` returns `None` and `discard_snapshots(target)` succeeds.

## Assumptions confirmed by operator

All four confirmed on 2026-12-25 before implementation: no HTTP endpoint in `017` (`018` owns the feed API); include the Constitution alongside CFR and U.S.C.; `changes.sqlite3` in full backups only (not `CRITICAL_KINDS`); deterministic paragraph-marker summaries with `"text revised"` fallback.

## Parallel-safe file map

**Code files owned exclusively by Campaign `017` (zero overlap with Campaign `019`):**
- `reader/app/changes_store.py` *(new)*
- `reader/app/changes.py` *(new)*
- `reader/app/build.py`
- `reader/app/usc_build.py`
- `reader/app/constitution.py`
- `reader/app/fr_build.py`
- `reader/app/plaw.py`
- `reader/app/agenda.py`
- `reader/app/ingest_schedule.py`
- `reader/tests/test_changes.py` *(new)*

**Explicitly untouched (owned by `019` or unrelated):** `reader/frontend/**`, `reader/static/dist/**`, `reader/app/chat.py`, `reader/app/routers/chat.py`, `reader/app/accounts.py`, `reader/app/hosted.py`, `reader/app/main.py`, `reader/app/schemas.py`, `reader/app/backup.py`, `reader/tests/snapshots/route_inventory.json`.

**Additive merge-order registries & docs (both `017` and `019` append distinct entries; trivial rebase):**
- `reader/app/migrate.py` (`KINDS` + `MIGRATIONS` — `017` adds `"changes"`, `019` adds `"chats"`)
- `reader/app/schema_doc.py` (`STORES` — `017` adds `"changes"`, `019` adds `"chats"`)
- `reader/DATA_DICTIONARY.md` (regenerate via `python -m app.schema_doc` after merge)
- `reader/tests/store_baselines.json` (`017` adds `"changes"`, `019` adds `"chats"`)
- `reader/tests/test_migrate.py` (`017` adds `"changes"`, `019` adds `"chats"`)
- `CLAUDE.md`, `README.md`, `reader/README.md`, `plans/*` indexes

**Collision check:** Zero overlapping code files between Campaign `017` and Campaign `019`; registry/doc files are purely additive entries for distinct store keys (`"changes"` vs. `"chats"`).

## Risks

- **Partial CFR titles:** Never diff a partial `scope` build against a full-title baseline (it would emit false `removed` rows for every un-downloaded section). Guard with `scope is None` in `build.py` and check `meta.scope` in `ingest_schedule.py`.
- **SQLite contention:** Keep `changes.sqlite3` transactions short with `timeout=5.0` and `PRAGMA busy_timeout=5000`.
- **Upstream re-reads:** `upstream_seen` prevents duplicate routed rows when `fr_build.update()` or `plaw.update()` re-reads overlapping windows.

## Rollback

Revert the PR and remove `DATA_DIR/changes.sqlite3`. No existing corpus database schema is modified, and Campaign `016`'s scheduler continues unchanged.

## Evidence

- Branch `feat/c017-section-change-log` from `afd3906` (`dev` with 016 merged + 017/019 plan fixes).
- `../.venv/bin/python -m pytest tests/test_changes.py -q` -> 14 passed.
- `../.venv/bin/ruff check app tests` -> All checks passed!; `../.venv/bin/mypy app` -> Success: no issues found in 104 source files; `../.venv/bin/python -m app.schema_doc --check` -> DATA_DICTIONARY.md is up to date.
- `../.venv/bin/python -m pytest tests -q --ignore=tests/test_browser_parity.py --ignore=tests/test_milestone2_browser.py --ignore=tests/test_milestone3_browser.py --ignore=tests/test_hosted_browser.py` -> 914 passed, 573 subtests passed.
- Zero edits to `main.py`, `schemas.py`, `route_inventory.json`, `chat.py`, `accounts.py`, `hosted.py`, `backup.py`, frontend or `static/dist/`.
