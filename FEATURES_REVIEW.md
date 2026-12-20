# FRAMEWORK Features Review — Release Readiness

A release-readiness review of FRAMEWORK, written against the shipped `FEATURES.md`
inventory and direct inspection of the workspace, search, offline, and accessibility code
paths. It merges the earlier product review (the four pre-ship priorities, the
"changes since review" milestone, and the inventory change) with everything the inventory
itself flags as *needs attention* or *gap*, plus findings from the code that neither
document surfaces.

**Verdict:** federal-only scope is right and the research loop is complete enough to ship
as a local-first federal research workstation. Do **not** add another corpus or a major
screen before release. But ship only after the silent-overwrite risk in workspaces (below)
is fixed and covered — it is the one finding that can destroy user work with no signal.

---

## How to read this

`FEATURES.md` is a product inventory and a test map, not proof the tests pass. This review
uses it as the baseline (108 features: 88 stable, 15 *needs attention*, 5 *gaps*) and
adds code-level confirmation where a finding is a blocker. Findings are marked:

- **[blocker]** — must be fixed before release.
- **[must-verify]** — must be exercised end-to-end before the release claim is made.
- **[ux]** — corrects a claim or label a user could misread; no data is lost.
- **[inventory]** — a change to how `FEATURES.md` itself reports state.

---

## 1. Protect research work — the release blocker

The workspace sync path has **two distinct silent-overwrite bugs**, both confirmed in code.
They need different fixes and must not be conflated.

### 1a. Last-writer-wins across tabs *[blocker]*

`PUT /api/workspaces` is whole-list replacement. `workspaces_store.replace()` deletes every
row and re-inserts the body (`reader/app/workspaces_store.py:241-275`), and the frontend
debounces the full local list up on every edit (`projects_store.ts:310-326`). A second tab
that loaded before the first tab's edit will `PUT` a stale list that omits it; the first
tab's work is silently gone. `test_workspaces.py` actually *pins* this as intended
(`test_put_replaces_whole_list`), so the behavior is tested and still wrong.

**Required:** a per-record merge keyed by `id` + `updated_at` (the import path already does
this — `projects.ts:50-54`), plus explicit tombstoning so deleting a workspace isn't
resurrected by the merge. **Acceptance tests:** two tabs each edit a different workspace,
both `PUT`; both edits survive. One tab deletes a workspace the other still has; the delete
wins.

### 1b. Hydration clobber on startup *[blocker]*

`hydrateWorkspaces()` adopts the server copy unconditionally whenever it is non-empty
(`projects_store.ts:336-338`), overwriting localStorage without comparing timestamps. A
failed debounced save followed by a restart (or a second tab opening) silently replaces
newer unsynced browser edits with the older server copy.

**Required:** a conflict check before adoption — adopt only what is newer per record, and
keep the local copy when it is newer, mirroring the import merge. **Acceptance tests:** edit
with the server unreachable (failed save), restart with the server reachable; the local edit
survives. Server and local diverge on the same record; the newer wins, never a blind
overwrite.

### 1c. Import/export has no automated test *[blocker by association]*

Export/import (`projects.ts:40-60`, `301-302`) is the user's manual safety net, and it is
the inventory's one *gap* in the Workspaces section. Two real defects sit in it: merge uses
`>=` on `updated_at` strings (`projects.ts:53`), so equal timestamps or clock skew let the
incoming record win; and nested sections/clips are replaced whole-record rather than merged
field-by-field, with no re-deduplication of sections.

**Required:** an end-to-end test that exports a workspace with notes, versioned clips, and
populated `tab_groups`, imports it into a fresh profile, and asserts all three survive
intact.

### 1d. Stale browser assertion (test rot) *[must-verify]*

`test_milestone3_browser.py:262-266` still asserts clips inside `textarea.proj-note` —
`assertIn("29 C.F.R. § 1910.135(a)", notes)` — but clips have been structured `ClipRecord`
objects rendered by `renderSectionClips()` since the note field stopped carrying them. The
assertion is stale and would fail the moment the browser suite runs with Playwright. It
passes in the current environment only because browser suites skip without Playwright.

**Required:** rewrite the assertion to target `.proj-clip` / `.proj-clip-cite`, then run the
suite with Playwright to confirm the clip path actually round-trips.

---

## 2. Make coverage visible where users draw conclusions *[ux / must-verify]*

Search covers only installed data, facets describe the 100 fetched rows (not global totals),
and Public Law downloads start at the 113th Congress. These are reasonable limits; the risk
is a user reading "nothing found" as "nothing exists."

