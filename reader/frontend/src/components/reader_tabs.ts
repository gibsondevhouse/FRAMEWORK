import { ReaderTabEntry, RefTier, SplitState, state, TabGroupRecord } from '../state';
import { emit } from '../core/events';
import { constCitation, constHref, constUnitName, constUnitSubhead } from '../core/constitution';
import { lawHref } from '../core/plaw';
import { uscCite } from '../core/usc_label';
import { cleanInlineLabel, escapeHtml, icon, showToast } from '../dom';
import { dom } from '../state_init';

// --- In-app Reader Tabs (Main Pane + Coordinated Workspace Tab Groups) ---
const SESSION_TABS_KEY = 'framework_session_tabs_v1';

let splitRestorer: ((tabs: SplitState[], activeIdx: number, wide?: boolean) => void) | null = null;
let splitCloser: (() => void) | null = null;

export function registerSplitTabHandlers({
  restore,
  close,
}: {
  restore?: (tabs: SplitState[], activeIdx: number, wide?: boolean) => void;
  close?: () => void;
} = {}): void {
  if (restore) splitRestorer = restore;
  if (close) splitCloser = close;
}

export const NEW_TAB_HREF = '#/tab/new';

export interface TabHrefTarget {
  kind?: 'section' | 'part' | 'empty';
  title?: number;
  sectionId?: string;
  section?: string;
  partId?: string;
  part?: string;
  unit?: string | null;
  full?: boolean;
  para?: string | null;
  label?: string;
  heading?: string;
  tier?: RefTier | string;
  href?: string;
  id?: string;
}

function isNonCfrTier(tier: string | undefined): boolean {
  return tier === 'usc' || tier === 'const' || tier === 'plaw';
}

function resolveTabTitle(meta: TabHrefTarget): number {
  if (isNonCfrTier(meta.tier)) {
    const n = Number(meta.title);
    return Number.isFinite(n) ? n : 0;
  }
  return Number(meta.title) || state.currentTitle || state.installedTitles[0]?.title || 0;
}

export function buildReaderHref(entry: TabHrefTarget | null | undefined): string {
  if (!entry) return '#/';
  if (entry.kind === 'empty') return NEW_TAB_HREF;
  if (entry.href && entry.tier && entry.tier !== 'cfr' && entry.tier !== 'cross') return entry.href;
  if (entry.tier === 'const') {
    return `#/constitution/${encodeURIComponent(String(entry.sectionId || ''))}`;
  }
  if (entry.tier === 'plaw') {
    let h = `#/law/${encodeURIComponent(String(entry.sectionId || ''))}`;
    if (entry.unit === 'full') h += '/full';
    else if (entry.unit) h += `/${encodeURIComponent(String(entry.unit))}`;
    return h;
  }
  if (entry.tier === 'usc') {
    const t = Number(entry.title);
    let h = `#/usc/${t}/section/${encodeURIComponent(String(entry.sectionId || ''))}`;
    if (entry.unit === 'full') h += '/full';
    else if (entry.unit) h += `/${encodeURIComponent(String(entry.unit))}`;
    if (entry.para) h += `?p=${encodeURIComponent(String(entry.para))}`;
    return h;
  }
  const t = Number(entry.title) || state.currentTitle || state.installedTitles[0]?.title || 0;
  if (!t) return '#/';
  if (entry.kind === 'part' && entry.partId) {
    return `#/title/${t}/part/${encodeURIComponent(String(entry.partId))}${entry.full ? '/full' : ''}`;
  }
  let h = `#/title/${t}/section/${encodeURIComponent(String(entry.sectionId || ''))}`;
  if (entry.unit === 'full') h += '/full';
  else if (entry.unit) h += `/${encodeURIComponent(String(entry.unit))}`;
  if (entry.para) h += `?p=${encodeURIComponent(String(entry.para))}`;
  return h;
}

