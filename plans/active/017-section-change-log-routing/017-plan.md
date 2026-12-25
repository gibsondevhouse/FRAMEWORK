# Campaign 017: Section-Level Change Log & Upstream Routing

## Metadata

- Milestone: M8 — Hosted Feed Service · Automated Ingest, Follows & Chat-First Shell
- Linear issue: `DEV-151` (`[HOST-2]`)
- Domain: backend
- Lifecycle: architecture
- Status: ready
- Owner: TBD
- Source revision: `f0d1f45` (`dev`, after Campaign `016` merge)
- Target: `reader/app/changes_store.py` *(new)*, `reader/app/changes.py` *(new)*, `reader/app/migrate.py`, `reader/DATA_DICTIONARY.md`, `reader/app/build.py`, `reader/app/usc_build.py`, `reader/app/constitution.py`, `reader/app/fr_build.py`, `reader/app/plaw.py`, `reader/app/agenda.py`, `reader/app/ingest_schedule.py`, `reader/app/schemas.py`, `reader/app/routers/changes.py` *(new)*, `reader/app/main.py`, `reader/tests/test_changes.py` *(new)*, `reader/tests/test_api_snapshots.py`, `reader/tests/snapshots/get_changes.json` *(new)*, `reader/tests/snapshots/route_inventory.json`, `reader/API.md`, `CLAUDE.md`, `README.md`, `reader/README.md`
- Branch or PR: `feat/c017-section-change-log-routing`
- Depends on: `016` (`merged` on `dev` in `f0d1f45`)
- Line budget: 1,750 changed lines (950 + 800)

## Description

Compute a normalized per-section content hash on every promoted corpus build, diff it against the previous edition's baseline, and append real legal changes (`added` | `amended` | `removed`) to one global, queryable `changes.sqlite3` store — while routing upstream documents to the titles they cite (Federal Register → cited CFR titles, Public Laws → cited U.S.C. titles, Unified Agenda → target CFR titles). Whitespace and formatting/link-markup noise are normalized away so editorial markup churn never triggers false alerts. First builds record baselines only (zero change rows), failed/partial builds emit nothing, and interrupted reruns stay strictly idempotent.

## Source evidence

- Linear milestone `122a068d-4036-40cf-b65a-f87489f9c75b` — `DEV-151` (`[HOST-2]`).
- `reader/app/ingest_schedule.py`:
  - `build_target(target, check, now)` (L509) dispatches `cfr`, `usc`, `fr`, `constitution`, `plaw`, `agenda`.
  - `process_target(target, now, dry_run)` (L553) runs `snapshot_target` → `build_target` → `integrity_gate` → `discard_snapshots`. **Change recording under the scheduler must happen only after `integrity_gate` passes and `discard_snapshots` succeeds.**
- `reader/app/build.py`: `verify_staged_store` (L250), `_swap_paired` (L312), `build` (L354; partial installs pass `scope`).
- `reader/app/usc_build.py`: `build` (L83; reuses `verify_staged_store` and `_swap_paired`).
- `reader/app/constitution.py`: `build` (L190).
- `reader/app/fr_build.py`: `build` (L238) and `update` (L334).
- `reader/app/plaw.py`: `build` (L315) and `update` (L355).
- `reader/app/agenda.py`: `build` (L267) and `update` (L305).
- `reader/app/migrate.py`: `KINDS` (L187) holds `StoreKind` entries (`cfr`, `usc`, `fr`, `news`, `constitution`, `plaw`, `agenda`, `sources`, `workspaces`, `accounts`); writers call `migrate.ensure(kind, path)` before opening, reads never migrate.
- `reader/app/schema_doc.py`: regenerates and `--check`s `reader/DATA_DICTIONARY.md` from the schemas.
- `reader/app/ids.py`: canonical IDs and `to_route(...)` deep-link builders.
- `reader/app/main.py`: `calendar_routes.router` mounted at L145, before `resolve_routes.router` (L147), `workspaces_routes.router` (L149), and `/api/{title}` routers (L150–153).
- Contracts: `AGENTS.md` #2 (`route_inventory.json` + API goldens), #3 (router mount order, whole-module imports), #4 (`HermeticTestCase`), #5 (`migrate.ensure`, `DATA_DICTIONARY.md` pinned, read-only connections), #10 (no secrets in summaries/logs).

## Scope

