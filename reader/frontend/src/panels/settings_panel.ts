import { EnvStatusSnapshot, NewsStatusSnapshot, state } from '../state';
import { getJSON } from '../api/client';
import { emit, on } from '../core/events';
import { onView } from '../core/view_dispatch';
import { updateChatContext } from '../components/chat';
import { loadStorage, refreshModelsConfig, formatModelOptionLabel, LOCAL_AI_MODEL_LS_KEY } from '../components/env_modal';
import { adjustFontSize, applyFontSize } from '../components/rail';
import { clearTreeSelection } from '../components/sidebar';
import { setViewHead } from '../components/view_head';
import { enterView, escapeHtml, getMotionLevel, applyMotionLevel, icon, isMac, lsGet, lsSet, plural, showToast } from '../dom';
import { drawerShown, mqMobile, navState, registerDrawerPanel, setNavMode } from '../nav';
import { drLabel, setPanel } from '../panels/shared';
import { dom } from '../state_init';
import { timeAgo } from '../usage';
import { SEP, fmtBytes, segmentedHtml, statPill } from '../components/ui';
import { bindSwitchboardKeys, pageMastheadHtml, switchboardHtml } from '../components/page_shell';
import { dataSourcesHtml, loadDataSources } from '../views/data_sources';
import { integrityHtml, loadIntegrity } from '../views/integrity';

// --- Settings panel ---
state.navStorage = null;
state.navNewsStatus = null;
state.navEnvStatus = null;

export async function loadEnvStatus(): Promise<void> {
  try { state.navEnvStatus = await getJSON<EnvStatusSnapshot>('/api/settings/env'); } catch { state.navEnvStatus = null; }
  if (state.navEnvStatus) refreshSettingsViews();
}

export function timeUntil(iso: string | null | undefined): string {
  if (!iso) return '';
  const s = (Date.parse(iso) - Date.now()) / 1000;
  if (Number.isNaN(s)) return '';
  if (s <= 60) return 'any moment';
  if (s < 3600) return `in ${Math.round(s / 60)}m`;
  if (s < 86400) return `in ${Math.round(s / 3600)}h`;
  return `in ${Math.round(s / 86400)}d`;
}

export function newsSettingsHtml(): string {
  const ns = state.navNewsStatus;
  if (!ns) return '<div class="loading">Checking…</div>';
  if (!ns.sync_enabled) return '<p class="dr-note">News sync is off (<code>NEWS_SYNC=0</code> in <code>reader/.env</code>).</p>';
  const enabled = Object.entries(ns.sources || {}).filter(([, s]) => s.enabled);
  const lastOk = enabled.map(([, s]) => s.last_ok_at).filter(Boolean).sort().pop();
  const nextDue = enabled.map(([, s]) => s.next_due_at).filter(Boolean).sort()[0];
  const backing = enabled.filter(([, s]) => s.retry_after);
  const when = backing.length
    ? backing.map(([, s]) => `${escapeHtml(s.last_error || 'Update failed')} · retrying ${escapeHtml(timeUntil(s.retry_after))}`).join(' · ')
    : `Last update ${lastOk ? escapeHtml(timeAgo(Date.parse(lastOk))) : 'never'} · next check ${nextDue ? escapeHtml(timeUntil(nextDue)) || 'due now' : '—'}`;
  return `
    <div class="dr-row is-static"><span class="dr-name">Federal Register</span><span class="dr-time">on</span></div>
    <div class="dr-row is-static"><span class="dr-name">DOL enforcement</span><span class="dr-time">${ns.dol_configured ? 'on' : 'off'}</span></div>
    ${ns.dol_configured ? '' : '<p class="dr-note">Enforcement requires a free <code>DOL_API_KEY</code>. <a class="dr-inline-link" href="#/help">Open setup guide</a> or <button type="button" class="dr-inline-btn" data-open-env="dol_api_key">enter key</button>.</p>'}
    <p class="dr-note">${when}</p>`;
}

export async function loadNewsSettings(): Promise<void> {
  try { state.navNewsStatus = await getJSON<NewsStatusSnapshot>('/api/news/status'); } catch { state.navNewsStatus = { sync_enabled: false, sources: {}, dol_configured: false }; }
  refreshSettingsViews();
}

export const settingSeg = (name: string, value: string, opts: Array<[string, string]>, disabled = false): string => segmentedHtml({
  label: name,
  value,
  cls: 'seg',
  dataAttr: `data-set="${escapeHtml(name)}" data-value`,
  items: opts.map(([v, label]) => ({ value: v, label, attrs: disabled ? 'disabled' : '' })),
});

