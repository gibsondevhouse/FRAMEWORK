# Campaign 016: Automated Hosted Ingest & Integrity Gate

## Metadata

- Milestone: M8 — Hosted Feed Service · Automated Ingest, Follows & Chat-First Shell
- Linear issue: `DEV-150` (`[HOST-1]`)
- Domain: backend + ops
- Lifecycle: release
- Status: merged (`dev` in `f0d1f45`)
- Owner: TBD
- Source revision: `1ee0bf0`
- Target: `reader/app/alerts.py`, `reader/app/ingest_schedule.py` *(new)*, `reader/app/library/disk.py` (if reload helper needed), `docker-compose.yml`, `hosted.env.example`, `reader/tests/test_ingest_schedule.py` *(new)*, `docs/operations.md`, `CLAUDE.md`, `README.md`, `reader/README.md`
- Branch or PR: `feat/c016-automated-hosted-ingest`
- Depends on: none
- Line budget: 1,400 changed lines (750 + 650)

## Description

Close the operational gap on hosted FRAMEWORK deployments so `docker compose up -d` keeps every served federal corpus current automatically with zero manual steps: Federal Register runs incrementally daily (`fr_build.update()`), while CFR, U.S.C., Constitution, Public Laws, and Unified Agenda rebuild only when upstream publishes a new edition. Every corpus update runs behind an offline integrity gate (`app.integrity.run(..., online=False)`); a passing run promotes and signals the live server to reload, while a failing or partial build restores the last good edition, keeps the failure out of production, and fires a secret-redacted alert through `app.alerts`.

## Source evidence

- Linear milestone `122a068d-4036-40cf-b65a-f87489f9c75b` — `DEV-150` (`[HOST-1]`).
- `reader/app/integrity.py:559` — `run(corpus: str | None = None, title: int | None = None, online: bool = True, govinfo_date: str | None = None)`.
- `reader/app/alerts.py:84` — `notify(event, detail)` delivers asynchronously on a daemon thread (`fw-alerts`). A one-shot CLI run (`python -m app.ingest_schedule --once`) can exit before that thread finishes its POST, so `alerts.py` needs a bounded synchronous flush or `send_now` helper.
- Existing corpus refresh entrypoints:
  - CFR: `app/library/jobs.py:188` (`update_all()`) / `app/build.py` (`build(title=..., force=...)`) + `app/library/client.py` (`ecfr_titles()`).
  - Federal Register: `app/fr_build.py:334` (`update(titles=None, now=None, progress=None)`).
  - U.S.C.: `app/usc_build.py:250` (`status(release=None)`) and `app/usc_build.py:388` (`update_all(release=None, only=None)`).
  - Public Laws: `app/plaw.py:430` (`status()`) and `app/plaw.py:355` (`update(progress=None)`).
  - Unified Agenda: `app/agenda.py:374` (`status()`) and `app/agenda.py:305` (`update(progress=None, today=None)`).
  - Constitution: `app/constitution.py:277` (`status()`) and `app/constitution.py:356` (`update(progress=None)`).
  - Served scope: `app/sources/selection.py` (`saved()`), `app/config.py` (`installed_titles()`).
  - Reload: `app/library/disk.py:151` (`reload_installed()`); note `POST /api/library/reload` is admin-gated in hosted mode (`app/hosted.py`).
- Existing deployment files: `docker-compose.yml` (`app`, `caddy`, `backup` profile sidecar), `hosted.env.example`, `ops/backup-once.sh`.
- Contracts: `AGENTS.md` #3 (whole-module imports, no route changes required), #4 (`HermeticTestCase`, zero network), #5 (SQLite WAL/release discipline; no schema migration in this campaign), #8 (sanctioned APIs/bulk feeds with `FRAMEWORK-ComplianceReader/1.0 (local-reader)` User-Agent only), #10 (never log secrets), #11/#15 (do not weaken Host/Origin or hosted admin gates).

## Scope

