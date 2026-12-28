import {
  AccountKeyStatus, AccountKeysResponse, ConnectionsSection, EnvStatusSnapshot, NewsStatusSnapshot, state,
} from '../state';
import { getJSON } from '../api/client';
import { emit } from '../core/events';
import { isHosted } from '../core/hosted';
import { onView } from '../core/view_dispatch';
import { refreshModelsConfig } from '../components/env_modal';
import { helpTipBtn, statPill } from '../components/ui';
import { escapeHtml, icon, IconName, showToast, skeletonHtml } from '../dom';
import { timeAgo } from '../usage';
import { FR_RSS_FEEDS } from './help';

// Settings -> Connections (#/settings/keys).
// Two-column .pref-shell matching Preferences: vertical section tabs on the left
// (Research assistant, Web research, Newsroom & feeds, Official sources, Workspace apps)
// and one focused stage on the right. Connected services collapse to a single summary row
// with "Change key" and "Disconnect".

const RETENTION_OPTIONS: Array<[number, string]> = [
  [90, '90 days'],
  [180, '180 days'],
  [365, '1 year'],
  [730, '2 years'],
  [1825, '5 years'],
];

type LocalKeyId = 'ollama' | 'openrouter' | 'perplexity' | 'dol';

const ENV_KEY_BY_ID: Record<LocalKeyId, string> = {
  ollama: 'OLLAMA_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
  perplexity: 'PERPLEXITY_API_KEY',
  dol: 'DOL_API_KEY',
};

const STALE_BACKEND_MSG = 'Key was not saved because the running server is still on older backend code. Restart FRAMEWORK once and save again.';

function timeUntilLabel(iso: string | null | undefined): string {
  if (!iso) return '';
  const s = (Date.parse(iso) - Date.now()) / 1000;
  if (Number.isNaN(s)) return '';
  if (s <= 60) return 'any moment';
  if (s < 3600) return `in ${Math.round(s / 60)}m`;
  if (s < 86400) return `in ${Math.round(s / 3600)}h`;
  return `in ${Math.round(s / 86400)}d`;
}

function setFeedback(el: Element | null, msg: string, kind: 'ok' | 'err' | '' = ''): void {
  if (!el) return;
  el.textContent = msg;
  el.classList.toggle('is-ok', kind === 'ok');
  el.classList.toggle('is-err', kind === 'err');
}

const LOCAL_CONN_CATEGORIES: ReadonlyArray<{ id: ConnectionsSection; label: string; iconName: IconName }> = [
  { id: 'assistant', label: 'Research assistant', iconName: 'sparkle' },
  { id: 'web', label: 'Web research', iconName: 'search' },
  { id: 'newsroom', label: 'Newsroom & feeds', iconName: 'news' },
  { id: 'official', label: 'Official sources', iconName: 'rss' },
  { id: 'integrations', label: 'Workspace apps', iconName: 'link' },
];

const HOSTED_CONN_CATEGORIES: ReadonlyArray<{ id: ConnectionsSection; label: string; iconName: IconName }> = [
  { id: 'assistant', label: 'Personal keys', iconName: 'key' },
  { id: 'official', label: 'Account & billing', iconName: 'sliders' },
];

function connTagHtml(label: string, isOn = false): string {
  if (!label) return '';
  return `<span class="pref-soon-tag${isOn ? ' is-on' : ''}">${escapeHtml(label)}</span>`;
}

function localConnTag(id: ConnectionsSection, env: EnvStatusSnapshot | null | undefined): { label: string; isOn: boolean } {
  const keys = env?.keys || {};
  if (id === 'assistant') {
    const count = (keys.OLLAMA_API_KEY?.configured ? 1 : 0) + (keys.OPENROUTER_API_KEY?.configured ? 1 : 0);
    if (count === 2) return { label: '2 on', isOn: true };
    if (count === 1) return { label: 'On', isOn: true };
    return { label: '', isOn: false };
  }
  if (id === 'web') {
    const pplxKey = Boolean(keys.PERPLEXITY_API_KEY?.configured);
    const pplxOn = Boolean(keys.PERPLEXITY_ENABLED?.value);
    if (pplxKey && pplxOn) return { label: 'On', isOn: true };
    if (pplxKey) return { label: 'Paused', isOn: false };
    return { label: '', isOn: false };
  }
  if (id === 'newsroom') {
    const syncOn = keys.NEWS_SYNC ? Boolean(keys.NEWS_SYNC.value) : true;
    return syncOn ? { label: 'On', isOn: true } : { label: 'Paused', isOn: false };
  }
  if (id === 'official') return { label: 'Included', isOn: false };
  return { label: 'Soon', isOn: false };
}

