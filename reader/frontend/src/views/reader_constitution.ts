import { ConstitutionFullStatus, ConstitutionFullUnit, ConstitutionStatus, ConstitutionUnitData, state } from '../state';
import { getJSON } from '../api/client';
import {
  CONST_AMENDMENT_ERAS, CONST_CHARTER_PARTS, CONST_FULL_HREF, CONST_LIB_HREF, CONST_START_HREF,
  amendmentName, articleName, constCitation, constGroups, constHref, constUnitName,
  fetchConstitution, markAsteriskElisions, splitClauses, toRoman,
} from '../core/constitution';
import { constSectionRef } from '../core/projects_store';
import { ensureFollows, followButtonHtml } from '../core/follows';
import { onView } from '../core/view_dispatch';
import { frameworkLandingHtml } from '../components/framework_landing';
import { pinButtonHtml } from '../components/pin_pop';
import { emptyStateHtml, statPill } from '../components/ui';
import { docStepBtn, setViewHead } from '../components/view_head';
import { copyText, enterView, escapeHtml, icon, reduceMotion } from '../dom';
import { dom } from '../state_init';
import { renderViewError } from './doc_utils';
import {
  constContentsHtml, constEdition, constLandmarksHtml, filterConstitutionDirectory,
  initConstLandmarksCarousel, scheduleConstFtsSearch, syncConstFoldAllBtn,
} from './library_constitution';
import { recordProvisionVisit } from '../usage';

// --- The Constitution reader: #/constitution/ (landing page) and #/constitution/{unitId} ---
// Built like the U.S. Code reader: the drawer lists the articles and amendments, the header
// steps to the previous and next unit, and the page carries Pin (⌘D), Cite and Copy link.
// The text has no paragraph markers, so its numbered clauses are split out where the House
// Manual numbers them ("1 The House … 2 No Person …") and each clause number copies its
// citation ("U.S. Const. art. I, § 2, cl. 2"). Annotations sit below, never in the text.

function setConstActiveCorpus(c: ConstitutionStatus): void {
  state.activeCorpusId = 'us:constitution';
  state.activeCorpus = {
    corpus_id: 'us:constitution',
    tier: 'federal-constitution',
    jurisdiction: 'US',
    jurisdiction_label: 'Federal',
    code: 'U.S. Const.',
    name: 'Constitution of the United States',
    desk: 'all',
    agencies: [],
    edition: c.meta.edition || null,
    section_count: c.unit_count,
    installed: true,
    status_label: 'Installed',
  };
}

function bodyHtml(u: Pick<ConstitutionUnitData, 'label' | 'text' | 'id'>, idPrefix = ''): string {
  const cite = constCitation(u.label);
  return splitClauses(u.text).map(c => {
    // GPO prints its elision markers as a bare line of asterisks; render them as the
    // reader's styled section-break stars instead of a raw "******" paragraph.
    if (/^\s*\*[\s*]+\*?$/.test(c.text)) {
      return '<p class="reg-stars" aria-hidden="true">…</p>';
    }
    // Mid-sentence asterisk ellipses mark omitted (superseded) text: style them quietly.
    const text = markAsteriskElisions(escapeHtml(c.text));
    const clId = idPrefix ? `${idPrefix}cl${c.n}` : `cl${c.n}`;
    return c.n == null
      ? `<p class="const-p">${text}</p>`
      : `<p class="const-p const-clause" id="${clId}"><button type="button" class="const-cl" data-const-cite="${escapeHtml(`${cite}, cl. ${c.n}`)}" title="Copy ${escapeHtml(`${cite}, cl. ${c.n}`)}" aria-label="Clause ${c.n}: copy citation">${c.n}</button>${text}</p>`;
  }).join('');
}

