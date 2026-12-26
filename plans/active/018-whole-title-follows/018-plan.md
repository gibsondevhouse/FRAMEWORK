# Campaign 018: Whole-Title Follows, Subscriber Feed & Daily Digest

## Metadata

- Milestone: M8 — Hosted Feed Service · Automated Ingest, Follows & Chat-First Shell
- Linear issue: `DEV-152` (`[HOST-2]`)
- Domain: full-stack
- Lifecycle: validation
- Status: pr-ready
- Owner: TBD
- Source revision: `378b7ce` (`dev`, with Campaign `016` merged at `f0d1f45` and `017` merged at `378b7ce`; `019` merged at `490b5b6` on the implementation branch base)
- Target: `reader/app/follows_store.py` *(new)*, `reader/app/follows.py` *(new)*, `reader/app/routers/follows.py` *(new)*, `reader/app/schemas.py`, `reader/app/main.py`, `reader/app/hosted.py`, `reader/app/accounts.py`, `reader/app/backup.py`, `reader/app/migrate.py`, `reader/app/schema_doc.py`, `reader/DATA_DICTIONARY.md`, `reader/tests/store_baselines.json`, `reader/tests/test_migrate.py`, `reader/tests/test_follows.py` *(new)*, `reader/tests/test_hosted_browser.py`, `reader/tests/test_browser_parity.py`, `reader/tests/snapshots/route_inventory.json`, `reader/frontend/src/core/follows.ts` *(new)*, `reader/frontend/src/views/feed.ts` *(new)*, `reader/frontend/src/styles/15_feed.css` *(new)*, `reader/frontend/src/styles/styles.css`, `reader/frontend/src/views/chat_home.ts`, `reader/frontend/src/views/core.ts`, `reader/frontend/src/views/library.ts`, `reader/frontend/src/views/library_usc.ts`, `reader/frontend/src/views/library_constitution.ts`, `reader/frontend/src/router.ts`, `reader/frontend/src/nav.ts`, `reader/frontend/src/state.ts`, `reader/frontend/src/main.js`, `reader/static/dist/`, plus docs (`reader/API.md`, `CLAUDE.md`, `README.md`, `reader/README.md`, `docs/operations.md`)
- Branch or PR: `feat/c018-whole-title-follows`
- Depends on: `016` (`merged`), `017` (`merged`, `changes.sqlite3`), `019` (`merged`, chat-first home digest slot)
- Line budget: 2,100 changed lines (1,000 + 1,100)

## Description

Let an account follow a whole served title — one CFR title, one U.S.C. title, or the Constitution — and read
its section-level changes from `changes.sqlite3` (Campaign 017) in a cited subscriber feed grouped by day and
part, with upstream Federal Register / Public Law / Unified Agenda documents routed to that title, and a
per-follow unread watermark (`follow_seen`). The chat-first home's Daily Follows Digest slot (Campaign 019)
becomes live from `GET /api/feed/digest`. Follow buttons appear on title pages and Library cards in hosted
mode only, so local `#/` and every local pixel baseline stay untouched; `#/feed` is reachable in both modes.

## Source evidence

- `reader/app/changes_store.py` — `changes`, `corpus_baselines`, `section_baselines`, `upstream_seen`; `changes_store.query_changes(corpus, unit, since, kind, source_corpus, limit, offset)`.
- `reader/app/changes.py` — `record_corpus_diff` / `record_fr_routing` / `record_plaw_routing` / `record_agenda_routing` write `changes` rows with `detected_at` ISO UTC, `route` deep links and deterministic `summary`.
- `reader/app/config.py:68 installed_titles()`, `usc_store.installed_titles()`, `constitution.status()["installed"]` — what the server serves.
- `reader/app/chats_store.py` + `routers/threads.py` + `views/chat_home.ts` `.ch-digest` slot (`renderDigestSlot` placeholder from `019`).
- `reader/app/hosted.py:65 is_admin_path`, `hosted.account_id(request)`; `accounts.delete_user`; `backup.CRITICAL_KINDS`.
- `reader/frontend/src/core/hosted.ts` `isHosted()`; `views/core.ts renderHome` header actions; `views/library.ts titleActions` + `views/library_usc.ts uscActions` + `views/library_constitution.ts constTabHtml`.
- `reader/frontend/src/router.ts` `crossFramework` regex; `nav.ts routeTarget/goTarget`; `state.ts` AppState.
- `reader/tests/test_migrate.py`, `reader/tests/store_baselines.json`, `reader/tests/test_schema_doc.py`.

