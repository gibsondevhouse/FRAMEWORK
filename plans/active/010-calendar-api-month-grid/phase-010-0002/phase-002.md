# Stage 002: Sidebar Navigate Entry, #/calendar Route & Month Grid UI

- Campaign: [010](../010-plan.md)
- Linear issue: `DEV-145` (`[CAL-2]`)
- Status: draft
- Depends on: [Stage 001](../phase-010-0001/phase-001.md)
- Line budget: 1,290 changed lines (270 + 700 + 320)

## Description

Add `Calendar` to the primary sidebar `Navigate` group (`G D`), register `#/calendar` (`?date=YYYY-MM-DD`) as a cross-framework route, build the Month Grid + Day Detail view with pure helpers (including an accessible, keyboard-navigable APG grid) and `13_calendar.css`, add unit and browser coverage, and re-record the sidebar-visible baselines.

## Entry state

- Stage `001` complete: `GET /api/calendar` is live, snapshotted and documented.
- No `#/calendar` route, `core/calendar_model.ts`, `views/calendar.ts` or `13_calendar.css` exists; the sidebar `Navigate` group has four items (Home, Workspaces, Newsroom, Library).

## Exit state

- `#/calendar` is reachable from the sidebar `Navigate` group and `G D`, even with zero CFR titles installed.
- Month Grid renders event pills with `+N more`; it is a `role="grid"` table with roving tabindex, `aria-selected`/`aria-current`, a live month heading, and full keyboard navigation (arrows, Home/End, PageUp/PageDown month, Shift+PageUp/Shift+PageDown year, Enter/Space); Day Detail shows the lifecycle and countdown; empty states link to `#/news` and `#/library`.
- `tsc --noEmit`, `oxlint`, `npm test`, `npm run build`, `test_build_stamp.py`, browser parity (with re-recorded baselines) and `make check` pass with zero CSP violations.

## Scope and exclusions

- In scope: `index.html`, `components/ui.ts`, `core/calendar_model.ts`, `router.ts`, `nav.ts`, `state.ts`, `views/calendar.ts`, `styles/13_calendar.css`, `styles/styles.css`, `frontend/tests/unit.test.ts`, `tests/test_browser_parity.py`, `tests/baselines/{darwin,linux,win32}/*.png`, `reader/static/dist/`.
- Excluded: Upcoming Radar, filters, presets, cross-app links, sidebar pill, Home card (`011`); `.ics` export, Agenda/Public Laws (`012`).

## Target files and modules

- `reader/frontend/index.html`
- `reader/frontend/src/components/ui.ts`
- `reader/frontend/src/core/calendar_model.ts` *(new)*
- `reader/frontend/src/router.ts`
- `reader/frontend/src/nav.ts`
- `reader/frontend/src/state.ts`
- `reader/frontend/src/views/calendar.ts` *(new)*
- `reader/frontend/src/styles/13_calendar.css` *(new)*
- `reader/frontend/src/styles/styles.css`
- `reader/frontend/tests/unit.test.ts`
- `reader/tests/test_browser_parity.py`
- `reader/tests/baselines/{darwin,linux,win32}/*.png`
- `reader/static/dist/`

## Contracts preserved

- `AGENTS.md` #1 (build stamp: every commit touching `frontend/src/**` or `index.html` rebuilds and commits `static/dist/`), #2 (baselines re-recorded, not refreshed silently), #7 (`state.x`, `escapeHtml`, `icon()`, delegated listeners, `01_tokens.css`, `@container`, `state.routeSeq` + `state.routeAbort.signal`), #9 (no badges in the Contents sidebar), #12 (CSP).

## Validation

- `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build`
- `cd reader && ../.venv/bin/python -m pytest tests/test_build_stamp.py -v`
- `REQUIRE_BROWSER=1 ../.venv/bin/python -m pytest tests/test_browser_parity.py -k 'DarkDesktopScreens or MobileScreens or policy or g_chord' -q`
- `make check`

## Evidence

Pending execution.

## Risks and rollback

- A fifth `Navigate` item drifts every sidebar-visible baseline (five files per platform) and must fit the 52px compact rail and the <900px bottom bar; the re-record is part of Part 003, with a PR note that `tests/baselines/win32/` needs a Windows re-record.
- High-density effective dates (Jan 1 / Jul 1) are capped at 3 pills + `+N more`. Rollback via `git revert` (dist reverts with the source).

## Parts

Parts register: [010-0002-parts.md](010-0002-parts.md)

- [ ] 001: Pure calendar model (`core/calendar_model.ts`) and unit tests
- [ ] 002: Month Grid + Day Detail view, `13_calendar.css`, sidebar entry, `#/calendar` route & `G D`
- [ ] 003: Browser parity coverage, baseline re-record and verification pass
