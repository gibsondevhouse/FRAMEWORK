# Operations guide

How to run, configure, back up, upgrade and diagnose FRAMEWORK. For the architecture see
`CLAUDE.md`; for the API see `reader/API.md`; for the threat model and data flows see
`docs/security-model.md`.

## 1. Requirements and supported environment

- **Runtime:** Python 3.10 or newer (locked in `reader/requirements.txt`). Node.js is not needed
  to run the app; the frontend bundle is committed in `reader/static/dist/`.
- **OS:** macOS and Linux are the primary targets; Windows is supported manually (see
  `reader/README.md`). CI currently runs the test suite on macOS, with a lint/type-check job on
  Ubuntu (see "Known gaps" below).
- **Browser:** a current Chromium-based browser (Chrome, Edge) is the tested target. The UI uses
  modern CSS (`oklch()`, container queries, `:has()`), so old browsers are not supported.
- **Disk:** corpora live in `reader/data/`. A single CFR title is typically tens to a few hundred
  MB; installing all 50 titles plus the Federal Register archive is a multi-GB data folder. Plan
  backups and free space accordingly.
- **Network:** the server itself listens on loopback. Building/updating corpora needs outbound
  HTTPS to the sanctioned federal APIs only (see `docs/security-model.md`). Reading installed
  data works offline; `python -m app.integrity --offline` and `python -m app.reindex --offline`
  run without network.

## 2. Install and start

From the repository root:

```bash
make install                        # creates .venv, installs the dev lock, npm ci (frontend tools)
cd reader
../.venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Runtime-only install (no dev tools or Node): `pip install -r reader/requirements.txt`, then run
uvicorn from `reader/` as above. On macOS, `Start FRAMEWORK (macOS).command` (or `Start FRAMEWORK (Windows).bat` on Windows) does the runtime setup on
first launch and opens the browser.

First run starts empty: the UI shows a profile picker and downloads the chosen profile's titles,
or you can install from the CLI (`python -m app.build`, `python -m app.fr_build`, …).

### Running at boot (single-user workstation)

FRAMEWORK is a per-user local service. If you want it available after login, run the uvicorn
command above as a user-level service (a launchd agent on macOS, a systemd `--user` unit on
Linux, or Task Scheduler on Windows). Keep `--host 127.0.0.1`.

Example systemd user unit (`~/.config/systemd/user/framework.service`):

```ini
[Unit]
Description=FRAMEWORK local reader
After=network-online.target

[Service]
WorkingDirectory=/path/to/FRAMEWORK/reader
ExecStart=/path/to/FRAMEWORK/.venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
Restart=on-failure

