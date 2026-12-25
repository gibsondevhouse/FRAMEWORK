# Stage 002: Compose Sidecar, Live Reload, Hermetic Tests & Docs

- Campaign: [016](../016-plan.md)
- Linear issue: `DEV-150` (`[HOST-1]`)
- Status: push-ready
- Depends on: [Stage 001](../phase-016-0001/phase-001.md)
- Line budget: 650 changed lines (180 + 320 + 150)

## Description

Wire the scheduled ingest runner into `docker-compose.yml` and `hosted.env.example`, add safe reload-stamp polling in the serving app (disabled in tests), verify every branch hermetically in `reader/tests/test_ingest_schedule.py`, and update operator/architecture docs.

## Entry state

- Stage 001 is complete: `reader/app/ingest_schedule.py` works via CLI with file locking, snapshot/rollback, offline integrity gate, status JSON, reload stamp, and flushed alerts.

## Exit state

- `docker compose config` validates the new `ingest` service sharing `framework-data:/data`.
- Serving `app` automatically calls `library.reload_installed()` when `DATA_DIR/ingest-reload.stamp` changes (guarded off in tests and local non-reload runs if desired).
- `reader/tests/test_ingest_schedule.py`, `ruff`, `mypy`, `schema_doc --check`, and the non-browser pytest suite pass.
- `docs/operations.md`, `CLAUDE.md`, `README.md`, and `reader/README.md` are updated.

## Target files and modules

- `docker-compose.yml`
- `hosted.env.example`
- `reader/app/main.py` (minimal reload-stamp watcher started in lifespan only when not in tests / `INGEST_RELOAD_WATCH` enabled)
- `reader/app/config.py` (env helpers for `INGEST_*` if needed)
- `reader/tests/test_ingest_schedule.py` *(new)*
- `docs/operations.md`, `CLAUDE.md`, `README.md`, `reader/README.md`

## Contracts preserved

- `AGENTS.md` #4 (hermetic tests; no background watcher started by tests), #5 (thread-safe `library.reload_installed()`), #10 (redacted secrets), #11/#15 (zero new unauthenticated HTTP routes; hosted admin gates untouched).

## Validation

- `cd reader && ../.venv/bin/python -m pytest tests/test_ingest_schedule.py -v`
- `cd reader && ../.venv/bin/ruff check app tests && ../.venv/bin/mypy app && ../.venv/bin/python -m app.schema_doc --check`
- `cd reader && ../.venv/bin/python -m pytest tests -q --ignore=tests/test_browser_parity.py --ignore=tests/test_milestone2_browser.py --ignore=tests/test_milestone3_browser.py --ignore=tests/test_hosted_browser.py`
- `docker compose config` (if Docker CLI is installed; otherwise verify YAML syntax cleanly with Python/PyYAML or note it)

## Evidence

- Part commits `160809b`, `0e5ea68` and the docs close-out commit; `tests/test_ingest_schedule.py` (21 passed), ruff, mypy, `schema_doc --check`, the full non-browser suite (900 passed) and `docker compose config` pass.