export function settingsLocalAiHtml(): string {
  const cfg = state.chatConfig;
  const provLabel = cfg.provider === 'openai' ? 'Local server' : 'Ollama';
  if (cfg.configured && cfg.models.length) {
    return `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
        ${statPill('synced', `Connected (${provLabel})`)}
        <code style="font:12px var(--mono);color:var(--fg-2)">${escapeHtml(cfg.base_url || 'http://127.0.0.1:11434')}</code>
      </div>
      <select class="set-select" data-set-model aria-label="Local AI model" style="width:100%;margin:0;height:32px">${cfg.models.map(m =>
        `<option value="${escapeHtml(m.id)}"${(dom.modelSelect.value || lsGet(LOCAL_AI_MODEL_LS_KEY) || cfg.default) === m.id ? ' selected' : ''}>${escapeHtml(formatModelOptionLabel(m))}</option>`).join('')}</select>
      <p class="dr-note">4B+ tool-capable models are the sweet spot; 1–3B models use Auto-search and shorter answers. Local models stay the default; opt-in OpenRouter cloud support is planned.</p>
      <div class="setup-card-actions">
        <button type="button" class="btn btn-sm" data-set-act="ai-refresh">${icon('refresh')} Refresh models</button>
        <button type="button" class="btn btn-sm" data-open-env="local_ai_url">${icon('key')} Change endpoint</button>
      </div>`;
  }
  const pill = statPill(cfg.reachable ? 'stale' : 'uninstalled', cfg.reachable ? 'No models' : 'Offline');
  return `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
      ${pill}
      ${cfg.base_url ? `<code style="font:12px var(--mono);color:var(--fg-3)">${escapeHtml(cfg.base_url)}</code>` : ''}
    </div>
    <p class="dr-note">${escapeHtml(cfg.error || 'No local AI server detected.')}${cfg.hint ? ' ' + escapeHtml(cfg.hint) : ''}</p>
    <div class="setup-card-actions">
      <button type="button" class="btn btn-sm btn-accent" data-set-act="ai-refresh">${icon('refresh')} Check connection</button>
      <button type="button" class="btn btn-sm" data-open-env="local_ai_url">${icon('key')} Set up local AI</button>
    </div>`;
}

export function settingsStorageHtml(): string {
  const st = state.navStorage;
  if (!st) return '<div class="loading">Measuring…</div>';
  return `
    <div class="set-total"><span class="set-total-val">${fmtBytes(st.total_bytes) || '0 KB'}</span><span class="set-total-sub">on disk in ${plural(st.titles.length, 'title')}</span></div>
    ${st.titles.map(t => {
      const meta = state.installedTitles.find(x => x.title === t.title);
      return `<div class="dr-row is-static"><span class="dr-num">${t.title}</span><span class="dr-name">${escapeHtml(meta ? meta.name : `Title ${t.title}`)}</span><span class="dr-time">${fmtBytes(t.bytes)}</span></div>`;
    }).join('')}
    ${st.legacy_bytes ? `<div class="dr-row is-static"><span class="dr-num"></span><span class="dr-name">Title 29 legacy copy</span><span class="dr-time">${fmtBytes(st.legacy_bytes)}</span></div>` : ''}
    <div class="set-row">
      <span class="set-name">Temporary files<span class="set-sub">${st.temp_files ? `${plural(st.temp_files, 'file')} from unfinished downloads` : 'None left over'}</span></span>
      <button type="button" class="btn btn-sm" data-set-act="prune"${st.temp_files ? '' : ' disabled'}>${st.temp_files ? `Clean up ${fmtBytes(st.temp_bytes)}` : 'Clean'}</button>
    </div>`;
}

export function settingsKeysHtml(): string {
  const mod = isMac ? '⌘' : 'Ctrl ';
  const keys: Array<[string, string]> = [
    [`${mod} K`, 'Search or jump to a section'], ['/', 'Search'], ['>', 'Commands, in search'],
    [`${mod} B`, 'Toggle sidebar or framework drawer'], [`${mod} J`, 'Ask AI'], [`${mod} D`, 'Pin section to a workspace'],
    ['G H', 'Home'], ['G P', 'Workspaces'], ['G N', 'Newsroom'], ['G L', 'Library'], ['G S', 'Settings'],
    ['G T', 'Framework start'], ['G C', 'Framework contents'],
    [isMac ? '⌥ 1–7' : 'Alt 1–7', 'Main pages & framework shortcuts'], ['Esc', 'Close the floating drawer'],
  ];
  return `<dl class="set-keys">${keys.map(([k, v]) => `<div><dt>${k.split(' ').map(x => `<kbd>${escapeHtml(x)}</kbd>`).join('')}</dt><dd>${escapeHtml(v)}</dd></div>`).join('')}</dl>`;
}

