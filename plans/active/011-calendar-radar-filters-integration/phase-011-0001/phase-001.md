# Stage 001: Upcoming Deadline Radar, Faceted Filters & My Scope Presets

- Campaign: [011](../011-plan.md)
- Linear issue: `DEV-146` (`[CAL-3]`)
- Status: draft
- Depends on: [Campaign 010](../../010-calendar-api-month-grid/010-plan.md)
- Line budget: 800 changed lines (300 + 350 + 150)

## Description

Add the chronological **Upcoming Deadline Radar** view toggle (*This Week*, *Next 30 Days*, *Next 90 Days*), the faceted filter bar (event type, agency, CFR title/part, doc type), and **My Scope** presets (*Installed Titles*, *My Workspaces*) to `#/calendar`, all driven by a single URL-hash query contract.

## Entry state

- Campaign `010` merged: `GET /api/calendar` and `#/calendar` Month Grid + Day Detail are live; `core/calendar_model.ts` holds the pure date helpers; the sidebar has five `Navigate` items.

## Exit state

- Month Grid / Upcoming Radar toggle works, with events bucketed against the server `reference_date` and rendered with countdown labels.
- Faceted filters (with `Publication` off by default) and the two presets update results and facet counts deterministically; filter state round-trips through the hash query; "Reset filters" clears it.
- Frontend unit tests, build stamp and `make check` pass; existing baselines unchanged.

## Scope and exclusions

- In scope: `core/calendar_model.ts`, `views/calendar.ts`, `styles/13_calendar.css`, `state.ts`, `core/projects_store.ts` (read-only import), `frontend/tests/unit.test.ts`, `tests/test_browser_parity.py`, `tests/baselines/{darwin,linux,win32}/calendar-dark-desktop.png`, `reader/README.md`, `reader/static/dist/`.
- Excluded: jumps, freshness note, summary endpoint, nav pill, Home card (`Stage 002`); `.ics` export, source chips, Agenda/Public Laws (`Campaign 012`); workspace writes.

## Target files and modules

- `reader/frontend/src/core/calendar_model.ts`
- `reader/frontend/src/views/calendar.ts`
- `reader/frontend/src/styles/13_calendar.css`
- `reader/frontend/src/state.ts`
- `reader/frontend/src/core/projects_store.ts` *(read-only import)*
- `reader/frontend/tests/unit.test.ts`
- `reader/tests/test_browser_parity.py`
- `reader/tests/baselines/{darwin,linux,win32}/calendar-dark-desktop.png`
- `reader/README.md`
- `reader/static/dist/`

## Contracts preserved

- `AGENTS.md` #1 (build stamp; every frontend commit rebuilds dist), #7 (`state.x`, no module-level `let`s, `escapeHtml`, delegated listeners, `@container`, `state.routeSeq` + `state.routeAbort.signal`), #12 (CSP).

## Validation

- `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build`
- `cd reader && ../.venv/bin/python -m pytest tests/test_build_stamp.py -v`
- `make check`

## Evidence

Pending execution.

## Risks and rollback

- Hash-query updates use `history.replaceState` (no `hashchange` loop) and the view re-checks `state.routeSeq` after the fetch. Rollback via `git revert` and rebuild `reader/static/dist/`.

## Parts

Parts register: [011-0001-parts.md](011-0001-parts.md)

- [ ] 001: Radar bucketing, filter/query model and scope predicates in `core/calendar_model.ts` + unit tests
- [ ] 002: Radar view, filter bar, preset controls, "Reset filters" and `13_calendar.css`
- [ ] 003: Browser coverage for radar/filters, docs note and verification pass
