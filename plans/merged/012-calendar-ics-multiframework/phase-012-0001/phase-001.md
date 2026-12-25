# Stage 001: RFC 5545 iCalendar (.ics) Export

- Campaign: [012](../012-plan.md)
- Linear issue: `DEV-148` (`[CAL-5]`)
- Status: push-ready
- Depends on: [Campaign 011](../../011-calendar-radar-filters-integration/011-plan.md)
- Line budget: 750 changed lines (330 + 280 + 140)

## Description

Implement RFC 5545 `.ics` generation (`reader/app/calendar_ics.py`), expose `GET /api/calendar/export.ics` for single-event and filtered-view exports, and wire **Add to Calendar (.ics)** / **Export view (.ics)** links into `#/calendar`.

## Entry state

- Campaign `011` merged: Calendar API, Month Grid, Radar, filters, presets, summary endpoint and cross-app links are live.
- Event ids from `010` are `{source}:{document_number}:{kind}:{date}`; `precision` is `day` or `month`.

## Exit state

- `GET /api/calendar/export.ics` returns valid `text/calendar; charset=utf-8` downloads with CRLF endings, escaping, 75-octet UTF-8-safe folding and timezone-safe `VALUE=DATE` all-day events; month-precision events are excluded.
- Unit tests in `reader/tests/test_calendar_ics.py`, `route_inventory.json`, `reader/API.md`, rebuilt `reader/static/dist/` and `make check` pass.

## Scope and exclusions

- In scope: `app/calendar_ics.py`, `app/routers/calendar.py`, `tests/test_calendar_ics.py`, `tests/snapshots/route_inventory.json`, `reader/API.md`, `reader/README.md`, `frontend/src/core/calendar_model.ts`, `frontend/src/views/calendar.ts`, `frontend/src/styles/13_calendar.css`, `frontend/tests/unit.test.ts`, `tests/test_browser_parity.py`, `reader/static/dist/`.
- Excluded: Unified Agenda & Public Laws (`Stage 002`), direct Google/Microsoft Graph OAuth APIs, hosted `webcal://` tokens.

## Target files and modules

- `reader/app/calendar_ics.py` *(new)*
- `reader/app/routers/calendar.py`
- `reader/tests/test_calendar_ics.py` *(new)*
- `reader/tests/snapshots/route_inventory.json`
- `reader/API.md`, `reader/README.md`
- `reader/frontend/src/core/calendar_model.ts`
- `reader/frontend/src/views/calendar.ts`
- `reader/frontend/src/styles/13_calendar.css`
- `reader/frontend/tests/unit.test.ts`
- `reader/tests/test_browser_parity.py`
- `reader/static/dist/`

## Contracts preserved

- `AGENTS.md` #1 (build stamp), #2 (`route_inventory.json`), #3 (whole-module imports), #4 (hermetic tests), #7/#12 (CSP, delegated listeners, no inline handlers).

## Validation

- `cd reader && ../.venv/bin/python -m pytest tests/test_calendar_ics.py tests/test_calendar.py -v`
- `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build`
- `make check`

## Evidence

All three parts are merged.

- `6306929` — `feat(calendar): add RFC 5545 .ics serializer and unit tests` (`app/calendar_ics.py`, `EscapingTests` / `FoldingTests` / `RenderTests` in `tests/test_calendar_ics.py`).
- `ca0e3db` — `feat(api): add GET /api/calendar/export.ics endpoint` (single-event lookup by scanning the id's own day, `framework-event.ics` / `framework-calendar.ics`, `404 {"detail": "Unknown calendar event."}`, `route_inventory.json` refreshed, `reader/API.md`).
- `002f166` — `feat(calendar): add .ics export links to Day Detail, Radar and toolbar` (`core/calendar_model.ts` `exportHref`, the two link forms in `views/calendar.ts`, `13_calendar.css`, the unit test, `test_calendar_ics_export_links`, rebuilt `static/dist/`).

Verification: `tests/test_calendar_ics.py` collects 20 tests and `tests/test_calendar.py` 36 (56 together), all green; `tests/test_api_snapshots.py` passes with the new route; the full darwin browser suite passes (49 tests, the new one included) and the linux Docker record verified 7/7 both passes. `reader/static/dist/` and `build-stamp.json` were rebuilt in the same commit as the frontend sources. The `win32` baselines still need the PR's re-record.

## Risks and rollback

- Untrusted characters or embedded CR/LF in rule titles could break RFC 5545 structure; escape `\`, `;`, `,` and newlines, fold at 75 UTF-8 octets without splitting multi-byte characters, and test with a multi-byte title. Rollback via `git revert`.

## Parts

Parts register: [012-0001-parts.md](012-0001-parts.md)

- [x] 001: `reader/app/calendar_ics.py` RFC 5545 generator and unit tests
- [x] 002: `GET /api/calendar/export.ics` endpoint, route snapshot, API docs & tests
- [x] 003: `.ics` export links in `#/calendar`, unit/browser tests, rebuild dist
