import { SectionOutlineItem, state, UscCitedBy, UscNoteItem, UscSectionData, UscTitleSummary, UscTreeNodeData } from '../state';
import { fetchUscCitations, fetchUscLevelNotes, fetchUscMeta, fetchUscSection, fetchUscTree } from '../api/client';
import { currentSectionRef, uscSectionRef } from '../core/projects_store';
import { onView } from '../core/view_dispatch';
import { on } from '../core/events';
import { allSystemFrameworks, corpusHashFor } from '../components/corpora';
import { citePop } from '../components/cfr_resolver';
import { pinButtonHtml } from '../components/pin_pop';
import { bindRail, railHtml, unitKind, unitName, unitShort, watchRail } from '../components/rail';
import { syncMainTabFromRoute } from '../components/reader_tabs';
import { collectSectionReferences, openRefsLedgerPopover } from '../components/refs_popovers';
import { fmtSections, shortDate, statPill } from '../components/ui';
import { getJSON } from '../api/client';
import { lawHref, lawShort, PlawLawRow } from '../core/plaw';
import { docStepBtn, setViewHead } from '../components/view_head';
import { enterView, escapeHtml, icon, lsGet, lsSet, plural, reduceMotion, copyText } from '../dom';
import { openPanel, revealActiveCorpusDrawerRow } from '../nav';
import { dom } from '../state_init';
import { createParaToolsController, enhanceDefinedTerms, enhanceDomAnchors, highlightTarget, renderViewError } from './doc_utils';
import { cfrChipsHtml, uscLibHref, uscSectionHref } from './library_usc';
import { isUscAppendix, uscCite, uscTitleLabel } from '../core/usc_label';
import {
  formatUscDivisionText, stripDuplicateUscNoteHeading, uscNoteDisplayHeading,
  uscSectionEyebrow, uscSectionSubhead, uscTitleSummary,
} from '../core/usc_text';
import { loadRecentProvisions, recordProvisionVisit } from '../usage';

const USC_MODE_KEY = 'uscModeByTitle:v1';

function getUscPreferredMode(titleNum: number): string | null {
  try {
    const obj = JSON.parse(lsGet(USC_MODE_KEY) || '{}') as Record<string, string>;
    return obj && typeof obj === 'object' ? (obj[String(titleNum)] || null) : null;
  } catch {
    return null;
  }
}

function saveUscPreferredMode(titleNum: number, mode: string): void {
  try {
    const obj = JSON.parse(lsGet(USC_MODE_KEY) || '{}') as Record<string, string>;
    obj[String(titleNum)] = mode;
    lsSet(USC_MODE_KEY, JSON.stringify(obj));
  } catch { /* ignore storage errors */ }
}

export const uscTitleHref = (title: number): string => `#/usc/${title}/`;
export const uscNodeHref = (title: number, nodeId: string): string => `#/usc/${title}/node/${encodeURIComponent(nodeId)}`;

function findNodeAndParent(
  root: UscTreeNodeData | null | undefined,
  targetId: string,
  ancestors: UscTreeNodeData[] = [],
): { node: UscTreeNodeData; ancestors: UscTreeNodeData[]; siblings: UscTreeNodeData[]; index: number } | null {
  if (!root) return null;
  const kids = root.c || [];
  for (let i = 0; i < kids.length; i++) {
    const child = kids[i];
    if (!child) continue;
    if (child.id === targetId) {
      return { node: child, ancestors, siblings: kids, index: i };
    }
    const hit = findNodeAndParent(child, targetId, [...ancestors, child]);
    if (hit) return hit;
  }
  return null;
}

