import { ConstitutionOutlineItem, ConstitutionStatus } from '../state';
import { getJSON } from '../api/client';
import {
  CONST_AMENDMENT_ERAS, CONST_FULL_HREF, CONST_LANDMARK_CLAUSES, CONST_PREAMBLE_TEXT,
  CONST_SINGLE_ARTICLES_SUMMARY, CONST_START_HREF,
  amendmentName, articleName, constAmendmentStatusNote, constArticleSummary, constGroups,
  constHref, constJob, constSectionShortName, constShortLabel, constUnitClauses, constUnitName, toRoman,
} from '../core/constitution';
import { tabLeadHtml } from '../components/page_shell';
import { landmarksCarouselHtml } from '../components/landmarks_carousel';
import { plural } from '../components/sidebar';
import { fmtBytes, shortDate, statPill } from '../components/ui';
import { escapeHtml, icon } from '../dom';
import { followButtonHtml } from '../core/follows';
import { canManage } from '../core/hosted';
import { libDeskHtml } from './library_usc';

export { initLandmarksCarousel as initConstLandmarksCarousel } from '../components/landmarks_carousel';

// --- Library → Constitution tab (#/library/constitution) ---
// Editorial directory: Preamble epigraph, Landmark Clauses shelf, multi-section branch
// articles (I–IV), grouped single-provision articles (V–VII), era-grouped amendments
// (1 row per amendment with inline § pills), and live full-text/annotation search fallback.

export function constEdition(c: ConstitutionStatus | null): string {
  const cong = c?.meta?.congress;
  return cong ? `House Manual, ${ordinal(Number(cong))} Congress` : '';
}

function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
}

function noteLabel(n: number | undefined): string {
  if (!n) return '';
  return `${n} ${n === 1 ? 'annotation' : 'annotations'}`;
}

export function constStatusPill(c: ConstitutionStatus | null): string {
  const j = constJob();
  if (j) return statPill('busy', j.state === 'running' ? (j.phase || 'Working…') : 'Queued');
  return c?.installed ? statPill('synced', 'Installed') : statPill('uninstalled', 'Not installed');
}

/** The switchboard tab's count and sub line. */
export function constTabCounts(c: ConstitutionStatus | null): { countLabel: string; sub: string } {
  if (!c?.installed) return { countLabel: 'Not installed', sub: 'Articles, amendments and annotations' };
  const amend = new Set(c.outline.filter(u => u.amendment).map(u => u.amendment)).size;
  return { countLabel: `${amend} amendments`, sub: constEdition(c) || 'Installed' };
}

/** Horizontal auto-scrolling shelf of landmark clauses (3:2 landscape, lead card 20% larger). */
export function constLandmarksHtml(c: ConstitutionStatus): string {
  const present = new Set(c.outline.map(u => u.id));
  const items = CONST_LANDMARK_CLAUSES
    .filter(lm => present.has(lm.unitId))
    .map(lm => ({ label: lm.label, cite: lm.cite, why: lm.why, href: constHref(lm.unitId, lm.clause) }));
  return landmarksCarouselHtml({
    id: 'const-landmarks',
    ariaLabel: 'Landmark clauses',
    heading: 'Landmark clauses',
    refTier: 'const',
    items,
  });
}

function jumpPillHtml(href: string, label: string, title: string): string {
  return `<button type="button" class="const-ch-pill" data-const-jump="${escapeHtml(href)}" title="${escapeHtml(title)}">${escapeHtml(label)}</button>`;
}

function unitRowHtml(
  u: ConstitutionOutlineItem,
  opts: { overrideName?: string; displayNum?: string } = {},
): string {
  const name = opts.overrideName ?? constUnitName(u);
  const clauses = constUnitClauses(u.id);
  const amdtName = u.amendment ? amendmentName(u.amendment) : '';
  const hay = [
    u.label,
    name,
    clauses,
    u.amendment ? `amendment ${u.amendment} ${toRoman(u.amendment)} ${amdtName}` : '',
    u.article ? `article ${u.article} ${toRoman(u.article)} ${articleName(u.article)}` : '',
  ].filter(Boolean).join(' ').toLowerCase();
  return `<a class="lib-row is-const-row" href="${constHref(u.id)}" data-hay="${escapeHtml(hay)}">
      <span class="lib-num">${escapeHtml(opts.displayNum ?? u.label)}</span>
      <span class="const-row-body">
        <span class="lib-name">${escapeHtml(name)}</span>
        ${clauses ? `<span class="const-clauses">${escapeHtml(clauses)}</span>` : ''}
      </span>
      <span class="lib-status">${escapeHtml(noteLabel(u.note_count))}</span>
    </a>`;
}

