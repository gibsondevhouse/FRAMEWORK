# Stage 002: Cross-App Jumps, Edition Freshness, Nav Pill & Home Card

- Campaign: [011](../011-plan.md)
- Linear issue: `DEV-147` (`[CAL-4]`)
- Status: draft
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

Pending execution.

## Risks and rollback

- `views/home.ts` is ~2.8k lines; the Home card is one render helper reading `state.calendarSummary` so `home.ts` carries no fetch logic. Rollback via `git revert` and rebuild `reader/static/dist/`.

## Parts

Parts register: [011-0002-parts.md](011-0002-parts.md)

- [ ] 001: FR preamble / CFR section jumps and plain-text edition freshness note
- [ ] 002: `GET /api/calendar/summary` endpoint and the 7-day urgent pill on the primary `Calendar` nav item
- [ ] 003: Compact Home "Upcoming Deadlines" card, Home baseline re-record and verification pass
