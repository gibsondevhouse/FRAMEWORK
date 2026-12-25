# Federal Regulatory Ingest Quirks & Edge Cases Log

This document tracks idiosyncrasies, data anomalies, duplicate identifiers, and formatting quirks across federal legal corpora — the Code of Federal Regulations (eCFR), United States Code (OLRC USLM), U.S. Constitution and Public Laws (GovInfo bulk data), Federal Register (FR API v1), and Unified Agenda (reginfo.gov XML). State-law corpuses are out of scope per the federal-only platform direction (2026-11-19).

---

## Index of Quirks & Edge Cases

| ID | Corpus | Scope | Severity | Summary | Full Detail Doc |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **QUIRK-001** | eCFR | Title 14 (FAA) | Resolved | Duplicate SFAR appendix identifiers across parts cause `UNIQUE constraint failed: sections.id` (fixed via part-qualified IDs in `ingest/tree.py` & `parse.py`) | [title-14-sfar-duplicate-sections-id.md](title-14-sfar-duplicate-sections-id.md) |
| **QUIRK-002** | eCFR | Title 47 (FCC) | Resolved | Duplicate `Alphabetical Index` appendix identifiers across Parts 73, 74, 76, 78 (fixed via part-qualified IDs in `ingest/tree.py` & `parse.py`) | [title-14-sfar-duplicate-sections-id.md](title-14-sfar-duplicate-sections-id.md) |
| **QUIRK-003** | eCFR | Title 35 | Informational | Reserved title; eCFR returns HTTP 404 for structure JSON | Handled gracefully by library views |
| **QUIRK-004** | eCFR | Cross-Title | Moderate | Un-nested loose sections following empty subpart headers | Handled via `nest_loose_sections` in `tree.py` |
| **QUIRK-005** | State Codes | Cal/OSHA (Title 8 CCR) | Out of Scope | Historical note: non-standard state section numbering (`§ 3203`, `§ 5192`); state-law ingestion is out of scope under the federal-only direction | Out of Scope |
| **QUIRK-006** | U.S.C. | Federal Titles (USLM XML) | Architectural | Uncodified statutory notes and historical notes sharing section references | **Mitigated**: `ingest/uslm.py` stores notes apart from section text (`notes` table, category editorial / statutory / executive by crossHeading); URRI scheme still planned |
| **QUIRK-007** | U.S.C. | Section ids (OLRC USLM) | Moderate | Section ids keep the OLRC's en dash (`2000e–2`; 1,711 of 8,017 ids on the development install), while citations, `uslm_html.usc_href` and `law_usc.section` use a hyphen. A dashed section is never matched locally: reader links to it fall back to Cornell, and "Enacted by" misses its laws | **Resolved** (2026-12-20): `ids.canon_section` gives the one hyphen key; `usc_store.normalize_section_id`/`known_ids`/`has_section`/`get_section`, `plaw.laws_for_usc`, `uslm_html.usc_href` and `usc_citations._usc_citers` all canonicalize (or search both spellings), so a dashed section resolves locally and matches `law_usc` |
| **QUIRK-008** | Unified Agenda | reginfo.gov XML timetable | Moderate | `TTBL_DATE` mixes `MM/DD/YYYY`, month-only `MM/00/YYYY` and the literal `To Be Determined`; the same RIN repeats in every edition, each with its own timetable, and actions such as `Completed Actions` are not deadlines. Measured on the 202510 edition (2026-12-25): of 2,784 calendar events in 2026–2027, 2,463 (88%) are month-only, and 1,337 entries share `07/00/2026` — the edition's run month (2026-07-03) — so a `00` day in the run month reads as the source's "date not yet set" placeholder rather than a real commitment | **Handled** (2026-12-25): the calendar reads only `MAX(edition)`, maps only NPRM / final-rule / comment-period actions, turns a `00` day into a month-precision event dated the 1st (never a fabricated day pill, never in `.ics`), and skips TBD, blank and impossible dates (`app/calendar.py`, `tests/test_calendar.py`). A `00` day whose month is the edition's own run month (the `editions` row's `run_date`) is the source's "date not yet set" placeholder, so it is served with `undated: true` rather than as a claim about that month; the UI buckets those rows under **Date not yet set**, and the Projected banner groups the rest by agency with a per-group count and a capped preview, so the 1,348-entry July 2026 run month stays a short readable banner |
| **QUIRK-009** | Federal Register | Public Inspection feed | Informational | The PI feed is a rolling window: a filing leaves it once the document prints, so its `scheduled_on` date must yield to the published document rather than duplicate it | **Handled** (2026-12-25): the calendar dedupes by document number — anything in `fr.sqlite3` wins and its PI filing is dropped; PI rows never become event kinds once published (`PublicInspectionTests`) |
| **QUIRK-010** | eCFR | Title 29 Part 1910 | Informational | Tree labels sometimes repeat their own heading (`General — General`, `[Reserved] — Reserved`) and prime-marked chemical names can drop a digit (`3,′-Dichlorobenzidine` from the eCFR XML text). Needs re-verification on a fresh Title 29 build | **Mitigated** (2026-12-25): Library rows dedupe a name that repeats its label (`rowName` in `core/library_meta.ts`, unit-tested); the source text itself is left as extracted |

---

## Multi-Framework Federal Extensibility Principles

1. **Never Assume Globally Unique Section Numbers**:
   Within a title or sub-division, identifiers like `"Alphabetical Index"`, `"Appendix A"`, `"Table 1"`, or `"SFAR 97"` recur across parts and chapters.
2. **Corpus Namespacing (URRI Scheme)**:
   Every federal entity resolves to a Uniform Regulatory Resource Identifier:
   `reg://federal/[corpus]/[collection]/[unit]` (e.g., `cfr`, `usc`, `fr`, `constitution`, `plaw`, `agenda`).
   Implemented in `reader/app/ids.py` (DM-101), which holds the grammar; `python -m app.resolve` resolves a citation or id.
3. **Pluggable Federal Ingestion Adapters**:
   Each federal legal publisher (eCFR XML/JSON, Federal Register API v1, OLRC USLM XML for U.S.C., GovInfo bulk data for Constitution & Public Laws, reginfo.gov XML for Unified Agenda) implements an independent ingest pipeline.
