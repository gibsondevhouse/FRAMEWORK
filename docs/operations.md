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

### Hosting FRAMEWORK for subscribers (`FRAMEWORK_HOSTED=1`)

Hosted mode turns one shared server into a multi-subscriber service: accounts with email +
password sessions, email verification and password reset, optional Stripe subscriptions (Checkout,
Customer Portal and signed webhooks), a per-account monthly assistant token cap, per-account
Workspaces and an administrator Subscribers console (`#/admin`). Local mode is unchanged when
`FRAMEWORK_HOSTED` is unset.

The repository ships a single-VPS deployment: `Dockerfile` (one uvicorn process, Python 3.12,
the committed frontend bundle) and `docker-compose.yml` with Caddy for automatic TLS.

1. On a Linux host with Docker Compose, copy `hosted.env.example` to `hosted.env` (gitignored)
   and fill it in. At minimum set `PUBLIC_BASE_URL`, `FRAMEWORK_DOMAIN` (same host), and
   `OLLAMA_API_KEY`, `OPENROUTER_API_KEY` and/or `ANTHROPIC_API_KEY` if subscribers should have the
   assistant, and `BYOK_ENCRYPTION_KEY` if they may store their own keys; set `PERPLEXITY_ENABLED=1` +
   `PERPLEXITY_API_KEY` only if subscribers may opt into external web research (off by default);
   `HOSTED_INVITE_ONLY=1` keeps signups invitation-only.
2. Start it:

   ```bash
   docker compose up -d --build
   ```

   Caddy obtains a certificate for `FRAMEWORK_DOMAIN` and proxies to the app on port 8000.
   State lives in the `framework-data` named volume (`/data` inside the container).
3. Open `https://<FRAMEWORK_DOMAIN>`. The **first account created is the administrator**
   (or set `HOSTED_ADMIN_EMAIL` to promote a specific address). Create invitation codes under
   `#/admin` → Create an invitation, and send them to subscribers.
4. Optional billing: set `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID` and `STRIPE_WEBHOOK_SECRET` in
   `hosted.env`, then add a Stripe webhook endpoint at
   `https://<domain>/api/billing/webhook` subscribed to `checkout.session.completed`,
   `customer.subscription.created`, `customer.subscription.updated`,
   `customer.subscription.deleted` and `invoice.payment_failed`. Without Stripe, verified
   invite-only accounts are entitled; administrators can grant comp access per account.
5. Optional email: set `SMTP_HOST`/`SMTP_USER`/`SMTP_PASSWORD`/`MAIL_FROM` so verification and
   reset links are emailed. Without SMTP, signup still works but accounts must be verified by an
   administrator (`#/admin` → Verify, or the CLI below).

Run **one** uvicorn worker only (the compose command does): SQLite stores, the download queue
and the news worker are in-process. `POST /api/settings/env` is disabled in hosted mode; edit
`hosted.env` and `docker compose up -d` to apply configuration changes. Only administrators can
download/update/remove corpora, change source selection or view the integrity report; subscribers
read the shared corpora.

Operator CLI inside the container:

```bash
docker compose exec app python -m app.accounts list
docker compose exec app python -m app.accounts create-invite --email user@example.com --days 14
docker compose exec app python -m app.accounts verify user@example.com
docker compose exec app python -m app.accounts disable user@example.com
docker compose exec app python -m app.accounts set-password user@example.com
docker compose exec app python -m app.accounts create-admin owner@example.com
```

Backups in hosted mode (write inside the data volume, then copy it out):

```bash
docker compose exec app sh -c 'python -m app.backup create --out /data/backups/framework-$(date +%Y%m%d).zip'
docker compose cp app:/data/backups/framework-$(date +%Y%m%d).zip .
```

The backup includes `accounts.sqlite3` (including encrypted per-account BYOK keys), per-account
workspaces, threads, follows and the change log; `hosted.env` is not in the data folder and must be
backed up separately — **back up `BYOK_ENCRYPTION_KEY` with it**, because stored BYOK keys cannot be
decrypted without it. Rotating `BYOK_ENCRYPTION_KEY` invalidates stored BYOK keys: subscribers must
re-enter them (platform keys are unaffected).