function stepHtml(u: ConstitutionUnitData, c: ConstitutionStatus): string {
  const byId = new Map(c.outline.map(o => [o.id, o]));
  const btn = (id: string | null, dir: number) => {
    const o = id ? byId.get(id) : null;
    return o ? docStepBtn('section', dir, constHref(o.id), o.label, constUnitName(o)) : '';
  };
  const left = btn(u.prev, -1);
  const right = btn(u.next, 1);
  if (!left && !right) return '';
  return `<nav class="doc-step" aria-label="Previous and next">${left}<span class="spacer"></span>${right}</nav>`;
}

function groupLabel(u: Pick<ConstitutionUnitData, 'kind' | 'article' | 'amendment'>): { text: string; href: string } {
  if (u.amendment) return { text: `Amendment ${toRoman(u.amendment)}`, href: CONST_START_HREF };
  if (u.article) return { text: `Article ${toRoman(u.article)} — ${articleName(u.article)}`, href: CONST_START_HREF };
  return { text: 'Preamble', href: CONST_START_HREF };
}

const CONST_HISTORY_TEXT = 'Drafted in Philadelphia in 1787, ratified in 1788, and in force since 1789, the Constitution is the oldest written national charter still governing a country today. It replaced the Articles of Confederation to create a durable federal republic, separates power across three coequal branches, divides authority with the States, and has been formally amended 27 times.';

const CONST_BRIEF_COLUMNS = [
  {
    heading: 'Who relies on it',
    items: [
      { lead: 'Courts & litigators', body: 'Evaluating whether federal laws, executive actions, or state rules violate constitutional limits or individual rights.' },
      { lead: 'Congress & the Executive', body: 'Checking lawmaking, spending, appointment, treaty, and enforcement authority before acting.' },
      { lead: 'Researchers & citizens', body: 'Tracing the plain text behind free speech, due process, equal protection, elections, and federalism.' },
    ],
  },
  {
    heading: 'How it is structured',
    items: [
      { lead: 'Preamble', body: 'Opens the charter with the six civic purposes of the federal union.' },
      { lead: 'Seven Articles', body: 'Establish Congress (I), the Presidency (II), the courts (III), state relations (IV), amendments (V), supremacy (VI), and ratification (VII).' },
      { lead: 'Twenty-seven Amendments', body: 'Appended chronologically from the 1791 Bill of Rights through the 27th Amendment in 1992.' },
    ],
  },
  {
    heading: 'How to read & cite it',
    items: [
      { lead: 'Standard citations', body: 'Click any numbered clause pill inside a unit to copy its Bluebook citation (for example, U.S. Const. art. I, § 8, cl. 3).' },
      { lead: 'Clean source text', body: 'Historical Parliamentarian annotations from the House Manual appear strictly below the text, never mixed into it.' },
      { lead: 'Authority chain', body: 'Every U.S. Code statute and federal regulation ultimately rests on authority granted by this charter.' },
    ],
  },
] as const;

