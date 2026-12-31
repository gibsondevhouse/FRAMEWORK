import { SectionOutlineItem, state } from '../state';
import { getJSON } from '../api/client';
import {
  congressYears, lawCitation, lawHref, lawShort, ordinal, PlawLawDetail, PlawText, PlawUscLink, plawLibHref,
} from '../core/plaw';
import {
  formatPlawGroupLabel, formatPlawSectionLabel, plawDisplayHeadings, plawEyebrow, validPlawDate,
} from '../core/plaw_text';
import { currentSectionRef, plawSectionRef } from '../core/projects_store';
import { uscCite } from '../core/usc_label';
import { formatUscDivisionText } from '../core/usc_text';
import { onView } from '../core/view_dispatch';
import { pinButtonHtml } from '../components/pin_pop';
import { bindRail, railHtml, unitName, unitShort, watchRail } from '../components/rail';
import { syncMainTabFromRoute } from '../components/reader_tabs';
import { collectSectionReferences, openRefsLedgerPopover } from '../components/refs_popovers';
import { fillTitleSelect } from '../components/title_switcher';
import { emptyStateHtml, shortDate } from '../components/ui';
import { docStepBtn, setViewHead } from '../components/view_head';
import { copyText, enterView, escapeHtml, icon, lsGet, lsSet, reduceMotion } from '../dom';
import { applyNav, revealActiveCorpusDrawerRow } from '../nav';
import { dom } from '../state_init';
import { createParaToolsController, enhanceDefinedTerms, enhanceDomAnchors, renderViewError } from './doc_utils';
import { recordProvisionVisit } from '../usage';

const PLAW_MODE_KEY = 'plawReadingMode:v1';

function getPlawPreferredMode(): string | null {
  return lsGet(PLAW_MODE_KEY) || null;
}

function savePlawPreferredMode(mode: string): void {
  lsSet(PLAW_MODE_KEY, mode);
}

// --- The Public Law reader: #/law/{id}[/{unit}|/full] ---
// A law reads a section at a time when it is long (like a long U.S. Code section): the rail
// and the header step through SEC. 1, SEC. 2 …, and "See full law" shows all of it. Below
// the text, "Where it went in the U.S. Code" lists the sections it was codified at, added as
// notes to, or cites/amends — links into the U.S. Code reader when that title is installed.

const LINK_GROUPS: Array<{ kind: PlawUscLink['kind']; label: string; pill: string; hint: string }> = [
  { kind: 'codified', label: 'Placed in the U.S. Code at', pill: 'Placed in Code', hint: 'Its margin notes say these sections now hold its text.' },
  { kind: 'note', label: 'Added as notes to', pill: 'Statutory notes', hint: 'Provisions printed as statutory notes under these sections.' },
  { kind: 'reference', label: 'Amends or cites', pill: 'Amends or cites', hint: 'U.S. Code sections its text refers to, usually the ones it amends.' },
];

const PLAW_USC_PREVIEW_LIMIT = 48;

function setLawActiveCorpus(law: PlawLawDetail): void {
  state.activeCorpusId = `us:plaw:${law.congress}`;
  state.activeCorpus = {
    corpus_id: `us:plaw:${law.congress}`,
    tier: 'federal-statute',
    jurisdiction: 'US',
    jurisdiction_label: 'Federal',
    code: lawShort(law),
    name: law.title || 'Public Law',
    desk: 'all',
    agencies: ['U.S. Congress'],
    edition: `${ordinal(law.congress)} Congress`,
    installed: true,
    status_label: 'Installed',
  };
}

function uscChip(l: PlawUscLink, installed: Set<number>): string {
  const label = `${uscCite(l.title)} § ${l.section}`;
  const hay = escapeHtml(label.toLowerCase());
  return installed.has(l.title)
    ? `<a class="citation-chip" data-ref-tier="usc" data-plaw-usc-item data-hay="${hay}" href="#/usc/${l.title}/section/${encodeURIComponent(l.section)}">${escapeHtml(label)}</a>`
    : `<a class="citation-chip is-dim" data-ref-tier="uninstalled" data-plaw-usc-item data-hay="${hay}" href="#/library/usc/${l.title}" title="${escapeHtml(`${uscCite(l.title)} isn’t installed`)}">${escapeHtml(label)}</a>`;
}

