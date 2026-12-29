# Campaign 023: Reader, Side-by-Side Reader & Assistant Side Chat Appearance

## Metadata

- Milestone: M11 — Reader, Side-by-Side & Assistant Workstation
- Linear issue: `DEV-167` (`[RDR-1]`)
- Domain: frontend
- Lifecycle: implementation
- Status: active
- Owner: TBD
- Source revision: `9d052b9` (`feat/reader-readability`, [PR #59](https://github.com/gibsondevhouse/FRAMEWORK/pull/59))
- Target: `reader/frontend/index.html`, `reader/frontend/src/styles/03_layout.css`, `reader/frontend/src/styles/07_reader.css`, `reader/frontend/src/styles/08_chat.css`, `reader/frontend/src/styles/16_cards.css`, `reader/frontend/src/styles/17_external_web.css`, `reader/frontend/src/components/view_head.ts`, `reader/frontend/src/components/rail.ts`, `reader/frontend/src/components/reader_tabs.ts`, `reader/frontend/src/components/split_pane.ts`, `reader/frontend/src/components/chat.ts`, `reader/frontend/src/components/result_cards.ts`, `reader/frontend/src/views/reader.ts`, `reader/frontend/src/views/reader_constitution.ts`, `reader/frontend/src/views/reader_usc.ts`, `reader/frontend/src/views/reader_plaw.ts`, `reader/static/dist/`
- Branch or PR: `feat/reader-split-assistant-ui`
- Depends on: `DEV-166` (PR #59)
- Line budget: 1,650 changed lines (500 + 600 + 550)

## Description

Bring FRAMEWORK's primary legal reader, side-by-side secondary reader (`#split-pane`), and right-hand Assistant side chat (`#chat`) into one calm, cohesive **Obsidian Editorial Newsroom** workstation (`design.md`). This campaign is strictly visual and ergonomic — runtime hardening, multi-framework context management, and controller synchronization immediately follow in Campaign `024` (`DEV-168`).

## Source evidence

- `reader/frontend/index.html` (`#main-stage`, `#main-tabs`, `#view-head`, `#split-pane`, `#chat`, `#ask-float`)
- `reader/frontend/src/styles/03_layout.css` (`.layout`, `.main-stage`, `.is-split`, `.is-split-wide`, `.chat`)
- `reader/frontend/src/styles/07_reader.css` (`.reader-tabs`, `.split-head`, `.split-tools`, `.split-body`, `.doc-actions`, `#rail`)
- `reader/frontend/src/styles/08_chat.css` (`.chat`, `.chat-head`, `.chat-messages`, `.msg-*`, `.tool-activity`, `.chat-context`, `.chat-controller`, `.chat-input`, `.md`)
- `reader/frontend/src/components/split_pane.ts`, `reader_tabs.ts`, `chat.ts`, `rail.ts`, `view_head.ts`, `result_cards.ts`
- Contracts: `AGENTS.md` #1 (build stamp), #7 (frontend rules), #9 (locked reader decisions), #12 (CSP).

## Scope

### Stage 001 — Primary Reader Chrome & Navigation Ergonomics (500 lines)
- Cohesive sticky header stack (`#main-tabs` + `#view-head`), unified `.doc-actions` bar spacing/typography across Constitution, U.S.C., Public Laws, and CFR.
- `#rail` clause/section stepping polish and `#ask-float` text-selection popover craft.
- Preserve every `AGENTS.md` #9 reader invariant (no collapsible primary sections, no inline TOC box, no per-paragraph ticks, no main-panel breadcrumbs, no bottom prev/next cards).

### Stage 002 — Side-by-Side Reader (`#split-pane` & `#split-tabs`) Editorial Parity (600 lines)
- Bring `#split-pane` to full visual parity with the primary reader: four-tier mastheads inside `.split-head` / `.split-body`, quiet `.split-tools` action bar, smooth pane transition/wide mode, and unified `#main-tabs` / `#split-tabs` chrome.
- Refine `@container` breakpoints and multi-pane proportions when Contents drawer + main reader + `#split-pane` + `#chat` coexist across 1280px–1600px+ and mobile widths.

### Stage 003 — Assistant Side Chat (`#chat`) Appearance & Verification (550 lines)
- Integrate `#chat` as a calm inset pane alongside `#main-stage` without competing outer border lines.
- Polish `.chat-head` (model picker trigger, quiet provider/BYOK badge, icon controls), editorial `.msg-user` / `.msg-assistant` / `.md` typography, streaming indicator, `.tool-activity` research trace pills, `.result-card` deep-link cards, `.chat-empty` prompt starters, `.setup-card`, `.chat-context` pill bar, and `.chat-input` composer.
- Rebuild `reader/static/dist/`, verify Playwright E2E, and inspect live screenshots across 1280px–1600px+ and mobile.

## Out of scope

- Assistant runtime/streaming hardening, tool-loop retries, cancellation, and error recovery (`024` / `DEV-168`).
- Multi-framework and `#split-pane` context injection engine or compaction logic (`024` / `DEV-168`).
- Controller state synchronization across `#chat-controller`, `#/chat`, and `#/settings` (`024` / `DEV-168`).
- Notification dispatch or BYOK integrations (`M10`).

## Target behavior

Opening a provision, a side-by-side reference, and the Assistant panel side by side feels like one calm editorial publication desk: aligned headers, quiet hairline dividers, zero cramped chrome or overlapping borders, sharp serif/sans hierarchy, and responsive `@container` reflow.

## Effects

- **Data and migration:** None.
- **Security and authorization:** Pure frontend appearance; preserves `escapeHtml`, `safeHttpUrl`, delegated listeners, and CSP (zero `<style>` blocks, zero inline handlers, zero external URLs).
- **Expected goldens / baselines to move:** `reader/static/dist/*` (and any intentionally improved reader/split/chat screenshot baselines, reviewed visually before updating).

## Acceptance criteria

- [ ] Sticky `#main-tabs` + `#view-head` and `.doc-actions` align cleanly across Constitution, U.S.C., Public Laws, and CFR.
- [ ] `#split-pane` and `#split-tabs` match primary reader typography, spacing, and quiet toolbars across all four frameworks.
- [ ] `#chat` sits cleanly as an inset pane with polished header, messages, Markdown, tool activity, result cards, context strip, and composer.
- [ ] Multi-pane layouts (drawer + main + split + chat) reflow smoothly at 1280px–1600px+ and 390px mobile with zero horizontal overflow.
- [ ] `npx tsc --noEmit && npm run lint && npm test && npm run build`, `ruff check app tests && mypy app`, `pytest tests/test_build_stamp.py -q`, and Playwright E2E pass with zero CSP violations.
