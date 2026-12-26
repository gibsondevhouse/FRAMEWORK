# Stage 002: Frontend BYOK & Picker UI, Hermetic/Secret Tests & Docs

- Campaign: [021](../021-plan.md)
- Linear issue: `DEV-155` (`[HOST-6]`)
- Status: push-ready
- Depends on: [Stage 001](../phase-021-0001/phase-001.md)
- Line budget: 1,050 changed lines (450 + 450 + 150)

## Description

Add the BYOK key-management card on `#/account`, update the model picker in sidebar chat and chat-first home to display provider + `BYOK`/`Platform` badges and hide non-tool models, rebuild `reader/static/dist/`, add thorough hermetic/secret/browser tests, and update docs + plan status.

## Entry state

- Stage 001 is complete: `app/llm/`, migration 4, `/api/account/keys`, and BYOK metering are green and snapshots updated.

## Exit state

- Subscribers manage BYOK keys on `#/account` and pick tool-capable models across providers with zero CSP violations.
- `test_llm_providers.py`, `test_secrets.py`, `test_hosted_browser.py`, `test_build_stamp.py`, and full suites pass; docs and plan indexes updated.

## Target files and modules

- `reader/frontend/src/views/hosted.ts`, `reader/frontend/src/components/chat.ts`, `reader/frontend/src/views/chat_home.ts`, `reader/static/dist/`
- `reader/tests/test_llm_providers.py` *(new)*, `reader/tests/test_secrets.py`, `reader/tests/test_hosted_browser.py`
- `reader/API.md`, `docs/operations.md`, `CLAUDE.md`, `README.md`, `reader/README.md`

## Contracts preserved

- `AGENTS.md` #1 (build stamp), #4 (`HermeticTestCase`), #7 (frontend rules), #10 (no secrets in logs/UI), #12 (CSP), #15 (hosted CSRF).

## Validation

- `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build`
- `cd reader && ../.venv/bin/python -m pytest tests/test_llm_providers.py tests/test_secrets.py tests/test_build_stamp.py tests/test_dependency_locks.py -v`
- `cd reader && REQUIRE_BROWSER=1 ../.venv/bin/python -m pytest tests/test_hosted_browser.py -q`
