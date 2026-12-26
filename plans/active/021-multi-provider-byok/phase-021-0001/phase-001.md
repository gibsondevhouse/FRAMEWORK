# Stage 001: Provider Adapter (`app/llm/`), Capability-Gated Models & BYOK Crypto/Storage

- Campaign: [021](../021-plan.md)
- Linear issue: `DEV-155` (`[HOST-6]`)
- Status: push-ready
- Depends on: Campaign `016` (`merged`; builds on `019`/`020`)
- Line budget: 1,050 changed lines (350 + 380 + 320)

## Description

Add `cryptography` (with recompiled hashed locks + notice), build the `reader/app/llm/` adapter package (shared OpenAI-compatible adapter for Ollama Cloud and OpenRouter, optional Anthropic wrapper, capability-gated model catalog, Fernet BYOK key helpers), ship `accounts.sqlite3` migration 4 (`account_keys` + `byok_*_tokens`) and `/api/account/keys`, and wire `chat.stream_chat` + `routers/chat.py` to dispatch through `app/llm/` with BYOK uncapped usage recording.

## Entry state

- `chat.py` is hardwired to `anthropic.AsyncAnthropic` (`chat.py:195`).
- `accounts.sqlite3` is at `SCHEMA_VERSION = 3` (`accounts.py:48`).
- `cryptography` is absent from `reader/requirements.in` / `requirements.txt`.

## Exit state

- `app/llm/` streams and calls tools on Ollama Cloud, OpenRouter, and Anthropic with fixed base-URL allowlist and scrubbed errors.
- `/api/account/keys` stores/rotates/deletes encrypted BYOK keys (masked hints only).
- `/api/models` returns capability-gated models; `chat.stream_chat` enforces platform caps and records BYOK usage uncapped.

## Target files and modules

- `reader/requirements.in`, `reader/requirements.txt`, `reader/requirements-dev.txt`, `reader/requirements-audit.txt`, `THIRD_PARTY_NOTICES.md`
- `reader/app/llm/{__init__,openai_compat,anthropic_adapter,models,keys}.py` *(new)*
- `reader/app/config.py`, `hosted.env.example`
- `reader/app/accounts.py`, `reader/app/migrate.py`, `reader/DATA_DICTIONARY.md`
- `reader/app/routers/{auth,chat,deps}.py`, `reader/app/chat.py`
- `reader/tests/snapshots/`

## Contracts preserved

- `AGENTS.md` #2 (API snapshots), #4 (`HermeticTestCase` / `httpx` guards), #5 (numbered migration + `DATA_DICTIONARY.md`), #10 (`LOG_SECRET_KEYS`, scrubbed errors), #13 (AGPL-compatible dep, recompiled locks, notice), #15 (hosted CSRF, per-account scoping).

## Validation

- `cd reader && ../.venv/bin/python -m pytest tests/test_dependency_locks.py tests/test_migrate.py tests/test_api_snapshots.py -q`
- `cd reader && ../.venv/bin/ruff check app tests && ../.venv/bin/mypy app && ../.venv/bin/python -m app.schema_doc --check`
