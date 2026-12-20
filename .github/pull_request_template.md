## What changed

<!-- A sentence or two on the change, plus the Linear item if there is one (FRAMEWORK / P-DEV-2). -->

## Checklist

- [ ] `make check` passes locally (ruff, mypy, `tsc --noEmit`, oxlint, non-browser tests)
- [ ] Frontend sources changed → `make build` ran and `reader/static/dist/` + `build-stamp.json` are committed
- [ ] Goldens / visual baselines updated only for an intended change (`UPDATE_SNAPSHOTS=1` / `UPDATE_BASELINES=1`)
- [ ] Schema or migration changed → `python -m app.schema_doc` ran and `reader/DATA_DICTIONARY.md` is committed
- [ ] Docs updated where behaviour changed (`CLAUDE.md`, `README.md`, `reader/README.md`, `reader/API.md`, `docs/bugs,quirks/README.md`)
- [ ] New bundled third-party code licenses checked and listed in `THIRD_PARTY_NOTICES.md`
- [ ] No secrets, tokens, `.env` files or `reader/data/` artifacts in the diff
- [ ] Linear item updated (status, notes, follow-ups)
