# Campaign 022: Perplexity Web-Research Tool & Admin Research Console

## Metadata

- Milestone: M8 — Hosted Feed Service · Automated Ingest, Follows & Chat-First Shell
- Linear issue: `DEV-156` (`[HOST-7]`)
- Domain: full-stack
- Lifecycle: architecture
- Status: ready
- Owner: TBD
- Source revision: `494e43f` (`dev`, after Campaigns `016`–`021` merged)
- Target: `reader/app/research_store.py` *(new)*, `reader/app/web_research.py` *(new)*, `reader/app/routers/research.py` *(new)*, `reader/app/routers/admin.py`, `reader/app/schemas.py`, `reader/app/main.py`, `reader/app/hosted.py`, `reader/app/config.py`, `reader/app/migrate.py`, `reader/app/schema_doc.py`, `reader/DATA_DICTIONARY.md`, `reader/tests/store_baselines.json`, `reader/tests/test_migrate.py`, `reader/tests/base.py`, `reader/tests/snapshots/route_inventory.json`, `reader/tests/test_web_research.py` *(new)*, `reader/tests/test_secrets.py`, `reader/tests/test_hosted_browser.py`, `reader/frontend/src/views/chat_home.ts`, `reader/frontend/src/views/hosted.ts`, `reader/static/dist/`, `hosted.env.example`, `reader/.env.example`, `reader/API.md`, `docs/operations.md`, `CLAUDE.md`, `README.md`, `reader/README.md`
- Branch or PR: `feat/c022-perplexity-web-research`
- Depends on: `021` (`merged` on `dev` at `bca6f57`)
- Line budget: 1,550 changed lines (800 + 750)

## Description

Add opt-in, cached, quota'd external-web research via Perplexity's Agent/Orchestrator API (`https://api.perplexity.ai/v1/responses`; legacy Sonar chat completions were retired Sept 2026) — **strictly outside the chat hot loop** (never the chat brain, never automatic, never blended with corpus provenance). Covers three surfaces: (1) an opt-in "Search the web" escalation for gaps the corpus explicitly admits (state/local law, agency guidance, court decisions), (2) a bring-your-own-link summarizer with strict public-URL SSRF validation, and (3) an operator-only Research Console on `#/admin` for checking official URLs, title blurbs, and source verification. Every answer carries explicit `provenance: "external_web"` labeling ("External web — outside FRAMEWORK corpus") with web citations rendered distinctly from corpus provenance cards.

## Source evidence

- Linear issue `DEV-156` (`[HOST-7]`, Milestone `122a068d-4036-40cf-b65a-f87489f9c75b`).
- `reader/app/config.py:496` `LOG_SECRET_KEYS` (add `PERPLEXITY_API_KEY`).
- `reader/app/hosted.py:65` `is_admin_path` (allow subscriber unsafe calls on `/api/research/*`; `/api/admin/research` remains admin-only).
- `reader/app/routers/admin.py:30` `_require_admin(request)`.
- `reader/app/main.py:155-159` — `follows_routes.router` mounted at `L155`, before `reader_routes.title_router` (`L156`) and legacy routers (`L158-159`).
- `reader/app/migrate.py:217-232` — `StoreKind` registry (currently 13 stores ending with `"follows"`).
- `reader/app/schema_doc.py:35` `STORES`; `reader/tests/store_baselines.json`; `reader/tests/test_migrate.py`.
- `reader/frontend/src/views/hosted.ts:545` `renderHostedAdmin()`.
- `reader/frontend/src/views/chat_home.ts` & `reader/frontend/src/components/result_cards.ts` (keep external-web cards visually and structurally separate from corpus result cards).
- Contracts: `AGENTS.md` #1 (build stamp), #2 (`route_inventory.json`), #3 (router mount order, whole-module imports), #4 (`HermeticTestCase` + `httpx` guards), #5 (`migrate.ensure`, `DATA_DICTIONARY.md`), #7 (frontend rules), #10 (`LOG_SECRET_KEYS`, scrubbed errors), #12 (CSP), #15 (hosted admin gating & CSRF).

## Scope