### Stage 001 — Scheduled Runner, Integrity Gate & Alert Flush (750 lines)
- Add `flush(timeout_sec: float = 5.0)` (and optional `send_sync` helper) to `reader/app/alerts.py` so CLI runs never drop `ingest_failed` / `ingest_ok` alerts on exit.
- Add `reader/app/ingest_schedule.py`:
  - Cross-platform exclusive file lock (`DATA_DIR / "ingest.lock"`) so concurrent runs (or manual CLI + sidecar) skip cleanly with exit code `0` / structured status instead of racing on SQLite or `.tmp` files.
  - Served-corpus discovery from installed stores (and `app/sources/selection.py` when present) — never silently installs unconfigured corpora.
  - Edition-gated refresh dispatchers: FR incremental daily; CFR, U.S.C., Constitution, Public Laws, and Unified Agenda rebuilt only when upstream edition differs from installed edition (never loops blind rebuilds).
  - Per-corpus rollback guard: snapshot the existing SQLite (+ tree JSON where applicable) files into a sibling rollback path before rebuilding, run the builder, run `integrity.run(corpus=..., title=..., online=False)`. If the build raises or integrity reports any `fail`/`error` status, restore the last good edition, delete partial `.tmp` files, record failure status, and emit `ingest_failed` via `alerts.notify`. Never promote partial/failing editions.
  - Status file (`DATA_DIR / "ingest-status.json"`, atomic write) recording per-corpus last attempt, last success, edition, outcome (`updated` / `unchanged` / `failed` / `skipped`), and error summary (secret-redacted).
  - CLI entrypoint: `python -m app.ingest_schedule [--once | --loop] [--interval SECONDS] [--dry-run] [--corpus cfr,fr,usc,constitution,plaw,agenda]`.
  - Clean handling of `SIGTERM` / `SIGINT` in `--loop` mode (finish/abort safely and exit 0).

### Stage 002 — Compose Sidecar, Live Reload, Hermetic Tests & Docs (650 lines)
- Live-server reload coordination: write/bump a lightweight reload stamp (`DATA_DIR / "ingest-reload.stamp"`) after any corpus promotion; teach the server lifespan/middleware (or a minimal background watcher inside the `app` process — **no** unauthenticated endpoint, **no** weakened admin gate) to notice a changed stamp and call `library.reload_installed()` safely so subscribers see newly promoted editions without restarting `app`.
- Add an `ingest` service to `docker-compose.yml` reusing `framework-app:local`, sharing `framework-data:/data`, gated behind `INGEST_ENABLED` (default `1` in hosted compose, safe opt-out via `INGEST_ENABLED=0`), running `python -m app.ingest_schedule --loop`, with `restart: unless-stopped`, memory limit (`FRAMEWORK_INGEST_MEM_LIMIT:-1g`), log rotation, and `depends_on: app: condition: service_healthy`.
- Add `INGEST_ENABLED`, `INGEST_INTERVAL` (default `86400`), `INGEST_HEARTBEAT_URL`, and `FRAMEWORK_INGEST_MEM_LIMIT` to `hosted.env.example`. (Ping `INGEST_HEARTBEAT_URL` at the end of each completed cycle, never leaking secrets.)
- Add `reader/tests/test_ingest_schedule.py` inheriting `HermeticTestCase` covering: edition-unchanged skip, edition-changed rebuild + promote, FR daily incremental, build exception leaves last good edition intact + fires `ingest_failed`, integrity-gate failure rolls back to last good edition + fires `ingest_failed`, lock contention skips cleanly, `--dry-run` makes no writes, status JSON atomic write + secret redaction, reload stamp triggers `library.reload_installed()`, and CLI exit codes (`0` success/unchanged/locked, non-zero on failure in `--once` mode).
- Update `docs/operations.md` (automated ingest runbook, manual `--once` / `--dry-run`, rollback & alert triage), `CLAUDE.md`, `README.md`, and `reader/README.md`.

## Out of scope

- Per-section content hashing and the global `changes` table (Campaign `017` / `DEV-151`).
- Whole-title follows, `follow_seen` watermarks, and `#/feed` UI (Campaign `018` / `DEV-152`).
- Chat-first shell, persistent threads, corpus mini-app cards, multi-provider/BYOK, Perplexity (Campaigns `019`–`022`).
- Any schema migration to existing SQLite stores or any change to `/api/` payloads or `route_inventory.json`.
- Auto-enabling new corpora that are not already installed / configured by the operator.

## Target behavior

Running `docker compose up -d` on a hosted deployment refreshes every served federal corpus on schedule with no manual intervention: FR syncs incrementally daily, edition-based corpora rebuild only when upstream publishes a new edition, every promotion passes `app.integrity.run(online=False)`, the running `app` picks up promoted editions without restart, and any failure leaves the last good edition live and emits a secret-redacted alert.

## Effects