export function constLandingHtml(c: ConstitutionStatus | null): string {
  const installed = Boolean(c?.installed);
  const g = c?.installed ? constGroups(c.outline) : null;
  const articleMap = new Map((g?.articles || []).map(a => [Number(a.key.replace('art', '')), a]));
  const amdtMap = new Map((g?.amendments || []).map(a => [Number(a.key.replace('amdt', '')), a]));
  const preambleUnit = g?.preamble?.units[0] || null;
  const firstUnitId = preambleUnit?.id || c?.outline?.[0]?.id || null;
  const amdt1UnitId = amdtMap.get(1)?.units[0]?.id || null;
  const editionText = c ? constEdition(c) : '';

  const kickerLeftHtml = [
    '<span>U.S. Constitution</span>',
    editionText ? `<span class="sep" aria-hidden="true">—</span><span>${escapeHtml(editionText)}</span>` : '',
  ].filter(Boolean).join('');
  const kickerRightHtml = installed
    ? statPill('synced', 'Installed', { bare: true })
    : statPill('uninstalled', 'Not installed', { bare: true });

  const actionsHtml = installed
    ? [
      `<a class="btn btn-accent" href="${CONST_FULL_HREF}">${icon('book')} Read full Constitution</a>`,
      firstUnitId ? `<a class="btn" href="${constHref(firstUnitId)}">Read by section</a>` : '',
      amdt1UnitId ? `<a class="btn" href="${constHref(amdt1UnitId)}">Bill of Rights</a>` : '',
      followButtonHtml('constitution', 'constitution', 'btn'),
      `<a class="btn" href="${CONST_LIB_HREF}">${icon('grid')} Manage in Library</a>`,
    ].filter(Boolean).join('')
    : `<a class="btn btn-accent" href="${CONST_LIB_HREF}">${icon('download')} Download in Library (under 1 MB)</a>`;

  const charterRowsHtml = CONST_CHARTER_PARTS.map(part => {
    const unitGroup = part.article === null ? g?.preamble : articleMap.get(part.article);
    const firstId = unitGroup?.units[0]?.id || null;
    const countText = unitGroup
      ? (part.article === null
        ? 'Opening statement'
        : `${unitGroup.units.length} ${unitGroup.units.length === 1 ? 'section' : 'sections'}`)
      : (part.article === null ? 'Opening statement' : 'Original charter');
    const inner = `<span class="fw-charter-num">${escapeHtml(part.numLabel)}</span>
      <span class="fw-charter-body">
        <span class="fw-charter-name">${escapeHtml(part.title)}</span>
        <span class="fw-charter-desc">${escapeHtml(part.summary)}</span>
      </span>
      <span class="fw-charter-meta">${escapeHtml(countText)}</span>`;
    return installed && firstId
      ? `<a class="fw-charter-row" href="${constHref(firstId)}">${inner}</a>`
      : `<div class="fw-charter-row">${inner}</div>`;
  }).join('');

  const erasHtml = CONST_AMENDMENT_ERAS.map(era => {
    const chipsHtml = era.numbers.map(num => {
      const roman = toRoman(num);
      const name = amendmentName(num);
      const tip = `Amendment ${roman}${name ? ` — ${name}` : ''}`;
      const unitId = amdtMap.get(num)?.units[0]?.id || null;
      return installed && unitId
        ? `<a class="fw-amdt-chip" href="${constHref(unitId)}" title="${escapeHtml(tip)}">Amdt. ${roman}</a>`
        : `<span class="fw-amdt-chip is-static" title="${escapeHtml(tip)}">Amdt. ${roman}</span>`;
    }).join('');
    return `<div class="fw-era-row">
      <div class="fw-era-top">
        <h3 class="fw-era-title">${escapeHtml(era.title)}</h3>
        <span class="fw-era-years">${escapeHtml(era.years)}</span>
      </div>
      <p class="fw-era-desc">${escapeHtml(era.summary)}</p>
      <div class="fw-era-chips">${chipsHtml}</div>
    </div>`;
  }).join('');

  const charterMeta = installed && g
    ? `${g.articles.length} articles — ${c?.note_count ? `${c.note_count.toLocaleString()} annotations` : 'Ratified 1788'}`
    : 'Preamble & 7 articles — Ratified 1788';
  const amdtMeta = installed && g ? `${g.amendments.length} amendments — 1791–1992` : '27 amendments — 1791–1992';

  const bodyHtml = `
    <section class="fw-band" aria-label="The Original Charter">
      <header class="fw-band-head">
        <h2 class="fw-band-title">The Original Charter</h2>
        <span class="fw-band-meta">${escapeHtml(charterMeta)}</span>
      </header>
      <div class="fw-charter-list">${charterRowsHtml}</div>
    </section>
    <section class="fw-band" aria-label="Amendments by Era">
      <header class="fw-band-head">
        <h2 class="fw-band-title">Amendments by Era</h2>
        <span class="fw-band-meta">${escapeHtml(amdtMeta)}</span>
      </header>
      <div class="fw-era-list">${erasHtml}</div>
    </section>
    ${installed && c ? `<section class="fw-band" aria-label="All provisions">
      <header class="fw-band-head">
        <h2 class="fw-band-title">All provisions</h2>
        <span class="fw-band-meta">${escapeHtml(`${c.unit_count} units`)}</span>
      </header>
      ${constLandmarksHtml(c)}
      <div class="lib-tools">
        <input class="lib-filter" id="const-filter" type="search" placeholder="Filter clauses, articles, or search the text…" aria-label="Filter the Constitution" autocomplete="off" spellcheck="false">
        <div class="lib-tools-right">
          <span class="lib-tools-meta">${escapeHtml(`${g?.articles.length || 0} articles — ${g?.amendments.length || 0} amendments`)}</span>
          <button type="button" class="inline-link const-fold-all" data-const-fold-all aria-label="Collapse all chapters">Collapse all</button>
        </div>
      </div>
      <div class="lib-list" id="const-list">${constContentsHtml(c)}</div>
      <div id="const-fts-box" class="const-fts-wrap" hidden></div>
      <div class="lib-none" id="const-none" aria-live="polite" hidden>Nothing matches. Try a clause (“commerce”, “habeas”), topic (“speech”), or number (“14”).</div>
    </section>` : ''}`;

  return frameworkLandingHtml({
    id: 'const-landing',
    refTier: 'const',
    kickerLeftHtml,
    kickerRightHtml,
    title: 'The Constitution of the United States',
    historyText: CONST_HISTORY_TEXT,
    actionsHtml,
    briefColumns: CONST_BRIEF_COLUMNS,
    bodyHtml,
  });
}