export function plawUscPanelHtml(links: PlawUscLink[]): string {
  if (!links.length) return '';
  const installed = new Set((state.installedUscTitles || []).map(t => t.title));
  const counts = new Map<PlawUscLink['kind'], number>();
  for (const l of links) counts.set(l.kind, (counts.get(l.kind) || 0) + 1);
  const activeKinds = LINK_GROUPS.filter(g => (counts.get(g.kind) || 0) > 0);

  const groups = activeKinds.map(g => {
    const ls = links.filter(l => l.kind === g.kind);
    const headChips = ls.slice(0, PLAW_USC_PREVIEW_LIMIT).map(l => uscChip(l, installed)).join('');
    const rest = ls.slice(PLAW_USC_PREVIEW_LIMIT);
    const overflowHtml = rest.length
      ? `<span class="plaw-usc-overflow" hidden>${rest.map(l => uscChip(l, installed)).join('')}</span>`
      : '';
    const moreLabel = `Show all ${ls.length} sections (+${rest.length} more)`;
    const expandBtn = rest.length
      ? `<button type="button" class="inline-link plaw-usc-expand" data-plaw-usc-expand data-more-label="${escapeHtml(moreLabel)}" aria-expanded="false">${escapeHtml(moreLabel)}</button>`
      : '';
    return `<div class="plaw-usc-group" data-plaw-usc-group="${escapeHtml(g.kind)}">
        <h3 class="plaw-usc-head">${escapeHtml(g.label)} <span class="usc-notes-count">${ls.length}</span></h3>
        <p class="plaw-usc-hint">${escapeHtml(g.hint)}</p>
        <div class="story-links">${headChips}${overflowHtml}</div>
        ${expandBtn}
      </div>`;
  }).join('');

  const toolsHtml = links.length >= 8
    ? `<div class="const-notes-tools">
        <input type="search" class="lib-filter const-notes-filter" data-plaw-usc-filter placeholder="Filter U.S. Code sections…" aria-label="Filter U.S. Code sections" autocomplete="off" spellcheck="false">
      </div>`
    : '';

  const catsHtml = activeKinds.length >= 2
    ? `<div class="usc-notes-cats" role="group" aria-label="Filter U.S. Code links by type">
        <button type="button" class="sf-pill is-active" data-plaw-usc-kind="all" aria-pressed="true">All <span class="sf-pill-count">${links.length}</span></button>
        ${activeKinds.map(g => `<button type="button" class="sf-pill" data-plaw-usc-kind="${escapeHtml(g.kind)}" aria-pressed="false">${escapeHtml(g.pill)} <span class="sf-pill-count">${counts.get(g.kind) || 0}</span></button>`).join('')}
      </div>`
    : '';

  return `<section class="usc-notes plaw-usc" id="plaw-usc" data-active-kind="all" aria-label="Where it went in the U.S. Code">
      <div class="const-notes-bar">
        <h2 class="usc-notes-head">Where it went in the U.S. Code <span class="usc-notes-count">${links.length}</span></h2>
        ${toolsHtml}
      </div>
      ${catsHtml}
      ${groups}
      <p class="lib-none plaw-usc-none" aria-live="polite" hidden>No U.S. Code section matches that filter.</p>
    </section>`;
}

function filterPlawUsc(section: HTMLElement): void {
  const activeKind = section.dataset.activeKind || 'all';
  const inp = section.querySelector<HTMLInputElement>('[data-plaw-usc-filter]');
  const q = (inp?.value || '').trim().toLowerCase();
  section.classList.toggle('is-filtering', q.length > 0);
  let totalShown = 0;
  for (const grp of section.querySelectorAll<HTMLElement>('[data-plaw-usc-group]')) {
    const kindOk = activeKind === 'all' || grp.dataset.plawUscGroup === activeKind;
    let grpShown = 0;
    for (const item of grp.querySelectorAll<HTMLElement>('[data-plaw-usc-item]')) {
      const match = kindOk && (!q || (item.dataset.hay || '').includes(q));
      item.hidden = !match;
      if (match) grpShown += 1;
    }
    grp.hidden = !kindOk || grpShown === 0;
    totalShown += grpShown;
  }
  const none = section.querySelector<HTMLElement>('.plaw-usc-none');
  if (none) none.hidden = totalShown > 0;
}

/** Polish rendered Public Law body DOM in place: remove GPO soft hyphens, insert division
 *  banners between structural group changes, upgrade `.plaw-sec-head` into two-tier eyebrows
 *  with de-shouted serif titles, and style the enacting formula & long title cleanly. */