### Stage 001 — `changes.sqlite3` Store, Hasher, Diff Engine & Upstream Routing (950 lines)
- Create `reader/app/changes_store.py` *(new)* with `SCHEMA_VERSION = 1` and tables:
  - `corpus_baselines(corpus, unit, edition, section_count, baselined_at, PRIMARY KEY (corpus, unit))`
  - `section_baselines(corpus, unit, section_id, content_hash, heading, part_id, edition, PRIMARY KEY (corpus, unit, section_id))`
  - `changes(id INTEGER PRIMARY KEY AUTOINCREMENT, corpus, unit, section_id, part_id, kind, edition_from, edition_to, source_corpus, source_id, route, summary, detected_at, UNIQUE (corpus, unit, section_id, kind, edition_to, source_corpus, source_id))` (plus lookup indexes on `(corpus, unit, detected_at DESC)` and `(corpus, unit, section_id)`)
  - `upstream_seen(source_corpus, source_id, first_seen_at, PRIMARY KEY (source_corpus, source_id))`
  - Helpers: `db_path()`, `connect(readonly=...)` (calling `migrate.ensure("changes", path)` on write), `read_con()`, `query_changes(...)`.
- Register `StoreKind("changes", "Section change log", "changes.sqlite3", "inplace", _changes_schema)` in `reader/app/migrate.py` and regenerate `reader/DATA_DICTIONARY.md` via `python -m app.schema_doc`.
- Create `reader/app/changes.py` *(new)*:
  - `normalize_text(text: str) -> str` (strips XML/HTML tags/link markup if present, unescapes entities, collapses whitespace/line breaks) and `content_hash(text: str) -> str` (SHA-256 hex of normalized text).
  - `record_corpus_diff(corpus, unit, edition_to, sections, *, detected_at=None) -> dict` — reads `corpus_baselines` + `section_baselines`; first build writes baseline only (`baselined=True`, 0 rows inserted into `changes`); subsequent builds compute `added` / `amended` / `removed`, generate deterministic one-line summaries (no LLM), build canonical `route` via `app/ids.py`, insert via `INSERT OR IGNORE` (idempotent on crash-and-rerun), update baselines atomically in one SQLite transaction.
  - Upstream routing helpers: `record_fr_routing(...)` (FR document → cited CFR titles via `document_cfr`), `record_plaw_routing(...)` (Public Law → cited U.S.C. titles via `law_usc_links` / citations), `record_agenda_routing(...)` (Agenda entry → target CFR titles via `cfr_json`). First run for a `source_corpus` baselines `upstream_seen` without flooding `changes`; incremental updates emit `kind='cited'` (or `added`? — keep `kind` clearly scoped: `added` | `amended` | `removed` | `upstream_ref` or check `DEV-151` text: keep `kind` strictly `added` | `amended` | `removed` for section diffs and `routed` for upstream documents, using `source_corpus` = `fr` | `plaw` | `agenda` and `source_id` = doc number / law id / RIN).
  - `record_target(target, edition_after)` helper reading the newly promoted store on disk and dispatching to `record_corpus_diff` or the matching upstream routing helper.
- Wire `record_changes: bool = True` into `build.py` (whole-title builds only; **never** emit diffs when `scope is not None`), `usc_build.py`, `constitution.py`, `fr_build.py`, `plaw.py`, and `agenda.py`.
- Wire `ingest_schedule.py`: `build_target` passes `record_changes=False` (or skips direct recording) and `process_target` invokes `changes.record_target(...)` **only after** `integrity_gate(target)` returns `None` and `discard_snapshots(target)` completes.

