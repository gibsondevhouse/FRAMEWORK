# Campaign 012: iCalendar (.ics) Export & Multi-Framework Expansion

## Metadata

- Milestone: M6 — Calendar · Federal Deadlines & Regulatory Timeline
- Linear issues: `DEV-148` (`[CAL-5]`), `DEV-149` (`[CAL-6]`)
- Domain: full-stack
- Lifecycle: discovery
- Status: merged (`dev`)
- Owner: TBD
- Source revision: `HEAD`
- Target: `reader/app/calendar_ics.py` *(new)*, `reader/app/calendar.py`, `reader/app/schemas.py`, `reader/app/routers/calendar.py`, `reader/tests/test_calendar_ics.py` *(new)*, `reader/tests/test_calendar.py`, `reader/tests/test_api_snapshots.py`, `reader/tests/snapshots/get_calendar.json`, `reader/tests/snapshots/route_inventory.json`, `reader/API.md`, `docs/bugs,quirks/README.md`, `CLAUDE.md`, `README.md`, `reader/README.md`, `reader/frontend/src/core/calendar_model.ts`, `reader/frontend/src/views/calendar.ts`, `reader/frontend/src/styles/13_calendar.css`, `reader/frontend/tests/unit.test.ts`, `reader/tests/test_browser_parity.py`, `reader/static/dist/`
- Branch or PR: `feat/c012-calendar-ics-multiframework`
- Depends on: `011`
- Line budget: 1,550 changed lines (750 + 800)

## Description

Complete the open-standards Calendar experience: RFC 5545 `.ics` export (works natively with Google Calendar, Microsoft Outlook and Apple Calendar, zero OAuth) and a multi-framework expansion so Unified Agenda timetables and Public Law enactments join the calendar as peer federal sources alongside the Federal Register.

## Source evidence

- Linear milestone `985fadce-787b-4129-9aea-2f43e3809f74` — `DEV-148` (`[CAL-5]`) and `DEV-149` (`[CAL-6]`).
- `reader/DATA_DICTIONARY.md` — `agenda.sqlite3.entries` has PK `(rin, edition)`, `edition` as `YYYYMM` (yearly files `YYYY00`; sortable, newest = `MAX(edition)`), `timetable_json` as `[{"action", "date", "fr_citation"}]` where `date` is **`MM/DD/YYYY`** from reginfo and month-only dates are **`MM/00/YYYY`** (real fixtures: `"08/30/2024"`, `"11/00/2026"`, `"12/00/2026"` in `tests/test_new_corpora.py:96-99`), `cfr_json`, `agency`, `parent`, `title`. The same RIN appears in several editions.
- `reader/DATA_DICTIONARY.md` — `plaw.sqlite3.laws` has `id` (PK), `approved_date` as ISO `YYYY-MM-DD` (USLM `approvedDate`), `citation`, `statute`, `title`; `law_usc(law_id, title, section, kind)` links into the U.S. Code.
- Existing event contract from `010`: id `{source}:{document_number}:{kind}:{date}`, `source` ∈ `fr | pi`, `precision` ∈ `day | month`; `#/law/{id}` is built by `lawHref` (`core/plaw.ts:13`).
- RFC 5545: `VCALENDAR` requires `VERSION:2.0` and `PRODID`; `VEVENT` requires `UID` and `DTSTAMP` (UTC); all-day uses `DTSTART;VALUE=DATE` with an exclusive next-day `DTEND;VALUE=DATE`; lines end CRLF and fold at 75 octets.

## Verified official documentation & snippets