export function enhancePlawBodyDom(regBody: HTMLElement | null, outline: SectionOutlineItem[]): void {
  if (!regBody) return;
  const walker = document.createTreeWalker(regBody, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (node.nodeValue && node.nodeValue.includes('\u00ad')) {
      node.nodeValue = node.nodeValue.replace(/\u00ad/g, '');
    }
  }

  const byKey = new Map(outline.map(u => [u.key, u]));
  let lastGroup = '';
  for (const secEl of regBody.querySelectorAll<HTMLElement>(':scope > section.reg-unit[data-unit]')) {
    const u = byKey.get(secEl.dataset.unit || '');
    const formatted = formatPlawGroupLabel(u?.group_label);
    if (formatted && formatted !== lastGroup) {
      const banner = document.createElement('div');
      banner.className = 'plaw-group-banner';
      banner.innerHTML = `<span class="plaw-group-eyebrow">${escapeHtml(formatted)}</span>`;
      secEl.parentNode?.insertBefore(banner, secEl);
      lastGroup = formatted;
    }
  }

  for (const h2 of regBody.querySelectorAll<HTMLElement>('h2.plaw-sec-head')) {
    const titleSpan = h2.querySelector<HTMLElement>('.plaw-sec-title');
    const titleText = formatUscDivisionText((titleSpan?.textContent || '').trim());
    let rawNum = '';
    if (h2.firstChild && h2.firstChild.nodeType === Node.TEXT_NODE) {
      rawNum = (h2.firstChild.nodeValue || '').trim();
    } else {
      rawNum = (h2.textContent || '').replace(titleSpan?.textContent || '', '').trim();
    }
    const numText = formatPlawSectionLabel(rawNum);
    h2.innerHTML = `<span class="plaw-sec-num">${escapeHtml(numText)}</span>${titleText ? `<span class="plaw-sec-title">${escapeHtml(titleText)}</span>` : ''}`;
  }

  let firstPreamble = true;
  for (const p of regBody.querySelectorAll<HTMLElement>('.plaw-preamble')) {
    const txt = (p.textContent || '').trim();
    if (/^(?:Be it enacted|Resolved) by the Senate/i.test(txt)) {
      p.classList.add('plaw-enacting');
    } else if (firstPreamble && /^(?:An Act|Joint Resolution)/i.test(txt)) {
      p.classList.add('plaw-long-title');
    }
    firstPreamble = false;
  }

  for (const runin of regBody.querySelectorAll<HTMLElement>('.reg-p.lvl-1 > strong.runin')) {
    const txt = (runin.textContent || '').replace(/[.\s]*[—–]+\s*$/, '').replace(/\.\s*$/, '').trim();
    if (txt) runin.textContent = txt;
  }
}

const unitHref = (id: string, key: string): string => lawHref(id, key);

function stepHtml(law: PlawLawDetail, t: PlawText): string {
  const btn = (u: SectionOutlineItem | null, dir: number) => (u
    ? docStepBtn('section', dir, unitHref(law.id, u.key), unitShort(u), formatUscDivisionText(unitName(u)))
    : '');
  const left = btn(t.unit_prev, -1);
  const right = btn(t.unit_next, 1);
  if (!left && !right) return '';
  return `<nav class="doc-step" aria-label="Previous and next">${left}<span class="spacer"></span>${right}</nav>`;
}