function multiAmendmentRowHtml(num: number, name: string, units: ConstitutionOutlineItem[]): string {
  const statusNote = constAmendmentStatusNote(num);
  const totalNotes = units.reduce((sum, u) => sum + (u.note_count || 0), 0);
  const roman = toRoman(num);
  const secParts = units.map(u => `${u.label} ${constUnitName(u)} ${constSectionShortName(u)} ${constUnitClauses(u.id)}`);
  const hay = `amdt. ${roman} amendment ${num} ${roman} ${name} ${statusNote} ${secParts.join(' ')}`.toLowerCase();
  const pills = units.map(u => {
    const short = constSectionShortName(u);
    const secHay = `${u.label} ${constUnitName(u)} ${short} ${constUnitClauses(u.id)}`.toLowerCase();
    return `<a class="const-sec-pill" href="${constHref(u.id)}" data-sec-hay="${escapeHtml(secHay)}" title="${escapeHtml(`${u.label} — ${constUnitName(u)}`)}">
      <span class="const-sec-num">§ ${u.section}</span><span>${escapeHtml(short)}</span>
    </a>`;
  }).join('');
  return `<div class="lib-row is-const-row is-multi-amdt${statusNote ? ' is-repealed' : ''}" data-hay="${escapeHtml(hay)}">
      <span class="lib-num">Amdt. ${roman}</span>
      <span class="const-row-body">
        <span class="const-amdt-head">
          <span class="lib-name">${escapeHtml(name)}</span>
          ${statusNote ? `<span class="const-repealed-tag">${escapeHtml(statusNote)}</span>` : ''}
        </span>
        <span class="const-sec-pills">${pills}</span>
      </span>
      <span class="lib-status">${escapeHtml(noteLabel(totalNotes))}</span>
    </div>`;
}

export function constChapterKeys(c: ConstitutionStatus): string[] {
  const g = constGroups(c.outline);
  const keys: string[] = [];
  for (const a of g.articles.filter(x => x.units.length > 1)) {
    keys.push(`const:${a.key}`);
  }
  if (g.articles.some(x => x.units.length === 1)) {
    keys.push('const:art-single');
  }
  const amdtNums = new Set(g.amendments.map(a => Number(a.key.replace('amdt', ''))));
  for (const era of CONST_AMENDMENT_ERAS) {
    if (era.numbers.some(n => amdtNums.has(n))) {
      keys.push(`const:era:${era.id}`);
    }
  }
  return keys;
}

export function syncConstFoldAllBtn(scope: ParentNode): void {
  const btn = scope.querySelector<HTMLButtonElement>('[data-const-fold-all]');
  if (!btn) return;
  const desks = [...scope.querySelectorAll<HTMLElement>('#lib-list > .lib-desk, #const-list > .lib-desk')];
  const allCollapsed = desks.length > 0 && desks.every(d => d.classList.contains('is-collapsed'));
  btn.textContent = allCollapsed ? 'Expand all' : 'Collapse all';
  btn.setAttribute('aria-label', allCollapsed ? 'Expand all chapters' : 'Collapse all chapters');
}