[Install]
WantedBy=default.target
```

### Reaching it from another computer

The server has no login. It refuses non-loopback `Host` names unless listed in
`SERVER_ALLOWED_HOSTS`, and every request that is not local must present the access token
(`python -m app.security` prints it; `--rotate` replaces it). For a browser over a trusted
network, terminate TLS in a reverse proxy on the same machine and make sure the proxy:

1. passes the original `Host` header through (and that name is in `SERVER_ALLOWED_HOSTS`),
2. adds `X-Forwarded-For` (or any `X-Forwarded-*` / `Forwarded` / `X-Real-IP` header) so relayed
   visitors are treated as remote and asked for the token — or set `SERVER_REQUIRE_TOKEN=1` to ask
   every request for the token,
3. disables response buffering for the assistant stream (`/api/*/chat` is Server-Sent Events).

Minimal Caddy example:

```
framework.example.internal {
    reverse_proxy 127.0.0.1:8000 {
        header_up X-Forwarded-For {remote_host}
    }
}
```

Never expose the server directly on `0.0.0.0` without a proxy that sets those headers; see
`docs/security-model.md` for why.

## 3. Configuration

Settings live in `reader/.env` (edit it in the app's Settings screen or by hand; see
`reader/.env.example` for full comments).

| Variable | Default | Purpose |
|---|---|---|
| `FRAMEWORK_DATA_DIR` | `reader/data` | Where SQLite stores, trees and the access token live. Point it at a managed or roaming drive if the repo folder is not backed up. |
| `FRAMEWORK_LOG_LEVEL` | `INFO` | `DEBUG`, `INFO`, `WARNING`, `ERROR` or `CRITICAL`. |
| `FRAMEWORK_LOG_FILE` | unset | Also write logs to this file, rotating at 5 MB with 3 backups. |
| `SERVER_ALLOWED_HOSTS` | unset | Extra `Host` names the server answers to (comma-separated). |
| `SERVER_REQUIRE_TOKEN` | unset | `1` requires the access token on every request, local ones included. |
| `ANTHROPIC_API_KEY` / `ANTHROPIC_MODEL` | unset / `claude-sonnet-5-5` | Enable and configure the optional Claude assistant. |
| `DOL_API_KEY` | unset | Optional DOL Open Data key for OSHA enforcement data. |
| `GOVINFO_API_KEY` | unset | Optional api.data.gov key for the GovInfo Federal Register cross-check. |
| `NEWS_AGENCIES`, `NEWS_SYNC`, `NEWS_RETENTION_DAYS` | OSHA slug, `1`, `365` | Newsroom scope, background sync switch and retention. |
| `FR_CORPUS_TITLES`, `FR_CORPUS_YEARS` | installed titles, `5` | Federal Register corpus scope. |
| `FR_MIN_INTERVAL`, `GOV_MIN_INTERVAL` | client defaults | Minimum seconds between upstream requests; raise if you see HTTP 429. |

Secrets (`ANTHROPIC_API_KEY`, `DOL_API_KEY`, `GOVINFO_API_KEY`) are stored in `reader/.env`
(mode `0600` where the OS supports it) and the access token in `<data dir>/access-token`
(owner-only). Logs redact all configured key values.

## 4. Data folder, backup and restore

`<data dir>` holds one SQLite database per installed corpus (`title-{N}.sqlite3`,
`usc-{N}.sqlite3`, `fr.sqlite3`, `osha_news.sqlite3`, `constitution.sqlite3`, `plaw.sqlite3`,
`agenda.sqlite3`, `sources.sqlite3`), navigation trees (`tree-{N}.json`, `usc-tree-{N}.json`)
and `access-token`. Workspaces and reading history live in the browser's `localStorage`, not on
disk.

### Backups

```bash
cd reader
../.venv/bin/python -m app.backup create                # -> ./framework-backup-<stamp>.zip
../.venv/bin/python -m app.backup list  ARCHIVE          # manifest summary
../.venv/bin/python -m app.backup verify ARCHIVE         # sizes, SHA-256, SQLite quick_check
```

`create` takes a consistent snapshot of every store with SQLite's online backup API (WAL content
included) and adds the tree JSON files; `reader/.env` and the access token are deliberately never
included, so a backup can be copied to another machine without copying credentials. The archive
is written atomically (`*.partial` then rename) and carries a `manifest.json` with the app
version, per-file SHA-256 and schema version.

### Restore and migration

```bash
# stop the server first
cd reader
../.venv/bin/python -m app.backup restore ARCHIVE --yes
```

`restore` verifies the archive, writes a safety backup of the current data folder next to it
(`pre-restore-<stamp>.zip`), replaces the archived files atomically and clears stale SQLite
sidecars (`-wal`, `-shm`, `-journal`). Files not in the archive are left untouched.

Moving an install to another machine: copy the backup zip (or the data folder), set
`FRAMEWORK_DATA_DIR` if needed, run `restore --yes` there, and re-enter API keys in that
machine's `reader/.env` (and its own access token is created on demand).

Schema upgrades happen automatically when a store is next opened for writing, after a
pre-migration copy is taken (`python -m app.migrate --status` shows versions; `python -m app.migrate`
migrates everything up front; `--keep-backup` keeps the `.bak` files). A store created by a newer
FRAMEWORK is refused, never downgraded — restore the matching backup or upgrade the app.

### Integrity

```bash
../.venv/bin/python -m app.integrity --offline   # quick_check + counts + provenance across all corpora
../.venv/bin/python -m app.reindex --offline     # rebuild the CFR citation graph from local data
```

## 5. Upgrade procedure

1. Back up: `python -m app.backup create`.
2. Stop the server.
3. Replace the code: `git pull` (or unpack the new release); reinstall the runtime lock:
   `.venv/bin/pip install --require-hashes -r reader/requirements.txt`.
4. Start the server (or run `python -m app.migrate` first if you prefer to migrate up front).
5. Check `GET /healthz`: the `version` and `build.sha256` should match the new release, and
   `python -m app --version` prints the same version.
6. If something is wrong, stop the server and restore the backup from step 1.

Frontend sources are committed as a prebuilt bundle, so no Node step is required to upgrade.
`CHANGELOG.md` at the repo root lists what changed between versions.

## 6. Diagnostics and support bundle

- `GET /healthz` — version, build stamp (`sha256`, `source_files`), data dir + existence,
  installed titles, log level and log file path.
- `python -m app --version` — version and frontend build stamp.
- `python -m app.migrate --status --json` — schema versions for every store.
- `python -m app.integrity --offline` — per-corpus health report.
- `python -m app.backup verify ARCHIVE` — validate a backup.
- Logs: stderr (uvicorn console) and, if `FRAMEWORK_LOG_FILE` is set, the rotating log file.
  Unhandled request errors are logged with the same `X-Request-ID` the client received.

For a bug report, attach: the exact version/build from `/healthz`, OS and Python version, the
relevant log lines (with request id), and `python -m app.integrity --offline --json` output if a
corpus is involved. Never include `.env`, access tokens or personal data.

## 7. Releasing

- The version is `reader/app/__init__.py` `__version__` (mirrored in
  `reader/frontend/package.json`; a test enforces the match).
- Update `CHANGELOG.md`, tag the commit `vX.Y.Z`, and publish the tag. CI generates an SBOM
  artifact and runs the secret scan, lint/type gates and the full test suite on every push.
- The release artifact is the repository at that tag (the frontend bundle is committed; Python
  dependencies install from the hashed lock).

## 8. Known gaps

The following are tracked as remaining work before a fully supported enterprise release and are
not handled by the procedures above:

- Signed platform installers (Windows MSI / macOS PKG), packaged Python runtime, and automatic
  updates.
- SSO/RBAC and per-user audit trails (the app is single-user by design; see
  `docs/security-model.md`).
- Windows and Linux test matrix in CI (Windows CI is temporarily disabled; Linux runs only lint).
- Automated accessibility conformance tests and a VPAT/WCAG statement.
- Built-in TLS (TLS is terminated by a reverse proxy).