function localServiceItemHtml(opts: {
  id: LocalKeyId;
  title: string;
  desc: string;
  configured: boolean;
  masked: string | null | undefined;
  statusText?: string;
  statusState?: 'synced' | 'stale' | 'uninstalled';
  placeholder: string;
  inputLabel: string;
  getUrl: string;
  getLabel: string;
  topControlsHtml?: string;
}): string {
  const inputId = `set-key-${opts.id}`;
  const feedbackId = `set-key-${opts.id}-msg`;
  const editing = opts.configured && state.settingsEditingKey === opts.id;
  const pillState = opts.statusState || (opts.configured ? 'synced' : 'uninstalled');
  const pillLabel = opts.statusText || (opts.configured ? `Connected (${opts.masked || 'key saved'})` : 'Not connected');

  if (opts.configured && !editing) {
    return `<div class="service-item" data-service="${opts.id}">
        <div class="service-head">
          <div class="service-copy">
            <div class="service-title-row">
              <h3 class="service-title" id="keys-h-${opts.id}">${escapeHtml(opts.title)}</h3>
              ${statPill(pillState, pillLabel)}
            </div>
            <p class="service-desc">${escapeHtml(opts.desc)}</p>
          </div>
          <div class="service-acts">
            <button type="button" class="btn btn-sm" data-key-edit="${opts.id}">Change key</button>
            <button type="button" class="btn btn-sm" data-key-remove="${opts.id}">Disconnect</button>
          </div>
        </div>
        ${opts.topControlsHtml || ''}
        <p class="key-feedback" id="${feedbackId}" aria-live="polite"></p>
      </div>`;
  }

  return `<div class="service-item" data-service="${opts.id}">
      <div class="service-head">
        <div class="service-copy">
          <div class="service-title-row">
            <h3 class="service-title" id="keys-h-${opts.id}">${escapeHtml(opts.title)}</h3>
            ${statPill(pillState, pillLabel)}
          </div>
          <p class="service-desc">${escapeHtml(opts.desc)}</p>
        </div>
        <a class="keys-ext-link" href="${escapeHtml(opts.getUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(opts.getLabel)} ${icon('external')}</a>
      </div>
      ${opts.topControlsHtml || ''}
      <form class="key-form" data-key-form="${opts.id}" novalidate autocomplete="off">
        <div class="key-field">
          <label class="key-label" for="${inputId}">${escapeHtml(editing ? `New ${opts.inputLabel}` : opts.inputLabel)}</label>
          <div class="key-input-row">
            <input id="${inputId}" class="key-input" name="api_key" type="password" placeholder="${escapeHtml(opts.placeholder)}" autocomplete="off" autocapitalize="off" spellcheck="false" aria-describedby="${feedbackId}">
            <button type="button" class="btn btn-icon key-hit" data-key-reveal="${inputId}" aria-label="Show or hide ${escapeHtml(opts.inputLabel)}" title="Show or hide key">${icon('eye')}</button>
            <button type="button" class="btn" data-key-paste="${inputId}" aria-label="Paste ${escapeHtml(opts.inputLabel)} from clipboard">${icon('clipboard')} Paste</button>
            <button type="submit" class="btn btn-accent">${editing ? 'Save new key' : 'Connect'}</button>
            ${editing ? `<button type="button" class="btn" data-key-cancel="${opts.id}">Cancel</button>` : ''}
          </div>
          <p class="key-feedback" id="${feedbackId}" aria-live="polite"></p>
        </div>
        ${editing ? `<div class="key-secondary-acts">
          <button type="button" class="btn btn-sm" data-key-remove="${opts.id}">Disconnect</button>
        </div>` : ''}
      </form>
    </div>`;
}