function renderLaw(law: PlawLawDetail, t: PlawText, full: boolean): void {
  const reading = t.mode === 'units' && t.unit ? 'units' : 'scroll';
  const outline = t.outline || [];
  const idx = reading === 'units' ? outline.findIndex(u => u.key === t.unit) : -1;
  const cur = idx >= 0 ? outline[idx] : null;
  const cleanOutline = outline.map(u => ({
    ...u,
    title: formatUscDivisionText(u.title || ''),
    group_label: formatPlawGroupLabel(u.group_label) || null,
  }));
  setViewHead(stepHtml(law, t) + railHtml({ id: law.id, outline: cleanOutline, unit: t.unit || '' }, reading, key => unitHref(law.id, key)));
  const short = lawShort(law);
  const cite = lawCitation(law);
  const { title: displayTitle, officialDeck } = plawDisplayHeadings({
    lawId: law.id,
    officialTitle: law.title,
    xmlShortTitle: t.short_title,
  });
  const secCount = outline.filter(u => u.key !== 'preamble' && u.key !== 'text').length;
  const approvedDate = validPlawDate(law.approved_date);
  const metaLine = [secCount >= 2 ? `${secCount} sections` : '', law.statute || ''].filter(Boolean).join(' · ');
  const deckText = officialDeck
    ? (metaLine ? `${officialDeck} — ${metaLine}` : officialDeck)
    : [`${ordinal(law.congress)} Congress`, approvedDate ? `Enacted ${shortDate(approvedDate)}` : '', metaLine].filter(Boolean).join(' · ');

  document.title = `${short}${cur ? ` ${unitShort(cur)}` : ''} — FRAMEWORK`;
  recordProvisionVisit({
    key: `plaw:${law.id}`,
    refTier: 'usc',
    frameworkLabel: 'Public Laws',
    parentLabel: `${ordinal(law.congress)} Congress`,
    parentHref: plawLibHref(law.congress),
    unitLabel: cur ? unitShort(cur) : undefined,
    label: short,
    heading: displayTitle || law.title || '',
    href: cur ? unitHref(law.id, cur.key) : lawHref(law.id),
    visitedAt: Date.now(),
  });
  const plawRef = {
    id: law.id,
    congress: law.congress,
    label: short,
    title: displayTitle,
    cite,
    edition: `${ordinal(law.congress)} Congress`,
  };
  state.currentPlaw = plawRef;
  setLawActiveCorpus(law);
  fillTitleSelect();
  applyNav();

  const sep = '<span class="sep" aria-hidden="true">—</span>';
  const toggle = t.mode !== 'units' ? ''
    : full ? `<a class="btn" href="${lawHref(law.id)}" data-plaw-mode-pref="units">${icon('stack')} Read in parts</a>`
      : `<a class="btn" href="${lawHref(law.id, 'full')}" data-plaw-mode-pref="full">${icon('expand')} See full law</a>`;
  const curGroup = formatPlawGroupLabel(cur?.group_label);
  const banner = cur
    ? `<div class="unit-context"><span>${escapeHtml(curGroup || short)}</span>${sep}<span class="unit-pos">Section ${idx + 1} of ${outline.length}</span></div>`
    : '';
  const head = cur && cur.key !== 'preamble' && cur.label
    ? `<h2 class="plaw-sec-head">${escapeHtml(cur.label)}${cur.title ? ` <span class="plaw-sec-title">${escapeHtml(cur.title)}</span>` : ''}</h2>` : '';
  const links = law.usc || [];
  dom.view.innerHTML = `
    <header class="const-doc-head plaw-doc-head">
      <div class="doc-kicker" data-ref-tier="usc">
        <a href="${plawLibHref(law.congress)}">Public Laws</a>${sep}<a href="${plawLibHref(law.congress)}">${ordinal(law.congress)} Congress (${congressYears(law.congress)})</a>
        ${approvedDate ? `${sep}<span>Signed ${escapeHtml(shortDate(approvedDate))}</span>` : ''}
        ${law.bill ? `${sep}<span>${escapeHtml(law.bill)}</span>` : ''}
      </div>
      <h1 class="doc-title const-unit-title">
        <span class="const-title-eyebrow usc-title-eyebrow">${escapeHtml(plawEyebrow(law))}</span>
        <span class="const-title-name${displayTitle.length > 110 ? ' is-long-title' : ''}">${escapeHtml(displayTitle)}</span>
      </h1>
      <p class="const-doc-deck"><span>${escapeHtml(deckText)}</span><span class="const-doc-cite">${escapeHtml(cite)}</span></p>
    </header>
    <div class="doc-actions">
      ${toggle}
      ${pinButtonHtml(plawSectionRef(plawRef))}
      <button type="button" class="btn" id="plaw-btn-cite" data-plaw-cite="${escapeHtml(cite)}" title="Copy ${escapeHtml(cite)}">${icon('link')} Cite</button>
      <button type="button" class="btn" id="plaw-btn-refs" aria-haspopup="dialog" aria-expanded="false" hidden>${icon('list')} <span>Refs</span></button>
      ${links.length ? `<button type="button" class="btn" id="plaw-jump-usc">${icon('list')} U.S. Code (${links.length})</button>` : ''}
      <div class="spacer"></div>
      <div class="doc-actions-util">
        <button type="button" class="btn" id="btn-copy-link" title="Copy direct link">${icon('link')} Copy link</button>
        <div class="size-ctl" role="group" aria-label="Text size">
          <button type="button" id="font-dec" title="Smaller text" aria-label="Smaller text">A−</button>
          <button type="button" id="font-inc" title="Larger text" aria-label="Larger text">A+</button>
        </div>
      </div>
    </div>
    ${banner}
    <div class="reg-body usc-body plaw-body" id="reg-body">${head}${t.html}</div>
    ${plawUscPanelHtml(links)}
    <p class="plaw-prov">Source: GovInfo, ${escapeHtml(law.provenance?.source_url?.split('#')[0] || 'bulk data')} — SHA-256 ${escapeHtml((law.provenance?.sha256 || '').slice(0, 12))}…</p>`;
  enhancePlawBodyDom(document.getElementById('reg-body'), outline);
  enhanceDefinedTerms(dom.view);
  enhanceDomAnchors(dom.view);
  const refs = collectSectionReferences(dom.view);
  const refsBtn = document.getElementById('plaw-btn-refs');
  if (refsBtn && refs.length) {
    const span = refsBtn.querySelector('span');
    if (span) span.textContent = `Refs ${refs.length}`;
    refsBtn.hidden = false;
  }
  syncMainTabFromRoute({
    kind: 'section',
    tier: 'plaw',
    title: law.congress,
    sectionId: law.id,
    unit: t.unit || (full ? 'full' : null),
    label: short,
    heading: displayTitle,
    href: window.location.hash || (full ? lawHref(law.id, 'full') : lawHref(law.id)),
  });
  enterView();
  bindRail();
  if (reading === 'scroll') watchRail();
}