function renderStart(c: ConstitutionStatus | null): void {
  setViewHead('');
  document.title = 'U.S. Constitution — FRAMEWORK';
  dom.view.innerHTML = constLandingHtml(c);
  initConstLandmarksCarousel();
  enterView();
  void ensureFollows();
}

function fullUnitNotesHtml(notes: string[]): string {
  if (!notes.length) return '';
  return `<div class="const-full-notes" aria-label="Annotations">
    <p class="const-full-notes-lbl">Annotations (${notes.length})</p>
    ${notes.map(n => `<div class="usc-note-card"><p>${escapeHtml(n)}</p></div>`).join('')}
  </div>`;
}

function fullConstitutionBodyHtml(units: ConstitutionFullUnit[]): string {
  const preamble = units.find(u => u.kind === 'preamble');
  const articleGroups = new Map<number, ConstitutionFullUnit[]>();
  const amendmentGroups = new Map<number, ConstitutionFullUnit[]>();
  for (const u of units) {
    if (u.amendment) {
      const list = amendmentGroups.get(u.amendment) || [];
      list.push(u);
      amendmentGroups.set(u.amendment, list);
    } else if (u.article) {
      const list = articleGroups.get(u.article) || [];
      list.push(u);
      articleGroups.set(u.article, list);
    }
  }

  const parts: string[] = [];
  if (preamble) {
    parts.push(`<section class="const-full-preamble" id="u-${escapeHtml(preamble.id)}">
      <div class="const-full-art-head">
        <span class="const-full-art-num">Preamble</span>
      </div>
      ${bodyHtml(preamble, `u-${preamble.id}-`)}
      ${fullUnitNotesHtml(preamble.notes || [])}
    </section>`);
  }

  for (const [artNum, artUnits] of [...articleGroups.entries()].sort((a, b) => a[0] - b[0])) {
    const roman = toRoman(artNum);
    const title = articleName(artNum);
    const unitBlocks = artUnits.map(u => {
      const head = u.section != null
        ? `<h3 class="const-full-sec-head" id="u-${escapeHtml(u.id)}"><a class="const-unit-link" href="${constHref(u.id)}">Section ${u.section}</a> <span class="const-full-sec-name">${escapeHtml(constUnitName(u))}</span></h3>`
        : `<div id="u-${escapeHtml(u.id)}"></div>`;
      return `<div class="const-full-unit">${head}${bodyHtml(u, `u-${u.id}-`)}${fullUnitNotesHtml(u.notes || [])}</div>`;
    }).join('');
    parts.push(`<section class="const-full-article" id="art-${artNum}">
      <header class="const-full-art-head">
        <span class="const-full-art-num">Article ${roman}</span>
        ${title ? `<h2 class="const-full-art-title">${escapeHtml(title)}</h2>` : ''}
      </header>
      ${unitBlocks}
    </section>`);
  }

  if (amendmentGroups.size) {
    parts.push(`<div class="const-full-part-head">
      <h2>Amendments to the Constitution</h2>
      <span>1791–1992</span>
    </div>`);
    for (const [amdtNum, amdtUnits] of [...amendmentGroups.entries()].sort((a, b) => a[0] - b[0])) {
      const roman = toRoman(amdtNum);
      const title = amendmentName(amdtNum);
      const repealed = amdtNum === 18 ? ' <span class="const-repealed-tag">Repealed by Amendment XXI</span>' : '';
      const unitBlocks = amdtUnits.map(u => {
        const head = u.section != null
          ? `<h3 class="const-full-sec-head" id="u-${escapeHtml(u.id)}"><a class="const-unit-link" href="${constHref(u.id)}">Section ${u.section}</a> <span class="const-full-sec-name">${escapeHtml(constUnitName(u))}</span></h3>`
          : `<div id="u-${escapeHtml(u.id)}"></div>`;
        return `<div class="const-full-unit">${head}${bodyHtml(u, `u-${u.id}-`)}${fullUnitNotesHtml(u.notes || [])}</div>`;
      }).join('');
      parts.push(`<section class="const-full-article${amdtNum === 18 ? ' is-repealed' : ''}" id="amdt-${amdtNum}">
        <header class="const-full-art-head">
          <span class="const-full-art-num">Amendment ${roman}</span>
          ${title ? `<h2 class="const-full-art-title">${escapeHtml(title)}</h2>` : ''}${repealed}
        </header>
        ${unitBlocks}
      </section>`);
    }
  }
  return parts.join('');
}