export function tabIdentityMatch(a: TabHrefTarget | null | undefined, b: TabHrefTarget | null | undefined): boolean {
  if (!a || !b) return false;
  if (a.kind === 'empty' || b.kind === 'empty') {
    return Boolean(a.kind === 'empty' && b.kind === 'empty' && a.id && b.id && a.id === b.id);
  }
  const ka = a.kind || (a.partId && !a.sectionId ? 'part' : 'section');
  const kb = b.kind || (b.partId && !b.sectionId ? 'part' : 'section');
  const ta = a.tier || 'cfr';
  const tb = b.tier || 'cfr';
  if (isNonCfrTier(ta) || isNonCfrTier(tb)) {
    if (ta !== tb || ka !== kb || Number(a.title || 0) !== Number(b.title || 0)) return false;
    if (ka === 'part') return String(a.partId || '') === String(b.partId || '') && Boolean(a.full) === Boolean(b.full);
    return String(a.sectionId || '') === String(b.sectionId || '');
  }
  if (ka !== kb || Number(a.title) !== Number(b.title)) return false;
  if (ka === 'part') return String(a.partId) === String(b.partId) && Boolean(a.full) === Boolean(b.full);
  return String(a.sectionId) === String(b.sectionId);
}

export function formatTabLabel(entry: TabHrefTarget): string {
  if (entry.kind === 'empty') return entry.label || 'New tab';
  if (entry.label) return entry.label;
  if (entry.tier === 'usc') return `${uscCite(Number(entry.title))} § ${entry.sectionId || ''}`;
  if (entry.tier === 'const') return 'U.S. Const.';
  if (entry.tier === 'plaw') return `Pub. L. ${entry.sectionId || ''}`;
  const t = Number(entry.title) || state.currentTitle || state.installedTitles[0]?.title || 0;
  if (entry.kind === 'part' && entry.partId) {
    return `${t} CFR Part ${entry.partId}${entry.full ? ' — Full' : ''}`;
  }
  return `${t} CFR § ${entry.sectionId || ''}`;
}

export function persistSessionTabs(): void {
  try {
    sessionStorage.setItem(SESSION_TABS_KEY, JSON.stringify({
      mainTabs: state.mainTabs,
      activeMainTabId: state.activeMainTabId,
      splitTabs: state.splitTabs,
      activeSplitTabId: state.activeSplitTabId,
      splitWide: state.splitWide,
    }));
  } catch { /* ignore storage errors */ }
}

export interface SessionTabsSnapshot {
  mainTabs?: ReaderTabEntry[];
  activeMainTabId?: string | null;
  splitTabs?: SplitState[];
  activeSplitTabId?: string | null;
  splitWide?: boolean;
}

