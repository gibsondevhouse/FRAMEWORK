# Stage 002: `GET /api/changes` API, Snapshots, Hermetic Tests & Docs

- Campaign: [017](../017-plan.md)
- Linear issue: `DEV-151` (`[HOST-2]`)
- Status: ready
- Depends on: [Stage 001](../phase-017-0001/phase-001.md)
- Line budget: 800 changed lines (250 + 400 + 150)

## Description

Expose `GET /api/changes` mounted ahead of `/api/{title}` with Pydantic models and golden snapshots, add comprehensive hermetic tests in `reader/tests/test_changes.py`, and update API/architecture/user docs plus Campaign `017` status files.

## Entry state

- Stage 001 is complete: `changes_store.py`, `changes.py`, `migrate.py`, `DATA_DICTIONARY.md`, and builder/`ingest_schedule` hooks are wired and passing `ruff`, `mypy`, and `schema_doc --check`.

## Exit state

- `GET /api/changes` returns typed, filtered, paginated change rows (or empty `200` when `changes.sqlite3` is absent), pinned in `route_inventory.json` and `get_changes.json`.
- `reader/tests/test_changes.py`, `test_api_snapshots.py`, `ruff`, `mypy`, `schema_doc --check`, and the full non-browser pytest suite pass.
- Docs (`reader/API.md`, `CLAUDE.md`, `README.md`, `reader/README.md`) and plan files are updated.

## Target files and modules

- `reader/app/schemas.py`
- `reader/app/routers/changes.py` *(new)*
- `reader/app/main.py`
- `reader/tests/test_api_snapshots.py`, `reader/tests/snapshots/get_changes.json` *(new)*, `reader/tests/snapshots/route_inventory.json`
- `reader/tests/test_changes.py` *(new)*
- `reader/API.md`, `CLAUDE.md`, `README.md`, `reader/README.md`

## Contracts preserved

- `AGENTS.md` #2 (`route_inventory.json`, golden snapshot), #3 (router mount order, whole-module imports), #4 (`HermeticTestCase`), #5 (read-only store access, `DATA_DICTIONARY.md`).

## Validation

- `cd reader && ../.venv/bin/python -m pytest tests/test_changes.py tests/test_api_snapshots.py -v`
- `cd reader && ../.venv/bin/ruff check app tests && ../.venv/bin/mypy app && ../.venv/bin/python -m app.schema_doc --check`
- `cd reader && ../.venv/bin/python -m pytest tests -q --ignore=tests/test_browser_parity.py --ignore=tests/test_milestone2_browser.py --ignore=tests/test_milestone3_browser.py --ignore=tests/test_hosted_browser.py`
