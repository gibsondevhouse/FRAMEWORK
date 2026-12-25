# Campaign 003: Home Broadsheet Front Page & First-Run Welcome

## Metadata

- Milestone: M2 — Broadsheet Front Page & Editorial Newsroom
- Domain: frontend
- Lifecycle: implementation
- Status: merged (`e63c491`, follow-up `dev`)
- Owner: TBD
- Source revision: `HEAD`
- Target: `reader/frontend/src/views/home.ts`, `views/welcome.ts`, `data/home_content.ts`, `styles/05_home_overview_lib.css` *(Home & Welcome rules)*
- Branch or PR: `feat/c003-home-broadsheet-welcome`
- Depends on: `002`
- Line budget: 1,800–2,400 changed lines

## Description

Recompose Home (`#/`) into an asymmetric broadsheet front page (Lead Briefing across frameworks + Live Regulatory Wire + horizontal Federal Frameworks shelf + resume/work footprint) and bring First-Run Welcome (`views/welcome.ts`) into the same editorial system. Eliminates the carousel-with-dots + Pause button, the `0 0 0 0` "Start here" onboarding box, nested Workspaces cards (`Gate 4`), inaccurate folio framework counts, `opacity: 0` hidden-at-rest rules (`Gate 62`), and middle-dot/arrow template chains (`Gate 63`).

## Source evidence

- `frnt-nd-audit.md`:
  - Gate `4`: `home.ts:513` (`Workspaces` outer card -> `Untitled workspace` inner card; `Start here` card -> `0/0/0/0` inner box).
  - Gate `10a`, `15`, `34`, `39a`, `54`/`67`, `62`: `05_home_overview_lib.css:665,913,1183,1382,1386,1460,1655,1665` and 9 eyebrow hits.
  - Gate `63`: `·` and `→` template chains in `views/home.ts`.
  - Live defects: carousel + dot pagination + Pause button; four giant `0 0 0 0` counters; folio claiming `4 federal frameworks · U.S.C. · CFR · FR` with 0 CFR and omitted Constitution; inconsistent primary CTA fill across tabs.
- `design.md`: Composition per route — **Home `#/`**.

## Scope

- Recompose `views/home.ts` into the asymmetric broadsheet layout: ticker/Lead Briefing hero + Regulatory Wire band + horizontal Federal Frameworks shelf + work footprint, using 1px hairlines instead of nested cards.
- Remove the carousel + dot pagination + Pause button and the `0 0 0 0` onboarding box.
- Make the Home folio accurately reflect installed frameworks (including Constitution when installed, and omitting/zeroing uninstalled CFR).
- Clean `05_home_overview_lib.css` (Home & Welcome selectors) for Gates `7a/48`, `10a`, `15`, `39a`, `54/67`, `62`, and `34`.
- Update `views/welcome.ts` so first-run profile selection uses hairline editorial rows, consistent primary CTA styling, and accessible disabled states.

## Out of scope

- Library (`#/library*`) rules in `05_home_overview_lib.css` and `views/library*.ts` (Campaign `007`).
- Newsroom (`#/news`) (Campaign `004`).

## Target behavior

`#/` reads as a calm, authoritative regulatory broadsheet front page with accurate installed-framework status, zero nested cards, and zero hidden-at-rest or focus-ring violations.

## Effects

- Data and migration: None.
- Security and authorization: Preserves `AGENTS.md` #7 and #12 (no inline event handlers or `<style>` blocks).
- UI and interaction: All existing Home actions (framework navigation, resume, workspaces, library links, profile install) remain reachable and keyboard-accessible.
- Failure and recovery: Note `views/home.ts` is 2,615 LOC; if Stage 1 planning shows diff > 2,500 lines, split into `003` (CSS + Welcome) and `003b` (Home TS) before execution.

## Acceptance criteria

- [x] No carousel-with-dots, Pause button, or `0 0 0 0` onboarding box on `#/`.
- [x] Zero card-inside-card nesting (`Gate 4`) and zero `opacity: 0` without `.js`/`@starting-style` (`Gate 62`) in Home/Welcome.
- [x] Home folio accurately reflects installed frameworks including Constitution.
- [x] `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build` passes; fast pytest suite passes.

## Risks

- `05_home_overview_lib.css` is shared with Library (`007`); carefully scope edits to Home/Welcome selectors so Library stays functional until `007` lands.

## Rollback

Revert PR and rebuild `reader/static/dist/`.

## Definition of done

- [ ] Every acceptance criterion has evidence.
- [ ] No placeholder or stub is presented as complete behavior.
- [ ] No secrets or sensitive evidence are committed.

## Stages

Stages and parts (`phase-003-0001/`) will be detailed when Campaign `003` is promoted from `draft` to `ready`.