export function constContentsHtml(c: ConstitutionStatus, collapsedDesks: Set<string> = new Set()): string {
  const g = constGroups(c.outline);
  const parts: string[] = [];

  if (g.preamble?.units[0]) {
    const pu = g.preamble.units[0];
    const hay = `preamble purposes of the constitution ${CONST_PREAMBLE_TEXT}`.toLowerCase();
    parts.push(`<a class="lib-row const-epigraph" href="${constHref(pu.id)}" data-hay="${escapeHtml(hay)}">
      <span class="const-epi-label">Preamble</span>
      <blockquote class="const-epi-quote">${escapeHtml(CONST_PREAMBLE_TEXT)}</blockquote>
      <span class="lib-status">${escapeHtml(noteLabel(pu.note_count))}</span>
    </a>`);
  }

  const multiArticles = g.articles.filter(a => a.units.length > 1);
  const singleArticles = g.articles.filter(a => a.units.length === 1);

  for (const a of multiArticles) {
    const key = `const:${a.key}`;
    const artNum = a.units[0]!.article!;
    const secs = a.units.map(u => u.section).filter((s): s is number => s != null);
    const spanLabel = secs.length > 1 ? `§§ ${secs[0]}–${secs[secs.length - 1]}` : plural(a.units.length, 'section');
    const pills = a.units.map(u => jumpPillHtml(
      constHref(u.id),
      constShortLabel(u),
      `${u.label} — ${constUnitName(u)}`,
    )).join('');
    parts.push(libDeskHtml({
      key,
      chapter: true,
      kicker: a.label,
      name: a.name,
      ariaLabel: `${a.label} — ${a.name}`,
      count: a.units.length,
      unit: 'section',
      countLabel: spanLabel,
      summary: constArticleSummary(artNum),
      previewPillsHtml: pills,
      bodyHtml: a.units.map(u => unitRowHtml(u, { displayNum: constShortLabel(u) })).join(''),
      collapsed: collapsedDesks.has(key),
    }));
  }

  if (singleArticles.length) {
    const key = 'const:art-single';
    const isMulti = singleArticles.length > 1;
    const firstArt = singleArticles[0]!.units[0]!.article!;
    const lastArt = singleArticles[singleArticles.length - 1]!.units[0]!.article!;
    const kicker = isMulti ? `Articles ${toRoman(firstArt)}–${toRoman(lastArt)}` : singleArticles[0]!.label;
    const title = isMulti ? 'Amendments, Supremacy & Ratification' : singleArticles[0]!.name;
    const ariaLabel = isMulti ? `${kicker} — ${title}` : `${singleArticles[0]!.label} — ${singleArticles[0]!.name}`;
    const summary = isMulti ? CONST_SINGLE_ARTICLES_SUMMARY : constArticleSummary(firstArt);
    const pills = singleArticles.map(a => jumpPillHtml(
      constHref(a.units[0]!.id),
      a.units[0]!.label,
      `${a.label} — ${a.name}`,
    )).join('');
    parts.push(libDeskHtml({
      key,
      chapter: true,
      kicker,
      name: title,
      ariaLabel,
      count: singleArticles.length,
      unit: 'article',
      summary,
      previewPillsHtml: pills,
      bodyHtml: singleArticles.map(a => unitRowHtml(a.units[0]!, { overrideName: a.name })).join(''),
      collapsed: collapsedDesks.has(key),
    }));
  }

  const amdtByNum = new Map(g.amendments.map(a => [Number(a.key.replace('amdt', '')), a]));
  for (const era of CONST_AMENDMENT_ERAS) {
    const eraAmdts = era.numbers
      .map(num => ({ num, grp: amdtByNum.get(num) }))
      .filter((x): x is { num: number; grp: typeof g.amendments[number] } => Boolean(x.grp));
    if (!eraAmdts.length) continue;
    const key = `const:era:${era.id}`;
    const firstNum = eraAmdts[0]!.num;
    const lastNum = eraAmdts[eraAmdts.length - 1]!.num;
    const spanLabel = eraAmdts.length > 1 ? `Amdts. ${toRoman(firstNum)}–${toRoman(lastNum)}` : `Amdt. ${toRoman(firstNum)}`;
    const pills = eraAmdts.map(({ num, grp }) => jumpPillHtml(
      constHref(grp.units[0]!.id),
      toRoman(num),
      `Amendment ${toRoman(num)} — ${grp.name}`,
    )).join('');
    const bodyHtml = eraAmdts.map(({ num, grp }) => (
      grp.units.length === 1
        ? unitRowHtml(grp.units[0]!, { overrideName: grp.name })
        : multiAmendmentRowHtml(num, grp.name, grp.units)
    )).join('');
    parts.push(libDeskHtml({
      id: era.id === 'bill-of-rights' ? 'const-amendments' : undefined,
      key,
      chapter: true,
      kicker: era.years,
      name: era.title,
      ariaLabel: `${era.title} (${era.years})`,
      count: eraAmdts.length,
      unit: 'amendment',
      countLabel: spanLabel,
      summary: era.summary,
      previewPillsHtml: pills,
      bodyHtml,
      collapsed: collapsedDesks.has(key),
    }));
  }

  return parts.join('');
}

