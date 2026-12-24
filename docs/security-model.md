# Security model and data flows

This document describes what FRAMEWORK trusts, what it protects, and exactly what data leaves the
machine. It is the reference for security reviews; report vulnerabilities as described in
`SECURITY.md`.

## 1. Deployment model

FRAMEWORK is a **single-user local web application**: one person runs `uvicorn` on their own
computer and opens the UI in a browser on that computer. There is no user account database, no
multi-tenant isolation and no login. The server is expected to bind loopback
(`--host 127.0.0.1`, as documented and used by the launcher).

Enterprise-wide hosted deployment is explicitly **out of scope for this trust model**; see §8.

## 2. Inbound protections (`reader/app/security.py`)

- **Local trust boundary (`LocalTrustMiddleware`, outermost).**
  - A request whose `Host` is not a loopback name (`localhost`, `127.0.0.1`, `[::1]`) or listed
    in `SERVER_ALLOWED_HOSTS` is answered `400`.
  - Any state-changing method (`POST`, `PUT`, `PATCH`, `DELETE`) and every `/api/` request whose
    `Origin` / `Sec-Fetch-Site` shows another web origin is answered `403` (each signal is
    enforced independently when present, so a cross-scheme `Origin` cannot hide a `cross-site`
    fetch). No CORS headers are ever sent. Clients that send neither header (scripts, CLI, tests)
    pass — this blocks a web page from driving the API through the user's browser, not a login.
- **Access token.** A request is *local* only when all three hold: loopback `Host`, loopback peer
  address, and no proxy forwarding header. Anything else must carry the access token
  (`Authorization: Bearer <token>` or HTTP Basic with the token as the password) or gets `401`.
  The token is generated on demand at `<data dir>/access-token` (owner-only permissions);
  `python -m app.security` prints it, `--rotate` replaces it. A same-machine reverse proxy must
  add `X-Forwarded-For` (or another forwarding header) so its visitors are treated as remote, or
  the owner sets `SERVER_REQUIRE_TOKEN=1`, which requires the token for every request.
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

- API keys (`ANTHROPIC_API_KEY`, `DOL_API_KEY`, `GOVINFO_API_KEY`) live in `reader/.env`, which
  is gitignored. The settings endpoint writes the file with `0600` permissions and a
  temporary-file swap where the OS supports it.
- The access token lives in `<data dir>/access-token`, created owner-only. It is never accepted
  in a URL and never logged.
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

All other functionality works without `ANTHROPIC_API_KEY`; the chat routes return `400` with a
setup message when no key is configured. Federal sources are public-domain U.S. Government data;
no user data is uploaded to them beyond the query identifiers above.

### Local data

- Downloaded corpora, news items, enforcement data and the sources selection are stored in
  SQLite under `<data dir>` (default `reader/data/`).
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
| Lost or stolen laptop | OS full-disk encryption recommended; data and `.env` are not app-encrypted |

Residual risks / explicit non-goals: the browser is trusted; a local user with access to
`reader/.env` or `<data dir>/access-token` can read those credentials; the app has no login or
per-user authorization; a reverse proxy misconfiguration that omits forwarding headers can make
remote visitors look local unless `SERVER_REQUIRE_TOKEN=1` is set; no third-party penetration
test has been performed yet.

## 8. Not provided (hosted / multi-user use)

There is no user database, SSO/SAML/OIDC, role-based access control, per-user audit log,
server-side workspace storage or built-in TLS. Running one shared instance for a team is not
supported by this security model; it would require those controls plus a dedicated review.

## 9. Reporting

See `SECURITY.md`. Include the version/build from `/healthz`, reproduction steps and impact, and
never real API keys, tokens or downloaded data.
