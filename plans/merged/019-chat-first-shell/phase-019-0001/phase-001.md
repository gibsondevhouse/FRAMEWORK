# Stage 001: `chats.sqlite3` Store, Threads API, Deletion, Backup & Tests

- Campaign: [019](../019-plan.md)
- Linear issue: `DEV-153` (`[HOST-4]`)
- Status: push-ready
- Depends on: Campaign `016` (`merged` on `dev` at `f0d1f45`); independent of `017`/`018`
- Line budget: 1,050 changed lines (340 + 380 + 330)

## Description

Add the per-account `chats.sqlite3` store (registered in `migrate.py`, `schema_doc.py`, `tests/store_baselines.json`, `tests/test_migrate.py`, `DATA_DICTIONARY.md`, and `backup.CRITICAL_KINDS`), cascade-delete threads on `accounts.delete_user`, mount `/api/threads*` ahead of `/api/{title}` with hosted CSRF & per-account scoping, optionally persist `/api/chat` turns into a thread, and verify everything hermetically in `reader/tests/test_threads.py`.

## Entry state

- `workspaces_store.py` models per-account `user_id TEXT NOT NULL DEFAULT 'local'`.
- `accounts.delete_user` (`accounts.py:371`) removes user rows from `accounts.sqlite3`.
- `hosted.is_admin_path` (`hosted.py:65`) restricts unsafe subscriber calls to auth/billing/workspaces/account/chat/fr-body.
- No `chats.sqlite3`, `app/chats_store.py`, or `/api/threads` routes exist.

## Exit state

- `chats.sqlite3` passes `python -m app.schema_doc --check`, `tests/test_migrate.py`, and `--only critical` backup/restore tests.
- `/api/threads*` routes are mounted ahead of `/api/{title}`, pinned in `route_inventory.json`, isolated per account, and CSRF-gated in hosted mode.
- `reader/tests/test_threads.py` passes hermetically.

## Target files and modules

- `reader/app/chats_store.py` *(new)*, `reader/app/migrate.py`, `reader/app/schema_doc.py`, `reader/DATA_DICTIONARY.md`, `reader/tests/store_baselines.json`, `reader/tests/test_migrate.py`
- `reader/app/backup.py`, `reader/app/accounts.py`
- `reader/app/routers/threads.py` *(new)*, `reader/app/routers/chat.py`, `reader/app/schemas.py`, `reader/app/hosted.py`, `reader/app/main.py`
- `reader/tests/snapshots/route_inventory.json`, `reader/tests/test_threads.py` *(new)*

## Contracts preserved

- `AGENTS.md` #2 (`route_inventory.json`), #3 (router mount order, whole-module imports), #4 (`HermeticTestCase`), #5 (`migrate.ensure`, `DATA_DICTIONARY.md`), #10 (no secrets), #15 (hosted CSRF & per-account scoping).

## Validation

- `cd reader && ../.venv/bin/python -m pytest tests/test_threads.py tests/test_migrate.py tests/test_hosted.py tests/test_api_snapshots.py -v`
- `cd reader && ../.venv/bin/ruff check app tests && ../.venv/bin/mypy app && ../.venv/bin/python -m app.schema_doc --check`