### Stage 001 — `research.sqlite3` Cache/Quota Store, Perplexity Client & Routes (800 lines)
- **Part 001 (280 lines):** Create `reader/app/research_store.py` (`research.sqlite3`, `SCHEMA_VERSION = 1`):
  - `research_cache(cache_key TEXT PRIMARY KEY, kind TEXT NOT NULL, query_norm TEXT NOT NULL, response_json TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL)`
  - `research_quota(user_id TEXT NOT NULL, day TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, day))`
  - Helpers: `db_path()`, `connect(readonly=...)` (`migrate.ensure("research", path)` on write), `read_con()`, `get_cached(key, now)`, `put_cached(key, kind, query_norm, payload, ttl_sec, now)`, `quota_used(user_id, day)`, `consume_quota(user_id, day, limit)`.
  - Register `"research"` in `migrate.py` (`KINDS` + `MIGRATIONS`), `schema_doc.py` (`STORES`), `tests/store_baselines.json`, `tests/test_migrate.py`, and regenerate `reader/DATA_DICTIONARY.md`.
  - Add `PERPLEXITY_API_KEY`, `PERPLEXITY_ENABLED` (default `0` — disabled by default), `PERPLEXITY_DAILY_QUOTA` (default `20`), and `PERPLEXITY_CACHE_TTL_SEC` (default `86400`) to `config.py` (`LOG_SECRET_KEYS` + accessors), `hosted.env.example`, `reader/.env.example`, and `tests/base.py` `TRACKED_KEYS`.
- **Part 002 (280 lines):** Create `reader/app/web_research.py`:
  - Fixed endpoint `PERPLEXITY_API_URL = "https://api.perplexity.ai/v1/responses"` (never user-supplied `base_url`, never legacy retired Sonar chat completions).
  - Pure `httpx.AsyncClient` calls with scrubbed errors (`from None`, status/type only — never log key or raw error body).
  - Strict SSRF URL validator `validate_public_url(url)`: allows only `http`/`https` with public hostname/IP; rejects `localhost`, loopback, link-local, RFC1918/private/multicast/reserved IPs, `file://`, `javascript:`, `data:`.
  - Query-normalized cache keys (cache hits return immediately **without** burning quota).
  - Every result stamped with `provenance: "external_web"`, `provenance_label: "External web — outside FRAMEWORK corpus"`, `cached: bool`, and `citations: [{title, url}]` (filtered via `http`/`https`).
  - Exposes `search_web(user_id, query)`, `summarize_url(user_id, url, question=None)`, and `admin_research(query, task)` (operator-only; skips subscriber quota).
- **Part 003 (240 lines):**
  - Add Pydantic models to `reader/app/schemas.py`.
  - Create `reader/app/routers/research.py` (`GET /api/research/status`, `POST /api/research/web`, `POST /api/research/summarize`) importing whole modules. Refuse with `503` when disabled or unconfigured, `429` when daily quota is exhausted, `422` on invalid/non-public URL.
  - Add `POST /api/admin/research` on `admin_router` (`reader/app/routers/admin.py`, gated by `_require_admin`).
  - Update `hosted.is_admin_path` (`hosted.py:65`) to allow subscriber `POST /api/research/web` and `POST /api/research/summarize` (CSRF-gated).
  - Mount `research_routes.router` in `main.py` after `follows_routes.router` (`L155`) and before `reader_routes.title_router` (`L156`).
  - Refresh `tests/snapshots/route_inventory.json` (`UPDATE_SNAPSHOTS=1`).

### Stage 002 — Frontend Non-Corpus Web Tool, Admin Research Console, Tests & Docs (750 lines)
- **Part 001 (320 lines):**
  - Add opt-in **Search the web** / **Summarize URL** panel on chat-first home (`views/chat_home.ts`), shown **only** when `/api/research/status` reports `enabled && configured` (never automatic during normal corpus chat). Render distinctly styled external-web cards (`provenance: "external_web"`, explicit "Outside FRAMEWORK corpus" banner, `safeHttpUrl` citation links) — visually and structurally separate from `components/result_cards.ts` corpus cards.
  - Add operator-only **Research Console** section on `#/admin` (`views/hosted.ts:545`, hidden from subscribers) calling `POST /api/admin/research` for official URL lookup, blurb drafting, and source verification.
  - Rebuild and commit `reader/static/dist/` (`tsc --noEmit && npm run lint && npm test && npm run build`).
- **Part 002 (300 lines):**
  - Create `reader/tests/test_web_research.py` (`HermeticTestCase` + fake `httpx.MockTransport`): disabled-by-default `503`; opt-in web search returns `provenance: "external_web"` with web citations; cache hit returns `cached: true` without burning quota; quota exhaustion returns `429`; SSRF validator rejects `localhost`/`127.0.0.1`/`169.254.169.254`/`10.0.0.1`/`file://`/`javascript:`; `/api/admin/research` refuses non-admins; upstream errors scrubbed; `chat.stream_chat` never calls `web_research`.
  - Extend `tests/test_secrets.py` asserting `PERPLEXITY_API_KEY` never leaks in logs at DEBUG or error responses.
  - Extend `tests/test_hosted_browser.py` for non-corpus external-web label, admin console visibility (hidden from subscribers), and zero CSP violations.
