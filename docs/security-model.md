# Security model and data flows

This document describes what FRAMEWORK trusts, what it protects, and exactly what data leaves the
machine. It is the reference for security reviews; report vulnerabilities as described in
`SECURITY.md`.

## 1. Deployment model

FRAMEWORK has two deployment modes:

- **Local single-user (default).** One person runs `uvicorn` on their own computer and opens the UI in a
  browser on that computer. Bind loopback (`--host 127.0.0.1`, as documented and used by the launcher).
  There is no user account database and no login; the local trust boundary (§2) is the guard.
- **Hosted subscribers (`FRAMEWORK_HOSTED=1`).** One shared server (the included `Dockerfile` +
  `docker-compose.yml` + Caddy for TLS) serves many subscriber accounts. Accounts, sessions, email
  verification, password reset, optional Stripe subscriptions and a per-account monthly assistant cap
  live in `data/accounts.sqlite3` (`app/accounts.py`); the per-account logic is enforced by
  `HostedAuthMiddleware` (`app/hosted.py`) and `app/routers/{auth,billing,admin}.py`. Federal corpora,
  the newsroom and source settings are shared and readable by every entitled subscriber; only
  administrators can download/update/remove corpora, change source selection or use the env editor.
  Workspaces are per account, and assistant usage is metered per account. The hosted trust model still
  requires the Host and same-origin checks below, and a TLS-terminating reverse proxy in front.

Both modes never trust a browser for authorization: the server derives the account from its own
session store and its own database on every request.

## 2. Inbound protections (`reader/app/security.py`, `reader/app/hosted.py`)

- **Local trust boundary (`LocalTrustMiddleware`, outermost).**
  - A request whose `Host` is not a loopback name (`localhost`, `127.0.0.1`, `[::1]`) or listed
    in `SERVER_ALLOWED_HOSTS` (hosted mode also allows the host of `PUBLIC_BASE_URL`) is answered `400`.
  - Any state-changing method (`POST`, `PUT`, `PATCH`, `DELETE`) and every `/api/` request whose
    `Origin` / `Sec-Fetch-Site` shows another web origin is answered `403` (each signal is
    enforced independently when present, so a cross-scheme `Origin` cannot hide a `cross-site`
    fetch). No CORS headers are ever sent. Clients that send neither header (scripts, CLI, tests)
    pass — this blocks a web page from driving the API through the user's browser, not a login.
- **Access token (local mode only).** A request is *local* only when all three hold: loopback `Host`, loopback peer
  address, and no proxy forwarding header. Anything else must carry the access token
  (`Authorization: Bearer <token>` or HTTP Basic with the token as the password) or gets `401`.
  The token is generated on demand at `<data dir>/access-token` (owner-only permissions);
  `python -m app.security` prints it, `--rotate` replaces it. A same-machine reverse proxy must
  add `X-Forwarded-For` (or another forwarding header) so its visitors are treated as remote, or
  the owner sets `SERVER_REQUIRE_TOKEN=1`, which requires the token for every request. In hosted
  mode the single access token is not used: accounts and sessions below replace it.
- **Hosted accounts (`HostedAuthMiddleware`, inside the security headers).** With
  `FRAMEWORK_HOSTED=1`, every `/api/` request except `/api/auth/session|signup|login|logout|verify|
  request-reset|reset` and the Stripe webhook needs the `fw_session` cookie: a 256-bit random token
  stored only as SHA-256 in `sessions`, `HttpOnly`, `SameSite=Lax`, `Secure` when `PUBLIC_BASE_URL` is
  https, valid for `HOSTED_SESSION_DAYS` (30 by default). Unsafe API calls must also carry the
  session's CSRF token in `X-CSRF-Token` (`403 Invalid CSRF token`), a second layer on top of the
  origin check and SameSite cookie. Passwords are scrypt-hashed (`hashlib.scrypt`, per-user salt);
  verification and reset tokens are single-use, expiring and stored hashed; invite codes are stored
  hashed and shown once. Sign-in and signup are throttled in memory (10 failed sign-ins per email+IP
  per 15 minutes, 20 signups per IP per hour, 5 reset requests per email+IP per hour). An account that
  is unverified (`verify_email`), lacks an active/trialing subscription with no comp access or trial
  (`subscription_required`), or is disabled (`account_disabled`) gets `402` with that `code` outside
  the auth, billing and account routes. `GET /api/settings/env`, `/api/integrity`, `/api/admin/*`, the
  interactive API docs and every unsafe `/api/` call other than the subscriber's own
  auth/billing/account/workspaces/chat calls and the FR document-body cache are administrator-only
  (`403`). The SPA shell, `/static/*` and `/healthz` are public; any other page redirects to `/`
  without a session. `/healthz` omits `data_dir`/`log_file` in hosted mode. Local mode is unchanged
  when `FRAMEWORK_HOSTED` is unset.
