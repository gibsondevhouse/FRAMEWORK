# Stage 002: Builder/Scheduler Hooks, Hermetic Tests & Docs

- Campaign: [017](../017-plan.md)
- Linear issue: `DEV-151` (`[HOST-2]`)
- Status: push-ready
- Depends on: [Stage 001](../phase-017-0001/phase-001.md)
- Line budget: 700 changed lines (260 + 440)

## Description

Wire post-promotion change recording into every corpus builder (for manual CLI builds) and strictly after `integrity_gate` in `ingest_schedule.py`, add comprehensive hermetic tests in `reader/tests/test_changes.py` (including query-plan and backup round-trip assertions), and update merge-order docs.

## Entry state

- Stage 001 is complete: `changes_store.py` and `changes.py` pass `ruff`, `mypy`, `schema_doc --check`, and `tests/test_migrate.py`.

## Exit state

- Manual CLI builds and scheduled `ingest_schedule.py` promotions both populate `changes.sqlite3` safely; partial/failed/integrity-rejected builds emit nothing.
- `reader/tests/test_changes.py` and the full non-browser pytest suite pass with zero route/frontend changes.

## Target files and modules

- `reader/app/build.py`, `reader/app/usc_build.py`, `reader/app/constitution.py`, `reader/app/fr_build.py`, `reader/app/plaw.py`, `reader/app/agenda.py`, `reader/app/ingest_schedule.py`
- `reader/tests/test_changes.py` *(new)*
- `CLAUDE.md`, `README.md`, `reader/README.md` *(merge-order docs)*

## Contracts preserved

- `AGENTS.md` #4 (`HermeticTestCase`), #5 (atomic swaps untouched; no partial-build pollution), #10 (no secrets).

## Validation

- `cd reader && ../.venv/bin/python -m pytest tests/test_changes.py tests/test_ingest_schedule.py tests/test_migrate.py -v`
- `cd reader && ../.venv/bin/ruff check app tests && ../.venv/bin/mypy app && ../.venv/bin/python -m app.schema_doc --check`
- `cd reader && ../.venv/bin/python -m pytest tests -q --ignore=tests/test_browser_parity.py --ignore=tests/test_milestone2_browser.py --ignore=tests/test_milestone3_browser.py --ignore=tests/test_hosted_browser.py`

## Evidence

- Builder hooks (`build.py`, `usc_build.py`, `constitution.py`, `fr_build.py`, `plaw.py`, `agenda.py`) + `ingest_schedule.py` post-integrity recording; `tests/test_changes.py` (14 passed), full non-browser suite (914 passed, 573 subtests), ruff/mypy/schema_doc green; docs updated (`CLAUDE.md`, `README.md`, `reader/README.md`).
