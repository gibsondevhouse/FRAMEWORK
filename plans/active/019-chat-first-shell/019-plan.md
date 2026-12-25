# Campaign 019: Chat-First Shell, Persistent Threads & Role-Aware Landing

## Metadata

- Milestone: M8 — Hosted Feed Service · Automated Ingest, Follows & Chat-First Shell
- Linear issue: `DEV-153` (`[HOST-4]`)
- Domain: full-stack
- Lifecycle: validation
- Status: pr-ready
- Owner: TBD
- Source revision: `8f31573` (`dev`, after Campaign `016` merged at `f0d1f45` and archived under `plans/merged/016-automated-hosted-ingest/`)
- Target: `reader/app/chats_store.py` *(new)*, `reader/app/routers/threads.py` *(new)*, `reader/app/routers/chat.py`, `reader/app/routers/deps.py`, `reader/app/schemas.py`, `reader/app/main.py`, `reader/app/hosted.py`, `reader/app/accounts.py`, `reader/app/backup.py`, `reader/app/migrate.py`, `reader/app/schema_doc.py`, `reader/DATA_DICTIONARY.md`, `reader/tests/store_baselines.json`, `reader/tests/test_migrate.py`, `reader/tests/test_threads.py` *(new)*, `reader/tests/test_hosted_browser.py`, `reader/tests/test_browser_parity.py`, `reader/tests/snapshots/route_inventory.json`, `reader/frontend/src/views/chat_home.ts` *(new)*, `reader/frontend/src/styles/14_chat_home.css` *(new)*, `reader/frontend/src/styles/styles.css`, `reader/frontend/src/core/chat_stream.ts` *(new)*, `reader/frontend/src/components/chat.ts`, `reader/frontend/src/router.ts`, `reader/frontend/src/nav.ts`, `reader/frontend/src/state.ts`, `reader/static/dist/`, plus merge-order docs (`reader/API.md`, `CLAUDE.md`, `README.md`, `reader/README.md`)
- Branch or PR: `feat/c019-chat-first-shell`
- Depends on: `016` (`merged` on `dev` at `f0d1f45`); **does NOT depend on `017` or `018`**
- Line budget: 2,150 changed lines (1,050 + 1,100)

## Description

Promote the existing tool-using assistant from a sidebar panel to the subscriber's home in hosted mode, backed by durable per-account persistent threads in a new `chats.sqlite3` store (included in `--only critical` backups, cascade-deleted on hosted account deletion, deletable and exportable as JSON/Markdown). In hosted mode, an authenticated entitled visit to `#/` redirects administrators/operators to the operator console (`#/admin`) and subscribers to the chat-first home (`#/chat`) via `history.replaceState` + `handleRoute()` with suggestion chips and a pinned daily-follows-digest slot that degrades gracefully before Campaign `018` (`DEV-152`) lands. Local single-user mode and all existing local pixel baselines remain completely unchanged. The structured reader and navigator stay intact inside the same frontend (no separate app fork).

## Source evidence