- **Billing webhooks.** Stripe posts to `POST /api/billing/webhook` without a cookie. The route
  verifies the `Stripe-Signature` HMAC-SHA256 (timestamp tolerance 300 s) before parsing, records
  event ids in `billing_events` for idempotency, and updates subscription status only from verified
  events. The browser redirect after Checkout is never trusted for entitlement.
- **Browser headers (`SecurityHeadersMiddleware`).** Every response carries a Content Security
  Policy (`default-src 'self'`, scripts/styles/fonts/connect same-origin, images additionally
  `data:` and `img.federalregister.gov`), `X-Content-Type-Options: nosniff`,
  `X-Frame-Options: DENY` and `Referrer-Policy: same-origin`. The one inline script in the built
  `index.html` is allowed by SHA-256 hash computed from the built file; the standalone U.S.C.
  page's single `<style>` block is allowed by hash too. No `'unsafe-inline'`/`'unsafe-eval'` for
  scripts, no third-party script/style/font loads. The browser test suites fail on any CSP
  violation.
- **Request ids.** `RequestLogMiddleware` assigns a 12-hex id per request (returned in
  `X-Request-ID`), logs unhandled exceptions with method, path and id, and re-raises so
  FastAPI's default 500 handling is unchanged.
- **Outbound URL safety.** Federal Register body links are restricted to allowed hosts;
  GovInfo/reginfo requests are restricted to an HTTPS host allowlist; the FR client rejects
  non-HTTPS or non-FR hosts. External links in rendered content pass through
  `escapeHtml`/`safeHttpUrl` in the frontend.

## 3. Secrets

- API keys (`ANTHROPIC_API_KEY`, `DOL_API_KEY`, `GOVINFO_API_KEY`) live in `reader/.env` in local mode,
  which is gitignored. The settings endpoint writes the file with `0600` permissions and a
  temporary-file swap where the OS supports it. In hosted mode configuration comes from the deployment
  environment (`hosted.env`, gitignored, mounted/injected by Compose); `POST /api/settings/env` answers `403`.
- The access token lives in `<data dir>/access-token`, created owner-only (local mode only). It is
  never accepted in a URL and never logged.
- Hosted accounts: passwords are scrypt hashes; session, verification, reset and invitation tokens are
  stored only as SHA-256 digests; the raw cookie token, one-time link token and invitation code exist
  only in the browser/email/operator's view and are never written to logs. `STRIPE_SECRET_KEY`,
  `STRIPE_WEBHOOK_SECRET` and `SMTP_PASSWORD` are redacted like the API keys.
- **Log redaction.** `reader/app/config.py` installs a log-record factory that removes key
  values (plain and URL-encoded) and `X-API-KEY=`/`api_key=` query values from every log record
  before any handler sees it. Tests cover the redaction across logging handlers.
- `.env` and the access token are excluded from backups (`python -m app.backup`), and `verify` /
  `restore` accept only the known store and tree file names (each with the database kind its name
  implies), so a crafted archive cannot write them or any other file. The secret
  scan in CI fails the build on provider-shaped tokens, secret assignments, private-key blocks
  or tracked secret files.
- Local files are plain text/SQLite at rest. Use full-disk encryption (FileVault, BitLocker, LUKS)
  and restrict file permissions; FRAMEWORK does not encrypt the data folder itself.

