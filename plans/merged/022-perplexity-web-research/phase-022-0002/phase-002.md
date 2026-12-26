# Stage 002: Frontend Non-Corpus Web Tool, Admin Research Console, Tests & Docs

- Campaign: [022](../022-plan.md)
- Linear issue: `DEV-156` (`[HOST-7]`)
- Status: push-ready
- Depends on: [Stage 001](../phase-022-0001/phase-001.md)
- Line budget: 750 changed lines (320 + 300 + 130)

## Description

Add the opt-in "Search the web" / "Summarize URL" UI on chat-first home (visually distinct from corpus result cards, shown only when enabled & configured), add the operator-only Research Console on `#/admin`, rebuild `reader/static/dist/`, add hermetic/secret/browser tests, and close out Campaign `022` and Milestone M8.

## Entry state

- Stage 001 is complete: `research.sqlite3`, `app/web_research.py`, and `/api/research/*` + `/api/admin/research` are green.

## Exit state

- Opt-in external-web UI and admin Research Console work with strict non-corpus labeling and zero CSP violations.
- `test_web_research.py`, `test_secrets.py`, `test_hosted_browser.py`, `test_build_stamp.py`, and full suites pass; docs and plan indexes updated.

## Target files and modules

- `reader/frontend/src/views/chat_home.ts`, `reader/frontend/src/views/hosted.ts`, `reader/static/dist/`
- `reader/tests/test_web_research.py` *(new)*, `reader/tests/test_secrets.py`, `reader/tests/test_hosted_browser.py`
- `reader/API.md`, `docs/operations.md`, `CLAUDE.md`, `README.md`, `reader/README.md`

## Contracts preserved

- `AGENTS.md` #1 (build stamp), #4 (`HermeticTestCase`), #7 (frontend rules), #10 (no secrets), #12 (CSP), #15 (hosted admin gating & CSRF).

## Validation

- `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build`
- `cd reader && ../.venv/bin/python -m pytest tests/test_web_research.py tests/test_secrets.py tests/test_build_stamp.py -v`
- `cd reader && REQUIRE_BROWSER=1 ../.venv/bin/python -m pytest tests/test_hosted_browser.py tests/test_browser_parity.py -q`