- Linear issue `DEV-153` (`[HOST-4]`, Milestone `122a068d-4036-40cf-b65a-f87489f9c75b`).
- `reader/app/chat.py:154` `clear_models_cache`, `chat.py:239` `run_tool`, `chat.py:461` `sse`, `chat.py:479` `build_system` (existing streaming tool-using assistant reused as-is).
- `reader/app/routers/chat.py:31` `_usage_cap_check(request)` and `post_title_chat` (`routers/chat.py:50`) — hosted token metering and monthly cap already live here.
- `reader/app/hosted.py:65` `is_admin_path(method, path)` (must allow subscriber `POST/PATCH/DELETE` on `/api/threads*`), `hosted.py:86` `_unentitled_allowed`, `hosted.py:117` `current_account`, `hosted.py:128` `account_id(request)` (returns `'local'` in local mode or stringified user id in hosted mode).
- `reader/app/accounts.py:371` `delete_user(user_id)` — deletes `sessions`, `auth_tokens`, `usage`, `users`; extend to also call `chats_store.delete_for_user(str(user_id))`.
- `reader/app/workspaces_store.py:33` — existing `LOCAL_USER = "local"` per-account scoping pattern (`user_id TEXT NOT NULL DEFAULT 'local'`).
- `reader/app/backup.py:46` `CRITICAL_KINDS = frozenset({"accounts", "workspaces", "sources"})`; `backup.py:77` `store_kind(name)`.
- `reader/app/main.py:149-153` — `workspaces_routes.router` mounted at `L149`, before `reader_routes.title_router` (`L150`) and `chat_routes.title_router` (`L151`).
- `reader/app/migrate.py:187` `KINDS`, `migrate.py:222` `MIGRATIONS`; `reader/app/schema_doc.py:35` `STORES`.
- `reader/tests/test_migrate.py:30,40,156,193,223,318` and `reader/tests/store_baselines.json`.
- `reader/frontend/src/router.ts:41` `handleRoute()` (`state.routeSeq` / `state.routeAbort`), `router.ts:53-133` hosted mode auth/entitlement/admin gate, `router.ts:139` `crossFramework` regex.
- `reader/frontend/src/views/hosted.ts:489` `renderHostedAdmin()`.
- `reader/frontend/src/components/chat.ts:76` `HOME_PROMPTS`, `chat.ts:94` `launchChatPrompt`, `chat.ts:199` `submitChat`, `chat.ts:351` `appendChatMessage`.
- `reader/frontend/src/core/routes.ts` — canonical deep-link builders.
- `reader/tests/test_browser_parity.py:1668` `SCREENS` CSP suite; `reader/tests/test_hosted.py` and `reader/tests/test_hosted_browser.py`.

## Scope

### Stage 001 — `chats.sqlite3` Store, Threads API, Deletion, Backup & Tests (1,050 lines)
- **Part 001 (340 lines):** Create `reader/app/chats_store.py` (`SCHEMA_VERSION = 1`, `WRITE_LOCK = threading.RLock()`, `LOCAL_USER = "local"` mirroring `workspaces_store.py:33`):
  - `chat_threads(id TEXT PRIMARY KEY, user_id TEXT NOT NULL DEFAULT 'local', title TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'chat', pinned INTEGER NOT NULL DEFAULT 0, context_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)` + index `idx_chat_threads_user ON chat_threads(user_id, pinned DESC, updated_at DESC)`.
  - `chat_messages(id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE, role TEXT NOT NULL, content TEXT NOT NULL, meta_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL)` + index `idx_chat_messages_thread ON chat_messages(thread_id, id ASC)`.
  - Helpers: `db_path()`, `connect(readonly=...)` (`migrate.ensure("chats", path)` on write), `read_con()`, `list_threads`, `create_thread`, `get_thread`, `update_thread`, `append_message`, `delete_thread`, `delete_for_user(user_id)`, `export_thread(user_id, thread_id, fmt="json"|"md")`.
  - Register `"chats"` in `migrate.py` (`KINDS` + `MIGRATIONS`), `schema_doc.py` (`STORES` **and one `TABLES["chats"]` line per table** — `tests/test_schema_doc.py` enforces both), `tests/store_baselines.json`, `tests/test_migrate.py`, and regenerate `reader/DATA_DICTIONARY.md`.
  - Add `"chats"` to `backup.CRITICAL_KINDS` (`backup.py:46`) and call `chats_store.delete_for_user(str(user_id))` in `accounts.delete_user` (`accounts.py:371`).
