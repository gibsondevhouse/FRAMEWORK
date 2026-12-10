import { EnvStatusSnapshot, NewsStatusSnapshot, state } from '../state';
import { getJSON } from '../api/client';
import { on } from '../core/events';
import { updateChatContext } from '../components/chat';
import { clearTreeSelection } from '../components/sidebar';
import { statPill } from '../components/ui';
import { setViewHead } from '../components/view_head';
import { enterView, escapeHtml, icon, plural, skeletonHtml } from '../dom';
import { dom } from '../state_init';

export const HELP_LOGOS = {
  dol: `<svg class="help-logo-svg" viewBox="0 0 64 64" fill="none" aria-hidden="true">
    <path d="M32 8 52 16v14c0 13.5-8.6 22.8-20 26-11.4-3.2-20-12.5-20-26V16L32 8Z" stroke="currentColor" stroke-width="2.2" fill="currentColor" fill-opacity=".06"/>
    <path d="M32 18v24M21 24h22" stroke="var(--accent)" stroke-width="2.2" stroke-linecap="round"/>
    <path d="m21 24-4 9h8l-4-9Zm22 0-4 9h8l-4-9Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
    <path d="M25 44h14" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
  </svg>`,
  local_ai: `<svg class="help-logo-svg" viewBox="0 0 64 64" fill="none" aria-hidden="true">
    <rect x="8" y="8" width="48" height="48" rx="14" stroke="currentColor" stroke-width="2.2" fill="currentColor" fill-opacity=".06"/>
    <path d="M32 18v28M18 32h28" stroke="var(--accent)" stroke-width="2.4" stroke-linecap="round"/>
    <circle cx="32" cy="32" r="8" stroke="currentColor" stroke-width="2.2"/>
  </svg>`,
  fr: `<svg class="help-logo-svg" viewBox="0 0 64 64" fill="none" aria-hidden="true">
    <rect x="10" y="10" width="44" height="44" rx="10" stroke="currentColor" stroke-width="2.2" fill="currentColor" fill-opacity=".06"/>
    <circle cx="22" cy="42" r="3.2" fill="var(--accent)"/>
    <path d="M20 31.5a12.5 12.5 0 0 1 12.5 12.5M20 22a22 22 0 0 1 22 22" stroke="var(--accent)" stroke-width="2.6" stroke-linecap="round"/>
    <path d="M36 18h10M36 24h10" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" opacity=".7"/>
  </svg>`,
  ecfr: `<svg class="help-logo-svg" viewBox="0 0 64 64" fill="none" aria-hidden="true">
    <path d="M12 18c0-2.2 1.8-4 4-4h13c2.2 0 3 1.2 3 3v31c0-1.5-1.3-2.5-3-2.5H16c-2.2 0-4 1.8-4 4V18Z" stroke="currentColor" stroke-width="2.2" fill="currentColor" fill-opacity=".06"/>
    <path d="M52 18c0-2.2-1.8-4-4-4H35c-2.2 0-3 1.2-3 3v31c0-1.5 1.3-2.5 3-2.5h13c2.2 0 4 1.8 4 4V18Z" stroke="currentColor" stroke-width="2.2" fill="currentColor" fill-opacity=".06"/>
    <path d="M18 23h8M18 29h8M38 23h8M38 29h8" stroke="var(--accent)" stroke-width="2.2" stroke-linecap="round"/>
  </svg>`,
};

export const FR_RSS_FEEDS = [
  {
    label: 'OSHA Published Documents RSS',
    desc: 'Final Rules, Proposed Rules, and Notices from the Federal Register.',
    url: 'https://www.federalregister.gov/api/v1/documents.rss?conditions%5Bagencies%5D%5B%5D=occupational-safety-and-health-administration',
  },
  {
    label: 'OSHA Public Inspection RSS',
    desc: 'Pre-publication filings scheduled to appear in tomorrow’s Federal Register.',
    url: 'https://www.federalregister.gov/api/v1/public-inspection-documents.rss?conditions%5Bagencies%5D%5B%5D=occupational-safety-and-health-administration',
  },
];