/** Shared client-side filter for both #/library/constitution and #/constitution/. */
export function filterConstitutionDirectory(opts: {
  listEl: HTMLElement | null;
  noneEl: HTMLElement | null;
  landmarksEl?: HTMLElement | null;
  ftsEl?: HTMLElement | null;
  query: string;
}): number {
  const { listEl, noneEl, landmarksEl, ftsEl, query } = opts;
  if (!listEl) return 0;
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (landmarksEl) landmarksEl.hidden = words.length > 0;
  const foldBtn = listEl.parentElement?.querySelector<HTMLButtonElement>('[data-const-fold-all]');
  if (foldBtn) foldBtn.hidden = words.length > 0;
  if (words.length === 0 && ftsEl) {
    ftsEl.hidden = true;
    ftsEl.innerHTML = '';
  }

  let shown = 0;
  for (const row of listEl.querySelectorAll<HTMLElement>(':scope > .lib-row')) {
    const ok = words.every(w => (row.dataset.hay || '').includes(w));
    row.hidden = !ok;
    if (ok) shown++;
  }
  for (const desk of listEl.querySelectorAll<HTMLElement>(':scope > .lib-desk')) {
    const rows = [...desk.querySelectorAll<HTMLElement>('.lib-row')];
    let k = 0;
    for (const el of rows) {
      const ok = words.every(w => (el.dataset.hay || '').includes(w));
      el.hidden = !ok;
      for (const pill of el.querySelectorAll<HTMLElement>('.const-sec-pill[data-sec-hay]')) {
        const hit = words.length > 0 && words.every(w => (pill.dataset.secHay || '').includes(w));
        pill.classList.toggle('is-hit', hit);
      }
      if (ok) k++;
    }
    desk.hidden = k === 0;
    desk.classList.toggle('is-filtering', words.length > 0);
    const countEl = desk.querySelector('.lib-desk-count');
    if (countEl) {
      const unit = desk.dataset.unit || 'item';
      const defaultCount = desk.dataset.defaultCount || plural(rows.length, unit);
      countEl.textContent = words.length && k !== rows.length ? `${k} of ${plural(rows.length, unit)}` : defaultCount;
    }
    shown += k;
  }
  if (noneEl) noneEl.hidden = shown > 0;
  return shown;
}

interface ConstSearchHit {
  id: string;
  label: string | null;
  snippet: string;
  kind: 'text' | 'annotation';
}

interface ConstSearchResponse {
  installed: boolean;
  total: number;
  results: ConstSearchHit[];
}

let ftsTimer: ReturnType<typeof setTimeout> | null = null;
let ftsAbort: AbortController | null = null;
let ftsSeq = 0;

/** Debounced `/api/constitution/search?notes=true` fallback for phrases inside text or annotations. */
export function scheduleConstFtsSearch(opts: {
  query: string;
  outline: ConstitutionOutlineItem[];
  ftsEl: HTMLElement | null;
  noneEl: HTMLElement | null;
  localCount: number;
}): void {
  const { query, outline, ftsEl, noneEl, localCount } = opts;
  if (ftsTimer !== null) {
    clearTimeout(ftsTimer);
    ftsTimer = null;
  }
  if (ftsAbort) {
    ftsAbort.abort();
    ftsAbort = null;
  }
  const q = query.trim();
  const seq = ++ftsSeq;
  if (!ftsEl || q.length < 3) {
    if (ftsEl) {
      ftsEl.hidden = true;
      ftsEl.innerHTML = '';
    }
    return;
  }

  ftsTimer = setTimeout(async () => {
    const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
    ftsAbort = ac;
    try {
      const data = await getJSON<ConstSearchResponse>(
        `/api/constitution/search?q=${encodeURIComponent(q)}&notes=true&limit=8`,
        ac ? { signal: ac.signal } : undefined,
      );
      if (seq !== ftsSeq || !ftsEl.isConnected) return;
      const results = data.results || [];
      if (!results.length) {
        ftsEl.hidden = true;
        ftsEl.innerHTML = '';
        if (noneEl) noneEl.hidden = localCount > 0;
        return;
      }
      const byId = new Map(outline.map(u => [u.id, u]));
      const matchTotal = data.total || results.length;
      ftsEl.innerHTML = `<section class="const-fts" aria-label="Matches in text and annotations">
          <div class="const-fts-head">
            <h3 class="const-fts-title">Matches in text &amp; annotations</h3>
            <span class="const-fts-meta">${escapeHtml(`${matchTotal} ${matchTotal === 1 ? 'match' : 'matches'}`)}</span>
          </div>
          <div class="const-fts-list">
            ${results.map(r => {
              const unit = byId.get(r.id);
              const cite = r.label || unit?.label || r.id;
              const title = unit ? constUnitName(unit) : '';
              const snip = escapeHtml(r.snippet || '').replace(/\x02/g, '<mark>').replace(/\x03/g, '</mark>');
              return `<a class="const-fts-row" href="${constHref(r.id)}">
                <span class="const-fts-top">
                  <span class="const-fts-cite">${escapeHtml(cite)}</span>
                  ${title ? `<span class="const-fts-unit">${escapeHtml(title)}</span>` : ''}
                  ${r.kind === 'annotation' ? '<span class="const-fts-kind">Annotation</span>' : ''}
                </span>
                <span class="const-fts-snip">${snip}</span>
              </a>`;
            }).join('')}
          </div>
        </section>`;
      ftsEl.hidden = false;
      if (noneEl) noneEl.hidden = true;
    } catch {
      /* ignore aborted or failed background search */
    }
  }, 180);
}