function localSyncRowsHtml(env: EnvStatusSnapshot | null | undefined, ns: NewsStatusSnapshot | null | undefined): string {
  const keys = env?.keys || {};
  const syncOn = keys.NEWS_SYNC ? Boolean(keys.NEWS_SYNC.value) : true;
  const retDays = Number(keys.NEWS_RETENTION_DAYS?.value || 365);
  const hasPreset = RETENTION_OPTIONS.some(([days]) => days === retDays);
  const retOptions = hasPreset
    ? RETENTION_OPTIONS
    : [...RETENTION_OPTIONS, [retDays, `${retDays} days`] as [number, string]].sort((a, b) => a[0] - b[0]);

  const enabled = Object.entries(ns?.sources || {}).filter(([, s]) => s.enabled);
  const lastOk = enabled.map(([, s]) => s.last_ok_at).filter(Boolean).sort().pop();
  const nextDue = enabled.map(([, s]) => s.next_due_at).filter(Boolean).sort()[0];
  const backing = enabled.filter(([, s]) => s.retry_after);
  let statusLine = 'Checking schedule…';
  if (!syncOn) statusLine = 'Background updates are paused. You can still check manually anytime.';
  else if (backing.length) {
    statusLine = backing.map(([, s]) => `${s.last_error || 'Last update failed'} — retrying ${timeUntilLabel(s.retry_after)}`).join(' — ');
  } else if (ns) {
    statusLine = `Last updated ${lastOk ? timeAgo(Date.parse(lastOk)) : 'never'} — next check ${nextDue ? timeUntilLabel(nextDue) || 'due now' : 'scheduled'}`;
  }

  return `<div class="pref-row" data-service="news-sync">
      <span class="set-control-label">Automatic Newsroom updates</span>
      <label class="ds-switch">
        <input type="checkbox" role="switch" data-key-sync-toggle${syncOn ? ' checked' : ''} aria-label="Update Newsroom automatically">
        <span class="ds-switch-ui" aria-hidden="true"></span>
      </label>
    </div>
    <div class="pref-row">
      <span class="pref-label-wrap"><label class="set-control-label" for="set-key-retention">Keep articles for</label>${helpTipBtn('Keep articles for', 'Older Newsroom filings past this window are cleaned up automatically to save disk space.')}</span>
      <select id="set-key-retention" class="key-select" data-key-retention aria-label="Keep articles for">
        ${retOptions.map(([days, label]) => `<option value="${days}"${days === retDays ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('')}
      </select>
    </div>
    <div class="pref-row">
      <span class="set-control-sub">${escapeHtml(statusLine)}</span>
      <button type="button" class="btn btn-sm" data-set-act="news-refresh">${icon('refresh')} Check for updates now</button>
    </div>`;
}

function officialSourcesStageHtml(): string {
  const feeds = [
    { name: 'Code of Federal Regulations (eCFR)', desc: 'Titles 1–50 downloaded directly from ecfr.gov for offline reading and search.' },
    { name: 'U.S. Code, Constitution, Public Laws & Unified Agenda', desc: 'Official federal feeds from OLRC, GovInfo, and reginfo.gov.' },
  ];
  return `<div class="pref-stage-head">
      <h2 class="pref-stage-title">Official sources &amp; RSS</h2>
      <p class="pref-stage-desc">Built-in federal collections that work with no keys or accounts, plus official Federal Register RSS feeds.</p>
    </div>
    <ul class="keys-feed-list" role="list">
      ${feeds.map(f => `<li class="keys-feed-row">
        <div class="keys-feed-copy">
          <span class="set-control-label">${escapeHtml(f.name)}</span>
          <span class="set-control-sub">${escapeHtml(f.desc)}</span>
        </div>
        <span class="keys-feed-tag">Included</span>
      </li>`).join('')}
      ${FR_RSS_FEEDS.map(f => `<li class="keys-feed-row">
        <div class="keys-feed-copy">
          <span class="set-control-label">${escapeHtml(f.label)}</span>
          <span class="set-control-sub">${escapeHtml(f.desc)}</span>
        </div>
        <div class="keys-feed-acts">
          <button type="button" class="btn btn-sm" data-copy-url="${escapeHtml(f.url)}">${icon('copy')} Copy RSS</button>
          <a class="btn btn-sm" href="${escapeHtml(f.url)}" target="_blank" rel="noopener noreferrer">${icon('rss')} Open</a>
        </div>
      </li>`).join('')}
    </ul>`;
}

function workspaceAppsStageHtml(): string {
  const apps = [
    { name: 'Linear', desc: 'Turn rule updates and comment deadlines into tracked issues using a personal token.' },
    { name: 'Discord', desc: 'Post daily Federal Register digests and urgent alerts to a private channel webhook.' },
    { name: 'Telegram', desc: 'Receive direct deadline reminders through your own free Telegram bot token.' },
  ];
  return `<div class="pref-stage-head">
      <h2 class="pref-stage-title">Workspace apps</h2>
      <p class="pref-stage-desc">Send rule changes, comment deadlines, and pinned citations to the tools you already use.</p>
    </div>
    <div class="pref-notice">
      <strong>App connections are coming soon.</strong> Free bring-your-own-token connections for Linear, Discord, and Telegram are in development alongside deadline alerts.
    </div>
    <div class="pref-list">
      ${apps.map(a => `<div class="pref-row">
        <div class="set-control-copy">
          <span class="set-control-label">${escapeHtml(a.name)}</span>
          <span class="set-control-sub">${escapeHtml(a.desc)}</span>
        </div>
        <span class="pref-soon-tag">Soon</span>
      </div>`).join('')}
    </div>`;
}

function localKeysHtml(): string {
  const env = state.navEnvStatus;
  if (!env && state.settingsBooting) return skeletonHtml('list', 'Loading connections…');
  const keys = env?.keys || {};
  const ollama = keys.OLLAMA_API_KEY || {};
  const openrouter = keys.OPENROUTER_API_KEY || {};
  const pplx = keys.PERPLEXITY_API_KEY || {};
  const pplxEnabled = Boolean(keys.PERPLEXITY_ENABLED?.value);
  const dol = keys.DOL_API_KEY || {};

  const pplxState: 'synced' | 'stale' | 'uninstalled' = pplx.configured
    ? (pplxEnabled ? 'synced' : 'stale')
    : 'uninstalled';
  const pplxLabel = pplx.configured
    ? (pplxEnabled ? `Active (${pplx.masked || 'key saved'})` : `Paused (${pplx.masked || 'key saved'})`)
    : 'Not connected';
  const staleServer = Boolean(env && !('OLLAMA_API_KEY' in (env.keys || {})));
  const staleBanner = staleServer
    ? '<p class="modal-error" role="alert">The running FRAMEWORK server is using older backend code that does not support Ollama Cloud, OpenRouter, or Perplexity keys yet. Restart the server once and try saving again.</p>'
    : '';

  const sec: ConnectionsSection = LOCAL_CONN_CATEGORIES.some(c => c.id === state.connectionsSection)
    ? state.connectionsSection
    : 'assistant';

  let stageHtml = '';
  if (sec === 'assistant') {
    stageHtml = `<div class="pref-stage-head">
        <span class="pref-label-wrap"><h2 class="pref-stage-title">Research assistant</h2>${helpTipBtn('Research assistant', 'Connect either Ollama Cloud or OpenRouter (or both) to ask plain-English questions about any law or rule in your library. Reading, search, and calendars work without a key.')}</span>
        <p class="pref-stage-desc">Connect one or both model services to ask plain-English questions, summarize provisions, and trace cross-references.</p>
      </div>
      <div class="pref-list conn-service-list">
        ${localServiceItemHtml({
          id: 'ollama',
          title: 'Ollama Cloud',
          desc: 'Hosted open models for statutory and regulatory research.',
          configured: Boolean(ollama.configured),
          masked: ollama.masked,
          placeholder: ollama.configured ? 'Paste a new key to replace the saved key' : 'Paste your Ollama Cloud key',
          inputLabel: 'Ollama Cloud key',
          getUrl: 'https://ollama.com/settings/keys',
          getLabel: 'Get a key',
        })}
        ${localServiceItemHtml({
          id: 'openrouter',
          title: 'OpenRouter',
          desc: 'Access Claude, GPT, and other frontier models through one account.',
          configured: Boolean(openrouter.configured),
          masked: openrouter.masked,
          placeholder: openrouter.configured ? 'Paste a new key to replace the saved key' : 'Paste your OpenRouter key',
          inputLabel: 'OpenRouter key',
          getUrl: 'https://openrouter.ai/keys',
          getLabel: 'Get a key',
        })}
      </div>`;
  } else if (sec === 'web') {
    stageHtml = `<div class="pref-stage-head">
        <span class="pref-label-wrap"><h2 class="pref-stage-title">Web research</h2>${helpTipBtn('Web research', 'Optional public-web search for agency guidance outside your downloaded federal texts. When turned off, FRAMEWORK stays strictly inside your offline library.')}</span>
        <p class="pref-stage-desc">Look up public agency guidance and external web pages beyond your installed federal library. Every result is clearly labeled as external research.</p>
      </div>
      <div class="pref-list conn-service-list">
        <div class="pref-row">
          <span class="pref-label-wrap"><span class="set-control-label">Allow external web lookups</span>${helpTipBtn('Perplexity web research', 'Optional public-web search for agency guidance outside your downloaded federal texts. It never runs unless you turn it on.')}</span>
          <label class="ds-switch">
            <input type="checkbox" role="switch" data-key-perplexity-toggle${pplxEnabled ? ' checked' : ''} aria-label="Allow external web lookups">
            <span class="ds-switch-ui" aria-hidden="true"></span>
          </label>
        </div>
        ${localServiceItemHtml({
          id: 'perplexity',
          title: 'Perplexity web research',
          desc: 'Optional public-web lookup outside your installed federal texts. Every result is labeled as external research.',
          configured: Boolean(pplx.configured),
          masked: pplx.masked,
          statusState: pplxState,
          statusText: pplxLabel,
          placeholder: pplx.configured ? 'Paste a new key to replace the saved key' : 'Paste your Perplexity key',
          inputLabel: 'Perplexity key',
          getUrl: 'https://www.perplexity.ai/settings/api',
          getLabel: 'Get a key',
        })}
      </div>`;
  } else if (sec === 'newsroom') {
    stageHtml = `<div class="pref-stage-head">
        <span class="pref-label-wrap"><h2 class="pref-stage-title">Newsroom &amp; feeds</h2>${helpTipBtn('Newsroom & feeds', 'Federal Register filings sync automatically without a key. Adding a free Department of Labor key unlocks workplace inspection and penalty records.')}</span>
        <p class="pref-stage-desc">Background updates for Federal Register filings, article history retention, and optional workplace enforcement records.</p>
      </div>
      <div class="pref-list conn-service-list">
        ${localSyncRowsHtml(env, state.navNewsStatus)}
        ${localServiceItemHtml({
          id: 'dol',
          title: 'Department of Labor enforcement',
          desc: 'Free public registration key that adds workplace inspection records and penalties to the Newsroom.',
          configured: Boolean(dol.configured),
          masked: dol.masked,
          placeholder: dol.configured ? 'Paste a new key to replace the saved key' : 'Paste your Department of Labor key',
          inputLabel: 'Department of Labor key',
          getUrl: 'https://dataportal.dol.gov/registration',
          getLabel: 'Get a free key',
        })}
      </div>`;
  } else if (sec === 'official') {
    stageHtml = officialSourcesStageHtml();
  } else {
    stageHtml = workspaceAppsStageHtml();
  }

  return `<div class="keys-page" id="keys-root">
      ${staleBanner}
      <div class="pref-shell settings-bands">
        <div class="pref-side">
          <nav class="pref-nav" role="tablist" aria-orientation="vertical" aria-label="Connection categories">
            ${LOCAL_CONN_CATEGORIES.map(c => {
              const active = c.id === sec;
              const tag = localConnTag(c.id, env);
              return `<button type="button" role="tab" class="pref-nav-btn${active ? ' is-active' : ''}" id="conn-tab-${c.id}" data-conn-sec="${c.id}" aria-selected="${active}" aria-controls="conn-stage" tabindex="${active ? '0' : '-1'}">${icon(c.iconName)}<span>${escapeHtml(c.label)}</span>${connTagHtml(tag.label, tag.isOn)}</button>`;
            }).join('')}
          </nav>
          <p class="pref-nav-foot">Keys are stored privately on this computer and take effect right away. Manage downloaded texts in <a class="dr-inline-link" href="#/settings/sources">Library &amp; storage</a>.</p>
        </div>
        <div class="pref-stage" id="conn-stage" role="tabpanel" aria-labelledby="conn-tab-${sec}">
          ${stageHtml}
        </div>
      </div>
    </div>`;
}

function hostedServiceItemHtml(k: AccountKeyStatus, encryption: boolean): string {
  const provider = escapeHtml(k.provider);
  const label = escapeHtml(k.label);
  const inputId = `set-byok-${provider}`;
  const feedbackId = `set-byok-${provider}-msg`;
  const editing = k.has_key && state.settingsEditingKey === k.provider;
  const pill = k.has_key
    ? statPill('synced', `Personal key (${k.key_hint})`)
    : (k.platform_configured ? statPill('synced', 'Included service active') : statPill('uninstalled', 'Not connected'));
  const disabled = encryption ? '' : ' disabled';

  if (k.has_key && !editing) {
    return `<div class="service-item" data-service="${provider}">
        <div class="service-head">
          <div class="service-copy">
            <div class="service-title-row">
              <h3 class="service-title" id="keys-h-byok-${provider}">${label}</h3>
              ${pill}
            </div>
            <p class="service-desc">Requests made with your own ${label} key do not count toward your monthly allowance.</p>
          </div>
          <div class="service-acts">
            <button type="button" class="btn btn-sm" data-key-edit="${provider}"${disabled}>Change key</button>
            <button type="button" class="btn btn-sm" data-byok-remove="${provider}">Disconnect</button>
          </div>
        </div>
        <p class="key-feedback" id="${feedbackId}" aria-live="polite"></p>
      </div>`;
  }

  return `<div class="service-item" data-service="${provider}">
      <div class="service-head">
        <div class="service-copy">
          <div class="service-title-row">
            <h3 class="service-title" id="keys-h-byok-${provider}">${label}</h3>
            ${pill}
          </div>
          <p class="service-desc">Use your own ${label} key. Requests made with your key do not count toward your monthly allowance.</p>
        </div>
      </div>
      <form class="key-form" data-byok-form="${provider}" novalidate autocomplete="off">
        <div class="key-field">
          <label class="key-label" for="${inputId}">${editing ? `New ${label} key` : `${label} key`}</label>
          <div class="key-input-row">
            <input id="${inputId}" class="key-input" name="key" type="password" placeholder="Paste your ${label} key" autocomplete="off" autocapitalize="off" spellcheck="false" aria-describedby="${feedbackId}"${disabled}>
            <button type="button" class="btn btn-icon key-hit" data-key-reveal="${inputId}" aria-label="Show or hide ${label} key"${disabled}>${icon('eye')}</button>
            <button type="button" class="btn" data-key-paste="${inputId}" aria-label="Paste ${label} key"${disabled}>${icon('clipboard')} Paste</button>
            <button type="submit" class="btn btn-accent"${disabled}>${editing ? 'Save new key' : 'Connect'}</button>
            ${editing ? `<button type="button" class="btn" data-key-cancel="${provider}">Cancel</button>` : ''}
          </div>
          <p class="key-feedback" id="${feedbackId}" aria-live="polite"></p>
        </div>
        ${editing ? `<div class="key-secondary-acts">
          <button type="button" class="btn btn-sm" data-byok-remove="${provider}">Disconnect</button>
        </div>` : ''}
      </form>
    </div>`;
}

function hostedKeysHtml(): string {
  if (state.settingsKeysLoading && !state.settingsAccountKeys) {
    return skeletonHtml('list', 'Loading your connections…');
  }
  const list = state.settingsAccountKeys?.filter(k => k.provider !== 'anthropic') || null;
  const sec: ConnectionsSection = HOSTED_CONN_CATEGORIES.some(c => c.id === state.connectionsSection)
    ? state.connectionsSection
    : 'assistant';
  const savedCount = list ? list.filter(k => k.has_key).length : 0;
  const encWarn = state.settingsKeysEncryption || !list
    ? ''
    : '<p class="modal-error" role="alert">Personal key storage is not enabled on this server yet. Contact the administrator for access.</p>';

  const stageHtml = sec === 'official'
    ? `<div class="pref-stage-head">
        <h2 class="pref-stage-title">Account &amp; billing</h2>
        <p class="pref-stage-desc">External web research is managed at the server level. Review subscription status and password settings on your Account page.</p>
      </div>
      <div class="key-secondary-acts">
        <a class="btn" href="#/account">${icon('external')} Open Account &amp; billing</a>
      </div>`
    : `<div class="pref-stage-head">
        <h2 class="pref-stage-title">Personal service keys</h2>
        <p class="pref-stage-desc">Connect your own Ollama Cloud or OpenRouter key. Requests made with your key do not count toward your monthly allowance.</p>
      </div>
      ${list
        ? `<div class="pref-list conn-service-list">${list.map(k => hostedServiceItemHtml(k, state.settingsKeysEncryption)).join('')}</div>`
        : '<p class="dr-note">Connections could not be loaded right now. Open your <a class="dr-inline-link" href="#/account">Account page</a> or refresh to try again.</p>'}`;

  return `<div class="keys-page" id="keys-root">
      ${encWarn}
      <div class="pref-shell settings-bands">
        <div class="pref-side">
          <nav class="pref-nav" role="tablist" aria-orientation="vertical" aria-label="Connection categories">
            ${HOSTED_CONN_CATEGORIES.map(c => {
              const active = c.id === sec;
              const tag = c.id === 'assistant' && savedCount > 0
                ? { label: savedCount === 1 ? 'On' : `${savedCount} on`, isOn: true }
                : { label: '', isOn: false };
              return `<button type="button" role="tab" class="pref-nav-btn${active ? ' is-active' : ''}" id="conn-tab-${c.id}" data-conn-sec="${c.id}" aria-selected="${active}" aria-controls="conn-stage" tabindex="${active ? '0' : '-1'}">${icon(c.iconName)}<span>${escapeHtml(c.label)}</span>${connTagHtml(tag.label, tag.isOn)}</button>`;
            }).join('')}
          </nav>
          <p class="pref-nav-foot">Personal keys are encrypted and requests made with them do not count toward your monthly allowance.</p>
        </div>
        <div class="pref-stage" id="conn-stage" role="tabpanel" aria-labelledby="conn-tab-${sec}">
          ${stageHtml}
        </div>
      </div>
    </div>`;
}

export function keysAndConnectionsHtml(): string {
  return isHosted() ? hostedKeysHtml() : localKeysHtml();
}

export async function loadSettingsKeys(): Promise<void> {
  const seq = state.routeSeq;
  const signal = state.routeAbort?.signal;
  if (isHosted()) {
    state.settingsKeysLoading = true;
    try {
      const res = await getJSON<AccountKeysResponse>('/api/account/keys', { signal });
      if (seq !== state.routeSeq) return;
      state.settingsAccountKeys = res.keys || [];
      state.settingsKeysEncryption = Boolean(res.encryption_configured);
    } catch {
      if (seq !== state.routeSeq) return;
      if (!state.settingsAccountKeys) state.settingsAccountKeys = null;
    } finally {
      if (seq === state.routeSeq) state.settingsKeysLoading = false;
    }
    return;
  }

  try {
    const [env, newsSt] = await Promise.all([
      getJSON<EnvStatusSnapshot>('/api/settings/env', { signal }),
      getJSON<NewsStatusSnapshot>('/api/news/status', { signal }).catch(() => null),
    ]);
    if (seq !== state.routeSeq) return;
    state.navEnvStatus = env;
    if (newsSt) state.navNewsStatus = newsSt;
  } catch {
    if (seq !== state.routeSeq) return;
  }
}

async function saveLocalEnv(payload: Record<string, unknown>): Promise<{ status: EnvStatusSnapshot; news_sync_queued?: string[] }> {
  const res = await getJSON<{ status: EnvStatusSnapshot; news_sync_queued?: string[] }>('/api/settings/env', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  state.navEnvStatus = res.status;
  state.envModalSnapshot = res.status;
  const [newsSt] = await Promise.all([
    getJSON<NewsStatusSnapshot>('/api/news/status').catch(() => null),
    refreshModelsConfig(),
  ]);
  if (newsSt) state.navNewsStatus = newsSt;
  emit('env:saved');
  return res;
}

function rerenderKeys(): void {
  const root = document.getElementById('keys-root');
  if (!root) return;
  root.outerHTML = keysAndConnectionsHtml();
}

function localSavePayload(id: LocalKeyId, value: string): Record<string, unknown> {
  if (id === 'ollama') return { ollama_api_key: value };
  if (id === 'openrouter') return { openrouter_api_key: value };
  if (id === 'perplexity') return { perplexity_api_key: value, perplexity_enabled: true };
  return { dol_api_key: value };
}

function localClearPayload(id: LocalKeyId): Record<string, unknown> {
  if (id === 'ollama') return { clear_ollama_api_key: true };
  if (id === 'openrouter') return { clear_openrouter_api_key: true };
  if (id === 'perplexity') return { clear_perplexity_api_key: true, perplexity_enabled: false };
  return { clear_dol_api_key: true };
}

function isLocalKeyId(raw: string | undefined): raw is LocalKeyId {
  return raw === 'ollama' || raw === 'openrouter' || raw === 'perplexity' || raw === 'dol';
}

onView('submit', (ev) => {
  const form = (ev.target as Element | null)?.closest<HTMLFormElement>('[data-key-form], [data-byok-form]');
  if (!form) return;
  ev.preventDefault();

  const localId = form.dataset.keyForm;
  if (isLocalKeyId(localId)) {
    const input = form.querySelector<HTMLInputElement>('input[name="api_key"]');
    const feedback = form.querySelector<HTMLElement>('.key-feedback');
    const submitBtn = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    const value = (input?.value || '').trim();
    if (!value) {
      input?.setAttribute('aria-invalid', 'true');
      setFeedback(feedback, 'Paste a key before saving, or cancel to keep the existing key.', 'err');
      input?.focus();
      return;
    }
    input?.removeAttribute('aria-invalid');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.setAttribute('aria-busy', 'true');
    }
    setFeedback(feedback, 'Saving…');
    void saveLocalEnv(localSavePayload(localId, value)).then((res) => {
      const envKey = ENV_KEY_BY_ID[localId];
      if (!res.status?.keys?.[envKey]?.configured) {
        setFeedback(feedback, STALE_BACKEND_MSG, 'err');
        return;
      }
      if (input) input.value = '';
      state.settingsEditingKey = null;
      rerenderKeys();
      const queued = (res.news_sync_queued || []).length > 0;
      const nextMsg = document.getElementById(`set-key-${localId}-msg`);
      setFeedback(nextMsg, queued ? 'Connected. Syncing DOL enforcement data now.' : 'Connected and active immediately.', 'ok');
    }).catch((err: unknown) => {
      setFeedback(feedback, err instanceof Error ? err.message : 'Could not save key.', 'err');
    }).finally(() => {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.removeAttribute('aria-busy');
      }
    });
    return;
  }

  const byokProvider = form.dataset.byokForm;
  if (byokProvider) {
    const input = form.querySelector<HTMLInputElement>('input[name="key"]');
    const feedback = form.querySelector<HTMLElement>('.key-feedback');
    const submitBtn = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    const value = (input?.value || '').trim();
    if (!value) {
      input?.setAttribute('aria-invalid', 'true');
      setFeedback(feedback, 'Paste a key before saving.', 'err');
      input?.focus();
      return;
    }
    input?.removeAttribute('aria-invalid');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.setAttribute('aria-busy', 'true');
    }
    setFeedback(feedback, 'Saving…');
    void fetch(`/api/account/keys/${encodeURIComponent(byokProvider)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: value }),
    }).then(async (res) => {
      const body = await res.json().catch(() => ({})) as { detail?: string; key?: AccountKeyStatus };
      if (!res.ok) throw new Error(body.detail || 'Could not save key.');
      if (input) input.value = '';
      state.settingsEditingKey = null;
      await loadSettingsKeys();
      await refreshModelsConfig();
      rerenderKeys();
      const nextMsg = document.getElementById(`set-byok-${byokProvider}-msg`);
      setFeedback(nextMsg, 'Connected and saved securely.', 'ok');
    }).catch((err: unknown) => {
      setFeedback(feedback, err instanceof Error ? err.message : 'Could not save key.', 'err');
    }).finally(() => {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.removeAttribute('aria-busy');
      }
    });
  }
});

