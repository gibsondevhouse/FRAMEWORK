# Stage 002: Side-by-Side Reader (`#split-pane` & `#split-tabs`) Editorial Parity

- Campaign: [023](../023-plan.md)
- Linear issue: `DEV-167` (`[RDR-1]`)
- Status: complete
- Depends on: Stage 001
- Line budget: 600 changed lines (240 + 200 + 160)

## Description

Give `#split-pane` and `#split-tabs` full visual and typographic parity with the primary reader across all four federal frameworks, plus smooth pane divider/wide-mode ergonomics and multi-pane `@container` responsiveness when drawer, main, split, and chat are open together.

## Entry state

- `split_pane.ts` renders CFR, U.S.C., Constitution, and Public Laws, and Stage 001 aligns primary reader chrome.

## Exit state

- Opening any provision side-by-side renders the same calm masthead, measure, dividers, tab chrome, and quiet toolbars as the primary reader, with crisp `@container` breakpoints at 1280px–1600px+ and 390px mobile.

## Target files and modules

- `reader/frontend/src/components/split_pane.ts`
- `reader/frontend/src/styles/03_layout.css`, `07_reader.css`, `09_responsive.css`

## Contracts preserved

- `AGENTS.md` #1 (build stamp), #7 (frontend rules), #9 (locked reader decisions), #12 (CSP).

## Validation

- `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build`
- `cd reader && ../.venv/bin/python -m pytest tests/test_browser_parity.py -k "test_secondary_reader_and_ref_launch" -q`