### Automated hosted ingest (the compose `ingest` sidecar)

The compose stack runs a second container from the same image, `ingest`, sharing the
`framework-data` volume. It executes `python -m app.ingest_schedule --loop` and needs no manual
step: it refreshes every **served** corpus (installed and enabled in the source selection),
gates each rebuild through `python -m app.integrity --offline`, and promotes only passing
editions. The serving app notices the `ingest-reload.stamp` file and reloads stores without a
restart. A saved source selection whose schedule is `manual` is left alone; nothing is installed
that the operator has not already installed.

- **What refreshes when:** Federal Register and Public Laws run incrementally each cycle
  (`fr_build.update()` / `plaw.update()`, the newest Congress re-read); CFR titles, U.S. Code
  titles, the Constitution and the Unified Agenda rebuild only when upstream publishes a newer
  edition than the installed one (eCFR `up_to_date_as_of`, OLRC release point, GovInfo House
  Manual `HMAN-{congress}`, reginfo.gov newest edition).
- **Gate and rollback:** before a corpus unit changes, its SQLite store (via SQLite's online
  backup API, WAL included) and tree JSON are snapshotted under `/data/.ingest-rollback/`. The
  builder runs, then `app.integrity.run(corpus=…, title=…, online=False)`. Any `FAIL`/`ERROR`
  check or builder exception restores the snapshot (removing stale `-wal`/`-shm`), deletes
  leftover `*.tmp` staging files, and never promotes the broken edition.
- **Alerts:** a cycle with a failure sends `ingest_failed` (one line per failed corpus,
  secret-redacted); a cycle that promoted at least one corpus sends `ingest_ok`. Both go to
  `ALERT_WEBHOOK_URL`; the CLI flushes the alert queue before exiting.