onView('click', (ev) => {
  const t = ev.target as Element | null;
  if (!t?.closest('#keys-root')) return;

  const connTab = t.closest<HTMLElement>('[data-conn-sec]');
  if (connTab?.dataset.connSec) {
    const next = connTab.dataset.connSec as ConnectionsSection;
    const cats = isHosted() ? HOSTED_CONN_CATEGORIES : LOCAL_CONN_CATEGORIES;
    if (cats.some(c => c.id === next)) {
      state.connectionsSection = next;
      state.settingsEditingKey = null;
      rerenderKeys();
      document.getElementById(`conn-tab-${next}`)?.focus();
    }
    return;
  }

  const editBtn = t.closest<HTMLButtonElement>('[data-key-edit]');
  if (editBtn?.dataset.keyEdit) {
    const id = editBtn.dataset.keyEdit;
    state.settingsEditingKey = id;
    rerenderKeys();
    (document.getElementById(`set-key-${id}`) || document.getElementById(`set-byok-${id}`))?.focus();
    return;
  }

  const cancelBtn = t.closest<HTMLButtonElement>('[data-key-cancel]');
  if (cancelBtn) {
    state.settingsEditingKey = null;
    rerenderKeys();
    return;
  }

  const reveal = t.closest<HTMLButtonElement>('[data-key-reveal]');
  if (reveal?.dataset.keyReveal) {
    const inp = document.getElementById(reveal.dataset.keyReveal) as HTMLInputElement | null;
    if (inp) {
      const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      reveal.innerHTML = icon(show ? 'eyeOff' : 'eye');
    }
    return;
  }

  const paste = t.closest<HTMLButtonElement>('[data-key-paste]');
  if (paste?.dataset.keyPaste) {
    const inp = document.getElementById(paste.dataset.keyPaste) as HTMLInputElement | null;
    if (!inp) return;
    if (navigator.clipboard?.readText) {
      void navigator.clipboard.readText().then((txt) => {
        if (txt.trim()) {
          inp.value = txt.trim();
          inp.removeAttribute('aria-invalid');
        }
        inp.focus();
      }).catch(() => {
        inp.focus();
        showToast('Clipboard access was blocked. Press paste inside the field.');
      });
    } else {
      inp.focus();
    }
    return;
  }

  const removeLocal = t.closest<HTMLButtonElement>('[data-key-remove]');
  if (removeLocal && isLocalKeyId(removeLocal.dataset.keyRemove)) {
    const which = removeLocal.dataset.keyRemove;
    removeLocal.disabled = true;
    void saveLocalEnv(localClearPayload(which)).then(() => {
      state.settingsEditingKey = null;
      rerenderKeys();
      const nextMsg = document.getElementById(`set-key-${which}-msg`);
      setFeedback(nextMsg, 'Disconnected.', 'ok');
    }).catch((err: unknown) => {
      removeLocal.disabled = false;
      showToast(err instanceof Error ? err.message : 'Could not disconnect service.', 5000);
    });
    return;
  }

  const removeByok = t.closest<HTMLButtonElement>('[data-byok-remove]');
  if (removeByok?.dataset.byokRemove) {
    const provider = removeByok.dataset.byokRemove;
    removeByok.disabled = true;
    void fetch(`/api/account/keys/${encodeURIComponent(provider)}`, { method: 'DELETE' })
      .then(async (res) => {
        if (!res.ok) {
          const body = await res.json().catch(() => ({})) as { detail?: string };
          throw new Error(body.detail || 'Could not disconnect service.');
        }
        state.settingsEditingKey = null;
        await loadSettingsKeys();
        await refreshModelsConfig();
        rerenderKeys();
        const nextMsg = document.getElementById(`set-byok-${provider}-msg`);
        setFeedback(nextMsg, 'Disconnected.', 'ok');
      }).catch((err: unknown) => {
        removeByok.disabled = false;
        showToast(err instanceof Error ? err.message : 'Could not disconnect service.', 5000);
      });
  }
});