export function renderPlawDrawerHtml(law: PlawLawDetail, t: PlawText | null): string {
  const outline = t?.outline || [];
  const cur = t?.unit || null;
  let lastGroup: string | null = null;
  const rows = outline.slice(0, 400).map(u => {
    const cleanGroup = formatPlawGroupLabel(u.group_label);
    const groupHead = cleanGroup && cleanGroup !== lastGroup
      ? `<h3 class="dr-label"><span>${escapeHtml(cleanGroup)}</span></h3>` : '';
    lastGroup = cleanGroup || lastGroup;
    const active = cur === u.key;
    const label = [u.label ? formatUscDivisionText(u.label) : '', formatUscDivisionText(u.title || '')].filter(Boolean).join(' — ');
    return `${groupHead}<a class="dr-row${active ? ' is-current' : ''}" href="${unitHref(law.id, u.key)}"${active ? ' aria-current="page"' : ''} title="${escapeHtml(label)}">
        <span class="tier-pip" data-ref-tier="usc" aria-hidden="true"></span><span class="dr-name">${escapeHtml(label || u.key)}</span></a>`;
  }).join('');
  return `<div class="side-filter dr-filter-wrap">
      <input type="search" class="dr-filter" data-dr-filter placeholder="Filter contents…" aria-label="Filter framework contents" autocomplete="off" spellcheck="false">
    </div>
    <div class="dr-scroll">
    <section class="dr-sec">
      <h3 class="dr-label"><span>${escapeHtml(lawShort(law))}</span><span class="dr-count">${outline.length}</span></h3>
      ${rows || '<p class="dr-note">This law is one page.</p>'}
    </section>
    <p class="dr-note" id="dr-filter-empty" hidden>Nothing matches.</p>
    <div class="dr-foot">
      <a class="dr-link" href="${plawLibHref(law.congress)}">${ordinal(law.congress)} Congress</a>
      <a class="dr-link" href="#/">Back to Home</a>
    </div>
  </div>`;
}

export async function loadLawRoute(id: string, view: string | null): Promise<void> {
  const seq = state.routeSeq;
  const signal = state.routeAbort?.signal;
  state.currentSection = null;
  state.currentPart = null;
  state.currentUscSection = null;
  state.currentConstUnit = null;
  state.currentPlaw = null;
  plawParaTools.hide();
  const prefMode = !view ? getPlawPreferredMode() : null;
  const full = view === 'full' || prefMode === 'full';
  const unitQ = full ? '' : `?unit=${encodeURIComponent(view || '')}`;
  try {
    const [law, text] = await Promise.all([
      getJSON<PlawLawDetail>(`/api/plaw/law/${encodeURIComponent(id)}?text=false`, { signal }),
      getJSON<PlawText>(`/api/plaw/law/${encodeURIComponent(id)}/text${unitQ}`, { signal }),
    ]);
    if (seq !== state.routeSeq) return;
    setLawActiveCorpus(law);
    const drawer = document.getElementById('panel-corpus');
    if (drawer) {
      drawer.innerHTML = renderPlawDrawerHtml(law, text);
      revealActiveCorpusDrawerRow();
    }
    renderLaw(law, text, full);
  } catch (err) {
    if ((err as Error)?.name === 'AbortError' || seq !== state.routeSeq) return;
    setViewHead('');
    const msg = err instanceof Error ? err.message : String(err);
    if (/isn't installed|No such law/i.test(msg)) {
      document.title = 'Public Law — FRAMEWORK';
      dom.view.innerHTML = emptyStateHtml({
        title: 'This law isn’t in your library',
        body: 'Public Laws download by Congress from the Library’s Public Laws tab.',
        actionsHtml: `<a class="btn btn-accent" href="#/library/plaw">${icon('download')} Open the Public Laws tab</a>`,
      });
      return;
    }
    renderViewError(dom.view, 'Couldn’t open this law', msg);
  }
}