## Scope

### Stage 001 — `follows.sqlite3`, Follow Service, Feed & Digest API (1,000 lines)
- **Part 001 (360 lines):** `reader/app/follows_store.py` *(new)*: `SCHEMA_VERSION = 1`, `WRITE_LOCK = threading.RLock()`, `LOCAL_USER = "local"`, schema `follows(user_id, corpus, unit, label, created_at, PRIMARY KEY(user_id, corpus, unit))` + index `idx_follows_user ON follows(user_id, created_at)` and `follow_seen(user_id, corpus, unit, seen_change_id INTEGER NOT NULL DEFAULT 0, updated_at, PRIMARY KEY(user_id, corpus, unit))`; helpers `db_path`, `connect(readonly=...)`, `read_con`, `list_follows`, `get_follow`, `add_follow`, `remove_follow`, `seen_map`, `mark_seen`, `delete_for_user`. Register `follows` in `migrate.py` + `schema_doc.py` (`STORES` and `TABLES["follows"]`) + `tests/store_baselines.json` + `tests/test_migrate.py`; add to `backup.CRITICAL_KINDS`; call `follows_store.delete_for_user(str(user_id))` in `accounts.delete_user`.
- **Part 002 (340 lines):** `reader/app/follows.py` *(new)*: target validation & labels (`validate_target(corpus, unit) -> (unit, label) | None` against served corpora; `invalid` never stored), `current_watermark(corpus, unit)`, `total_unread`, `feed(user_id, days=30, unread_only=False, limit=200)` returning follows with unread counts + `days: [{date, parts: [{label, items: [change + unread + follow_label + part_label]}]}]`, `digest(user_id)` (last 24h + unread), `mark_seen(user_id, all_follows=False, corpus=None, unit=None)`. Follows start from now (watermark = current max `changes.id` for the unit).
- **Part 003 (300 lines):** `reader/app/routers/follows.py` *(new)* prefix `/api`: `GET/POST /api/follows`, `DELETE /api/follows/{corpus}/{unit}`, `GET /api/feed?days=&unread_only=&limit=`, `GET /api/feed/digest`, `POST /api/feed/seen`; Pydantic models in `schemas.py`; `hosted.is_admin_path` allows subscriber unsafe calls on `/api/follows*` and `/api/feed*`; mount before `/api/{title}` routers in `main.py`; `tests/test_follows.py` *(new)* hermetic store/API/validation/watermark/feed/digest/scoping/cascade/backup tests.

### Stage 002 — Frontend Follow Controls, Feed View, Digest Slot & Browser Tests (1,100 lines)
- **Part 001 (420 lines):** `reader/frontend/src/core/follows.ts` *(new)* (follow/feed API helpers, `state.follows`, delegated follow-button toggle, `followButtonHtml`); `views/feed.ts` *(new)* + `styles/15_feed.css` *(new, tokens only, `@container`)*: followed-title list with unfollow, All/Unread toggle, mark-all-read, day → part → item rows with summaries and deep links; follow buttons in `views/core.ts` title start header and Library cards (`library.ts` `titleActions`, `library_usc.ts` `uscActions`, `library_constitution.ts` `constTabHtml`), hosted-only; `#/feed` route in `router.ts` (`crossFramework` + local/hosted branches) and `nav.ts`.
- **Part 002 (240 lines):** wire `views/chat_home.ts`'s `.ch-digest` slot to `GET /api/feed/digest`: loading state, empty-follows guidance, unread count, top cited changes linking to their routes, "Open feed" link, "Mark all read" button; refresh after marking seen. Rebuild `reader/static/dist/` (Contract #1).
- **Part 003 (440 lines):** extend `tests/test_hosted_browser.py` with a follows/feed/digest journey (follow 29 CFR from the title page in hosted mode, `#/feed` lists the follow, unfollow; digest slot shows the followed state); add `("/feed", ".fd-shell")` to `ContentSecurityPolicyTests.SCREENS`; update `reader/API.md`, `CLAUDE.md`, `README.md`, `reader/README.md`, `docs/operations.md`; close out plan evidence.

