# Campaign 010: Calendar Backend API & Month Grid UI

## Metadata

- Milestone: M6 — Calendar · Federal Deadlines & Regulatory Timeline
- Linear issues: `DEV-144` (`[CAL-1]`), `DEV-145` (`[CAL-2]`)
- Domain: full-stack
- Lifecycle: implementation
- Status: merged (`dev`)
- Owner: TBD
- Source revision: `HEAD`
- Target: `reader/app/calendar.py` *(new)*, `reader/app/routers/calendar.py` *(new)*, `reader/app/main.py`, `reader/app/schemas.py`, `reader/tests/test_calendar.py` *(new)*, `reader/tests/test_api_snapshots.py`, `reader/tests/snapshots/get_calendar.json` *(new)*, `reader/tests/snapshots/route_inventory.json`, `reader/API.md`, `CLAUDE.md`, `README.md`, `reader/README.md`, `reader/frontend/index.html`, `reader/frontend/src/router.ts`, `reader/frontend/src/nav.ts`, `reader/frontend/src/state.ts`, `reader/frontend/src/core/calendar_model.ts` *(new)*, `reader/frontend/src/views/calendar.ts` *(new)*, `reader/frontend/src/components/ui.ts`, `reader/frontend/src/styles/13_calendar.css` *(new)*, `reader/frontend/src/styles/styles.css`, `reader/frontend/tests/unit.test.ts`, `reader/tests/test_browser_parity.py`, `reader/tests/baselines/{darwin,linux,win32}/*.png`, `reader/static/dist/`
- Branch or PR: `feat/c010-calendar-api-month-grid`
- Depends on: `002` (merged)
- Line budget: 2,290 changed lines (1,000 + 1,290)

## Description

Deliver the core vertical slice of the local-first Federal Deadlines Calendar: a read-only `GET /api/calendar` endpoint deriving typed events from Federal Register records already stored locally (`fr.sqlite3` as the system of record; `osha_news.sqlite3` only for Public Inspection dates and for recent documents the FR corpus lacks), paired with a top-level `#/calendar` route rendering a Month Grid and a selected-day detail panel.

## Source evidence

- Linear milestone `985fadce-787b-4129-9aea-2f43e3809f74` — `DEV-144` (`[CAL-1]`) and `DEV-145` (`[CAL-2]`).
- `reader/DATA_DICTIONARY.md` — `fr.sqlite3.documents` has `document_number` (PK), `type`, `title`, `agency_slugs` (`' slug-a '`), `agencies_json`, `publication_date`, `effective_on`, `comments_close_on`, `signing_date`, `cfr_references_json`, `docket_ids_json`, `rins_json`, `citation`; `document_cfr(document_number, title, part, section, source)` holds CFR links (index `document_cfr_lookup`). **`documents` has no `scheduled_on` column**, and there is no index on `effective_on` / `comments_close_on`.
- `reader/DATA_DICTIONARY.md` — `osha_news.sqlite3.articles` is a rolling recent cache keyed by `guid` (`fr:{document_number}`), with `source` (`federal_register` | `federal_register_pi` | `dol_osha`), `agency` (one slug), `doc_type`, `effective_on`, `comments_close_on`, `scheduled_on` (Public Inspection rows only), `docket_ids`, `cfr_parts`, `sections`. It carries no RINs, and `dol_osha` rows are DOL enforcement records that must never become calendar events.
- Store read helpers: `fr_store.read_con()` (`app/fr_store.py:196`), `news_store.read_con()`.
- Reference date: `ZoneInfo("America/New_York")` is the repo's existing ET source (`app/news.py:273`, `app/news_schedule.py:17`; `tzdata` is in `reader/requirements.in`).
- Frontend gates: `router.ts:138` `crossFramework` regex (the gate that keeps a route open with zero CFR titles), `router.ts:33` `parseHash()`, `nav.ts:12` `NavTarget`, `nav.ts:25` `NAV_TARGETS` (Alt+Digit 1–7), `nav.ts:79` `isFrameworkRoute`, `nav.ts:112` `routeTarget`, `nav.ts` `goTarget`, `nav.ts:631` `GO_KEYS`, `nav.ts:182` active-target highlight via `data-target`, `index.html:79` `Navigate` group, `core/routes.ts` `frDocumentHref` / `cfrSectionHref`.
- Contracts: `AGENTS.md` #1 (build stamp), #2 (`route_inventory.json` + API goldens), #3 (router mounting order), #4 (hermetic tests), #5 (store read connections; zero migrations), #7 (frontend rules), #12 (CSP).

