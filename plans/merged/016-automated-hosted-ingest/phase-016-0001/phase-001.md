# Stage 001: Scheduled Runner, Integrity Gate & Alert Flush

- Campaign: [016](../016-plan.md)
- Linear issue: `DEV-150` (`[HOST-1]`)
- Status: push-ready
- Depends on: none
- Line budget: 750 changed lines (300 + 280 + 170)

## Description

Build the standalone hosted ingest runner (`reader/app/ingest_schedule.py`) with exclusive file locking, served-corpus discovery, edition-gated refresh dispatchers, per-corpus pre-build snapshot + offline integrity gate + rollback, synchronous alert flushing in `reader/app/alerts.py`, and the `--once` / `--loop` / `--dry-run` CLI.

## Entry state

- Corpus builders (`build.py`, `fr_build.py`, `usc_build.py`, `plaw.py`, `agenda.py`, `constitution.py`), `app/integrity.py` (`run(..., online=False)`), and `app/alerts.py` (`notify()`) all exist.
- `app/alerts.py` posts alerts only on a daemon thread, which a short-lived CLI process can exit before completing.
- No scheduled runner, lock file, or integrity-gated promote/rollback wrapper exists.

## Exit state

- `python -m app.ingest_schedule --once` acquires `DATA_DIR/ingest.lock`, checks served corpora, refreshes only what is due, validates each promoted corpus with `integrity.run(online=False)`, rolls back on any error/failure, writes `DATA_DIR/ingest-status.json`, flushes alerts synchronously, and exits `0` (ok/unchanged/locked) or `1` (any corpus failed).
- No SQLite schema changes; no new HTTP routes.

## Target files and modules

- `reader/app/alerts.py`
- `reader/app/ingest_schedule.py` *(new)*

## Contracts preserved

- `AGENTS.md` #4 (no background threads started on import), #5 (no schema changes; safe SQLite backup/restore), #8 (sanctioned APIs only), #10 (all details redacted via `config.redact_secrets`).

## Validation

- `cd reader && ../.venv/bin/ruff check app/alerts.py app/ingest_schedule.py && ../.venv/bin/mypy app`
- `cd reader && ../.venv/bin/python -m app.ingest_schedule --help`

## Evidence

- Part commits `4645782`, `614fe16`; `ruff check app/alerts.py app/ingest_schedule.py`, `mypy app` and `python -m app.ingest_schedule --help` pass.