function renderFullConstitution(c: ConstitutionFullStatus): void {
  setViewHead('');
  document.title = 'U.S. Constitution — Full Text — FRAMEWORK';
  const sep = '<span class="sep" aria-hidden="true">—</span>';
  const units = c.units || [];
  const totalNotes = units.reduce((sum, u) => sum + (u.notes?.length || 0), 0);
  const firstUnitId = units[0]?.id || 'preamble';
  dom.view.innerHTML = `
    <div class="doc-kicker" data-ref-tier="const">
      <a href="${CONST_START_HREF}">U.S. Constitution</a>${sep}<span>Complete Text</span>
      ${c.meta.edition ? `${sep}<span>${escapeHtml(constEdition(c))}</span>` : ''}
    </div>
    <h1 class="doc-title">The Constitution of the United States</h1>
    <div class="doc-actions">
      <button type="button" class="btn" id="const-btn-cite" data-const-cite="U.S. Const." title="Copy U.S. Const.">${icon('link')} Cite</button>
      ${totalNotes ? `<button type="button" class="btn" id="const-toggle-full-notes" aria-pressed="false">${icon('stack')} Show annotations (${totalNotes})</button>` : ''}
      <a class="btn" href="${CONST_START_HREF}">${icon('list')} Overview</a>
      <a class="btn" href="${constHref(firstUnitId)}">Read by section</a>
      <div class="spacer"></div>
      <div class="doc-actions-util">
        <button type="button" class="btn" id="btn-copy-link" title="Copy direct link">${icon('link')} Copy link</button>
        <div class="size-ctl" role="group" aria-label="Text size">
          <button type="button" id="font-dec" title="Smaller text" aria-label="Smaller text">A−</button>
          <button type="button" id="font-inc" title="Larger text" aria-label="Larger text">A+</button>
        </div>
      </div>
    </div>
    <div class="reg-body const-body const-full-body" id="reg-body">${fullConstitutionBodyHtml(units)}</div>`;
  enterView();
}