## 4. Data flows — what leaves the machine

FRAMEWORK has **no telemetry, analytics or crash reporting**. The only outbound traffic is:

| Destination | When | What is sent |
|---|---|---|
| `www.ecfr.gov` | Building/updating a CFR title | Title/part identifiers; request metadata; User-Agent |
| `uscode.house.gov` | Building/updating a U.S. Code title | Release-point and title identifiers |
| `www.govinfo.gov`, `govinfo.gov` | Building Constitution / Public Laws, optional FR cross-check | Package/date identifiers; `api.data.gov` key if set |
| `www.reginfo.gov`, `reginfo.gov` | Building the Unified Agenda | Edition/filter identifiers |
| `www.federalregister.gov` | Building/updating FR corpus, Newsroom feeds | Search filters/document numbers |
| `apiprod.dol.gov` | Only with `DOL_API_KEY` set (enforcement news/case enrichment) | Agency/dataset queries and the DOL key as `X-API-KEY` query parameter |
| `api.anthropic.com` | Only when the user invokes the Claude assistant with `ANTHROPIC_API_KEY` set | The assembled prompt: installed-corpus summary, open title/section context (up to 120,000 characters of a section or provision), the conversation messages and any tool results the model requests; requests include the user's questions. Anthropic's terms govern that processing. |
| `api.stripe.com` | Only in hosted mode when a subscriber opens Checkout or the Billing Portal, or an admin refunds via Stripe's site | Account id, email address, price id, trial days, return URLs, Stripe customer/subscription ids. No legal corpus data. |
| Configured SMTP host (`SMTP_HOST`) | Hosted mode only: signup verification, resend verification, password reset | Recipient email address and the message containing a single-use verification/reset link. Without `SMTP_HOST` no account email is sent. |

All other functionality works without `ANTHROPIC_API_KEY`; the chat routes return `400` with a
setup message when no key is configured. Federal sources are public-domain U.S. Government data;
no user data is uploaded to them beyond the query identifiers above. In hosted mode the operator's
`ANTHROPIC_API_KEY` is shared by subscriber accounts and usage is metered against a monthly cap
(`HOSTED_MONTHLY_TOKEN_CAP`).

### Local data

- Downloaded corpora, news items, enforcement data and the sources selection are stored in
  SQLite under `<data dir>` (default `reader/data/`).
- Hosted mode adds `accounts.sqlite3` (accounts, password hashes, hashed sessions/tokens, invites,
  monthly assistant usage, processed Stripe webhook ids). Workspaces (`workspaces.sqlite3`) are
  owned per account; local mode keeps owner `local`.
- Workspaces, reading history and UI preferences live in the **browser's `localStorage`** on the
  user's computer; they are exportable/importable as JSON from the UI and never leave the device
  unless the user exports them.
- The optional assistant stores chat state in browser memory/session only (no server-side chat
  history database).

## 5. Supply chain and build integrity

- Python dependencies are hash-locked (`reader/requirements*.txt`, compiled from the `.in` files
  with `uv pip compile --universal --generate-hashes`); installs use `--require-hashes` in CI and
  are documented for users.
- Frontend dependencies are exact-pinned (`reader/frontend/package.json` + lock); the committed
  bundle (`reader/static/dist/app.js`) is verified against the locked `marked` and `DOMPurify`
  versions by tests, and `build-stamp.json` pins the source hash.
- GitHub Actions are pinned by commit SHA with version comments; workflows run with
  `permissions: contents: read`; `.github/dependabot.yml` opens weekly updates; `pip-audit` over
  every lock and `npm audit` run on push, PR and weekly; a CycloneDX SBOM is generated in CI.
- The repository ships `THIRD_PARTY_NOTICES.md` for bundled third-party code (fonts, marked,
  DOMPurify).

## 6. Data integrity

- Every SQLite store carries a schema version; migrations run in a transaction on a consistent
  copy, keep a pre-migration backup, require `PRAGMA quick_check` before commit, and refuse to
  downgrade a newer store.