- Data and migration: None to existing SQLite schemas (no `migrate.py` or `DATA_DICTIONARY.md` change). Adds runtime files `DATA_DIR/ingest.lock`, `DATA_DIR/ingest-status.json`, and `DATA_DIR/ingest-reload.stamp` (all gitignored inside `DATA_DIR`).
- Security and authorization: Zero new HTTP routes; does not weaken `LocalTrustMiddleware` or `HostedAuthMiddleware`. All outbound fetches go strictly through existing sanctioned federal clients (`User-Agent: FRAMEWORK-ComplianceReader/1.0 (local-reader)`). Alerts and status JSON pass through `config.redact_secrets`.
- Failure and recovery: Pre-build file snapshot + integrity gate ensure a corrupt, partial, or interrupted build never replaces the last good edition. On crash during swap, rollback files remain clearly named and cleaned on the next successful run.
- Resource usage: Separate `ingest` container capped with `FRAMEWORK_INGEST_MEM_LIMIT` so large CFR/U.S.C. XML parses cannot OOM-kill the serving `app` container.

## Acceptance criteria

- [x] `python -m app.ingest_schedule --once` refreshes served corpora (FR daily incremental; others only on new upstream edition), skips locked concurrent runs, and writes `DATA_DIR/ingest-status.json`.
- [x] A build error or `app.integrity.run(online=False)` failure never promotes, restores the last good edition, and delivers a secret-redacted `ingest_failed` alert (flushed before process exit).
- [x] `docker-compose.yml` defines the `ingest` service sharing `framework-data:/data`, `hosted.env.example` documents the new env knobs, and `docker compose config` passes cleanly.
- [x] The serving `app` automatically calls `library.reload_installed()` when `DATA_DIR/ingest-reload.stamp` advances, with zero new unauthenticated routes.
- [x] `reader/tests/test_ingest_schedule.py` passes hermetically; `ruff check app tests`, `mypy app`, `python -m app.schema_doc --check`, and the full non-browser pytest suite pass.
- [x] `docs/operations.md`, `CLAUDE.md`, `README.md`, and `reader/README.md` are updated.

## Risks

- **SQLite WAL file pairing during rollback:** Snapshot/restore must handle `-wal` and `-shm` sidecar files (remove stale `-wal`/`-shm` before restoring the `.sqlite3` snapshot, or snapshot via `sqlite3.Connection.backup()` so a consistent DB image is preserved).
- **Disk usage during rollback:** Keeping temporary snapshots doubles disk usage for the single corpus currently rebuilding (never snapshot all corpora at once; snapshot one, build, verify, promote or restore, then delete snapshot).
- **Cross-platform locking:** Use `fcntl.flock` on POSIX and `msvcrt.locking` on Windows (or a small helper with fallback) so `pytest` and local runs stay clean on both macOS/Linux and Windows.
- **Live reload inside `app`:** Ensure any watcher thread is NOT started in tests (`HermeticTestCase` / test lifespan guard) — mirror the `news-worker` / `NEWS_SYNC` convention.

## Rollback

Revert the PR and run `docker compose up -d --remove-orphans` to drop the `ingest` service. No SQLite migrations exist to unwind; `DATA_DIR/ingest.*` runtime files are safe to remove.

## Evidence

- Branch `feat/c016-automated-hosted-ingest` from `1ee0bf0`: `d37ca84` (scaffold), `4645782` (alert flush, lock, discovery), `614fe16` (CLI, status file, reload stamp), `160809b` (compose sidecar, reload watcher), `0e5ea68` (hermetic tests), plus this docs close-out commit.
- `../.venv/bin/python -m pytest tests/test_ingest_schedule.py -q` -> 21 passed.
- `../.venv/bin/ruff check app tests` -> All checks passed!; `../.venv/bin/mypy app` -> Success: no issues found in 102 source files; `../.venv/bin/python -m app.schema_doc --check` -> DATA_DICTIONARY.md is up to date.
- `../.venv/bin/python -m pytest tests -q --ignore=tests/test_browser_parity.py --ignore=tests/test_milestone2_browser.py --ignore=tests/test_milestone3_browser.py --ignore=tests/test_hosted_browser.py` -> 900 passed, 570 subtests passed.
- `../.venv/bin/python -m app.ingest_schedule --help` -> lists `--once`, `--loop`, `--interval`, `--dry-run`, `--corpus`.
- `docker compose config` -> exit 0 with the `ingest` service sharing `framework-data:/data` (validated with a temporary `hosted.env` copied from `hosted.env.example`, then removed, because the gitignored `hosted.env` is required by `env_file`).