- **Status and heartbeat:** each cycle atomically writes `/data/ingest-status.json` (`cycle`,
  `counts`, per-corpus `outcome`/`edition`/`last_attempt_at`/`last_success_at`/`error`, and the
  cycle's `results`). Set `INGEST_HEARTBEAT_URL` to ping a dead-man check after each completed
  cycle.
- **Knobs (`hosted.env`):** `INGEST_ENABLED=1` (set `0` to idle the sidecar), `INGEST_INTERVAL`
  seconds (default `86400`), and compose-substituted `FRAMEWORK_INGEST_MEM_LIMIT` (default `1g`).
  The sidecar shares the app image: rebuild it with `docker compose up -d --build`.
- **Single writer:** `DATA_DIR/ingest.lock` is an exclusive non-blocking file lock; a second run
  (manual CLI beside the sidecar) exits `0` with `{"locked": true}` and touches nothing.

Manual runs and host timers use the same code path:

```bash
docker compose exec ingest python -m app.ingest_schedule --dry-run   # what is due; writes nothing
docker compose exec ingest python -m app.ingest_schedule --once      # one cycle
docker compose exec ingest python -m app.ingest_schedule --once --corpus cfr,fr
docker compose logs --tail 50 ingest
```

On a host without the compose sidecar, a systemd timer or cron entry works:

```cron
# /etc/cron.d/framework-ingest — daily at 03:15 UTC
15 3 * * * framework cd /srv/framework/reader && ../.venv/bin/python -m app.ingest_schedule --once >> /var/log/framework-ingest.log 2>&1
```

Troubleshooting: `ingest-status.json` names the failed corpus and the redacted error; the alert
detail carries the same line. A failed edition was never promoted, so the last good copy is
live; fix the upstream/network problem and run `--once` (or wait for the next cycle). A process
killed mid-cycle leaves `.ingest-rollback/<corpus>/` and `*.tmp` files; the next real cycle
clears stale rollback folders and a failed rebuild cleans its own temp files.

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
| `OLLAMA_API_KEY`, `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY` / `ANTHROPIC_MODEL` | unset / `claude-sonnet-5-5` | Platform assistant provider keys (any combination; only tool-capable models are listed) and optional preferred Anthropic model. |
| `BYOK_ENCRYPTION_KEY` | unset | Fernet key encrypting subscribers' per-account BYOK API keys in `accounts.sqlite3`. Required for `#/account` key storage; generate once with `python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"` and keep it with the deployment secrets. |
| `PERPLEXITY_ENABLED` | `0` | Opt-in switch for external web research (search + URL summary + admin Research Console). Disabled means zero outbound Perplexity calls and `503` from `/api/research/*` and `/api/admin/research`. |
| `PERPLEXITY_API_KEY` | unset | Perplexity API key for the fixed Agent/Orchestrator endpoint `https://api.perplexity.ai/v1/responses`. Required together with `PERPLEXITY_ENABLED=1`. |
| `PERPLEXITY_DAILY_QUOTA` | `20` | Per-account daily external-web quota (UTC day; `0` = unlimited). Cache hits never consume quota; admin research does not use subscriber quota. |
| `PERPLEXITY_CACHE_TTL_SEC` | `86400` | Cache lifetime for research responses in `research.sqlite3` (`0` disables caching). |
| `DOL_API_KEY` | unset | Optional DOL Open Data key for OSHA enforcement data. |
| `GOVINFO_API_KEY` | unset | Optional api.data.gov key for the GovInfo Federal Register cross-check. |
| `NEWS_AGENCIES`, `NEWS_SYNC`, `NEWS_RETENTION_DAYS` | OSHA slug, `1`, `365` | Newsroom scope, background sync switch and retention. |
| `FR_CORPUS_TITLES`, `FR_CORPUS_YEARS` | installed titles, `5` | Federal Register corpus scope. |
| `FR_MIN_INTERVAL`, `GOV_MIN_INTERVAL` | client defaults | Minimum seconds between upstream requests; raise if you see HTTP 429. |
| `INGEST_ENABLED`, `INGEST_INTERVAL`, `INGEST_HEARTBEAT_URL` | `1`, `86400`, unset | Hosted ingest sidecar switch, seconds between cycles, and optional dead-man ping (see `hosted.env.example`). |
| `FRAMEWORK_HOSTED` | unset | `1` enables hosted multi-subscriber mode (accounts, sessions, optional billing). See `hosted.env.example`. |
| `PUBLIC_BASE_URL` | `http://localhost:8000` | Hosted mode: public origin for emailed links, Stripe return URLs and the allowed Host name. |
| `HOSTED_ADMIN_EMAIL` | unset | Hosted mode: e-mail address promoted to administrator at signup (the first account is always admin). |
| `HOSTED_INVITE_ONLY` | unset | Hosted mode: `1` requires an invitation code for every signup; without Stripe, invitations are required after the first account anyway. |
| `HOSTED_TRIAL_DAYS` | `0` | Hosted billing: trial days for a new subscriber's first Checkout. |
| `HOSTED_MONTHLY_TOKEN_CAP` | `1500000` | Hosted mode: assistant input+output token cap per subscriber per UTC month; `0` = unlimited. |
| `HOSTED_SESSION_DAYS` | `30` | Hosted mode: session cookie lifetime. |
| `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID`, `STRIPE_WEBHOOK_SECRET` | unset | Hosted billing with Stripe (omit all three for invite/comp mode). |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_STARTTLS`, `SMTP_SSL`, `MAIL_FROM` | unset / `587` / `1` / unset | Hosted account email delivery (verification and password reset links). Without `SMTP_HOST`, no email is sent. |

Secrets (`OLLAMA_API_KEY`, `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, `BYOK_ENCRYPTION_KEY`, `PERPLEXITY_API_KEY`, `DOL_API_KEY`, `GOVINFO_API_KEY`) are stored in `reader/.env`
(mode `0600` where the OS supports it) and the access token in `<data dir>/access-token`
(owner-only). Logs redact all configured key values.

## 4. Data folder, backup and restore

