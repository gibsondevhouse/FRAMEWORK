import {
  AssistantSettings, EnvStatusSnapshot, FiguresCoverageStatus, NewsStatusSnapshot,
  PreferencesSection, SettingsTab, state, StorageSnapshot, TransferJob,
} from '../state';
import { getJSON } from '../api/client';
import { pollJobs } from '../api/jobs';
import { emit, on } from '../core/events';
import { onView } from '../core/view_dispatch';
import { updateChatContext } from '../components/chat';
import { loadStorage } from '../components/env_modal';
import { adjustFontSize, applyFontSize } from '../components/rail';
import { clearTreeSelection } from '../components/sidebar';
import { setViewHead } from '../components/view_head';
import {
  applyMotionLevel, enterView, escapeHtml, getMotionLevel, icon, isMac, lsGet, plural, showToast,
} from '../dom';
import { drawerShown, mqMobile, navState, registerDrawerPanel, setNavMode } from '../nav';
import { drLabel, setPanel } from '../panels/shared';
import { dom } from '../state_init';
import { timeAgo } from '../usage';
import { fmtBytes, helpTipBtn, segmentedHtml } from '../components/ui';
import { createPopover, PopoverController } from '../components/popover';
import { bindSwitchboardKeys, pageMastheadHtml, switchboardHtml } from '../components/page_shell';
import { dataSourcesHtml, loadDataSources } from '../views/data_sources';
import { loadSettingsDownloads, settingsDownloadsHtml, syncSettingsDownloadsInPlace } from '../views/settings_downloads';
import { integrityHtml, loadIntegrity } from '../views/integrity';
import { keysAndConnectionsHtml, loadSettingsKeys } from '../views/settings_keys';
import {
  loadSettingsUsage,
  researchDepthFor,
  researchDepthPatch,
  settingsUsageHtml,
} from '../views/settings_usage';
import { modelPickerTriggerHtml, openModelPickerModal, refreshModelPickerModalIfOpen } from '../components/model_modal';
import { canManage, isHosted, isHostedAdmin } from '../core/hosted';
import { toolCapableModels } from '../core/models';
import {
  calendarPrefsExportHref,
  CalendarDefaultPreset,
  CalendarLeadDays,
  EmailCadence,
  loadCalendarPrefs,
  loadFavoriteModels,
  loadNotificationPrefs,
  PushScope,
  saveCalendarPrefs,
  saveNotificationPrefs,
  SmsScope,
  validateNotificationEmail,
  validateNotificationPhone,
} from '../core/preferences';
import type { CalendarSource } from '../core/calendar_model';

// Gate 63: Settings folio separators are editorial dashes, never `·` chains.
const SET_SEP = '<span class="sep" aria-hidden="true"> — </span>';
const SHELL_ATTR = 'data-settings-shell';

// --- Settings panel & persistent four-tab shell ---
state.navStorage = null;
state.navNewsStatus = null;
state.navEnvStatus = null;
state.favoriteModels = loadFavoriteModels();

function visibleSettingsTabIds(): SettingsTab[] {
  return isHosted() && !isHostedAdmin()
    ? ['general', 'keys', 'usage']
    : ['general', 'keys', 'usage', 'sources', 'downloads', 'integrity'];
}

function activeDownloadCountLabel(): string | undefined {
  const count = (state.jobs.current ? 1 : 0) + state.jobs.queued.length;
  return count > 0 ? String(count) : undefined;
}

function settingsTitleFor(tab: SettingsTab): string {
  switch (tab) {
    case 'keys': return 'Connections — Settings — FRAMEWORK';
    case 'usage': return 'Usage — Settings — FRAMEWORK';
    case 'sources': return 'Library & storage — Settings — FRAMEWORK';
    case 'downloads': return 'Downloads — Settings — FRAMEWORK';
    case 'integrity': return 'Verification — Settings — FRAMEWORK';
    default: return 'Preferences — Settings — FRAMEWORK';
  }
}

function settingsTabsHtml(active: SettingsTab): string {
  const allTabs = [
    { id: 'general', label: 'Preferences', abbr: 'Prefs', sub: 'Reading comfort, assistant defaults, calendar, notifications, and keyboard shortcuts', href: '#/settings' },
    { id: 'keys', label: 'Connections', abbr: 'Links', sub: 'Research services, external web lookup, enforcement records, and Newsroom updates', href: '#/settings/keys' },
    { id: 'usage', label: 'Usage', abbr: 'Usage', sub: 'Monthly activity chart, model breakdown, and token limits', href: '#/settings/usage' },
    { id: 'sources', label: 'Library & storage', abbr: 'Library', sub: 'Offline federal frameworks, update schedules, and disk space', href: '#/settings/sources' },
    { id: 'downloads', label: 'Downloads', abbr: 'Queue', sub: 'Active transfers, waiting download queue, and recent installs', href: '#/settings/downloads', countLabel: activeDownloadCountLabel() },
    { id: 'integrity', label: 'Verification', abbr: 'Verify', sub: 'Official edition provenance and completeness checks', href: '#/settings/integrity' },
  ];
  const allowed = new Set<string>(visibleSettingsTabIds());
  return switchboardHtml({
    id: 'set-tabs',
    idPrefix: 'set-tab',
    dataAttr: 'set-tab',
    panelId: 'set-tab-body',
    label: 'Settings sections',
    active,
    tabs: allTabs.filter(t => allowed.has(t.id)),
  });
}

function hasFocusedInputInBody(): boolean {
  const body = document.getElementById('set-tab-body');
  const active = document.activeElement;
  if (!body || !active || !body.contains(active)) return false;
  return active.matches('input, select, textarea');
}

function syncSettingsTabBar(active: SettingsTab): void {
  const nav = document.getElementById('set-tabs');
  if (!nav) return;
  for (const el of nav.querySelectorAll<HTMLElement>('[data-set-tab]')) {
    const on = el.dataset.setTab === active;
    el.classList.toggle('is-active', on);
    el.setAttribute('aria-selected', String(on));
    el.setAttribute('tabindex', on ? '0' : '-1');
  }
  const body = document.getElementById('set-tab-body');
  if (body) body.setAttribute('aria-labelledby', `set-tab-${active}`);
  syncDownloadsTabBadge();
}

function syncDownloadsTabBadge(): void {
  const tab = document.getElementById('set-tab-downloads');
  if (!tab) return;
  const right = tab.querySelector<HTMLElement>('.pg-tab-right');
  if (!right) return;
  const label = activeDownloadCountLabel();
  const existing = right.querySelector<HTMLElement>('.pg-tab-count');
  if (label) {
    if (existing) existing.textContent = label;
    else {
      const span = document.createElement('span');
      span.className = 'pg-tab-count';
      span.textContent = label;
      right.appendChild(span);
    }
  } else if (existing) {
    existing.remove();
  }
}

/**
 * Mount the invariant Settings masthead + tab bar once per Settings visit so switching
 * between tabs never shifts `#set-tabs` vertically or replays `enterView()`.
 */
function paintSettingsShell(tab: SettingsTab, bodyHtml: string, opts: { enter?: boolean; tabChanged?: boolean } = {}): void {
  const prevTab = state.settingsTab;
  state.settingsTab = tab;
  document.title = settingsTitleFor(tab);

  const existingShell = dom.view.querySelector<HTMLElement>(`.settings-front[${SHELL_ATTR}="1"]`);
  if (existingShell) {
    syncSettingsTabBar(tab);
    const body = document.getElementById('set-tab-body');
    if (body) body.innerHTML = bodyHtml;
    if (opts.tabChanged && prevTab !== tab && dom.main) dom.main.scrollTop = 0;
    return;
  }

  dom.view.innerHTML = `<div class="settings-front pg" ${SHELL_ATTR}="1">
      ${pageMastheadHtml({
        folioLeftHtml: `<a href="#/">Home</a>${SET_SEP}<span>Settings</span>`,
        title: 'Settings',
        subHtml: 'Reading comfort, deadline alerts, research services, and offline federal frameworks.',
        actionsHtml: '',
        tabsHtml: settingsTabsHtml(tab),
      })}
      <div id="set-tab-body" class="pg-tab-body" role="tabpanel" aria-labelledby="set-tab-${tab}">${bodyHtml}</div>
    </div>`;
  if (opts.enter) enterView();
}