function renderUnit(u: ConstitutionUnitData, c: ConstitutionStatus): void {
  setViewHead(stepHtml(u, c));
  const name = constUnitName(u);
  const cite = constCitation(u.label);
  const grp = groupLabel(u);
  document.title = `${cite} — FRAMEWORK`;
  recordProvisionVisit({
    key: `const:${u.id}`,
    refTier: 'const',
    frameworkLabel: 'U.S. Constitution',
    parentLabel: grp.text,
    parentHref: grp.href,
    label: u.label,
    heading: name || '',
    href: `#/constitution/${encodeURIComponent(u.id)}`,
    visitedAt: Date.now(),
  });
  const sep = '<span class="sep" aria-hidden="true">—</span>';
  const notes = u.notes || [];
  const notesHtml = notes.length ? `<section class="usc-notes const-notes" id="const-notes" aria-label="Annotations">
      <h2 class="usc-notes-head">Annotations <span class="usc-notes-count">${notes.length}</span></h2>
      <p class="const-notes-src">Notes by the Parliamentarian of the House, from the House Rules and Manual. They explain how the text has been read; they are not part of it.</p>
      ${notes.map(n => `<div class="usc-note-card"><p>${escapeHtml(n)}</p></div>`).join('')}
    </section>` : '';
  dom.view.innerHTML = `
    <div class="doc-kicker" data-ref-tier="const">
      <a href="${CONST_START_HREF}">U.S. Constitution</a>${sep}<a href="${grp.href}">${escapeHtml(grp.text)}</a>
      ${c.meta.edition ? `${sep}<span>${escapeHtml(constEdition(c))}</span>` : ''}
    </div>
    <h1 class="doc-title">${escapeHtml(u.label)}${name ? ` ${escapeHtml(name)}` : ''}</h1>
    <div class="doc-actions">
      ${pinButtonHtml(constSectionRef(u))}
      <button type="button" class="btn" id="const-btn-cite" data-const-cite="${escapeHtml(cite)}" title="Copy ${escapeHtml(cite)}">${icon('link')} Cite</button>
      ${notes.length ? `<button type="button" class="btn" id="const-jump-notes">${icon('stack')} Annotations (${notes.length})</button>` : ''}
      <a class="btn" href="${CONST_FULL_HREF}">${icon('book')} Full text</a>
      <a class="btn" href="${CONST_START_HREF}">${icon('list')} Overview</a>
      <div class="spacer"></div>
      <div class="doc-actions-util">
        <button type="button" class="btn" id="btn-copy-link" title="Copy direct link">${icon('link')} Copy link</button>
        <div class="size-ctl" role="group" aria-label="Text size">
          <button type="button" id="font-dec" title="Smaller text" aria-label="Smaller text">A−</button>
          <button type="button" id="font-inc" title="Larger text" aria-label="Larger text">A+</button>
        </div>
      </div>
    </div>
    <div class="reg-body const-body" id="reg-body">${bodyHtml(u)}</div>
    ${notesHtml}`;
  enterView();
}