onView('change', (ev) => {
  const t = ev.target as HTMLInputElement | HTMLSelectElement | null;
  if (!t?.closest('#keys-root')) return;

  if (t.matches('[data-key-perplexity-toggle]')) {
    const checked = (t as HTMLInputElement).checked;
    t.disabled = true;
    void saveLocalEnv({ perplexity_enabled: checked }).then(() => {
      rerenderKeys();
    }).catch((err: unknown) => {
      t.disabled = false;
      showToast(err instanceof Error ? err.message : 'Could not update web research setting.', 5000);
    });
    return;
  }

  if (t.matches('[data-key-sync-toggle]')) {
    const checked = (t as HTMLInputElement).checked;
    t.disabled = true;
    void saveLocalEnv({ news_sync: checked }).then(() => {
      rerenderKeys();
    }).catch((err: unknown) => {
      t.disabled = false;
      showToast(err instanceof Error ? err.message : 'Could not update sync setting.', 5000);
    });
    return;
  }

  if (t.matches('[data-key-retention]')) {
    const days = Number(t.value) || 365;
    t.disabled = true;
    void saveLocalEnv({ news_retention_days: days }).then(() => {
      rerenderKeys();
    }).catch((err: unknown) => {
      t.disabled = false;
      showToast(err instanceof Error ? err.message : 'Could not update history window.', 5000);
    });
  }
});

onView('keydown', (e) => {
  const ev = e as KeyboardEvent;
  const tab = (ev.target as Element | null)?.closest<HTMLElement>('[data-conn-sec]');
  if (!tab || !tab.closest('#keys-root')) return;
  const cats = isHosted() ? HOSTED_CONN_CATEGORIES : LOCAL_CONN_CATEGORIES;
  const idx = cats.findIndex(c => c.id === tab.dataset.connSec);
  if (idx < 0) return;
  let nextIdx = -1;
  if (ev.key === 'ArrowDown' || ev.key === 'ArrowRight') nextIdx = (idx + 1) % cats.length;
  else if (ev.key === 'ArrowUp' || ev.key === 'ArrowLeft') nextIdx = (idx - 1 + cats.length) % cats.length;
  else if (ev.key === 'Home') nextIdx = 0;
  else if (ev.key === 'End') nextIdx = cats.length - 1;
  if (nextIdx < 0) return;
  ev.preventDefault();
  const next = cats[nextIdx]!.id;
  state.connectionsSection = next;
  state.settingsEditingKey = null;
  rerenderKeys();
  document.getElementById(`conn-tab-${next}`)?.focus();
});