- `GET /api/search` and `/api/{title}/search` return no "searched scope / edition /
  omissions" signal — nothing distinguishes *not installed*, *outside coverage*, and *no
  match* in the payload the UI renders (`FEATURES.md` "Instant Local Search", "Direct
  Section Lookup").
- The resolver (`resolve.py` → `/api/resolve`) *does* produce the four-way
  `resolved | ambiguous | not_installed | not_found` union, but the search bar never calls
  it — `resolveCitation()` has no caller (`FEATURES.md` "Direct Section Lookup"). Direct
  lookup is exact-match-first search, not a resolved jump, so "not installed" vs "no such
  provision" is never surfaced to the user.

**Required before release:** show searched scope and edition in the reader and search
results; wire the resolver into the search bar so not-installed and outside-coverage are
distinguished from no-match, and offer an official-source link for material outside local
coverage rather than expanding archives.

---

## 3. Verify the offline promise end to end *[must-verify]*

The inventory describes offline reading but three concrete paths break it:

- **Figures** map to Federal Register image URLs (`image_urls()` →
  `img.federalregister.gov`, `FEATURES.md` "Figure Lightbox"), and the CSP allows only that
  host — so figures are remote by design and blank offline.
- **Preambles** are served from cache/archive *or a fresh fetch* (`FEATURES.md` "Federal
  Register Preamble Reader", `news_fr.ts`); opening an uncached preamble triggers a network
  fetch, so not all reading is offline.
- **"Update everything"** overpromises: `update_all()` queues only outdated installed **CFR**
  titles (`FEATURES.md` "Update Everything"); there is no single route that refreshes every
  framework. The name implies coverage it does not have. *[ux]*

**Required before release:** a network-blocked browser test after installation that
exercises figures and preambles; clearly mark what is not cached; rename the action
*Update installed CFR titles* unless it actually covers the other collections.

---

## 4. Core workflow without a mouse *[must-verify]*

Keyboard shortcuts, focus handling, and motion preferences exist and are documented, but the
cite/clip loop is hover-driven and print is unverified:

- Citation peeks and the Cite/Clip pill are hover-driven (`peek.ts`, `doc_utils.ts`,
  `FEATURES.md` "Citation Peeks", "Copy Citation") — no keyboard path is documented or
  tested.
- Print output has no automated test at all (`FEATURES.md` "Print-Friendly Output" — *gap*),
  so "print preserves the citation and qualifying notes" is an unverified claim.

**Required before release:** verify search → follow citation → clip → return to the same
spot using only the keyboard, and confirm visible focus and readable output at zoom. If
print ships, verify it preserves citations and notes. WCAG 2.2 is a reasonable baseline.

---

## What the inventory already flags (the 15 *needs attention* + 5 *gaps*)

The four priorities above sit on top of these. Grouped by where they bite:

**Workspaces & Notes** — the weakest area (2 stable of 7; 4 *needs attention*, 1 *gap*):
- *Clause Clipping* — stale browser assertion (§1d) and no unit test for `clipToWorkspace`.
- *Workspace Notes* — debounced editing and tag limits untested.
- *Saved Tab Groups* — server round-trip of a populated group exercised only as `[]`.
- *Local Workspace Persistence* — sync/hydration/debounce paths untested (this *is* §1a/1b).
- *Workspace Import and Export* — **gap**, no test (§1c).

**Search & Research** (3 *needs attention*): *Direct Section Lookup* (resolver unwired),
*Search Facets and Views* (facet/render logic untested), *Command Search* (command
build/dispatch untested).

**Navigation** (3 *needs attention*, 1 *gap*): *CFR Drill-Down Contents* (fold/filter
untested), *Reading Rail* (hover preview/observer teardown untested), *Previous/Next*
(stepping behavior untested), *Flat CFR Contents* — **gap**.

**Reading Experience** (2 *needs attention*, 1 *gap*): *Motion Preferences*
(browser-only), *Figure Lightbox* (open/invert untested — ties into §3), *Print-Friendly
Output* — **gap** (ties into §4).

**Citations** (1 *needs attention*): *References and Authorities Almanac* (UI rendering
untested).

**Updates** (1 *needs attention*): *Resumable Federal Builds* (Agenda resume untested).

**Data Integrity** (1 *needs attention*): *Data Integrity Dashboard* (API tested, UI not).

**AI Assistance** (1 *gap*): *Selection-Based Questions* (ask/explain prefill untested).

**Security** (1 *gap*): *Private Vulnerability Reporting* — the SECURITY.md policy has no
automated test. See §7 on why a *gap* here is not the same severity as a *gap* in a data
path.

---

## Additional findings from code inspection (beyond the review and the inventory)

These are not in the pasted review and not called out as *needs attention* in `FEATURES.md`,
but surfaced while tracing the code.

1. **The assistant never sees workspace notes.** `chat.py` emits a `context_manifest` with a
   hard-coded `"workspace notes excluded"` flag (`FEATURES.md` "Context Manifest", marked
   *stable* because the flag is truthful). The truthful flag masks a real product gap: the
   thing workspaces are for — the user's notes — is invisible to the assistant. This is the
   same seam the "changes since review" milestone points at: workspaces capture what the
   user cares about, but nothing downstream consumes it.

2. **Import merge is whole-record, not field-level, and uses `>=`.** `projects.ts:50-54`
   replaces the entire workspace object when `updated_at` is equal or newer, and never
   merges nested `sections`/`clips` field-by-field or re-deduplicates. Equal timestamps
   (clock skew, fast edits within a second) let the incoming record win silently. Already
   noted in `FEATURES.md` "What could break", but it belongs in the §1 fix because it is the
   same class of silent-overwrite bug.

3. **Hydration is all-or-nothing at two levels.** `hydrateWorkspaces()` has no per-record
   merge: it either adopts the whole server list or pushes the whole local list
   (`projects_store.ts:336-341`). The one-time migration (push local → server only when the
   server is empty) can discard local data the moment the server has *any* older copy.

4. **"Changes since last review" is feasible but needs a new snapshot, not just a diff.**
   Pinned *sections* store metadata (`edition`, `fetched_at`, `source_status`, `ecfr_url`)
   but **not their text** — only *clips* snapshot text (`ClipRecord.excerpt` + `edition`).
   The CFR store keeps only the current edition, so after an update the prior text is gone.
   A "what changed since I pinned this" view therefore requires pinning-time text snapshots
   (the clip pattern proves the approach) and a diff against the current store, keyed to the
   eCFR timeline's cross-reference-only vs. content-change distinction.

5. **Two minor doc/code skews worth reconciling** (not bugs): `FEATURES.md` says the
   workspace server sync debounce is 300 ms but `scheduleWorkspaceSync` uses 400 ms
   (`projects_store.ts:323`); the note autosave is the 300 ms one. And the "Update
   everything" label (see §3) is the clearest case of the inventory calling a thing *stable*
   while its prose describes a narrower behavior.

---

## The feature to add next — "Changes since last review"

Put "Changes since last review" inside each workspace, starting with pinned CFR sections.
After an update, show which pinned provisions changed, let the user compare prior and
current text, and distinguish an actual text change from a related filing or future
amendment.

- The eCFR timeline is the right benchmark: it separates cross-reference-only entries from
  content changes and supports date-to-date comparisons.
- Data-model prerequisite: pin-time text snapshots for sections (see §5.4) — clips already
  prove the versioning pattern, but pinned sections must start carrying their text.
- This is the concrete reason to come back: *"I pinned these provisions for a project. What
  changed since I last reviewed them?"* It connects the Newsroom/Regulatory Wire activity
  surfaces to the workspaces that capture what matters — a connection the current workflow
  does not make.

---

## Change the inventory itself *[inventory]*

`FEATURES.md` currently competes two different things on one scale: a record can be *stable*
because its storage round-trip is tested while a sibling entry documents a silent-overwrite
risk in the same workflow; and the private vulnerability-reporting policy is marked a *gap*
only because it has no automated test. Those are not the same severity.

1. **Add a release-blocker field** to each entry, independent of the stability verdict, so a
   "silent data loss" finding is never hidden inside a *stable* label.
2. **Add an end-to-end acceptance check** per core workflow (research loop, workspace sync,
   offline read, keyboard clip loop), so *stable* means "the workflow was exercised end to
   end", not "a component round-trips".
3. **Split "test coverage" from "release severity"** as the review asks; keep the test map,
   but let a *gap* in a data path outrank a *gap* in a prose policy.

---

## Release acceptance checklist

- [ ] `PUT /api/workspaces` merges per record (`id` + `updated_at`) with explicit deletes —
      two-tab edits survive, deletes win.
- [ ] `hydrateWorkspaces` never overwrites newer local data with older server data —
      failed-save-then-restart keeps the local edit.
- [ ] Export → import round-trips notes, versioned clips, and populated tab groups into a
      fresh profile (automated test).
- [ ] `test_milestone3_browser.py` clip assertion rewritten to the structured clip markup and
      run with Playwright.
- [ ] Network-blocked browser test after install: figures and preambles verified or clearly
      marked uncached.
- [ ] "Update everything" renamed to match what it does (or made to cover every collection).
- [ ] Search results and the reader show searched scope, edition, and not-installed vs.
      no-match; resolver wired into the search bar.
- [ ] Keyboard-only pass: search → cite → clip → return, with visible focus and readable
      zoom; print preserves citations/notes if it ships.
- [ ] `FEATURES.md` gains the release-blocker field and per-workflow acceptance checks.

## What I verified vs. took on trust

Verified in code: whole-list `PUT` replacement and delete-then-insert
(`workspaces_store.py:241-275`); unconditional hydration overwrite
(`projects_store.ts:336-338`); import merge `>=` and whole-record replacement
(`projects.ts:50-54`); stale `textarea.proj-note` clip assertion
(`test_milestone3_browser.py:262-266`); pinned sections carry no text snapshot
(`WorkspaceSectionRef`, `projects_store.ts:11-26`); hard-coded notes-excluded flag
(`chat.py` context manifest). Taken from the inventory (already code-referenced there):
figure URL mapping, preamble fetch fallback, Update-everything CFR-only scope, 113th-Congress
Public Law floor, and the 15/5 needs-attention/gap split.
