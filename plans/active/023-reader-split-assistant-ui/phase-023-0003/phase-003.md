# Stage 003: Assistant Side Chat (`#chat`) Appearance & Verification

- Campaign: [023](../023-plan.md)
- Linear issue: `DEV-167` (`[RDR-1]`)
- Status: complete
- Depends on: Stage 002
- Line budget: 550 changed lines (200 + 210 + 140)

## Description

Redesign the visual appearance of the right-hand Assistant side chat (`#chat`) as a calm Obsidian inset pane matching the reader and split pane: header chrome, message & Markdown typography, tool-activity pills, result cards, empty/setup states, context strip, and composer — without changing backend runtime, context budgeting, or controller logic (reserved for Campaign `024`).

## Entry state

- Primary reader and `#split-pane` match visually (Stages 001–002).

## Exit state

- `#chat` looks native alongside `#main-stage` and `#split-pane` with clean spacing, zero border clutter, polished typography, passing E2E tests, and host-verified screenshots.

## Target files and modules

- `reader/frontend/index.html`
- `reader/frontend/src/styles/03_layout.css`, `08_chat.css`, `16_cards.css`, `17_external_web.css`
- `reader/frontend/src/components/chat.ts`, `result_cards.ts`

## Contracts preserved

- `AGENTS.md` #1 (build stamp), #7 (frontend rules), #12 (CSP).

## Validation

- `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build`
- `cd reader && ../.venv/bin/ruff check app tests && ../.venv/bin/mypy app && ../.venv/bin/python -m pytest tests/test_build_stamp.py -q`
- Playwright E2E + live visual review of reader + `#split-pane` + `#chat` at 1280px–1600px+ and 390px mobile.
