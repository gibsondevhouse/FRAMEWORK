# Stage 002: Multi-Framework Expansion — Unified Agenda & Public Laws

- Campaign: [012](../012-plan.md)
- Linear issue: `DEV-149` (`[CAL-6]`)
- Status: draft
- Depends on: [Stage 001](../phase-012-0001/phase-001.md)
- Line budget: 800 changed lines (430 + 290 + 80)

## Description

Extend the Calendar beyond Federal Register filings so **Unified Agenda** (`agenda.sqlite3`) timetables and **Public Law** (`plaw.sqlite3`) enactments appear as peer federal frameworks on `#/calendar`: month-only Agenda dates inside a non-collapsible "Projected this month" banner (never day cells), Public Law enactments in an "Enacted this month" list linking `#/law/{id}`, and source chips that toggle `source=`.

## Entry state

- Stage `001` complete: RFC 5545 `.ics` export is live for Federal Register events.
- `agenda.sqlite3.entries` (`edition` = `YYYYMM`, `timetable_json` with `MM/DD/YYYY` and `MM/00/YYYY` dates) and `plaw.sqlite3.laws` (`id`, `approved_date` ISO `YYYY-MM-DD`) exist as documented in `reader/DATA_DICTIONARY.md`; fixtures in `tests/test_new_corpora.py` show the exact formats.

## Exit state

- `GET /api/calendar` aggregates `fr`, `pi`, `agenda` (newest edition only) and `plaw` when present, returning cleanly when any store is absent; `source` accepts `fr,pi,agenda,plaw` (default `fr,pi`).
- Month-precision Agenda milestones (`MM/00/YYYY`) carry `precision: "month"` and `date: "YYYY-MM-01"`, render only in the "Projected this month" banner, are excluded from `.ics`, and never appear as day pills; public-law enactments render only in the "Enacted this month" list linking `#/law/{id}`.
- Source chips work (`Federal Register` on, `Unified Agenda` and `Public Laws` off by default), the quirks register records the Agenda date/edition facts, the Quarter/Horizon evaluation is recorded, and all checks pass.

## Scope and exclusions

- In scope: `app/calendar.py`, `app/schemas.py`, `app/routers/calendar.py`, `tests/test_calendar.py`, `tests/snapshots/get_calendar.json`, `docs/bugs,quirks/README.md`, `CLAUDE.md`, `README.md`, `reader/README.md`, `frontend/src/core/calendar_model.ts`, `frontend/src/views/calendar.ts`, `frontend/src/styles/13_calendar.css`, `frontend/tests/unit.test.ts`, `tests/test_browser_parity.py`, `tests/baselines/{darwin,linux,win32}/calendar-dark-desktop.png`, `reader/static/dist/`.
- Excluded: implementing a Quarter/Horizon view (evaluate only), Direct Google/Microsoft Graph OAuth sync, SMTP digests.

## Target files and modules

- `reader/app/calendar.py`, `reader/app/schemas.py`, `reader/app/routers/calendar.py`
- `reader/tests/test_calendar.py`, `reader/tests/snapshots/get_calendar.json`
- `docs/bugs,quirks/README.md`, `CLAUDE.md`, `README.md`, `reader/README.md`
- `reader/frontend/src/core/calendar_model.ts`
- `reader/frontend/src/views/calendar.ts`
- `reader/frontend/src/styles/13_calendar.css`
- `reader/frontend/tests/unit.test.ts`
- `reader/tests/test_browser_parity.py`
- `reader/tests/baselines/{darwin,linux,win32}/calendar-dark-desktop.png`
- `reader/static/dist/`

## Contracts preserved

- `AGENTS.md` #1 (build stamp), #2 (`get_calendar.json` golden), #4 (hermetic tests), #5 (read-only SQLite through the stores' `read_con()`; zero migrations), #7/#9/#12 (CSS tokens, `escapeHtml`, delegated listeners, no collapsible sections, CSP).

## Validation

- `cd reader && ../.venv/bin/python -m pytest tests/test_calendar.py tests/test_calendar_ics.py tests/test_api_snapshots.py -v`
- `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build`
- `make check`

## Evidence

Pending execution.

## Risks and rollback

- `timetable_json` carries noise (`MM/00/YYYY`, `To Be Determined`, empty strings, `Completed Actions`); each case is skipped and locked by a test. Public Laws are dense (hundreds per Congress), so they default off and never become day pills. Rollback via `git revert` and rebuild `reader/static/dist/`.

## Parts

Parts register: [012-0002-parts.md](012-0002-parts.md)

- [ ] 001: Extend `reader/app/calendar.py` with newest-edition Unified Agenda and Public Law sources, tests and quirks register
- [ ] 002: "Projected this month" banner, "Enacted this month" list, `#/law/{id}` links and source chips
- [ ] 003: Record Quarter/Horizon evaluation, final docs pass and verification
