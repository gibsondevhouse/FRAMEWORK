# Security policy

FRAMEWORK is a local-first application: the server runs on your own computer and talks to a
small set of sanctioned federal APIs (eCFR, OLRC, GovInfo, reginfo.gov, Federal Register, and
optionally DOL Open Data). The security model is documented in `reader/app/security.py` and
the conventions at the top of `reader/API.md`. In short:

- The server binds to loopback and answers only to loopback `Host` names unless
  `SERVER_ALLOWED_HOSTS` lists more.
- Cross-origin browser requests are refused on `/api/` and on every state-changing method;
  no CORS headers are sent.
- A request that is not made on the server's own computer must carry the access token kept in
  `<FRAMEWORK_DATA_DIR>/access-token` (`reader/data/access-token` by default; run
  `python -m app.security` from `reader/` to display it).
- Responses carry a strict Content Security Policy; no third-party scripts, styles or fonts are
  loaded.
- API keys are redacted from every log record before any handler sees it.
- `reader/.env`, `<FRAMEWORK_DATA_DIR>/access-token` and the local SQLite files are private:
  never commit them, paste them into an issue, or include real keys in a report.

## Reporting a vulnerability

Please do not open a public issue for a security problem. Report it privately through GitHub's
**Report a vulnerability** form (the repository's **Security** tab → Advisories), or contact
the maintainer directly if you already have a private channel.

A useful report includes:

- what the problem is and what an attacker could do with it,
- steps to reproduce — ideally a short local script or `curl` command,
- the commit or build stamp (`GET /healthz` reports `build.sha256`) and your OS and Python
  version,
- any suggested fix, if you have one.

Do not include real API keys, access tokens, `.env` contents or downloaded data in a report.
This is a single-maintainer local project, so replies are best effort; a fix lands on `main`
and is noted in the commit history.

## Supported versions

Security fixes target the latest `main`. There are no maintained release branches — clone or
pull `main` to stay current.
