import {
  ConstitutionUnitData, NewsActivityCtx, RefTier, SectionDocData, SectionGraphData,
  SplitState, state, UscSectionData,
} from '../state';
import {
  fetchPartFront, fetchPartFull, fetchSectionGraph, fetchSectionRaw,
  fetchTitleTree, fetchUscSection, getJSON, titleTreeCache,
} from '../api/client';
import { cfrSectionEyebrow, cfrSectionSubhead, cleanCfrHeading } from '../core/cfr_text';
import { constCitation, constHref, constUnitEyebrow, constUnitName, constUnitSubhead } from '../core/constitution';
import { on } from '../core/events';
import { parseSplitTargetFromHref } from '../core/legal_ref';
import { lawCitation, lawHref, lawShort, ordinal, PlawLawDetail, PlawText } from '../core/plaw';
import {
  constSectionRef, currentSectionRef, plawSectionRef, uscSectionRef, WorkspaceSectionRef,
} from '../core/projects_store';
import { uscCite } from '../core/usc_label';
import { uscSectionEyebrow } from '../core/usc_text';
import { animateCalm, cleanInlineLabel, copyText, escapeHtml, findPartInTree, icon, skeletonHtml } from '../dom';
import { renderConstUnitBodyHtml } from '../views/reader_constitution';
import { enhancePlawBodyDom } from '../views/reader_plaw';
import { enhanceUscBodyDom, enhanceUscNoteTables } from '../views/reader_usc';
import { fetchNewsActivity, openNewsActivityFor } from './news_activity';
import { mountNewTabView, type NewTabSelectionMeta } from './new_tab_view';
import {
  buildPartTocView, handlePartTocCarouselClick, handlePartTocCarouselKeydown, initPartTocCarousels, PartFrontData,
} from './part_toc';
import { openSaveTabGroupMenu, pinButtonHtml, toggleSplitPinMenu } from './pin_pop';
import { adjustFontSize, scrollToAnchor, unitShort } from './rail';
import {
  buildReaderHref, formatTabLabel, NEW_TAB_HREF, openMainReaderTab, persistSessionTabs,
  registerSplitTabHandlers, renderMainTabs, tabIdentityMatch,
} from './reader_tabs';
import { collectSectionReferences, openCitedByPopover, openRefsLedgerPopover } from './refs_popovers';
import { dom } from '../state_init';
import {
  bindBrokenImageFallback, createParaToolsController, enhanceCfrSectionDom, enhanceDomAnchors, hasAnchorTarget, highlightTarget,
  openFigureModal, parseCfrHref, wrapIbrMentions,
} from '../views/doc_utils';

let splitAbort: AbortController | null = null;
let splitSeq = 0;
let activeSplitDoc: SectionDocData | null = null;
let activeSplitUscDoc: UscSectionData | null = null;
let activeSplitConstDoc: ConstitutionUnitData | null = null;
let activeSplitPlawDoc: { law: PlawLawDetail; text: PlawText } | null = null;
let activeSplitGraph: SectionGraphData | null = null;
let activeSplitNewsCtx: NewsActivityCtx | null = null;

function isNonCfrSplitTier(tier?: string | null): boolean {
  return tier === 'usc' || tier === 'const' || tier === 'plaw';
}

function resolveSplitTitle(entry: { tier?: RefTier | null; title?: number }): number {
  if (isNonCfrSplitTier(entry.tier)) {
    const n = Number(entry.title);
    return Number.isFinite(n) ? n : 0;
  }
  return Number(entry.title) || state.currentTitle || state.installedTitles[0]?.title || 0;
}

const splitParaTools = createParaToolsController({
  root: dom.splitPane,
  bodySelector: '.split-body',
  paraSelector: '.split-body .reg-p[id]',
  isActive: () => Boolean(activeSplitDoc || activeSplitUscDoc || activeSplitPlawDoc),
  getSectionRef: activeSplitSectionRef,
});

function activeSplitTab(): SplitState | null {
  return state.splitTabs.find(t => t.id === state.activeSplitTabId) || state.splitTabs[0] || null;
}

function unitQueryFor(view: string | null | undefined, para: string | null | undefined): string {
  if (view === 'full') return '';
  if (view) return '?unit=' + encodeURIComponent(view);
  const pClause = para && /^\(([a-z])\)/i.exec(para.trim());
  return '?unit=' + encodeURIComponent(pClause ? pClause[1]!.toLowerCase() : '');
}

export function buildSplitHash(entry: SplitState | null = state.splitState): string {
  return buildReaderHref(entry);
}

export function isSplitOpen(): boolean {
  return Boolean(dom.splitPane && !dom.splitPane.hidden);
}

function assignSplitTab(tab: SplitState, entry: SplitState): void {
  tab.kind = entry.kind || (entry.partId && !entry.sectionId ? 'part' : 'section');
  tab.tier = tab.kind === 'empty' ? 'local' : entry.tier;
  tab.href = tab.kind === 'empty' ? NEW_TAB_HREF : entry.href;
  tab.title = tab.kind === 'empty' ? 0 : entry.title;
  tab.sectionId = tab.kind === 'empty' ? undefined : (entry.sectionId ? String(entry.sectionId) : undefined);
  tab.partId = tab.kind === 'empty' ? undefined : (entry.partId ? String(entry.partId) : undefined);
  tab.full = tab.kind === 'empty' ? false : Boolean(entry.full);
  tab.para = tab.kind === 'empty' ? null : (entry.para || null);
  tab.unit = tab.kind === 'empty' ? null : (entry.unit || null);
  tab.label = entry.label || formatTabLabel(entry);
  tab.heading = tab.kind === 'empty' ? '' : (entry.heading || '');
}

