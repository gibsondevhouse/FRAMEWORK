# Campaign 021: Multi-Provider Assistant Adapter & BYOK

## Metadata

- Milestone: M8 — Hosted Feed Service · Automated Ingest, Follows & Chat-First Shell
- Linear issue: `DEV-155` (`[HOST-6]`)
- Domain: full-stack
- Lifecycle: architecture
- Status: ready
- Owner: TBD
- Source revision: `6a670c8` (`dev`, after Campaigns `016`–`020` merged)
- Target: `reader/requirements.in`, `reader/requirements*.txt`, `THIRD_PARTY_NOTICES.md`, `reader/app/llm/__init__.py` *(new)*, `reader/app/llm/openai_compat.py` *(new)*, `reader/app/llm/anthropic_adapter.py` *(new)*, `reader/app/llm/models.py` *(new)*, `reader/app/llm/keys.py` *(new)*, `reader/app/config.py`, `hosted.env.example`, `reader/app/accounts.py`, `reader/app/migrate.py`, `reader/DATA_DICTIONARY.md`, `reader/app/routers/auth.py` (or `reader/app/routers/keys.py` *(new)* + `main.py`), `reader/app/routers/deps.py`, `reader/app/routers/chat.py`, `reader/app/chat.py`, `reader/tests/snapshots/`, `reader/frontend/src/views/hosted.ts`, `reader/frontend/src/components/chat.ts`, `reader/frontend/src/views/chat_home.ts`, `reader/static/dist/`, `reader/tests/test_llm_providers.py` *(new)*, `reader/tests/test_secrets.py`, `reader/tests/test_hosted_browser.py`, `reader/API.md`, `docs/operations.md`, `CLAUDE.md`, `README.md`, `reader/README.md`
- Branch or PR: `feat/c021-multi-provider-byok`
- Depends on: `016` (`merged`; builds cleanly on `019`/`020`)
- Line budget: 2,100 changed lines (1,050 + 1,050)

## Description

Replace the Anthropic-hardwired seam in `reader/app/chat.py` with a provider adapter layer (`reader/app/llm/`) supporting Ollama Cloud (`https://ollama.com/v1`) and OpenRouter (`https://openrouter.ai/api/v1`) through one shared OpenAI-compatible streaming + tool-calling adapter, with Anthropic optional. Add a capability-gated model picker (hiding non-tool-capable models since corpus tool use is mandatory), platform-key metering against `HOSTED_MONTHLY_TOKEN_CAP`, and encrypted per-account BYOK keys (masked in responses, never logged, set/rotate/delete endpoints, resolution order account key → platform key → clear error, BYOK usage recorded uncapped). Enforce a fixed provider base-URL allowlist (never accept a user-supplied `base_url`) and scrub all upstream error bodies.

## Source evidence

- Linear issue `DEV-155` (`[HOST-6]`, Milestone `122a068d-4036-40cf-b65a-f87489f9c75b`).
- `reader/app/chat.py:190` `clear_models_cache`, `chat.py:195` `client()`, `chat.py:207` `list_models()`, `chat.py:223` `pick_default_model()`, `chat.py:235` `friendly_error()`, `chat.py:794` `stream_chat(..., on_usage=..., owner=...)` (already emits `result_cards` from Campaign `020`).
- `reader/app/routers/chat.py:32` `title_models`, `routers/chat.py:42` `_usage_cap_check`, `routers/chat.py:90` `post_title_chat`, `routers/chat.py:124` `models`, `routers/chat.py:129` `post_chat`.
- `reader/app/routers/deps.py:33` `ChatRequest` (`messages`, `section_id`, `open`, `model`, `thread_id`), `deps.py:41` `require_key()`.
- `reader/app/routers/auth.py:290` `get_account`, `auth.py:298` `delete_account`.
- `reader/app/accounts.py:48` `SCHEMA_VERSION = 3` (`users` `L51`, `usage` `L102`), `accounts.py:371` `delete_user`, `accounts.py:599` `record_usage`, `accounts.py:630` `usage_for`, `accounts.py:784` `doctor()`.
- `reader/app/config.py:82` `anthropic_key()`, `config.py:123` `preferred_model()`, `config.py:246` `hosted_monthly_token_cap()`, `config.py:464` `LOG_SECRET_KEYS`.
- `reader/app/hosted.py:65` `is_admin_path` (already allows subscriber calls to `/api/account` and `/api/account/*` at `L80` and `_unentitled_allowed` at `L86`).
- `reader/app/migrate.py:187` `KINDS`, `migrate.py:222` `MIGRATIONS`; `reader/app/schema_doc.py:35` `STORES`.
- `reader/requirements.in` — currently `fastapi`, `uvicorn`, `httpx`, `anthropic`, `python-dotenv`, `tzdata`; `cryptography` is **not** currently in `requirements.txt` (verified).
- `reader/frontend/src/views/hosted.ts:293` `renderHostedAccount`; `reader/frontend/src/components/chat.ts`; `reader/frontend/src/views/chat_home.ts`.
- Contracts: `AGENTS.md` #1 (build stamp), #2 (API snapshots & `route_inventory.json`), #4 (`HermeticTestCase` + `httpx` guards), #5 (numbered migration in `migrate.py` + `DATA_DICTIONARY.md`), #10 (never log secrets; `LOG_SECRET_KEYS`), #12 (CSP), #13 (`AGPL-3.0-only` compatible dep + `THIRD_PARTY_NOTICES.md`, recompile all 3 hashed locks), #15 (hosted CSRF, per-account scoping, metering).

