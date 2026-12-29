# Stage 001: Primary Reader Chrome & Navigation Ergonomics

- Campaign: [023](../023-plan.md)
- Linear issue: `DEV-167` (`[RDR-1]`)
- Status: complete
- Depends on: `DEV-166` (`76e13a8`)
- Line budget: 500 changed lines (200 + 180 + 120)

## Description

Unify the primary reader's sticky header stack (`#main-tabs` + `#view-head`), `.doc-actions` bar, `#rail` stepping ergonomics, and `#ask-float` text-selection popover across Constitution, U.S. Code, Public Laws, and CFR without altering any `AGENTS.md` #9 reader invariants.

## Entry state

- Four-framework readability overhauls and cross-framework `#main-tabs` are on `feat/reader-split-assistant-ui` (rebased onto `main` at `76e13a8`).

## Exit state

- Sticky offsets, heights, hairlines, and control alignment match cleanly across all four framework readers.

## Target files and modules

- `reader/frontend/src/styles/07_reader.css`
- `reader/frontend/src/components/view_head.ts`, `reader_tabs.ts`, `rail.ts`
- `reader/frontend/src/views/reader.ts`, `reader_constitution.ts`, `reader_usc.ts`, `reader_plaw.ts`

## Contracts preserved

- `AGENTS.md` #1 (build stamp), #7 (frontend rules), #9 (locked reader decisions), #12 (CSP).

## Validation

- `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build`