- **Part 003 (130 lines):** Update `reader/API.md`, `docs/operations.md`, `CLAUDE.md`, `README.md`, `reader/README.md`, and Campaign `022` plan files (completing M8!).

## Out of scope

- Calling Perplexity inside `chat.stream_chat` or as an automatic assistant tool.
- Indexing, storing, or presenting web-research results inside corpus stores, citations, or `components/result_cards.ts`.
- Case-law corpus ingestion (requires product-direction amendment per `plans/milestones.md`).

## Target behavior

With `PERPLEXITY_ENABLED=1` and `PERPLEXITY_API_KEY` set, subscribers can explicitly trigger a cached, daily-quota'd "Search the web" query or public-URL summary that is unmistakably labeled outside FRAMEWORK with clickable web citations, and administrators get an operator-only Research Console on `#/admin`. When disabled (the default), nothing is exposed and zero outbound Perplexity calls ever occur.

## Effects

- **Data and migration:** Adds `data/research.sqlite3` (`StoreKind("research", ...)`, `SCHEMA_VERSION = 1`), registered in `migrate.py`, `schema_doc.py`, `tests/store_baselines.json`, `tests/test_migrate.py`, and `reader/DATA_DICTIONARY.md`. Not added to `CRITICAL_KINDS` (ephemeral cache/daily quota).
- **Security and authorization:** Off by default (`PERPLEXITY_ENABLED=0`); `PERPLEXITY_API_KEY` in `LOG_SECRET_KEYS`; fixed Perplexity endpoint (no user-supplied `base_url`); strict public-URL SSRF validator on URL summarization; subscriber mutations CSRF-gated; `/api/admin/research` admin-only; strict provenance separation (`external_web`).
- **Expected goldens / baselines to move:** `tests/snapshots/route_inventory.json`, `reader/DATA_DICTIONARY.md`, `tests/store_baselines.json`, `reader/static/dist/*`. Local `#/` pixel baselines stay unchanged.

## Acceptance criteria

- [ ] Disabled by default (`PERPLEXITY_ENABLED=0`) with `503` refusal; `chat.stream_chat` never calls `web_research`.
- [ ] Opt-in web search and URL summarization call fixed `https://api.perplexity.ai/v1/responses`, cache hits do not burn quota, quota exhaustion returns `429`, SSRF validator blocks private/loopback/non-HTTP URLs.
- [ ] Every result carries `provenance: "external_web"` and renders distinctly outside corpus provenance cards with `safeHttpUrl` citations.
- [ ] `/api/admin/research` is admin-only (hidden from subscribers on UI and rejected `403` on backend).
- [ ] `PERPLEXITY_API_KEY` never appears in logs at DEBUG or error responses (`tests/test_secrets.py`).
- [ ] `ruff`, `mypy`, `schema_doc --check`, `test_web_research.py`, `test_secrets.py`, `test_api_snapshots.py`, frontend checks, and Playwright browser suites pass with zero CSP violations.

## Decisions taken

1. **Disabled by default (`PERPLEXITY_ENABLED=0`)**: operators opt in explicitly with a key and quota so hosted deployments incur zero unexpected web-API spend.
2. **Perplexity Agent/Orchestrator endpoint (`/v1/responses`) only**: legacy Sonar chat completions were retired Sept 2026.
3. **Separate `research.sqlite3` store (not in `CRITICAL_KINDS`)**: cache/quota rows are transient operational data and shouldn't bloat off-box encrypted backups.
4. **Hard provenance wall**: web results never flow through `components/result_cards.ts` or corpus stores; distinct UI styling and banner label them outside FRAMEWORK.

## Risks

- **Upstream API shape drift:** Keep response parsing defensive in `web_research.py` (cleanly extract text + citations or return a scrubbed `502` error).
- **SSRF bypass attempts on URL summarization:** Validate parsed scheme + resolve/check IP ranges (`ipaddress.ip_address` rejecting loopback, private, link-local, multicast, reserved, unspecified).
- **Quota race conditions:** Perform quota check-and-increment inside one SQLite write transaction (`WRITE_LOCK`).

## Rollback

Set `PERPLEXITY_ENABLED=0` (instant kill switch) or revert the PR and delete `DATA_DIR/research.sqlite3`.