function makeSplitTab(entry: SplitState): SplitState {
  const kind = entry.kind || (entry.partId && !entry.sectionId ? 'part' : 'section');
  const isEmpty = kind === 'empty';
  const tier = isEmpty ? 'local' : entry.tier;
  const title = isEmpty ? 0 : resolveSplitTitle({ tier, title: entry.title });
  return {
    id: entry.id || `stab_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
    kind,
    tier,
    href: isEmpty ? NEW_TAB_HREF : entry.href,
    title,
    sectionId: isEmpty ? undefined : (entry.sectionId ? String(entry.sectionId) : undefined),
    partId: isEmpty ? undefined : (entry.partId ? String(entry.partId) : undefined),
    full: isEmpty ? false : Boolean(entry.full),
    para: isEmpty ? null : (entry.para || null),
    unit: isEmpty ? null : (entry.unit || null),
    label: entry.label || formatTabLabel({ ...entry, kind, tier, title }),
    heading: isEmpty ? '' : (entry.heading || ''),
    history: isEmpty
      ? []
      : (Array.isArray(entry.history) && entry.history.length ? entry.history : [{ ...entry, kind, tier, title }]),
  };
}

function syncSplitTabStripInPlace(): void {
  const host = dom.splitPane?.querySelector('#split-tabs');
  if (host) host.outerHTML = splitTabsBarHtml();
}

export function splitTabsBarHtml(): string {
  if (!state.splitTabs.length) return '';
  const pills = state.splitTabs.map(tab => {
    const active = tab.id === state.activeSplitTabId;
    const isEmpty = tab.kind === 'empty';
    const tier = isEmpty
      ? 'local'
      : (tab.tier && tab.tier !== 'cfr'
        ? tab.tier
        : (Number(tab.title) !== Number(state.currentTitle) ? 'cross' : 'cfr'));
    const label = isEmpty ? (tab.label || 'New tab') : (tab.label || formatTabLabel(tab));
    const titleAttr = `${label}${tab.heading ? ` — ${tab.heading}` : ''}`;
    return `
      <div class="reader-tab${active ? ' is-active' : ''}${isEmpty ? ' is-empty' : ''}" data-ref-tier="${tier}" role="presentation">
        <button type="button" class="reader-tab-btn" role="tab" aria-selected="${active ? 'true' : 'false'}" data-split-tab="${escapeHtml(tab.id)}" title="${escapeHtml(titleAttr)}">
          <span class="tier-pip" aria-hidden="true"></span>
          <span class="reader-tab-label">${escapeHtml(label)}</span>
        </button>
        <button type="button" class="reader-tab-close" data-split-tab-close="${escapeHtml(tab.id)}" aria-label="Close ${escapeHtml(label)}" title="Close tab">${icon('close')}</button>
      </div>`;
  }).join('');
  return `
    <div id="split-tabs" class="reader-tabs is-split-tabs" role="tablist" aria-label="Side-by-side reader tabs">
      <div class="reader-tabs-strip">${pills}<button type="button" class="reader-tab-add" data-split-tabs-act="new-tab" aria-label="New side-by-side tab" title="New side-by-side tab">${icon('plus')}</button></div>
      <div class="reader-tabs-acts">
        <button type="button" class="btn btn-small reader-tabs-save" data-split-tabs-act="save-group" aria-label="Save tab group" title="Save current main & side-by-side tabs as a workspace tab group">${icon('folder')} <span>Save group</span></button>
      </div>
    </div>`;
}

function canSwapSplitWithMain(): boolean {
  return Boolean(
    state.currentSection || state.currentPart
    || (state.currentUscSection && state.currentUscTitle)
    || state.currentConstUnit
    || state.currentPlaw,
  );
}

function splitHeaderHtml({
  splitTier = 'cfr',
  kickerHtml,
  eyebrowText = '',
  titleText,
  citeText = '',
  deckText = '',
  hasBack = false,
  isLoading = false,
  isEmptyTab = false,
}: {
  splitTier?: string;
  kickerHtml: string;
  eyebrowText?: string;
  titleText: string;
  citeText?: string;
  deckText?: string;
  hasBack?: boolean;
  isLoading?: boolean;
  isEmptyTab?: boolean;
}): string {
  const acts = isLoading
    ? `<button type="button" class="icon-btn" data-split-act="close" title="Close split view" aria-label="Close split view">${icon('close')}</button>`
    : isEmptyTab
      ? `<button type="button" class="icon-btn${state.splitWide ? ' is-active' : ''}" data-split-act="wide" title="Toggle split width" aria-label="Toggle width">${icon('expand')}</button>
         <button type="button" class="icon-btn" data-split-act="close" title="Close split view" aria-label="Close split view">${icon('close')}</button>`
      : `${canSwapSplitWithMain() ? `<button type="button" class="icon-btn" data-split-act="swap" title="Swap with main reader" aria-label="Swap panes">${icon('stack')}</button>` : ''}
         <button type="button" class="icon-btn${state.splitWide ? ' is-active' : ''}" data-split-act="wide" title="Toggle split width" aria-label="Toggle width">${icon('expand')}</button>
         <button type="button" class="btn btn-small split-act-label" data-split-act="to-main-tab" title="Move into a main reader tab">${icon('plus')} <span>Main tab</span></button>
         <button type="button" class="btn btn-small" data-split-act="promote" title="Open in main reading pane">Open</button>
         <button type="button" class="icon-btn" data-split-act="close" title="Close split view" aria-label="Close split view">${icon('close')}</button>`;
  const titleInner = eyebrowText
    ? `<span class="split-title-eyebrow">${escapeHtml(eyebrowText)}</span><span class="split-title-name">${escapeHtml(titleText)}</span>`
    : `<span class="split-title-name">${escapeHtml(titleText)}</span>`;
  const deckHtml = (deckText || citeText)
    ? `<p class="split-doc-deck">${deckText ? `<span>${escapeHtml(deckText)}</span>` : ''}${citeText ? `<span class="const-doc-cite">${escapeHtml(citeText)}</span>` : ''}</p>`
    : '';
  return `
    <header class="split-head" data-ref-tier="${splitTier}">
      <div class="split-head-top">
        ${hasBack ? `<button type="button" class="icon-btn split-back-btn" data-split-act="back" title="Back in split pane" aria-label="Back">${icon('chevronLeft')}</button>` : ''}
        <div class="doc-kicker split-kicker"><span class="tier-pip" aria-hidden="true"></span> ${kickerHtml}</div>
        <div class="split-head-acts">${acts}</div>
      </div>
      <div class="split-head-meta">
        <h2 class="split-head-title">${titleInner}</h2>
        ${deckHtml}
      </div>
    </header>`;
}

export function closeSplitPane(): void {
  splitParaTools.hide();
  if (splitAbort) {
    try { splitAbort.abort(); } catch { /* ignore */ }
    splitAbort = null;
  }
  splitSeq++;
  activeSplitDoc = null;
  activeSplitUscDoc = null;
  activeSplitConstDoc = null;
  activeSplitPlawDoc = null;
  activeSplitGraph = null;
  activeSplitNewsCtx = null;
  state.splitState = null;
  state.splitTabs = [];
  state.activeSplitTabId = null;
  persistSessionTabs();
  renderMainTabs();
  if (dom.splitPane) {
    dom.splitPane.hidden = true;
    dom.splitPane.innerHTML = '';
  }
  if (dom.mainStage) {
    dom.mainStage.classList.remove('is-split', 'is-split-wide');
  }
}

export function closeSplitTab(tabId: string): void {
  const idx = state.splitTabs.findIndex(t => t.id === tabId);
  if (idx < 0) return;
  if (state.splitTabs.length <= 1) {
    closeSplitPane();
    return;
  }
  const wasActive = state.splitTabs[idx]!.id === state.activeSplitTabId;
  state.splitTabs.splice(idx, 1);
  if (wasActive) {
    const next = state.splitTabs[Math.min(idx, state.splitTabs.length - 1)] || state.splitTabs[0]!;
    state.activeSplitTabId = next.id || null;
    persistSessionTabs();
    openSplitPane({ ...next, tabId: next.id, newTab: false, pushHistory: false });
  } else {
    persistSessionTabs();
    syncSplitTabStripInPlace();
  }
}

export function promoteSplitToMain(): void {
  if (!state.splitState) return;
  const target = buildSplitHash(state.splitState);
  closeSplitPane();
  window.location.hash = target;
}

export function moveActiveSplitToMainTab(): void {
  const active = activeSplitTab() || state.splitState;
  if (!active) return;
  const target = {
    kind: active.kind || (active.partId && !active.sectionId ? 'part' : 'section'),
    tier: active.tier,
    title: active.title,
    sectionId: active.sectionId,
    partId: active.partId,
    unit: active.unit || null,
    full: Boolean(active.full),
    para: active.para || null,
    label: active.label || formatTabLabel(active),
    heading: active.heading || '',
    href: active.href || buildSplitHash(active),
  };
  if (active.id && state.splitTabs.length > 1) {
    closeSplitTab(active.id);
  } else {
    closeSplitPane();
  }
  openMainReaderTab(target);
}

function activeSplitSectionRef(): WorkspaceSectionRef | null {
  if (!state.splitState || state.splitState.kind === 'part' || state.splitState.kind === 'empty') return null;
  if (state.splitState.tier === 'usc' && activeSplitUscDoc) {
    return uscSectionRef(state.splitState.title, activeSplitUscDoc);
  }
  if (state.splitState.tier === 'const' && activeSplitConstDoc) {
    return constSectionRef({
      id: activeSplitConstDoc.id,
      label: activeSplitConstDoc.label,
      heading: constUnitSubhead(activeSplitConstDoc, 0) || constUnitName(activeSplitConstDoc),
    });
  }
  if (state.splitState.tier === 'plaw' && activeSplitPlawDoc) {
    return plawSectionRef({
      id: activeSplitPlawDoc.law.id,
      congress: activeSplitPlawDoc.law.congress,
      label: lawShort(activeSplitPlawDoc.law),
      title: activeSplitPlawDoc.text.short_title || activeSplitPlawDoc.law.title || '',
    });
  }
  if (!activeSplitDoc) return null;
  return {
    title: state.splitState.title,
    id: activeSplitDoc.id,
    label: cleanInlineLabel(activeSplitDoc.label) || `§ ${activeSplitDoc.id}`,
    heading: cleanInlineLabel(activeSplitDoc.section_title || activeSplitDoc.title_label || ''),
    part: activeSplitDoc.part || '',
    tier: 'federal-reg',
    jurisdiction: 'US',
    edition: activeSplitDoc.edition ?? null,
    fetched_at: activeSplitDoc.fetched_at ?? null,
    source_status: activeSplitDoc.source_status ?? null,
    ecfr_url: activeSplitDoc.ecfr_url ?? null,
  };
}

function swapSplitWithMain(): void {
  if (!state.splitState) return;
  let nextSplit: OpenSplitOptions | null = null;
  if (state.currentSection) {
    const mainSec = currentSectionRef();
    if (mainSec) {
      nextSplit = {
        kind: 'section', tier: 'cfr', title: mainSec.title, sectionId: mainSec.id,
        unit: state.currentSection.unit || null, label: `${mainSec.title} CFR ${mainSec.label}`, heading: mainSec.heading,
      };
    }
  } else if (state.currentPart) {
    nextSplit = {
      kind: 'part', tier: 'cfr', title: state.currentTitle, partId: state.currentPart,
      label: `${state.currentTitle} CFR Part ${state.currentPart}`,
    };
  } else if (state.currentUscSection && state.currentUscTitle) {
    nextSplit = {
      kind: 'section', tier: 'usc', title: state.currentUscTitle, sectionId: state.currentUscSection.id,
      unit: state.currentUscSection.unit || null,
      label: `${uscCite(state.currentUscTitle)} ${cleanInlineLabel(state.currentUscSection.label)}`,
      heading: state.currentUscSection.heading || '',
    };
  } else if (state.currentConstUnit) {
    nextSplit = {
      kind: 'section', tier: 'const', title: 0, sectionId: state.currentConstUnit.id,
      label: constCitation(state.currentConstUnit.label),
      heading: constUnitSubhead(state.currentConstUnit, 0) || constUnitName(state.currentConstUnit),
      href: constHref(state.currentConstUnit.id),
    };
  } else if (state.currentPlaw) {
    nextSplit = {
      kind: 'section', tier: 'plaw', title: state.currentPlaw.congress, sectionId: state.currentPlaw.id,
      label: state.currentPlaw.label, heading: state.currentPlaw.title || '',
      href: lawHref(state.currentPlaw.id),
    };
  }
  if (!nextSplit) return;
  const splitHref = buildSplitHash(state.splitState);
  state.swapMotionX = 36;
  window.location.hash = splitHref;
  openSplitPane({ ...nextSplit, newTab: false, pushHistory: true, fromX: -36 });
}

async function loadTreeForTitle(tNum: number, signal?: AbortSignal) {
  if (tNum === state.currentTitle && state.treeData) return state.treeData;
  if (titleTreeCache.has(tNum)) return titleTreeCache.get(tNum) || null;
  try {
    return await fetchTitleTree(tNum, { signal });
  } catch {
    return null;
  }
}

function renderSplitLoading(tNum: number, labelText: string, splitTier?: string, kickerText?: string): void {
  const tier = splitTier || (tNum !== state.currentTitle ? 'cross' : 'cfr');
  const kicker = kickerText || `${tNum} CFR — ${escapeHtml(labelText)}`;
  dom.splitPane.innerHTML = `
    ${splitTabsBarHtml()}
    ${splitHeaderHtml({ splitTier: tier, kickerHtml: kicker, titleText: 'Loading…', isLoading: true })}
    <div class="split-body">${skeletonHtml('doc', `Loading ${labelText}…`)}</div>
  `;
}

function renderSplitUnavailable(tNum: number, titleLabel: string, bodyMsg: string, kickerText?: string): void {
  dom.splitPane.innerHTML = `
    ${splitTabsBarHtml()}
    ${splitHeaderHtml({ splitTier: 'uninstalled', kickerHtml: kickerText || `${tNum} CFR`, titleText: titleLabel, hasBack: (activeSplitTab()?.history?.length || 0) > 1 })}
    <div class="split-body"><p class="muted">${escapeHtml(bodyMsg)}</p></div>
  `;
}

function updateSplitRefsBtn(): void {
  const btn = document.getElementById('split-btn-refs');
  if (!btn || !state.splitState) return;
  const refs = collectSectionReferences(dom.splitPane, state.splitState.title);
  const span = btn.querySelector('span');
  if (span) span.textContent = refs.length ? `Refs ${refs.length}` : 'Refs';
  btn.hidden = refs.length === 0;
}

function splitActionsBarHtml({
  pinRef = null,
  partId = null,
  ecfrUrl = '',
  partFull = false,
}: {
  pinRef?: WorkspaceSectionRef | null;
  partId?: string | null;
  ecfrUrl?: string;
  partFull?: boolean;
} = {}): string {
  return `
    <div class="split-tools">
      ${partId ? `<button type="button" class="btn btn-small" data-split-part="${escapeHtml(partId)}" data-split-full="${partFull ? '1' : '0'}" title="${partFull ? 'View Full Part text' : `View Part ${escapeHtml(partId)} TOC`}">${icon('list')} ${partFull ? 'Full part' : `Part ${escapeHtml(partId)}`}</button>` : ''}
      ${pinRef ? pinButtonHtml(pinRef, 'split-btn-pin') : ''}
      <button type="button" class="btn btn-small" id="split-btn-refs" aria-haspopup="dialog" aria-expanded="false" hidden>${icon('list')} <span>Refs</span></button>
      <button type="button" class="btn btn-small" id="split-btn-cited" aria-haspopup="dialog" aria-expanded="false" hidden>${icon('link')} <span>Cited by</span></button>
      <button type="button" class="btn btn-small" id="split-btn-news" aria-haspopup="dialog" aria-expanded="false" hidden>${icon('news')} <span>Activity</span></button>
      <div class="spacer"></div>
      <button type="button" class="btn btn-small" data-split-act="copy" title="Copy link">${icon('link')} Copy</button>
      ${ecfrUrl ? `<a class="btn btn-small" href="${escapeHtml(ecfrUrl)}" target="_blank" rel="noopener noreferrer" title="View on eCFR">${icon('external')} eCFR</a>` : ''}
      <div class="size-ctl split-size-ctl" role="group" aria-label="Text size">
        <button type="button" data-split-act="font-dec" title="Smaller text" aria-label="Smaller text">A−</button>
        <button type="button" data-split-act="font-inc" title="Larger text" aria-label="Larger text">A+</button>
      </div>
    </div>`;
}

async function openSplitPart(nextEntry: SplitState, seq: number, signal?: AbortSignal, { fromX = 0 }: { fromX?: number } = {}): Promise<void> {
  const tNum = nextEntry.title;
  const partId = nextEntry.partId || '';
  const full = Boolean(nextEntry.full);
  const tab = activeSplitTab();
  const hasBack = (tab?.history?.length || 0) > 1;

  if (full) {
    const [tree, fullRes] = await Promise.all([
      loadTreeForTitle(tNum, signal),
      fetchPartFull(tNum, partId, { signal }),
    ]);
    if (seq !== splitSeq) return;
    if (!fullRes.ok) {
      renderSplitUnavailable(tNum, `Part ${partId}`, `Couldn’t load full text for Title ${tNum} Part ${partId}.`);
      return;
    }
    const data = (await fullRes.json()) as { sections?: Array<{ id: string; label?: string; title?: string; reserved?: boolean; html?: string }> };
    if (seq !== splitSeq) return;
    const partNode = tree ? findPartInTree(tree, partId) : null;
    const heading = cleanInlineLabel(partNode?.d || partNode?.l || `Part ${partId}`);
    const splitTier = tNum !== state.currentTitle ? 'cross' : 'cfr';
    if (tab) {
      tab.label = `${tNum} CFR Part ${partId} — Full`;
      tab.heading = heading;
      persistSessionTabs();
    }
    const sections = data.sections || [];
    const sectionsHtml = sections.map(s => `
      <article class="full-section" id="split-sec-${escapeHtml(String(s.id).replace(/[^a-zA-Z0-9.-]/g, '_'))}">
        <header class="full-section-head has-tier-bar" data-ref-tier="${splitTier}">
          <a class="full-section-anchor" href="#/title/${tNum}/section/${encodeURIComponent(s.id)}">
            <span class="full-section-num">${escapeHtml(s.label)}</span>
            <span class="full-section-title">${escapeHtml(s.title || '')}</span>
          </a>
        </header>
        ${s.reserved ? '<div class="reserved-note">This section is reserved.</div>' : (s.html || '')}
      </article>`).join('');

    dom.splitPane.innerHTML = `
      ${splitTabsBarHtml()}
      ${splitHeaderHtml({ splitTier, kickerHtml: `${tNum} CFR — Full Part ${escapeHtml(partId)}`, eyebrowText: `TITLE ${tNum} · PART ${partId} · FULL TEXT`, titleText: heading, citeText: `${tNum} CFR pt. ${partId}`, hasBack })}
      ${splitActionsBarHtml({ partId, partFull: false })}
      <div class="split-body">${sectionsHtml || '<p class="muted">No sections in this part.</p>'}</div>
    `;
    const bodyEl = dom.splitPane.querySelector<HTMLElement>('.split-body');
    if (bodyEl) {
      enhanceDomAnchors(bodyEl);
      enhanceCfrSectionDom(bodyEl);
      animateCalm(bodyEl, { fromY: fromX ? 0 : 14, fromX, fromScale: 0.992, duration: 640 });
    }
    updateSplitRefsBtn();
    hydrateSplitNews(tNum, 'part', partId, seq);
    dom.splitPane.scrollTop = 0;
    return;
  }

  const [tree, frontRes] = await Promise.all([
    loadTreeForTitle(tNum, signal),
    fetchPartFront(tNum, partId, { signal }),
  ]);
  if (seq !== splitSeq) return;
  const partNode = tree ? findPartInTree(tree, partId) : null;
  if (!partNode) {
    renderSplitUnavailable(tNum, `Part ${partId}`, `Title ${tNum} Part ${partId} isn’t installed yet.`);
    return;
  }
  const front: PartFrontData = frontRes.ok ? (await frontRes.json() as PartFrontData) : { part: '', subparts: {} };
  const splitTier = tNum !== state.currentTitle ? 'cross' : 'cfr';
  if (tab) {
    tab.label = `${tNum} CFR Part ${partId}`;
    tab.heading = cleanInlineLabel(partNode.d || partNode.l);
    persistSessionTabs();
  }
  const toc = buildPartTocView({
    partNode,
    front,
    titleNum: tNum,
    tier: splitTier,
    isSplit: true,
  });

  dom.splitPane.innerHTML = `
    ${splitTabsBarHtml()}
    ${splitHeaderHtml({ splitTier, kickerHtml: `${tNum} CFR — ${escapeHtml(partNode.l)}`, eyebrowText: `TITLE ${tNum} · PART ${partId}`, titleText: cleanCfrHeading(partNode.d || partNode.l, partId) || `Part ${partId}`, citeText: `${tNum} CFR pt. ${partId}`, hasBack })}
    ${splitActionsBarHtml({ partId, partFull: true })}
    <div class="split-body">
      <div class="toc-groups-wrap">
        ${toc.groupsHtml || '<p class="muted">No sections listed in this part.</p>'}
      </div>
      ${toc.partAuthHtml}
    </div>
  `;
  animateCalm(dom.splitPane.querySelector('.split-body'), { fromY: fromX ? 0 : 14, fromX, fromScale: 0.992, duration: 640 });
  initPartTocCarousels(dom.splitPane, { titleNum: tNum, signal });
  updateSplitRefsBtn();
  hydrateSplitNews(tNum, 'part', partId, seq);
  dom.splitPane.scrollTop = 0;
}

async function hydrateSplitNews(tNum: number, kind: 'section' | 'part', id: string, seq: number): Promise<void> {
  if (!tNum) return;
  const data = await fetchNewsActivity(tNum, kind, id);
  if (!data || !data.count || seq !== splitSeq) return;
  activeSplitNewsCtx = { kind, id, data };
  const btn = document.getElementById('split-btn-news');
  if (btn) {
    const span = btn.querySelector('span');
    if (span) span.textContent = `${data.count} ${data.count === 1 ? 'rule' : 'rules'}`;
    btn.hidden = false;
  }
}

export interface OpenSplitOptions {
  kind?: 'section' | 'part' | 'empty' | null;
  tier?: RefTier | null;
  href?: string;
  title?: number;
  sectionId?: string | null;
  partId?: string | null;
  full?: boolean;
  para?: string | null;
  unit?: string | null;
  label?: string;
  heading?: string;
  pushHistory?: boolean;
  newTab?: boolean;
  tabId?: string | null;
  fromX?: number;
}

function openHrefInSplitOrMain(href: string, meta?: NewTabSelectionMeta): void {
  const parsed = parseSplitTargetFromHref(href, state.currentTitle);
  if (parsed) {
    void openSplitPane({
      ...parsed,
      label: meta?.label || '',
      heading: meta?.heading || '',
      tabId: state.activeSplitTabId,
      newTab: false,
      pushHistory: true,
    });
    return;
  }
  window.location.hash = href;
}

export async function openEmptySplitTab(): Promise<void> {
  await openSplitPane({ kind: 'empty', newTab: true, pushHistory: false });
}

export async function openSplitPane({
  kind = null, tier = null, href, title, sectionId = null, partId = null, full = false,
  para = null, unit = null, label = '', heading = '',
  pushHistory = true, newTab = true, tabId = null, fromX = 0,
}: OpenSplitOptions): Promise<void> {
  if (!dom.splitPane || !dom.mainStage) return;
  const resolvedKind: 'section' | 'part' | 'empty' = kind || (partId && !sectionId ? 'part' : 'section');
  if (resolvedKind === 'section' && !sectionId) return;
  if (resolvedKind === 'part' && !partId) return;

  splitParaTools.hide();
  activeSplitDoc = null;
  activeSplitUscDoc = null;
  activeSplitConstDoc = null;
  activeSplitPlawDoc = null;
  activeSplitGraph = null;
  activeSplitNewsCtx = null;

  const resolvedTier: RefTier | undefined = resolvedKind === 'empty' ? 'local' : (tier || undefined);
  const tNum = resolvedKind === 'empty' ? 0 : resolveSplitTitle({ tier: resolvedTier, title });
  const nextEntry: SplitState = resolvedKind === 'empty'
    ? { kind: 'empty', tier: 'local', href: NEW_TAB_HREF, title: 0, label: 'New tab', heading: '' }
    : resolvedKind === 'part'
      ? { kind: 'part', tier: resolvedTier, href, title: tNum, partId: String(partId), full: Boolean(full), label: label || `${tNum} CFR Part ${partId}${full ? ' — Full' : ''}`, heading }
      : {
          kind: 'section',
          tier: resolvedTier,
          href,
          title: tNum,
          sectionId: String(sectionId),
          para: para || null,
          unit: unit || null,
          label: label || formatTabLabel({ tier: resolvedTier, title: tNum, sectionId: String(sectionId) }),
          heading,
        };

  let targetTab = tabId ? state.splitTabs.find(t => t.id === tabId) || null : null;
  if (resolvedKind === 'empty') {
    if (!targetTab || newTab) {
      targetTab = makeSplitTab(nextEntry);
      state.splitTabs.push(targetTab);
    } else {
      assignSplitTab(targetTab, nextEntry);
    }
  } else if (!targetTab && newTab) {
    targetTab = state.splitTabs.find(t => tabIdentityMatch(t, nextEntry)) || null;
    if (targetTab) {
      assignSplitTab(targetTab, nextEntry);
    } else {
      targetTab = makeSplitTab(nextEntry);
      state.splitTabs.push(targetTab);
    }
  } else if (!targetTab) {
    targetTab = activeSplitTab();
    if (!targetTab) {
      targetTab = makeSplitTab(nextEntry);
      state.splitTabs.push(targetTab);
    } else if (targetTab.kind === 'empty') {
      const dup = state.splitTabs.find(t => t.id !== targetTab!.id && tabIdentityMatch(t, nextEntry));
      if (dup) {
        const idx = state.splitTabs.indexOf(targetTab);
        if (idx >= 0) state.splitTabs.splice(idx, 1);
        targetTab = dup;
      }
      assignSplitTab(targetTab, nextEntry);
    } else {
      assignSplitTab(targetTab, nextEntry);
    }
  } else if (targetTab.kind === 'empty') {
    const dup = state.splitTabs.find(t => t.id !== targetTab!.id && tabIdentityMatch(t, nextEntry));
    if (dup) {
      const idx = state.splitTabs.indexOf(targetTab);
      if (idx >= 0) state.splitTabs.splice(idx, 1);
      targetTab = dup;
    }
    assignSplitTab(targetTab, nextEntry);
  } else {
    assignSplitTab(targetTab, nextEntry);
  }

  state.activeSplitTabId = targetTab.id || null;
  if (pushHistory && resolvedKind !== 'empty') {
    const hist = targetTab.history || (targetTab.history = []);
    const top = hist[hist.length - 1];
    const same = top && top.kind === nextEntry.kind && (top.tier || 'cfr') === (nextEntry.tier || 'cfr')
      && top.title === nextEntry.title && top.sectionId === nextEntry.sectionId && top.partId === nextEntry.partId
      && Boolean(top.full) === Boolean(nextEntry.full)
      && top.unit === nextEntry.unit && top.para === nextEntry.para;
    if (!same) hist.push({ ...nextEntry });
  }

  if (splitAbort) {
    try { splitAbort.abort(); } catch { /* ignore */ }
  }
  splitAbort = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const seq = ++splitSeq;

  const wasClosed = dom.splitPane.hidden;
  dom.splitPane.hidden = false;
  if (wasClosed) {
    dom.mainStage.classList.remove('is-split');
    void dom.mainStage.offsetWidth;
  }
  dom.mainStage.classList.add('is-split');
  dom.mainStage.classList.toggle('is-split-wide', Boolean(state.splitWide));
  state.splitState = nextEntry;
  persistSessionTabs();
  renderMainTabs();

  if (resolvedKind === 'empty') {
    dom.splitPane.innerHTML = `
      ${splitTabsBarHtml()}
      ${splitHeaderHtml({ splitTier: 'local', kickerHtml: 'Side-by-side reader', eyebrowText: 'NEW TAB', titleText: 'Open a provision', isEmptyTab: true })}
      <div class="split-body nt-split-host"></div>
    `;
    const bodyEl = dom.splitPane.querySelector<HTMLElement>('.split-body');
    if (bodyEl) {
      mountNewTabView(bodyEl, {
        surface: 'split',
        onSelectHref: openHrefInSplitOrMain,
      });
      if (wasClosed) animateCalm(dom.splitPane, { fromX: 34, fromY: 0, fromScale: 0.985, duration: 740 });
    }
    dom.splitPane.scrollTop = 0;
    return;
  }
  if (wasClosed) {
    if (resolvedTier === 'usc') {
      renderSplitLoading(tNum, `§ ${sectionId}`, 'usc', `${escapeHtml(uscCite(tNum))} — § ${escapeHtml(String(sectionId))}`);
    } else if (resolvedTier === 'const') {
      renderSplitLoading(0, String(sectionId), 'const', 'U.S. Const.');
    } else if (resolvedTier === 'plaw') {
      renderSplitLoading(tNum, `Pub. L. ${sectionId}`, 'plaw', 'Public Law');
    } else {
      renderSplitLoading(tNum, resolvedKind === 'part' ? `Part ${partId}` : `§ ${sectionId}`);
    }
    animateCalm(dom.splitPane, { fromX: 34, fromY: 0, fromScale: 0.985, duration: 740 });
  } else {
    syncSplitTabStripInPlace();
    const prevBody = dom.splitPane.querySelector<HTMLElement>('.split-body');
    if (prevBody) {
      prevBody.style.transition = 'opacity var(--t-quick) var(--ease-calm)';
      prevBody.style.opacity = '0.35';
    }
  }

  try {
    if (resolvedTier === 'usc') {
      const uscUnit = unit === 'full' ? null : (unit ?? '');
      const data = await fetchUscSection(tNum, String(sectionId), { signal: splitAbort?.signal }, uscUnit);
      if (seq !== splitSeq) return;
      activeSplitUscDoc = data;
      const docLabel = cleanInlineLabel(data.label) || `§ ${data.id}`;
      const docHeading = cleanInlineLabel(data.heading || '');
      const fullCite = `${uscCite(tNum)} ${docLabel}`;
      targetTab.label = fullCite;
      targetTab.heading = docHeading;
      targetTab.href = data.unit ? `#/usc/${tNum}/section/${encodeURIComponent(data.id)}/${encodeURIComponent(data.unit)}`
        : `#/usc/${tNum}/section/${encodeURIComponent(data.id)}`;
      nextEntry.href = targetTab.href;
      persistSessionTabs();

      const hasBack = (targetTab.history?.length || 0) > 1;
      const outline = data.outline || [];
      const showUnits = data.mode === 'units' && outline.length > 1;
      const unitsHtml = showUnits
        ? `<div class="split-units" role="navigation" aria-label="Section subsections">
            ${outline.map(u => `<button type="button" class="split-unit-chip${data.unit === u.key ? ' is-active' : ''}" data-split-unit="${escapeHtml(u.key)}">${escapeHtml(unitShort(u))}</button>`).join('')}
            <button type="button" class="split-unit-chip${!data.unit ? ' is-active' : ''}" data-split-unit="full">Full</button>
          </div>`
        : '';
      const pinRef = activeSplitSectionRef();
      const creditHtml = data.source_credit
        ? `<footer class="usc-credit-block"><div class="usc-credit-head"><span class="usc-credit-title">Source Credit</span></div><div class="usc-credit-body"><p>${escapeHtml(data.source_credit)}</p></div></footer>`
        : '';

      dom.splitPane.innerHTML = `
        ${splitTabsBarHtml()}
        ${splitHeaderHtml({ splitTier: 'usc', kickerHtml: escapeHtml(uscCite(tNum)), eyebrowText: uscSectionEyebrow(tNum, docLabel), titleText: docHeading || docLabel, citeText: fullCite, hasBack })}
        ${splitActionsBarHtml({ pinRef })}
        ${unitsHtml}
        <div class="split-body">
          ${data.status ? `<div class="reserved-note">This section is ${escapeHtml(data.status.toLowerCase())}.</div>` : ''}
          <div class="reg-body usc-body">${data.html || ''}</div>
          ${creditHtml}
        </div>
      `;
      const bodyEl = dom.splitPane.querySelector<HTMLElement>('.split-body');
      if (bodyEl) {
        const regBody = bodyEl.querySelector<HTMLElement>('.reg-body');
        enhanceUscBodyDom(regBody);
        enhanceUscNoteTables(bodyEl);
        enhanceDomAnchors(bodyEl);
        animateCalm(bodyEl, { fromY: fromX ? 0 : 14, fromX, fromScale: 0.992, duration: wasClosed ? 680 : 600, delay: wasClosed ? 110 : 0 });
        updateSplitRefsBtn();
        if (para) highlightTarget(bodyEl, para, 60);
        else dom.splitPane.scrollTop = 0;
      }
      return;
    }

    if (resolvedTier === 'const') {
      const data = await getJSON<ConstitutionUnitData>(`/api/constitution/unit/${encodeURIComponent(String(sectionId))}`, {
        signal: splitAbort?.signal,
      });
      if (seq !== splitSeq) return;
      activeSplitConstDoc = data;
      const heading = constUnitSubhead(data, 0) || constUnitName(data);
      const fullCite = constCitation(data.label);
      targetTab.label = fullCite;
      targetTab.heading = heading;
      targetTab.href = constHref(data.id);
      nextEntry.href = targetTab.href;
      persistSessionTabs();

      const hasBack = (targetTab.history?.length || 0) > 1;
      const pinRef = activeSplitSectionRef();
      dom.splitPane.innerHTML = `
        ${splitTabsBarHtml()}
        ${splitHeaderHtml({ splitTier: 'const', kickerHtml: 'U.S. Constitution', eyebrowText: constUnitEyebrow(data), titleText: heading || data.label, citeText: fullCite, hasBack })}
        ${splitActionsBarHtml({ pinRef })}
        <div class="split-body">
          <div class="reg-body const-body">${renderConstUnitBodyHtml(data, 'split-')}</div>
        </div>
      `;
      const bodyEl = dom.splitPane.querySelector<HTMLElement>('.split-body');
      if (bodyEl) {
        animateCalm(bodyEl, { fromY: fromX ? 0 : 14, fromX, fromScale: 0.992, duration: wasClosed ? 680 : 600, delay: wasClosed ? 110 : 0 });
        updateSplitRefsBtn();
        dom.splitPane.scrollTop = 0;
      }
      return;
    }

    if (resolvedTier === 'plaw') {
      const encId = encodeURIComponent(String(sectionId));
      const textQs = unit === 'full' ? '' : `?unit=${encodeURIComponent(unit || '')}`;
      const [law, text] = await Promise.all([
        getJSON<PlawLawDetail>(`/api/plaw/law/${encId}`, { signal: splitAbort?.signal }),
        getJSON<PlawText>(`/api/plaw/law/${encId}/text${textQs}`, { signal: splitAbort?.signal }),
      ]);
      if (seq !== splitSeq) return;
      activeSplitPlawDoc = { law, text };
      const labelShort = lawShort(law);
      const heading = text.short_title || law.title || labelShort;
      targetTab.label = labelShort;
      targetTab.heading = heading;
      targetTab.title = law.congress;
      targetTab.href = lawHref(law.id, text.unit || (unit === 'full' ? 'full' : null));
      nextEntry.title = law.congress;
      nextEntry.href = targetTab.href;
      persistSessionTabs();

      const hasBack = (targetTab.history?.length || 0) > 1;
      const outline = text.outline || [];
      const showUnits = text.mode === 'units' && outline.length > 1;
      const unitsHtml = showUnits
        ? `<div class="split-units" role="navigation" aria-label="Law sections">
            ${outline.map(u => `<button type="button" class="split-unit-chip${text.unit === u.key ? ' is-active' : ''}" data-split-unit="${escapeHtml(u.key)}">${escapeHtml(unitShort(u))}</button>`).join('')}
            <button type="button" class="split-unit-chip${!text.unit ? ' is-active' : ''}" data-split-unit="full">Full</button>
          </div>`
        : '';
      const pinRef = activeSplitSectionRef();
      dom.splitPane.innerHTML = `
        ${splitTabsBarHtml()}
        ${splitHeaderHtml({ splitTier: 'plaw', kickerHtml: `${escapeHtml(ordinal(law.congress))} Congress${law.statute ? ` · ${escapeHtml(law.statute)}` : ''}`, eyebrowText: labelShort, titleText: heading, citeText: lawCitation(law), hasBack })}
        ${splitActionsBarHtml({ pinRef })}
        ${unitsHtml}
        <div class="split-body">
          <div class="reg-body usc-body plaw-body">${text.html || ''}</div>
        </div>
      `;
      const bodyEl = dom.splitPane.querySelector<HTMLElement>('.split-body');
      if (bodyEl) {
        enhancePlawBodyDom(bodyEl.querySelector<HTMLElement>('.reg-body'), outline);
        enhanceDomAnchors(bodyEl);
        animateCalm(bodyEl, { fromY: fromX ? 0 : 14, fromX, fromScale: 0.992, duration: wasClosed ? 680 : 600, delay: wasClosed ? 110 : 0 });
        updateSplitRefsBtn();
        dom.splitPane.scrollTop = 0;
      }
      return;
    }

    if (resolvedKind === 'part') {
      activeSplitDoc = null;
      await openSplitPart(nextEntry, seq, splitAbort?.signal, { fromX });
      return;
    }

    const qs = unitQueryFor(unit, para);
    const res = await fetchSectionRaw(tNum, sectionId!, qs, {
      signal: splitAbort?.signal,
    });
    if (seq !== splitSeq) return;
    if (!res.ok) {
      renderSplitUnavailable(tNum, `§ ${sectionId}`, `Couldn’t load § ${sectionId} from Title ${tNum}.`);
      return;
    }

    const data = (await res.json()) as SectionDocData;
    if (seq !== splitSeq) return;
    activeSplitDoc = data;
    state.peekCache.set(`${tNum}|${sectionId}|${data.unit || 'full'}`, data);

    const docHeading = cleanInlineLabel(data.section_title || data.title_label || '');
    const docLabel = cleanInlineLabel(data.label);
    targetTab.label = `${tNum} CFR ${docLabel}`;
    targetTab.heading = docHeading;
    persistSessionTabs();

    const hasBack = (targetTab.history?.length || 0) > 1;
    const outline = data.outline || [];
    const showUnits = data.mode === 'units' && outline.length > 1;
    const unitsHtml = showUnits
      ? `<div class="split-units" role="navigation" aria-label="Section parts">
          ${outline.map(u => `<button type="button" class="split-unit-chip${data.unit === u.key ? ' is-active' : ''}" data-split-unit="${escapeHtml(u.key)}">${escapeHtml(unitShort(u))}</button>`).join('')}
          <button type="button" class="split-unit-chip${!data.unit ? ' is-active' : ''}" data-split-unit="full">Full</button>
        </div>`
      : '';

    const partKicker = data.part
      ? ` — <button type="button" class="split-kicker-link" data-split-part="${escapeHtml(data.part)}" data-split-full="0">Part ${escapeHtml(data.part)}</button>`
      : '';
    const isCrossTitle = tNum !== state.currentTitle;
    const splitTier = isCrossTitle ? 'cross' : 'cfr';
    const pinRef = activeSplitSectionRef();

    const cleanLblNoDot = docLabel.replace(/\.+$/, '').trim();
    dom.splitPane.innerHTML = `
      ${splitTabsBarHtml()}
      ${splitHeaderHtml({
        splitTier,
        kickerHtml: `${tNum} CFR${partKicker}`,
        eyebrowText: cfrSectionEyebrow(tNum, docLabel, data.part, data.kind),
        titleText: cleanCfrHeading(docHeading) || docLabel,
        citeText: `${tNum} CFR ${cleanLblNoDot}`,
        deckText: cfrSectionSubhead({ titleNum: tNum, part: data.part, path: data.path, unitCount: outline.length }),
        hasBack,
      })}
      ${splitActionsBarHtml({ pinRef, partId: data.part, ecfrUrl: data.ecfr_url || '', partFull: false })}
      ${unitsHtml}
      <div class="split-body">
        ${data.reserved ? '<div class="reserved-note">This section is reserved.</div>' : ''}
        <div class="cfr-body-wrap">${data.html || ''}</div>
      </div>
    `;

    const bodyEl = dom.splitPane.querySelector<HTMLElement>('.split-body');
    if (bodyEl) {
      enhanceDomAnchors(bodyEl);
      enhanceCfrSectionDom(bodyEl);
      animateCalm(bodyEl, { fromY: fromX ? 0 : 14, fromX, fromScale: 0.992, duration: wasClosed ? 680 : 600, delay: wasClosed ? 110 : 0 });
      updateSplitRefsBtn();
      const applyGraph = (g: SectionGraphData | null) => {
        if (!g || seq !== splitSeq || !bodyEl.isConnected) return;
        activeSplitGraph = g;
        if (g.cited_by_count > 0) {
          const citedBtn = document.getElementById('split-btn-cited');
          if (citedBtn) {
            const span = citedBtn.querySelector('span');
            if (span) span.textContent = `Cited by ${g.cited_by_count}`;
            citedBtn.hidden = false;
          }
        }
        if (g.ibr?.length) {
          wrapIbrMentions(bodyEl, g.ibr);
          updateSplitRefsBtn();
        }
      };
      fetchSectionGraph(tNum, data.id, { signal: splitAbort?.signal })
        .then(applyGraph)
        .catch(() => {});
      hydrateSplitNews(tNum, 'section', data.id, seq);
      if (para) {
        highlightTarget(bodyEl, para, 60);
      } else {
        dom.splitPane.scrollTop = 0;
      }
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') return;
    if (seq !== splitSeq) return;
    renderSplitUnavailable(tNum, resolvedKind === 'part' ? `Part ${partId}` : `§ ${sectionId}`, (err instanceof Error ? err.message : '') || 'Error');
  }
}