const plawParaTools = createParaToolsController({
  root: dom.view,
  bodySelector: '.plaw-body',
  paraSelector: '.plaw-body .reg-p[id]:not(.plaw-preamble)',
  isActive: () => Boolean(state.currentPlaw),
  getSectionRef: currentSectionRef,
  allowUnmarked: true,
  citeTitle: 'Copy Public Law citation',
  formatCite: (ref, para, el) => {
    const unitHead = el.closest('.reg-unit')?.querySelector('.plaw-sec-num')?.textContent
      || document.querySelector('.plaw-body > .plaw-sec-head .plaw-sec-num')?.textContent
      || '';
    const secMatch = /^(?:SEC\.?|SECTION)\s+([0-9A-Za-z-]+)\.?$/i.exec(unitHead.trim());
    const secNum = secMatch ? secMatch[1] : '';
    if (secNum) return `${ref.label}, § ${secNum}${para}`;
    return para ? `${ref.label} ${para}` : ref.label;
  },
});

onView('click', async (e: Event) => {
  if (await plawParaTools.handleClick(e)) return;
  const t = e.target as Element | null;
  if (!t) return;
  const modeBtn = t.closest<HTMLElement>('a[data-plaw-mode-pref]');
  if (modeBtn?.dataset.plawModePref) {
    savePlawPreferredMode(modeBtn.dataset.plawModePref);
  }
  const refsBtn = t.closest('#plaw-btn-refs');
  if (refsBtn && state.currentPlaw) {
    openRefsLedgerPopover(refsBtn);
    return;
  }
  const cite = t.closest<HTMLElement>('#plaw-btn-cite');
  if (cite) {
    const text = cite.dataset.plawCite || '';
    await copyText(text, `Copied ${text}`, 'Couldn’t copy the citation');
    return;
  }
  const kindBtn = t.closest<HTMLButtonElement>('[data-plaw-usc-kind]');
  if (kindBtn) {
    const section = kindBtn.closest<HTMLElement>('#plaw-usc');
    if (section) {
      section.dataset.activeKind = kindBtn.dataset.plawUscKind || 'all';
      for (const pill of section.querySelectorAll<HTMLButtonElement>('[data-plaw-usc-kind]')) {
        const active = pill === kindBtn;
        pill.classList.toggle('is-active', active);
        pill.setAttribute('aria-pressed', String(active));
      }
      filterPlawUsc(section);
    }
    return;
  }
  const expBtn = t.closest<HTMLButtonElement>('[data-plaw-usc-expand]');
  if (expBtn) {
    const grp = expBtn.closest<HTMLElement>('.plaw-usc-group');
    const overflow = grp?.querySelector<HTMLElement>('.plaw-usc-overflow');
    if (overflow) {
      const expanded = Boolean(overflow.hidden);
      overflow.hidden = !expanded;
      overflow.classList.toggle('is-expanded', expanded);
      expBtn.setAttribute('aria-expanded', String(expanded));
      expBtn.textContent = expanded ? 'Show fewer' : (expBtn.dataset.moreLabel || 'Show all sections');
    }
    return;
  }
  if (t.closest('#plaw-jump-usc')) {
    document.getElementById('plaw-usc')?.scrollIntoView({ behavior: reduceMotion.matches ? 'auto' : 'smooth', block: 'start' });
  }
});

onView('input', (e: Event) => {
  const inp = (e.target as Element | null)?.closest('[data-plaw-usc-filter]') as HTMLInputElement | null;
  if (!inp) return;
  const section = inp.closest<HTMLElement>('#plaw-usc');
  if (section) filterPlawUsc(section);
});