## Scope

### Stage 001 — Provider Adapter (`app/llm/`), Capability-Gated Models & BYOK Crypto/Storage (1,050 lines)
- **Part 001 (350 lines):** Add `cryptography>=44,<47` (Apache-2.0 OR BSD-3-Clause, AGPL-compatible) to `reader/requirements.in`, recompile all three hashed locks (`requirements.txt`, `requirements-dev.txt`, `requirements-audit.txt`) using `uv pip compile --universal --generate-hashes` (exact commands at the top of `requirements.in`), and add its notice to `THIRD_PARTY_NOTICES.md`. Add `reader/app/llm/` package:
  - `__init__.py` — fixed provider registry (`ollama`, `openrouter`, `anthropic`) with immutable allowlisted base URLs (`https://ollama.com/v1`, `https://openrouter.ai/api/v1`; **never** accept user-supplied `base_url`), shared `ProviderError` / `friendly_error`, and `get_adapter(provider)`.
  - `openai_compat.py` — single OpenAI-compatible async adapter (`httpx.AsyncClient`) handling `/chat/completions` SSE streaming, tool-call delta assembly, tool-result round-trips, usage extraction, and scrubbed error messages (`from None`, status/type only).
  - `anthropic_adapter.py` — thin wrapper around existing `anthropic.AsyncAnthropic` implementing the same streaming + tool-call interface.
  - `models.py` — capability-gated model catalog (`id`, `provider`, `label`, `tools`, `streaming`, `context_window`, `key_source: "byok"|"platform"`); filters out non-tool-capable models since corpus tool use is mandatory.
  - Register `OLLAMA_API_KEY`, `OPENROUTER_API_KEY`, and `BYOK_ENCRYPTION_KEY` in `config.py` (`LOG_SECRET_KEYS` + env accessors) and document them in `hosted.env.example`.
- **Part 002 (380 lines):** Accounts migration 4 (`SCHEMA_VERSION = 4` in `accounts.py:48`, numbered migration in `migrate.py:222`, regenerated `DATA_DICTIONARY.md` via `python -m app.schema_doc`):
  - `account_keys(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, provider TEXT NOT NULL, ciphertext TEXT NOT NULL, key_hint TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (user_id, provider))`
  - Add `byok_input_tokens INTEGER NOT NULL DEFAULT 0` and `byok_output_tokens INTEGER NOT NULL DEFAULT 0` columns to `usage` (`accounts.py:102`).
  - Create `reader/app/llm/keys.py`: Fernet encryption/decryption backed by `BYOK_ENCRYPTION_KEY`, `mask_key(raw)` returning last-4 hint only (e.g. `••••abcd`), and `resolve_api_key(user_id, provider)` enforcing resolution order: **account BYOK key → platform env key → clear 400 error**.
  - Update `accounts.delete_user` (`accounts.py:371`) to delete `account_keys` rows; update `accounts.doctor()` (`accounts.py:784`) to check `BYOK_ENCRYPTION_KEY` format without printing its value.
  - Add `/api/account/keys` endpoints (`GET`, `PUT /{provider}`, `DELETE /{provider}`) in `reader/app/routers/auth.py` (or dedicated `routers/keys.py` mounted with `/api/account/keys` — already allowed for subscribers by `hosted.py:80` & CSRF-gated in hosted mode). Responses return masked `key_hint` only, **never** plaintext keys or ciphertext.