- **IETF RFC 5545 — iCalendar** ([datatracker.ietf.org/doc/html/rfc5545](https://datatracker.ietf.org/doc/html/rfc5545)):
  - **§3.1 Content Lines:** delimited by `CRLF` (`\r\n`); max **75 octets** (UTF-8 bytes, excluding CRLF); fold by inserting `\r\n ` (space `0x20`) without splitting multi-byte UTF-8 sequences.
  - **§3.3.11 `TEXT` escaping:** escape `\` → `\\`, `;` → `\;`, `,` → `\,`, and newlines → `\n`.
  - **§3.6.1 `VEVENT` all-day dates:** `DTEND;VALUE=DATE` is **non-inclusive** (a single-day event on `2027-06-28` uses `DTSTART;VALUE=DATE:20270628` and `DTEND;VALUE=DATE:20270629`).
  ```ics
  BEGIN:VCALENDAR
  VERSION:2.0
  PRODID:-//FRAMEWORK//Calendar//EN
  CALSCALE:GREGORIAN
  BEGIN:VEVENT
  UID:fr:2026-17726:comment_deadline:2027-01-12@framework.local
  DTSTAMP:20261224T000000Z
  DTSTART;VALUE=DATE:20270112
  DTEND;VALUE=DATE:20270113
  SUMMARY:Comment deadline: Hazard Communication\, Revised
  DESCRIPTION:91 FR 55744\nDocket: OSHA-2026-0001\; 29 CFR 1910.1200
  END:VEVENT
  END:VCALENDAR
  ```
  ```python
  def escape_ics_text(value: str) -> str:
      return (
          value.replace("\\", "\\\\")
          .replace(";", "\\;")
          .replace(",", "\\,")
          .replace("\r\n", "\\n")
          .replace("\r", "\\n")
          .replace("\n", "\\n")
      )

  def fold_ics_line(line: str, limit: int = 75) -> str:
      out: list[str] = []
      buf: list[str] = []
      octets = 0
      for ch in line:
          ch_bytes = len(ch.encode("utf-8"))
          if octets + ch_bytes > limit and buf:
              out.append("".join(buf))
              buf = [" ", ch]
              octets = 1 + ch_bytes
          else:
              buf.append(ch)
              octets += ch_bytes
      if buf:
          out.append("".join(buf))
      return "\r\n".join(out)
  ```
- **FastAPI Custom `Response`** ([fastapi.tiangolo.com/advanced/custom-response/](https://fastapi.tiangolo.com/advanced/custom-response/)):
  ```python
  from fastapi import Response

  return Response(
      content=ics_payload,
      media_type="text/calendar; charset=utf-8",
      headers={
          "Content-Disposition": 'attachment; filename="framework-calendar.ics"',
          "Cache-Control": "no-store",
      },
  )
  ```
- **RegInfo.gov Unified Agenda XML** ([reginfo.gov](https://www.reginfo.gov/)) — `<TIMETABLE_LIST>` holds `<TIMETABLE>` items with `<TTBL_ACTION>` and `<TTBL_DATE>` (`MM/DD/YYYY`, month-only `MM/00/YYYY`, or literal `To Be Determined`):
  ```xml
  <TIMETABLE_LIST>
    <TIMETABLE>
      <TTBL_ACTION>Final Rule</TTBL_ACTION>
      <TTBL_DATE>To Be Determined</TTBL_DATE>
    </TIMETABLE>
  </TIMETABLE_LIST>
  ```
- **GovInfo / USLM Public Laws** ([govinfo.gov](https://www.govinfo.gov/)) — `<approvedDate>` inside `<meta>` uses ISO 8601 `YYYY-MM-DD`:
  ```xml
  <meta>
    <congress>117</congress>
    <approvedDate>2022-12-13</approvedDate>
  </meta>
  ```

## Scope

### Stage 1 — RFC 5545 iCalendar (`.ics`) export (`DEV-148` / `[CAL-5]`, 750 lines)
- Add `reader/app/calendar_ics.py` *(new)* with `render_ics(events, *, now: datetime)`: `VCALENDAR` (`VERSION:2.0`, `PRODID:-//FRAMEWORK//Calendar//EN`, `CALSCALE:GREGORIAN`, `X-WR-CALNAME:FRAMEWORK deadlines`) and one `VEVENT` per event — `UID:{event.id}@framework.local` (stable for the same source/document/kind/date), `DTSTAMP` in UTC from `now` (injectable for tests), `DTSTART;VALUE=DATE:{YYYYMMDD}`, `DTEND;VALUE=DATE:{next day}`, `SUMMARY` (`{kind label}: {title}`), `DESCRIPTION` (citation, agency, doc type, docket ids, RINs, CFR refs, "Source: FRAMEWORK"). Text escapes `\`, `;`, `,` and newlines; lines fold at 75 UTF-8 octets on character boundaries with CRLF + space. Events with `precision: "month"` are skipped (never fabricate a day).
- Add `GET /api/calendar/export.ics` in `reader/app/routers/calendar.py`: either `id=<event id>` (single event; unknown id → 404 `{"detail": "Unknown calendar event."}`) or the same filters as `GET /api/calendar` (`start`, `end`, `types`, `source`, `agency`, `title`, `part`, `doc_type`); `id` wins when both are given. Headers: `Content-Type: text/calendar; charset=utf-8`, `Content-Disposition: attachment; filename="framework-calendar.ics"` (single event: `framework-event.ics`), `Cache-Control: no-store`; zero network calls.
- Wire **Add to Calendar (.ics)** on each Day Detail / Radar item and **Export view (.ics)** in the toolbar (`views/calendar.ts`), both plain same-origin `<a download>` links built by `exportHref(...)` in `core/calendar_model.ts` from the current hash query.
- Update `route_inventory.json`, `reader/API.md` and `reader/README.md`; add `reader/tests/test_calendar_ics.py` *(new)*.

### Stage 2 — Multi-framework expansion (`DEV-149` / `[CAL-6]`, 800 lines)
- Extend `reader/app/calendar.py`:
  - **Unified Agenda (`agenda.sqlite3`)**: read **only the newest edition** (`SELECT MAX(edition) FROM entries`); parse `timetable_json`; action map (case-insensitive): `NPRM`/`ANPRM`/`SNPRM` → `agenda_nprm`; `Final Rule`/`Final Action`/`Interim Final Rule`/`Direct Final Rule` → `agenda_final_rule`; `Comment Period End`/`Comment Period` → `agenda_comment_end`; skip `Completed Actions` and anything unmatched. Dates are `MM/DD/YYYY`; day `00` (`MM/00/YYYY`) becomes `precision: "month"`, `date: "YYYY-MM-01"`; other dates are `precision: "day"`; blank, `To Be Determined`, `00/…` and impossible dates are skipped, never raised. Event: `id = agenda:{rin}:{kind}:{date}`, `source: "agenda"`, `rin`, `edition`, `title`, `agency` (parent + agency), `cfr_refs` parsed from `cfr_json` strings like `"29 CFR 1910"`.
  - **Public Laws (`plaw.sqlite3`)**: `laws` rows whose `approved_date` matches `^\d{4}-\d{2}-\d{2}$` become `kind: "plaw_enacted"`, `source: "plaw"`, `law_id`, `title`, `citation`, `precision: "day"`, `id = plaw:{law_id}:enacted:{date}`.
  - `source` filter accepts `fr,pi,agenda,plaw` (default stays `fr,pi`); `types` gains the four new kinds (when `types` is omitted, include every kind of the requested sources except `publication`).
- Frontend `#/calendar`: framework/source chips — *Federal Register* (`fr,pi`, on by default), *Unified Agenda*, *Public Laws* (off by default); month-precision agenda events render in a **non-collapsible** "Projected this month" banner listing the shown month's items (and a "Projected" section in Radar), never in day cells and never in `.ics`; `plaw_enacted` events are never day pills — they render in an "Enacted this month" list beside/below the grid linking `lawHref(law_id)`; day-precision agenda events are normal day pills.
- Register the ingest quirks in `docs/bugs,quirks/README.md` (Unified Agenda `MM/DD/YYYY` + `MM/00/YYYY` month-only dates, multi-edition rows, Public Inspection rolling cache).
- Evaluate whether a Quarter/Horizon view is warranted by Agenda density and record the recommendation in Evidence (no implementation).

## Out of scope

- Direct Google Calendar / Gmail API OAuth integration.
- Direct Microsoft Graph API (Outlook email/calendar) OAuth integration.
- Hosted live `webcal://` subscription tokens (can be proposed later if hosted mode needs them).
- Implementing a Quarter/Horizon view (evaluate only; spin out a follow-up campaign if warranted).

## Target behavior

Any user can export a single federal deadline or a filtered calendar view as a valid `.ics` file that imports cleanly into Google Calendar, Microsoft Outlook and Apple Calendar, and can view Federal Register filings, Unified Agenda projections and Public Law enactments side by side on the same calendar — with month-only projections never pinned to a fabricated day.

## Effects

- Data and migration: None (read-only over `fr.sqlite3`, `osha_news.sqlite3`, `agenda.sqlite3`, `plaw.sqlite3`; zero migrations).
- Security and authorization: `GET /api/calendar/export.ics` is a safe GET, sets `Content-Type: text/calendar; charset=utf-8`, `Content-Disposition: attachment` and `Cache-Control: no-store`, strips CRLF injection from every field, and performs zero network calls; same middleware rules as `/api/calendar`.
- UI and interaction: `.ics` export links, three source chips, a "Projected this month" banner, an "Enacted this month" list; tokens and `@container` only; Contents sidebar untouched.
- Failure and recovery: a missing `agenda.sqlite3` or `plaw.sqlite3` yields no events for that source without failing the rest of the calendar; unparseable Agenda dates are skipped.

## Acceptance criteria

- [x] `reader/tests/test_calendar_ics.py` passes escaping, 75-octet UTF-8-safe folding, CRLF, `VALUE=DATE` with exclusive next-day `DTEND`, `VERSION`/`PRODID`/`CALSCALE`, UTC `DTSTAMP`, stable `UID`, month-precision exclusion and empty-list output.
- [x] `GET /api/calendar/export.ics` works for a single `id` (404 on unknown) and for filtered views, and is recorded in `route_inventory.json` and `reader/API.md`.
- [x] Agenda reads the newest edition only; `MM/00/YYYY` entries become `precision: "month"` with `date: YYYY-MM-01`, never a day `01` pill; malformed/TBD/`00/…` dates are skipped; public law enactments link to `#/law/{id}` and never appear as day pills.
- [x] Source chips toggle `source=` in the hash query; `docs/bugs,quirks/README.md` records the Agenda date and edition quirks.
- [x] `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build`, `pytest tests/test_build_stamp.py`, and `make check` pass at every frontend commit.

## Risks

- Agenda `timetable_json` carries real-world noise (`MM/00/YYYY`, `To Be Determined`, empty strings, past dates, `Completed Actions` rows); the parser skips anything it cannot parse and a test locks each case.
- Public Laws are dense (hundreds per Congress); they default off and render in a list, never on day cells.

## Rollback

Revert the PR; `reader/static/dist/` is rebuilt and committed with the source revert.

## Definition of done

- [x] Every acceptance criterion has recorded evidence.
- [x] No placeholder or stub is presented as complete behavior.
- [x] No secrets or sensitive evidence are committed.

## Stages

- [x] [Stage 001: RFC 5545 iCalendar (.ics) Export](phase-012-0001/phase-001.md) (`DEV-148`, budget: 750 lines)
- [x] [Stage 002: Multi-Framework Expansion — Unified Agenda & Public Laws](phase-012-0002/phase-002.md) (`DEV-149`, budget: 800 lines)
