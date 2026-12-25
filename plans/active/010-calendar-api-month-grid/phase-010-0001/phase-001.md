# Stage 001: Calendar Backend API & Federal Register Date Aggregation

- Campaign: [010](../010-plan.md)
- Linear issue: `DEV-144` (`[CAL-1]`)
- Status: draft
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

Pending execution.

## Risks and rollback

- `documents` has no index on `effective_on` / `comments_close_on`; month-window queries scan the table. If a full-corpus profile exceeds ~150 ms, stop and open a follow-up index campaign rather than adding a migration mid-stage. Rollback via `git revert`.

## Parts

Parts register: [010-0001-parts.md](010-0001-parts.md)

- [ ] 001: `reader/app/calendar.py` — event derivation, dedupe, filters, ET reference date
- [ ] 002: Schemas, `GET /api/calendar` router, mount order, snapshots & docs
- [ ] 003: Hermetic unit/API tests in `reader/tests/test_calendar.py`
