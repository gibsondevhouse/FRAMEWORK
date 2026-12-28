# FRAMEWORK — Federal Codes & Laws Platform

Welcome to **FRAMEWORK**, a calm, local-first, **federal-only** platform for reading, tracking, and staying up to date on codes and laws across federal frameworks — including the **U.S. Constitution**, the **United States Code (U.S.C.)**, **Public Laws**, the **Code of Federal Regulations (CFR)**, the **Federal Register**, and the **Unified Agenda**.

Working with federal law shouldn't feel like wrestling with clunky government websites or waiting on slow page loads. FRAMEWORK puts federal texts right on your own machine in fast, offline SQLite databases—so searching across thousands of pages takes milliseconds, citations link straight to where they belong, and your notes and workspaces stay with you.

The only times FRAMEWORK reaches out to the internet are when you choose to download or update corpora from official federal sources (eCFR, OLRC U.S. Code, GovInfo bulk data for the Constitution and Public Laws, reginfo.gov for the Unified Agenda, Federal Register API, or optional DOL API), or optionally configure an assistant provider key (Anthropic, Ollama Cloud or OpenRouter) to chat about the text you have open. Everything else—reading, searching, organizing workspaces—works completely offline.

*(Scope note: FRAMEWORK focuses exclusively on federal codes and laws. State-law coverage and HSE-specific suites are out of scope.)*

---

## What you can do with it