- `python -m app.integrity` checks each store (`PRAGMA quick_check`, counts vs meta, provenance
  hashes) and cross-corpus consistency; `python -m app.backup verify` checks archive hashes and
  databases.

## 7. Threat model summary

| Threat | Mitigation |
|---|---|
| Another web page in the user's browser calls the local API | Origin/`Sec-Fetch-Site` check refuses `/api/` and state-changing requests; no CORS |
| DNS-rebinding / wrong-host access | `Host` allowlist (loopback + `SERVER_ALLOWED_HOSTS`) |
| Someone on the LAN opens a remote-facing instance | Non-local requests require the bearer token; loopback bind by default |
| Malicious content in downloaded federal documents executes in the UI | Strict CSP (hash-only inline script, no inline handlers), HTML sanitization (`DOMPurify`, FR HTML sanitizer), `escapeHtml` for text, outbound link scheme/host checks |
| API keys leak through logs | Log-record redaction of keys and key query parameters; tests cover it |
| Committed credentials | `.gitignore`, secret scan in CI, secret files excluded from backups |
| Dependency compromise | Hashed locks, exact pins, pinned Actions, Dependabot, audits, SBOM |
| Corrupt or interrupted writes | SQLite WAL + busy timeouts, atomic swaps for rebuilt titles, migrations with `quick_check` and backups, integrity checker, backup/verify/restore |
| One subscriber reads or edits another's workspaces | Workspace queries are scoped by the session account id; a workspace id owned by another account is never overwritten or tombstoned; responses only include the caller's rows |
| Cross-site request drives a signed-in subscriber's session | SameSite=Lax HTTP-only cookie, Origin/`Sec-Fetch-Site` check, per-session `X-CSRF-Token` on every unsafe API call |
| Password guessing / signup or reset flooding | scrypt hashes with dummy-hash timing on unknown emails; in-memory sliding-window throttles for sign-in, signup and reset |
| Subscriber bypasses subscription or verification gate | Entitlement is computed server-side per request from `accounts.entitlement`; only signature-verified Stripe webhooks change subscription state; browser redirects are ignored |
| Leaked verification/reset/ invite tokens | Random 256-bit tokens stored only as SHA-256, single-use, expiring; invitation codes shown once; raw values never logged |
| Forged Stripe webhook | HMAC-SHA256 `Stripe-Signature` verification with timestamp tolerance; event ids recorded for idempotency |
| Subscriber changes global corpora, settings or subscribers | Hosted middleware makes unsafe library/sources/news/fr build routes and `/api/admin/*`, settings env and integrity admin-only; UI hides the controls from non-administrators |
| Lost or stolen laptop | OS full-disk encryption recommended; data and `.env` are not app-encrypted |

Residual risks / explicit non-goals: the browser is trusted; a local user with access to
`reader/.env` or `<data dir>/access-token` can read those credentials; local mode has no login or
per-user authorization; a reverse proxy misconfiguration that omits forwarding headers can make
remote visitors look local unless `SERVER_REQUIRE_TOKEN=1` is set; hosted mode runs as one process
(SQLite and the in-process queues) with no horizontal scaling; hosted data is not encrypted at
rest beyond host/disk encryption; no third-party penetration test has been performed yet.

## 8. Not provided (SSO, enterprise controls)

Hosted mode provides accounts, sessions, admin/subscriber roles and per-account data, but not
enterprise identity or compliance features:

- no SSO/SAML/OIDC, no passwordless login and no MFA;
- no role-based access control beyond `admin` and `subscriber`, and no per-user audit log;
- no built-in TLS (terminate TLS in Caddy or another reverse proxy as `docker-compose.yml` does);
- no multi-process or multi-node deployment (run one uvicorn worker);
- no app-level encryption of the data folder and no tenant-level backup/export API (the operator
  backup covers the whole data folder; subscribers can delete their account and workspaces).

## 9. Reporting

See `SECURITY.md`. Include the version/build from `/healthz`, reproduction steps and impact, and
never real API keys, tokens or downloaded data.