## Out of scope

- Email digests of follows (in-app feed and chat-home digest only; SMTP exists).
- Part/section-granularity follows, per-follow mute filters.
- FR, Public Laws and Unified Agenda as follow units (they route to followed titles).
- Follow notifications / push; BYOK and provider changes (`021`); mini-app tool packs (`020`).

## Acceptance criteria

- [x] Following `cfr` `29` after a change already exists starts unread at 0; a later change row makes it unread; `GET /api/feed` groups by day/part with one-line summaries and deep links and includes routed FR rows for the unit; `POST /api/feed/seen` clears the watermark.
- [x] Only served corpora can be followed (`422` otherwise); foreign accounts never see each other's follows or feed (`404` on foreign DELETE); hosted unsafe calls require CSRF; account deletion cascades to `follows.sqlite3`.
- [x] `follows.sqlite3` is registered in `migrate.py`, `schema_doc.py` (`STORES` + `TABLES`), `store_baselines.json`, `test_migrate.py`, `DATA_DICTIONARY.md`, `backup.CRITICAL_KINDS`.
- [x] Follow buttons appear on hosted title page and Library cards, never in local mode; local `#/` pixel baselines unchanged; `#/feed` renders grouped feed in both modes; chat-home digest slot renders live digest or guidance.
- [x] Hermetic tests + ruff + mypy + schema_doc + fast suite + frontend tsc/lint/test/build + Playwright hosted/parity/milestone suites pass; route inventory and CSP screens updated; docs updated.

## Evidence

- Branch `feat/c018-whole-title-follows` from `dev` at `d130765` (017 + 019 merged; 018 plan scaffolded).
- `../.venv/bin/python -m pytest tests/test_follows.py -q` -> 8 passed, 4 subtests passed.
- `../.venv/bin/ruff check app tests` -> All checks passed!; `../.venv/bin/mypy app` -> Success: no issues found in 109 source files (backend) ; `../.venv/bin/python -m app.schema_doc --check` -> DATA_DICTIONARY.md is up to date.
- `../.venv/bin/python -m pytest tests -q --ignore=tests/test_browser_parity.py --ignore=tests/test_milestone2_browser.py --ignore=tests/test_milestone3_browser.py --ignore=tests/test_hosted_browser.py` -> 929 passed, 583 subtests passed (route_inventory.json refreshed).
- Frontend: `npx tsc --noEmit` clean; `npm run lint` clean; `npm test` 55 passed; `npm run build` rebuilt `static/dist/` (`test_build_stamp.py` green after final rebuild).
- Browser (Playwright, local): `REQUIRE_BROWSER=1 ../.venv/bin/python -m pytest tests/test_hosted_browser.py -q` -> 8 passed (incl. `test_follows_feed_and_digest_journey`: hosted-only Follow button on `#/title/29/`, follow listed at `#/feed`, empty-window state, live `.ch-digest` with `#/feed` link, unfollow returns guidance, zero external requests); `tests/test_browser_parity.py tests/test_milestone2_browser.py tests/test_milestone3_browser.py` -> 66 passed, 10 subtests passed (local `#/`, Library and section pixel baselines unchanged; CSP screens clean with `/chat` and `/feed`).
- Implementation notes: `follows.sqlite3` (`follows` + `follow_seen`) is a separate store in `CRITICAL_KINDS` and cascade-deleted with the account; `feed()` returns `days -> parts -> items` with routed rows labelled by source; follow buttons render only when `isHosted()` so local screens stay byte-identical; digest slot keeps the `Daily Follows Digest` heading and renders guidance / unread / four deep-linked items / `Open feed` / `Mark all read`.
