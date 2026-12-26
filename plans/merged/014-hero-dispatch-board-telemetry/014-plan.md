# Campaign 014: Home Hero Dispatch Board & Live Telemetry Cluster

## Metadata

- Milestone: M7 — Home Hero · Linear × Split-Flap Dispatch Board
- Domain: frontend
- Lifecycle: discovery
- Status: merged (`dev`)
- Owner: TBD
- Source revision: `HEAD`
- Target: `reader/frontend/src/components/home_hero.ts` *(new)*, `reader/frontend/src/views/home.ts`, `reader/frontend/src/styles/05_home_overview_lib.css` *(hero rules only)*, `reader/frontend/src/styles/05b_split_flap.css`, `reader/frontend/tests/unit.test.ts`, `reader/static/dist/`
- Branch or PR: `feat/c014-hero-dispatch-board-telemetry`
- Depends on: `013`
- Line budget: 1,450 changed lines (750 + 700)

## Description

Extract `.hm-ticker-hero` out of the ~2,870-line `views/home.ts` into a focused `components/home_hero.ts` module and elevate **only the Home hero** into a Linear × Split-Flap Dispatch Board: numbered hairline index tabs (`01`–`05`), `--serif` editorial headline, mechanical status stamp, live offline D.C. (ET) Register clock & 8:45 AM drop plate, split-flap hero counter, 14-day inline SVG micro-histogram from real local counts, and keyboard-first footer keycaps.

## Source evidence

- `reader/frontend/src/views/home.ts` — current `.hm-ticker-hero` (`tickerHeroHtml`, `syncTickerTabState`, `transitionTickerSlide`, `restartTickerTimer`) inside a ~2,870-line view file.
- `reader/frontend/src/styles/05_home_overview_lib.css` — `.hm-updates.hm-ticker-hero`, `.hm-tk-rail`, `.hm-tk-stage`, `.hm-tk-slide-stats`.
- `design.md` — Home `#/` composition: asymmetric broadsheet, `--serif` display headline, 1px hairlines, no carousel-with-dots, no ~280px void when Ask Claude opens at 1280×800.

## Scope

### Stage 1 — Extract `components/home_hero.ts` & numbered hairline index rail (`750` lines)
- Extract `.hm-ticker-hero` rendering, tab switching, and timer lifecycle from `views/home.ts` into `reader/frontend/src/components/home_hero.ts` *(new)*.
- Replace the `.hm-tk-dots` dot carousel and default 7.5s auto-rotation with **numbered mechanical index tabs (`01`–`05`)** on a 1px hairline rail with OKLCH authority hues (`Desk`, `U.S.C.`, `CFR`, `FR`, `Pulse`). Keep an optional, off-by-default **"Live cycle"** toggle for demos.
- Left column: switch `.hm-tk-slide-headline` to editorial `--serif` (28–32px, `-0.02em`), add a compact 1-row split-flap status stamp (`CURRENT` / `STALE` / `CLOSING`), clean hairline briefing rows, and primary/secondary actions.
- Leave every non-hero band in `views/home.ts` completely untouched.

### Stage 2 — Right-column Mechanical Instrument Cluster & footer keycaps (`700` lines)
- Replace the plain `<dl class="hm-tk-slide-stats">` right column with a restrained, real-data **Mechanical Instrument Cluster**:
  - **Split-Flap Hero Counter** (4–6 cells) displaying the active framework's primary real figure (e.g., offline sections indexed, installed titles, FR filings, Pulse items); only changed digits flip in a staggered wave on tab switch.
  - **D.C. Register Clock & 8:45 AM Drop Plate** powered by `registerScheduleState()` from `core/split_flap_model.ts` (live ET time, `NEXT DROP 05H 37M` or `DESK OPEN`, zero network calls).
  - **14-Day Activity Micro-Histogram**: pure inline SVG bar strip (no chart library, no fake numbers) computed from local FR/deadline dates available in the Home payload.
- Upgrade `.hm-tk-base` footer strip with Linear-style keycap hints (`← →` flip board, `[` `]` step, `G D` calendar, `/` search) alongside sync state and `Resume § …`.
- Rebuild `reader/static/dist/` (`npm run build`) and add unit tests for the histogram binning helper.

## Out of scope

- Non-hero Home bands (`resumeCardHtml`, `workspacesCardHtml`, `deadlinesCardHtml`, `#hm-news`).
- Hardening/stress tests, Playwright E2E, and visual baseline re-recording (`Campaign 015`).
- New backend endpoints or SQLite migrations.

## Target behavior

The Home hero reads as an unmistakably crafted, Linear-meets-Solari regulatory dispatch board — crisp serif headlines, calm hairline architecture, mechanical split-flap telemetry driven strictly by local data, zero dot-carousel fatigue, and zero edits outside `.hm-ticker-hero`.

## Effects

- Data and migration: None (reads existing Home/Library/News/Calendar client snapshots).
- Security and authorization: Pure client-side rendering via `escapeHtml`, delegated listeners, and inline SVG; zero external requests (`AGENTS.md` #7/#12).
- UI and interaction: Replaces dot carousel with `01`–`05` index tabs and off-by-default "Live cycle" toggle; updates only `.hm-ticker-hero`.
- Failure and recovery: Cleanly degrades when zero CFR titles are installed or when News/FR cache is empty (shows `0` / `—` and honest empty-state bars, never fake numbers).

## Acceptance criteria

- [x] `.hm-ticker-hero` lives in `components/home_hero.ts` (`views/home.ts` reduced 2,772 → 2,145 lines) with zero edits to non-hero Home bands.
- [x] Dot carousel (`.hm-tk-dots`) is removed (was already de-carouselled in `003`); `01`–`05` index tabs + opt-in "Live cycle" toggle work cleanly.
- [x] Hero headline uses `--serif` (from `003`); right column renders Split-Flap Counter, offline D.C. ET clock/drop plate, and real-data 14-day SVG histogram.
- [x] Footer strip shows subtle keycap hints alongside sync state and `Resume § …`.
- [x] `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build`, `test_build_stamp.py`, and `make check` pass. *(53/53 unit tests; 60/61 browser tests with only the intended overview hero drift, re-recorded; milestone2 Home suite green.)*

## Risks

- Live 1-minute ET clock tick must pause when the user leaves `#/` (`destroyHomeHero()`) so background routes never leak intervals.

## Rollback

Revert PR and rebuild `reader/static/dist/`.

## Definition of done

- [ ] Every acceptance criterion has recorded evidence.
- [ ] No placeholder or stub is presented as complete behavior.
- [ ] No secrets or sensitive evidence are committed.

## Stages

Stages and parts (`phase-014-0001/`) will be detailed when Campaign `014` is promoted from `draft` to `ready`.