- **Part 002 (380 lines):** Create `reader/app/routers/threads.py` (whole-module imports per Contract #3) exposing:
  - `GET /api/threads` (scoped to `hosted.account_id(request)`),
  - `POST /api/threads`,
  - `GET /api/threads/{thread_id}`,
  - `PATCH /api/threads/{thread_id}` (rename / pin),
  - `DELETE /api/threads/{thread_id}`,
  - `GET /api/threads/{thread_id}/export?format=json|md` (sets `Content-Disposition: attachment` and `Cache-Control: no-store`).
  - Add Pydantic models in `reader/app/schemas.py`.
  - Allow subscriber unsafe calls on `/api/threads` and `/api/threads/*` in `hosted.is_admin_path` (`hosted.py:65`).
  - Mount `threads_routes.router` in `reader/app/main.py` immediately after `workspaces_routes.router` (`L149`) and before `reader_routes.title_router` (`L150`).
  - Add optional `thread_id: str | None = None` to `deps.ChatRequest` and persist user + assistant messages to `chats_store` inside `routers/chat.py` when `thread_id` belongs to the caller (never leaking another user's thread).
  - Refresh `reader/tests/snapshots/route_inventory.json` (`UPDATE_SNAPSHOTS=1`).
- **Part 003 (330 lines):** Create `reader/tests/test_threads.py` (`HermeticTestCase`, zero network, temp `DATA_DIR`): thread CRUD, per-account isolation (user B gets 404 on user A's thread), JSON & Markdown export headers/content, `accounts.delete_user` cascade deletion, `backup.create(only="critical")` + `verify` + `restore` round-trip including `chats.sqlite3`, hosted CSRF gating on unsafe thread mutations, and `/api/chat` optional `thread_id` persistence.

### Stage 002 — Chat-First Home UI, Role-Aware Hosted Landing, Digest Slot & Browser Tests (1,100 lines)
- **Part 001 (320 lines) — shared chat seam + chat-first view:**
  - Extract the DOM-agnostic streaming/transport seam from `reader/frontend/src/components/chat.ts` into `reader/frontend/src/core/chat_stream.ts` *(new)*: `streamChatTurn(messages, { threadId, signal })` (parsing the `/api/chat` SSE events) plus message rendering via `renderMarkdown` from `dom.ts` (marked + DOMPurify); `chat.ts` keeps its sidebar DOM behaviour and consumes the same seam, so `chat_home.ts` never duplicates the fetch/SSE loop.
  - Add `reader/frontend/src/views/chat_home.ts` *(new)* and `reader/frontend/src/styles/14_chat_home.css` *(new; imported from `styles/styles.css`)*:
    - Thread rail (New thread, pinned slot, recent threads, inline rename, two-click delete, JSON/MD export links using `escapeHtml` / `icon()` / delegated listeners).
    - Central chat canvas built on `core/chat_stream.ts` + `renderMarkdown` from `dom.ts` and `components/legal_notice.ts`.
    - Suggestion chips (derived from `HOME_PROMPTS` + installed frameworks; clicking creates/sends in active thread).
    - Pinned **Daily Follows Digest** slot (`kind: 'digest'`): gracefully renders an editorial empty state ("Follow whole titles once Follows ships in Campaign 018 — or ask about any installed corpus below") and exposes a clean `renderDigestSlot()` integration point for `018` without importing any `017`/`018` code.
    - Passes `state.routeAbort.signal` to every `fetch`, checks `state.routeSeq` after every `await`, uses tokens from `01_tokens.css` and `@container` breakpoints, zero inline handlers or `<style>` blocks (Contract #7/#12).
- **Part 002 (330 lines) — role-aware landing, digest slot, route & bundle rebuild:**
  - Role-aware hosted landing in `reader/frontend/src/router.ts` (`L53-133`):
    - **Hosted mode only** (local single-user UI and local pixel baselines stay 100% untouched): when `path === '/'` and `hostedSession.hosted && hostedSession.authenticated && hostedSession.entitlement?.entitled`, `history.replaceState` to `#/admin` when `isHostedAdmin()` (operator console) or `#/chat` otherwise (subscriber chat-first home), update `state.activeRoute`, then re-enter `handleRoute()` so URL, nav highlight and back-button all agree.
    - Add `#/chat` (and optional `#/chat/{threadId}`) to `crossFramework` regex (`router.ts:139`) and `nav.ts` so both local and hosted users can also open the chat-first view directly; keep structured reader, Library, Calendar, Newsroom, and Settings intact.
  - Rebuild and commit `reader/static/dist/` (`app.js`, `app.css`, `build-stamp.json`) in the same commit (Contract #1).
- **Part 003 (450 lines):**
  - Extend `reader/tests/test_hosted_browser.py` with E2E coverage: admin landing on operator console, subscriber landing on chat-first home, thread creation/persistence across page reload, rename/export/delete, CSRF headers on mutations, graceful digest slot, and zero CSP violations.
  - Add `/chat` to `SCREENS` in `reader/tests/test_browser_parity.py:1668` (CSP check; local `#/` pixel baselines remain unchanged).
  - Update merge-order docs: `reader/API.md`, `CLAUDE.md`, `README.md`, `reader/README.md`.

## Out of scope

- Any `017` or `018` code (`changes.sqlite3`, `follows`, `follow_seen`, `#/feed`, Follow buttons).
- Corpus mini-app tool packs, structured result cards, or card-to-reader hooks (Campaign `020` / `DEV-154`).
- Multi-provider OpenAI-compatible adapter, Ollama Cloud/OpenRouter, or BYOK keys (Campaign `021` / `DEV-155`).
- Perplexity external-web research tool or admin research console (Campaign `022` / `DEV-156`).
- Forking the frontend into separate subscriber and admin apps.

## Target behavior

In hosted mode, signing in as an administrator lands on the operator console (`#/admin`), while signing in as a subscriber lands on a persistent, chat-first home with suggestion chips, a graceful daily-follows-digest slot, and a sidebar of saved server-side threads that survive reloads and backups, can be exported (JSON/Markdown) or deleted, and vanish automatically on account deletion. The structured reader and navigator stay fully reachable. Local mode keeps its existing Home screen and pixel baselines, with `#/chat` available as an opt-in route.

## Effects

- **Data and migration:** Adds `data/chats.sqlite3` (`StoreKind("chats", ...)`, `SCHEMA_VERSION = 1`), registered in `migrate.KINDS`/`MIGRATIONS`, `schema_doc.STORES`, `tests/store_baselines.json`, `tests/test_migrate.py`, and `reader/DATA_DICTIONARY.md`. No changes to existing SQLite schemas.
- **Backup & deletion:** Adds `"chats"` to `backup.CRITICAL_KINDS` (`backup.py:46`) so encrypted off-box critical backups include subscriber threads. `accounts.delete_user` (`accounts.py:371`) calls `chats_store.delete_for_user(str(user_id))`.
- **Security and authorization:** All `/api/threads*` mutations require `X-CSRF-Token` and authenticated/entitled session in hosted mode (`hosted.is_admin_path` updated narrowly). Every thread query filters strictly by `user_id = hosted.account_id(request)` (returns `404` on foreign thread IDs, never `403` to avoid ID probing). Export sets `Content-Disposition: attachment` and `Cache-Control: no-store`. Zero CSP relaxation (`'unsafe-inline'`/`'unsafe-eval'` never added).
- **Shared chat seam:** `components/chat.ts` keeps its sidebar DOM and exports/delegates to `core/chat_stream.ts`; `views/chat_home.ts` renders through the same seam (`renderMarkdown` from `dom.ts`) — no duplicated SSE parser, no direct DOMPurify call in `chat.ts`.
- **Expected goldens / baselines to move:**
  - `reader/tests/snapshots/route_inventory.json` (new `/api/threads*` routes)
  - `reader/DATA_DICTIONARY.md` (new `chats.sqlite3` tables)
  - `reader/tests/store_baselines.json` (new `"chats"` baseline)
  - `reader/static/dist/app.js`, `app.css`, `build-stamp.json` (rebuilt frontend bundle)
  - **Local-mode pixel baselines (`tests/baselines/{darwin,win32}/`):** **unchanged** (hosted-only role switch keeps local `#/` identical).
- **Failure and recovery:** If `chats.sqlite3` is absent on read, `GET /api/threads` returns `200` with `[]`; thread persistence errors during streaming never crash an already-completed SSE stream silently (log + emit structured error or non-fatal notice).

## Acceptance criteria

- [x] `chats.sqlite3` registered in `migrate.KINDS` & `MIGRATIONS`, `schema_doc.STORES`, `tests/store_baselines.json`, `tests/test_migrate.py`, and `backup.CRITICAL_KINDS`; `python -m app.schema_doc --check` passes.
- [x] `GET/POST /api/threads`, `GET/PATCH/DELETE /api/threads/{id}`, and `GET /api/threads/{id}/export` work with strict per-account isolation, CSRF protection in hosted mode, and `route_inventory.json` pinned.
- [x] `accounts.delete_user` removes all threads/messages for that account; `backup.create(only="critical")` + `restore` preserves `chats.sqlite3`.
- [x] Hosted role-aware landing redirects admins to `#/admin` (operator console) and subscribers to `#/chat` (chat-first home with suggestion chips and a graceful daily-follows-digest slot); local `#/` UI and pixel baselines are untouched.
- [x] `#/chat` and hosted chat-first home pass `tsc --noEmit`, `npm run lint`, `npm test`, `npm run build` (`test_build_stamp.py` green), `test_hosted_browser.py`, and `test_browser_parity.py` CSP checks with zero policy violations.
- [x] Zero edits to `ingest_schedule.py`, `build.py`, `usc_build.py`, `fr_store.py`, `plaw.py`, `agenda.py`, `integrity.py`, or `changes.sqlite3`.

## Decisions taken

1. **Dedicated `chats.sqlite3` store** (mirroring `workspaces_store.py`'s `user_id TEXT NOT NULL DEFAULT 'local'` pattern): avoids bloating `accounts.sqlite3` with unbounded message text and prevents `accounts.sqlite3` migration contention with future `018` (`follows`) and `021` (`BYOK`) migrations.
2. **Hosted-only redirect at `#/` (admin → `#/admin`, subscriber → `#/chat`) + always-available `#/chat` route**: preserves local-mode Home (including M7's split-flap hero and pixel baselines) without forking the frontend; the URL always matches the rendered view.
3. **Graceful digest slot with zero dependency on `017`/`018`**: keeps `019` strictly parallel-safe with `017`; `018` later plugs its digest query straight into the slot.
4. **No corpus mini-app result cards (`020`) or provider abstraction (`021`)**: reuses `chat.py` streaming/tools as-is so the PR stays cleanly bounded at ~2,150 lines.
5. **`404` on foreign thread access**: avoids confirming whether another account's thread UUID exists.

## Assumptions confirmed by operator

All four confirmed on 2026-12-25 before implementation: separate `chats.sqlite3` added to `backup.CRITICAL_KINDS`; local `#/` unchanged with hosted-only redirect and a `#/chat` route; JSON + Markdown export; editorial empty-state digest slot until Campaign `018` ships.

## Parallel-safe file map

**Code files owned exclusively by Campaign `019` (zero overlap with Campaign `017`):**
- `reader/app/chats_store.py` *(new)*
- `reader/app/routers/threads.py` *(new)*
- `reader/app/routers/chat.py`
- `reader/app/routers/deps.py`
- `reader/app/schemas.py`
- `reader/app/main.py`
- `reader/app/hosted.py`
- `reader/app/accounts.py`
- `reader/app/backup.py`
- `reader/tests/test_threads.py` *(new)*
- `reader/tests/test_hosted_browser.py`
- `reader/tests/test_browser_parity.py`
- `reader/tests/snapshots/route_inventory.json`
- `reader/frontend/src/views/chat_home.ts` *(new)*
- `reader/frontend/src/styles/14_chat_home.css` *(new)*
- `reader/frontend/src/styles/styles.css`
- `reader/frontend/src/components/chat.ts`
- `reader/frontend/src/core/chat_stream.ts` *(new)*
- `reader/frontend/src/router.ts`
- `reader/frontend/src/nav.ts`
- `reader/frontend/src/state.ts`
- `reader/static/dist/*`

**Explicitly untouched (owned by `017` or unrelated):** `reader/app/ingest_schedule.py`, `reader/app/build.py`, `reader/app/usc_build.py`, `reader/app/constitution.py`, `reader/app/fr_build.py`, `reader/app/fr_store.py`, `reader/app/plaw.py`, `reader/app/agenda.py`, `reader/app/integrity.py`, `reader/app/changes_store.py`, `reader/app/changes.py`.

**Additive merge-order registries & docs (both `017` and `019` append distinct entries; trivial rebase):**
- `reader/app/migrate.py` (`KINDS` + `MIGRATIONS` — `019` adds `"chats"`, `017` adds `"changes"`)
- `reader/app/schema_doc.py` (`STORES` — `019` adds `"chats"`, `017` adds `"changes"`)
- `reader/DATA_DICTIONARY.md` (regenerate via `python -m app.schema_doc` after merge)
- `reader/tests/store_baselines.json` (`019` adds `"chats"`, `017` adds `"changes"`)
- `reader/tests/test_migrate.py` (`019` adds `"chats"`, `017` adds `"changes"`)
- `reader/API.md`, `CLAUDE.md`, `README.md`, `reader/README.md`, `plans/*` indexes

**Collision check:** Zero overlapping code files between Campaign `019` and Campaign `017`; registry/doc files are purely additive entries for distinct store keys (`"chats"` vs. `"changes"`).

## Risks

- **Aborted SSE streams:** When navigating away mid-stream (`state.routeAbort`), abort cleanly without leaving a partial corrupted assistant message or failing a `state.routeSeq` check.
- **CSP compliance:** Every thread title, message, and export link must go through `escapeHtml` / `safeHttpUrl` / DOMPurify (`marked`) with zero inline handlers or `<style>` blocks; `test_hosted_browser.py` and `test_browser_parity.py` enforce zero violations.
- **Build stamp drift:** Every commit modifying `reader/frontend/src/**` must run `npm run build` and commit `reader/static/dist/` in the same commit (`AGENTS.md` Contract #1).
- **Backup/delete coupling:** If `chats.sqlite3` fails to delete during `accounts.delete_user`, log explicitly — test cascade deletion hermetically.

## Rollback

Revert the PR (including `reader/static/dist/`). Remove `DATA_DIR/chats.sqlite3` only if discarding thread history; existing accounts, workspaces, and corpus stores are unaffected.

## Evidence

- Branch `feat/c019-chat-first-shell` from `dev` at `378b7ce` (017 merged by fast-forward).
- `../.venv/bin/python -m pytest tests/test_threads.py -q` -> 7 passed.
- `../.venv/bin/ruff check app tests` -> All checks passed!; `../.venv/bin/mypy app` -> Success: no issues found in 106 source files; `../.venv/bin/python -m app.schema_doc --check` -> DATA_DICTIONARY.md is up to date.
- `../.venv/bin/python -m pytest tests -q --ignore=tests/test_browser_parity.py --ignore=tests/test_milestone2_browser.py --ignore=tests/test_milestone3_browser.py --ignore=tests/test_hosted_browser.py` -> 921 passed, 577 subtests passed.
- Frontend: `npx tsc --noEmit` clean; `npm run lint` clean; `npm test` 55 passed; `npm run build` rebuilt `static/dist/` (`test_build_stamp.py` green).
- Implementation notes vs. plan: `core/chat_stream.ts` exports `streamChatTurn`/`ChatStreamEvent`/`TOOL_LABELS` and `components/chat.ts` consumes it (no fetch/SSE duplication); `14_chat_home.css` uses tokens only (`--fg`, `--line`, `--card`, `--accent`, `--brand`, `--danger`, `--focus`, `--hover`, `--field`) and a `@container` breakpoint; `index.html` and the local rail markup are unchanged so local `#/` pixel baselines stay untouched; `nav.ts` knows `/chat` (`routeTarget`, `goTarget`, `G A`) and `#/chat` is a cross-framework route in both modes; hosted `#/` redirects admins to `#/admin` and subscribers to `#/chat`; digest slot is an editorial placeholder for Campaign 018; `tests/test_hosted_browser.py` waits updated for the redirected landing and `tests/test_browser_parity.py` `ContentSecurityPolicyTests.SCREENS` gained `("/chat", ".ch-shell")`.
- Browser gates (Playwright, local): `REQUIRE_BROWSER=1 ../.venv/bin/python -m pytest tests/test_hosted_browser.py -q` -> 7 passed (incl. new `test_chat_first_home_threads_persist_and_manage`: subscriber role landing, digest slot, thread create via CSRF-wrapped fetch, reload persistence, rename, pin, export href, delete -> 404); `tests/test_browser_parity.py` -> 54 passed, 9 subtests passed (local `#/` pixel baselines unchanged, `ContentSecurityPolicyTests` clean with the `/chat` screen); `tests/test_milestone2_browser.py tests/test_milestone3_browser.py` -> 12 passed.