export async function loadEnvStatus(): Promise<void> {
  if (isHosted() && !isHostedAdmin()) {
    state.navEnvStatus = null;
    return;
  }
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
  if (!ns) return '<p class="dr-note">Checking Newsroom sync status…</p>';
  if (!ns.sync_enabled) {
    return `<p class="dr-note">Automatic Newsroom updates are paused. You can turn them back on under <a class="dr-inline-link" href="#/settings/keys">Keys &amp; connections</a>.</p>`;
  }
  const enabled = Object.entries(ns.sources || {}).filter(([, s]) => s.enabled);
  const lastOk = enabled.map(([, s]) => s.last_ok_at).filter(Boolean).sort().pop();
  const nextDue = enabled.map(([, s]) => s.next_due_at).filter(Boolean).sort()[0];
  const backing = enabled.filter(([, s]) => s.retry_after);
  const when = backing.length
    ? backing.map(([, s]) => `${escapeHtml(s.last_error || 'Update failed')} — retrying ${escapeHtml(timeUntil(s.retry_after))}`).join(' — ')
    : `Last update ${lastOk ? escapeHtml(timeAgo(Date.parse(lastOk))) : 'never'} — next check ${nextDue ? escapeHtml(timeUntil(nextDue)) || 'due now' : 'scheduled'}`;
  return `
    <div class="set-status-list">
      <div class="set-status-row"><span class="set-control-label">Federal Register</span><span class="set-status-val">On</span></div>
      <div class="set-status-row"><span class="set-control-label">DOL enforcement</span><span class="set-status-val">${ns.dol_configured ? 'On' : 'Needs key'}</span></div>
    </div>
    ${ns.dol_configured ? '' : (isHosted()
      ? '<p class="dr-note">Enforcement requires a DOL API key configured by the server administrator.</p>'
      : '<p class="dr-note">Add a free Department of Labor key in <a class="dr-inline-link" href="#/settings/keys">Keys &amp; connections</a> to include workplace inspections and penalties.</p>')}
    <p class="dr-note">${when}</p>
    ${canManage() ? `<div class="set-inline-acts"><button type="button" class="btn btn-sm" data-set-act="news-refresh">${icon('refresh')} Check for updates</button></div>` : ''}`;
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

export function settingsClaudeHtml(): string {
  const models = toolCapableModels(state.chatConfig.models);
  const ctrl: AssistantSettings = state.assistantSettings || state.chatConfig.controller || {
    provider_priority: 'ollama_first',
    default_model: '',
    auto_fallback: true,
    max_tool_rounds: 10,
    max_output_tokens: 8000,
    max_context_chars: 120000,
    max_history_turns: 20,
    overflow_strategy: 'compact',
    include_open_document: true,
    include_workspace_pins: false,
    daily_token_cap: 0,
    monthly_token_cap: 0,
    cap_mode: 'soft',
  };
  const providerBanner = state.chatConfig.configured && models.length
    ? `<div class="set-control-row">
        <div class="set-control-copy">
          <label class="set-control-label" for="set-claude-model">Default model</label>
          <span class="set-control-sub">Choose a specific model or leave on automatic selection.</span>
        </div>
        ${modelPickerTriggerHtml({
          id: 'set-claude-model',
          ariaLabel: 'Default model',
          defaultModel: ctrl.default_model,
          models,
          autoDefault: state.chatConfig.default,
        })}
      </div>`
    : `<p class="dr-note">${isHosted()
      ? 'The assistant is not configured yet. Bring your own Ollama Cloud or OpenRouter key under <a class="dr-inline-link" href="#/settings/keys">Keys &amp; connections</a> or on the <a class="dr-inline-link" href="#/account">Account</a> page.'
      : 'Add an Ollama Cloud or OpenRouter API key to turn on the research assistant. Reading, search, and calendars work without it.'}</p>
      <div class="set-inline-acts">
        <a class="btn btn-sm" href="#/settings/keys">${icon('key')} Add key in Keys &amp; connections</a>
      </div>`;

  return `${providerBanner}
    <div class="set-control-row">
      <div class="set-control-copy">
        <span class="set-control-label">Provider priority</span>
        <span class="set-control-sub">Which connected provider handles turns when no specific model is selected.</span>
      </div>
      ${segmentedHtml({
        label: 'Provider priority',
        value: ctrl.provider_priority,
        cls: 'seg',
        dataAttr: 'data-ctrl-seg="provider_priority" data-value',
        items: [{ value: 'ollama_first', label: 'Ollama Cloud' }, { value: 'openrouter_first', label: 'OpenRouter' }],
      })}
    </div>
    <div class="set-control-row">
      <div class="set-control-copy">
        <span class="set-control-label">Automatic provider fallback</span>
        <span class="set-control-sub">If the primary provider fails before streaming starts, retry on the other connected provider.</span>
      </div>
      <label class="ds-switch">
        <input type="checkbox" role="switch" data-ctrl-toggle="auto_fallback"${ctrl.auto_fallback ? ' checked' : ''} aria-label="Automatic provider fallback">
        <span class="ds-switch-ui" aria-hidden="true"></span>
      </label>
    </div>
    <div class="set-control-row">
      <div class="set-control-copy">
        <label class="set-control-label" for="set-ctrl-rounds">Max research steps</label>
        <span class="set-control-sub">Maximum tool calls allowed per question.</span>
      </div>
      <select id="set-ctrl-rounds" class="key-select" data-ctrl-select="max_tool_rounds">
        ${[3, 6, 10, 15, 20].map(n => `<option value="${n}"${ctrl.max_tool_rounds === n ? ' selected' : ''}>${n} steps</option>`).join('')}
      </select>
    </div>
    <div class="set-control-row">
      <div class="set-control-copy">
        <label class="set-control-label" for="set-ctrl-out">Max output tokens</label>
        <span class="set-control-sub">Upper bound per assistant reply.</span>
      </div>
      <select id="set-ctrl-out" class="key-select" data-ctrl-select="max_output_tokens">
        ${[2048, 4096, 8000, 12000, 16000].map(n => `<option value="${n}"${ctrl.max_output_tokens === n ? ' selected' : ''}>${n.toLocaleString()} tokens</option>`).join('')}
      </select>
    </div>
    <div class="set-control-row">
      <div class="set-control-copy">
        <span class="set-control-label">Long-chat handling</span>
        <span class="set-control-sub">Compact older turns into a citation summary or drop them with a sliding window.</span>
      </div>
      ${segmentedHtml({
        label: 'Long-chat handling',
        value: ctrl.overflow_strategy,
        cls: 'seg',
        dataAttr: 'data-ctrl-seg="overflow_strategy" data-value',
        items: [{ value: 'compact', label: 'Compact' }, { value: 'sliding_window', label: 'Sliding window' }],
      })}
    </div>
    <div class="set-control-row">
      <div class="set-control-copy">
        <label class="set-control-label" for="set-ctrl-turns">Recent turns kept verbatim</label>
        <span class="set-control-sub">Messages kept in full before compaction or trimming applies.</span>
      </div>
      <select id="set-ctrl-turns" class="key-select" data-ctrl-select="max_history_turns">
        ${[6, 12, 20, 30, 50].map(n => `<option value="${n}"${ctrl.max_history_turns === n ? ' selected' : ''}>${n} messages</option>`).join('')}
      </select>
    </div>
    <div class="set-control-row">
      <div class="set-control-copy">
        <label class="set-control-label" for="set-ctrl-ctx">Open provision context limit</label>
        <span class="set-control-sub">Maximum characters of the open section or document sent automatically.</span>
      </div>
      <select id="set-ctrl-ctx" class="key-select" data-ctrl-select="max_context_chars">
        ${[[40000, '40,000 chars (~10k tok)'], [120000, '120,000 chars (~30k tok)'], [200000, '200,000 chars (~50k tok)']].map(([n, lbl]) => `<option value="${n}"${ctrl.max_context_chars === n ? ' selected' : ''}>${lbl}</option>`).join('')}
      </select>
    </div>
    <fieldset class="set-check-group">
      <legend class="set-control-label">Default context included</legend>
      <label class="ds-check"><input type="checkbox" data-ctrl-toggle="include_open_document"${ctrl.include_open_document ? ' checked' : ''}> Open section or document</label>
      <label class="ds-check"><input type="checkbox" data-ctrl-toggle="include_workspace_pins"${ctrl.include_workspace_pins ? ' checked' : ''}> Pinned workspace citations (private notes are always excluded)</label>
    </fieldset>
    <div class="set-inline-acts">
      <a class="btn btn-sm" href="#/settings/usage">View usage &amp; budgets</a>
    </div>
    <p class="key-feedback" id="set-ctrl-msg" aria-live="polite"></p>`;
}

export function settingsStorageHtml(): string {
  const st = state.navStorage;
  if (!st) return '<p class="dr-note">Measuring disk usage…</p>';
  const fs = state.figuresStatus;
  const totalRef = fs?.referenced_total ?? 0;
  const cachedRef = fs?.cached_referenced ?? 0;
  const missingRef = fs?.missing_referenced ?? 0;
  const figCount = fs?.count ?? 0;
  const figActive = Boolean(
    fs?.job
    || state.jobs.current?.kind === 'figures-sync'
    || state.jobs.queued.some(j => j.kind === 'figures-sync'),
  );
  const figRow = (totalRef > 0 || figCount > 0)
    ? `<div class="set-control-row">
      <div class="set-control-copy">
        <span class="set-control-label">Offline regulatory figures</span>
        <span class="set-control-sub">${escapeHtml(
          figActive
            ? 'Downloading figures for offline reading…'
            : missingRef > 0
              ? `${cachedRef.toLocaleString()} of ${totalRef.toLocaleString()} figures cached${fs?.bytes ? ` (${fmtBytes(fs.bytes)})` : ''} — ${missingRef.toLocaleString()} not downloaded yet`
              : `All ${(totalRef || figCount).toLocaleString()} figures cached offline${fs?.bytes ? ` (${fmtBytes(fs.bytes)})` : ''}`,
        )}</span>
      </div>
      ${!canManage() ? '' : figActive
        ? `<a class="btn btn-sm" href="#/settings/downloads">${icon('download')} Open downloads</a>`
        : missingRef > 0
          ? `<button type="button" class="btn btn-sm" data-set-act="figures-sync">Download ${missingRef.toLocaleString()} missing</button>`
          : '<button type="button" class="btn btn-sm" disabled>Cached</button>'}
    </div>`
    : '';
  return `
    <div class="set-total"><span class="set-total-val">${fmtBytes(st.total_bytes) || '0 KB'}</span><span class="set-total-sub">on disk in ${plural(st.titles.length, 'title')}</span></div>
    ${st.titles.length ? `<div class="set-status-list">${st.titles.map(t => {
      const meta = state.installedTitles.find(x => x.title === t.title);
      return `<div class="set-status-row"><span class="set-control-label">Title ${t.title} — ${escapeHtml(meta ? meta.name : `Title ${t.title}`)}</span><span class="set-status-val">${fmtBytes(t.bytes)}</span></div>`;
    }).join('')}${st.legacy_bytes ? `<div class="set-status-row"><span class="set-control-label">Title 29 legacy copy</span><span class="set-status-val">${fmtBytes(st.legacy_bytes)}</span></div>` : ''}</div>` : ''}
    ${figRow}
    <div class="set-control-row">
      <div class="set-control-copy">
        <span class="set-control-label">Temporary files</span>
        <span class="set-control-sub">${st.temp_files ? `${plural(st.temp_files, 'file')} from unfinished downloads` : 'None left over'}</span>
      </div>
      ${canManage() ? `<button type="button" class="btn btn-sm" data-set-act="prune"${st.temp_files ? '' : ' disabled'}>${st.temp_files ? `Clean up ${fmtBytes(st.temp_bytes)}` : 'Clean'}</button>` : ''}
    </div>
    <div class="set-inline-acts"><a class="btn btn-sm" href="#/library">${icon('book')} Manage titles in Library</a></div>`;
}

export function settingsKeysHtml(): string {
  const mod = isMac ? '⌘' : 'Ctrl ';
  const keys: Array<[string, string]> = [
    [`${mod} K`, 'Search or jump to a section'], ['/', 'Search'], ['>', 'Commands, in search'],
    [`${mod} B`, 'Toggle sidebar or framework drawer'], [`${mod} J`, 'Open Assistant'], [`${mod} D`, 'Pin section to a workspace'],
    ['G H', 'Home'], ['G P', 'Workspaces'], ['G N', 'Newsroom'], ['G L', 'Library'], ['G S', 'Settings'],
    ['G T', 'Framework start'], ['G C', 'Framework contents'],
    [isMac ? '⌥ 1–7' : 'Alt 1–7', 'Main pages & framework shortcuts'], ['Esc', 'Close the floating drawer'],
  ];
  return `<dl class="set-keys">${keys.map(([k, v]) => `<div><dt>${k.split(' ').map(x => `<kbd>${escapeHtml(x)}</kbd>`).join('')}</dt><dd>${escapeHtml(v)}</dd></div>`).join('')}</dl>`;
}

function pushPermissionState(): 'granted' | 'denied' | 'default' | 'unsupported' {
  if (typeof Notification === 'undefined') return 'unsupported';
  return Notification.permission;
}

function pushPermissionLabel(perm: ReturnType<typeof pushPermissionState>): string {
  switch (perm) {
    case 'granted': return 'Allowed in this browser';
    case 'denied': return 'Blocked in browser settings';
    case 'default': return 'Permission not asked yet';
    default: return 'Not supported in this window';
  }
}

function cadenceLabel(cadence: EmailCadence): string {
  if (cadence === 'immediate') return 'Immediate';
  if (cadence === 'weekly') return 'Weekly summary';
  return 'Daily summary';
}

const PREF_CATEGORIES: ReadonlyArray<{ id: PreferencesSection; label: string; iconName: 'eye' | 'sparkle' | 'calendar' | 'bell' | 'list'; soon?: boolean }> = [
  { id: 'appearance', label: 'Appearance', iconName: 'eye' },
  { id: 'assistant', label: 'Assistant', iconName: 'sparkle' },
  { id: 'calendar', label: 'Calendar', iconName: 'calendar' },
  { id: 'notifications', label: 'Notifications', iconName: 'bell', soon: true },
  { id: 'keyboard', label: 'Keyboard', iconName: 'list' },
];

let helpPopCtrl: PopoverController | null = null;
function getHelpPop(): PopoverController | null {
  if (typeof document === 'undefined') return null;
  if (helpPopCtrl) return helpPopCtrl;
  let el = document.getElementById('set-help-pop') as HTMLElement | null;
  if (!el) {
    el = document.createElement('div');
    el.id = 'set-help-pop';
    el.className = 'set-help-pop';
    el.setAttribute('role', 'tooltip');
    el.hidden = true;
    document.body.appendChild(el);
  }
  helpPopCtrl = createPopover({
    el,
    triggerSelector: '[data-help-tip]',
    placement: 'auto',
    offset: 8,
    closeOnRoute: true,
    scrollContainer: dom.main,
    onClose: () => {
      state.settingsHelpPinned = false;
      el!.dataset.justClosed = '1';
      setTimeout(() => { delete el!.dataset.justClosed; }, 0);
    },
  });
  return helpPopCtrl;
}

function openHelpTip(btn: HTMLElement, pinned: boolean): void {
  const pop = getHelpPop();
  if (!pop) return;
  const title = btn.dataset.helpTitle || '';
  const tip = btn.dataset.helpTip || '';
  state.settingsHelpPinned = pinned;
  pop.open(
    btn,
    `<div class="set-help-pop-title">${escapeHtml(title)}</div><p class="set-help-pop-body">${escapeHtml(tip)}</p>`,
    { interactive: pinned, returnFocus: pinned ? btn : null },
  );
}

function closeHelpTip(returnFocus = false): void {
  state.settingsHelpPinned = false;
  helpPopCtrl?.close(returnFocus);
}

function appearanceStageHtml(): string {
  const size = parseInt(lsGet('fontSize') || '', 10) || 16;
  return `<div class="pref-stage-head">
      <h2 class="pref-stage-title">Appearance</h2>
      <p class="pref-stage-desc">Customize how laws, rules, and menus look while you read.</p>
    </div>
    <div class="pref-list">
      <div class="pref-row-stack">
        <div class="pref-row-top set-control-row set-col-mobile">
          <span class="pref-label-wrap"><label class="set-control-label" for="set-size">Text size</label>${helpTipBtn('Text size', 'Changes the font size inside legal texts, sections, and citations. Menus and toolbars stay at their standard size.')}</span>
          <div class="set-size-controls">
            <input type="range" class="set-range" id="set-size" min="13" max="24" step="1" value="${size}">
            <span class="set-quick-size" role="group" aria-label="Reading text size">
              <button type="button" data-set-act="font-dec" aria-label="Smaller text">A−</button>
              <span class="set-val" id="set-size-val" data-size-val>${size} px</span>
              <button type="button" data-set-act="font-inc" aria-label="Larger text">A+</button>
            </span>
          </div>
        </div>
        <p class="set-reading-preview" id="set-reading-preview">Each employer shall furnish a place of employment free from recognized hazards.</p>
      </div>
      <div class="pref-row">
        <span class="pref-label-wrap"><span class="set-control-label">Table of contents panel</span>${helpTipBtn('Table of contents panel', 'Keep open leaves the chapter and section outline beside your reading pane. Auto-hide tucks it away and closes it after you pick a section.')}</span>
        ${settingSeg('mode', mqMobile.matches ? 'flyout' : navState.mode, [['pinned', 'Keep open'], ['flyout', 'Auto-hide']], mqMobile.matches)}
      </div>
      <div class="pref-row">
        <span class="pref-label-wrap"><span class="set-control-label">Interface animation</span>${helpTipBtn('Interface animation', 'Controls page transitions and menu motion. Choose Reduced for gentle fades, or Off for instant screen changes.')}</span>
        ${settingSeg('motion', getMotionLevel(), [['none', 'Off'], ['less', 'Reduced'], ['full', 'Standard']])}
      </div>
    </div>`;
}

function assistantStageHtml(): string {
  const models = toolCapableModels(state.chatConfig.models);
  const ctrl: AssistantSettings = state.assistantSettings || state.chatConfig.controller || {
    provider_priority: 'ollama_first',
    default_model: '',
    auto_fallback: true,
    max_tool_rounds: 10,
    max_output_tokens: 8000,
    max_context_chars: 120000,
    max_history_turns: 20,
    overflow_strategy: 'compact',
    include_open_document: true,
    include_workspace_pins: false,
    daily_token_cap: 0,
    monthly_token_cap: 0,
    cap_mode: 'soft',
  };
  const depth = researchDepthFor(ctrl);
  const modelControl = state.chatConfig.configured && models.length
    ? modelPickerTriggerHtml({
        id: 'set-claude-model',
        ariaLabel: 'Default model',
        defaultModel: ctrl.default_model,
        models,
        autoDefault: state.chatConfig.default,
      })
    : `<a class="btn btn-sm" href="#/settings/keys">${icon('key')} Connect a service</a>`;

  return `<div class="pref-stage-head">
      <h2 class="pref-stage-title">Assistant</h2>
      <p class="pref-stage-desc">Choose how the research assistant answers your questions.</p>
    </div>
    <div class="pref-list">
      <div class="pref-row">
        <span class="pref-label-wrap"><label class="set-control-label" for="set-claude-model">Default model</label>${helpTipBtn('Default model', 'Automatic picks a capable model from your connected services. You can also lock in a specific model whenever you prefer.')}</span>
        ${modelControl}
      </div>
      <div class="pref-row">
        <span class="pref-label-wrap"><span class="set-control-label">Answer depth</span>${helpTipBtn('Answer depth', 'Brief gives quick, concise answers. Balanced checks related sections for everyday reading. Thorough reads deeper across cross-references and long agency preambles.')}</span>
        ${segmentedHtml({
          label: 'Answer depth',
          value: depth,
          cls: 'seg',
          dataAttr: 'data-set-depth',
          items: [
            { value: 'brief', label: 'Brief' },
            { value: 'balanced', label: 'Balanced' },
            { value: 'thorough', label: 'Thorough' },
          ],
        })}
      </div>
      <div class="pref-row">
        <span class="pref-label-wrap"><span class="set-control-label">Preferred service</span>${helpTipBtn('Preferred service', 'When both Ollama Cloud and OpenRouter are connected, this chooses which service answers first when Default model is Automatic.')}</span>
        ${segmentedHtml({
          label: 'Preferred service',
          value: ctrl.provider_priority,
          cls: 'seg',
          dataAttr: 'data-ctrl-seg="provider_priority" data-value',
          items: [{ value: 'ollama_first', label: 'Ollama Cloud' }, { value: 'openrouter_first', label: 'OpenRouter' }],
        })}
      </div>
      <div class="pref-row">
        <span class="pref-label-wrap"><span class="set-control-label">Try backup service automatically</span>${helpTipBtn('Backup service', 'If your preferred service is temporarily unavailable, FRAMEWORK automatically retries on your other connected service.')}</span>
        <label class="ds-switch">
          <input type="checkbox" role="switch" data-ctrl-toggle="auto_fallback"${ctrl.auto_fallback ? ' checked' : ''} aria-label="Try backup service automatically">
          <span class="ds-switch-ui" aria-hidden="true"></span>
        </label>
      </div>
      <div class="pref-row">
        <span class="pref-label-wrap"><span class="set-control-label">Share the page open on screen</span>${helpTipBtn('Share open page', 'Lets the assistant read the section or filing currently open on screen so you can ask follow-up questions without copying and pasting.')}</span>
        <label class="ds-switch">
          <input type="checkbox" role="switch" data-ctrl-toggle="include_open_document"${ctrl.include_open_document ? ' checked' : ''} aria-label="Share the page open on screen">
          <span class="ds-switch-ui" aria-hidden="true"></span>
        </label>
      </div>
      <div class="pref-row">
        <span class="pref-label-wrap"><span class="set-control-label">Share pinned workspace citations</span>${helpTipBtn('Share pinned citations', 'Lets the assistant see which section numbers are pinned in your active workspace. Your private workspace notes are never sent.')}</span>
        <label class="ds-switch">
          <input type="checkbox" role="switch" data-ctrl-toggle="include_workspace_pins"${ctrl.include_workspace_pins ? ' checked' : ''} aria-label="Share pinned workspace citations">
          <span class="ds-switch-ui" aria-hidden="true"></span>
        </label>
      </div>
    </div>
    <p class="key-feedback" id="set-ctrl-msg" aria-live="polite"></p>`;
}

function calendarStageHtml(): string {
  const prefs = loadCalendarPrefs();
  const frOn = prefs.defaultSources.includes('fr') || prefs.defaultSources.includes('pi');
  const agendaOn = prefs.defaultSources.includes('agenda');
  const plawOn = prefs.defaultSources.includes('plaw');
  const exportUrl = calendarPrefsExportHref(prefs);
  return `<div class="pref-stage-head">
      <h2 class="pref-stage-title">Calendar</h2>
      <p class="pref-stage-desc">Choose what appears first when you open the Deadlines Calendar.</p>
    </div>
    <div class="pref-list">
      <div class="pref-row">
        <span class="pref-label-wrap"><span class="set-control-label">Opening view</span>${helpTipBtn('Opening view', 'Month grid shows a traditional monthly calendar. 90-day radar lists upcoming comment deadlines and effective dates in order.')}</span>
        ${segmentedHtml({
          label: 'Opening view',
          value: prefs.defaultView,
          cls: 'seg',
          dataAttr: 'data-cal-pref="view" data-value',
          items: [{ value: 'month', label: 'Month grid' }, { value: 'radar', label: '90-day radar' }],
        })}
      </div>
      <div class="pref-row">
        <span class="pref-label-wrap"><label class="set-control-label" for="set-cal-preset">Show deadlines for</label>${helpTipBtn('Show deadlines for', 'Filter the calendar automatically to every federal deadline, only titles downloaded on this computer, or only sections pinned in your workspaces.')}</span>
        <select id="set-cal-preset" class="key-select" data-cal-pref-select="preset">
          <option value="all"${prefs.defaultPreset === 'all' ? ' selected' : ''}>All federal deadlines</option>
          <option value="installed"${prefs.defaultPreset === 'installed' ? ' selected' : ''}>My downloaded titles</option>
          <option value="workspaces"${prefs.defaultPreset === 'workspaces' ? ' selected' : ''}>My pinned sections</option>
        </select>
      </div>
      <div class="pref-row">
        <span class="pref-label-wrap"><label class="set-control-label" for="set-cal-lead">Early reminder window</label>${helpTipBtn('Early reminder window', 'How far ahead of a closing date or effective date you want upcoming deadlines highlighted.')}</span>
        <select id="set-cal-lead" class="key-select" data-cal-pref-select="lead">
          <option value="0"${prefs.reminderLeadDays === 0 ? ' selected' : ''}>On the due date</option>
          <option value="3"${prefs.reminderLeadDays === 3 ? ' selected' : ''}>3 days early</option>
          <option value="7"${prefs.reminderLeadDays === 7 ? ' selected' : ''}>1 week early</option>
          <option value="14"${prefs.reminderLeadDays === 14 ? ' selected' : ''}>2 weeks early</option>
        </select>
      </div>
      <div class="pref-row-stack">
        <span class="pref-label-wrap"><span class="set-control-label">Included date feeds</span>${helpTipBtn('Included date feeds', 'Choose which official schedules appear on your calendar: Federal Register comment and effective dates, upcoming agency plans in the Unified Agenda, and newly signed Public Laws.')}</span>
        <fieldset class="set-check-group">
          <label class="ds-check"><input type="checkbox" data-cal-pref-source="fr"${frOn ? ' checked' : ''}> Federal Register &amp; public inspection</label>
          <label class="ds-check"><input type="checkbox" data-cal-pref-source="agenda"${agendaOn ? ' checked' : ''}> Unified Agenda milestones</label>
          <label class="ds-check"><input type="checkbox" data-cal-pref-source="plaw"${plawOn ? ' checked' : ''}> Public Laws enacted</label>
        </fieldset>
      </div>
    </div>
    <div class="set-inline-acts">
      <a class="btn btn-sm" href="#/calendar">${icon('calendar')} Open calendar</a>
      <a class="btn btn-sm" href="${escapeHtml(exportUrl)}" download>${icon('download')} Add to external calendar (.ics)</a>
    </div>`;
}

function notificationsStageHtml(): string {
  const fallbackEmail = state.hostedSession?.user?.email || '';
  const prefs = loadNotificationPrefs(fallbackEmail);
  const perm = pushPermissionState();
  const open = state.settingsOpenNotif;

  const emailConfigured = Boolean(prefs.email.address);
  const emailMeta = emailConfigured
    ? `${escapeHtml(prefs.email.address)} — ${cadenceLabel(prefs.email.cadence)}${prefs.email.enabled ? '' : ' (paused)'}`
    : 'Get an immediate alert or a daily/weekly summary';

  const smsConfigured = Boolean(prefs.sms.phone);
  const smsMeta = smsConfigured
    ? `${escapeHtml(prefs.sms.phone)} — ${prefs.sms.scope === 'all' ? 'All enabled alerts' : 'Urgent deadlines only'}${prefs.sms.enabled ? '' : ' (paused)'}`
    : 'Short text reminders before important deadlines close';

  const pushConfigured = prefs.push.enabled || perm === 'granted';
  const pushMeta = `${prefs.push.scope === 'all' ? 'All enabled alerts' : 'Deadlines only'} — ${escapeHtml(pushPermissionLabel(perm))}`;

  return `<div class="pref-stage-head">
      <h2 class="pref-stage-title">Notifications</h2>
      <p class="pref-stage-desc">Save how and when you want to be alerted about new rules and deadlines.</p>
    </div>
    <div class="pref-notice" role="note">
      <strong>Alerts are coming soon.</strong> Live email, text, and browser alerts aren’t active yet — save your contact details and choices now so they are ready as soon as alerts turn on.
    </div>
    <div class="pref-group-block">
      <span class="pref-label-wrap"><h3 class="pref-subhead">What to notify me about</h3>${helpTipBtn('Alert topics', 'Choose which regulatory events should trigger an alert once live notifications turn on.')}</span>
      <fieldset class="set-check-group">
        <label class="ds-check"><input type="checkbox" data-notif-trigger="followedUpdates"${prefs.triggers.followedUpdates ? ' checked' : ''}> Updates to titles I follow</label>
        <label class="ds-check"><input type="checkbox" data-notif-trigger="commentDeadlines"${prefs.triggers.commentDeadlines ? ' checked' : ''}> Public comment closing dates</label>
        <label class="ds-check"><input type="checkbox" data-notif-trigger="effectiveDates"${prefs.triggers.effectiveDates ? ' checked' : ''}> Dates when new rules take effect</label>
      </fieldset>
    </div>
    <div class="pref-group-block">
      <span class="pref-label-wrap"><h3 class="pref-subhead">Where to send alerts</h3>${helpTipBtn('Delivery channels', 'Turn on one or more ways to receive alerts. Saving an address or phone number here stores it privately for launch — nothing is sent today.')}</span>
      <div class="notif-channels">
        <div class="notif-channel" data-notif-channel="email">
          <div class="notif-channel-head">
            <div class="notif-channel-summary">
              <div class="notif-channel-title">${icon('mail')}<span>Email</span></div>
              <span class="notif-channel-meta">${emailMeta}</span>
            </div>
            <div class="notif-channel-controls">
              <button type="button" class="btn btn-sm" data-notif-edit="email" aria-expanded="${open === 'email'}">${open === 'email' ? 'Done' : (emailConfigured ? 'Edit' : 'Set up')}</button>
              <label class="ds-switch">
                <input type="checkbox" role="switch" data-notif-toggle="email"${prefs.email.enabled ? ' checked' : ''} aria-label="Enable email alerts">
                <span class="ds-switch-ui" aria-hidden="true"></span>
              </label>
            </div>
          </div>
          ${open === 'email' ? `<form class="notif-fields" data-notif-form="email" data-endpoint="" novalidate>
            <div class="key-field">
              <label class="key-label" for="notif-email-input">Email address</label>
              <div class="key-input-row">
                <input id="notif-email-input" class="key-input" name="notif_email" type="email" autocomplete="email" placeholder="name@example.com" value="${escapeHtml(prefs.email.address)}" aria-describedby="notif-email-msg">
                <select id="notif-email-cadence" class="key-select" name="notif_email_cadence" aria-label="Email summary timing">
                  <option value="immediate"${prefs.email.cadence === 'immediate' ? ' selected' : ''}>Immediate</option>
                  <option value="daily"${prefs.email.cadence === 'daily' ? ' selected' : ''}>Daily summary</option>
                  <option value="weekly"${prefs.email.cadence === 'weekly' ? ' selected' : ''}>Weekly summary</option>
                </select>
                <button type="submit" class="btn">Save email</button>
              </div>
              <p class="key-feedback" id="notif-email-msg" aria-live="polite">Saved privately for when alerts launch — no emails are sent yet.</p>
            </div>
          </form>` : ''}
        </div>

        <div class="notif-channel" data-notif-channel="sms">
          <div class="notif-channel-head">
            <div class="notif-channel-summary">
              <div class="notif-channel-title">${icon('phone')}<span>Text message</span></div>
              <span class="notif-channel-meta">${smsMeta}</span>
            </div>
            <div class="notif-channel-controls">
              <button type="button" class="btn btn-sm" data-notif-edit="sms" aria-expanded="${open === 'sms'}">${open === 'sms' ? 'Done' : (smsConfigured ? 'Edit' : 'Set up')}</button>
              <label class="ds-switch">
                <input type="checkbox" role="switch" data-notif-toggle="sms"${prefs.sms.enabled ? ' checked' : ''} aria-label="Enable text message alerts">
                <span class="ds-switch-ui" aria-hidden="true"></span>
              </label>
            </div>
          </div>
          ${open === 'sms' ? `<form class="notif-fields" data-notif-form="sms" data-endpoint="" novalidate>
            <div class="key-field">
              <label class="key-label" for="notif-sms-input">Mobile number</label>
              <div class="key-input-row">
                <input id="notif-sms-input" class="key-input" name="notif_phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="+1 202 555 0143" value="${escapeHtml(prefs.sms.phone)}" aria-describedby="notif-sms-msg">
                <select id="notif-sms-scope" class="key-select" name="notif_sms_scope" aria-label="Text alert scope">
                  <option value="urgent"${prefs.sms.scope === 'urgent' ? ' selected' : ''}>Urgent deadlines only</option>
                  <option value="all"${prefs.sms.scope === 'all' ? ' selected' : ''}>All enabled alerts</option>
                </select>
                <button type="submit" class="btn">Save number</button>
              </div>
              <span class="pref-label-wrap notif-sub-check"><label class="ds-check"><input type="checkbox" data-notif-sms-quiet${prefs.sms.quietHours ? ' checked' : ''}> Quiet hours (9 pm to 8 am)</label>${helpTipBtn('Quiet hours', 'Holds non-urgent text messages overnight between 9 pm and 8 am in your local time zone.')}</span>
              <p class="key-feedback" id="notif-sms-msg" aria-live="polite">Saved privately for when alerts launch — no texts are sent yet.</p>
            </div>
          </form>` : ''}
        </div>

        <div class="notif-channel" data-notif-channel="push">
          <div class="notif-channel-head">
            <div class="notif-channel-summary">
              <div class="notif-channel-title">${icon('bell')}<span>Browser alerts</span></div>
              <span class="notif-channel-meta">${pushMeta}</span>
            </div>
            <div class="notif-channel-controls">
              <button type="button" class="btn btn-sm" data-notif-edit="push" aria-expanded="${open === 'push'}">${open === 'push' ? 'Done' : (pushConfigured ? 'Edit' : 'Set up')}</button>
              <label class="ds-switch">
                <input type="checkbox" role="switch" data-notif-toggle="push"${prefs.push.enabled ? ' checked' : ''} aria-label="Enable browser alerts">
                <span class="ds-switch-ui" aria-hidden="true"></span>
              </label>
            </div>
          </div>
          ${open === 'push' ? `<div class="notif-fields">
            <div class="set-control-row">
              <div class="set-control-copy">
                <label class="set-control-label" for="notif-push-scope">Alert scope</label>
                <span class="set-control-sub" id="notif-push-perm">${escapeHtml(pushPermissionLabel(perm))}</span>
              </div>
              <select id="notif-push-scope" class="key-select" data-notif-push-scope aria-label="Browser alert scope">
                <option value="deadlines"${prefs.push.scope === 'deadlines' ? ' selected' : ''}>Deadlines only</option>
                <option value="all"${prefs.push.scope === 'all' ? ' selected' : ''}>All enabled alerts</option>
              </select>
            </div>
            <div class="set-inline-acts">
              ${perm === 'default' ? `<button type="button" class="btn btn-sm" data-notif-push-req>${icon('bell')} Allow in browser</button>` : ''}
            </div>
            <p class="key-feedback" id="notif-push-msg" aria-live="polite">Shows a pop-up banner while FRAMEWORK is open in your browser. No alerts are sent yet.</p>
          </div>` : ''}
        </div>
      </div>
    </div>`;
}

function keyboardStageHtml(): string {
  return `<div class="pref-stage-head">
      <h2 class="pref-stage-title">Keyboard shortcuts</h2>
      <p class="pref-stage-desc">Move between frameworks, search, and your workspaces without leaving the keyboard.</p>
    </div>
    ${settingsKeysHtml()}`;
}

function generalBodyHtml(): string {
  const sec: PreferencesSection = state.preferencesSection || 'appearance';
  const stage = sec === 'assistant'
    ? assistantStageHtml()
    : sec === 'calendar'
      ? calendarStageHtml()
      : sec === 'notifications'
        ? notificationsStageHtml()
        : sec === 'keyboard'
          ? keyboardStageHtml()
          : appearanceStageHtml();

  return `<div class="pref-shell settings-bands">
      <div class="pref-side">
        <nav class="pref-nav" role="tablist" aria-orientation="vertical" aria-label="Preference categories">
          ${PREF_CATEGORIES.map(c => {
            const active = c.id === sec;
            return `<button type="button" role="tab" class="pref-nav-btn${active ? ' is-active' : ''}" id="pref-tab-${c.id}" data-pref-sec="${c.id}" aria-selected="${active}" aria-controls="pref-stage" tabindex="${active ? '0' : '-1'}">${icon(c.iconName)}<span>${escapeHtml(c.label)}</span>${c.soon ? '<span class="pref-soon-tag">Soon</span>' : ''}</button>`;
          }).join('')}
        </nav>
        <p class="pref-nav-foot">Connect services for Claude, Newsroom updates, and web lookups in <a class="dr-inline-link" href="#/settings/keys">Connections</a>${isHosted() ? '' : ' or <button type="button" class="dr-inline-btn" data-open-env="">key setup</button>'}.</p>
      </div>
      <div class="pref-stage" id="pref-stage" role="tabpanel" aria-labelledby="pref-tab-${sec}">
        ${stage}
      </div>
    </div>`;
}

async function ensureSettingsOverviewData(): Promise<void> {
  const needsStorage = !state.navStorage;
  const needsNews = !state.navNewsStatus;
  const needsEnv = !state.navEnvStatus && !(isHosted() && !isHostedAdmin());
  const needsCtrl = !state.assistantSettings;
  if (!needsStorage && !needsNews && !needsEnv && !needsCtrl) return;

  state.settingsBooting = true;
  const tasks: Array<Promise<void>> = [];
  if (needsCtrl) {
    tasks.push(
      getJSON<{ settings: AssistantSettings }>('/api/assistant/settings')
        .then(res => { state.assistantSettings = res.settings; })
        .catch(() => { /* keep defaults */ }),
    );
  }
  if (needsStorage) {
    tasks.push(
      getJSON<StorageSnapshot>('/api/library/storage')
        .then(res => { state.navStorage = res; })
        .catch(() => { state.navStorage = { titles: [], legacy_bytes: 0, temp_files: 0, temp_bytes: 0, total_bytes: 0 }; }),
    );
    tasks.push(
      getJSON<FiguresCoverageStatus>('/api/figures/status?coverage=true')
        .then(res => { state.figuresStatus = res; })
        .catch(() => { /* keep previous figure status */ }),
    );
  }
  if (needsNews) {
    tasks.push(
      getJSON<NewsStatusSnapshot>('/api/news/status')
        .then(res => { state.navNewsStatus = res; })
        .catch(() => { state.navNewsStatus = { sync_enabled: false, sources: {}, dol_configured: false }; }),
    );
  }
  if (needsEnv) {
    tasks.push(
      getJSON<EnvStatusSnapshot>('/api/settings/env')
        .then(res => { state.navEnvStatus = res; })
        .catch(() => { state.navEnvStatus = null; }),
    );
  }
  await Promise.all(tasks);
  state.settingsBooting = false;
  refreshSettingsViews();
}

export function renderSettingsPanel(): void {
  const size = parseInt(lsGet('fontSize') || '', 10) || 16;
  const envKeys = state.navEnvStatus && state.navEnvStatus.keys;
  const configuredKeysCount = envKeys
    ? (envKeys.OLLAMA_API_KEY?.configured ? 1 : 0)
      + (envKeys.OPENROUTER_API_KEY?.configured ? 1 : 0)
      + (envKeys.PERPLEXITY_API_KEY?.configured ? 1 : 0)
      + (envKeys.DOL_API_KEY?.configured ? 1 : 0)
    : null;
  const settingsMeta = configuredKeysCount == null
    ? 'Preferences — Connections — Library'
    : `${configuredKeysCount} of 4 optional services connected`;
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
        <a class="dr-act" href="#/settings/keys">${icon('key')} Connections</a>
        <a class="dr-act" href="#/settings/usage">${icon('sliders')} Usage</a>
        ${canManage() ? `<a class="dr-act" href="#/settings/downloads">${icon('download')} Downloads</a>` : ''}
        ${canManage() ? `<button type="button" class="dr-act" data-set-act="news-refresh">${icon('news')} Check for Newsroom updates</button>` : ''}
      </div>
    </section>
    <a class="dr-cta" href="#/settings">
      <span class="dr-cta-text"><span class="dr-cta-title">Open settings</span><span class="dr-cta-meta">${escapeHtml(settingsMeta)}</span></span>${icon('chevronRight')}
    </a>`);
  if (!state.navEnvStatus && !(isHosted() && !isHostedAdmin())) void loadEnvStatus();
}

export async function renderSettingsKeysPage(opts: { enter?: boolean } = {}): Promise<void> {
  const fromOtherTab = state.settingsTab !== 'keys';
  state.currentSection = null;
  state.currentPart = null;
  clearTreeSelection();
  updateChatContext();
  setViewHead('');
  state.settingsBooting = !isHosted() && !state.navEnvStatus;
  paintSettingsShell('keys', keysAndConnectionsHtml(), { enter: opts.enter, tabChanged: fromOtherTab });
  await loadSettingsKeys();
  state.settingsBooting = false;
  if (state.settingsTab === 'keys' && onSettingsKeysPage()) {
    const active = document.activeElement as HTMLInputElement | null;
    const preserve = active && active.closest('#keys-root') && active.matches('input') && active.id
      ? { id: active.id, value: active.value, start: active.selectionStart, end: active.selectionEnd }
      : null;
    paintSettingsShell('keys', keysAndConnectionsHtml());
    if (preserve) {
      const next = document.getElementById(preserve.id) as HTMLInputElement | null;
      if (next) {
        next.value = preserve.value;
        next.focus();
        if (preserve.start != null && preserve.end != null && next.setSelectionRange) {
          try { next.setSelectionRange(preserve.start, preserve.end); } catch { /* ignore */ }
        }
      }
    }
  }
}

export async function renderSettingsUsagePage(opts: { enter?: boolean } = {}): Promise<void> {
  const fromOtherTab = state.settingsTab !== 'usage';
  state.currentSection = null;
  state.currentPart = null;
  clearTreeSelection();
  updateChatContext();
  setViewHead('');
  paintSettingsShell('usage', settingsUsageHtml(), { enter: opts.enter, tabChanged: fromOtherTab });
  await loadSettingsUsage();
  if (state.settingsTab === 'usage' && onSettingsUsagePage()) {
    paintSettingsShell('usage', settingsUsageHtml());
  }
}

export async function renderDataSourcesPage(opts: { enter?: boolean } = {}): Promise<void> {
  const fromOtherTab = state.settingsTab !== 'sources';
  state.currentSection = null;
  state.currentPart = null;
  clearTreeSelection();
  updateChatContext();
  setViewHead('');
  paintSettingsShell('sources', dataSourcesHtml(), { enter: opts.enter, tabChanged: fromOtherTab });
  try {
    await loadDataSources();
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'Could not load data sources', 5000);
  }
  if (state.settingsTab === 'sources' && onDataSourcesPage()) {
    const body = document.getElementById('set-tab-body');
    if (body) body.innerHTML = dataSourcesHtml();
  }
}

/** Settings → Data integrity (FT-07): the integrity report per framework. */
export async function renderIntegrityPage(opts: { enter?: boolean; online?: boolean } = {}): Promise<void> {
  const fromOtherTab = state.settingsTab !== 'integrity';
  state.currentSection = null;
  state.currentPart = null;
  clearTreeSelection();
  updateChatContext();
  setViewHead('');
  const run = loadIntegrity(Boolean(opts.online));
  paintSettingsShell('integrity', integrityHtml(), { enter: opts.enter, tabChanged: fromOtherTab });
  await run;
  if (state.settingsTab === 'integrity' && onIntegrityPage()) {
    paintSettingsShell('integrity', integrityHtml());
  }
}

export function renderSettingsPage(opts: { enter?: boolean } = {}): void {
  const fromOtherTab = state.settingsTab !== 'general';
  state.currentSection = null;
  state.currentPart = null;
  clearTreeSelection();
  updateChatContext();
  setViewHead('');
  paintSettingsShell('general', generalBodyHtml(), { enter: opts.enter, tabChanged: fromOtherTab });
  void ensureSettingsOverviewData();
}

export async function renderSettingsDownloadsPage(opts: { enter?: boolean } = {}): Promise<void> {
  const fromOtherTab = state.settingsTab !== 'downloads';
  state.currentSection = null;
  state.currentPart = null;
  clearTreeSelection();
  updateChatContext();
  setViewHead('');
  paintSettingsShell('downloads', settingsDownloadsHtml(), { enter: opts.enter, tabChanged: fromOtherTab });
  await loadSettingsDownloads();
  if (state.settingsTab === 'downloads' && onSettingsDownloadsPage()) {
    syncSettingsDownloadsInPlace();
  }
}

export const onSettingsPage = () => state.activeRoute === '/settings' || state.activeRoute === '/settings/';
export const onSettingsKeysPage = () => /^\/settings\/keys\/?$/.test(state.activeRoute);
export const onSettingsUsagePage = () => /^\/settings\/usage\/?$/.test(state.activeRoute);
export const onDataSourcesPage = () => /^\/settings\/sources\/?$/.test(state.activeRoute);
export const onSettingsDownloadsPage = () => /^\/settings\/downloads\/?$/.test(state.activeRoute);
export const onIntegrityPage = () => /^\/settings\/integrity\/?$/.test(state.activeRoute);

export function refreshSettingsViews(): void {
  refreshModelPickerModalIfOpen();
  if (navState.panel === 'settings') renderSettingsPanel();
  if (hasFocusedInputInBody()) return;
  if (onSettingsPage()) paintSettingsShell('general', generalBodyHtml());
  else if (onSettingsKeysPage()) paintSettingsShell('keys', keysAndConnectionsHtml());
  else if (onSettingsUsagePage()) paintSettingsShell('usage', settingsUsageHtml());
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
  else if (act === 'figures-sync') {
    btn.disabled = true;
    try {
      const res = await getJSON<{ job: TransferJob }>('/api/figures/sync', { method: 'POST' });
      state.jobsSeenActive.add(res.job.id);
      if (state.figuresStatus) state.figuresStatus = { ...state.figuresStatus, job: res.job };
      showToast('Downloading offline figures in the background.');
      void pollJobs();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not start offline figure sync', 5000);
    }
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
    await loadStorage();
    refreshSettingsViews();
  }
}

function setNotifFeedback(id: string, msg: string, kind: 'ok' | 'err' | '' = ''): void {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = msg;
  el.classList.toggle('is-ok', kind === 'ok');
  el.classList.toggle('is-err', kind === 'err');
}

function saveAssistantPatch(patch: Partial<AssistantSettings>): void {
  setNotifFeedback('set-ctrl-msg', 'Saving…');
  void getJSON<{ settings: AssistantSettings }>('/api/assistant/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  }).then((res) => {
    state.assistantSettings = res.settings;
    emit('models:updated');
    paintSettingsShell('general', generalBodyHtml());
    setNotifFeedback('set-ctrl-msg', 'Assistant settings saved.', 'ok');
  }).catch((err: unknown) => {
    setNotifFeedback('set-ctrl-msg', err instanceof Error ? err.message : 'Could not save assistant settings.', 'err');
  });
}

function applyDefaultModelSelection(modelId: string): void {
  const base: AssistantSettings = state.assistantSettings || state.chatConfig.controller || {
    provider_priority: 'ollama_first',
    default_model: '',
    auto_fallback: true,
    max_tool_rounds: 10,
    max_output_tokens: 8000,
    max_context_chars: 120000,
    max_history_turns: 20,
    overflow_strategy: 'compact',
    include_open_document: true,
    include_workspace_pins: false,
    daily_token_cap: 0,
    monthly_token_cap: 0,
    cap_mode: 'soft',
  };
  state.assistantSettings = { ...base, default_model: modelId };
  if (modelId) {
    dom.modelSelect.value = modelId;
    dom.modelSelect.dispatchEvent(new Event('change'));
  } else if (state.chatConfig.default) {
    dom.modelSelect.value = state.chatConfig.default;
    dom.modelSelect.dispatchEvent(new Event('change'));
  }
  if (onSettingsPage()) paintSettingsShell('general', generalBodyHtml());
  refreshModelPickerModalIfOpen();
  saveAssistantPatch({ default_model: modelId });
}

function handleSettingsClick(e: Event): void {
  const t = e.target as Element | null;
  const pickerTrigger = t?.closest<HTMLElement>('[data-open-model-picker]');
  if (pickerTrigger) {
    closeHelpTip(false);
    openModelPickerModal((modelId) => applyDefaultModelSelection(modelId), pickerTrigger);
    return;
  }
  const helpBtn = t?.closest<HTMLElement>('[data-help-tip]');
  if (helpBtn) {
    const pop = getHelpPop();
    if (pop?.isOpen() && pop.getAnchor() === helpBtn && state.settingsHelpPinned) closeHelpTip(true);
    else openHelpTip(helpBtn, true);
    return;
  }
  if (t?.closest('[data-conn-sec], [data-ds-sec], [data-int-sec]')) {
    closeHelpTip(false);
    return;
  }
  const prefBtn = t?.closest<HTMLElement>('[data-pref-sec]');
  if (prefBtn?.dataset.prefSec) {
    const next = prefBtn.dataset.prefSec as PreferencesSection;
    if (PREF_CATEGORIES.some(c => c.id === next)) {
      closeHelpTip(false);
      state.preferencesSection = next;
      paintSettingsShell('general', generalBodyHtml());
      document.getElementById(`pref-tab-${next}`)?.focus();
    }
    return;
  }
  const set = t?.closest<HTMLElement>('[data-set]');
  if (set) {
    if (set.dataset.set === 'mode' && set.dataset.value) setNavMode(set.dataset.value);
    else if (set.dataset.set === 'motion') setMotionSetting(set.dataset.value);
    return;
  }
  const depthBtn = t?.closest<HTMLElement>('[data-set-depth]');
  if (depthBtn?.dataset.setDepth) {
    const d = depthBtn.dataset.setDepth;
    if (d === 'brief' || d === 'balanced' || d === 'thorough') {
      saveAssistantPatch(researchDepthPatch(d));
    }
    return;
  }
  const ctrlSeg = t?.closest<HTMLElement>('[data-ctrl-seg]');
  if (ctrlSeg && ctrlSeg.dataset.ctrlSeg && ctrlSeg.dataset.value) {
    const k = ctrlSeg.dataset.ctrlSeg;
    if (k === 'provider_priority' || k === 'overflow_strategy') {
      saveAssistantPatch({ [k]: ctrlSeg.dataset.value } as Partial<AssistantSettings>);
    }
    return;
  }
  const calPref = t?.closest<HTMLElement>('[data-cal-pref]');
  if (calPref && calPref.dataset.calPref === 'view' && calPref.dataset.value) {
    const view = calPref.dataset.value === 'radar' ? 'radar' : 'month';
    saveCalendarPrefs({ defaultView: view });
    paintSettingsShell('general', generalBodyHtml());
    return;
  }
  const notifEdit = t?.closest<HTMLButtonElement>('[data-notif-edit]');
  if (notifEdit && (notifEdit.dataset.notifEdit === 'email' || notifEdit.dataset.notifEdit === 'sms' || notifEdit.dataset.notifEdit === 'push')) {
    const ch = notifEdit.dataset.notifEdit;
    state.settingsOpenNotif = state.settingsOpenNotif === ch ? null : ch;
    paintSettingsShell('general', generalBodyHtml());
    if (state.settingsOpenNotif === 'email') document.getElementById('notif-email-input')?.focus();
    else if (state.settingsOpenNotif === 'sms') document.getElementById('notif-sms-input')?.focus();
    else if (state.settingsOpenNotif === 'push') document.getElementById('notif-push-scope')?.focus();
    return;
  }
  const pushReq = t?.closest<HTMLButtonElement>('[data-notif-push-req]');
  if (pushReq) {
    if (typeof Notification === 'undefined' || !Notification.requestPermission) {
      setNotifFeedback('notif-push-msg', 'Browser notifications are not supported in this window.', 'err');
      return;
    }
    pushReq.disabled = true;
    void Notification.requestPermission().then((perm) => {
      const permEl = document.getElementById('notif-push-perm');
      if (permEl) permEl.textContent = pushPermissionLabel(perm);
      const prefs = loadNotificationPrefs(state.hostedSession?.user?.email || '');
      if (perm === 'denied') {
        prefs.push.enabled = false;
        saveNotificationPrefs(prefs);
      }
      paintSettingsShell('general', generalBodyHtml());
      setNotifFeedback('notif-push-msg', perm === 'granted'
        ? 'Allowed in this browser. Live alerts are coming soon — nothing is sent yet.'
        : perm === 'denied'
          ? 'Blocked in your browser settings. Allow notifications there to turn browser alerts on.'
          : 'Permission prompt dismissed.', perm === 'denied' ? 'err' : '');
    });
    return;
  }
  const setAct = t?.closest<HTMLButtonElement>('[data-set-act]');
  if (setAct) void runSettingsAction(setAct);
  const intAct = t?.closest<HTMLButtonElement>('[data-int-act]');
  if (intAct && onIntegrityPage()) void renderIntegrityPage({ online: intAct.dataset.intAct === 'online' });
}

onView('click', handleSettingsClick);

dom.view?.addEventListener('pointerover', (e) => {
  if ((e as PointerEvent).pointerType !== 'mouse' || state.settingsHelpPinned) return;
  const btn = (e.target as Element | null)?.closest<HTMLElement>('[data-help-tip]');
  if (btn) openHelpTip(btn, false);
});

dom.view?.addEventListener('pointerout', (e) => {
  if (state.settingsHelpPinned) return;
  const btn = (e.target as Element | null)?.closest<HTMLElement>('[data-help-tip]');
  if (!btn) return;
  const rel = (e as PointerEvent).relatedTarget as Node | null;
  if (rel && (btn.contains(rel) || document.getElementById('set-help-pop')?.contains(rel))) return;
  closeHelpTip(false);
});

dom.view?.addEventListener('focusin', (e) => {
  if (state.settingsHelpPinned) return;
  if (document.getElementById('set-help-pop')?.dataset.justClosed === '1') return;
  const btn = (e.target as Element | null)?.closest<HTMLElement>('[data-help-tip]');
  if (btn) openHelpTip(btn, false);
});

dom.view?.addEventListener('focusout', (e) => {
  if (state.settingsHelpPinned) return;
  const btn = (e.target as Element | null)?.closest<HTMLElement>('[data-help-tip]');
  if (btn) closeHelpTip(false);
});

if (typeof document !== 'undefined') {
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && helpPopCtrl?.isOpen()) {
      e.preventDefault();
      e.stopPropagation();
      closeHelpTip(true);
    }
  });
}

onView('keydown', (e) => {
  const ev = e as KeyboardEvent;
  const tab = (ev.target as Element | null)?.closest<HTMLElement>('[data-pref-sec]');
  if (!tab) return;
  const idx = PREF_CATEGORIES.findIndex(c => c.id === tab.dataset.prefSec);
  if (idx < 0) return;
  let nextIdx = -1;
  if (ev.key === 'ArrowDown' || ev.key === 'ArrowRight') nextIdx = (idx + 1) % PREF_CATEGORIES.length;
  else if (ev.key === 'ArrowUp' || ev.key === 'ArrowLeft') nextIdx = (idx - 1 + PREF_CATEGORIES.length) % PREF_CATEGORIES.length;
  else if (ev.key === 'Home') nextIdx = 0;
  else if (ev.key === 'End') nextIdx = PREF_CATEGORIES.length - 1;
  if (nextIdx < 0) return;
  ev.preventDefault();
  const next = PREF_CATEGORIES[nextIdx]!.id;
  closeHelpTip(false);
  state.preferencesSection = next;
  paintSettingsShell('general', generalBodyHtml());
  document.getElementById(`pref-tab-${next}`)?.focus();
});

onView('input', (e) => {
  const t = e.target as HTMLInputElement | null;
  if (t?.id === 'set-size') {
    applyFontSize(t.value);
    const preview = document.getElementById('set-reading-preview');
    if (preview) preview.style.fontSize = `${t.value}px`;
  }
});

onView('change', (e) => {
  const t = e.target as HTMLInputElement | HTMLSelectElement | null;
  if (!t) return;
  if (t.matches('[data-set-model]')) {
    if (t.value) {
      dom.modelSelect.value = t.value;
      dom.modelSelect.dispatchEvent(new Event('change'));
    }
    saveAssistantPatch({ default_model: t.value });
    return;
  }
  if (t.matches('[data-ctrl-toggle]')) {
    const key = t.dataset.ctrlToggle;
    if (key === 'auto_fallback' || key === 'include_open_document' || key === 'include_workspace_pins') {
      saveAssistantPatch({ [key]: (t as HTMLInputElement).checked } as Partial<AssistantSettings>);
    }
    return;
  }
  if (t.matches('[data-ctrl-select]')) {
    const key = t.dataset.ctrlSelect;
    if (key === 'max_tool_rounds' || key === 'max_output_tokens' || key === 'max_history_turns' || key === 'max_context_chars') {
      saveAssistantPatch({ [key]: Number(t.value) } as Partial<AssistantSettings>);
    }
    return;
  }
  if (t.matches('[data-cal-pref-select="preset"]')) {
    const preset = t.value === 'installed' || t.value === 'workspaces' ? t.value : 'all';
    saveCalendarPrefs({ defaultPreset: preset as CalendarDefaultPreset });
    return;
  }
  if (t.matches('[data-cal-pref-select="lead"]')) {
    const lead = Number(t.value);
    if (lead === 0 || lead === 3 || lead === 7 || lead === 14) {
      saveCalendarPrefs({ reminderLeadDays: lead as CalendarLeadDays });
    }
    return;
  }
  if (t.matches('[data-cal-pref-source]')) {
    const src = t.dataset.calPrefSource;
    const cur = new Set<CalendarSource>(loadCalendarPrefs().defaultSources);
    const checked = (t as HTMLInputElement).checked;
    if (src === 'fr') {
      if (checked) { cur.add('fr'); cur.add('pi'); }
      else { cur.delete('fr'); cur.delete('pi'); }
    } else if (src === 'agenda' || src === 'plaw') {
      if (checked) cur.add(src);
      else cur.delete(src);
    }
    if (!cur.size) {
      (t as HTMLInputElement).checked = true;
      showToast('Keep at least one calendar source enabled.');
      return;
    }
    saveCalendarPrefs({ defaultSources: [...cur] });
    const expLink = document.querySelector<HTMLAnchorElement>('.pref-stage a[download]');
    if (expLink) expLink.href = calendarPrefsExportHref(loadCalendarPrefs());
    return;
  }
  if (t.matches('[data-notif-trigger]')) {
    const key = t.dataset.notifTrigger as 'followedUpdates' | 'commentDeadlines' | 'effectiveDates';
    const prefs = loadNotificationPrefs(state.hostedSession?.user?.email || '');
    prefs.triggers[key] = (t as HTMLInputElement).checked;
    saveNotificationPrefs(prefs);
    return;
  }
  if (t.matches('[data-notif-toggle]')) {
    const channel = t.dataset.notifToggle;
    const checked = (t as HTMLInputElement).checked;
    const prefs = loadNotificationPrefs(state.hostedSession?.user?.email || '');
    if (channel === 'email') {
      if (checked) {
        const err = validateNotificationEmail(prefs.email.address);
        if (err) {
          (t as HTMLInputElement).checked = false;
          state.settingsOpenNotif = 'email';
          paintSettingsShell('general', generalBodyHtml());
          const inp = document.getElementById('notif-email-input') as HTMLInputElement | null;
          inp?.setAttribute('aria-invalid', 'true');
          setNotifFeedback('notif-email-msg', err, 'err');
          inp?.focus();
          return;
        }
      }
      prefs.email.enabled = checked;
      saveNotificationPrefs(prefs);
      paintSettingsShell('general', generalBodyHtml());
      if (state.settingsOpenNotif === 'email') {
        setNotifFeedback('notif-email-msg', checked
          ? 'Saved privately for when alerts launch — no emails are sent yet.'
          : 'Email alerts turned off.');
      }
    } else if (channel === 'sms') {
      if (checked) {
        const err = validateNotificationPhone(prefs.sms.phone);
        if (err) {
          (t as HTMLInputElement).checked = false;
          state.settingsOpenNotif = 'sms';
          paintSettingsShell('general', generalBodyHtml());
          const inp = document.getElementById('notif-sms-input') as HTMLInputElement | null;
          inp?.setAttribute('aria-invalid', 'true');
          setNotifFeedback('notif-sms-msg', err, 'err');
          inp?.focus();
          return;
        }
      }
      prefs.sms.enabled = checked;
      saveNotificationPrefs(prefs);
      paintSettingsShell('general', generalBodyHtml());
      if (state.settingsOpenNotif === 'sms') {
        setNotifFeedback('notif-sms-msg', checked
          ? 'Saved privately for when alerts launch — no texts are sent yet.'
          : 'Text message alerts turned off.');
      }
    } else if (channel === 'push') {
      prefs.push.enabled = checked;
      saveNotificationPrefs(prefs);
      paintSettingsShell('general', generalBodyHtml());
      if (state.settingsOpenNotif === 'push') {
        setNotifFeedback('notif-push-msg', checked
          ? 'Saved privately for when alerts launch — no alerts are sent yet.'
          : 'Browser alerts turned off.');
      }
    }
    return;
  }
  if (t.matches('[data-notif-sms-quiet]')) {
    const prefs = loadNotificationPrefs(state.hostedSession?.user?.email || '');
    prefs.sms.quietHours = (t as HTMLInputElement).checked;
    saveNotificationPrefs(prefs);
    return;
  }
  if (t.matches('[data-notif-push-scope]')) {
    const prefs = loadNotificationPrefs(state.hostedSession?.user?.email || '');
    prefs.push.scope = (t.value === 'all' ? 'all' : 'deadlines') as PushScope;
    saveNotificationPrefs(prefs);
    return;
  }
  if (t.matches('#notif-email-cadence')) {
    const prefs = loadNotificationPrefs(state.hostedSession?.user?.email || '');
    prefs.email.cadence = (t.value === 'immediate' || t.value === 'weekly' ? t.value : 'daily') as EmailCadence;
    saveNotificationPrefs(prefs);
    return;
  }
  if (t.matches('#notif-sms-scope')) {
    const prefs = loadNotificationPrefs(state.hostedSession?.user?.email || '');
    prefs.sms.scope = (t.value === 'all' ? 'all' : 'urgent') as SmsScope;
    saveNotificationPrefs(prefs);
  }
});

onView('submit', (e) => {
  const form = (e.target as Element | null)?.closest<HTMLFormElement>('[data-notif-form]');
  if (!form) return;
  e.preventDefault();
  const kind = form.dataset.notifForm;
  const prefs = loadNotificationPrefs(state.hostedSession?.user?.email || '');

  if (kind === 'email') {
    const inp = form.querySelector<HTMLInputElement>('#notif-email-input');
    const cadence = form.querySelector<HTMLSelectElement>('#notif-email-cadence');
    const err = validateNotificationEmail(inp?.value || '');
    if (err) {
      inp?.setAttribute('aria-invalid', 'true');
      setNotifFeedback('notif-email-msg', err, 'err');
      inp?.focus();
      return;
    }
    inp?.removeAttribute('aria-invalid');
    prefs.email.address = (inp?.value || '').trim();
    prefs.email.cadence = (cadence?.value === 'immediate' || cadence?.value === 'weekly' ? cadence.value : 'daily') as EmailCadence;
    prefs.email.enabled = true;
    saveNotificationPrefs(prefs);
    paintSettingsShell('general', generalBodyHtml());
    setNotifFeedback('notif-email-msg', 'Email saved for when alerts launch. Nothing was sent.');
    return;
  }

  if (kind === 'sms') {
    const inp = form.querySelector<HTMLInputElement>('#notif-sms-input');
    const scope = form.querySelector<HTMLSelectElement>('#notif-sms-scope');
    const err = validateNotificationPhone(inp?.value || '');
    if (err) {
      inp?.setAttribute('aria-invalid', 'true');
      setNotifFeedback('notif-sms-msg', err, 'err');
      inp?.focus();
      return;
    }
    inp?.removeAttribute('aria-invalid');
    prefs.sms.phone = (inp?.value || '').trim();
    prefs.sms.scope = (scope?.value === 'all' ? 'all' : 'urgent') as SmsScope;
    prefs.sms.enabled = true;
    saveNotificationPrefs(prefs);
    paintSettingsShell('general', generalBodyHtml());
    setNotifFeedback('notif-sms-msg', 'Phone number saved for when alerts launch. Nothing was sent.');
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
bindSwitchboardKeys('#set-tabs', 'set-tab', () => visibleSettingsTabIds(), (id) => {
  window.location.hash = id === 'general' ? '#/settings' : `#/settings/${id}`;
  requestAnimationFrame(() => document.getElementById(`set-tab-${id}`)?.focus());
});
on('models:updated', () => refreshModelPickerModalIfOpen());
on('jobs:updated', () => {
  syncDownloadsTabBadge();
  if (onSettingsDownloadsPage()) syncSettingsDownloadsInPlace();
});
on('nav:mode-changed', () => refreshSettingsViews());
on('env:saved', () => refreshSettingsViews());
on('jobs:finished', ({ finished }) => {
  const touchedFigures = finished.some(j => j.title === 5000 || (j.title >= 1 && j.title <= 50));
  if (touchedFigures) {
    void Promise.all([
      getJSON<StorageSnapshot>('/api/library/storage').then(res => { state.navStorage = res; }).catch(() => {}),
      getJSON<FiguresCoverageStatus>('/api/figures/status?coverage=true').then(res => { state.figuresStatus = res; }).catch(() => {}),
    ]).then(() => {
      if (drawerShown() || onSettingsPage() || onSettingsKeysPage() || onDataSourcesPage()) refreshSettingsViews();
    });
    return;
  }
  if (drawerShown() || onSettingsPage() || onSettingsKeysPage()) refreshSettingsViews();
});