- **Part 003 (320 lines):** Refactor `chat.stream_chat` (`chat.py:794`) and `routers/chat.py` to dispatch through `app/llm/` (keeping Campaign `020` `tool_result.cards`, `context_manifest`, `usage`, `done`, and `owner` intact). Add optional `provider: str | None = None` to `deps.ChatRequest` (`deps.py:33`). Enforce `HOSTED_MONTHLY_TOKEN_CAP` **only** when `key_source == "platform"`; record BYOK usage into `byok_input_tokens` / `byok_output_tokens` uncapped. Update `/api/models` (and `/api/{title}/models`) to return capability-gated models across configured providers (platform or caller's BYOK). Refresh `/api/models` + `route_inventory.json` snapshots with `UPDATE_SNAPSHOTS=1` (and confirm `sse_chat_*` snapshots stay clean).

### Stage 002 — Frontend BYOK UI, Capability-Gated Picker, Hermetic/Secret Tests & Docs (1,050 lines)
- **Part 001 (450 lines):**
  - Add **API Keys (BYOK)** card to `#/account` (`reader/frontend/src/views/hosted.ts:293`): list `ollama`, `openrouter`, and `anthropic` with masked hint / status, set/rotate password-input form (`autocomplete="off"`, cleared immediately on submit), and two-click delete. All mutations use `hosted_fetch` (`X-CSRF-Token`).
  - Update the model picker in `components/chat.ts` and `views/chat_home.ts` to group/label models by provider with `BYOK` / `Platform` badge and hide non-tool-capable models.
  - Rebuild and commit `reader/static/dist/` (`tsc --noEmit && npm run lint && npm test && npm run build`).
- **Part 002 (450 lines):**
  - Create `reader/tests/test_llm_providers.py` (`HermeticTestCase`, fake `httpx.MockTransport`): Ollama Cloud & OpenRouter SSE streaming and multi-round tool calls through `openai_compat.py`; Anthropic adapter parity; capability-gated model filtering (non-tool model hidden); fixed base-URL allowlist rejects custom URLs; upstream error body scrubbing; BYOK Fernet encrypt/decrypt, masked hint, rotate/delete, key resolution order (BYOK → platform → clear error); platform cap enforcement vs. BYOK uncapped usage recording; `accounts.delete_user` cascade deletes `account_keys`.
  - Extend `reader/tests/test_secrets.py` to assert `OLLAMA_API_KEY`, `OPENROUTER_API_KEY`, `BYOK_ENCRYPTION_KEY`, and caller BYOK keys never appear in logs at DEBUG or error responses.
  - Extend `reader/tests/test_hosted_browser.py` for Account BYOK set/rotate/delete + model picker badge + zero CSP violations.
- **Part 003 (150 lines):** Update `reader/API.md` (`/api/account/keys`, updated `/api/models`, `provider` on `/api/chat`), `docs/operations.md` (`BYOK_ENCRYPTION_KEY` generation/rotation, `OLLAMA_API_KEY`, `OPENROUTER_API_KEY`), `CLAUDE.md`, `README.md`, and `reader/README.md`, and close out Campaign `021` plan files.

## Out of scope

- Perplexity external-web research tool & admin research console (Campaign `022` / `DEV-156`).
- User-supplied `base_url` or arbitrary local/remote OpenAI endpoints (explicitly rejected for SSRF safety).
- Changing Campaign `020`'s tool pack contract or result-card UI.

## Target behavior

FRAMEWORK's assistant works cleanly across Ollama Cloud, OpenRouter (via one OpenAI-compatible adapter), and Anthropic (optional), presenting only tool-capable models in the picker. Platform keys meter against `HOSTED_MONTHLY_TOKEN_CAP`; subscribers can store, rotate, and delete encrypted BYOK keys on `#/account` that stay masked, never reach logs, and run uncapped while still recording usage totals.

## Effects

- **Dependencies & license:** Adds `cryptography>=44,<47` (Apache-2.0 OR BSD-3-Clause, AGPL-3.0-compatible) to `reader/requirements.in`, recompiles all 3 hashed locks, and adds notice to `THIRD_PARTY_NOTICES.md`.
- **Data and migration:** `accounts.sqlite3` migration 4 (`account_keys` table + `byok_input_tokens`/`byok_output_tokens` on `usage`); `python -m app.schema_doc` updates `reader/DATA_DICTIONARY.md`. Already covered by `backup.CRITICAL_KINDS`.
- **Security and authorization:** Fixed base-URL allowlist prevents SSRF; `BYOK_ENCRYPTION_KEY` and provider keys live in `config.LOG_SECRET_KEYS`; upstream error bodies scrubbed via `from None`; `/api/account/keys` requires authenticated session + `X-CSRF-Token` on mutations and never echoes plaintext keys.
- **Expected goldens / baselines to move:** `tests/snapshots/route_inventory.json`, `tests/snapshots/*models*.json`, `reader/DATA_DICTIONARY.md`, `reader/static/dist/*`. Local `#/` pixel baselines stay unchanged.

## Acceptance criteria

- [ ] `cryptography` added cleanly in `requirements.in` with all 3 hashed locks recompiled and `THIRD_PARTY_NOTICES.md` updated (`tests/test_dependency_locks.py` passes).
- [ ] Ollama Cloud and OpenRouter stream and execute tool calls through one shared OpenAI-compatible adapter; Anthropic remains optional.
- [ ] Model picker hides non-tool-capable models and tags `BYOK` / `Platform`.
- [ ] Fixed base-URL allowlist enforced; no user-supplied `base_url` accepted anywhere.
- [ ] `account_keys` encrypted at rest with `BYOK_ENCRYPTION_KEY`, masked in all responses, never logged (`tests/test_secrets.py`), deleted on `accounts.delete_user`, and included in `accounts.sqlite3` critical backups.
- [ ] Resolution order: account BYOK key → platform key → clear 400 error. Platform usage enforces `HOSTED_MONTHLY_TOKEN_CAP`; BYOK usage is recorded in `byok_*_tokens` uncapped.
- [ ] `ruff`, `mypy`, `schema_doc --check`, `test_llm_providers.py`, `test_secrets.py`, `test_dependency_locks.py`, `test_api_snapshots.py`, frontend checks, and `test_hosted_browser.py` all pass with zero CSP violations.

## Decisions taken

1. **Use `cryptography` (Fernet) instead of rolling custom encryption**: audited, standard AES-128-CBC + HMAC-SHA256 authenticated encryption, Apache-2.0/BSD-3-Clause (AGPL-compatible).
2. **Store `account_keys` inside `accounts.sqlite3` (migration 4)**: ties directly to `users(id) ON DELETE CASCADE` and is automatically backed up by `CRITICAL_KINDS`.
3. **Separate `byok_input_tokens` / `byok_output_tokens` columns on `usage`**: keeps platform-cap math exact without distorting total usage visibility.
4. **Keep `openai_compat.py` pure `httpx`**: zero extra SDK dependencies for Ollama Cloud or OpenRouter, and automatically covered by `HermeticTestCase`'s `httpx` transport guard.

## Risks

- **`BYOK_ENCRYPTION_KEY` loss or rotation:** Stored BYOK rows cannot be decrypted without the key; document key backup requirements clearly in `docs/operations.md` and return a clear error (prompting key re-entry) if decryption fails.
- **Dependency lock churn:** Recompile all three locks (`requirements.txt`, `requirements-dev.txt`, `requirements-audit.txt`) and run `tests/test_dependency_locks.py`.
- **Anthropic SSE snapshot compatibility:** Preserve exact `context_manifest`, `text`, `tool_use`, `tool_result` (including `cards`), `done`, and `usage` event shapes so Campaign `020` UI works identically across all providers.

## Rollback

Revert the PR (including lock files, `static/dist/`, and `DATA_DICTIONARY.md`). `accounts.sqlite3` migration 4 is additive (new table + defaulted columns), so rollbacks should keep a pre-deploy backup per `docs/operations.md`.