### Stage 002 — `GET /api/changes` API, Snapshots, Hermetic Tests & Docs (800 lines)
- Add Pydantic models (`ChangeItem`, `ChangesResponse`) to `reader/app/schemas.py`.
- Create `reader/app/routers/changes.py` *(new)* exposing `GET /api/changes` with filters: `corpus`, `unit`, `section_id`, `since` (ISO date or timestamp), `kind`, `source_corpus`, `limit` (default 50, max 200), `offset` (default 0). Missing `changes.sqlite3` returns `200` with `{total: 0, offset, limit, changes: []}`. Mount in `reader/app/main.py` after `calendar_routes.router` and before `resolve_routes.router` (whole-module import per Contract #3).
- Update `reader/tests/test_api_snapshots.py`, refresh `reader/tests/snapshots/route_inventory.json`, and record `reader/tests/snapshots/get_changes.json` with `UPDATE_SNAPSHOTS=1`.
- Add `reader/tests/test_changes.py` inheriting `HermeticTestCase` covering:
  - First build of CFR / U.S.C. / Constitution writes baseline only (0 rows in `changes`).
  - Whitespace-only / link-markup-only changes produce 0 `amended` rows.
  - Added, amended, and removed sections produce exact rows with canonical `route` and deterministic one-line `summary`.
  - Crash-between-record-and-swap + rerun yields exactly 1 set (idempotency via `UNIQUE` + `INSERT OR IGNORE`).
  - Partial CFR build (`scope is not None`) emits 0 change rows.
  - Failed build or failing `integrity_gate` inside `ingest_schedule.process_target` emits 0 change rows.
  - Upstream routing for FR → CFR, Public Law → U.S.C., and Agenda → CFR (first-run baseline emits 0; incremental emits routed rows once).
  - `GET /api/changes`: missing store → empty 200, filter combinations, "what changed in Title 29 since a date" single-query path, pagination, and 422 on invalid parameters.
- Update `reader/DATA_DICTIONARY.md` (via `python -m app.schema_doc`), `reader/API.md`, `CLAUDE.md`, `README.md`, and `reader/README.md`.

## Out of scope

- Whole-title follows, `follow_seen` watermarks, subscriber feed UI (`#/feed`), and Follow buttons (Campaign `018` / `DEV-152`).
- Chat-first shell, persistent threads, corpus mini-app cards, multi-provider/BYOK, Perplexity (Campaigns `019`–`022`).
- Full word-level HTML diffing (stored prose diffs) — M8 requires content-hash detection and deterministic one-line summaries; full redline diffs are out of scope here.
- Frontend UI changes (`reader/static/dist/` is untouched in this campaign).

## Target behavior

After any promoted whole-title corpus update, `GET /api/changes?corpus=cfr&unit=29&since=YYYY-MM-DD` returns every added, amended, and removed section plus routed Federal Register documents citing Title 29 in a single indexed SQLite query, with canonical reader deep links and deterministic one-line summaries — with zero false positives from markup/whitespace churn, zero rows from first builds or failed/partial builds, and full rerun idempotency.

## Effects

- Data and migration: Adds new store `data/changes.sqlite3` registered in `app/migrate.py` (`StoreKind("changes", ...)`) and pinned in `reader/DATA_DICTIONARY.md` via `python -m app.schema_doc`. No migrations to existing corpus DBs.
- Security and authorization: `GET /api/changes` is read-only and follows `LocalTrustMiddleware` / `HostedAuthMiddleware` (same posture as `/api/calendar`; no public-path entry). Summaries are derived deterministically from local record fields (no LLM, no external calls).
- Backup note: `changes.sqlite3` is derivable/append-only corpus history; full backups already include every `*.sqlite3` in `DATA_DIR` (`backup.py --only critical` remains accounts/workspaces/sources until `018`/`019`).
- Failure and recovery: If `changes.sqlite3` recording fails after a corpus promotion in `ingest_schedule`, log/alert without corrupting the already-promoted corpus DB; rerunning `changes.record_target(...)` is idempotent.

## Acceptance criteria

- [ ] `changes.sqlite3` registered in `app/migrate.py` and `reader/DATA_DICTIONARY.md` passes `python -m app.schema_doc --check`.
- [ ] First build writes baseline only (0 rows in `changes`); whitespace/link-markup-only changes emit 0 rows; partial CFR builds emit 0 rows; failed/integrity-rejected builds emit 0 rows.
- [ ] Added/amended/removed rows include canonical `route` deep link and one-line `summary`; rerun after interruption yields exactly 1 set of rows.
- [ ] FR → CFR, Public Law → U.S.C., and Agenda → CFR upstream routing emit routed rows once after baseline.
- [ ] `GET /api/changes` is mounted before `/api/{title}`, pinned in `route_inventory.json` and `get_changes.json`, and returns 200 empty when `changes.sqlite3` is absent.
- [ ] `ruff check app tests`, `mypy app`, `python -m app.schema_doc --check`, `tests/test_changes.py`, `tests/test_api_snapshots.py`, and the full non-browser pytest suite pass.
- [ ] `reader/API.md`, `CLAUDE.md`, `README.md`, and `reader/README.md` are updated.

## Risks

- **Partial CFR titles:** Never compare a partial `scope` build against a full-title baseline (it would falsely mark every un-downloaded section `removed`). Guard explicitly with `scope is None` in `build.py` and check `meta.scope` in `ingest_schedule`.
- **Re-recording existing snapshots:** `route_inventory.json` changes intentionally to include `GET /api/changes`; no other snapshot should drift.
- **SQLite lock contention:** Both `build.py` and `ingest_schedule.py` write `changes.sqlite3`; keep writes short inside a single transaction with `timeout=5.0` and `PRAGMA busy_timeout=5000`.
- **Duplicate routing on FR re-fetch:** `upstream_seen` prevents re-emitting already-routed documents when `fr_build.update()` or `plaw.update()` re-reads overlapping windows.

## Rollback

Revert the PR and delete `DATA_DIR/changes.sqlite3` if needed. Existing corpus databases and `016` scheduler behavior are unaffected.
