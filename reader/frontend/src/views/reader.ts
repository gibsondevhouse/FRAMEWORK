import { SectionDocData, state } from '../state';
import { fetchSectionGraph, fetchSectionRaw } from '../api/client';
import { cfrSectionEyebrow, cfrSectionSubhead, cleanCfrHeading } from '../core/cfr_text';
import { currentSectionRef } from '../core/projects_store';
import { onView } from '../core/view_dispatch';
import { citePop, renderResolverPage } from '../components/cfr_resolver';
import { updateChatContext } from '../components/chat';
import { fillNewsActivity, newsActivityButtonHtml } from '../components/news_activity';
import { pinButtonHtml } from '../components/pin_pop';
import { adjustFontSize, bindRail, railHtml, sectionHref, unitShort, unitStepHtml, watchRail } from '../components/rail';
import { syncMainTabFromRoute } from '../components/reader_tabs';
import { collectSectionReferences, openCitedByPopover, openRefsLedgerPopover } from '../components/refs_popovers';
import { clearTreeSelection, partForSection, selectTreeNode } from '../components/sidebar';
import { renderNotFound } from '../components/title_switcher';
import { docStepHtml, setViewHead } from '../components/view_head';
import { cleanInlineLabel, copyText, enterView, escapeHtml, icon, lsGet, lsSet, safeHttpUrl, skeletonHtml } from '../dom';
import { dom } from '../state_init';
import { recordSectionUnit, recordSectionVisit } from '../usage';
import { shortDate } from '../components/ui';
import {
  bindFigureOrientationHandler, createParaToolsController, enhanceCfrSectionDom, enhanceDomAnchors,
  ensureOfflineFigures, highlightTarget, openFigureModal, renderViewError, resolveAnchorTargets, wrapIbrMentions,
} from './doc_utils';

const READING_MODE_KEY = 'readingModeByPart:v1';