export function renderConstDrawerHtml(c: ConstitutionStatus | null, activeKey: string | null = state.currentConstUnit?.id || null): string {
  const cur = activeKey;
  const g = constGroups(c?.outline || []);
  const row = (href: string, label: string, name: string, active: boolean) =>
    `<a class="dr-row${active ? ' is-current' : ''}" href="${href}"${active ? ' aria-current="page"' : ''} title="${escapeHtml(`${label}${name ? ` — ${name}` : ''}`)}">
      <span class="tier-pip" data-ref-tier="const" aria-hidden="true"></span>
      <span class="dr-name">${escapeHtml(label)}${name ? ` — ${escapeHtml(name)}` : ''}</span>
    </a>`;
  const arts = g.articles.map(a => {
    const active = Boolean(cur && a.units.some(u => u.id === cur));
    return row(constHref(a.units[0]!.id), a.label, a.name, active);
  }).join('');
  const amds = g.amendments.map(a => {
    const active = Boolean(cur && a.units.some(u => u.id === cur));
    return row(constHref(a.units[0]!.id), a.label.replace('Amendment', 'Amdt.'), a.name, active);
  }).join('');
  return `<div class="dr-scroll">
    <section class="dr-sec">
      <h3 class="dr-label"><span>Framework Navigation</span></h3>
      ${row(CONST_START_HREF, 'Overview', '', !cur)}
      ${c?.installed ? row(CONST_FULL_HREF, 'Full Constitution', '', cur === 'full') : ''}
      ${g.preamble ? row(constHref('preamble'), 'Preamble', '', cur === 'preamble') : ''}
      <a class="dr-row" href="${CONST_LIB_HREF}"><span class="dr-name">Manage in Library</span>${icon('chevronRight')}</a>
    </section>
    <section class="dr-sec">
      <h3 class="dr-label"><span>Articles</span><span class="dr-count">${g.articles.length}</span></h3>
      ${arts || '<p class="dr-note">Loading contents…</p>'}
    </section>
    <section class="dr-sec">
      <h3 class="dr-label"><span>Amendments</span><span class="dr-count">${g.amendments.length}</span></h3>
      ${amds}
    </section>
    <div class="dr-foot">
      <a class="dr-link" href="${CONST_LIB_HREF}">Constitution in Library</a>
      <a class="dr-link" href="#/">Back to Home</a>
    </div>
  </div>`;
}

export async function loadConstitutionRoute(unitId: string | null, clauseParam: string | null = null): Promise<void> {
  const seq = state.routeSeq;
  const signal = state.routeAbort?.signal;
  // The CFR and U.S. Code readers' state would otherwise keep Cite/Pin/⌘D pointed at them.
  state.currentSection = null;
  state.currentUscSection = null;
  state.currentConstUnit = null;
  const c = await fetchConstitution();
  if (seq !== state.routeSeq) return;
  const drawer = document.getElementById('panel-corpus');
  if (!unitId) {
    if (c?.installed) setConstActiveCorpus(c);
    if (drawer) drawer.innerHTML = renderConstDrawerHtml(c);
    renderStart(c);
    return;
  }
  if (!c?.installed) {
    setViewHead('');
    document.title = 'U.S. Constitution — FRAMEWORK';
    dom.view.innerHTML = emptyStateHtml({
      title: 'The Constitution isn’t installed',
      body: 'Download it from the Constitution tab in the Library (it takes a few seconds), then come back here.',
      actionsHtml: `<a class="btn btn-accent" href="${CONST_LIB_HREF}">${icon('download')} Open the Constitution tab</a>`,
    });
    return;
  }
  setConstActiveCorpus(c);
  if (unitId === 'full') {
    try {
      const fullData = await getJSON<ConstitutionFullStatus>('/api/constitution?full=true', { signal });
      if (seq !== state.routeSeq) return;
      if (drawer) drawer.innerHTML = renderConstDrawerHtml(fullData, 'full');
      renderFullConstitution(fullData);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError' || seq !== state.routeSeq) return;
      setViewHead('');
      if (drawer) drawer.innerHTML = renderConstDrawerHtml(c, 'full');
      renderViewError(dom.view, 'Couldn’t load full text', 'Reload the page to try again.');
    }
    return;
  }
  try {
    const u = await getJSON<ConstitutionUnitData>(`/api/constitution/unit/${encodeURIComponent(unitId)}`, { signal });
    if (seq !== state.routeSeq) return;
    state.currentConstUnit = u;
    if (drawer) drawer.innerHTML = renderConstDrawerHtml(c);
    renderUnit(u, c);
    if (clauseParam && /^\d+$/.test(clauseParam)) {
      const targetEl = document.getElementById(`cl${clauseParam}`);
      if (targetEl) {
        targetEl.classList.add('is-target');
        targetEl.scrollIntoView({ behavior: reduceMotion.matches ? 'auto' : 'smooth', block: 'center' });
      }
    }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError' || seq !== state.routeSeq) return;
    setViewHead('');
    if (drawer) drawer.innerHTML = renderConstDrawerHtml(c);
    renderViewError(dom.view, 'Not found', `The Constitution has no part called “${unitId}”.`);
  }
}

