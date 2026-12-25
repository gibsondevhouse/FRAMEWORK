# Stage 002: Cross-App Jumps, Edition Freshness, Nav Pill & Home Card

- Campaign: [011](../011-plan.md)
- Linear issue: `DEV-147` (`[CAL-4]`)
- Status: push-ready
- Depends on: [Stage 001](../phase-011-0001/phase-001.md)
- Line budget: 700 changed lines (230 + 280 + 190)

## Description

Connect `#/calendar` to the rest of FRAMEWORK: preamble and CFR-section jumps, a plain-text edition freshness note, a tiny summary endpoint feeding a 7-day urgent count pill on the primary `Calendar` nav item, and a compact Home "Upcoming Deadlines" card.

## Entry state

- Stage `001` complete: Month Grid, Upcoming Radar, faceted filters and presets are live with the hash-query contract.

## Exit state

- Calendar items link to `#/news/fr/{document_number}` and `#/title/{t}/section/{s}` (or `#/title/{t}/part/{p}` when a ref has no section).
- An `effective_date` event newer than an installed title's local `edition` shows a plain-text freshness note (never `statPill`).
- `GET /api/calendar/summary` is live, snapshotted and documented; the `Calendar` nav item shows `closing_7d` in `.ar-pill` (hidden at 0).
- Home (`#/`) shows a compact "Upcoming Deadlines" card with at most 3 rows deep-linking `#/calendar?date=YYYY-MM-DD`; hidden when empty.
- Home baseline re-recorded for `darwin` and `linux` (with a `win32` note); checks pass.

## Scope and exclusions

- In scope: `views/calendar.ts`, `core/calendar_model.ts`, `styles/13_calendar.css`, `views/home.ts`, `nav.ts`, `state.ts`, `index.html`, `app/calendar.py`, `app/schemas.py`, `app/routers/calendar.py`, `tests/test_calendar.py`, `tests/test_api_snapshots.py`, `tests/snapshots/get_calendar_summary.json`, `tests/snapshots/route_inventory.json`, `tests/test_browser_parity.py`, `tests/baselines/{darwin,linux,win32}/*.png`, `reader/API.md`, `CLAUDE.md`, `README.md`, `reader/README.md`, `reader/static/dist/`.
- Excluded: Workspace clipping (needs a new workspace item kind + migration; deferred), `.ics` export and Unified Agenda / Public Laws (`Campaign 012`).

## Target files and modules

- `reader/app/calendar.py`, `reader/app/schemas.py`, `reader/app/routers/calendar.py`
- `reader/tests/test_calendar.py`, `reader/tests/test_api_snapshots.py`, `reader/tests/snapshots/get_calendar_summary.json` *(new)*, `reader/tests/snapshots/route_inventory.json`
- `reader/frontend/src/core/calendar_model.ts`
- `reader/frontend/src/views/calendar.ts`
- `reader/frontend/src/views/home.ts`
- `reader/frontend/src/nav.ts`
- `reader/frontend/src/state.ts`
- `reader/frontend/src/styles/13_calendar.css`
- `reader/frontend/index.html`
- `reader/frontend/tests/unit.test.ts`
- `reader/tests/test_browser_parity.py`, `reader/tests/baselines/{darwin,linux,win32}/*.png`
- `reader/API.md`, `CLAUDE.md`, `README.md`, `reader/README.md`, `reader/static/dist/`

## Contracts preserved

- `AGENTS.md` #1 (build stamp), #2 (snapshots + baselines), #4 (hermetic tests), #7 (`escapeHtml`, delegated listeners, CSS tokens, `state.routeSeq`), #9 (`statPill` sync-state only; Contents sidebar untouched), #12 (CSP).

## Validation

- `cd reader && ../.venv/bin/python -m pytest tests/test_calendar.py tests/test_api_snapshots.py -q`
- `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build`
- `REQUIRE_BROWSER=1 ../.venv/bin/python -m pytest tests/test_browser_parity.py -k 'calendar or DarkDesktopScreens or MobileScreens or policy' -q`
- `make check`

## Evidence

- Part 001 — `c0777ef` `feat(calendar): add reader/CFR jumps and edition freshness note`: every Day Detail card and Radar row links the FR preamble reader and each `cfr_refs[]` entry (section, else part); `installedEditionMap` / `staleEditionNotes` unit-tested for not-installed, equal, older and newer editions and non-effective kinds.
- Part 002 — `b4a9639` `feat(calendar): add summary endpoint and urgent nav pill`: `calendar.summary()` + `GET /api/calendar/summary`, `CalendarSummary` schema, snapshot `get_calendar_summary.json`, `route_inventory.json`, `reader/API.md`; `loadCalendarSummary()` hides the pill at 0 and sets "N deadlines closing in 7 days".
- Part 003 — `feat(home): add Upcoming Deadlines card linking to #/calendar`: `deadlinesCardHtml` reads `state.calendarSummary` (fetching it via `loadCalendarSummary()` when null and repainting on `calendar:summary`), at most three rows from `deadlineRows` with a month-day stamp, agency label and "Closes in N days", each linking `#/calendar?date=YYYY-MM-DD`, and the band disappears when `upcoming` is empty.
- Checks: `npx tsc --noEmit`, `npm run lint`, `npm test` (41 pass) and `npm run build` clean; `pytest tests/test_browser_parity.py` (REQUIRE_BROWSER=1) 48 passed on `darwin`; `make baselines-linux` (Docker, record then verify) 7/7 passed both passes; non-browser suite 862 passed, 564 subtests.
- Baselines: `darwin` and `linux` `overview-dark-desktop` are unchanged — at the frozen browser clock (2026-09-15 12:00 UTC) the seeded FR comment deadline (2026-12-15) is more than 30 days out, so the card does not render on the seeded Home. The new `test_home_upcoming_deadlines_card` pins the rendered state by mocking `/api/calendar/summary` (three rows, row click to `#/calendar?date=2026-09-20`, absent card when `upcoming` is empty). `tests/baselines/win32/overview-dark-desktop.png` needs no re-record for the same reason; it still awaits the general Windows baseline refresh.
- `make check`'s steps pass when run directly (`ruff check app tests`, `mypy app`, non-browser suite); `make` itself needs the repo-root `.venv`, which this worktree does not carry.

## Risks and rollback

- `views/home.ts` is ~2.8k lines; the Home card is one render helper reading `state.calendarSummary` so `home.ts` carries no fetch logic. Rollback via `git revert` and rebuild `reader/static/dist/`.

## Parts

Parts register: [011-0002-parts.md](011-0002-parts.md)

- [x] 001: FR preamble / CFR section jumps and plain-text edition freshness note
- [x] 002: `GET /api/calendar/summary` endpoint and the 7-day urgent pill on the primary `Calendar` nav item
- [x] 003: Compact Home "Upcoming Deadlines" card, Home baseline re-record and verification pass