export function renderSettingsPanel() {
  const size = parseInt(lsGet('fontSize') || '', 10) || 16;
  const envKeys = state.navEnvStatus && state.navEnvStatus.keys;
  const dolConfigured = Boolean(envKeys?.DOL_API_KEY?.configured);
  const settingsMeta = `${state.chatConfig.configured ? 'Local AI on' : 'Local AI off'} · ${dolConfigured ? 'DOL key set' : 'News · Storage'}`;
  setPanel('settings', `
    <section class="dr-sec">${drLabel('Quick settings')}
      <div class="set-row"><span class="set-name">Reading text</span>
        <span class="set-quick-size" role="group" aria-label="Reading text size">
          <button type="button" data-set-act="font-dec" aria-label="Smaller text">A−</button>
          <span class="set-val" data-size-val>${size} px</span>
          <button type="button" data-set-act="font-inc" aria-label="Larger text">A+</button>
        </span></div>
      <div class="set-row"><span class="set-name">Drawer${mqMobile.matches ? '<span class="set-sub">Overlay on narrow screens</span>' : ''}</span>${settingSeg('mode', mqMobile.matches ? 'flyout' : navState.mode, [['pinned', 'Pinned'], ['flyout', 'Overlay']], mqMobile.matches)}</div>
      <div class="set-row"><span class="set-name">Motion</span>${settingSeg('motion', getMotionLevel(), [['none', 'No'], ['less', 'Less'], ['full', 'Full']])}</div>
    </section>
    <section class="dr-sec">${drLabel('Quick actions')}
      <div class="set-quick-acts">
        <button type="button" class="dr-act" data-open-env="">${icon('key')} Edit API keys</button>
        <button type="button" class="dr-act" data-set-act="news-refresh">${icon('news')} Check for news</button>
        <a class="dr-act" href="#/help">${icon('external')} Connections &amp; API keys</a>
      </div>
    </section>
    <a class="dr-cta" href="#/settings">
      <span class="dr-cta-text"><span class="dr-cta-title">Open settings</span><span class="dr-cta-meta">${escapeHtml(settingsMeta)}</span></span>${icon('chevronRight')}
    </a>`);
  if (!state.navEnvStatus) loadEnvStatus();
}

export type SettingsTab = 'general' | 'sources' | 'integrity';
let settingsTab: SettingsTab = 'general';

function settingsTabsHtml(): string {
  return switchboardHtml({
    id: 'set-tabs', idPrefix: 'set-tab', dataAttr: 'set-tab', panelId: 'set-tab-body', label: 'Settings sections',
    active: settingsTab,
    tabs: [
      { id: 'general', label: 'General', abbr: 'GEN', sub: 'Appearance, Local AI, news, storage, keys', href: '#/settings' },
      { id: 'sources', label: 'Data sources', abbr: 'DATA', sub: 'What to download and keep up to date', href: '#/settings/sources' },
      { id: 'integrity', label: 'Data integrity', abbr: 'CHECK', sub: 'Where each store came from, and whether it is intact', href: '#/settings/integrity' },
    ],
  });
}

export async function renderDataSourcesPage(opts: { enter?: boolean } = {}): Promise<void> {
  settingsTab = 'sources';
  state.currentSection = null;
  state.currentPart = null;
  clearTreeSelection();
  updateChatContext();
  setViewHead('');
  document.title = 'Data sources · Settings · FRAMEWORK';
  const paint = () => {
    dom.view.innerHTML = `<div class="settings-front pg">
      ${pageMastheadHtml({
        folioLeftHtml: `<a href="#/">Home</a>${SEP}<span>Settings</span>`,
        title: 'Data sources',
        subHtml: 'Choose, in plain checkboxes, what FRAMEWORK downloads and keeps up to date from each federal source.',
        tabsHtml: settingsTabsHtml(),
      })}
      <div id="set-tab-body" class="pg-tab-body" role="tabpanel" aria-labelledby="set-tab-sources">${dataSourcesHtml()}</div>
    </div>`;
  };
  paint();
  if (opts.enter) enterView();
  try {
    await loadDataSources();
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'Could not load data sources', 5000);
  }
  if (settingsTab === 'sources' && state.activeRoute.startsWith('/settings/sources')) {
    const body = document.getElementById('set-tab-body');
    if (body) body.innerHTML = dataSourcesHtml();
  }
}

