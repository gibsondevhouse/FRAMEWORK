# Stage 001: Calendar Backend API & Federal Register Date Aggregation

- Campaign: [010](../010-plan.md)
- Linear issue: `DEV-144` (`[CAL-1]`)
- Status: push-ready
- Depends on: none
- Line budget: 1,000 changed lines (380 + 300 + 320)

## Description

Build the read-only calendar aggregation module (`reader/app/calendar.py`), Pydantic response schemas, and `GET /api/calendar` mounted ahead of the `/api/{title}` routers, backed by hermetic tests, a payload golden and the docs updates.

## Entry state

- `fr.sqlite3` (`documents`, `document_cfr`) and `osha_news.sqlite3` (`articles`) exist as documented in `reader/DATA_DICTIONARY.md`. `documents` has `publication_date`, `effective_on`, `comments_close_on` and **no** `scheduled_on`; `articles` is keyed by `guid` (`fr:{document_number}`) and has `scheduled_on` on Public Inspection rows only.
- No `/api/calendar` route, `app/calendar.py`, or calendar view exists.

## Exit state

- `GET /api/calendar` returns `{reference_date, start, end, events[]}` with stable event ids and the filters in `010-plan.md`, reading only through `fr_store.read_con()` / `news_store.read_con()`.
- `route_inventory.json` and `tests/snapshots/get_calendar.json` record the route and payload; `reader/API.md`, `CLAUDE.md`, `README.md` and `reader/README.md` document it.
- `reader/tests/test_calendar.py` passes hermetically with zero network calls.

## Scope and exclusions

- In scope: `app/calendar.py`, `app/schemas.py`, `app/routers/calendar.py`, `app/main.py`, `tests/test_calendar.py`, `tests/test_api_snapshots.py`, `tests/snapshots/get_calendar.json`, `tests/snapshots/route_inventory.json`, `reader/API.md`, `CLAUDE.md`, `README.md`, `reader/README.md`.
- Excluded: frontend (`Stage 002`), `GET /api/calendar/summary` and `.ics` export (`011`, `012`), Unified Agenda and Public Laws (`012`), indexes and migrations.

## Target files and modules

- `reader/app/calendar.py` *(new)*
- `reader/app/routers/calendar.py` *(new)*
- `reader/app/schemas.py`
- `reader/app/main.py`
- `reader/tests/test_calendar.py` *(new)*
- `reader/tests/test_api_snapshots.py`
- `reader/tests/snapshots/get_calendar.json` *(new)*
- `reader/tests/snapshots/route_inventory.json`
- `reader/API.md`, `CLAUDE.md`, `README.md`, `reader/README.md`

## Contracts preserved

- `AGENTS.md` #2 (`route_inventory.json`, API payload golden), #3 (mount order, whole-module imports), #4 (`HermeticTestCase`), #5 (read-only store connections; zero migrations), #8 (no network).

## Validation

- `cd reader && ../.venv/bin/python -m pytest tests/test_calendar.py -v`
- `cd reader && ../.venv/bin/python -m pytest tests/test_api_snapshots.py -q`
- `cd reader && ../.venv/bin/ruff check app tests && ../.venv/bin/mypy app`
- `make check`

## Evidence

- Commits: `2569b3a` (`feat(calendar): add read-only FR date aggregation and deduplication`), `39f5951` (`feat(api): mount GET /api/calendar before title routers`), `d039fb8` (`test(calendar): add hermetic unit and API tests for GET /api/calendar`).
- `pytest tests/test_calendar.py -q` → **22 passed** (missing stores, ET date line, defaults, every filter, PI overlay, published-document precedence, newsroom fallback, `dol_osha` exclusion, inclusive bounds, id format, ordering, 422s).
- `pytest tests/test_api_snapshots.py -q` → **23 passed**; `tests/snapshots/get_calendar.json` recorded with `UPDATE_SNAPSHOTS=1` (two seeded events, `reference_date` normalized as a volatile key in `tests/snapshot_utils.py`) and `route_inventory.json` now pins `GET /api/calendar` ahead of the title routers.
- Non-browser suite: `pytest tests -q --ignore=…browser suites` → **838 passed, 563 subtests**; `ruff check app tests` clean; `mypy app` → no issues in 92 source files.
- Timing (real local news cache, no FR corpus installed here): 93 events across 2026 in **20.0 ms**, the December window in **4.3 ms**. Full-corpus timing remains unmeasured (no `fr.sqlite3` in this checkout); the indexes risk note stands.
- Line actuals vs budget: `app/calendar.py` 499 (380), `app/routers/calendar.py` 57 + `schemas.py` +46 + `main.py` +4 (300 → 107), `test_calendar.py` 308 (320), snapshots 72, docs +67 — **~1,063 changed lines** against the 1,000 stage budget (+6%). Part 001 absorbed the overage; Parts 002/003 came in under.

## Risks and rollback

- `documents` has no index on `effective_on` / `comments_close_on`; month-window queries scan the table. If a full-corpus profile exceeds ~150 ms, stop and open a follow-up index campaign rather than adding a migration mid-stage. Rollback via `git revert`.

## Parts

Parts register: [010-0001-parts.md](010-0001-parts.md)

- [x] 001: `reader/app/calendar.py` — event derivation, dedupe, filters, ET reference date
- [x] 002: Schemas, `GET /api/calendar` router, mount order, snapshots & docs
- [x] 003: Hermetic unit/API tests in `reader/tests/test_calendar.py`