function loadReadingModePrefs(): Record<string, string> {
  try {
    const obj = JSON.parse(lsGet(READING_MODE_KEY) || '{}') as unknown;
    return obj && typeof obj === 'object' ? (obj as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function getPreferredPartMode(title: number, part: string | null | undefined): string | null {
  if (!part) return null;
  const prefs = loadReadingModePrefs();
  return prefs[`${title}|${part}`] || null;
}

function savePreferredPartMode(title: number, part: string, mode: string): void {
  if (!part) return;
  const prefs = loadReadingModePrefs();
  prefs[`${title}|${part}`] = mode;
  lsSet(READING_MODE_KEY, JSON.stringify(prefs));
}

export function highlightParagraph(pText: string, delay = 120): void {
  highlightTarget(dom.view, pText, delay);
}

const mainParaTools = createParaToolsController({
  root: dom.view,
  bodySelector: '.reg-body',
  paraSelector: '.reg-body .reg-p[id]',
  isActive: () => Boolean(state.currentSection),
  getSectionRef: currentSectionRef,
});

onView('click', async (e) => {
  if (await mainParaTools.handleClick(e)) return;
  const t = e.target as Element | null;
  if (!t) return;

  if (t.closest('#btn-copy-link')) {
    await copyText(window.location.href, 'Link copied', 'Couldn’t copy the link');
    return;
  }
  const histToggle = t.closest<HTMLButtonElement>('[data-cfr-history-toggle]');
  if (histToggle) {
    const block = histToggle.closest<HTMLElement>('.cfr-history-block');
    if (block) {
      const expanded = block.classList.toggle('is-expanded');
      histToggle.setAttribute('aria-expanded', String(expanded));
      histToggle.textContent = expanded ? 'Collapse' : 'Show full history';
    }
    return;
  }
  const citeBtn = t.closest<HTMLElement>('#cfr-btn-cite[data-cfr-cite]');
  if (citeBtn) {
    const cite = citeBtn.dataset.cfrCite || '';
    if (cite) await copyText(cite, `Copied ${cite}`, 'Couldn’t copy citation');
    return;
  }
  if (t.closest('#font-dec')) { adjustFontSize(-1); return; }
  if (t.closest('#font-inc')) { adjustFontSize(1); return; }

  const modeBtn = t.closest<HTMLElement>('a[data-mode-pref]');
  if (modeBtn && state.currentSection?.part && modeBtn.dataset.modePref) {
    savePreferredPartMode(state.currentTitle, state.currentSection.part, modeBtn.dataset.modePref);
  }

  const citedBtn = t.closest('#btn-cited-by');
  if (citedBtn && state.currentSection) {
    const graphData = state.graphCache.get(`${state.currentTitle}|${state.currentSection.id}`);
    if (graphData) openCitedByPopover(citedBtn, graphData);
    return;
  }

  const refsBtn = t.closest('#btn-refs-ledger');
  if (refsBtn && state.currentSection) {
    openRefsLedgerPopover(refsBtn);
    return;
  }

  if ((e as MouseEvent).altKey) return;
  const localPara = t.closest<HTMLElement>('a.xref-local[data-local-para]');
  if (localPara?.dataset.localPara) {
    e.preventDefault();
    const para = localPara.dataset.localPara;
    const scope = localPara.closest('.full-section') || dom.view;
    if (resolveAnchorTargets(scope, para).length) highlightTarget(scope, para, 0);
    else {
      const href = localPara.getAttribute('href');
      if (href) window.location.hash = href;
    }
    return;
  }
  const figLink = t.closest('a.reg-figure:not(.is-broken)');
  if (figLink && dom.view.contains(figLink)) {
    e.preventDefault();
    openFigureModal(figLink);
  }
});

function updateRefsLedgerButton(): void {
  const btn = document.getElementById('btn-refs-ledger');
  if (!btn) return;
  const items = collectSectionReferences();
  const span = btn.querySelector('span');
  if (span) span.textContent = items.length ? `Refs ${items.length}` : 'Refs';
  btn.hidden = items.length === 0;
}

async function fillSectionGraph(titleNum: number, sectionId: string, seq: number, signal?: AbortSignal): Promise<void> {
  let data;
  try {
    data = await fetchSectionGraph(titleNum, sectionId, { signal });
  } catch {
    return;
  }
  if (!data || seq !== state.routeSeq || !state.currentSection || state.currentSection.id !== sectionId) return;

  if (data.cited_by_count > 0) {
    const btn = document.getElementById('btn-cited-by');
    if (btn) {
      const span = btn.querySelector('span');
      if (span) span.textContent = `Cited by ${data.cited_by_count}`;
      btn.hidden = false;
    }
  }
  if (data.ibr && data.ibr.length) {
    wrapIbrMentions(dom.view, data.ibr);
    updateRefsLedgerButton();
  }
}

export async function loadSection(sectionId: string, params?: URLSearchParams | null, view?: string | null): Promise<void> {
  mainParaTools.hide();
  citePop.close(false);
  state.currentPlaw = null;
  const knownPart = partForSection(sectionId);
  const prefMode = !view && !params?.get('p') && knownPart ? getPreferredPartMode(state.currentTitle, knownPart) : null;
  const full = view === 'full' || prefMode === 'full';
  const pClause = params && /^\(([a-z])\)/.exec(params.get('p') || '');
  const unit = full ? null : (view || (pClause ? pClause[1]! : ''));
  const sameSection = Boolean(state.currentSection && state.currentSection.id === sectionId && !dom.view.querySelector('.loading'));
  if (!sameSection) dom.view.innerHTML = skeletonHtml('doc', 'Loading section ' + sectionId + '…');
  try {
    const qs = unit === null ? '' : '?unit=' + encodeURIComponent(unit);
    const seq = state.routeSeq;
    const signal = state.routeAbort?.signal;
    const res = await fetchSectionRaw(state.currentTitle, sectionId, qs, { signal });
    if (seq !== state.routeSeq) return;
    if (!res.ok) {
      if (state.metaInfo?.partial && /^\d+[a-z]?(?:\.\d+.*)?$/i.test(sectionId)) {
        clearTreeSelection();
        setViewHead('');
        await renderResolverPage(dom.view, {
          title: state.currentTitle,
          section: sectionId,
          para: params ? params.get('p') : null,
        });
        return;
      }
      renderNotFound();
      return;
    }
    const data = (await res.json()) as SectionDocData;
    if (seq !== state.routeSeq) return;
    state.currentSection = data;
    state.currentPart = data.part;
    updateChatContext();

    const reading = data.mode === 'units' && data.unit ? 'units' : 'scroll';
    const outline = data.outline || [];
    const unitIdx = reading === 'units' ? outline.findIndex(u => u.key === data.unit) : -1;
    const current = unitIdx >= 0 ? outline[unitIdx] : null;
    const rawHeading = cleanInlineLabel(data.section_title || data.title_label || '');
    const heading = cleanCfrHeading(rawHeading) || rawHeading;
    const label = cleanInlineLabel(data.label);
    const cleanLblNoDot = label.replace(/\.+$/, '').trim();
    const fullCite = `${state.currentTitle} CFR ${cleanLblNoDot}`;
    const eyebrow = cfrSectionEyebrow(state.currentTitle, label, data.part, data.kind);
    const subhead = cfrSectionSubhead({
      titleNum: state.currentTitle,
      titleName: state.metaInfo?.name || null,
      part: data.part,
      path: data.path,
      unitCount: outline.length,
    });
    document.title = `${label}${current ? ' ' + unitShort(current) : ''} — Title ${state.currentTitle}`;
    setViewHead((reading === 'units' ? unitStepHtml(data) : docStepHtml(data.part || '', data.prev, data.next)) + railHtml(data, reading));

    const sep = '<span class="sep" aria-hidden="true">—</span>';
    const partLink = data.part ? `<a href="#/part/${encodeURIComponent(data.part)}">Part ${escapeHtml(data.part)}</a>` : '';
    let unitBannerHtml = '';
    if (current) {
      const unitLabel = current.group && current.kind === 'chapter'
        ? `${current.group_label} — ${current.group_title || ''}`
        : `${current.label ? `Clause ${current.label}` : (current.title || '')}`;
      unitBannerHtml = `<div class="unit-context"><span>${escapeHtml(unitLabel)}</span><span class="sep" aria-hidden="true">—</span><span class="unit-pos">Unit ${unitIdx + 1} of ${outline.length}</span></div>`;
    }

    const fullPart = data.part ? `<a class="btn" href="#/part/${encodeURIComponent(data.part)}/full?from=${encodeURIComponent(data.id)}">${icon('list')} See full part</a>` : '';
    const toggle = data.mode !== 'units' ? ''
      : full ? `<a class="btn" href="${sectionHref(data.id)}" data-mode-pref="units">${icon('stack')} Read in parts</a>`
      : `<a class="btn" href="${sectionHref(data.id, 'full')}" data-mode-pref="full">${icon('expand')} See full section</a>`;
    const ecfrHref = safeHttpUrl(data.ecfr_url);
    const unknownNames = data.unknown_tags ? Object.keys(data.unknown_tags) : [];
    const unknownNote = unknownNames.length
      ? `<div class="unknown-tags-note" role="note">Unrecognized markup (${unknownNames.map(escapeHtml).join(', ')}) — affected passages render as plain text.</div>`
      : '';
    const titleName = cleanCfrHeading(state.metaInfo?.name || '');
    const edShort = data.edition ? (shortDate(data.edition) || data.edition) : '';
    dom.view.innerHTML = `
      <header class="const-doc-head cfr-doc-head">
        <div class="doc-kicker" data-ref-tier="cfr">
          <a href="#/title/${state.currentTitle}/">${state.currentTitle} CFR${titleName ? ` · ${escapeHtml(titleName)}` : ''}</a>${partLink ? `${sep}${partLink}` : ''}${edShort ? `${sep}<span>Edition ${escapeHtml(edShort)}</span>` : ''}
        </div>
        <h1 class="const-unit-title">
          <span class="const-title-eyebrow cfr-title-eyebrow">${escapeHtml(eyebrow)}</span>
          <span class="const-title-name">${escapeHtml(heading || label)}</span>
        </h1>
        <p class="const-doc-deck">
          ${subhead ? `<span>${escapeHtml(subhead)}</span>` : ''}
          <span class="const-doc-cite">${escapeHtml(fullCite)}</span>
        </p>
      </header>

      <div class="doc-actions">
        ${toggle}
        ${fullPart}
        <button type="button" class="btn" id="cfr-btn-cite" data-cfr-cite="${escapeHtml(fullCite)}" title="Copy ${escapeHtml(fullCite)}">${icon('link')} Cite</button>
        ${pinButtonHtml()}
        ${newsActivityButtonHtml()}
        <button type="button" class="btn" id="btn-cited-by" aria-haspopup="dialog" aria-expanded="false" hidden>${icon('link')} <span>Cited by</span></button>
        <button type="button" class="btn" id="btn-refs-ledger" aria-haspopup="dialog" aria-expanded="false" hidden>${icon('list')} <span>Refs</span></button>
        <div class="spacer"></div>
        <div class="doc-actions-util">
          ${ecfrHref ? `<a class="btn" href="${escapeHtml(ecfrHref)}" target="_blank" rel="noopener" title="Open official text on eCFR">${icon('external')} eCFR</a>` : ''}
          <button type="button" class="btn" id="btn-copy-link" title="Copy direct link">${icon('link')} Copy link</button>
          <div class="size-ctl" role="group" aria-label="Text size">
            <button type="button" id="font-dec" title="Smaller text" aria-label="Smaller text">A−</button>
            <button type="button" id="font-inc" title="Larger text" aria-label="Larger text">A+</button>
          </div>
        </div>
      </div>

      ${data.reserved ? '<div class="reserved-note">This section is reserved.</div>' : ''}
      ${unknownNote}
      ${unitBannerHtml}

      <div class="cfr-body-wrap">${data.html || ''}</div>
    `;

    bindFigureOrientationHandler(dom.view);
    enhanceDomAnchors(dom.view);
    enhanceCfrSectionDom(dom.view);
    void ensureOfflineFigures(dom.view, { title: state.currentTitle, sectionId: data.id });
    updateRefsLedgerButton();
    syncMainTabFromRoute({
      kind: 'section',
      title: state.currentTitle,
      sectionId: data.id,
      unit: data.unit || (full ? 'full' : null),
      para: params?.get('p') || null,
      label: `${state.currentTitle} CFR ${label}`,
      heading,
      href: window.location.hash || sectionHref(data.id, data.unit || (full ? 'full' : null)),
    });
    const swapX = state.swapMotionX || 0;
    state.swapMotionX = 0;
    enterView({ subtle: sameSection && !swapX, fromX: swapX });
    bindRail();
    if (reading === 'scroll') watchRail();
    else if (state.railObserver) { state.railObserver.disconnect(); state.railObserver = null; }

    const pTarget = params?.get('p');
    if (pTarget) highlightParagraph(pTarget);

    selectTreeNode('s-' + data.id);
    const unitInfo = reading === 'units' && current ? { key: current.key, label: unitShort(current) } : null;
    if (!sameSection) recordSectionVisit(data, unitInfo);
    else recordSectionUnit(data.id, unitInfo);
    fillNewsActivity('section', data.id, seq);
    fillSectionGraph(state.currentTitle, data.id, seq, signal);
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') return;
    console.error(err);
    setViewHead('');
    renderViewError(dom.view, 'Failed to load section', (err instanceof Error ? err.message : '') || 'Unexpected error', {
      onRetry: () => loadSection(sectionId, params, view),
    });
  }
}
