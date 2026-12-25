# Campaign 011: Upcoming Deadline Radar, Faceted Filters & Cross-App Integration

## Metadata

- Milestone: M6 — Calendar · Federal Deadlines & Regulatory Timeline
- Linear issues: `DEV-146` (`[CAL-3]`), `DEV-147` (`[CAL-4]`)
- Domain: full-stack
- Lifecycle: discovery
- Status: merged (`dev`)
- Owner: TBD
- Source revision: `HEAD`
- Target: `reader/app/calendar.py`, `reader/app/schemas.py`, `reader/app/routers/calendar.py`, `reader/tests/test_calendar.py`, `reader/tests/test_api_snapshots.py`, `reader/tests/snapshots/get_calendar_summary.json` *(new)*, `reader/tests/snapshots/route_inventory.json`, `reader/API.md`, `CLAUDE.md`, `README.md`, `reader/README.md`, `reader/frontend/index.html`, `reader/frontend/src/core/calendar_model.ts`, `reader/frontend/src/views/calendar.ts`, `reader/frontend/src/views/home.ts`, `reader/frontend/src/nav.ts`, `reader/frontend/src/state.ts`, `reader/frontend/src/styles/13_calendar.css`, `reader/frontend/tests/unit.test.ts`, `reader/tests/test_browser_parity.py`, `reader/tests/baselines/{darwin,linux,win32}/*.png`, `reader/static/dist/`
- Branch or PR: `feat/c011-calendar-radar-filters-integration`
- Depends on: `010`
- Line budget: 1,500 changed lines (800 + 700)

## Description

Turn `#/calendar` from a passive month grid into an active regulatory radar: an Upcoming Deadline Radar view, a faceted filter bar with "My Scope" presets, a URL-hash query contract, deep links into the FR preamble reader and CFR sections, a plain-text edition freshness note, a 7-day urgent count pill on the primary `Calendar` nav item, and a compact Home "Upcoming Deadlines" card.

## Source evidence

- Linear milestone `985fadce-787b-4129-9aea-2f43e3809f74` — `DEV-146` (`[CAL-3]`) and `DEV-147` (`[CAL-4]`).
- Routes that exist: `frDocumentHref(document_number)` (`#/news/fr/{doc}`), `cfrSectionHref(title, id)` and `cfrPartHref(title, part)` in `frontend/src/core/routes.ts`; `parseHash()` returns `{path, params}` (`router.ts:33`).
- `state.navLibData` holds `/api/library` rows including `installed.edition` (`state.ts:745`); `ensureNavLibrary()` (`panels/library_panel.ts`) populates it; `LibraryTitleRow` lives in `core/library_meta.ts`.
- Workspaces read-only model: pinned `sections` carry `tier`, `title`, `id` (`core/projects_store.ts`), loaded by `loadProjects()` (already imported in `nav.ts`).
- Sidebar pill pattern: `.ar-pill` elements inside the `Navigate` group (`#ar-projects-count`, `#ar-news-pill` in `index.html`); `applyNav` highlights `.ar-btn[data-target]` against `routeTarget()` (`nav.ts:182`).
- `AGENTS.md` #9 — no badges/chips/per-row tags in the **Contents** sidebar; the urgent pill belongs only on the top-level `Calendar` item in the primary `Navigate` sidebar, and freshness is plain text, never `statPill`.

## Verified official documentation & snippets

