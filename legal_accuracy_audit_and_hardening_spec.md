# FRAMEWORK Legal-Accuracy Audit & Hardening Specification

> [!NOTE]
> Scope: Evidence-based audit of `reader/` against the six legal-accuracy product promises, incorporating the design decisions agreed in our `/grill-me` review. Every finding below cites verified files and symbols inspected directly in this repository.

---

## Executive Summary

FRAMEWORK already has substantial engineering foundations in place—most notably canonical URRIs ([ids.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/ids.py)), part-qualified duplicate appendix IDs ([tree.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/ingest/tree.py#L31-L62)), provenance hashing ([build.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/build.py#L159-L180), [integrity.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/integrity.py)), prompt-injection fencing ([chat.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/chat.py#L428-L443)), and SQLite online backups ([backup.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/backup.py)).

However, auditing the actual implementation confirms **real, load-bearing gaps in all six risk areas** where the UI can present legal text, effective status, citations, relationships, clips, or AI answers with more certainty than the underlying data guarantees:

| Risk Area | Already Implemented | Confirmed Codebase Gap | Priority |
| :--- | :--- | :--- | :--- |
| **1. As-Of vs In-Effect Dates** | Separate `edition`, `built_at`, `fetched_at` in DB; FR `publication_date` & `effective_on` stored | CFR reader omits `edition`/`fetched_at`/unofficial status from `SectionResponse` & UI; Newsroom/Home print future `effective_on` as `"Effective ..."` with no delay detection | **P0** |
| **2. Trustworthy Citation Resolver & Versioned Clips** | `app/ids.py` grammar; CLI `app/resolve.py`; `disambiguate_leaf_ids` for Titles 14/47 | No HTTP `/api/resolve`; 4 separate resolvers across reader/search/IBR/backlinks; IBR `exact: false` falls back to `candidates[0]`; Clips append plain `[cite] "quote"` to `note` with zero version metadata | **P0** |
| **3. Statutory Relationships (`Enacted by`)** | `law_usc` tracks `codified` / `note` / `reference` from 113th Congress+ XML | UI labels all hits `"Enacted by N"`; **QUIRK-007** en-dash (`2000e–2`) vs hyphen (`2000e-2`) breaks matching on ~1,711 U.S.C. sections; no House Classification Tables | **P1** |
| **4. Meaning-Preserving Structure & Clip** | `LevelTracker` disambiguates `(i)`/`(v)`/`(x)`; `uslm.py` separates notes; `TABLE_TAGS` rendered | `render/html.py` silently turns unknown tags into `<span>`; `table_part` drops `scope`/`headers`; `Clip` truncates at 320 chars and drops referenced `.reg-footnotes`; no real-quirk golden tests | **P0 / P1** |
| **5. Update Staging, Verification & User Data Recovery** | `.tmp` builds + `begin_swap`/`end_swap`; resumable `build_chunks`; `app/backup.py` | No pre-swap verification gate (FTS + graph sanity); `tmp_db` & `tmp_tree` swap in two steps; Workspaces/Clips live strictly in origin/port-scoped `localStorage`, outside `app/backup.py` | **P0** |
| **6. Auditable Claude Grounding** | Workspace notes excluded; `<retrieved>`/`defuse()`; `read_provision` reads local stores | `_read_cfr` omits `edition`/`fetched_at`; `chat.ts` neither linkifies nor version-pins citations; `TOOL_LABELS` missing federal/enforcement tools; chat blocked when no CFR title installed; no sent-context inspector | **P1** |

---

## Detailed Findings by Risk Area

### 1. Treating "Downloaded Today" as "In Effect Today"

#### What exists today
- [build.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/build.py#L284-L292) and [build.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/build.py#L449-L460) store eCFR's `up_to_date_as_of` as `edition`, local build timestamp as `built_at`, and fetch timestamp as `fetched_at` in `meta`.
- [fr_store.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/fr_store.py#L66-L89) and [news_store.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/news_store.py#L44-L58) store `publication_date` (`published_at`), `effective_on`, `comments_close_on`, and `fetched_at` separately, and [news.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/news.py) merges PI filings (`fr:{document_number}`) without downgrading published rows.
- [html.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/render/html.py#L21) renders eCFR `<EFFDNOT>` blocks as `"Effective date note"` callouts.

#### Confirmed gaps to fix
1. **Reader payload and view hide version provenance:** [store.get_section](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/store.py#L354-L407) and [schemas.SectionResponse](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/schemas.py#L84-L103) do not return `edition` or `fetched_at`. [views/reader.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/views/reader.ts#L194-L220) renders only `{title} CFR Part {part}` in `.doc-kicker`—no as-of edition date, no local download date, and no unofficial-eCFR indicator next to the legal text.
2. **Future effective dates and delays are mislabeled:**
   - [news.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/news.py#L1205-L1206) formats any Final Rule with `effective_on` as `"Effective {_fmt_date(item['effective_on'])}"` regardless of whether `effective_on` is in the future.
   - [views/home.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/views/home.ts#L307-L308) and [views/news_fr.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/views/news_fr.ts#L48) similarly render `"Effective {date}"` without comparing against current date or detecting subsequent delay/stay/withdrawal FR rules referencing the same RIN, docket, or CFR section.
3. **No cross-check between installed CFR edition and pending/delayed FR rules:** When viewing a CFR section, the reader does not alert the user if the local FR/News store contains a published Final Rule (or delay notice) whose `effective_on` is later than the installed CFR `edition` or still in the future.

#### Agreed hardening design
- Extend `SectionResponse` (and U.S.C. section payloads) with structured provenance: `edition` (as-of date / `release_point`), `fetched_at`, and `source_status` (`"unofficial_ecfr"` / `"olrc_release"`), surfaced as a compact provenance strip in `.doc-kicker`.
- Compute explicit effective-date status (`Scheduled` when `effective_on > today`, `Delayed` when superseded by a newer delay/stay FR action on the same RIN/docket/CFR target, `In Effect` when `effective_on <= today` and undelayed) across Newsroom, Home FR Pulse, and the section reader's pending-changes notice—never mutating the underlying installed text.
- Add an automated test fixture simulating: (a) Final Rule published with future `effective_on`, (b) a subsequent Delay Final Rule pushing `effective_on` out, and (c) verifying both Newsroom and the CFR reader show `Delayed` / `Scheduled` while the installed CFR text remains unchanged.

---

### 2. Making a Citation Clickable Before Making It Trustworthy

#### What exists today
- [ids.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/ids.py) defines canonical URRIs (`reg://federal/{corpus}/{collection}/{unit}[#paragraph]`) and pure parsers/formatters (`resolve`, `from_store_key`, `to_route`, `to_citation`), pinned by `tests/shared/id_cases.json`.
- [resolve.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/resolve.py) implements `lookup` / `report` / `resolve_text` as a **CLI tool only** (`python -m app.resolve`)—its own docstring and [CLAUDE.md](file:///Users/gibdevlite/Projects/FRAMEWORK/CLAUDE.md#L100) note *"No HTTP route yet."*
- [tree.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/ingest/tree.py#L31-L62) (`disambiguate_leaf_ids`) resolves QUIRK-001/002 duplicate appendix IDs by part-qualifying them as `{part}:{raw_id}`.

#### Confirmed gaps to fix
1. **Fragmented resolvers with silent fallbacks:**
   - [store.normalize_id](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/store.py#L256-L263) strips `(a)(1)` suffixes blindly and returns a raw string with no `resolved | ambiguous | not_installed | not_found` status.
   - [cfr_resolver.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/components/cfr_resolver.ts) only handles CFR targets via client-side section/part probes.
   - [search.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/views/search.ts#L24), [refs_popovers.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/components/refs_popovers.ts#L51), [doc_utils.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/views/doc_utils.ts#L373-L434) (`parseCfrHref`), and [search_frameworks.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/core/search_frameworks.ts#L58-L120) each build routes directly instead of going through one shared resolver.
   - Bare or ambiguous strings (e.g., an unqualified `"Appendix A"` or `"SFAR 97"` in a title with multiple part-qualified matches `{part}:{raw_id}`) cannot surface an explicit `"ambiguous"` outcome with candidate choices.
2. **IBR edition mismatch silent fallback:** In [graph.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/citations/graph.py#L442-L514), `get_section_graph` resolves `exact` (`ibr_by_full`) and then falls back to `loose` (`ibr_by_base` — ignoring edition year/revision), while `_pick_ibr_match` silently returns `candidates[0]` if multiple parts match. While `exact: bool` is returned in JSON, [doc_utils.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/views/doc_utils.ts#L337-L340) (`wrapIbrMentions`) sets the tooltip to `"IBR approved in ..."` without warning when `exact === false` (edition mismatch).
3. **Clips lack source version & exact frozen structure:** In [projects_store.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/core/projects_store.ts#L193-L222), `clipToWorkspace` has no `edition`, `fetched_at`, `source_url`, `urri`, or `footnotes`—it simply appends `[${clippedCite}] "${cleanQuote}"` into the section's mutable `note` string. Reopening a clip after a title update gives no proof of which edition was clipped.

#### Agreed hardening design
- Expose **`GET /api/resolve`** backed by `app/ids.py` + `app/resolve.py` (with `?q=` and optional `?default_title=`) returning a strict union contract:
  - `outcome`: `"resolved" | "ambiguous" | "not_installed" | "not_found"`
  - `urri`, `corpus`, `citation`, `route`, `installed`, `candidates[]` (for `"ambiguous"`, e.g., duplicate appendix names across parts `{part}:{raw_id}`), and `edition`/`fetched_at`.
- Route reader links, search jumps, workspace pins, and backlinks through this single resolver contract (with client-side fast path only when backed by the exact same `ids` parity rules). Never silently substitute a plausible match on `"ambiguous"` or `"not_found"`.
- For IBR standards in `graph.py` and `doc_utils.ts` / `peek.ts`, surface explicit edition-mismatch status when `exact === false` (and surface ambiguity if multiple parts approve conflicting editions) rather than presenting a base-code hit as an exact IBR approval.
- Upgrade Clips from plain text inside `note` to **structured versioned clip objects** (`clips[]`) storing: `id`, `urri`, `cite`, `excerpt`, `footnotes[]`, `edition`, `fetched_at`, `source_url`, `clipped_at`, plus a rendered `"Clipped from edition X (downloaded Y)"` provenance badge that reopens offline even after a newer edition is installed.

---

### 3. Turning Relationships into Claims the Source Doesn't Support

#### What exists today
- [plaw.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/plaw.py#L41-L68) and [plaw.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/plaw.py#L125-L148) ingest GovInfo USLM Public Laws starting at `FIRST_CONGRESS = 113` (2013) and store `law_usc(law_id, title, section, kind)` where `kind` is:
  - `"codified"` (margin `<sidenote>` naming e.g. `10 USC 7013.`)
  - `"note"` (margin `<sidenote>` with `note`)
  - `"reference"` (any inline `<ref href="/us/usc/...">`)

#### Confirmed gaps to fix
1. **Misleading `"Enacted by N"` UI label:** [reader_usc.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/views/reader_usc.ts#L311) and [reader_usc.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/views/reader_usc.ts#L380) set the button text to `Enacted by {rows.length}` even when every row in `law_usc` is only `reference` ("amends or cites it") or `note` ("added a note here")—conflating enactment, amendment, note placement, and mere cross-reference.
2. **QUIRK-007 (Open) breaks matching on dashed U.S.C. sections:** Per [docs/bugs,quirks/README.md](file:///Users/gibdevlite/Projects/FRAMEWORK/docs/bugs,quirks/README.md#L17) and [plaw.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/plaw.py#L132), OLRC U.S.C. section IDs retain en dashes (`2000e–2`—1,711 of 8,017 IDs on the development install), whereas `law_usc.section` normalizes to hyphens (`2000e-2`). As a result, `GET /api/plaw/usc/{t}/{s}` misses every dashed U.S.C. section, and `uslm_html.usc_href` falls back to Cornell LII.
3. **No OLRC House Classification Tables & risk of false negatives:** House classification tables (`uscode.house.gov/classification/tables.html`) explicitly distinguish `added`, `amended`, `transferred`, `repealed`, etc. Because `plaw.py` currently starts at the 113th Congress (2013), sections enacted before 2013 show no button at all (`if (!rows.length) return;`), risking the impression that no law enacted or amended them.

#### Agreed hardening design
- **Fix QUIRK-007** across `usc_store.py` / `plaw.py` / `uslm_html.py` / `usc_citations.py` using canonical hyphenated lookup keys (`app/ids.py`) so all 1,711+ dashed U.S.C. sections resolve locally and match `law_usc`.
- **Replace `"Enacted by N"`** with accurate action-grouped labels (`"Added / Enacted by"`, `"Amended by"`, `"Note added by"`, `"Cited in Public Law"`) storing `(action_type, source_type, source_ref)` provenance on every relationship row.
- **Always communicate coverage limits:** Show an explicit `"Local Public Laws cover 113th Congress (2013)–present; earlier enactments are not shown"` notice (and never treat empty results as proof no earlier law affected the section).
- **Optional enrichment:** Add an ingest adapter for OLRC House Classification Tables (`uscode.house.gov/classification/`) so `added` / `amended` / `transferred` / `repealed` classifications are authoritative where available, while clearly distinguishing XML-inferred links (`sidenote`/`ref`) from OLRC table classifications.

---

### 4. Testing That Import Succeeds, Not That It Preserves Meaning

#### What exists today
- [hierarchy.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/render/hierarchy.py) infers indentation `(a)→(1)→(i)→(A)` and resolves `(i)`/`(v)`/`(x)` lookahead; [uslm.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/ingest/uslm.py) strips namespaces, ignores `quotedContent` as structure, and splits `editorial` / `statutory` / `executive` notes via `crossHeading`.
- Existing tests (`test_nesting.py`, `test_usc_corpus.py`, `test_iterparse.py`, `fake_titles.py`) use compact synthetic/inline fixtures.

#### Confirmed gaps to fix
1. **Silent flattening of unfamiliar XML tags:**
   - In [render/html.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/render/html.py#L273), any unmapped eCFR XML element falls through to `return f"<span>{self.children(el)}</span>"` with zero logging, counting, or flagging.
   - In [render/uslm_html.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/render/uslm_html.py#L80), unmapped USLM tags similarly fall through to `<span class="usc-{tag}">` silently.
2. **Table header semantics stripped:** In [render/html.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/render/html.py#L292-L302), `table_part` preserves only `colspan`, `rowspan`, and `left`/`right`/`center` alignment—dropping `scope` (`col`/`row`/`colgroup`/`rowgroup`) and `headers` attributes if present, and [uslm_html.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/render/uslm_html.py#L74-L79) does the same (`_SPAN_ATTRS = ("colspan", "rowspan")`).
3. **Clip drops footnotes and silently truncates:** In [doc_utils.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/views/doc_utils.ts#L522-L525):
   ```ts
   const clone = target.cloneNode(true) as Element;
   clone.querySelectorAll('.para-tools').forEach(x => x.remove());
   clipToWorkspace(ref, { para, quote: (clone.textContent || '').trim().slice(0, 320), cite });
   ```
   - Because [render/html.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/render/html.py#L140-L143) places footnotes in `<section class="reg-footnotes">` *outside* `.reg-body` / `.reg-p`, `clone.textContent` captures the inline footnote marker number (e.g. `"1"`) glued into prose while **omitting the footnote's qualifying text**!
   - Long clauses/exceptions are silently truncated at `.slice(0, 320)`.
4. **No hand-verified real-XML regression suite:** None of the test suites pin real XML excerpts from `docs/bugs,quirks/` (e.g., Title 14 SFAR, Title 47 Alphabetical Index, loose-subpart nesting, complex multi-header tables, embedded appendices, U.S.C. statutory vs editorial notes) against expected hierarchy, table header bindings, note types, and clipped output.

#### Agreed hardening design
- **Flag unfamiliar XML tags instead of silently flattening:** Track unmapped tag names during ingest (`build.py`, `usc_build.py`, `constitution.py`, `plaw.py`) and rendering (`render/html.py`, `render/uslm_html.py`), persist counts/samples in `meta` (`unknown_tags`, `unknown_tag_sample`), report them in `/api/integrity`, and show an unobtrusive reader notice on affected sections so structural anomalies are visible for review.
- **Preserve table accessibility/semantic attributes:** Whitelist `scope` and `headers` (with safe token validation) on `<th>`/`<td>` in both `render/html.py` and `render/uslm_html.py`.
- **Make Clip complete and footnote-safe:** When clipping a `.reg-p` (or text selection), capture the full untruncated clause text (no silent 320-char slice) plus resolve every `.ftref[data-anchor]` inside the selection/paragraph and attach the corresponding `.reg-footnote` text cleanly in the structured clip payload.
- **Real-quirk regression fixtures:** Add committed, hand-verified real federal XML excerpts under `reader/tests/fixtures/` covering: nested exceptions + `(i)`/`(v)`/`(x)` transitions, multi-row `THEAD`/rowspan tables, qualifying footnotes, duplicate appendix IDs (Titles 14/47), loose subparts, and U.S.C. statutory vs editorial notes—asserting importer output, rendered HTML, hierarchy levels, and Clip output.

---

### 5. Finishing the Download UI Before Proving Recovery

#### What exists today
- [build.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/build.py#L467-L505) stages into `title-{N}.sqlite3.tmp`, runs `graph.persist_title_index`, calls `before_install` (`store.begin_swap(title)`), and replaces `target_db` and `target_tree` via `_replace_with_retry`.
- [fr_build.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/fr_build.py), [plaw.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/plaw.py), and [agenda.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/agenda.py) support resumable `build_chunks` inside `*.sqlite3.tmp`.
- [backup.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/backup.py) creates verified zip backups of all SQLite DBs + `tree*.json` files in `DATA_DIR` (`manifest.json` + SHA-256 + `PRAGMA quick_check`).

#### Confirmed gaps to fix
1. **No pre-swap verification gate:** `build.py` and `usc_build.py` swap `.tmp` DBs into live paths immediately after `commit()` without running a pre-swap verification pass on the staged DB (checking `PRAGMA quick_check`, section count > 0, FTS5 query round-trip, and `title_graph` integrity) before replacing the last known-good version.
2. **Two-step non-transactional swap (`DB` then `tree.json`):** In [build.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/build.py#L485-L486) and [usc_build.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/usc_build.py#L199-L200), `_replace_with_retry(tmp_db, target_db)` runs before `_replace_with_retry(tmp_tree, target_tree)`. A crash or kill between those two lines leaves the new DB paired with the old `tree.json` (and vice versa). Title 29's legacy `title29.sqlite3` / `tree.json` copy runs as a third/fourth step afterwards.
3. **No interrupted-update crash-recovery tests:** Existing tests verify `JobCancelled` via progress callbacks, not killing/aborting an in-progress update mid-write or mid-swap and proving the previous live edition still opens, renders, and searches cleanly.
4. **Irreplaceable user data trapped in origin-scoped `localStorage`:** [projects_store.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/core/projects_store.ts#L7-L71) stores Workspaces, pinned sections, notes, clips, case clips, and tab groups exclusively in `localStorage['framework_projects_v1']`.
   - Changing server ports (e.g., `:8000` → `:8001` or `127.0.0.1` → `localhost`) changes the browser origin, making all notes and clips appear gone.
   - `python -m app.backup create` **does not back up Workspaces/Clips**, because `backup.py` only reads `DATA_DIR` on the server.

#### Agreed hardening design
- **Pre-swap verification gate:** Before calling `begin_swap()` / replacing any live corpus DB, run a verification function on the `.tmp` DB + `.tmp` tree verifying: `PRAGMA quick_check == "ok"`, non-empty rows matching `meta`, FTS5 query execution on a real token, `title_graph` presence/parseability, and matching leaf IDs between DB and `tree.json`. Abort and clean up `.tmp` on any failure so the live DB is never touched.
- **Paired swap + recovery:** Keep rollback recovery if `tree.json` replacement fails after `db` replacement (and verify on startup / `library.prune_temp` that no orphaned `.tmp` corrupts live reads). Add explicit mid-update crash-recovery tests proving the prior version still opens and searches intact.
- **Backend Workspace/Clip Persistence (`data/workspaces.sqlite3`):** Add a proper SQLite store (`workspaces.sqlite3`, versioned via `migrate.py` and documented in `DATA_DICTIONARY.md` via `schema_doc.py`) with `/api/workspaces` CRUD endpoints, automatic one-time migration of existing browser `localStorage['framework_projects_v1']` on first load, and automatic inclusion in `app/backup.py` (`create` / `verify` / `restore`) so user notes and clips survive port changes, browser profile resets, and corpus re-downloads.

---

### 6. Calling Claude "Grounded" Without Making the Answer Auditable

#### What exists today
- [chat.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/chat.py#L428-L516) already keeps workspace notes completely out of prompts, wraps every tool output in `<retrieved tool="...">...</retrieved>` with `defuse()`, and passes the active unit in `<open_section>` / `<open_document>`.
- [retrieval.py](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/retrieval.py) searches and reads across all 6 frameworks read-only without network access.

#### Confirmed gaps to fix
1. **Edition/fetch provenance omitted from retrieved CFR text:** [retrieval._read_cfr](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/app/retrieval.py#L261-L267) passes only `facts=[("Part", str(sec["part"]))]`—omitting CFR `edition` (`up_to_date_as_of`) and `fetched_at`. Similarly, `build_system` passes `edition` for CFR in the prose header, but `_read_constitution`, `_read_plaw`, and `_read_fr` omit `fetched_at` / snapshot timestamps from `facts`.
2. **Claude's citations aren't linkified or pinned to the supplied version:** [chat.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/components/chat.ts#L233) renders Claude's markdown via `renderMarkdown(replyText)` directly—citations in chat (`29 CFR § 1910.120`, `42 U.S.C. § 2000e-2`, `91 FR 60123`) are plain text, not resolved links opening the exact version/edition supplied to Claude in that turn, nor checked against what tools actually retrieved.
3. **UI drift & CFR gating on chat:**
   - [chat.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/components/chat.ts#L21) disables `toggleChat()` whenever `state.noTitles` is true (`No CFR title installed`), blocking users who have U.S.C., Constitution, Public Laws, FR, or Agenda installed.
   - [chat.ts](file:///Users/gibdevlite/Projects/FRAMEWORK/reader/frontend/src/components/chat.ts#L173-L177) `TOOL_LABELS` only covers `search_regulations`, `read_section`, and `list_part`—missing `search_federal`, `read_provision`, and `search_enforcement`.
4. **No outbound-context transparency or abstention check:** Users have no per-message inspection view showing the exact `<open_*>` and `<retrieved>` blocks (and confirming workspace notes were excluded) sent to Anthropic, and there is no structured test/check verifying that Claude abstains rather than guessing when installed corpora lack support.

#### Agreed hardening design
- Include `edition` / `release_point` / `fetched_at` in every `retrieval.Document.facts` entry and `<open_section>` / `<open_document>` tag.
- Emit a structured `context_manifest` SSE event per turn listing the exact `{urri, citation, edition, fetched_at}` supplied to Claude (and explicitly showing `workspace_notes_sent: false`), rendered as a collapsible **"What was sent / Cited versions"** audit inspector in the chat message UI.
- Linkify citations inside rendered chat replies via the shared `/api/resolve` contract, attaching the supplied `edition` badge (and warning if Claude cites a provision not retrieved in the turn or not installed locally).
- Unlock chat whenever *any* federal framework is installed (updating `TOOL_LABELS` for all 6 tools), and add prompt + integration tests asserting explicit abstention when installed stores lack support.

---

## Phased Hardening Roadmap

> [!IMPORTANT]
> **Contract reminders from [AGENTS.md](file:///Users/gibdevlite/Projects/FRAMEWORK/AGENTS.md):**
> - Every DB schema change must be a numbered migration in `app/migrate.py` + `SCHEMA` edit + `python -m app.schema_doc`.
> - API payload changes require intentional golden updates (`UPDATE_SNAPSHOTS=1`) and `route_inventory.json` updates for new endpoints like `GET /api/resolve` and `/api/workspaces`.
> - Frontend changes require `npx tsc --noEmit`, `npm run lint`, `npm test`, and `npm run build` (committing `reader/static/dist/`).

### Phase 0 — Proof-of-Truth Vertical Slice ("What to Build First")

Before building new UI screens, implement and pass one end-to-end automated + manual verification slice using a real, messy CFR section fixture (e.g., an excerpt modeled directly on **29 CFR § 1910.1200** or **1910.134** with nested exceptions `(i)`/`(v)`, a table with headers, an inline footnote, and an embedded appendix):

1. **Import & verify:** Stage and verify the section in `.tmp` (quick_check, FTS5 query, citation graph, unknown-tag audit) before atomic swap.
2. **Resolve exact citation:** Call `GET /api/resolve?q=...` for the section + nested exception clause and verify `outcome: "resolved"`, canonical URRI, and edition/fetched dates.
3. **Clip an exception:** Clip the nested exception clause (containing a footnote reference) into a workspace; verify the clip stores the full untruncated quote, attached footnote text, canonical URRI, `edition` (v1), and `fetched_at` in `workspaces.sqlite3`.
4. **Simulate failed mid-update:** Start an update to edition v2 and abort/kill mid-build (and test failure during pre-swap verification); verify edition v1 still opens, renders, and searches cleanly.
5. **Install revision v2 & verify clip offline:** Complete update to edition v2 (with altered wording in that exception), reopen the saved clip offline, and prove the clip still displays the **exact original v1 wording, footnote, and v1 edition provenance** alongside a clear notice that the local corpus is now at v2.
6. **Backup & restore into fresh profile:** Run `python -m app.backup create` → `verify` → `restore` into a clean `DATA_DIR` and fresh browser profile (different port), confirming the workspace and versioned clip survive intact.

### Phase 1 — Shared Resolver, Versioned Clips & Workspace Backup (P0)
- Implement `GET /api/resolve` in a dedicated router (mounted before `/api/{title}`) returning `{outcome, urri, corpus, citation, route, installed, edition, fetched_at, candidates}`.
- Refactor reader links, search jumps, workspace pins, backlinks, and IBR lookups (`exact: false` mismatch warnings) to use the shared resolver contract.
- Create `data/workspaces.sqlite3` (`app/workspaces_store.py` + `migrate.py` migration + `schema_doc.py` + `backup.py` integration) with one-time auto-migration from `localStorage['framework_projects_v1']` and structured versioned `clips`.

### Phase 2 — Temporal Accuracy & Effective-Date Semantics (P0)
- Add `edition`, `fetched_at`, and `source_status` to `SectionResponse` and U.S.C. section payloads; render compact provenance strip in `.doc-kicker`.
- Add effective-date state computation (`Scheduled`, `Delayed`, `In Effect`) in `news.py` / `fr_store.py` / `home.ts` / `news_fr.ts` and surface pending/delayed FR rules in the CFR reader without altering installed codified text.
- Add regression tests for a published Final Rule with future `effective_on` followed by a later Delay rule.

### Phase 3 — Structural Fidelity & Real-Quirk Regression Suite (P0 / P1)
- Track and surface unknown XML tags in `build.py` / `usc_build.py` / `render/html.py` / `render/uslm_html.py` → `meta` → `integrity.py` → subtle reader warning.
- Preserve `scope`/`headers` attributes in table rendering; fix Clip footnote extraction and remove silent 320-char truncation.
- Commit hand-checked real XML regression fixtures from `docs/bugs,quirks/` under `reader/tests/fixtures/`.

### Phase 4 — Pre-Swap Verification & Atomic Build Guarantees (P0)
- Add a pre-swap verification gate (`quick_check`, FTS5 smoke search, graph/tree consistency) in `build.py` and `usc_build.py`.
- Harden DB + `tree.json` paired replacement with rollback safety and add mid-update crash-recovery tests.

### Phase 5 — Statutory Relationship Accuracy & QUIRK-007 (P1)
- Resolve **QUIRK-007** (hyphenated canonical IDs vs OLRC en-dash section keys) across `usc_store.py`, `plaw.py`, `uslm_html.py`, and `usc_citations.py`.
- Replace `"Enacted by N"` with action-specific labels (`Added`, `Amended`, `Note`, `Cited`) + source provenance + 113th Congress (2013+) scope notice; evaluate optional OLRC House Classification Table ingestion.

### Phase 6 — Auditable Claude Grounding (P1)
- Add `edition` / `release_point` / `fetched_at` to every `retrieval.Document` and `<open_*>` payload.
- Emit per-turn `context_manifest` SSE metadata, render a "What was sent / Cited versions" audit toggle in `chat.ts`, linkify & version-pin citations in chat output, add missing `TOOL_LABELS`, unlock chat for non-CFR installs, and add abstention tests.
