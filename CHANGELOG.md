# Changelog

All notable changes to FRAMEWORK are recorded here. Versions follow
[Semantic Versioning](https://semver.org/): breaking changes to the local HTTP API or the on-disk
data formats bump MAJOR, new capabilities MINOR, fixes PATCH. Schema changes to the SQLite stores
ship as numbered migrations (`reader/app/migrate.py`), so upgrades never require deleting data.

The application version lives in `reader/app/__init__.py` (reported by `python -m app --version`
and `GET /healthz`). `reader/frontend/package.json` carries the same version; a test keeps them
in step.

## [1.1.0] — 2026-12-24

### Hosted subscribers
- **Hosted mode (`FRAMEWORK_HOSTED=1`).** One shared multi-subscriber server: subscriber
  accounts, email verification, password reset, HTTP-only session cookies and per-session
  CSRF tokens; optional Stripe subscriptions (Checkout, Customer Portal, signature-verified
  webhooks) with comp access and trials; per-account monthly assistant token metering and a
  configurable cap; per-account Workspaces (schema migration 3); admin-only management of the
  shared corpora, settings and subscribers; an administrator console (`#/admin`) for accounts,
  usage and invitation codes. Local single-user mode is unchanged when hosted mode is off.
- **Accounts store (`data/accounts.sqlite3`)** with users, sessions, one-time tokens, invites,
  usage and processed Stripe webhook ids; scrypt password hashing; `python -m app.accounts`
  CLI for operators (`create-admin`, `create-invite`, `verify`, `disable`, `enable`,
  `set-password`, `list`).
- **Frontend**: sign-in / sign-up / forgot / reset / verify screens, Account & billing page
  with usage meter and password/account controls, administrator Subscribers console, CSRF
  header on every same-origin unsafe API call, and management controls hidden from
  non-administrators.
- **Deployment**: `Dockerfile`, `docker-compose.yml` (app + Caddy automatic TLS) and
  `hosted.env.example` for a single Linux VPS; docs updated (`docs/operations.md`,
  `docs/security-model.md`, `reader/API.md`).

## [1.0.0] — 2026-12-20

First release.

### Federal corpora
- **Code of Federal Regulations** (eCFR Versioner API): streamed XML ingest into per-title SQLite
  FTS5 stores, with section, part and clause reading, partial installs, and edition freshness.
- **U.S. Code** (OLRC USLM XML): titles and appendix titles, tree navigation and search.
- **U.S. Constitution**, **Public Laws** and **Unified Agenda** from GovInfo bulk data and
  reginfo.gov.
- **Federal Register** archive (Federal Register API v1) and a **Newsroom** with Federal Register
  rulemaking feeds plus optional DOL OSHA enforcement data.

### Reading and research
- Clause-by-clause, full-section and full-part reading modes; pinned view head with stepping.
- Shared citation grammar across corpora; hover peeks, Alt-click split pane, Cited-by and
  integrity graph, incorporation-by-reference catalog, clause citation clipping.
- Federated full-text search with highlights; browser-local workspaces (export/import JSON).
- Optional Claude assistant with citation-grounded local tools (section reads, search, enforcement
  cache).

### Library and data management
- Multi-title download/update queue, storage overview and pruning, library reload.
- Numbered schema migrations with automatic pre-migration backups and an offline reindex.
- `python -m app.integrity` cross-corpus integrity checker; generated `DATA_DICTIONARY.md`.
- `python -m app.backup` create/verify/restore for the local data folder (hashes, SQLite
  `quick_check`, safety copy before restore).
- `FRAMEWORK_DATA_DIR` relocates the data folder; `FRAMEWORK_LOG_FILE` enables rotating logs.

### Security and operations
- Loopback-only local trust boundary, access token for non-local requests, strict Content Security
  Policy, no CORS, outbound host allowlists, API-key log redaction.
- Structured startup/error logging with request ids (`X-Request-ID`); diagnostic `/healthz`
  (version, build stamp, data dir, installed titles, log level/file).
- CycloneDX SBOM generation and a secret scan in CI.

### Tooling and quality gates
- Hermetic pytest suite (offline fake titles) plus Playwright browser suites; golden API snapshots,
  visual baselines, route inventory, schema-document and dependency-lock tests.
- ruff, mypy, strict TypeScript (`noUncheckedIndexedAccess`, unused checks), oxlint, Vite build
  with a committed bundle and source build stamp.
- Hash-locked Python dependencies, exact-pinned npm dependencies, commit-pinned GitHub Actions,
  Dependabot, `pip-audit` over every lock, `npm audit`.
- Documentation: `README.md`, `reader/README.md`, `reader/API.md`, `CLAUDE.md`, `AGENTS.md`,
  `SECURITY.md`, `docs/operations.md`, `docs/security-model.md`.

### License
- GNU Affero General Public License v3.0 only (`AGPL-3.0-only`), with bundled third-party notices
  in `THIRD_PARTY_NOTICES.md`.