export function restoreSplitTabs(entries: SplitState[], activeIdx = 0, wide = false): void {
  if (!entries || !entries.length) {
    closeSplitPane();
    return;
  }
  state.splitWide = Boolean(wide);
  state.splitTabs = entries.map(e => makeSplitTab(e));
  const active = state.splitTabs[Math.min(activeIdx, state.splitTabs.length - 1)] || state.splitTabs[0]!;
  state.activeSplitTabId = active.id || null;
  persistSessionTabs();
  openSplitPane({ ...active, tabId: active.id, newTab: false, pushHistory: false });
  if (!state.mainTabs.length && !state.currentSection && !state.currentPart) {
    // Split-only tab group: give the main pane the split document instead of stranding Home.
    window.location.hash = buildSplitHash(active);
  }
}

registerSplitTabHandlers({
  restore: restoreSplitTabs,
  close: closeSplitPane,
});

export function getActiveSplitDoc(): SectionDocData | null {
  return activeSplitDoc;
}

export function getActiveSplitSectionRef(): WorkspaceSectionRef | null {
  return activeSplitSectionRef();
}

if (dom.splitPane) {
  dom.splitPane.addEventListener('click', async (e) => {
    if (await splitParaTools.handleClick(e)) return;
    const t = e.target as Element | null;
    const splitTabClose = t?.closest<HTMLElement>('[data-split-tab-close]');
    if (splitTabClose?.dataset.splitTabClose) {
      e.preventDefault();
      e.stopPropagation();
      closeSplitTab(splitTabClose.dataset.splitTabClose);
      return;
    }
    const splitTabBtn = t?.closest<HTMLElement>('[data-split-tab]');
    if (splitTabBtn) {
      const tab = state.splitTabs.find(x => x.id === splitTabBtn.dataset.splitTab);
      if (tab) openSplitPane({ ...tab, tabId: tab.id, newTab: false, pushHistory: false });
      return;
    }
    const newSplitTabBtn = t?.closest('[data-split-tabs-act="new-tab"]');
    if (newSplitTabBtn) {
      void openEmptySplitTab();
      return;
    }
    const saveSplitGroupBtn = t?.closest('[data-split-tabs-act="save-group"]');
    if (saveSplitGroupBtn) {
      openSaveTabGroupMenu(saveSplitGroupBtn);
      return;
    }

    const splitPin = t?.closest('#split-btn-pin');
    if (splitPin) {
      const ref = activeSplitSectionRef();
      if (ref) toggleSplitPinMenu(splitPin, ref);
      return;
    }
    const splitRefs = t?.closest('#split-btn-refs');
    if (splitRefs && state.splitState) {
      openRefsLedgerPopover(splitRefs, dom.splitPane, state.splitState.title);
      return;
    }
    const splitCited = t?.closest('#split-btn-cited');
    if (splitCited && activeSplitGraph && state.splitState) {
      openCitedByPopover(splitCited, activeSplitGraph, state.splitState.title);
      return;
    }
    const splitNews = t?.closest('#split-btn-news');
    if (splitNews && activeSplitNewsCtx) {
      openNewsActivityFor(splitNews, activeSplitNewsCtx);
      return;
    }

    const partBtn = t?.closest<HTMLElement>('[data-split-part]');
    if (partBtn && state.splitState) {
      openSplitPane({
        kind: 'part',
        title: state.splitState.title,
        partId: partBtn.dataset.splitPart,
        full: partBtn.dataset.splitFull === '1',
        newTab: false,
        pushHistory: true,
      });
      return;
    }

    const actBtn = t?.closest<HTMLElement>('[data-split-act]');
    if (actBtn) {
      const act = actBtn.dataset.splitAct;
      if (act === 'close') closeSplitPane();
      else if (act === 'promote') promoteSplitToMain();
      else if (act === 'to-main-tab') moveActiveSplitToMainTab();
      else if (act === 'swap') swapSplitWithMain();
      else if (act === 'wide') {
        state.splitWide = !state.splitWide;
        dom.mainStage?.classList.toggle('is-split-wide', state.splitWide);
        actBtn.classList.toggle('is-active', state.splitWide);
        persistSessionTabs();
      } else if (act === 'copy') {
        const url = new URL(buildSplitHash(), window.location.href).href;
        await copyText(url, 'Link copied', 'Couldn’t copy the link');
      } else if (act === 'font-dec') adjustFontSize(-1);
      else if (act === 'font-inc') adjustFontSize(1);
      else if (act === 'back') {
        const tab = activeSplitTab();
        if (tab && tab.history && tab.history.length > 1) {
          tab.history.pop();
          const prev = tab.history[tab.history.length - 1];
          if (prev) openSplitPane({ ...prev, tabId: tab.id, newTab: false, pushHistory: false });
        }
      }
      return;
    }

    const unitBtn = t?.closest<HTMLElement>('[data-split-unit]');
    if (unitBtn && state.splitState) {
      openSplitPane({
        kind: 'section',
        tier: state.splitState.tier,
        title: state.splitState.title,
        sectionId: state.splitState.sectionId,
        para: null,
        unit: unitBtn.dataset.splitUnit,
        newTab: false,
        pushHistory: false,
      });
      return;
    }

    if (handlePartTocCarouselClick(e, dom.splitPane, { titleNum: state.splitState?.title || state.currentTitle, signal: splitAbort?.signal })) {
      return;
    }

    const anchorTrigger = t?.closest<HTMLElement>('[data-anchor]');
    if (anchorTrigger?.dataset.anchor) {
      e.preventDefault();
      const scope = anchorTrigger.closest('.full-section') || dom.splitPane;
      scrollToAnchor(anchorTrigger.dataset.anchor, scope);
      return;
    }

    const localPara = t?.closest<HTMLElement>('a.xref-local[data-local-para]');
    if (localPara) {
      e.preventDefault();
      const para = localPara.dataset.localPara || '';
      const scope = localPara.closest('.full-section') || dom.splitPane;
      if (hasAnchorTarget(dom.splitPane, localPara, para)) {
        highlightTarget(scope, para, 0);
      } else {
        const parsed = parseCfrHref(localPara.getAttribute('href') || '', state.splitState?.title || state.currentTitle);
        if (parsed && parsed.kind === 'section') {
          openSplitPane({ title: parsed.title, sectionId: parsed.section, para: parsed.para, pushHistory: true });
        }
      }
      return;
    }

    const figLink = t?.closest('a.reg-figure:not(.is-broken)');
    if (figLink && dom.splitPane.contains(figLink)) {
      e.preventDefault();
      openFigureModal(figLink);
      return;
    }

    const link = t?.closest('a[href^="#"]');
    if (link && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && link.getAttribute('target') !== '_blank') {
      const isInlineRef = !link.classList.contains('xref-local')
        && Boolean(link.closest('.reg-body, .full-section .reg-body, .front-matter'))
        && link.classList.contains('xref');
      if (isInlineRef) return;
      const parsed = parseCfrHref(link.getAttribute('href'), state.splitState?.title || state.currentTitle);
      if (parsed && parsed.kind === 'section') {
        e.preventDefault();
        openSplitPane({
          kind: 'section',
          title: parsed.title,
          sectionId: parsed.section,
          para: parsed.para,
          unit: parsed.unit,
          newTab: false,
          pushHistory: true,
        });
      } else if (parsed && parsed.kind === 'part') {
        e.preventDefault();
        openSplitPane({
          kind: 'part',
          title: parsed.title,
          partId: parsed.part,
          newTab: false,
          pushHistory: true,
        });
      }
    }
  });

  dom.splitPane.addEventListener('keydown', (e) => {
    handlePartTocCarouselKeydown(e, {
      titleNum: state.splitState?.title || state.currentTitle,
      signal: splitAbort?.signal,
    });
  });

  bindBrokenImageFallback(dom.splitPane, () => activeSplitDoc?.ecfr_url || '');
}

on('split:open', (opts) => openSplitPane(opts as OpenSplitOptions));
on('split:new-tab', () => { void openEmptySplitTab(); });