/** What the Constitution holds, shown before it is installed (names only, no download needed). */
function previewHtml(): string {
  const arts = [1, 2, 3, 4, 5, 6, 7].map(n =>
    `<li><span class="const-pv-num">Article ${toRoman(n)}</span><span class="const-pv-name">${escapeHtml(articleName(n))}</span></li>`).join('');
  const amds = Array.from({ length: 27 }, (_, i) => i + 1).map(n =>
    `<li><span class="const-pv-num">${toRoman(n)}</span><span class="const-pv-name">${escapeHtml(amendmentName(n))}</span></li>`).join('');
  return `<div class="const-preview" aria-label="What the Constitution contains">
      <section><h3 class="const-pv-head">The seven articles</h3><ul class="const-pv-list">${arts}</ul></section>
      <section><h3 class="const-pv-head">The 27 amendments</h3><ul class="const-pv-list is-cols">${amds}</ul></section>
    </div>`;
}

export function constTabHtml(
  c: ConstitutionStatus | null,
  filter: string,
  collapsedDesks: Set<string> = new Set(),
  manageBtnHtml = '',
): string {
  const job = constJob();
  if (!c) {
    return `<div class="empty-state"><h2>The Constitution’s status didn’t load</h2><p>Reload the page to try again.</p></div>`;
  }
  if (!c.installed) {
    return `
      ${tabLeadHtml({
        refTier: 'const',
        kickerHtml: 'Not installed — Under 1 MB',
        title: 'U.S. Constitution',
        subHtml: 'The Preamble, all seven articles, and the 27 amendments, with historical annotations kept separate from the text.',
        actionsHtml: job ? constStatusPill(c)
          : (canManage() ? `<button type="button" class="btn btn-accent" data-act="const-download">${icon('download')} Download</button>` : ''),
      })}
      ${previewHtml()}`;
  }
  const g = constGroups(c.outline);
  const chapterKeys = constChapterKeys(c);
  const allCollapsed = chapterKeys.length > 0 && chapterKeys.every(k => collapsedDesks.has(k));
  const built = c.meta.built_at ? shortDate(c.meta.built_at.slice(0, 10)) : '';
  const bytes = Number(c.meta.xml_bytes || 0);
  const kicker = [
    'Installed',
    constEdition(c),
    bytes ? fmtBytes(bytes) : '',
  ].filter(Boolean).join(' — ');
  const actions = job ? constStatusPill(c)
    : `<a class="btn btn-accent" href="${CONST_FULL_HREF}">${icon('book')} Read</a>`
      + `<a class="btn" href="${CONST_START_HREF}">${icon('info')} Info</a>`
      + followButtonHtml('constitution', 'constitution', 'btn')
      + (canManage()
        ? `<button type="button" class="btn lib-icon-btn" data-act="const-update" aria-label="Check for updates" title="Check for updates">${icon('refresh')}</button>`
          + manageBtnHtml
        : '');
  return `
    ${tabLeadHtml({
      refTier: 'const',
      kickerHtml: escapeHtml(kicker),
      title: 'U.S. Constitution',
      subHtml: escapeHtml([
        built ? `Installed ${built}` : '',
        'Annotations are shown below the text and never mixed into it.',
      ].filter(Boolean).join(' — ')),
      actionsHtml: actions,
    })}
    ${constLandmarksHtml(c)}
    <div class="lib-tools">
      <input class="lib-filter" id="lib-filter" type="search" placeholder="Filter clauses, articles, or search the text…" aria-label="Filter the Constitution" autocomplete="off" spellcheck="false" value="${escapeHtml(filter)}">
      <div class="lib-tools-right">
        <span class="lib-tools-meta">${g.articles.length} articles — ${g.amendments.length} amendments</span>
        <button type="button" class="inline-link const-fold-all" data-const-fold-all aria-label="${allCollapsed ? 'Expand all chapters' : 'Collapse all chapters'}">${allCollapsed ? 'Expand all' : 'Collapse all'}</button>
      </div>
    </div>
    <div class="lib-list" id="lib-list">${constContentsHtml(c, collapsedDesks)}</div>
    <div id="const-fts-box" class="const-fts-wrap" hidden></div>
    <div class="lib-none" id="lib-none" aria-live="polite" hidden>Nothing matches. Try a clause (“commerce”, “habeas”), topic (“speech”), or number (“14”).</div>`;
}
