# Contributing

Thanks for taking an interest in FRAMEWORK. The project is currently maintained by one person;
small, focused pull requests and reproducible bug reports are welcome.

## Before you start

- Read [`AGENTS.md`](AGENTS.md) and [`CLAUDE.md`](CLAUDE.md). `AGENTS.md` lists the contracts a
  change must keep (build stamp, snapshots, migrations, security headers, lock rules);
  `CLAUDE.md` describes the architecture.
- Security problems go through [`SECURITY.md`](SECURITY.md), never a public issue.
- **Licensing and contributions:** FRAMEWORK is released under `AGPL-3.0-only`, and a commercial
  license is planned for enterprise use. To keep that dual-licensing option available, external
  code contributions will require a signed Contributor License Agreement (or copyright assignment)
  before they can be merged. That agreement is not in place yet, so please open an issue to
  discuss a change before sending code.

## Development setup

From the repository root (Python 3.12 and Node 20+ for frontend work):

```bash
make install      # .venv + reader/requirements-dev.txt + npm ci
make check        # ruff, mypy, tsc --noEmit, oxlint, fast tests (~15 s)
make test-all     # full pytest suite (browser suites run when Playwright's Chromium is installed)
make build        # rebuild reader/static/dist + build-stamp.json after frontend source edits
```

`make help` lists the other targets (`run`, `coverage`, `sbom`, …). Without `make`, the same
commands are documented in `AGENTS.md`.

## Pull request checklist

The pull request template repeats these; the short version:

- `make check` passes.
- Frontend sources changed → `make build` ran and `reader/static/dist/` + `build-stamp.json` are
  committed.
- Snapshot/visual-baseline updates are intentional (`UPDATE_SNAPSHOTS=1`,
  `UPDATE_BASELINES=1 REQUIRE_BROWSER=1`).
- Schema or migration changed → `python -m app.schema_doc` ran and `DATA_DICTIONARY.md` is
  committed.
- Behaviour changes are reflected in `CLAUDE.md`, the READMEs and `API.md`; new ingest quirks are
  logged in `docs/bugs,quirks/README.md`.
- No secrets, tokens, `.env` files or `reader/data/` artifacts are included; the secret scan in CI
  must pass.
- New bundled third-party code is AGPL-compatible and listed in `THIRD_PARTY_NOTICES.md`.
