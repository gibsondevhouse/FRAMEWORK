# Campaign Planning System

> Local Campaign / Stage / Part execution tree for the **FRAMEWORK** frontend redesign, separate from the historical archive in [`docs/plans/`](../docs/plans/) and aligned with Linear (`FRAMEWORK` / `P-DEV-2`).

## Locked References

- [`design.md`](../design.md) — Locked **Obsidian Editorial Newsroom** design system (tokens, surfaces, typography, composition, motion, accessibility).
- [`frnt-nd-audit.md`](../frnt-nd-audit.md) — Hallmark v2.0.0 & Modern News Media audit baseline (100 `FAIL`, 655 `REFLEX`, 23 `WARN`, route-by-route live defects).
- [`AGENTS.md`](../AGENTS.md) — Repository contracts, especially:
  - **Contract #1 (Build stamp):** Run `npm run build` in `reader/frontend/` and commit `reader/static/dist/` whenever frontend sources change.
  - **Contract #2 (Goldens & baselines):** Re-record snapshots/baselines only for intended changes.
  - **Contract #7 (Frontend rules):** `state.x`, `escapeHtml`/`safeHttpUrl`, `icon()`, delegated listeners, `01_tokens.css`, `createPopover`, `@container`, `state.routeSeq` + `state.routeAbort.signal`.
  - **Contract #9 (Reader invariants):** No collapsible sections, inline TOC box, or per-paragraph ticks in the reader; no breadcrumb in the main panel; no prev/next cards at the bottom or in the sidebar (stepping lives in `#view-head`); no "Getting around" tips box on Title start; no badges/chips/per-row tags in Contents sidebar; rail hover never scrolls; `statPill` is for sync state only; the "three ways to read" (clause by clause, full section, full part) stay.
  - **Contract #12 (CSP):** No `'unsafe-inline'`/`'unsafe-eval'`, no external code/styles/fonts, no inline event handlers or `<style>` blocks in frontend markup.

## Hierarchy and Sizing Rules

| Unit | Maps to | Sizing & Rule |
| --- | --- | --- |
| **Milestone** | Goal / release slice | A general "working toward" outcome (`M1`..`M5`) that bounds scope across campaigns and prevents scope creep. |
| **Campaign** | One PR | Independently reviewable and mergeable. Belongs to one active Milestone. Target **1,000–2,500 changed lines** (code + tests). Split larger work into dependent campaigns. |
| **Stage** | One push | A coherent state with its own validation pass. Up to ~3 substantial commits, **≤ 1,500 changed lines**. |
| **Part** | One commit | Single objective, small explainable diff, and its own verification command/check. |

Naming convention: `NNN-plan.md` is the campaign file, `phase-NNN-MMMM/` is a stage folder, `phase-PPP.md` is the stage file (`PPP` = 3-digit stage number), and `NNN-MMMM-parts.md` is the parts register. IDs are permanent and never reused.

## Status Values and Review Gates

Every campaign, stage, and part has exactly one status:
`draft` · `ready` · `active` · `blocked` · `push-ready` · `pr-ready` · `merged` · `cancelled`

Lifecycle metadata on a campaign is separate:
`discovery` · `baseline` · `architecture` · `implementation` · `validation` · `migration` · `release`

- **Campaign is `ready`** when: scope is bounded; source behavior/unknowns are explicit; data, UI, security, and failure effects are considered; PR boundary is clear; verification commands are named; stage/part line budgets sum cleanly to the campaign line budget.
- **Stage is `push-ready`** when: targeted tests, formatting, and lint pass; diff is coherent; baseline failures are separated from new ones.
- **Campaign is `pr-ready`** when: all acceptance criteria have recorded evidence; no stub/placeholder is presented as complete; no secrets are committed.

## Bottom-Up Completion Order

1. **Part:** set `Status: merged` (or `active`/`pr-ready`) in `NNN-MMMM-parts.md`, then tick `- [x]` in `phase-PPP.md`.
2. **Stage:** after the push and validation pass, update `phase-PPP.md` status and tick `- [x]` in `NNN-plan.md`.
3. **Campaign:** after PR merge, mark `Status: merged` in `NNN-plan.md` and move `active/NNN-<slug>/` to `merged/NNN-<slug>/`.
4. **Dashboard:** move the entry to **Done** in `plan-index.md` (pointing the link to `merged/...`) and clear its lane row.
5. **Register:** update State and the link in `001-index.md`.

## Parallel Campaigns

Two campaigns may run concurrently in separate lanes in `plan-index.md` only if **both** hold:
- Neither depends on unfinished work in the other.
- The files/modules they touch do not overlap.
