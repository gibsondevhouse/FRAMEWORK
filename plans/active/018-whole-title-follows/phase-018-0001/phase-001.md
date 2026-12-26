# Stage 001 — `follows.sqlite3`, Follow Service, Feed & Digest API

## Metadata

- Campaign: `018` — Whole-Title Follows, Subscriber Feed & Daily Digest
- Linear issue: `DEV-152`
- Status: push-ready
- Line budget: 1,000 changed lines

## Scope

- **Part 001 (360 lines) — store + registries + lifecycle:** `reader/app/follows_store.py`; `migrate.py`, `schema_doc.py`, `tests/store_baselines.json`, `tests/test_migrate.py`, `DATA_DICTIONARY.md`, `backup.py` (`CRITICAL_KINDS`), `accounts.py` (`delete_for_user` cascade).
- **Part 002 (340 lines) — service:** `reader/app/follows.py` — served-target validation and labels, watermark queries against `changes_store`, `feed()` day/part grouping with unread flags and routed-document labels, `digest()` (last 24h), `mark_seen()`.
- **Part 003 (300 lines) — API + tests:** `reader/app/routers/follows.py`, `schemas.py` models, `hosted.is_admin_path` subscriber allow for `/api/follows*`/`/api/feed*`, `main.py` mount before `/api/{title}`, `route_inventory.json`, `tests/test_follows.py` hermetic coverage.

## Verification

- `../.venv/bin/python -m pytest tests/test_follows.py tests/test_migrate.py -q`
- `../.venv/bin/ruff check app tests && ../.venv/bin/mypy app && ../.venv/bin/python -m app.schema_doc --check`

## Dependencies

- Campaign `017`'s `changes_store.query_changes` and `changes` schema; Campaign `016`/`017` merged on `dev`.
