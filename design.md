# Design: FRAMEWORK — Obsidian Editorial Newsroom

The locked system for the frontend redesign (Hallmark full depth, `frnt-nd-audit.md`).
Every route shares this; the token file is the rule. Change it on purpose.

## System

- Genre: editorial — modern news media outlet (FT / Bloomberg / The Economist / Politico Pro), local-first federal legal intelligence workstation.
- Shape: app — broadsheet front page + editorial desk + publication-grade legal readers.
- Theme: custom (vibe: "obsidian newsprint at a regulatory desk")
- Palette: keep the luminance-balanced system — `--bg #070708` → `--panel #0B0B0D` → `--card #111114` → `--pop #151519`, the 9-tier OKLCH authority colors (`--ref-*`), the editorial brass accent `--accent #E5B84B`. Dark-mode only (`color-scheme: dark`; print stays black-on-white).

## Tokens

`reader/frontend/src/styles/01_tokens.css` is the source of truth. Roles:

```css
:root {
  --sans: "Geist", "Inter Variable", system sans…;   /* UI, metadata, controls, tables */
  --serif: "Iowan Old Style", "New York", "Palatino Linotype", Georgia, serif; /* EVERY page title, headline, reader heading */
  --mono: "Berkeley Mono", ui-monospace, …;           /* citations, section/statute codes, keybindings ONLY */
  --space-1..--space-12: strict 4px scale (4 8 12 16 20 24 32 40 48 56 64 72);
  --line / --line-soft / --line-strong: hairline rules;  /* primary surface separator */
  --r-2..--r-12: radii for interactive controls and popovers only;
}
```

## Surfaces & grid

- Sections are separated by **1px hairlines and column gutters**, not rounded cards. Cards (`--card-bg` + radius) are reserved for interactive widgets, callouts and popovers.
- No card inside a card, ever; drop one containment layer instead.
- No 3px colored side stripes on cards; tier color appears in typography, links and tab rules.
- One masthead system for every route: folio dateline row (hairline below) → serif display title → sub line → actions.
- Section navigation: single-line underline tabs on a horizontal rule; labels never truncate (wrap or widen, never ellipsis).

## Typography

- Display: `--serif`, weight 400, `-0.02em` tracking — every page title, story headline, reader heading, and Constitution/statute body display. No bold sans-serif H1 anywhere.
- UI & metadata: `--sans`, sentence case, **untracked** (no `letter-spacing` cosmetics, no uppercase). No tracked-caps mono eyebrows; no `·` chains — use columns, hairlines, or line breaks.
- Reading body: 16px, line-height ~1.66, measure ≤ 66ch; `.help-footnote` ≤ 68ch.
- `--mono` only for citations, section numbers, statute codes, keybindings. No mono costume labels (`DESK`, `BUNDLE`, `NOTICE`…).
- Status dots strictly for sync state (green on zero installed titles is a bug — fix the predicate, not the dot).

## Composition per route

- **Home `#/`** — asymmetric broadsheet: ticker hero (Lead Briefing across frameworks) + Regulatory Wire band + horizontal Frameworks shelf + resume/work footprint. No carousel-with-dots, no `0 0 0 0` onboarding box. No ~280px void when Ask Claude opens at 1280×800.
- **Newsroom `#/news`** — ranked editorial desk: Lead story (editorial weight, not recency) with a dek, Secondary column, Wire rail. Category tabs = single-line underline tabs with counts; `Unified Agenda` must not orphan onto a second row.
- **Readers** — publication-grade serif-led pages: serif display title, clean clause separation (Constitution Clauses 3–5 never merge into Clause 2; no raw `* * * * * *` GPO asterisks), intact USLM inline tags in Public Laws, correct `Pub. L.` drawer badge.
- **Library / Search / Workspaces / Settings / Help** — same masthead, hairline grids, sentence-case metadata, consistent installed-corpus counts (one source of truth for "N titles / N sections / N B").

## Controls

- Primary: filled (`--brand` ink on `--on-brand`), radius `--r-8`, height 32–36px.
- Secondary: hairline outline or text, same radius and height.
- `--brand-hover: #F5F4F0` (warm-tinted, never pure `#FFFFFF`).

## Motion

- Character: calm. Explicit property transitions only (`color`, `background-color`, `border-color`, `opacity`, `transform`) — never `transition: all`, never animate `width`/`height`.
- No overshoot easing: buttons/tabs use `--ease-out`/`--ease`; `--ease-tactile` is reserved for nothing.
- One reveal at most; under `html[data-motion="less"]` everything ends at once.

## Accessibility & robustness

- `:focus-visible` = instant ≥3:1 `outline` (never a transitioned box-shadow; never suppressed on inputs).
- `html, body { overflow-x: clip }`; no `100vw` sizing.
- Disabled = opacity **plus** `cursor: not-allowed` and muted border/fill.
- Content visible by default; `.js`-scoped or `@starting-style` for anything hidden at rest.
- Sticky table headers offset by `var(--view-head-h)` so they never slide under `#view-head`.
- Color literals only inside `:root` tokens — zero `#fff`/`#000`/`#444` in rules.
- `<meta name="description">` in `index.html`.

## Exports

`reader/frontend/src/styles/01_tokens.css` is the token export. The built bundle is `reader/static/dist/app.css` (Vite). No other design-system export needed.
