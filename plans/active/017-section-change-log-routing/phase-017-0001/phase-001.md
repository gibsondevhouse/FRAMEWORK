# Stage 001: `changes.sqlite3` Store, Hasher, Diff Engine & Upstream Routing

- Campaign: [017](../017-plan.md)
- Linear issue: `DEV-151` (`[HOST-2]`)
- Status: ready
- Depends on: Campaign `016` (`pr-ready` on `feat/c016-automated-hosted-ingest`)
- Line budget: 950 changed lines (320 + 330 + 300)

## Description

Create the append-only `changes.sqlite3` store (registered in `app/migrate.py` and documented in `DATA_DICTIONARY.md`), implement normalized content hashing, idempotent edition diffing, and upstream document routing (`fr` → CFR, `plaw` → U.S.C., `agenda` → CFR), and hook recording safely into the corpus builders and `ingest_schedule.py` post-integrity-gate promotion.

## Entry state

- Campaign `016` (`ingest_schedule.py`) promotes corpus editions only after `integrity_gate(target)` passes and `discard_snapshots(target)` completes.
- No `changes.sqlite3`, `app/changes_store.py`, or `app/changes.py` exists.

## Exit state

- `changes.sqlite3` is managed by `app/migrate.py` and `reader/DATA_DICTIONARY.md` matches `python -m app.schema_doc --check`.
- Corpus builders and `ingest_schedule.py` record normalized section diffs and upstream routings idempotently, writing baselines only on first build and emitting nothing on partial or failed/rejected builds.

## Target files and modules

- `reader/app/changes_store.py` *(new)*
- `reader/app/changes.py` *(new)*
- `reader/app/migrate.py`
- `reader/DATA_DICTIONARY.md`
- `reader/app/build.py`, `reader/app/usc_build.py`, `reader/app/constitution.py`, `reader/app/fr_build.py`, `reader/app/plaw.py`, `reader/app/agenda.py`, `reader/app/ingest_schedule.py`

## Contracts preserved

- `AGENTS.md` #4 (no network, no background threads on import), #5 (`migrate.ensure` before writes, read-only connections, `DATA_DICTIONARY.md` regenerated), #10 (no secrets).

## Validation

- `cd reader && ../.venv/bin/ruff check app tests && ../.venv/bin/mypy app && ../.venv/bin/python -m app.schema_doc --check`
