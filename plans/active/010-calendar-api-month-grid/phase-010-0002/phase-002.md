# Stage 002: Sidebar Navigate Entry, #/calendar Route & Month Grid UI

- Campaign: [010](../010-plan.md)
- Linear issue: `DEV-145` (`[CAL-2]`)
- Status: push-ready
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

Executed 2026-12-25: frontend gates on Node 26 / Chromium (Playwright), linux baselines in the project Docker image.

- Frontend gates: `npx tsc --noEmit` clean, `npm run lint` (oxlint, deny-warnings) clean, `npm test` **34 passed**, `npm run build` rebuilt `static/dist/app.js`/`app.css`/`index.html`/`build-stamp.json`.
- `pytest tests/test_build_stamp.py -q` → **2 passed** at each frontend commit.
- Non-browser backend suite: **838 passed, 564 subtests** (16.1 s); `ruff check app tests` clean; `mypy app` no issues in 92 source files.
- Browser parity, darwin: `REQUIRE_BROWSER=1 pytest tests/test_browser_parity.py -q` → **39 passed, 8 subtests**, zero CSP violations, zero external requests. New coverage: `("/calendar", ".cal-front")` in `ContentSecurityPolicyTests.SCREENS`; `test_calendar_grid_aria_and_keyboard` (42 cells, 7 column headers, exactly one `tabindex="0"`, one `aria-selected="true"` and no `aria-selected="false"`, `aria-current="date"` on 2026-09-15, 3 pills + `+N more`, day detail, `?date=` hash, PageUp/PageDown month, Shift+PageUp/PageDown year, arrow focus without selection, Home/End, Enter selects); `test_calendar_empty_month_and_chord` (empty month links, no detail panel, `G D` from `#/section/1910.135` lands with the drawer retracted); `test_calendar_opens_without_a_cfr_title` (empty `/api/titles` still renders the grid, no welcome screen); `DarkDesktopScreens.test_calendar`.
- Baselines re-recorded, never refreshed blindly: new `calendar-dark-desktop.png`; `library`, `news`, `overview` and `section-units` (desktop + mobile) changed only by the fifth `Navigate` row. `darwin` recorded locally, `linux` recorded and verified through `make baselines-linux` (`6 passed` twice on the screen subset). `tests/baselines/win32/` still needs the Windows re-record — noted on the PR.
- The stage surfaced two stale assertions outside its scope, fixed here: `test_sidebar_rail.py` now expects the `calendar` target, and `test_secrets.py` accepts the Anthropic client logging its relative `/v1/messages` path (current SDK) as well as the absolute host (verified pre-existing at `34abc43`).
- `fetchWindow` now writes `?date=` after any cross-month fetch, so keyboard month/year stepping and outside-cell clicks keep the hash truthful.
- Line actuals vs budget: **1,050 source lines** against 1,290 (Parts 001 `1d8a47b`, 002 `b58dd6c`, 003 `f685152` + this baseline commit). The 1,669-line raw diff counts the generated `static/dist/`, excluded from the accounting as in Stage 001.

## Risks and rollback

- A fifth `Navigate` item drifts every sidebar-visible baseline (five files per platform) and must fit the 52px compact rail and the <900px bottom bar; the re-record is part of Part 003, with a PR note that `tests/baselines/win32/` needs a Windows re-record.
- High-density effective dates (Jan 1 / Jul 1) are capped at 3 pills + `+N more`. Rollback via `git revert` (dist reverts with the source).

## Parts

Parts register: [010-0002-parts.md](010-0002-parts.md)

- [x] 001: Pure calendar model (`core/calendar_model.ts`) and unit tests
- [x] 002: Month Grid + Day Detail view, `13_calendar.css`, sidebar entry, `#/calendar` route & `G D`
- [x] 003: Browser parity coverage, baseline re-record and verification pass
