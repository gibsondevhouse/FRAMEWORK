# Stage 001: `changes.sqlite3` Store, Hasher, Diff Engine & Upstream Routing

- Campaign: [017](../017-plan.md)
- Linear issue: `DEV-151` (`[HOST-2]`)
- Status: push-ready
- Depends on: Campaign `016` (`merged` on `dev` at `f0d1f45`)
- Line budget: 800 changed lines (280 + 290 + 230)

## Description

Create the append-only `changes.sqlite3` store (registered in `migrate.py`, `schema_doc.py`, `tests/store_baselines.json`, `tests/test_migrate.py`, and `DATA_DICTIONARY.md`), implement normalized content hashing, deterministic one-line summaries, idempotent edition diffing, and upstream routing (`fr_store.document_cfr`, `plaw.law_usc`, `agenda` `cfr_json`).

## Entry state

- Campaign `016` (`ingest_schedule.py`) is merged on `dev` (`f0d1f45`).
- No `changes.sqlite3`, `app/changes_store.py`, or `app/changes.py` exists.

## Exit state

- `changes.sqlite3` is registered in `migrate.KINDS` / `MIGRATIONS` and `DATA_DICTIONARY.md` passes `python -m app.schema_doc --check`.
- `app/changes.py` exposes `normalize_text`, `content_hash`, `summarize_change`, `record_corpus_diff`, `record_fr_routing`, `record_plaw_routing`, `record_agenda_routing`, and `record_target`.

## Target files and modules

- `reader/app/changes_store.py` *(new)*
- `reader/app/changes.py` *(new)*
- `reader/app/migrate.py`, `reader/app/schema_doc.py`, `reader/DATA_DICTIONARY.md`
- `reader/tests/store_baselines.json`, `reader/tests/test_migrate.py`

## Contracts preserved

- `AGENTS.md` #4 (hermetic, no network), #5 (`migrate.ensure` before writes, read-only connections, `DATA_DICTIONARY.md` regenerated), #10 (no secrets).

## Validation

- `cd reader && ../.venv/bin/ruff check app/changes_store.py app/changes.py app/migrate.py app/schema_doc.py tests/test_migrate.py`
- `cd reader && ../.venv/bin/mypy app`
- `cd reader && ../.venv/bin/python -m app.schema_doc --check`
- `cd reader && ../.venv/bin/python -m pytest tests/test_migrate.py -q`

## Evidence

- `changes_store.py` + `changes.py` (normalization, hashing, summaries, diff engine, FR/PLAW/Agenda routing); registries in `migrate.py`, `schema_doc.py`, `tests/store_baselines.json`, `tests/test_migrate.py`, `DATA_DICTIONARY.md`; `tests/test_changes.py` passes (14).
