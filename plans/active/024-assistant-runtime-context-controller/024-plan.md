# Campaign 024: Assistant Runtime Hardening, Multi-Framework Context & Controller

## Metadata

- Milestone: M11 — Reader, Side-by-Side & Assistant Workstation
- Linear issue: `DEV-168` (`[RDR-2]`)
- Domain: full-stack
- Lifecycle: architecture
- Status: draft
- Owner: TBD
- Source revision: TBD (cut from `main` after Campaign `023` / `DEV-167` merges)
- Target: `reader/app/chat.py`, `reader/app/chats_store.py`, `reader/app/routers/chat.py`, `reader/app/routers/assistant.py`, `reader/frontend/src/core/chat_stream.ts`, `reader/frontend/src/core/assistant_context.ts`, `reader/frontend/src/core/chat_context.ts`, `reader/frontend/src/components/chat.ts`, `reader/frontend/src/components/model_modal.ts`, `reader/frontend/src/views/chat_home.ts`, `reader/tests/`
- Branch or PR: `feat/assistant-runtime-context-controller`
- Depends on: `023` (`DEV-167`)
- Line budget: 1,800 changed lines (650 + 600 + 550)

## Description

Immediately following Campaign `023`'s visual workstation pass, harden the Assistant's runtime and SSE streaming loop across Ollama Cloud and OpenRouter, upgrade active-document context management to cover all four federal frameworks plus the active `#split-pane` provision, and unify controller synchronization across `#chat-controller`, `#/chat`, and `#/settings`.

## Source evidence

- `reader/app/chat.py`, `reader/app/chats_store.py`, `reader/app/routers/chat.py`, `reader/app/routers/assistant.py`
- `reader/frontend/src/core/chat_stream.ts`, `assistant_context.ts`, `chat_context.ts`
- `reader/frontend/src/components/chat.ts`, `model_modal.ts`, `views/chat_home.ts`
- Contracts: `AGENTS.md` #1 (build stamp), #2 (goldens/SSE snapshot), #4 (hermetic tests), #5 (SQLite migrations), #10 (`LOG_SECRET_KEYS`), #12 (CSP), #15 (hosted BYOK + metering).

## Scope

### Stage 001 — Multi-Provider Tool-Loop & SSE Runtime Hardening (650 lines)
- Timeout, retry, and pre-stream auto-fallback hardening across Ollama Cloud and OpenRouter.
- Clean SSE stream cancellation and partial-turn persistence without corrupting `chats.sqlite3`.
- Malformed tool-argument guards, token-cap / rate-limit handling, and zero-leak error surfacing (`config.LOG_SECRET_KEYS` preserved).

### Stage 002 — Multi-Framework & `#split-pane` Context Engine (600 lines)
- Active-document context injection across Constitution, U.S. Code, Public Laws, and CFR — plus the active `#split-pane` provision when open side-by-side.
- Deterministic token budgeting against the selected model's `context_window`.
- Citation-preserving turn compaction and workspace pin scoping (private notes excluded).

### Stage 003 — Unified Assistant Controller, Telemetry & Tests (550 lines)
- End-to-end state synchronization across `#chat-controller`, `#/chat`, and `#/settings`.
- Per-thread vs default depth/model controls (`Brief` / `Balanced` / `Thorough`), provider priority & fallback telemetry, and live context-meter inspection/compaction actions.
- Hermetic backend + frontend unit tests covering fallback, malformed args, cancellation, partial persistence, multi-framework/split context budgeting, and citation preservation.

## Out of scope

- Appearance/layout redesign already shipped in Campaign `023` (`DEV-167`).
- Notifications dispatch and Discord/Telegram/Linear BYOK integrations (`M10`).
- Perplexity web research inside the chat tool loop (stays strictly opt-in outside chat per `AGENTS.md` #8).

## Target behavior

Long multi-turn legal research sessions stay fast, reliable, and citation-accurate across providers — knowing both the primary reader document and any side-by-side provision, gracefully surviving errors or cancellation, and exposing one coherent set of controls across every chat surface.

## Effects

- **Data and migration:** Only if a thread-level controller override requires a numbered migration in `app/migrate.py` + `app/schema_doc.py` (prefer existing `chats.sqlite3` v2 columns first).
- **Security and authorization:** Preserves `LOG_SECRET_KEYS`, hosted BYOK encryption/metering, CSRF checks, and CSP.
- **Expected goldens / baselines to move:** `tests/snapshots/` only if SSE events intentionally gain structured fallback/compaction metadata; `reader/static/dist/*`.

## Acceptance criteria

- [ ] Tool-loop timeouts, malformed arguments, rate limits, and mid-stream cancels recover cleanly with zero secret leaks and intact `chats.sqlite3` threads.
- [ ] Primary reader + `#split-pane` context injects across Constitution, U.S.C., Public Laws, and CFR within `context_window` budgets.
- [ ] Compaction preserves legal citations and recent turns deterministically.
- [ ] Controller settings stay synchronized across `#chat-controller`, `#/chat`, and `#/settings`.
- [ ] `npx tsc --noEmit && npm run lint && npm test && npm run build`, `ruff check app tests && mypy app`, fast pytest, and Playwright E2E pass.