export function restoreSessionTabsSnapshot(): SessionTabsSnapshot | null {
  try {
    const raw = sessionStorage.getItem(SESSION_TABS_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as SessionTabsSnapshot | null;
    if (data && Array.isArray(data.mainTabs)) {
      state.mainTabs = data.mainTabs;
      state.activeMainTabId = data.activeMainTabId || data.mainTabs[0]?.id || null;
    }
    return data;
  } catch {
    return null;
  }
}

function makeMainTabEntry(meta: TabHrefTarget): ReaderTabEntry {
  const kind: 'section' | 'part' | 'empty' = meta.kind || (meta.partId && !meta.sectionId ? 'part' : 'section');
  const tier = (kind === 'empty' ? 'local' : (meta.tier || 'cfr')) as RefTier;
  const title = kind === 'empty' ? 0 : resolveTabTitle({ ...meta, tier });
  return {
    id: meta.id || `mtab_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
    kind,
    title,
    sectionId: meta.sectionId ? String(meta.sectionId) : undefined,
    partId: meta.partId ? String(meta.partId) : undefined,
    unit: meta.unit || null,
    full: Boolean(meta.full),
    para: meta.para || null,
    label: cleanInlineLabel(meta.label || '') || formatTabLabel({ kind, title, sectionId: meta.sectionId, partId: meta.partId, full: meta.full, tier }),
    heading: cleanInlineLabel(meta.heading || ''),
    tier,
    href: kind === 'empty'
      ? NEW_TAB_HREF
      : (meta.href || buildReaderHref({ kind, title, sectionId: meta.sectionId, partId: meta.partId, unit: meta.unit, full: meta.full, para: meta.para, tier })),
  };
}

export function syncMainTabFromRoute(meta: TabHrefTarget): void {
  const next = makeMainTabEntry(meta);
  const openAsNew = state.pendingNewMainTab;
  state.pendingNewMainTab = false;

  if (openAsNew) {
    const existing = state.mainTabs.find(t => tabIdentityMatch(t, next));
    if (existing) {
      Object.assign(existing, { ...next, id: existing.id });
      state.activeMainTabId = existing.id;
    } else {
      state.mainTabs.push(next);
      state.activeMainTabId = next.id;
    }
  } else {
    const active = state.mainTabs.find(t => t.id === state.activeMainTabId);
    if (active) {
      if (active.kind === 'empty' && next.kind !== 'empty') {
        const dup = state.mainTabs.find(t => t.id !== active.id && tabIdentityMatch(t, next));
        if (dup) {
          const activeIdx = state.mainTabs.indexOf(active);
          if (activeIdx >= 0) state.mainTabs.splice(activeIdx, 1);
          Object.assign(dup, { ...next, id: dup.id });
          state.activeMainTabId = dup.id;
        } else {
          Object.assign(active, { ...next, id: active.id });
        }
      } else if (active.kind === 'empty' && next.kind === 'empty') {
        // Keep the existing active empty tab identity stable on refresh.
      } else {
        Object.assign(active, { ...next, id: active.id });
      }
    } else {
      const same = state.mainTabs.find(t => tabIdentityMatch(t, next));
      if (same) {
        Object.assign(same, { ...next, id: same.id });
        state.activeMainTabId = same.id;
      } else {
        state.mainTabs.push(next);
        state.activeMainTabId = next.id;
      }
    }
  }
  persistSessionTabs();
  renderMainTabs();
}

export function hideMainTabs(): void {
  if (dom.mainTabs) dom.mainTabs.hidden = true;
}

export function savableTabCounts(): { main: number; split: number; total: number } {
  const main = state.mainTabs.filter(t => t.kind !== 'empty').length;
  const split = state.splitTabs.filter(t => t.kind !== 'empty').length;
  return { main, split, total: main + split };
}

export function hasSavableReaderTabs(): boolean {
  return savableTabCounts().total > 0;
}

export function hasActiveMainReader(): boolean {
  return Boolean(
    state.currentSection
    || state.currentPart
    || (state.currentUscSection && state.currentUscTitle)
    || state.currentConstUnit
    || state.currentPlaw,
  );
}

export function activeMainReaderTarget(): TabHrefTarget | null {
  if (state.currentSection) {
    return {
      kind: 'section',
      tier: 'cfr',
      title: state.currentTitle,
      sectionId: state.currentSection.id,
      unit: state.currentSection.unit,
      label: `${state.currentTitle} CFR ${cleanInlineLabel(state.currentSection.label)}`,
      heading: state.currentSection.section_title || '',
      href: buildReaderHref({ kind: 'section', tier: 'cfr', title: state.currentTitle, sectionId: state.currentSection.id, unit: state.currentSection.unit }),
    };
  }
  if (state.currentPart) {
    const full = state.activeRoute.endsWith('/full');
    return {
      kind: 'part',
      tier: 'cfr',
      title: state.currentTitle,
      partId: state.currentPart,
      full,
      label: `${state.currentTitle} CFR Part ${state.currentPart}${full ? ' — Full' : ''}`,
      href: buildReaderHref({ kind: 'part', tier: 'cfr', title: state.currentTitle, partId: state.currentPart, full }),
    };
  }
  if (state.currentConstUnit) {
    return {
      kind: 'section',
      tier: 'const',
      title: 0,
      sectionId: state.currentConstUnit.id,
      label: constCitation(state.currentConstUnit.label),
      heading: constUnitSubhead(state.currentConstUnit, 0) || constUnitName(state.currentConstUnit),
      href: constHref(state.currentConstUnit.id),
    };
  }
  if (state.currentUscSection && state.currentUscTitle) {
    return {
      kind: 'section',
      tier: 'usc',
      title: state.currentUscTitle,
      sectionId: state.currentUscSection.id,
      unit: state.currentUscSection.unit || null,
      label: `${uscCite(state.currentUscTitle)} ${cleanInlineLabel(state.currentUscSection.label)}`,
      heading: state.currentUscSection.heading || '',
      href: buildReaderHref({ kind: 'section', tier: 'usc', title: state.currentUscTitle, sectionId: state.currentUscSection.id, unit: state.currentUscSection.unit }),
    };
  }
  if (state.currentPlaw) {
    return {
      kind: 'section',
      tier: 'plaw',
      title: state.currentPlaw.congress,
      sectionId: state.currentPlaw.id,
      label: state.currentPlaw.label,
      heading: state.currentPlaw.title || '',
      href: lawHref(state.currentPlaw.id),
    };
  }
  return null;
}

export function renderMainTabs(): void {
  if (!dom.mainTabs) return;
  const isReader = hasActiveMainReader() || Boolean(state.currentEmptyMainTab);
  const show = isReader && state.mainTabs.length >= 1;
  dom.mainTabs.hidden = !show;
  if (!show) {
    dom.mainTabs.innerHTML = '';
    return;
  }

  const canClose = state.mainTabs.length > 1;
  const pillsHtml = state.mainTabs.map(t => {
    const active = t.id === state.activeMainTabId;
    const isEmpty = t.kind === 'empty';
    const rawTier = isEmpty ? 'local' : (t.tier || 'cfr');
    const tier = rawTier === 'cfr' && state.currentSection && Number(t.title) !== Number(state.currentTitle)
      ? 'cross'
      : rawTier;
    const labelText = formatTabLabel(t);
    const titleAttr = `${labelText}${t.heading ? ` — ${t.heading}` : ''}`;
    return `
      <div class="reader-tab${active ? ' is-active' : ''}${isEmpty ? ' is-empty' : ''}" data-ref-tier="${tier}" role="presentation">
        <button type="button" class="reader-tab-btn" role="tab" aria-selected="${active ? 'true' : 'false'}" data-tab-switch="${escapeHtml(t.id)}" title="${escapeHtml(titleAttr)}">
          <span class="tier-pip" aria-hidden="true"></span>
          <span class="reader-tab-label">${escapeHtml(labelText)}</span>
        </button>
        ${canClose ? `<button type="button" class="reader-tab-close" data-tab-close="${escapeHtml(t.id)}" aria-label="Close ${escapeHtml(labelText)}" title="Close tab">${icon('close')}</button>` : ''}
      </div>`;
  }).join('');

  const splitLauncher = state.splitTabs.length === 0
    ? `<button type="button" class="btn btn-small reader-tabs-split-btn" data-tabs-act="open-split-new" title="Open side-by-side reader" aria-label="Open side-by-side reader">${icon('pin')} <span>Side-by-side</span></button>`
    : '';

  const saveDisabled = hasSavableReaderTabs() ? '' : ' disabled';
  dom.mainTabs.innerHTML = `
    <div class="reader-tabs-strip">${pillsHtml}<button type="button" class="reader-tab-add" data-tabs-act="new-tab" aria-label="New reader tab" title="New tab">${icon('plus')}</button></div>
    <div class="reader-tabs-acts">
      ${splitLauncher}
      <button type="button" class="btn btn-small reader-tabs-save" data-tabs-act="save-group" aria-label="Save tab group" title="Save current main & side-by-side tabs as a workspace tab group"${saveDisabled}>${icon('folder')} <span>Save group</span></button>
    </div>`;
}

function captureCurrentRouteToMainTabIfEmpty(): void {
  if (state.mainTabs.length > 0) return;
  const cur = activeMainReaderTarget();
  if (cur) syncMainTabFromRoute(cur);
}

export function openNewEmptyMainTab(): ReaderTabEntry {
  captureCurrentRouteToMainTabIfEmpty();
  const entry = makeMainTabEntry({
    kind: 'empty',
    tier: 'local',
    title: 0,
    label: 'New tab',
    href: NEW_TAB_HREF,
  });
  state.mainTabs.push(entry);
  state.activeMainTabId = entry.id;
  state.pendingNewMainTab = false;
  persistSessionTabs();
  renderMainTabs();
  if (window.location.hash === NEW_TAB_HREF) {
    emit('route:refresh');
  } else {
    window.location.hash = NEW_TAB_HREF;
  }
  return entry;
}

export function openMainReaderTab(opts: TabHrefTarget = {}): ReaderTabEntry | null {
  if (opts.kind === 'empty') return openNewEmptyMainTab();
  const kind: 'section' | 'part' = opts.kind || (opts.partId && !opts.sectionId ? 'part' : 'section');
  const provisionalTier = opts.tier;
  const title = resolveTabTitle(opts);
  const tier = provisionalTier || (title !== state.currentTitle ? 'cross' : 'cfr');
  const target: TabHrefTarget = {
    kind,
    title,
    sectionId: opts.sectionId || opts.section || undefined,
    partId: opts.partId || opts.part || undefined,
    unit: opts.unit || null,
    full: Boolean(opts.full),
    para: opts.para || null,
    label: opts.label || formatTabLabel({ kind, title, sectionId: opts.sectionId || opts.section, partId: opts.partId || opts.part, full: opts.full, tier }),
    heading: opts.heading || '',
    tier,
  };
  const href = opts.href || buildReaderHref(target);
  target.href = href;

  captureCurrentRouteToMainTabIfEmpty();

  const existing = state.mainTabs.find(t => tabIdentityMatch(t, target));
  if (existing) {
    existing.href = href;
    existing.para = target.para || null;
    existing.unit = target.unit || null;
    state.activeMainTabId = existing.id;
    persistSessionTabs();
    renderMainTabs();
    if (window.location.hash !== href) window.location.hash = href;
    else showToast(`${formatTabLabel(existing)} focused`);
    return existing;
  }

  state.pendingNewMainTab = true;
  if (window.location.hash === href) {
    syncMainTabFromRoute(target);
    return state.mainTabs.find(t => t.id === state.activeMainTabId) || null;
  }
  window.location.hash = href;
  return null;
}

export function switchMainTab(tabId: string): void {
  const tab = state.mainTabs.find(t => t.id === tabId);
  if (!tab) return;
  state.activeMainTabId = tab.id;
  persistSessionTabs();
  renderMainTabs();
  if (tab.href && window.location.hash !== tab.href) {
    window.location.hash = tab.href;
  }
}

export function closeMainTab(tabId: string): void {
  if (state.mainTabs.length <= 1) return;
  const idx = state.mainTabs.findIndex(t => t.id === tabId);
  if (idx < 0) return;
  const wasActive = state.mainTabs[idx]!.id === state.activeMainTabId;
  state.mainTabs.splice(idx, 1);
  if (wasActive) {
    const next = state.mainTabs[Math.min(idx, state.mainTabs.length - 1)] || state.mainTabs[0];
    state.activeMainTabId = next?.id || null;
    persistSessionTabs();
    if (next?.href && window.location.hash !== next.href) {
      window.location.hash = next.href;
    } else {
      renderMainTabs();
    }
  } else {
    persistSessionTabs();
    renderMainTabs();
  }
}

export function suggestTabGroupName(): string {
  const savedMain = state.mainTabs.filter(t => t.kind !== 'empty');
  const savedSplit = state.splitTabs.filter(t => t.kind !== 'empty');
  const m = savedMain.find(t => t.id === state.activeMainTabId) || savedMain[0];
  const s = savedSplit.find(t => t.id === state.activeSplitTabId) || savedSplit[0];
  const mLabel = m ? formatTabLabel(m) : '';
  const sLabel = s ? formatTabLabel(s) : '';
  if (mLabel && sLabel) return `${mLabel} + ${sLabel}`;
  const total = savableTabCounts().total;
  return mLabel ? `${mLabel}${total > 1 ? ` (${total} tabs)` : ''}` : `Research tabs (${total})`;
}

export function buildTabGroupSnapshot(customName = ''): TabGroupRecord {
  const savedMain = state.mainTabs.filter(t => t.kind !== 'empty');
  const savedSplit = state.splitTabs.filter(s => s.kind !== 'empty');
  const activeMainId = state.activeMainTabId;
  const activeSplitId = state.activeSplitTabId;
  const activeMainIdx = Math.max(0, savedMain.findIndex(t => t.id === activeMainId));
  const activeSplitIdx = Math.max(0, savedSplit.findIndex(t => t.id === activeSplitId));
  return {
    id: `grp_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
    name: (customName || '').trim() || suggestTabGroupName(),
    saved_at: new Date().toISOString(),
    mainTabs: savedMain.map(t => ({
      id: t.id,
      kind: t.kind,
      title: Number(t.title),
      sectionId: t.sectionId,
      partId: t.partId,
      unit: t.unit || null,
      full: Boolean(t.full),
      para: t.para || null,
      label: formatTabLabel(t),
      heading: t.heading || '',
      tier: t.tier || 'cfr',
      href: t.href || buildReaderHref(t),
    })),
    activeMainIdx: Math.min(activeMainIdx, Math.max(0, savedMain.length - 1)),
    splitTabs: savedSplit.map(s => ({
      id: s.id,
      kind: s.kind || (s.partId && !s.sectionId ? 'part' : 'section'),
      tier: s.tier || 'cfr',
      href: s.href || buildReaderHref(s),
      title: Number(s.title),
      sectionId: s.sectionId,
      partId: s.partId,
      unit: s.unit || null,
      full: Boolean(s.full),
      para: s.para || null,
      label: s.label || formatTabLabel(s),
      heading: s.heading || '',
    })),
    activeSplitIdx: Math.min(activeSplitIdx, Math.max(0, savedSplit.length - 1)),
    splitWide: Boolean(state.splitWide),
  };
}

export function restoreTabGroup(group: TabGroupRecord | null | undefined): void {
  if (!group) return;
  const restoredMain = (group.mainTabs || []).map((t: ReaderTabEntry) => makeMainTabEntry(t));
  state.mainTabs = restoredMain;
  const activeMain = restoredMain[Math.min(group.activeMainIdx || 0, Math.max(0, restoredMain.length - 1))] || null;
  state.activeMainTabId = activeMain?.id || null;
  state.splitWide = Boolean(group.splitWide);

  const restoredSplit = Array.isArray(group.splitTabs) ? group.splitTabs : [];
  if (restoredSplit.length > 0 && splitRestorer) {
    splitRestorer(restoredSplit, group.activeSplitIdx || 0, group.splitWide);
  } else if (splitCloser) {
    splitCloser();
  }

  persistSessionTabs();
  renderMainTabs();
  const total = restoredMain.length + restoredSplit.length;
  showToast(`Restored “${group.name}” (${total} ${total === 1 ? 'tab' : 'tabs'})`);

  if (activeMain?.href && window.location.hash !== activeMain.href) {
    window.location.hash = activeMain.href;
  }
}

if (dom.mainTabs) {
  dom.mainTabs.addEventListener('click', (e) => {
    const t = e.target as Element | null;
    const closeBtn = t?.closest<HTMLElement>('[data-tab-close]');
    if (closeBtn?.dataset.tabClose) {
      e.preventDefault();
      e.stopPropagation();
      closeMainTab(closeBtn.dataset.tabClose);
      return;
    }
    const switchBtn = t?.closest<HTMLElement>('[data-tab-switch]');
    if (switchBtn?.dataset.tabSwitch) {
      switchMainTab(switchBtn.dataset.tabSwitch);
      return;
    }
    const newBtn = t?.closest<HTMLElement>('[data-tabs-act="new-tab"]');
    if (newBtn) {
      openNewEmptyMainTab();
      return;
    }
    const splitNewBtn = t?.closest<HTMLElement>('[data-tabs-act="open-split-new"]');
    if (splitNewBtn) {
      emit('split:new-tab');
      return;
    }
    const saveBtn = t?.closest<HTMLElement>('[data-tabs-act="save-group"]');
    if (saveBtn) {
      emit('tabs:save-group', { anchor: saveBtn });
    }
  });
}