## Verified official documentation & snippets

- **Python `zoneinfo` + `tzdata`** ([docs.python.org/3/library/zoneinfo.html](https://docs.python.org/3/library/zoneinfo.html)) — uses the system IANA time zone database and automatically falls back to PyPI `tzdata` when absent (e.g., Windows; `tzdata` is already in `reader/requirements.in`):
  ```python
  from datetime import date, datetime
  from zoneinfo import ZoneInfo

  ET = ZoneInfo("America/New_York")

  def reference_date(today: date | None = None) -> date:
      return today if today is not None else datetime.now(ET).date()
  ```
- **Federal Register API v1** ([federalregister.gov/developers/documentation/api/v1](https://www.federalregister.gov/developers/documentation/api/v1)) — date fields are `YYYY-MM-DD`; `effective_on` and `comments_close_on` are nullable on notices/proposed rules; Public Inspection endpoints (`/api/v1/public-inspection-documents/current.json`) are transient and only hold documents prior to formal publication:
  ```http
  GET https://www.federalregister.gov/api/v1/documents/{document_number}.json?fields[]=title&fields[]=publication_date&fields[]=effective_on&fields[]=comments_close_on
  ```
- **WAI-ARIA APG Grid pattern** ([Grid Pattern](https://www.w3.org/WAI/ARIA/apg/patterns/grid/)) and the **APG Date Picker Dialog example** ([Date Picker Dialog](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/examples/datepicker-dialog/)) — the APG has no separate "Calendar Grid" pattern: a calendar is a `grid` built on a `<table>` (so `row`, `columnheader` and `gridcell` roles come from `tr`/`th`/`td`), with a **roving tabindex** (exactly one day cell is in the Tab sequence, `tabindex="0"`, the rest `-1`), `aria-selected="true"` on the selected day only (not `false` on the others), and `aria-current="date"` on today's cell. Date-grid keys from the Date Picker Dialog example: arrows move a day / the same weekday ±7 days; `Home`/`End` go to the first/last day of the focused week; `PageUp`/`PageDown` change to the previous/next month, same day-of-month clamped to the target month's last day; `Shift+PageUp`/`Shift+PageDown` change the year (not `Alt`); `Enter`/`Space` select the focused day. The month heading is a polite live region so month changes are announced:
  ```html
  <table role="grid" aria-label="Federal deadlines calendar">
    <thead>
      <tr><th scope="col" abbr="Sunday">Su</th><th scope="col" abbr="Monday">Mo</th></tr>
    </thead>
    <tbody>
      <tr>
        <td tabindex="-1" aria-current="date">24</td>
        <td tabindex="0" aria-selected="true">25</td>
      </tr>
    </tbody>
  </table>
  ```

## Scope

### Stage 1 — Calendar backend API (`DEV-144` / `[CAL-1]`, 1,000 lines)
- Add `reader/app/calendar.py` *(new)*: `reference_date(today=None) -> date` (ET today, injectable for tests; Pydantic serialises it to ISO `YYYY-MM-DD` in JSON), `month_window(ref)`, and `events(start, end, types, source, agency, title, part, doc_type, today=None)` returning event dicts. No new schema, no migrations, no caching layer in this campaign.
- Sources: `fr` — published documents from `fr.sqlite3.documents` + `document_cfr`; `pi` — Public Inspection rows from `osha_news.sqlite3.articles` where `source = 'federal_register_pi'` (`guid` minus the `fr:` prefix is the document number, date from `scheduled_on`). Newsroom `federal_register` rows contribute only documents whose document number is absent from `fr.sqlite3`; on conflict the `fr.sqlite3` record wins. `dol_osha` rows are excluded in SQL.
- Event kinds: `comment_deadline` (`comments_close_on`), `effective_date` (`effective_on`), `scheduled_pi` (`scheduled_on`, `source: "pi"`), `publication` (`publication_date`, opt-in only). Stable id `{source}:{document_number}:{kind}:{date}` (e.g. `fr:2026-17726:comment_deadline:2027-01-12`), reused as the `.ics` UID base in Campaign `012`.
- Response envelope `{reference_date, start, end, events[]}`; each event: `id`, `source`, `kind`, `date` (ISO `YYYY-MM-DD`), `precision` (`"day"` now; `"month"` added in `012`), `title`, `agency`, `agencies`, `doc_type`, `document_number`, `citation`, `cfr_refs[] {title, part, section}`, `docket_ids`, `rins`, `lifecycle {publication_date, comments_close_on, effective_on, scheduled_on}`.
- Query filters: `start`, `end` (inclusive ISO dates; default = ET month containing today), `types` (comma list; default `comment_deadline,effective_date,scheduled_pi`), `source` (comma list; default `fr,pi`), `agency` (exact slug), `title` (CFR title int), `part` (string), `doc_type`; invalid values → 422.
- Pydantic models in `reader/app/schemas.py`; `reader/app/routers/calendar.py` *(new)* exposing `GET /api/calendar`; mount in `reader/app/main.py` after `corpora_routes.corpora_router` and before `resolve_routes.router`, well ahead of `reader_routes.title_router` (`AGENTS.md` #3), importing whole modules.
- Record `tests/snapshots/get_calendar.json`, refresh `route_inventory.json` with `UPDATE_SNAPSHOTS=1`, document the route in `reader/API.md`, and update `CLAUDE.md`, `README.md`, `reader/README.md`.

### Stage 2 — Sidebar entry, `#/calendar` route & Month Grid UI (`DEV-145` / `[CAL-2]`, 1,290 lines)
- Add `Calendar` to the sidebar `Navigate` group in `index.html` (`data-target="calendar"`, `data-keys="G D"`, 16px stroked SVG through `icon()`); add `'calendar'` to `NavTarget`, a `/calendar` branch in `routeTarget`, a branch in `goTarget`, `d: 'calendar'` in `GO_KEYS`, and `calendar` in the `router.ts:138` `crossFramework` regex. **Not** added to `NAV_TARGETS` (Alt+Digit stays 1–7); `isFrameworkRoute` stays false for `/calendar`.
- Register `#/calendar` with `?date=YYYY-MM-DD` (selected day; the shown month is the date's month) and dispatch to `views/calendar.ts`.
- Pure helpers in `reader/frontend/src/core/calendar_model.ts` *(new)*: `monthMatrix(year, month)` (6×7, Sunday first), `parseDateParam(raw, referenceDate)`, `eventDayKey(event)` (null unless `precision === 'day'`), `countdownLabel(date, referenceDate)`, `lifecycleSteps(event)` — every date-dependent helper takes the reference date as a parameter.
- `reader/frontend/src/views/calendar.ts` *(new)*: fetches `GET /api/calendar` with `state.routeAbort.signal` and checks `state.routeSeq` after every `await`; month navigation (prev / today / next), weekday header, 6-week grid, up to 3 event pills per cell by kind (tokens only) with `+N more`, selected-day detail panel (title, agency, doc type, CFR refs, lifecycle `Published → Comments close → Effective`, countdown), empty/uninstalled states linking to `#/news` and `#/library`.
- The Month Grid is an accessible calendar grid per the APG Grid pattern and Date Picker Dialog keys: `<table role="grid">` with a roving tabindex (one day cell in the Tab sequence), `aria-selected="true"` only on the selected day, `aria-current="date"` on today, a polite live month heading, and keyboard support — arrows (day / ±7 days), `Home`/`End` (week bounds), `PageUp`/`PageDown` (prev/next month, same day clamped), `Shift+PageUp`/`Shift+PageDown` (prev/next year), `Enter`/`Space` (select). Focus stays on the grid and the hash `?date=` updates; key math lives in a pure helper so it is unit-tested.
- `reader/frontend/src/styles/13_calendar.css` *(new)* imported from `styles/styles.css`; `01_tokens.css` variables and `@container` breakpoints; usable in the 52px compact rail and the <900px bottom bar with five `Navigate` items.
- Every commit that touches `frontend/src/**` or `index.html` runs `npm run build` and commits `reader/static/dist/` in the same commit (`AGENTS.md` #1).
- Browser coverage: `#/calendar` in the CSP `SCREENS` list (`tests/test_browser_parity.py:1129`), a `G D` chord assertion, a rendering + empty-state test, keyboard/ARIA assertions (roving tabindex, `PageUp`/`PageDown` month change, `Shift+PageUp`/`Shift+PageDown` year change, `aria-selected`/`aria-current`), and re-recorded sidebar-visible baselines for `darwin` (locally) and `linux` (`make baselines-linux`), with a `win32` re-record note in the PR.

## Out of scope

- Upcoming Radar, filters and "My Scope" presets (Campaign `011`).
- Cross-app jumps, edition freshness, sidebar pill and Home card (Campaign `011`).
- **Workspace clipping of calendar filings**: Workspaces hold `sections` (CFR/USC pins), section-scoped `clips` and `cases` only (`app/workspaces_store.py`); a filing/deadline item kind is new schema + migration work and is deferred to a future campaign.
- `.ics` export (Campaign `012`) and Unified Agenda / Public Laws sources (Campaign `012`).
- Direct Google Calendar / Microsoft Graph OAuth sync and SMTP digests.
- New indexes or migrations: `documents` has no index on `effective_on` / `comments_close_on`, so window queries scan the table. Accepted for this campaign; if profiling on a full corpus exceeds ~150 ms, open a follow-up campaign for an `fr_store` migration plus `python -m app.schema_doc`.

## Target behavior

Users can open `#/calendar` (sidebar or `G D`) with zero CFR titles installed, browse a month grid of comment deadlines, effective dates and Public Inspection filings derived strictly from local stores, and inspect each filing's lifecycle in the day detail panel.

## Effects

- Data and migration: None (read-only over existing stores through `fr_store.read_con()` / `news_store.read_con()`; zero migrations).
- Security and authorization: `GET /api/calendar` is a safe read-only method, performs zero network calls, and passes `LocalTrustMiddleware` / `HostedAuthMiddleware` like `/api/news` (no public-path entry, no CSRF token needed).
- UI and interaction: one new `Navigate` item and one hash route; no `AGENTS.md` #9 reader invariants touched; Contents sidebar untouched.
- Failure and recovery: a missing `fr.sqlite3` or `osha_news.sqlite3` yields `events: []` (never 500); with both missing the response still carries `reference_date`.

## Acceptance criteria

- [x] `GET /api/calendar` is mounted before `/api/{title}` routers, returns the envelope above with stable ids, and passes `reader/tests/test_calendar.py`.
- [x] `route_inventory.json`, `get_calendar.json`, `reader/API.md`, `CLAUDE.md`, `README.md` and `reader/README.md` are updated.
- [x] `#/calendar` renders Month Grid + Day Detail, honours `?date=YYYY-MM-DD`, caps cells at 3 pills + `+N more`, shows clean empty states, opens with zero CFR titles installed, and exposes the ARIA/keyboard contract (roving tabindex, `PageUp`/`PageDown` month, `Shift+PageUp`/`Shift+PageDown` year, `aria-selected`/`aria-current`).
- [x] `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build` and `cd reader && ../.venv/bin/python -m pytest tests/test_build_stamp.py -q` pass at every commit that touches frontend sources.
- [x] Browser parity suite passes with re-recorded `darwin` and `linux` baselines, zero CSP violations, zero external requests, and a PR note for the `win32` re-record.
- [x] `make check` passes.

## Risks

- Clustered statutory dates (Jan 1 / Jul 1) can put dozens of events on one cell; `+N more` plus the scrolling detail panel handle it.
- Public Inspection events are transient: a PI row exists only while the document is on inspection and is replaced under the same `fr:` guid once published, when it becomes a `fr` `publication` event.
- Window queries scan `documents` (no index on the date columns); see Out of scope.

## Rollback

Revert the PR; `reader/static/dist/` is rebuilt in each frontend commit, so it reverts with the source.

## Definition of done

- [x] Every acceptance criterion has recorded evidence.
- [x] No placeholder or stub is presented as complete behavior.
- [x] No secrets or sensitive evidence are committed.

## Stages

- [x] [Stage 001: Calendar Backend API & Federal Register Date Aggregation](phase-010-0001/phase-001.md) (`DEV-144`, budget: 1,000 lines)
- [x] [Stage 002: Sidebar Navigate Entry, #/calendar Route & Month Grid UI](phase-010-0002/phase-002.md) (`DEV-145`, budget: 1,290 lines)