function clipNotePreview(raw: string, max = 320): string {
  const s = (raw || '').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > 160 ? cut.slice(0, sp) : cut).trimEnd()}…`;
}

const USC_CAT_LABEL: Readonly<Record<string, string>> = {
  statutory: 'Statutory',
  editorial: 'Editorial',
  executive: 'Executive',
};

const USC_CAT_ORDER = ['statutory', 'editorial', 'executive'];

/** Editorial hairline notes ledger for U.S.C. sections and title/chapter notes (QUIRK-006):
 *  category pills, live filter, derived headings, duplicate-heading stripping, and smooth
 *  expand/collapse on long notes or notes carrying revision tables. */
function uscNotesHtml(notes: UscNoteItem[], id: string, title: string): string {
  if (!notes.length) return '';
  const counts = new Map<string, number>();
  for (const n of notes) {
    const cat = (n.category || 'editorial').toLowerCase();
    counts.set(cat, (counts.get(cat) || 0) + 1);
  }
  const orderedCats = [
    ...USC_CAT_ORDER.filter(c => counts.has(c)),
    ...[...counts.keys()].filter(c => !USC_CAT_ORDER.includes(c)),
  ];

  let hasFoldable = false;
  const rowsHtml = notes.map((n, idx) => {
    const cat = (n.category || 'editorial').toLowerCase();
    const catLabel = USC_CAT_LABEL[cat] || (cat.charAt(0).toUpperCase() + cat.slice(1));
    const heading = uscNoteDisplayHeading(n);
    const cleanedHtml = stripDuplicateUscNoteHeading(n.html || '', heading);
    const hasTable = /<table\b/i.test(cleanedHtml);
    const plainText = (n.text || '').replace(/\s+/g, ' ').trim();
    const foldable = hasTable || plainText.length > 520;
    if (foldable) hasFoldable = true;
    const moreLabel = hasTable ? 'Show table & full note' : 'Read full note';
    const previewText = hasTable
      ? (plainText ? clipNotePreview(plainText, 240) : 'Includes a revision table.')
      : clipNotePreview(plainText, 320);
    const hay = `${catLabel} ${heading} ${plainText}`.toLowerCase();

    const bodyHtml = foldable
      ? `<p class="usc-note-preview">${escapeHtml(previewText)}</p>
        <div class="usc-note-extra">
          <div class="usc-note-extra-clip">
            <div class="usc-note-rich">${cleanedHtml}</div>
          </div>
        </div>
        <button type="button" class="inline-link usc-note-toggle" data-usc-note-toggle data-more-label="${escapeHtml(moreLabel)}" aria-expanded="false">${escapeHtml(moreLabel)}</button>`
      : `<div class="usc-note-rich">${cleanedHtml}</div>`;

    return `<article class="usc-note-item${foldable ? ' is-foldable' : ''}" data-note-cat="${escapeHtml(cat)}" data-note-hay="${escapeHtml(hay)}">
      <div class="usc-note-rail">
        <span class="usc-note-badge${cat === 'statutory' ? ' is-statutory' : ''}">${escapeHtml(catLabel)}</span>
        <span class="usc-note-num">Note ${idx + 1}</span>
      </div>
      <div class="usc-note-content">
        <h3 class="usc-note-title">${escapeHtml(heading)}</h3>
        ${bodyHtml}
      </div>
    </article>`;
  }).join('');

  const toolsHtml = (notes.length >= 3 || hasFoldable)
    ? `<div class="const-notes-tools">
        ${notes.length >= 3 ? '<input type="search" class="lib-filter const-notes-filter" data-usc-notes-filter placeholder="Filter notes…" aria-label="Filter notes" autocomplete="off" spellcheck="false">' : ''}
        ${hasFoldable ? '<button type="button" class="inline-link const-notes-fold-all" data-usc-notes-fold-all aria-expanded="false">Expand all</button>' : ''}
      </div>`
    : '';

  const catsHtml = orderedCats.length >= 2
    ? `<div class="usc-notes-cats" role="group" aria-label="Filter notes by category">
        <button type="button" class="sf-pill is-active" data-usc-note-cat="all" aria-pressed="true">All <span class="sf-pill-count">${notes.length}</span></button>
        ${orderedCats.map(cat => {
          const label = USC_CAT_LABEL[cat] || (cat.charAt(0).toUpperCase() + cat.slice(1));
          return `<button type="button" class="sf-pill" data-usc-note-cat="${escapeHtml(cat)}" aria-pressed="false">${escapeHtml(label)} <span class="sf-pill-count">${counts.get(cat) || 0}</span></button>`;
        }).join('')}
      </div>`
    : '';

  return `<section class="usc-notes" id="${escapeHtml(id)}" data-active-cat="all" aria-label="Statutory and editorial notes">
      <div class="const-notes-bar">
        <h2 class="usc-notes-head">${escapeHtml(title)} <span class="usc-notes-count">${notes.length}</span></h2>
        ${toolsHtml}
      </div>
      <p class="usc-notes-src">Statutory notes carry legal force alongside the text; editorial notes are prepared by the Law Revision Counsel.</p>
      ${catsHtml}
      <div class="usc-notes-list">${rowsHtml}</div>
      <p class="lib-none usc-notes-none" aria-live="polite" hidden>No note matches that filter.</p>
    </section>`;
}

function syncUscNotesFoldAll(section: Element): void {
  const btn = section.querySelector<HTMLButtonElement>('[data-usc-notes-fold-all]');
  if (!btn) return;
  const items = [...section.querySelectorAll<HTMLElement>('.usc-note-item.is-foldable:not([hidden])')];
  const allExpanded = items.length > 0 && items.every(el => el.classList.contains('is-expanded'));
  btn.textContent = allExpanded ? 'Collapse all' : 'Expand all';
  btn.setAttribute('aria-expanded', String(allExpanded));
}

function filterUscNotes(section: HTMLElement): void {
  const activeCat = section.dataset.activeCat || 'all';
  const inp = section.querySelector<HTMLInputElement>('[data-usc-notes-filter]');
  const words = (inp?.value || '').toLowerCase().split(/\s+/).filter(Boolean);
  const list = section.querySelector<HTMLElement>('.usc-notes-list');
  const none = section.querySelector<HTMLElement>('.usc-notes-none');
  if (!list) return;
  list.classList.toggle('is-filtering', words.length > 0);
  let shown = 0;
  for (const item of list.querySelectorAll<HTMLElement>('.usc-note-item')) {
    const catOk = activeCat === 'all' || item.dataset.noteCat === activeCat;
    const hay = item.dataset.noteHay || '';
    const textOk = words.every(w => hay.includes(w));
    const ok = catOk && textOk;
    item.hidden = !ok;
    if (ok) shown += 1;
  }
  if (none) none.hidden = shown > 0;
  syncUscNotesFoldAll(section);
}

/** Polish rendered USLM body DOM in place: tidy top-level run-in subsection headings and lift
 *  `.usc-sourceCredit` out of the final reading unit into a dedicated, foldable history footer. */
export function enhanceUscBodyDom(regBody: HTMLElement | null): void {
  if (!regBody) return;
  for (const runin of regBody.querySelectorAll<HTMLElement>('.reg-p.lvl-1 > strong.runin')) {
    const txt = (runin.textContent || '').replace(/[.\s]*[—–]+\s*$/, '').replace(/\.\s*$/, '').trim();
    if (txt) runin.textContent = txt;
  }
  const credits = [...regBody.querySelectorAll<HTMLElement>('.usc-sourceCredit')];
  if (!credits.length) return;
  const bodyWrap = document.createElement('div');
  bodyWrap.className = 'usc-credit-body';
  let totalLen = 0;
  let actCount = 0;
  for (const c of credits) {
    const raw = (c.textContent || '').trim();
    totalLen += raw.length;
    if (raw) actCount += raw.split(';').filter(p => p.trim()).length;
    bodyWrap.appendChild(c);
  }
  const isLong = totalLen > 340;
  const aside = document.createElement('aside');
  aside.className = `usc-credit-block${isLong ? ' is-foldable' : ''}`;
  aside.setAttribute('aria-label', 'Source credit and amendment history');
  const countLabel = actCount > 1 ? `${actCount} enactments & amendments` : (actCount === 1 ? '1 enactment' : '');
  const head = document.createElement('div');
  head.className = 'usc-credit-head';
  head.innerHTML = `<span class="usc-credit-title">Source credit &amp; amendment history</span>${countLabel ? `<span class="usc-credit-meta">${escapeHtml(countLabel)}</span>` : ''}`;
  aside.appendChild(head);
  aside.appendChild(bodyWrap);
  if (isLong) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'inline-link usc-credit-toggle';
    btn.dataset.uscCreditToggle = '1';
    btn.setAttribute('aria-expanded', 'false');
    btn.textContent = 'Show full history';
    aside.appendChild(btn);
  }
  regBody.appendChild(aside);
}

/** Ensure any bare `<table>` inside rendered note HTML sits inside `.table-wrap > table.reg-table`
 *  (defense-in-depth if a running server hasn't reloaded `uslm_html.py` yet). */
export function enhanceUscNoteTables(root: ParentNode | null): void {
  if (!root) return;
  for (const tbl of root.querySelectorAll<HTMLTableElement>('.usc-note-rich table')) {
    tbl.classList.add('reg-table');
    if (!tbl.parentElement?.classList.contains('table-wrap')) {
      const wrap = document.createElement('div');
      wrap.className = 'table-wrap';
      tbl.parentNode?.insertBefore(wrap, tbl);
      wrap.appendChild(tbl);
    }
  }
}

/** Fill the title or chapter page's notes slot (FT-26) once the page has painted; silent on failure. */
async function fillUscLevelNotes(titleNum: number, path: string[], label: string, seq: number, signal?: AbortSignal): Promise<void> {
  const data = await fetchUscLevelNotes(titleNum, path, { signal }).catch(() => null);
  if (seq !== state.routeSeq) return;
  const slot = document.getElementById('usc-level-notes');
  if (slot && data?.notes?.length) {
    slot.innerHTML = uscNotesHtml(data.notes, 'usc-notes', `Notes on ${label}`);
    enhanceUscNoteTables(slot);
  }
}

function nodeStats(n: UscTreeNodeData): { total: number; inactive: number; first: string | null } {
  if (n.t === 'section') return { total: 1, inactive: n.s ? 1 : 0, first: n.s ? null : n.id };
  let total = 0;
  let inactive = 0;
  let first: string | null = null;
  for (const c of n.c || []) {
    const s = nodeStats(c);
    total += s.total;
    inactive += s.inactive;
    if (!first && s.first) first = s.first;
  }
  return { total, inactive, first };
}

function nodeDisplayLabel(n: UscTreeNodeData): string {
  const raw = (n.l || n.id || '').trim();
  return n.t === 'section' ? raw.replace(/^§\s*/, '§ ') : raw;
}

function setUscActiveCorpus(titleNum: number, meta: UscTitleSummary | null): void {
  const id = `us:usc:${titleNum}-u.s.c.`;
  state.activeCorpusId = id;
  state.activeCorpus = {
    corpus_id: id,
    tier: 'federal-statute',
    jurisdiction: 'US',
    jurisdiction_label: 'Federal',
    code: uscCite(titleNum),
    title_num: titleNum,
    name: meta?.title_name || `Title ${titleNum}`,
    desk: 'all',
    agencies: ['U.S. Congress'],
    edition: meta?.release_point || null,
    section_count: meta?.section_count || 0,
    installed: true,
    status_label: 'Installed',
  };
}

async function ensureUscTitleData(titleNum: number, signal?: AbortSignal): Promise<{ meta: UscTitleSummary | null; tree: UscTreeNodeData | null }> {
  let meta = state.installedUscTitles.find(t => t.title === titleNum) || null;
  let tree = state.uscTrees.get(titleNum) || null;
  const [fetchedMeta, fetchedTree] = await Promise.all([
    meta ? Promise.resolve(meta) : fetchUscMeta(titleNum, { signal }),
    tree ? Promise.resolve(tree) : fetchUscTree(titleNum, { signal }),
  ]);
  if (fetchedMeta) meta = fetchedMeta;
  if (fetchedTree) {
    tree = fetchedTree;
    state.uscTrees.set(titleNum, fetchedTree);
  }
  return { meta, tree };
}

function renderUscTitleStart(titleNum: number, meta: UscTitleSummary | null, tree: UscTreeNodeData | null): void {
  setViewHead('');
  document.title = `${uscCite(titleNum)} ${meta?.title_name || `Title ${titleNum}`} — FRAMEWORK`;
  const top = tree?.c || [];
  const firstActive = tree ? nodeStats(tree).first : null;
  const installedCfr = new Set(state.installedTitles.map(t => t.title));
  const citePrefix = uscCite(titleNum);
  const linkedCfr = [...new Set(allSystemFrameworks()
    .filter(c => c.tier === 'federal-statute' && (c.code || '').startsWith(citePrefix))
    .flatMap(c => c.linked_titles || []))]
    .sort((a, b) => a - b);

  const rows = top.map(n => {
    const s = nodeStats(n);
    const num = formatUscDivisionText(nodeDisplayLabel(n));
    const name = formatUscDivisionText(n.d || '');
    const dim = s.total > 0 && s.inactive === s.total;
    const href = n.t === 'section' ? uscSectionHref(titleNum, n.id) : uscNodeHref(titleNum, n.id);
    const status = n.t === 'section'
      ? (n.s ? `<span class="lib-row-note">${escapeHtml(n.s)}</span>` : '')
      : `${escapeHtml(fmtSections(s.total - s.inactive) || 'No active sections')}${s.inactive ? `<span class="lib-row-note">${s.inactive} repealed or omitted</span>` : ''}`;
    return `<a class="lib-row${dim ? ' is-dim' : ''}" href="${href}" data-hay="${escapeHtml(`${num} ${name}`.toLowerCase())}">
      <span class="lib-main"><span class="lib-num">${escapeHtml(num)}</span><span class="lib-name">${escapeHtml(name)}</span></span>
      <span class="lib-status">${status}</span>
    </a>`;
  }).join('');

  const recentProv = loadRecentProvisions().find(p => p.key.startsWith(`usc:${titleNum}:`));
  const primaryAction = recentProv
    ? `<a class="btn btn-sm btn-accent" href="${escapeHtml(recentProv.href)}">${icon('book')} Continue ${escapeHtml(recentProv.label)}</a>`
    : firstActive
      ? `<a class="btn btn-sm btn-accent" href="${uscSectionHref(titleNum, firstActive)}">${icon('book')} Start reading</a>`
      : '';

  const deckBase = uscTitleSummary(titleNum) || 'Permanent federal statutes enacted by Congress.';
  const deckParts = [
    deckBase,
    meta?.positive_law ? 'Positive law' : '',
    meta?.current_through ? `Current through ${meta.current_through}` : '',
  ].filter(Boolean).join(' — ');
  const sep = '<span class="sep" aria-hidden="true">—</span>';

  dom.view.innerHTML = `<div class="ts-front">
    <header class="const-doc-head usc-doc-head cfr-ts-head">
      <div class="doc-kicker" data-ref-tier="usc">
        <a href="#/library/usc">U.S. Code</a>${sep}<span>${escapeHtml(uscCite(titleNum))}</span>${meta?.release_point ? `${sep}<span>Release ${escapeHtml(meta.release_point)}</span>` : ''}${meta?.section_count ? `${sep}<span>${meta.section_count.toLocaleString()} sections</span>` : ''}${sep}${statPill('synced', 'Installed', { bare: true })}
      </div>
      <h1 class="const-unit-title">
        <span class="const-title-eyebrow usc-title-eyebrow">${escapeHtml(`TITLE ${uscTitleLabel(titleNum).toUpperCase()}${isUscAppendix(titleNum) ? ' APPENDIX' : ''} · UNITED STATES CODE`)}</span>
        <span class="const-title-name">${escapeHtml(meta?.title_name || `Title ${titleNum}`)}</span>
      </h1>
      <p class="const-doc-deck">
        <span>${escapeHtml(deckParts)}</span>
        <span class="const-doc-cite">${escapeHtml(uscCite(titleNum))}</span>
      </p>
      <div class="doc-actions">
        ${primaryAction}
        <button type="button" class="btn btn-sm" id="usc-open-contents">${icon('book')} Contents</button>
        <a class="btn btn-sm" href="${uscLibHref(titleNum)}">Title in Library</a>
      </div>
      ${linkedCfr.length ? `<div class="story-links usc-ts-links"><span class="story-links-lbl">Implemented by</span>${cfrChipsHtml(linkedCfr, installedCfr)}</div>` : ''}
    </header>
    <section class="ts-section cfr-ts-dir" aria-label="Contents">
      <div class="ts-sec-flag cfr-ts-dir-head">
        <div class="cfr-ts-dir-title">
          <span class="ts-flag-label">Chapters &amp; Divisions</span>
          <span class="ts-flag-meta">${plural(top.length, 'division')}</span>
        </div>
        <div class="cfr-ts-dir-tools">
          <input class="search-filter-input cfr-ts-filter" id="usc-node-filter" type="search" placeholder="Filter chapters…" aria-label="Filter chapters" autocomplete="off" spellcheck="false">
        </div>
      </div>
      <div class="lib-list" id="usc-node-list">${rows || '<p class="lib-none">No contents found in this title.</p>'}</div>
      <div class="lib-none" id="usc-node-none" aria-live="polite" hidden>Nothing matches that filter.</div>
    </section>
    <div id="usc-level-notes"></div>
  </div>`;
  enterView();
}

function renderUscNode(
  titleNum: number,
  meta: UscTitleSummary | null,
  tree: UscTreeNodeData | null,
  nodeId: string,
): void {
  const hit = findNodeAndParent(tree, nodeId);
  if (!hit) {
    setViewHead('');
    renderViewError(dom.view, 'Chapter not found', `${uscCite(titleNum)} does not contain “${nodeId}”.`);
    return;
  }
  const { node, ancestors, siblings, index } = hit;
  const nodeLabel = formatUscDivisionText(nodeDisplayLabel(node));
  const nodeName = formatUscDivisionText(node.d || '');
  document.title = `${uscCite(titleNum)} ${nodeLabel}${nodeName ? ' ' + nodeName : ''} — FRAMEWORK`;
  const prevSib = index > 0 ? siblings[index - 1] : null;
  const nextSib = index >= 0 && index < siblings.length - 1 ? siblings[index + 1] : null;

  const stepHtml = (prevSib || nextSib)
    ? `<div class="doc-step">${
      prevSib ? docStepBtn('part', -1, uscNodeHref(titleNum, prevSib.id), formatUscDivisionText(nodeDisplayLabel(prevSib)), formatUscDivisionText(prevSib.d || '')) : '<span class="doc-step-spacer"></span>'
    }<span class="doc-step-cur">${escapeHtml(nodeLabel)}</span>${
      nextSib ? docStepBtn('part', 1, uscNodeHref(titleNum, nextSib.id), formatUscDivisionText(nodeDisplayLabel(nextSib)), formatUscDivisionText(nextSib.d || '')) : '<span class="doc-step-spacer"></span>'
    }</div>`
    : '';
  setViewHead(stepHtml);

  const sep = '<span class="sep" aria-hidden="true">—</span>';
  const crumbs = [
    `<a href="${uscTitleHref(titleNum)}">${escapeHtml(uscCite(titleNum))}${meta?.title_name ? ` · ${escapeHtml(meta.title_name)}` : ''}</a>`,
    ...ancestors.map(a => `<a href="${uscNodeHref(titleNum, a.id)}">${escapeHtml(formatUscDivisionText(nodeDisplayLabel(a)))}</a>`),
  ].join(sep);

  const children = node.c || [];
  const rows = children.map(c => {
    const num = c.t === 'section' ? nodeDisplayLabel(c) : formatUscDivisionText(nodeDisplayLabel(c));
    const name = c.t === 'section' ? (c.d || '') : formatUscDivisionText(c.d || '');
    const href = c.t === 'section' ? uscSectionHref(titleNum, c.id) : uscNodeHref(titleNum, c.id);
    const s = c.t === 'section' ? null : nodeStats(c);
    const dim = c.t === 'section' ? Boolean(c.s) : Boolean(s && s.total > 0 && s.inactive === s.total);
    const status = c.t === 'section'
      ? (c.s ? `<span class="lib-row-note">${escapeHtml(c.s)}</span>` : '')
      : `${escapeHtml(fmtSections((s?.total || 0) - (s?.inactive || 0)) || 'No active sections')}`;
    return `<a class="lib-row${dim ? ' is-dim' : ''}" href="${href}" data-hay="${escapeHtml(`${num} ${name}`.toLowerCase())}">
      <span class="lib-main"><span class="lib-num">${escapeHtml(num)}</span><span class="lib-name">${escapeHtml(name)}</span></span>
      <span class="lib-status">${status}</span>
    </a>`;
  }).join('');

  const counts = nodeStats(node);
  const deckParts = [
    counts.total ? plural(counts.total - counts.inactive, 'active section') : '',
    counts.inactive ? `${counts.inactive} repealed or omitted` : '',
    meta?.release_point ? `Release ${meta.release_point}` : '',
  ].filter(Boolean);
  dom.view.innerHTML = `<div class="usc-node-page">
    <header class="const-doc-head usc-doc-head">
      <div class="doc-kicker" data-ref-tier="usc">${crumbs}</div>
      <h1 class="doc-title const-unit-title">
        <span class="const-title-eyebrow usc-title-eyebrow">${escapeHtml(`${uscCite(titleNum).toUpperCase()} · ${nodeLabel.toUpperCase()}`)}</span>
        <span class="const-title-name">${escapeHtml(nodeName || nodeLabel)}</span>
      </h1>
      ${deckParts.length ? `<p class="const-doc-deck"><span>${escapeHtml(deckParts.join(' · '))}</span></p>` : ''}
    </header>
    <div class="doc-actions">
      ${counts.first ? `<a class="btn btn-accent" href="${uscSectionHref(titleNum, counts.first)}">${icon('book')} Start reading</a>` : ''}
      <div class="spacer"></div>
      <div class="doc-actions-util">
        <button type="button" class="btn" id="btn-copy-link" title="Copy direct link">${icon('link')} Copy link</button>
      </div>
    </div>
    <div class="usc-node-tools">
      <input class="lib-filter" id="usc-node-filter" type="search" placeholder="Filter sections and subchapters…" aria-label="Filter sections" autocomplete="off" spellcheck="false">
    </div>
    <div class="lib-list" id="usc-node-list">${rows || '<p class="lib-none">No sections in this division.</p>'}</div>
    <div class="lib-none" id="usc-node-none" aria-live="polite" hidden>Nothing matches that filter.</div>
    <div id="usc-level-notes"></div>
  </div>`;
  enterView();
}

const uscUnitHref = (title: number, id: string, view: string): string => `${uscSectionHref(title, id)}/${encodeURIComponent(view)}`;

/** The pinned header, as the CFR builds it: ‹ section | ‹ unit … unit › | section › in units mode. */
function uscStepHtml(titleNum: number, d: UscSectionData, reading: string): string {
  const secBtn = (s: UscSectionData['prev'], dir: number) => s
    ? docStepBtn('section', dir, uscSectionHref(titleNum, s.id), s.label, s.heading || '')
    : '';
  const unitBtn = (u: SectionOutlineItem | null | undefined, dir: number) => u
    ? docStepBtn(unitKind(u), dir, uscUnitHref(titleNum, d.id, u.key), unitShort(u), unitName(u))
    : '';
  const sep = '<span class="doc-step-sep" aria-hidden="true"></span>';
  const units = reading === 'units';
  const left = [secBtn(d.prev, -1), units ? unitBtn(d.unit_prev, -1) : ''].filter(Boolean).join(sep);
  const right = [units ? unitBtn(d.unit_next, 1) : '', secBtn(d.next, 1)].filter(Boolean).join(sep);
  if (!left && !right) return '';
  return `<nav class="doc-step" aria-label="Previous and next">${left}<span class="spacer"></span>${right}</nav>`;
}

function renderUscSection(titleNum: number, meta: UscTitleSummary | null, d: UscSectionData, full: boolean): void {
  const outline = d.outline || [];
  const reading = d.mode === 'units' && d.unit ? 'units' : 'scroll';
  const unitIdx = reading === 'units' ? outline.findIndex(u => u.key === d.unit) : -1;
  const current = unitIdx >= 0 ? outline[unitIdx] : null;
  setViewHead(uscStepHtml(titleNum, d, reading)
    + railHtml({ id: d.id, outline, unit: d.unit || '' }, reading, key => uscUnitHref(titleNum, d.id, key)));

  // Single-line kicker with clean separators and de-shouted division text.
  const chapter = [...(d.path || [])].reverse().find(p => p.t === 'chapter') || (d.path || [])[0] || null;
  const chapterNum = chapter?.l ? formatUscDivisionText(chapter.l) : '';
  const chapterName = chapter?.d ? formatUscDivisionText(chapter.d) : '';
  const chapterLabel = [chapterNum, chapterName].filter(Boolean).join(' · ');
  const chapterLink = chapter && chapterLabel
    ? (chapter.id ? `<a href="${uscNodeHref(titleNum, chapter.id)}">${escapeHtml(chapterNum || chapterLabel)}</a>` : escapeHtml(chapterNum || chapterLabel))
    : '';
  const label = (d.label || `§ ${d.id}`).replace(/\.\s*$/, '');
  const fullCite = `${uscCite(titleNum)} ${label}`;
  const subhead = uscSectionSubhead({
    titleNum,
    titleName: meta?.title_name,
    path: d.path,
    positiveLaw: meta?.positive_law,
    unitCount: outline.length,
  });
  document.title = `${fullCite}${current ? ' ' + unitShort(current) : ''} — FRAMEWORK`;
  recordProvisionVisit({
    key: `usc:${titleNum}:${d.id}`,
    refTier: 'usc',
    frameworkLabel: uscCite(titleNum),
    parentLabel: chapterLabel || undefined,
    parentHref: chapter?.id ? uscNodeHref(titleNum, chapter.id) : uscTitleHref(titleNum),
    unitLabel: current ? unitShort(current) : undefined,
    label,
    heading: d.heading || '',
    href: current ? uscUnitHref(titleNum, d.id, current.key) : uscSectionHref(titleNum, d.id),
    visitedAt: Date.now(),
  });
  const toggle = d.mode !== 'units' ? ''
    : full ? `<a class="btn" href="${uscSectionHref(titleNum, d.id)}" data-usc-mode-pref="units">${icon('stack')} Read in parts</a>`
    : `<a class="btn" href="${uscUnitHref(titleNum, d.id, 'full')}" data-usc-mode-pref="full">${icon('expand')} See full section</a>`;
  const unitBanner = current
    ? `<div class="unit-context"><span>${escapeHtml(current.label ? `Subdivision ${current.label}` : (current.title || ''))}</span><span class="sep" aria-hidden="true">—</span><span class="unit-pos">Unit ${unitIdx + 1} of ${outline.length}</span></div>`
    : '';

  const notes = d.notes || [];
  const notesHtml = uscNotesHtml(notes, 'usc-notes', 'Notes');
  const sep = '<span class="sep" aria-hidden="true">—</span>';

  dom.view.innerHTML = `
    <header class="const-doc-head usc-doc-head">
      <div class="doc-kicker" data-ref-tier="usc">
        <a href="${uscTitleHref(titleNum)}">${escapeHtml(uscCite(titleNum))}${meta?.title_name ? ` · ${escapeHtml(meta.title_name)}` : ''}</a>${chapterLink ? `${sep}${chapterLink}` : ''}${meta?.release_point ? `${sep}<span>Release ${escapeHtml(meta.release_point)}</span>` : ''}
      </div>
      <h1 class="doc-title const-unit-title">
        <span class="const-title-eyebrow usc-title-eyebrow">${escapeHtml(uscSectionEyebrow(titleNum, label))}</span>
        <span class="const-title-name">${escapeHtml(d.heading || label)}</span>
      </h1>
      <p class="const-doc-deck"><span>${escapeHtml(subhead)}</span><span class="const-doc-cite">${escapeHtml(fullCite)}</span></p>
    </header>

    <div class="doc-actions">
      ${toggle}
      ${chapter?.id ? `<a class="btn" href="${uscNodeHref(titleNum, chapter.id)}" title="Chapter contents">${icon('list')} Chapter</a>` : ''}
      ${pinButtonHtml(uscSectionRef(titleNum, d))}
      <button type="button" class="btn" id="usc-btn-cite" data-usc-cite="${escapeHtml(fullCite)}" title="Copy ${escapeHtml(fullCite)}">${icon('link')} Cite</button>
      ${notes.length ? `<button type="button" class="btn" id="usc-jump-notes">${icon('stack')} Notes (${notes.length})</button>` : ''}
      <button type="button" class="btn" id="usc-btn-cited" aria-haspopup="dialog" aria-expanded="false" hidden>${icon('link')} <span>Cited by</span></button>
      <button type="button" class="btn" id="usc-btn-refs" aria-haspopup="dialog" aria-expanded="false" hidden>${icon('list')} <span>Refs</span></button>
      <button type="button" class="btn" id="usc-btn-laws" aria-haspopup="dialog" aria-expanded="false" hidden>${icon('stack')} <span>Public Laws</span></button>
      <div class="spacer"></div>
      <div class="doc-actions-util">
        <a class="btn" href="/usc/${titleNum}/${encodeURIComponent(d.id)}" target="_blank" rel="noopener" title="Open a printable standalone page">${icon('external')} Standalone</a>
        <button type="button" class="btn" id="btn-copy-link" title="Copy direct link">${icon('link')} Copy link</button>
        <div class="size-ctl" role="group" aria-label="Text size">
          <button type="button" id="font-dec" title="Smaller text" aria-label="Smaller text">A−</button>
          <button type="button" id="font-inc" title="Larger text" aria-label="Larger text">A+</button>
        </div>
      </div>
    </div>

    ${d.status ? `<div class="reserved-note">This section is ${escapeHtml(d.status.toLowerCase())}.</div>` : ''}
    ${unitBanner}
    <div class="reg-body usc-body" id="reg-body">${d.html}</div>
    ${notesHtml}`;
  enhanceUscBodyDom(document.getElementById('reg-body'));
  enhanceDefinedTerms(dom.view);
  enhanceUscNoteTables(dom.view);
  enhanceDomAnchors(dom.view);
  updateUscRefsButton();
  syncMainTabFromRoute({
    kind: 'section',
    tier: 'usc',
    title: titleNum,
    sectionId: d.id,
    unit: d.unit || (full ? 'full' : null),
    label: fullCite,
    heading: d.heading || '',
    href: window.location.hash || (full ? uscUnitHref(titleNum, d.id, 'full') : uscSectionHref(titleNum, d.id)),
  });
  enterView();
  bindRail();
  if (reading === 'scroll') watchRail();
}

function updateUscRefsButton(): void {
  const btn = document.getElementById('usc-btn-refs');
  if (!btn) return;
  const n = collectSectionReferences(dom.view).length;
  const span = btn.querySelector('span');
  if (span) span.textContent = n ? `Refs ${n}` : 'Refs';
  btn.hidden = n === 0;
}

// --- Cited by: U.S. Code sections, CFR sections and CFR parts (Authority) that cite this section ---
const citedCache = new Map<string, UscCitedBy>();

async function fillUscCitedBy(titleNum: number, sectionId: string, seq: number, signal?: AbortSignal): Promise<void> {
  const key = `${titleNum}|${sectionId}`;
  let data = citedCache.get(key) || null;
  if (!data) {
    try { data = await fetchUscCitations(titleNum, sectionId, { signal }); } catch { return; }
    if (data) citedCache.set(key, data);
  }
  if (!data || !data.count || seq !== state.routeSeq || state.currentUscSection?.id !== sectionId) return;
  const btn = document.getElementById('usc-btn-cited');
  if (!btn) return;
  const span = btn.querySelector('span');
  if (span) span.textContent = `Cited by ${data.count}`;
  btn.hidden = false;
}

// --- Enacted by: Public Laws (113th Congress on) that placed, amended or cite this section ---
const lawsCache = new Map<string, PlawLawRow[]>();

on('titles:refreshed', () => {
  citedCache.clear();
  lawsCache.clear();
});

async function fillUscLaws(titleNum: number, sectionId: string, seq: number, signal?: AbortSignal): Promise<void> {
  const key = `${titleNum}|${sectionId}`;
  let rows = lawsCache.get(key) || null;
  if (!rows) {
    try {
      const d = await getJSON<{ installed: boolean; results: PlawLawRow[] }>(
        `/api/plaw/usc/${titleNum}/${encodeURIComponent(sectionId)}`, { signal });
      if (!d.installed) return;
      rows = d.results;
      lawsCache.set(key, rows);
    } catch { return; }
  }
  if (!rows.length || seq !== state.routeSeq || state.currentUscSection?.id !== sectionId) return;
  const btn = document.getElementById('usc-btn-laws');
  if (!btn) return;
  const span = btn.querySelector('span');
  if (span) span.textContent = lawAction(rows).label;
  btn.hidden = false;
}

const LAW_KIND: Record<string, string> = { codified: 'placed it here', note: 'added a note here', reference: 'amends or cites it' };

function lawAction(rows: PlawLawRow[]): { label: string; badge: string } {
  let codified = 0, note = 0;
  for (const r of rows) {
    for (const k of (r.kinds || '').split(',')) {
      if (k === 'codified') codified += 1;
      else if (k === 'note') note += 1;
    }
  }
  if (codified) return { label: `Enacted by ${rows.length}`, badge: 'ENACTED BY' };
  if (note) return { label: `Note added by ${rows.length}`, badge: 'NOTE ADDED BY' };
  return { label: `Cited in ${rows.length}`, badge: 'CITED IN' };
}

function openUscLaws(btn: Element, rows: PlawLawRow[]): void {
  const action = lawAction(rows);
  const html = rows.slice(0, 60).map((l) => {
    const how = (l.kinds || '').split(',').map(k => LAW_KIND[k]).filter(Boolean).join(', ');
    return citedRow(lawHref(l.id), lawShort(l), [l.title || '', l.approved_date ? shortDate(l.approved_date) : '', how].filter(Boolean).join(' — '));
  }).join('');
  citePop.open(btn, `
    <div class="pop-head-row">
      <div class="pop-kicker">${plural(rows.length, 'Public Law')} touch this section</div>
      <span class="peek-badge">${action.badge}</span>
      <button type="button" class="icon-btn pop-close" data-pop-close aria-label="Close Public Laws">${icon('close')}</button>
    </div>
    <div class="refs-ledger-wrap"><div class="refs-ledger-group" data-ref-tier="usc">${html}</div></div>
    <p class="peek-text">From the Public Laws installed on this computer (GovInfo has them from the 113th Congress, 2013, on).</p>
  `, { interactive: true, returnFocus: btn, focusSelector: '.refs-ledger-link', refTier: 'usc' });
}

function citedRow(href: string, code: string, sub: string): string {
  return `<div class="refs-ledger-row"><a class="refs-ledger-link" href="${href}"><span class="refs-ledger-code">${escapeHtml(code)}</span><span class="refs-ledger-sub">${escapeHtml(sub)}</span></a></div>`;
}

function openUscCitedBy(btn: Element, d: UscCitedBy): void {
  const group = (tier: string, label: string, rows: string[]) => rows.length
    ? `<div class="refs-ledger-group" data-ref-tier="${tier}"><div class="refs-ledger-head"><span class="tier-pip" aria-hidden="true"></span><span>${escapeHtml(label)}</span><span class="refs-ledger-count">${rows.length}</span></div>${rows.slice(0, 60).join('')}</div>`
    : '';
  const html = `<div class="refs-ledger-wrap">${[
    group('cfr', 'Regulations written under it (Authority)', d.authority.map(a =>
      citedRow(`#/title/${a.title}/part/${encodeURIComponent(a.part)}`, `${a.title} CFR Part ${a.part}`, 'Authority line cites this section'))),
    group('cross', 'CFR sections citing it', d.cfr.map(c =>
      citedRow(`#/title/${c.title}/section/${encodeURIComponent(c.id)}`, `${c.title} CFR ${c.label}`,
        c.heading + (c.paragraphs.length ? ` — cites ${c.paragraphs.join(', ')}` : '')))),
    group('usc', 'U.S. Code sections citing it', d.usc.map(u =>
      citedRow(uscSectionHref(u.title, u.id), `${uscCite(u.title)} ${u.label}`, u.heading))),
  ].join('')}</div>`;
  citePop.open(btn, `
    <div class="pop-head-row">
      <div class="pop-kicker">Cited by ${plural(d.count, 'item')} in your library</div>
      <span class="peek-badge">CITED BY</span>
      <button type="button" class="icon-btn pop-close" data-pop-close aria-label="Close citing sections">${icon('close')}</button>
    </div>
    ${html}
    <p class="peek-text">Only titles installed on this computer are searched.</p>
  `, { interactive: true, returnFocus: btn, focusSelector: '.refs-ledger-link', refTier: 'usc' });
}

export function renderUscDrawerHtml(titleNum: number): string {
  const tree = state.uscTrees.get(titleNum);
  const top = tree?.c || [];
  const curSection = state.currentUscSection?.id || null;
  const curNode = state.currentUscNode || null;
  const isStart = !curSection && !curNode;

  const chapters = top.map(n => {
    const href = n.t === 'section' ? uscSectionHref(titleNum, n.id) : uscNodeHref(titleNum, n.id);
    const active = curNode === n.id || (curSection && n.t === 'section' && curSection === n.id);
    const label = formatUscDivisionText(nodeDisplayLabel(n));
    const name = formatUscDivisionText(n.d || '');
    const title = name ? ` — ${name}` : '';
    return `<a class="dr-row${active ? ' is-current' : ''}" href="${href}"${active ? ' aria-current="page"' : ''} title="${escapeHtml(label + title)}">
      <span class="tier-pip" data-ref-tier="usc" aria-hidden="true"></span>
      <span class="dr-name">${escapeHtml(label)}${name ? ` — ${escapeHtml(name)}` : ''}</span>
    </a>`;
  }).join('');

  return `<div class="side-filter dr-filter-wrap">
      <input type="search" class="dr-filter" data-dr-filter placeholder="Filter contents…" aria-label="Filter framework contents" autocomplete="off" spellcheck="false">
    </div>
    <div class="dr-scroll">
    <section class="dr-sec">
      <h3 class="dr-label"><span>Framework Navigation</span></h3>
      <a class="dr-row${isStart ? ' is-current' : ''}" href="${uscTitleHref(titleNum)}"${isStart ? ' aria-current="page"' : ''}>
        <span class="tier-pip" data-ref-tier="usc" aria-hidden="true"></span>
        <span class="dr-name">Title ${uscTitleLabel(titleNum)} start page</span>
      </a>
      <a class="dr-row" href="${uscLibHref(titleNum)}">
        <span class="dr-name">Manage in Library</span>${icon('chevronRight')}
      </a>
    </section>
    <section class="dr-sec">
      <h3 class="dr-label"><span>Chapters &amp; Divisions</span><span class="dr-count">${top.length}</span></h3>
      ${chapters || '<p class="dr-note">Loading contents…</p>'}
    </section>
    <p class="dr-note" id="dr-filter-empty" hidden>Nothing matches.</p>
    <div class="dr-foot">
      <a class="dr-link" href="#/library/usc">U.S. Code catalog</a>
      <a class="dr-link" href="#/">Back to Home</a>
    </div>
  </div>`;
}

export async function loadUscRoute(
  titleNum: number,
  opts: { nodeId?: string | null; sectionId?: string | null; view?: string | null; para?: string | null } = {},
): Promise<void> {
  const seq = state.routeSeq;
  const signal = state.routeAbort?.signal;
  state.currentUscTitle = titleNum;
  state.currentUscNode = opts.nodeId || null;
  state.currentUscSection = null;
  state.currentPlaw = null;
  // The CFR reader's section state would otherwise keep its Cite/Pin/⌘D tools pointed at CFR.
  state.currentSection = null;

  const { meta, tree } = await ensureUscTitleData(titleNum, signal);
  if (seq !== state.routeSeq) return;
  if (!meta && !tree) {
    setViewHead('');
    renderViewError(
      dom.view,
      `${uscCite(titleNum)} is not installed`,
      'Download this U.S. Code title in the Library to read it inside FRAMEWORK.',
    );
    return;
  }
  setUscActiveCorpus(titleNum, meta);
  const drawerPanel = document.getElementById('panel-corpus');
  if (drawerPanel) {
    drawerPanel.innerHTML = renderUscDrawerHtml(titleNum);
    revealActiveCorpusDrawerRow();
  }

  if (opts.sectionId) {
    try {
      // Like the CFR: a long section opens its first unit, `/full` the whole text, `/{key}` one
      // unit, and `?p=(b)(1)` the unit holding (b) (falling back to the whole section).
      const prefMode = !opts.view && !opts.para ? getUscPreferredMode(titleNum) : null;
      const full = opts.view === 'full' || prefMode === 'full';
      const pTok = /^\(([0-9A-Za-z]{1,8})\)/.exec(opts.para || '');
      const unit = full ? null : (opts.view || (pTok ? pTok[1]!.toLowerCase() : ''));
      let sec: UscSectionData;
      try {
        sec = await fetchUscSection(titleNum, opts.sectionId, { signal }, unit);
      } catch (err) {
        if (!pTok || opts.view || (err as Error)?.name === 'AbortError') throw err;
        sec = await fetchUscSection(titleNum, opts.sectionId, { signal }, null);
      }
      if (seq !== state.routeSeq) return;
      uscParaTools.hide();
      state.currentUscSection = sec;
      renderUscSection(titleNum, meta, sec, full);
      if (opts.para) highlightTarget(dom.view, opts.para);
      fillUscCitedBy(titleNum, sec.id, seq, signal);
      fillUscLaws(titleNum, sec.id, seq, signal);
      if (drawerPanel) drawerPanel.innerHTML = renderUscDrawerHtml(titleNum);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError' || seq !== state.routeSeq) return;
      setViewHead('');
      renderViewError(
        dom.view,
        'Section not found',
        `${uscCite(titleNum)} § ${opts.sectionId} could not be loaded.`,
      );
    }
    return;
  }

  if (opts.nodeId) {
    renderUscNode(titleNum, meta, tree, opts.nodeId);
    const hit = findNodeAndParent(tree, opts.nodeId);
    if (hit) fillUscLevelNotes(titleNum, [...hit.ancestors.map(a => a.id), hit.node.id], formatUscDivisionText(nodeDisplayLabel(hit.node)) || 'this division', seq, signal);
    return;
  }

  renderUscTitleStart(titleNum, meta, tree);
  fillUscLevelNotes(titleNum, [], `Title ${uscTitleLabel(titleNum)}`, seq, signal);
}

// Cite / Clip on hover, exactly as in the CFR reader, citing "29 U.S.C. § 655(b)(1)".
const uscParaTools = createParaToolsController({
  root: dom.view,
  bodySelector: '.usc-body',
  paraSelector: '.usc-body .reg-p[id]',
  isActive: () => Boolean(state.currentUscSection && !state.currentSection),
  getSectionRef: currentSectionRef,
  citeTitle: 'Copy U.S. Code citation',
});

onView('click', async (e: Event) => {
  if (await uscParaTools.handleClick(e)) return;
  const t = e.target as Element | null;
  if (!t) return;
  if (t.closest('#usc-open-contents')) {
    openPanel('corpus', { focus: true });
    return;
  }
  const modeBtn = t.closest<HTMLElement>('a[data-usc-mode-pref]');
  if (modeBtn && state.currentUscTitle && modeBtn.dataset.uscModePref) {
    saveUscPreferredMode(state.currentUscTitle, modeBtn.dataset.uscModePref);
  }
  const citeBtn = t.closest<HTMLElement>('#usc-btn-cite[data-usc-cite]');
  if (citeBtn) {
    const cite = citeBtn.dataset.uscCite || '';
    if (cite) await copyText(cite, `Copied ${cite}`, 'Couldn’t copy citation');
    return;
  }
  const creditToggle = t.closest<HTMLButtonElement>('[data-usc-credit-toggle]');
  if (creditToggle) {
    const block = creditToggle.closest<HTMLElement>('.usc-credit-block');
    if (block) {
      const expanded = block.classList.toggle('is-expanded');
      creditToggle.setAttribute('aria-expanded', String(expanded));
      creditToggle.textContent = expanded ? 'Show less' : 'Show full history';
    }
    return;
  }
  const noteToggle = t.closest<HTMLButtonElement>('[data-usc-note-toggle]');
  if (noteToggle) {
    const item = noteToggle.closest<HTMLElement>('.usc-note-item');
    const section = noteToggle.closest<HTMLElement>('.usc-notes');
    if (item) {
      const expanded = item.classList.toggle('is-expanded');
      noteToggle.setAttribute('aria-expanded', String(expanded));
      noteToggle.textContent = expanded ? 'Show less' : (noteToggle.dataset.moreLabel || 'Read full note');
      if (section) syncUscNotesFoldAll(section);
    }
    return;
  }
  const foldAllBtn = t.closest<HTMLButtonElement>('[data-usc-notes-fold-all]');
  if (foldAllBtn) {
    const section = foldAllBtn.closest<HTMLElement>('.usc-notes');
    if (section) {
      const items = [...section.querySelectorAll<HTMLElement>('.usc-note-item.is-foldable:not([hidden])')];
      const shouldExpand = !items.every(el => el.classList.contains('is-expanded'));
      for (const item of items) {
        item.classList.toggle('is-expanded', shouldExpand);
        const btn = item.querySelector<HTMLButtonElement>('[data-usc-note-toggle]');
        if (btn) {
          btn.setAttribute('aria-expanded', String(shouldExpand));
          btn.textContent = shouldExpand ? 'Show less' : (btn.dataset.moreLabel || 'Read full note');
        }
      }
      syncUscNotesFoldAll(section);
    }
    return;
  }
  const catBtn = t.closest<HTMLButtonElement>('[data-usc-note-cat]');
  if (catBtn) {
    const section = catBtn.closest<HTMLElement>('.usc-notes');
    if (section) {
      const cat = catBtn.dataset.uscNoteCat || 'all';
      section.dataset.activeCat = cat;
      for (const pill of section.querySelectorAll<HTMLButtonElement>('[data-usc-note-cat]')) {
        const active = pill === catBtn;
        pill.classList.toggle('is-active', active);
        pill.setAttribute('aria-pressed', String(active));
      }
      filterUscNotes(section);
    }
    return;
  }
  if (t.closest('#usc-jump-notes')) {
    document.getElementById('usc-notes')?.scrollIntoView({ behavior: reduceMotion.matches ? 'auto' : 'smooth', block: 'start' });
    return;
  }
  const refsBtn = t.closest('#usc-btn-refs');
  if (refsBtn && state.currentUscSection) { openRefsLedgerPopover(refsBtn, dom.view); return; }
  const lawsBtn = t.closest('#usc-btn-laws');
  if (lawsBtn && state.currentUscSection && state.currentUscTitle) {
    const rows = lawsCache.get(`${state.currentUscTitle}|${state.currentUscSection.id}`);
    if (rows) openUscLaws(lawsBtn, rows);
    return;
  }
  const citedBtn = t.closest('#usc-btn-cited');
  if (citedBtn && state.currentUscSection && state.currentUscTitle) {
    const data = citedCache.get(`${state.currentUscTitle}|${state.currentUscSection.id}`);
    if (data) openUscCitedBy(citedBtn, data);
  }
});

onView('input', (e: Event) => {
  const noteInp = (e.target as Element | null)?.closest('[data-usc-notes-filter]') as HTMLInputElement | null;
  if (noteInp) {
    const section = noteInp.closest<HTMLElement>('.usc-notes');
    if (section) filterUscNotes(section);
    return;
  }
  const inp = (e.target as Element | null)?.closest('#usc-node-filter') as HTMLInputElement | null;
  if (!inp) return;
  const list = document.getElementById('usc-node-list');
  const none = document.getElementById('usc-node-none');
  if (!list) return;
  const q = inp.value.trim().toLowerCase();
  let shown = 0;
  for (const row of list.querySelectorAll<HTMLElement>('.lib-row')) {
    const hay = row.dataset.hay || '';
    const match = !q || hay.includes(q);
    row.hidden = !match;
    if (match) shown++;
  }
  if (none) none.hidden = shown > 0;
});

export { corpusHashFor };
