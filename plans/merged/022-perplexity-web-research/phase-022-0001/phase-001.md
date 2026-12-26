# Stage 001: `research.sqlite3` Cache/Quota Store, Perplexity Client & Routes

- Campaign: [022](../022-plan.md)
- Linear issue: `DEV-156` (`[HOST-7]`)
- Status: push-ready
- Depends on: Campaign `021` (`merged` on `dev` at `bca6f57`)
- Line budget: 800 changed lines (280 + 280 + 240)

## Description

Add `research.sqlite3` (cache with TTL + per-account daily quota), register `PERPLEXITY_*` config/secret keys, implement the fixed-endpoint Perplexity Agent/Orchestrator client (`app/web_research.py`) with strict SSRF validation and `external_web` provenance stamping, and mount `/api/research/*` + `/api/admin/research`.

## Entry state

- Campaign `021` is merged on `dev` (`bca6f57`).
- No `research.sqlite3`, `app/web_research.py`, or `/api/research/*` routes exist.

## Exit state

- `research.sqlite3` passes `python -m app.schema_doc --check` and `tests/test_migrate.py`.
- `/api/research/status|web|summarize` and `/api/admin/research` are mounted, pinned in `route_inventory.json`, gated by `PERPLEXITY_ENABLED` + CSRF + admin checks, and emit `provenance: "external_web"`.

## Target files and modules

- `reader/app/research_store.py` *(new)*, `reader/app/migrate.py`, `reader/app/schema_doc.py`, `reader/DATA_DICTIONARY.md`, `reader/tests/store_baselines.json`, `reader/tests/test_migrate.py`
- `reader/app/config.py`, `hosted.env.example`, `reader/.env.example`, `reader/tests/base.py`
- `reader/app/web_research.py` *(new)*, `reader/app/routers/research.py` *(new)*, `reader/app/routers/admin.py`, `reader/app/schemas.py`, `reader/app/hosted.py`, `reader/app/main.py`
- `reader/tests/snapshots/route_inventory.json`

## Contracts preserved

- `AGENTS.md` #2 (`route_inventory.json`), #3 (mount order, whole-module imports), #4 (`HermeticTestCase` / `httpx` guards), #5 (`migrate.ensure`, `DATA_DICTIONARY.md`), #10 (`LOG_SECRET_KEYS`, scrubbed errors), #15 (hosted admin gating & CSRF).

## Validation

- `cd reader && ../.venv/bin/python -m pytest tests/test_migrate.py tests/test_api_snapshots.py -q`
- `cd reader && ../.venv/bin/ruff check app tests && ../.venv/bin/mypy app && ../.venv/bin/python -m app.schema_doc --check`