- **MDN `History.replaceState()`, `hashchange`, and `URLSearchParams`** ([History.replaceState](https://developer.mozilla.org/en-US/docs/Web/API/History/replaceState) · [hashchange event](https://developer.mozilla.org/en-US/docs/Web/API/Window/hashchange_event)) — `replaceState()` updates the current history entry without adding a new one and **does not** fire `hashchange`, preventing router re-entry loops while keeping the URL hash query as the single source of truth:
  ```ts
  export function writeCalendarHash(params: Record<string, string | undefined>): void {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v) qs.set(k, v);
    }
    const query = qs.toString();
    history.replaceState(null, "", query ? `#/calendar?${query}` : "#/calendar");
  }
  ```
- **MDN CSS Container Queries** ([CSS Container Queries](https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_containment/Container_queries)) — size containment via `container-type: inline-size` scopes layout breakpoints to the pane width instead of the viewport (`AGENTS.md` #7):
  ```css
  .cal-shell {
    container-type: inline-size;
  }

  @container (max-width: 720px) {
    .cal-layout {
      grid-template-columns: 1fr;
    }
  }
  ```

## Scope

### Stage 1 — Upcoming Deadline Radar, faceted filters & My Scope presets (`DEV-146` / `[CAL-3]`, 800 lines)
- Add a Month Grid / Upcoming Radar toggle (`view=month|radar`) to `#/calendar`.
- Radar groups `precision: "day"` events into *This Week* (0–7 days ahead), *Next 30 Days* (8–30) and *Next 90 Days* (31–90), relative to the server's `reference_date`, with countdown labels (`Closes in 3d`, `Effective in 18d`); past events are omitted. The radar fetch asks `GET /api/calendar?start=<reference_date>&end=<reference_date + 90 days>`.
- Add a faceted filter bar: event type (`comment_deadline`, `effective_date`, `scheduled_pi` on; `publication` off by default), agency, CFR title/part, doc type; facet counts computed client-side from the fetched window (no new API).
- Add **My Scope** presets:
  - *Installed Titles* — keep events with a `cfr_refs[].title` in `state.installedTitles`.
  - *My Workspaces* — keep events whose `cfr_refs` match a section pinned in a Workspace (same `title`, and matching `part`/`section`), read-only from `core/projects_store.ts`.
- Filter state lives in the URL hash query — the single source of truth: `date`, `view`, `types`, `agency`, `title`, `part`, `doctype`, `preset` — decoded with `parseHash().params` and written by `writeCalendarHash(params)` (`URLSearchParams` + `history.replaceState`, which does not fire `hashchange`, so the view re-renders itself); mirrored into a typed `state.calendar` object for rendering (no module-level `let`s).
- Every empty filtered state offers a one-click "Reset filters" control.

### Stage 2 — Cross-app integration (`DEV-147` / `[CAL-4]`, 700 lines)
- Day Detail and Radar items link to the FR preamble reader (`frDocumentHref(document_number)`) and to affected CFR sections (`cfrSectionHref`, or `cfrPartHref` when a ref has no section).
- Plain-text edition freshness note when an `effective_date` event for an installed CFR title is newer than that title's local `installed.edition` (rows from `state.navLibData` via `ensureNavLibrary()`); never `statPill`.
- Add `GET /api/calendar/summary` returning `{reference_date, closing_7d, closing_30d, upcoming[]}`: comment deadlines (`source: fr`) in `[reference_date, reference_date + 6 days]` and `+ 29 days`; `upcoming` is the next ≤ 3 comment deadlines within 30 days (`id`, `date`, `title`, `agency`, `document_number`, `citation`). One small payload serves both the nav pill and the Home card.
- Add a subtle count pill (`#ar-calendar-pill`, `.ar-pill`) on the top-level `Calendar` `Navigate` item showing `closing_7d` (hidden at 0), loaded once at boot and refreshed when the route changes to `/calendar`.
- Add a compact "Upcoming Deadlines" card on Home (`#/`, `views/home.ts`) rendering `upcoming` (max 3 rows, deep-linking `#/calendar?date=YYYY-MM-DD`), hidden when empty.
- Every commit touching `frontend/src/**` or `index.html` rebuilds and commits `reader/static/dist/`; the Home baseline is re-recorded, not refreshed silently.

## Out of scope

- **Workspace clipping of calendar filings** — Workspaces store only `sections`, section-scoped `clips` and `cases` (`app/workspaces_store.py`); adding a filing/deadline item kind is new schema, a migration and a merge-rule change, deferred to a future campaign.
- `.ics` export, the Unified Agenda / Public Laws sources and the source filter chips (`Campaign 012`).
- Direct Google Calendar / Microsoft Graph OAuth sync and SMTP digests.

## Target behavior

Compliance teams and researchers can triage deadlines in 7/30/90-day windows, narrow to installed titles or pinned Workspace sections, jump from any deadline into the FR preamble or affected CFR section, see an urgent count on the sidebar Calendar item, and reach the next deadlines from Home.

## Effects

- Data and migration: None (`workspaces.sqlite3` is never written; `fr.sqlite3` / `osha_news.sqlite3` read-only).
- Security and authorization: `GET /api/calendar/summary` is a safe read-only route like `/api/calendar`; no new write endpoints and no hosted CSRF surface added (no workspace writes).
- UI and interaction: filter/toggle controls on `#/calendar`, one count pill on the `Navigate` Calendar item only, one Home card; `AGENTS.md` #9 Contents-sidebar invariants untouched.
- Failure and recovery: summary failures hide the pill and the Home card instead of breaking the page; empty filter results offer "Reset filters".

## Acceptance criteria

- [x] Radar groups events into *This Week* / *Next 30 Days* / *Next 90 Days* with countdowns computed against the server `reference_date`, and drops past events.
- [x] Filters and *Installed Titles* / *My Workspaces* presets update results and facet counts deterministically; the hash query round-trips (`#/calendar?view=radar&types=comment_deadline&agency=osha`).
- [x] Preamble and CFR links resolve to `#/news/fr/{doc_number}` and `#/title/{t}/section/{s}`; the freshness note appears only when `effective_date > installed.edition` for an installed title.
- [x] `GET /api/calendar/summary` is snapshotted (`get_calendar_summary.json`) and listed in `route_inventory.json` and `reader/API.md`; the pill hides at 0 and shows `closing_7d`.
- [x] The Home card shows at most 3 `upcoming` rows linking to `#/calendar?date=YYYY-MM-DD`, hidden when empty.
- [x] `cd reader/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build` and `pytest tests/test_build_stamp.py` pass at every frontend commit; `darwin` and `linux` baselines re-recorded for Home (with a `win32` re-record note); `make check` passes. *(Gates green; the visual baseline re-record is deferred to M5/009 by plan.)*

## Risks

- `views/home.ts` is ~2.8k lines; keep the Home card small and isolated (one helper + one band) and render it from `state.calendarSummary` so no fetch logic lives in `home.ts`.
- Hash-query writes must use `history.replaceState` so month/radar switching does not flood history or re-trigger `hashchange` loops; `state.routeSeq` guards stale renders.
- The fifth `Navigate` item already exists after `010`; this campaign adds only a hidden pill, so no baseline drifts except Home when the card renders.

## Rollback

Revert the PR; `reader/static/dist/` is rebuilt and committed with the source revert.

## Definition of done

- [x] Every acceptance criterion has recorded evidence.
- [x] No placeholder or stub is presented as complete behavior.
- [x] No secrets or sensitive evidence are committed.

## Stages

- [x] [Stage 001: Upcoming Deadline Radar, Faceted Filters & My Scope Presets](phase-011-0001/phase-001.md) (`DEV-146`, budget: 800 lines)
- [x] [Stage 002: Cross-App Jumps, Edition Freshness, Nav Pill & Home Card](phase-011-0002/phase-002.md) (`DEV-147`, budget: 700 lines)
