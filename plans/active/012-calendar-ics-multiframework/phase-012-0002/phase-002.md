# Stage 002: Multi-Framework Expansion — Unified Agenda & Public Laws

- Campaign: [012](../012-plan.md)
- Linear issue: `DEV-149` (`[CAL-6]`)
- Status: push-ready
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

**Part 001 — backend date sources (`c2e6672`, snapshot `d60b9ba`).** Agenda and Public Law event extraction, source-aware `default_kinds`, the snapshot, `API.md` and QUIRK-008/QUIRK-009; `tests/test_calendar.py` grew to 36 tests.

**Part 002 — banner, list and source chips (`31b554e`).** `core/calendar_model.ts` (`SOURCE_KINDS`, `defaultKindsForSources`, the `filterEvents` source guard, `eventDayKey` null for `plaw_enacted`), `views/calendar.ts` (Sources chips, `toggleSources`, `projectedHtml` / `enactedHtml`, the radar *Projected* section, `eventTitleHtml` / `agencyText`), `state.ts`, `13_calendar.css`, `unit.test.ts` and `test_browser_parity.py` (`test_calendar_agenda_and_public_law_sources`). Frontend `npm test` 44/44, `tsc --noEmit` and oxlint clean, `static/dist/` rebuilt in the same commit; darwin baselines re-recorded locally and linux via Docker (`make baselines-linux`, 7 passed on both the record and verify passes); `win32` is still to be re-recorded in the PR.

**Part 003 — Quarter/Horizon evaluation, docs and verification.** The evaluation was measured against a real corpus rather than estimated: `python -m app.agenda --years 1` built the 202510 edition (3,954 entries, 17.6 MB), and `calendar.events(2026-01-01, 2027-12-31, sources=["agenda"])` returned 2,784 events — 321 day-precision and 2,463 (88%) month-precision. A normal month holds 70–200 projections (2026-08: 147, 2026-09: 180, 2026-11: 195, 2026-12: 73); July 2026 holds 1,348 across 1,337 distinct RINs, because `07/00/2026` is the edition's undated placeholder (its run date is 2026-07-03) and covers about a third of the edition (recorded in QUIRK-008). **Recommendation: no Quarter/Horizon campaign.** The horizon is not the gap — the radar already reads 90 days in three bands, and a quarter view would only multiply the month's volume by three. What the data justifies is a bounded follow-up on the **Projected this month** banner: group rows by agency and kind (or cap them behind "show N more" and lean on the existing agency/kind filters), and give the run-month `MM/00` rows an explicit "date not set" treatment instead of a July claim. Both are calendar-local (a server precision/kind tag plus banner markup and one baseline), so they belong in a follow-up issue rather than folded into this stage.

Docs pass: `README.md`'s calendar bullet now names all four sources, the banner, the enacted list and the `.ics` export; `reader/README.md` says where each date comes from (FR archive, PI cache, Agenda, Public Laws) and that only the newest Agenda edition contributes; `CLAUDE.md`'s calendar paragraph (Part 002) and `docs/bugs,quirks/README.md` QUIRK-008 carry the measured facts.

Verification: non-browser backend suite **878 passed, 564 subtests**; `tests/test_build_stamp.py tests/test_calendar.py tests/test_calendar_ics.py tests/test_api_snapshots.py` **81 passed**; `ruff` clean and `mypy` clean (93 files). `make check` runs as its parts here because this worktree has no `.venv`. The earlier 1-failure run of the suite was the secret scan reading the 17 MB Agenda download mid-write; it passes once the build finishes.

## Risks and rollback

- `timetable_json` carries noise (`MM/00/YYYY`, `To Be Determined`, empty strings, `Completed Actions`); each case is skipped and locked by a test. Public Laws are dense (hundreds per Congress), so they default off and never become day pills. Rollback via `git revert` and rebuild `reader/static/dist/`.

## Parts

Parts register: [012-0002-parts.md](012-0002-parts.md)

- [x] 001: Extend `reader/app/calendar.py` with newest-edition Unified Agenda and Public Law sources, tests and quirks register
- [x] 002: "Projected this month" banner, "Enacted this month" list, `#/law/{id}` links and source chips
- [x] 003: Record Quarter/Horizon evaluation, final docs pass and verification