- **Read regulations the way they're meant to be read.** Long sections open one clause or appendix chapter at a time (with a clean navigation rail in the margin), or you can switch to the full section or an entire part on one page. Indentation `(a) → (1) → (i) → (A)`, tables, figures, and footnotes all render cleanly, and citations like `§ 541.100` or `40 CFR 261.3` become clickable links.
- **Read the Constitution.** Download it from the Library's **Constitution** tab and read the full charter continuously (**Read** → `#/constitution/full`) or unit by unit with a plain-English heading, numbered clauses that copy their citation (`U.S. Const. amend. XIV, § 1`), **Pin**, and the House Parliamentarian's annotations kept below the text.
- **Read Public Laws.** Download them by Congress from the Library's **Public Laws** tab (the 113th Congress, 2013, on). Each law reads a section at a time, with **Cite** (`Pub. L. No. 118-5, 137 Stat. 50 (2023)`) and a list of where it went in the U.S. Code. U.S. Code sections show **Enacted by N**: the laws that placed text there or amended them.
- **See what agencies plan next.** The Newsroom's **Unified Agenda** tab downloads reginfo.gov's spring and fall editions and lists every planned rule by agency and stage. Each rule (by its RIN, like `1218-AD39`) shows its abstract, timetable, the CFR parts and laws behind it, and the Federal Register documents it became.
- **Read statutes the same way.** Installed U.S. Code titles open in the same distraction-free reader — same layout, numbered paragraphs indented by level, hover **Cite** (`29 U.S.C. § 655(b)(1)`) and **Clip**, and **Pin** to a workspace — with the statutory and editorial notes kept below the text.
- **Follow citations without losing your place.** Hover a citation, footnote, table or figure reference to peek at it; Alt/⌥-click a section to open it side-by-side; and when a citation points to a title you haven't installed, click it to download just that section or part without leaving the page. Every section shows who cites it, consensus standards (ANSI, NFPA, ASTM, …) resolve to the title's incorporation-by-reference catalog, and each title's start page carries a References & Authorities directory of the standards bodies, portals and agencies it relies on. Hover any clause to copy a formal citation or clip it into a workspace.
- **Search everything in an instant.** Full-text search (powered by SQLite FTS5) runs locally across one title or every title you have installed. Type a section number like `1910.1200` to jump straight there.
- **Organize your work into Workspaces.** Pin sections you're actively working on into named workspaces, clip individual clauses with their citation, jot down notes, add tags, and export or import your workspaces as JSON whenever you need to share or back them up. Everything stays in your browser's local storage.
- **Keep your library tidy with a unified Library & Transfer Dock.** Browse all 4 federal frameworks (**U.S. Constitution**, **United States Code**, **Public Laws**, and **Regulations / CFR**) in one consistent 5-tab Library (`Overview`, `Constitution`, `U.S. Code`, `Public Laws`, `Regulations`). **Overview** presents a cardless 2×2 **Frameworks** grid where each entry links to its dedicated **Info** landing page (`#/constitution/`, `#/usc/`, `#/law/`, `#/cfr/`). Each framework tab pairs a 3.75s auto-scrolling landmark carousel with editorial chapter accordions (collapsed summaries and quick-jump pills, `Collapse all / Expand all`), unified filter/sort toolbars, and single-column hairline directory rows. Install whole titles, individual parts, or single sections; a floating transfer dock tracks downloads in the corner while you keep reading.
- **Follow Federal Register rulemaking without leaving the app.** The **News** page gathers Federal Register final rules, proposed rules, notices, and pre-publication filings from the official Federal Register API (no key needed) across your configured agencies and every installed CFR title. Every card states the facts in three fixed bullets built from the records themselves, with citation chips that jump straight into the reader; every installed title's section and part pages show related rulemaking in return, and published Federal Register documents open in an in-app preamble reader. *(An optional free DOL API key also unlocks historical OSHA enforcement records and case files.)*
- **See what changed between editions.** Every promoted CFR title, U.S. Code title or Constitution build records per-section `added` / `amended` / `removed` changes with a deterministic one-line summary and a deep link in `changes.sqlite3`; Federal Register documents, Public Laws and Unified Agenda entries are routed to the titles they cite, so a title's history includes the rulemaking and statutes behind it.
- **Every answer links to the exact source.** Tool results return result cards carrying canonical `#/` deep links (CFR section, U.S.C. section, Constitution provision, Public Law, Federal Register document, Unified Agenda entry); cards are escaped, grouped under the reply in both the sidebar chat and the chat-first home, and persisted with the thread. The assistant can also diff a whole title from the change log and follow one for you.
- **Follow whole titles.** Follow one CFR title, one U.S.C. title or the Constitution from its page or Library card; your feed (`#/feed`) groups every change to those titles by day and part with one-line summaries and deep links, including the Federal Register rules, Public Laws and Unified Agenda entries routed to them, and tracks unread state per follow. The chat-first home carries a daily follows digest.
- **Ask from one place (hosted, or at `#/chat` locally).** Subscribers land on a chat-first assistant home whose threads are saved to their account (`chats.sqlite3`): start a thread, ask about any installed federal framework, rename, pin, export (JSON or Markdown) or delete it, and reload without losing the conversation. Administrators land on the subscriber console; local mode keeps its existing Home.
- **Opt-in external web research (off by default).** When an operator enables Perplexity (`PERPLEXITY_ENABLED=1` + key), subscribers can explicitly search the web or summarize a public URL from the chat-first home, and administrators get a Research Console on `#/admin`. Every answer is clearly labeled **External web — outside FRAMEWORK corpus**, cached, daily-quota'd, SSRF-guarded and never mixed into corpus provenance or normal chat.
- **Keep the deadlines in view.** The Federal Register corpus and the Newsroom's public-inspection filings already carry the dates that matter — comment deadlines, effective dates, pre-publication schedules — and the Unified Agenda and Public Laws add planned milestones and enactments. `GET /api/calendar` (see [`reader/API.md`](reader/API.md)) collects them into one typed, de-duplicated timeline for any date range, filtered by kind, source, agency, CFR title or part, with every event keeping its document's full lifecycle so a proposed rule and its final rule line up. Month-only Agenda projections never get an invented date: they sit in a **Projected milestones** banner, grouped by agency with a short capped preview and the edition's undated placeholders set apart, beside an **Enacted this month** list, and any deadline or filtered view downloads as an **`.ics`** file for Google Calendar, Outlook or Apple Calendar — no account, no OAuth.
- **Choose exactly what data you keep, with checkboxes.** **Settings** opens a calm 6-tab workspace — **Preferences**, **Connections**, **Usage**, **Library & storage**, **Downloads**, and **Verification**. Under **Library & storage**, switch each federal source (Constitution, U.S. Code, Public Laws, CFR, Federal Register archive, Unified Agenda, Newsroom, and optional DOL enforcement) on or off, pick how often it updates, and tick the titles, Congresses, agencies, or stages you want. Start from a template, save your own, and share it as a file; nothing downloads until you review and apply the exact plan on screen. **Downloads** tracks active and queued transfers, and **Verification** checks your local files with one-click repairs.
- **Navigate across federal frameworks cleanly.** A two-layer sidebar separates app-level navigation (Home, Workspaces, Newsroom, Library, Settings, API & Sources) from the contextual framework drawer that opens while you are inside a legal framework.
- **Ask the assistant when you want a second pair of eyes (optional).** Highlight any passage to ask about it, or open the assistant drawer. Pick a model from Anthropic, Ollama Cloud or OpenRouter (only tool-capable models are listed, tagged `BYOK` or `Platform`); it reads directly from your local regulatory databases so answers stay grounded in the actual text. On a hosted server, subscribers can save their own provider key on `#/account` — encrypted at rest, masked after save, and uncapped.

---

## Getting started

You'll need **Python 3.10 or newer** — and nothing else at runtime. The web frontend ships pre-built (committed in `reader/static/dist/`, fonts self-hosted), so **no Node.js is required** to run FRAMEWORK.

### The easy way (macOS & Windows)
Double-click **`Start FRAMEWORK (macOS).command`** (on macOS) or **`Start FRAMEWORK (Windows).bat`** (on Windows) in the repository root. On the first run, it creates a `.venv` for you, installs the dependencies, starts the server, and opens your browser.

### Manual setup (macOS / Linux)

```bash
python3 -m venv .venv
.venv/bin/pip install -r reader/requirements.txt
cd reader
../.venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

`reader/requirements.txt` is a locked list: every package at one exact version, with checksums that `pip` verifies as it installs. The ranges it is compiled from are in `reader/requirements.in`.

### Manual setup (Windows / PowerShell)

```powershell
python -m venv .venv
.\.venv\Scripts\pip install -r reader\requirements.txt
cd reader
..\.venv\Scripts\python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