export async function loadHelp(): Promise<void> {
  const seq = state.routeSeq;
  state.currentSection = null;
  state.currentPart = null;
  clearTreeSelection();
  updateChatContext();
  setViewHead('');
  document.title = 'Connections & API Keys · FRAMEWORK';
  if (!state.navEnvStatus) {
    dom.view.innerHTML = skeletonHtml('cards', 'Loading setup guide…');
    enterView();
  }
  try {
    const [env, newsSt] = await Promise.all([
      getJSON<EnvStatusSnapshot>('/api/settings/env'),
      getJSON<NewsStatusSnapshot>('/api/news/status').catch(() => null),
    ]);
    if (seq !== state.routeSeq) return;
    state.navEnvStatus = env;
    if (newsSt) state.navNewsStatus = newsSt;
    renderHelp(env, { enter: true });
  } catch {
    if (seq !== state.routeSeq) return;
    renderHelp(state.navEnvStatus || { env_exists: false, env_file: 'reader/.env', keys: {} }, { enter: true });
  }
}

interface HelpCardSpec {
  id: string;
  logo: string;
  provider: string;
  title: string;
  pill: string;
  body: string;
  actions: string;
}

export function renderHelp(env: EnvStatusSnapshot | null | undefined, opts: { enter?: boolean } = {}) {
  const keys = (env && env.keys) || {};
  const dol = keys.DOL_API_KEY || {};
  const localUrl = String((keys.LOCAL_AI_URL && keys.LOCAL_AI_URL.value) || state.chatConfig.base_url || 'http://127.0.0.1:11434');
  const aiOn = state.chatConfig.configured && state.chatConfig.models.length > 0;
  const aiReachable = Boolean(state.chatConfig.reachable);
  const provLabel = state.chatConfig.provider === 'openai' ? 'Local server' : 'Ollama';
  const aiStatusState = aiOn ? 'synced' : (aiReachable ? 'stale' : 'uninstalled');
  const aiStatusText = aiOn ? `Connected (${provLabel})` : (aiReachable ? 'No models' : 'Offline');
  const syncOn = keys.NEWS_SYNC ? Boolean(keys.NEWS_SYNC.value) : true;
  const retDays = Number(keys.NEWS_RETENTION_DAYS ? keys.NEWS_RETENTION_DAYS.value : 365);
  const titleCount = state.installedTitles.length;
  const titlesWord = `${titleCount} ${titleCount === 1 ? 'title' : 'titles'}`;

  const chip = (target: string, chipState: 'synced' | 'stale' | 'uninstalled', label: string) => `
    <button type="button" class="help-status-chip" data-help-jump="${target}">
      <span class="stat-dot is-${chipState}" aria-hidden="true"></span>${escapeHtml(label)}</button>`;
  const statusStrip = `
    <nav class="help-status" aria-label="Connection status">
      ${chip('federal-register', syncOn ? 'synced' : 'stale', syncOn ? 'Federal Register · On' : 'Federal Register · Sync off')}
      ${chip('ecfr', 'synced', `CFR Library · ${titlesWord}`)}
      ${chip('dol', dol.configured ? 'synced' : 'uninstalled', `DOL enforcement · ${dol.configured ? 'On' : 'Off'}`)}
      ${chip('local-ai', aiStatusState, `Local AI · ${aiOn ? 'Connected' : (aiReachable ? 'No models' : 'Offline')}`)}
    </nav>`;

  const optionalCards: HelpCardSpec[] = [
    {
      id: 'dol',
      logo: HELP_LOGOS.dol,
      provider: 'U.S. Department of Labor · Free key',
      title: 'OSHA Enforcement Data',
      pill: dol.configured ? statPill('synced', `On (${dol.masked || 'key saved'})`) : statPill('uninstalled', 'Off'),
      body: `
        <p><strong>What this key allows:</strong> Unlocks the <em>Enforcement &amp; Penalties</em> tab in <a href="#/news?cat=enforcement">News</a> and adds workplace inspection citations to the regulation timeline inside Title 29 sections.</p>
        <p>You’ll see cited companies, city/state locations, violation severity (Willful, Repeat, Serious), cited 29 CFR standards, and current penalty totals directly from <code>apiprod.dol.gov/v4</code>.</p>`,
      actions: `
        <button type="button" class="btn btn-accent" data-open-env="dol_api_key">${icon('key')} ${dol.configured ? 'Update DOL key' : 'Add DOL key'}</button>
        <a class="btn" href="https://dataportal.dol.gov/registration" target="_blank" rel="noopener">${icon('external')} Get a free DOL key</a>`,
    },
  ];

  const includedCards: HelpCardSpec[] = [
    {
      id: 'local-ai',
      logo: HELP_LOGOS.local_ai,
      provider: 'Ollama / Local server · Local only (no key needed)',
      title: 'Local AI Research Assistant',
      pill: statPill(aiStatusState, aiStatusText),
      body: `
        <p><strong>How it works:</strong> Powers the <em>Ask AI</em> side panel using local models on your machine or private LAN (such as Ollama at <code>${escapeHtml(localUrl)}</code>, LM Studio, or <code>llama.cpp</code> / MLX).</p>
        <p>This release runs Ask AI only against a model on your own computer or private LAN. No question, excerpt, or answer leaves this machine, and cloud endpoints are blocked. A future release will add OpenRouter so you can choose a cloud model; it will be opt-in, with a clear notice before the first request, and local models stay the default.</p>
        <p class="help-fineprint"><strong>Recommended models:</strong> 4B+ tool-capable models (for example <code>gemma4:e4b-it-qat</code> or <code>qwen2.5:7b</code>) are the sweet spot; 1–3B models automatically use Auto-search and shorter answers.</p>
        ${aiOn
          ? `<p class="help-fineprint">Ready at <code>${escapeHtml(localUrl)}</code> with ${plural(state.chatConfig.models.length, 'model')} available.</p>`
          : (state.chatConfig.error ? `<p class="help-fineprint">${escapeHtml(state.chatConfig.error)}${state.chatConfig.hint ? ' ' + escapeHtml(state.chatConfig.hint) : ''}</p>` : '')}`,
      actions: `
        <button type="button" class="btn btn-accent" data-open-env="local_ai_url">${icon('key')} ${aiOn ? 'Change endpoint' : 'Set up local AI'}</button>
        <button type="button" class="btn" data-set-act="ai-refresh">${icon('refresh')} ${aiOn ? 'Refresh models' : 'Check connection'}</button>`,
    },
    {
      id: 'federal-register',
      logo: HELP_LOGOS.fr,
      provider: 'Federal Register · No key needed',
      title: 'OSHA Rulemaking & Official RSS Feeds',
      pill: syncOn ? statPill('synced', `On · ${retDays}d history`) : statPill('stale', 'Sync off'),
      body: `
        <p><strong>What this source allows:</strong> Keeps the <a href="#/news">Newsroom</a> updated on business days with OSHA Final Rules, Proposed Rules, Notices, and Public Inspection filings—automatically, with no key or setup.</p>
        <div class="help-rss-list">${FR_RSS_FEEDS.map(f => `
          <div class="help-rss-row">
            <div class="help-rss-text"><strong>${escapeHtml(f.label)}</strong><span>${escapeHtml(f.desc)}</span></div>
            <div class="help-rss-btns">
              <button type="button" class="btn btn-sm" data-copy-url="${escapeHtml(f.url)}">${icon('copy')} Copy RSS URL</button>
              <a class="btn btn-sm" href="${escapeHtml(f.url)}" target="_blank" rel="noopener">${icon('rss')} Open</a>
            </div>
          </div>`).join('')}
        </div>
        <p class="help-fineprint">The same updates, as official Federal Register feeds for any external RSS reader. FRAMEWORK itself reads the richer JSON API and skips <code>osha.gov/rss</code>, which rejects automated readers.</p>`,
      actions: `
        <button type="button" class="btn" data-open-env="news_sync">${icon('key')} Sync settings</button>
        <a class="btn" href="#/news">${icon('news')} Open Newsroom</a>`,
    },
    {
      id: 'ecfr',
      logo: HELP_LOGOS.ecfr,
      provider: 'eCFR · No key needed',
      title: 'Federal Regulations Library (Titles 1–50)',
      pill: statPill('synced', `On · ${titlesWord} installed`),
      body: `
        <p><strong>What this source allows:</strong> Downloads full Code of Federal Regulations titles, parts, or individual sections directly from <code>ecfr.gov</code> into your local SQLite library for fast offline reading and search.</p>`,
      actions: `
        <a class="btn" href="#/library">${icon('book')} Browse CFR Library</a>`,
    },
  ];

  const cardHtml = (c: HelpCardSpec) => `
    <article class="help-card" id="help-${c.id}">
      <div class="help-logo" aria-hidden="true">${c.logo}</div>
      <div class="help-body">
        <div class="help-card-top">
          <span class="help-provider">${escapeHtml(c.provider)}</span>
          ${c.pill}
        </div>
        <h3 class="help-card-title">${escapeHtml(c.title)}</h3>
        <div class="help-card-copy">${c.body}</div>
        <div class="help-actions">${c.actions}</div>
      </div>
    </article>`;

  dom.view.innerHTML = `
    <div class="help-front">
      <header class="help-head">
        <div>
          <div class="doc-kicker">FRAMEWORK Settings · Help</div>
          <h1 class="doc-title">Connections &amp; API Keys</h1>
          <p class="help-lead">Reading and search work offline out of the box. The optional keys below unlock more—each is saved locally and applies instantly, with no restart.</p>
        </div>
        <div class="help-head-actions">
          <button type="button" class="btn" data-open-env="">${icon('key')} Edit API keys</button>
        </div>
      </header>
      ${statusStrip}
      <section class="help-group" aria-labelledby="help-group-optional">
        <h2 class="help-group-label" id="help-group-optional">Optional keys</h2>
        ${optionalCards.map(cardHtml).join('')}
      </section>
      <section class="help-group" aria-labelledby="help-group-included">
        <h2 class="help-group-label" id="help-group-included">Included · already running</h2>
        ${includedCards.map(cardHtml).join('')}
      </section>
      <footer class="help-footnote">
        <p>Keys are stored in <code>reader/.env</code>, a private plain-text file on your computer—never shared or uploaded. ${env && env.env_exists ? 'Yours exists and is active.' : 'It’s created the first time you save a key here.'}</p>
        <details class="help-env-details">
          <summary>What is a .env file?</summary>
          <p>A <strong>.env</strong> file holds environment settings—API keys and preferences—as plain <code>KEY=value</code> lines. Normally, setting one up means copying example files in a terminal; here, <em>Edit API keys</em> creates and updates <code>reader/.env</code> for you, and changes take effect right away with no restart.</p>
          <button type="button" class="btn btn-sm" data-open-env="">${icon('key')} Open the editor</button>
        </details>
      </footer>
    </div>`;
  if (opts.enter) enterView();
}

on('env:saved', () => {
  if (state.activeRoute === '/help' || state.activeRoute === '/help/') renderHelp(state.navEnvStatus);
});

on('models:updated', () => {
  if (state.activeRoute === '/help' || state.activeRoute === '/help/') renderHelp(state.navEnvStatus);
});