onView('click', async (e: Event) => {
  const t = e.target as Element | null;
  if (!t) return;
  const citeBtn = t.closest<HTMLElement>('[data-const-cite]');
  if (citeBtn && (state.currentConstUnit || dom.view.querySelector('.const-full-body'))) {
    const cite = citeBtn.dataset.constCite || '';
    await copyText(cite, `Copied ${cite}`, 'Couldn’t copy the citation');
    return;
  }
  const toggleNotesBtn = t.closest<HTMLButtonElement>('#const-toggle-full-notes');
  if (toggleNotesBtn) {
    const body = document.getElementById('reg-body');
    if (body) {
      const show = body.classList.toggle('show-notes');
      toggleNotesBtn.setAttribute('aria-pressed', String(show));
      const countMatch = /\((\d+)\)/.exec(toggleNotesBtn.textContent || '');
      const suffix = countMatch ? ` (${countMatch[1]})` : '';
      toggleNotesBtn.innerHTML = `${icon('stack')} ${show ? 'Hide annotations' : 'Show annotations'}${suffix}`;
    }
    return;
  }
  const jumpBtn = t.closest<HTMLButtonElement>('button.const-ch-pill[data-const-jump]');
  if (jumpBtn) {
    const href = jumpBtn.dataset.constJump || '';
    if (href) {
      if ((e as MouseEvent).metaKey || (e as MouseEvent).ctrlKey) window.open(href, '_blank');
      else window.location.hash = href;
    }
    return;
  }
  const foldAllBtn = t.closest<HTMLButtonElement>('#const-landing button[data-const-fold-all]');
  if (foldAllBtn) {
    const desks = [...dom.view.querySelectorAll<HTMLElement>('#const-list > .lib-desk')];
    const shouldCollapse = !desks.every(d => d.classList.contains('is-collapsed'));
    for (const desk of desks) {
      const btn = desk.querySelector<HTMLButtonElement>('button[data-desk-toggle]');
      desk.classList.toggle('is-collapsed', shouldCollapse);
      if (btn) btn.setAttribute('aria-expanded', String(!shouldCollapse));
    }
    syncConstFoldAllBtn(dom.view);
    return;
  }
  const deskBtn = t.closest<HTMLButtonElement>('#const-list button[data-desk-toggle]');
  if (deskBtn) {
    const desk = deskBtn.closest('.lib-desk');
    if (desk) {
      const nextCollapsed = !desk.classList.contains('is-collapsed');
      desk.classList.toggle('is-collapsed', nextCollapsed);
      deskBtn.setAttribute('aria-expanded', String(!nextCollapsed));
      syncConstFoldAllBtn(dom.view);
    }
    return;
  }
  if (t.closest('#const-jump-notes')) {
    document.getElementById('const-notes')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
});

onView('input', (e: Event) => {
  const inp = (e.target as Element | null)?.closest('#const-filter') as HTMLInputElement | null;
  if (!inp) return;
  const list = document.getElementById('const-list');
  const none = document.getElementById('const-none');
  const ftsEl = document.getElementById('const-fts-box');
  const localCount = filterConstitutionDirectory({
    listEl: list,
    noneEl: none,
    landmarksEl: document.getElementById('const-landmarks'),
    ftsEl,
    query: inp.value,
  });
  void fetchConstitution().then(c => {
    if (c?.installed) {
      scheduleConstFtsSearch({
        query: inp.value,
        outline: c.outline,
        ftsEl,
        noneEl: none,
        localCount,
      });
    }
  });
});