`<data dir>` holds one SQLite database per installed corpus (`title-{N}.sqlite3`,
`usc-{N}.sqlite3`, `fr.sqlite3`, `osha_news.sqlite3`, `constitution.sqlite3`, `plaw.sqlite3`,
`agenda.sqlite3`, `sources.sqlite3`, `workspaces.sqlite3`, `chats.sqlite3`, `follows.sqlite3`,
`changes.sqlite3`, `research.sqlite3` (ephemeral web-research cache + daily quota; excluded from
critical backups and safe to delete) and, in hosted mode, `accounts.sqlite3`), navigation trees (`tree-{N}.json`, `usc-tree-{N}.json`)
and `access-token` (local mode). The ingest sidecar keeps its runtime files there too:
`ingest-status.json`, `ingest-reload.stamp`, `ingest.lock` and the temporary `.ingest-rollback/`
folder. Reading history lives in the browser's `localStorage`; hosted
workspaces and accounts live in their stores.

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

### Off-site encrypted backups (hosted deployments)

The full archive above stays on the box; the **critical** archive — `accounts.sqlite3`
(subscribers cannot be rebuilt from anywhere else), `workspaces.sqlite3`, `chats.sqlite3`,
`follows.sqlite3` and `sources.sqlite3` — leaves it, encrypted:

```bash
cd reader
../.venv/bin/python -m app.backup create --only critical --out critical.zip   # the small one
```

The `backup` compose sidecar automates this (provider-agnostic, age + rclone):

```bash
# hosted.env:
#   BACKUP_AGE_RECIPIENT=age1...        (generate with: age-keygen -o age-key.txt; the public key goes here)
#   BACKUP_RCLONE_REMOTE=b2:framework    (any rclone remote; configure it below)
#   BACKUP_RETENTION_DAYS=30            (optional, default 30)
#   ALERT_WEBHOOK_URL=...               (optional; receives backup_ok / backup_failed, never secrets)
docker compose --profile backup run --rm backup rclone config   # one-time remote setup
docker compose --profile backup up -d --build
```

Each pass (daily by default, `BACKUP_INTERVAL` seconds) writes the full and critical archives
into `/data/backups`, encrypts the critical archive to the age recipient, copies it to the
rclone remote, and prunes local and remote copies older than the retention window. The age
**private** key stays off the server. Without both backup env vars the sidecar keeps the
critical archive on-box only and says so.

### Restore drill

Rehearse disaster recovery without touching the live deployment (the host needs `docker`,
`rclone`, `age`, and the age private key at `AGE_KEYFILE`):

```bash
AGE_KEYFILE=/path/to/age-key.txt BACKUP_RCLONE_REMOTE=b2:framework ops/restore-drill.sh
```

The drill downloads the newest encrypted critical archive, decrypts it, verifies it, restores
it into a throwaway container and volume, boots the restored app, checks `/healthz`, and
prints the restored subscriber list — check the account count against expectations, then the
script removes the throwaway container and volume.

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
- `python -m app.ingest_schedule --dry-run` — what the ingest sidecar would refresh
  (`ingest-status.json` in the data folder holds the last cycle).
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

## 8. Staging & launch checklist (hosted deployments)

Run this on the staging VPS before real subscribers, then repeat on production. `python -m
app.accounts doctor` (in the container: `docker compose exec app python -m app.accounts doctor`)
summarizes the configuration checks below without printing any secret values.

1. **VPS sizing.** 2 vCPU / 4 GB RAM / 40 GB disk is a comfortable start for one worker +
   Caddy + the backup sidecar (memory caps: `FRAMEWORK_MEM_LIMIT`, `FRAMEWORK_INGEST_MEM_LIMIT`,
   `FRAMEWORK_BACKUP_MEM_LIMIT`).
   Disk is the binding constraint: an FR archive plus U.S. Code titles grows with the corpora.
2. **DNS.** An A/AAAA record for `FRAMEWORK_DOMAIN` (matching `PUBLIC_BASE_URL`), then
   `docker compose up -d --build` — Caddy obtains the TLS certificate automatically.
3. **hosted.env.** Copy `hosted.env.example`, fill SMTP + Stripe + `PUBLIC_BASE_URL` /
   `FRAMEWORK_DOMAIN`, set `HOSTED_ADMIN_EMAIL` to the operator's address, then
   `docker compose exec app python -m app.accounts doctor` and fix every `!!` line.