/** Settings → Data integrity (FT-07): the integrity report per framework. */
export async function renderIntegrityPage(opts: { enter?: boolean; online?: boolean } = {}): Promise<void> {
  settingsTab = 'integrity';
  state.currentSection = null;
  state.currentPart = null;
  clearTreeSelection();
  updateChatContext();
  setViewHead('');
  document.title = 'Data integrity · Settings · FRAMEWORK';
  const paint = () => {
    if (!onIntegrityPage()) return;
    dom.view.innerHTML = `<div class="settings-front pg">
      ${pageMastheadHtml({
        folioLeftHtml: `<a href="#/">Home</a>${SEP}<span>Settings</span>`,
        title: 'Data integrity',
        subHtml: 'Is every downloaded framework intact, and where did its text come from? The same report as <code>python -m app.integrity</code>.',
        tabsHtml: settingsTabsHtml(),
      })}
      <div id="set-tab-body" class="pg-tab-body" role="tabpanel" aria-labelledby="set-tab-integrity">${integrityHtml()}</div>
    </div>`;
  };
  const run = loadIntegrity(Boolean(opts.online));
  paint();                                   // shows the buttons disabled while the check runs
  if (opts.enter) enterView();
  await run;
  if (settingsTab === 'integrity') paint();
}

export function renderSettingsPage(opts: { enter?: boolean } = {}) {
  settingsTab = 'general';
  state.currentSection = null;
  state.currentPart = null;
  clearTreeSelection();
  updateChatContext();
  setViewHead('');
  document.title = 'Settings · FRAMEWORK';
  const size = parseInt(lsGet('fontSize') || '', 10) || 16;
  const top = dom.main.scrollTop;
  dom.view.innerHTML = `
    <div class="settings-front pg">
      ${pageMastheadHtml({
        folioLeftHtml: `<a href="#/">Home</a>${SEP}<span>Settings</span>`,
        title: 'Settings',
        subHtml: 'Appearance, Local AI, news sync, storage and keyboard shortcuts. What gets downloaded lives under <a href="#/settings/sources">Data sources</a>.',
        actionsHtml: `<button type="button" class="btn" data-open-env="">${icon('key')} Edit API keys</button>`,
        tabsHtml: settingsTabsHtml(),
      })}
      <div id="set-tab-body" class="pg-tab-body" role="tabpanel" aria-labelledby="set-tab-general">
      <div class="settings-grid">
        <section class="set-card">
          <h2 class="set-card-label">Appearance</h2>
          <div class="set-row set-col">
            <div class="set-row-head"><label class="set-name" for="set-size">Reading text</label><span class="set-val" id="set-size-val" data-size-val>${size} px</span></div>
            <input type="range" class="set-range" id="set-size" min="13" max="24" step="1" value="${size}">
          </div>
          <div class="set-row"><span class="set-name">Drawer${mqMobile.matches ? '<span class="set-sub">Overlay on narrow screens</span>' : ''}</span>${settingSeg('mode', mqMobile.matches ? 'flyout' : navState.mode, [['pinned', 'Pinned'], ['flyout', 'Overlay']], mqMobile.matches)}</div>
          <p class="dr-note">Pinned sits beside the page. Overlay slides over it and closes once you pick something.</p>
          <div class="set-row"><span class="set-name">Motion</span>${settingSeg('motion', getMotionLevel(), [['none', 'No'], ['less', 'Less'], ['full', 'Full']])}</div>
          <p class="dr-note">Full uses slow, soothing glides and tactile settling. Less keeps quiet fades without movement. No turns motion off.</p>
        </section>
        <section class="set-card">
          <h2 class="set-card-label">Local AI</h2>
          ${settingsLocalAiHtml()}
        </section>
        <section class="set-card">
          <h2 class="set-card-label">News</h2>
          ${newsSettingsHtml()}
        </section>
        <section class="set-card">
          <h2 class="set-card-label">Storage</h2>
          ${settingsStorageHtml()}
        </section>
        <section class="set-card set-card-wide">
          <h2 class="set-card-label">Keyboard</h2>
          ${settingsKeysHtml()}
        </section>
      </div>
      </div>
    </div>`;
  if (opts.enter) enterView();
  else dom.main.scrollTop = top;
  if (!state.navStorage) loadStorage();
  if (!state.navNewsStatus) loadNewsSettings();
  if (!state.navEnvStatus) loadEnvStatus();
}

