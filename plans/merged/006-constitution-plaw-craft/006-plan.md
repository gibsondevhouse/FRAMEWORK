# Campaign 006: Constitution & Public Law Text Integrity and Reader Craft

## Metadata

- Milestone: M3 — Publication-Grade Legal Readers
- Domain: frontend
- Lifecycle: implementation
- Status: merged (`dev`)
- Owner: TBD
- Source revision: `HEAD`
- Target: `reader/frontend/src/core/constitution_text.ts`, `views/reader_constitution.ts`, `views/reader_plaw.ts`, `reader/app/render/plaw_html.py`, `reader/app/render/uslm_html.py`, unit tests
- Branch or PR: `feat/c006-constitution-plaw-craft`
- Depends on: `005`
- Line budget: 1,000–1,400 changed lines

## Description

Fix the live text-parsing and rendering defects in the U.S. Constitution and Public Law readers so both deliver publication-grade legal reading. Specifically: fix `Art. I, § 2` clause splitting where Clauses 3–5 merge into Clause 2, style/clean raw GPO `* * * * * *` asterisks, fix the Public Law outline drawer badge (`U.S.C.` → `Pub. L.`), and fix USLM inline-tag mid-sentence line breaks and missing punctuation spacing (`Dec. 9, 2026[H.R. 5235]`).

## Source evidence

- `frnt-nd-audit.md`:
  - Constitution (`#/constitution/*`): `constitution_text.ts:139` (`(?=[A-Z“"])` fails on `3 [Representatives…`, swallowing Clauses 3–5 inside Clause 2); raw GPO `* * * * * *` asterisks render unstyled; sans-serif title/body.
  - Public Law (`#/law/119-160`): `reader_plaw.ts` outline drawer badge wrongly reads `U.S.C.` instead of `Pub. L.`; inline USLM tags break mid-sentence (`is amended / by / adding`); missing space in `Dec. 9, 2026[H.R. 5235]`.
- `design.md`: Composition per route — **Readers**.

## Scope

- Fix `splitClauses` in `core/constitution_text.ts` (including bracketed clause starts like `3 [Representatives…`) and add unit tests in `reader/frontend/tests/unit.test.ts`.
- Style or cleanly render GPO `* * * * * *` omission/supersession markers in `reader_constitution.ts` / `07_reader.css` and apply `--serif` reader hierarchy.
- Fix the Public Law outline drawer badge in `reader_plaw.ts` (or `corpora.ts` / `sidebar.ts`) from `U.S.C.` to `Pub. L.`.
- Fix USLM inline tag flattening in `reader/app/render/plaw_html.py` / `uslm_html.py` (or frontend `reader_plaw.ts`) so inline elements don't force block breaks mid-sentence and date/bill-number spacing (`Dec. 9, 2026 [H.R. 5235]`) is preserved, with Python unit test coverage.

## Out of scope

- CFR/U.S.C. reader layout and `07_reader.css` base refactor (Campaign `005`).
- Changing Constitution/Public Law API endpoints or SQLite schemas.

## Target behavior

`Art. I, § 2` renders Clauses 1–5 as distinct, citable `#cl{N}` units; GPO asterisks are typographically intentional; Public Law readers display `Pub. L.` badges and unbroken inline statutory text.

## Effects

- Data and migration: None (HTML/text rendering only; no DB schema changes).
- Security and authorization: Preserves `AGENTS.md` #6 deterministic anchors (`#cl{N}`) and #12 CSP.
- UI and interaction: Clause copy/cite buttons work accurately for Clauses 3–5.
- Failure and recovery: Covered by pure unit tests in both `reader/frontend/tests/` and `reader/tests/`.

## Acceptance criteria

- [x] `Art. I, § 2` Clauses 1–5 parse as 5 separate clauses in `constitution_text.ts` (unit-tested, including the real GPO text with bracketed clause 3 and asterisk markers).
- [x] Raw GPO `* * * * * *` asterisks are cleanly styled/handled in `reader_constitution.ts` (`markAsteriskElisions`, unit-tested).
- [x] Public Law outline drawer badge reads `Pub. L.` (not `U.S.C.`).
- [x] Public Law inline USLM text renders without mid-sentence breaks and with proper spacing before `[H.R. ...]`, covered by unit tests.
- [x] `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build` passes; fast pytest suite passes.

## Risks

- Changing `uslm_html.py` / `plaw_html.py` could affect U.S.C. or snapshot tests; run `test_api_snapshots.py` and USLM unit tests after backend render edits.

## Rollback

Revert PR and rebuild `reader/static/dist/`.

## Definition of done

- [ ] Every acceptance criterion has evidence.
- [ ] No placeholder or stub is presented as complete behavior.
- [ ] No secrets or sensitive evidence are committed.

## Stages

Stages and parts (`phase-006-0001/`) will be detailed when Campaign `006` is promoted from `draft` to `ready`.