4. **Stripe test mode.** Use test keys + the Stripe CLI's `stripe trigger` to walk the
   lifecycle and watch the account flip states in `#/admin`:
   ```bash
   stripe listen --forward-to https://<host>/api/billing/webhook        # dev forwarding
   # or, on the server:  stripe trigger checkout.session.completed
   # then:               stripe trigger customer.subscription.created / .updated / .deleted
   # and the failure path: stripe trigger invoice.payment_failed
   ```
   After each trigger, refresh the subscriber's `#/account` — checkout alone must never unlock
   anything; only the signed webhook does. Then swap in live keys and re-run one $0 test
   subscription end to end (checkout → webhook → portal → cancel → `invoice.payment_failed`).
5. **Email.** Verify the SMTP provider's SPF/DKIM/DMARC records are published, send a
   verification mail to a test mailbox, and confirm delivery at mail-tester.com. Without
   `SMTP_HOST`, signup still works but an administrator must verify accounts manually.
6. **Legal pages.** Replace `hosted/legal/*.example.md` with counsel-reviewed documents, copy
   them onto the data volume, set `TERMS_PATH`/`PRIVACY_PATH`, and check `#/terms` and
   `#/privacy` render; the signup checkbox then appears and is enforced server-side.
7. **Backups.** Run `docker compose --profile backup up -d --build` after configuring the
   rclone remote (`docker compose --profile backup run --rm backup rclone config`) and the
   age recipient; check the first pass lands on the remote, then run the **restore drill**
   (`ops/restore-drill.sh`) and confirm the subscriber count.
8. **Alerting.** Point `ALERT_WEBHOOK_URL` at a channel you actually watch and `HEARTBEAT_URL`
   at a dead-man check (healthchecks.io-style). Test both: stop the app container briefly and
   watch the heartbeat pings stop, and run a backup pass to see `backup_ok` land. Point an
   external uptime monitor at `GET /healthz` — it reports `status: degraded` under
   `ALERT_DISK_MIN_FREE_MB`, and a non-200 means the app is down. Confirm the `ingest` sidecar
   is running (`docker compose ps ingest`), run
   `docker compose exec ingest python -m app.ingest_schedule --dry-run` to see what it would
   refresh, and watch `/data/ingest-status.json` so a failing corpus is seen before subscribers
   do.
9. **HSTS.** Sent by the app (hosted + https only) and by Caddy. `preload` is deliberately
   not set: it is irreversible and an operator choice — add it to the Caddyfile and submit
   to hstspreload.org only once the domain is permanent.
10. **Preview QA & stress.** Run `python ops/qa_smoke.py https://<host> --requests 400
    --concurrency 16` (on the server or a laptop): it verifies `/healthz`, the SPA shell and
    its security headers, the public session shape, the signed-out `402` subscription gate,
    the legal routes, webhook-signature refusal and admin-route refusal, then bursts the
    representative mix and reports error counts and latency percentiles; a non-zero exit is
    a failed gate. Walk the five hosted journeys in `tests/test_hosted_browser.py` by hand on
    the staging site before the first real subscriber. Record the smoke output in the launch
    note — that is the QA/stress evidence for promotion.

## 9. Known gaps

The following are tracked as remaining work and are not handled by the procedures above:

- Signed platform installers (Windows MSI / macOS PKG), packaged Python runtime, and automatic
  updates.
- SSO/SAML/OIDC, MFA, role-based access control beyond `admin`/`subscriber`, and per-user audit
  trails (hosted mode has accounts and sessions; see `docs/security-model.md` §8).
- Multi-process / multi-node scaling (hosted mode runs one uvicorn worker with SQLite).
- Windows and Linux test matrix in CI (Windows CI is temporarily disabled; Linux runs only lint).
- Automated accessibility conformance tests and a VPAT/WCAG statement.
- Built-in TLS (TLS is terminated by Caddy or another reverse proxy; `docker-compose.yml`
  includes Caddy).