export const onSettingsPage = () => state.activeRoute === '/settings' || state.activeRoute === '/settings/';
export const onDataSourcesPage = () => /^\/settings\/sources\/?$/.test(state.activeRoute);
export const onIntegrityPage = () => /^\/settings\/integrity\/?$/.test(state.activeRoute);

export function refreshSettingsViews(): void {
  if (navState.panel === 'settings') renderSettingsPanel();
  if (onSettingsPage()) renderSettingsPage();
  else if (onDataSourcesPage()) void renderDataSourcesPage();
}

export function setMotionSetting(level?: string): void {
  applyMotionLevel(level);
  refreshSettingsViews();
}

export async function runSettingsAction(btn: HTMLButtonElement): Promise<void> {
  const act = btn.dataset.setAct;
  if (act === 'font-dec') adjustFontSize(-1);
  else if (act === 'font-inc') adjustFontSize(1);
  else if (act === 'news-refresh') emit('news:refresh');
  else if (act === 'ai-refresh') {
    const prevHtml = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = 'Checking…';
    await refreshModelsConfig(true);
    btn.disabled = false;
    btn.innerHTML = prevHtml;
    showToast(state.chatConfig.configured
      ? `Connected (${plural(state.chatConfig.models.length, 'local model')})`
      : (state.chatConfig.error || 'No local AI server detected'));
    refreshSettingsViews();
  }
  else if (act === 'prune') {
    btn.disabled = true;
    try {
      const res = await getJSON<{ removed?: number; freed_bytes?: number }>('/api/library/storage/prune', { method: 'POST' });
      showToast(res.removed ? `Removed ${plural(res.removed, 'temporary file')} (${fmtBytes(res.freed_bytes)})` : 'Nothing to clean up');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Prune failed', 5000);
    }
    state.navStorage = null;
    refreshSettingsViews();
  }
}

function handleSettingsClick(e: Event): void {
  const t = e.target as Element | null;
  const set = t?.closest<HTMLElement>('[data-set]');
  if (set) {
    if (set.dataset.set === 'mode' && set.dataset.value) setNavMode(set.dataset.value);
    else if (set.dataset.set === 'motion') setMotionSetting(set.dataset.value);
    return;
  }
  const setAct = t?.closest<HTMLButtonElement>('[data-set-act]');
  if (setAct) runSettingsAction(setAct);
  const intAct = t?.closest<HTMLButtonElement>('[data-int-act]');
  if (intAct && onIntegrityPage()) void renderIntegrityPage({ online: intAct.dataset.intAct === 'online' });
}

onView('click', handleSettingsClick);
onView('input', (e) => {
  const t = e.target as HTMLInputElement | null;
  if (t?.id === 'set-size') applyFontSize(t.value);
});
onView('change', (e) => {
  const t = e.target as HTMLSelectElement | null;
  if (t?.matches('[data-set-model]')) {
    dom.modelSelect.value = t.value;
    dom.modelSelect.dispatchEvent(new Event('change'));
  }
});

dom.sidebar?.addEventListener('click', handleSettingsClick);
dom.sidebar?.addEventListener('input', (e) => {
  const t = e.target as HTMLInputElement | null;
  if (t?.id === 'set-size') applyFontSize(t.value);
});
dom.sidebar?.addEventListener('change', (e) => {
  const t = e.target as HTMLSelectElement | null;
  if (t?.matches('[data-set-model]')) {
    dom.modelSelect.value = t.value;
    dom.modelSelect.dispatchEvent(new Event('change'));
  }
});

registerDrawerPanel('settings', renderSettingsPanel);
bindSwitchboardKeys('#set-tabs', 'set-tab', () => ['general', 'sources', 'integrity'], (id) => {
  window.location.hash = id === 'general' ? '#/settings' : `#/settings/${id}`;
  requestAnimationFrame(() => document.getElementById(`set-tab-${id}`)?.focus());
});
on('nav:mode-changed', () => refreshSettingsViews());
on('env:saved', () => refreshSettingsViews());
on('models:updated', () => {
  if (navState.panel === 'settings' || onSettingsPage()) refreshSettingsViews();
});
on('jobs:finished', () => {
  if (drawerShown() || onSettingsPage()) refreshSettingsViews();
});
