# Stage 001: Upcoming Deadline Radar, Faceted Filters & My Scope Presets

- Campaign: [011](../011-plan.md)
- Linear issue: `DEV-146` (`[CAL-3]`)
- Status: push-ready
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

Executed 2026-12-25: frontend gates and the browser suite on Node 26 / Chromium; commits `73cfb2e` (Part 001), `a30e79f` (Part 002), `f8a9de2` (workspace pins moved into `state.calendar`), and this commit (Part 003).

- Frontend gates at every commit: `npx tsc --noEmit` clean, `npm run lint` (oxlint, deny-warnings) clean, `npm test` **39 passed** (calendar model: radar boundaries 0/7/8/30/31/90/91, month-precision exclusion, each filter, facet counts, query decode/record/hash round-trip, Node no-op `writeCalendarHash`, installed-title and workspace-pin predicates), `npm run build` rebuilt `static/dist/` and `build-stamp.json`.
- `pytest tests/test_build_stamp.py -q` → **2 passed** at each frontend commit.
- Browser parity, darwin: `REQUIRE_BROWSER=1 pytest tests/test_browser_parity.py -q` → **46 passed, 8 subtests**, zero CSP violations, zero external requests. New coverage: `test_calendar_radar_buckets_and_links` (three bands against the frozen 2026-09-15 reference; the 09-30 effective rule links to `#/news/fr/2026-17726`; the 12-15 comment deadline is day 91 and excluded), `test_calendar_filters_narrow_write_hash_and_reset` (unchecking a kind shows `.cal-filtered`, hash `#/calendar?types=…`, focus kept; Reset restores `#/calendar`; `history.length` unchanged), `test_calendar_scope_preset_narrows_to_installed_titles`, `test_calendar_scope_preset_follows_workspace_pins` (seeded `framework_projects_v1`), `test_calendar_scope_preset_with_no_installed_title`, and `DarkDesktopScreens.test_calendar_radar`.
- Baselines: `calendar-dark-desktop.png` re-recorded for `darwin` (the toolbar and filter bar are intended changes, verified by eye), and the new `calendar-radar-dark-desktop.png` recorded. `overview`, `library`, `news` and `section-units` did not change. `linux` recording was run through `make baselines-linux` against pre-stage sources; the calendar screens are re-recorded once in the Stage 002 verification pass together with Home, so this stage leaves them to that single run. `tests/baselines/win32/` still needs the Windows re-record — noted on the PR.
- Backend untouched: non-browser suite **838 passed, 564 subtests**; `ruff check app tests` clean; `mypy app` no issues.
- Line actuals vs budget: **695 changed source lines** (695 insertions, 55 deletions across the five source/test/doc files) against 800; generated `static/dist/` and PNG baselines excluded from the count.

## Risks and rollback

- Hash-query updates use `history.replaceState` (no `hashchange` loop) and the view re-checks `state.routeSeq` after the fetch. Rollback via `git revert` and rebuild `reader/static/dist/`.

## Parts

Parts register: [011-0001-parts.md](011-0001-parts.md)

- [x] 001: Radar bucketing, filter/query model and scope predicates in `core/calendar_model.ts` + unit tests
- [x] 002: Radar view, filter bar, preset controls, "Reset filters" and `13_calendar.css`
- [x] 003: Browser coverage for radar/filters, docs note and verification pass