Once the server is running, open **http://127.0.0.1:8000** in your browser.

On first start nothing is installed yet: you can install any federal framework from the **Library** (U.S. Constitution, U.S. Code, Public Laws, CFR, Federal Register, or Unified Agenda), or start from a domain profile (Safety / OSHA, Environmental, Transportation, Employment & benefits, Elections & government, Food & drugs, Finance). The reader opens as soon as the first framework lands. You can also install frameworks from the CLI:

```bash
cd reader
../.venv/bin/python -m app.constitution          # U.S. Constitution
../.venv/bin/python -m app.usc_build --title <N> # U.S. Code title
../.venv/bin/python -m app.plaw                  # Public Laws
../.venv/bin/python -m app.build --title <N>     # CFR title
../.venv/bin/python -m app.fr_build              # Federal Register archive
../.venv/bin/python -m app.agenda                # Unified Agenda
```

### Setting up the assistant (optional)

Reading, searching, and project dossiers all work without an API key. To use the built-in assistant or optional Perplexity web research, open **Settings → Connections** (`#/settings/keys`) — or copy `reader/.env.example` to `reader/.env` — and add **Ollama Cloud** (`OLLAMA_API_KEY`), **OpenRouter** (`OPENROUTER_API_KEY`), or **Perplexity** (`PERPLEXITY_API_KEY` + enable toggle); `ANTHROPIC_API_KEY` also remains supported via `reader/.env`. Each assistant provider's tool-capable models then appear in the model picker, and token activity is tracked under **Settings → Usage**. Hosted servers can also set `BYOK_ENCRYPTION_KEY` so subscribers may save their own keys on `#/account`.

### Setting up OSHA enforcement news (optional)

The **News** page works out of the box for Federal Register rulemaking. To also see OSHA inspections and penalties on the Enforcement tab, register for a free key at [dataportal.dol.gov/registration](https://dataportal.dol.gov/registration) and add `DOL_API_KEY=…` to `reader/.env`.

---

## Where everything lives

- **`reader/`** — The workstation itself: a FastAPI + SQLite FTS5 backend and a vanilla-JS/TypeScript frontend (sources in `reader/frontend/`, built by Vite into the committed `reader/static/dist/`). See [`reader/README.md`](reader/README.md) for the full user guide and [`reader/API.md`](reader/API.md) if you want to use the HTTP API directly.

  Contributing to the frontend (only then do you need Node 20+): `cd reader/frontend && npm install && npm run watch` beside the uvicorn dev server, then commit the rebuilt `reader/static/dist/` (`.nvmrc` pins the Node version; `tests/test_build_stamp.py` fails if sources and the committed build drift apart).
- **`docs/plans/`** — Historical archive of earlier 10-series design plans (`11`–`51`). **Active planning and roadmap tracking live in Linear (`FRAMEWORK`)**.
- **`docs/operations.md`** — Install, configuration, backup/restore, upgrades, reverse-proxy/TLS, diagnostics, and **hosting for subscribers** (`docker compose`, `hosted.env`); **`docs/security-model.md`** — threat model, inbound protections and the exact outbound data flows.
- **`docs/notes/`** — Lightweight dev notes for ongoing cleanup and follow-ups.
- **`docs/bugs,quirks/`** — Register of federal ingest quirks (duplicate appendix identifiers in Titles 14 and 47, reserved Title 35, loose subpart nesting, and U.S.C. notes).
- **`CLAUDE.md`** — Detailed technical notes for anyone working on the code; **`AGENTS.md`** is the short entry point for coding agents and points back to it; **`CONTRIBUTING.md`** covers development setup and the contribution/licensing process; **`CHANGELOG.md`** records releases.

**Hosting for subscribers.** FRAMEWORK runs on your own computer by default. To run one shared server for paying subscribers (accounts, email verification, Stripe subscriptions, per-account usage cap and admin console) use `FRAMEWORK_HOSTED=1` with the included `Dockerfile` + `docker-compose.yml` + Caddy and `hosted.env.example`; the hosted stack also ships encrypted off-box backups, operator alerting, Terms/Privacy pages and a launch checklist — see `docs/operations.md`. The compose stack's `ingest` sidecar refreshes served corpora on a schedule behind the offline integrity gate (`INGEST_ENABLED=0` turns it off).

*(Generated GovInfo/eCFR URL inventories like `docs/dev/`, `docs/title-29/`, and `docs/title-29-api/` are gitignored and not part of the repository; FRAMEWORK doesn't use them at runtime.)*

## License

FRAMEWORK is free software under the **GNU Affero General Public License, version 3 only** (`AGPL-3.0-only`). Copyright © 2026 Chris Gibson. The full terms are in [`LICENSE`](LICENSE).

You can run, read, modify and share it at no cost. If you distribute a modified version, or offer this program (or a modified version) to others over a network, the AGPL requires you to offer those users the corresponding source code under the same license.

Bundled third-party components — the Geist and Inter fonts (SIL OFL 1.1), and the `marked` and `DOMPurify` libraries inside the frontend bundle — are listed with their licenses in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
