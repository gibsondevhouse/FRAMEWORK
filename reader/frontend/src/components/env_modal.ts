import { EnvStatusSnapshot, NewsStatusSnapshot, state, StorageSnapshot } from '../state';
import { fetchTitleModels, getJSON } from '../api/client';
import { modelOptionLabel, syncBadgeFor, toolCapableModels } from '../core/models';
import { emit, on } from '../core/events';
import { statPill } from './ui';
import { escapeHtml, icon, reduceMotion, setModalBackgroundInert, showToast, trapFocusKeydown } from '../dom';
import { dom } from '../state_init';
import { isHosted } from '../core/hosted';

// --- .env Editor Modal ---
export const envModalEl = typeof document !== 'undefined' ? (document.getElementById('env-modal') as HTMLElement | null) : null;
export const envModalDialog = envModalEl ? envModalEl.querySelector<HTMLElement>('.modal-dialog') : null;

state.envModalReturnFocus = null;
state.envModalSnapshot = null;

export function envPreviewText(form: HTMLFormElement, snapshot: EnvStatusSnapshot | null | undefined): string {
  const keys = (snapshot && snapshot.keys) || {};
  const dolInput = form.querySelector<HTMLInputElement>('#env-dol-key');
  const dolClear = form.querySelector<HTMLInputElement>('#env-dol-clear');
  const ollamaInput = form.querySelector<HTMLInputElement>('#env-ollama-key');
  const ollamaClear = form.querySelector<HTMLInputElement>('#env-ollama-clear');
  const orInput = form.querySelector<HTMLInputElement>('#env-openrouter-key');
  const orClear = form.querySelector<HTMLInputElement>('#env-openrouter-clear');
  const pplxInput = form.querySelector<HTMLInputElement>('#env-perplexity-key');
  const pplxClear = form.querySelector<HTMLInputElement>('#env-perplexity-clear');
  const pplxEnabled = form.querySelector<HTMLInputElement>('#env-perplexity-enabled');
  const syncInput = form.querySelector<HTMLInputElement>('#env-news-sync');
  const retInput = form.querySelector<HTMLInputElement>('#env-news-retention');

  const maskedOrNew = (
    inp: HTMLInputElement | null,
    clr: HTMLInputElement | null,
    existing: string | undefined,
  ) => (clr && clr.checked ? '' : (inp && inp.value.trim()) ? '••••(new key)' : existing || '');

  const ollamaVal = maskedOrNew(ollamaInput, ollamaClear, keys.OLLAMA_API_KEY?.masked);
  const orVal = maskedOrNew(orInput, orClear, keys.OPENROUTER_API_KEY?.masked);
  const pplxVal = maskedOrNew(pplxInput, pplxClear, keys.PERPLEXITY_API_KEY?.masked);
  const pplxOn = pplxEnabled && pplxEnabled.checked ? '1' : '0';
  const dolVal = maskedOrNew(dolInput, dolClear, keys.DOL_API_KEY?.masked);
  const syncVal = syncInput && syncInput.checked ? '1' : '0';
  const retVal = (retInput && retInput.value.trim()) || '365';

  return [
    `OLLAMA_API_KEY=${ollamaVal}`,
    `OPENROUTER_API_KEY=${orVal}`,
    `PERPLEXITY_ENABLED=${pplxOn}`,
    `PERPLEXITY_API_KEY=${pplxVal}`,
    `DOL_API_KEY=${dolVal}`,
    `NEWS_SYNC=${syncVal}`,
    `NEWS_RETENTION_DAYS=${retVal}`,
  ].join('\n');
}

export function renderEnvModal(env: EnvStatusSnapshot | null | undefined, focusKey = ''): void {
  if (!envModalDialog) return;
  const keys = (env && env.keys) || {};
  const ollama = keys.OLLAMA_API_KEY || {};
  const openrouter = keys.OPENROUTER_API_KEY || {};
  const pplx = keys.PERPLEXITY_API_KEY || {};
  const pplxEnabled = Boolean(keys.PERPLEXITY_ENABLED?.value);
  const dol = keys.DOL_API_KEY || {};
  const newsSync = keys.NEWS_SYNC ? Boolean(keys.NEWS_SYNC.value) : true;
  const retDays = Number((keys.NEWS_RETENTION_DAYS && keys.NEWS_RETENTION_DAYS.value) || 365);

  envModalDialog.innerHTML = `
    <div class="modal-head">
      <div>
        <h2 id="env-modal-title" class="modal-title">Service connections</h2>
        <p class="modal-sub-link"><a href="#/settings/keys" data-env-close>Open full Connections tab</a></p>
      </div>
      <button type="button" class="icon-btn" data-env-close aria-label="Close modal">${icon('close')}</button>
    </div>
    <form id="env-modal-form" class="modal-body" autocomplete="off">
      <p class="modal-intro">Keys save privately on this computer and take effect right away without a restart. Leave an existing key blank to keep it unchanged.</p>

      <div class="env-field">
        <div class="env-field-head">
          <label for="env-ollama-key">Ollama Cloud key</label>
          ${ollama.configured ? statPill('synced', `Saved (${ollama.masked || 'set'})`) : statPill('uninstalled', 'Not set')}
        </div>
        <p class="env-field-help">From <a href="https://ollama.com/settings/keys" target="_blank" rel="noopener noreferrer">ollama.com/settings/keys</a> for hosted open models.</p>
        <div class="env-secret-row">
          <input id="env-ollama-key" name="ollama_api_key" type="password" placeholder="${ollama.configured ? 'Leave blank to keep existing key' : 'Paste your Ollama Cloud key'}" spellcheck="false" autocomplete="off">
          <button type="button" class="btn btn-icon key-hit" data-env-reveal="env-ollama-key" aria-label="Show or hide Ollama Cloud key">${icon('eye')}</button>
        </div>
        ${ollama.configured ? `<label class="env-clear-check"><input type="checkbox" id="env-ollama-clear" name="clear_ollama_api_key"> Remove saved Ollama Cloud key</label>` : ''}
      </div>

      <div class="env-field">
        <div class="env-field-head">
          <label for="env-openrouter-key">OpenRouter key</label>
          ${openrouter.configured ? statPill('synced', `Saved (${openrouter.masked || 'set'})`) : statPill('uninstalled', 'Not set')}
        </div>
        <p class="env-field-help">From <a href="https://openrouter.ai/keys" target="_blank" rel="noopener noreferrer">openrouter.ai/keys</a> for Claude, GPT, and other models through one account.</p>
        <div class="env-secret-row">
          <input id="env-openrouter-key" name="openrouter_api_key" type="password" placeholder="${openrouter.configured ? 'Leave blank to keep existing key' : 'Paste your OpenRouter key'}" spellcheck="false" autocomplete="off">
          <button type="button" class="btn btn-icon key-hit" data-env-reveal="env-openrouter-key" aria-label="Show or hide OpenRouter key">${icon('eye')}</button>
        </div>
        ${openrouter.configured ? `<label class="env-clear-check"><input type="checkbox" id="env-openrouter-clear" name="clear_openrouter_api_key"> Remove saved OpenRouter key</label>` : ''}
      </div>

      <div class="env-field">
        <div class="env-field-head">
          <label for="env-perplexity-key">Perplexity web research key</label>
          ${pplx.configured ? statPill(pplxEnabled ? 'synced' : 'stale', pplxEnabled ? `Active (${pplx.masked || 'set'})` : `Paused (${pplx.masked || 'set'})`) : statPill('uninstalled', 'Not set')}
        </div>
        <p class="env-field-help">Optional public-web lookup from <a href="https://www.perplexity.ai/settings/api" target="_blank" rel="noopener noreferrer">perplexity.ai/settings/api</a> (separate from your library).</p>
        <div class="env-secret-row">
          <input id="env-perplexity-key" name="perplexity_api_key" type="password" placeholder="${pplx.configured ? 'Leave blank to keep existing key' : 'Paste your Perplexity key'}" spellcheck="false" autocomplete="off">
          <button type="button" class="btn btn-icon key-hit" data-env-reveal="env-perplexity-key" aria-label="Show or hide Perplexity key">${icon('eye')}</button>
        </div>
        <label class="env-toggle-row"><input type="checkbox" id="env-perplexity-enabled" name="perplexity_enabled"${pplxEnabled ? ' checked' : ''}> <span>Allow external web lookups</span></label>
        ${pplx.configured ? `<label class="env-clear-check"><input type="checkbox" id="env-perplexity-clear" name="clear_perplexity_api_key"> Remove saved Perplexity key</label>` : ''}
      </div>

      <div class="env-field">
        <div class="env-field-head">
          <label for="env-dol-key">Department of Labor key</label>
          ${dol.configured ? statPill('synced', `Saved (${dol.masked || 'set'})`) : statPill('uninstalled', 'Not set')}
        </div>
        <p class="env-field-help">Free registration key from <a href="https://dataportal.dol.gov/registration" target="_blank" rel="noopener noreferrer">dataportal.dol.gov/registration</a> for workplace inspections and penalties.</p>
        <div class="env-secret-row">
          <input id="env-dol-key" name="dol_api_key" type="password" placeholder="${dol.configured ? 'Leave blank to keep existing key' : 'Paste your Department of Labor key'}" spellcheck="false" autocomplete="off">
          <button type="button" class="btn btn-icon key-hit" data-env-reveal="env-dol-key" aria-label="Show or hide Department of Labor key">${icon('eye')}</button>
        </div>
        ${dol.configured ? `<label class="env-clear-check"><input type="checkbox" id="env-dol-clear" name="clear_dol_api_key"> Remove saved Department of Labor key</label>` : ''}
      </div>

      <details class="env-advanced"${focusKey === 'news_sync' ? ' open' : ''}>
        <summary>Newsroom update options</summary>
        <div class="env-advanced-body">
          <div class="env-field-row">
            <label class="env-toggle-row"><input type="checkbox" id="env-news-sync" name="news_sync"${newsSync ? ' checked' : ''}> <span>Update Newsroom automatically</span></label>
            <div class="env-days-field">
              <label for="env-news-retention">Keep articles (days)</label>
              <input id="env-news-retention" name="news_retention_days" type="number" min="1" max="3650" value="${Number(retDays)}">
            </div>
          </div>
        </div>
      </details>

      <p class="modal-error" id="env-modal-error" hidden></p>

      <div class="modal-foot">
        <button type="button" class="btn" data-env-close>Cancel</button>
        <button type="submit" class="btn btn-accent" id="env-modal-save">${icon('check')} Save</button>
      </div>
    </form>`;

  const form = document.getElementById('env-modal-form') as HTMLFormElement | null;
  const preview = document.getElementById('env-preview');
  if (!form) return;
  const syncPreview = () => { if (preview) preview.textContent = envPreviewText(form, state.envModalSnapshot); };
  syncPreview();
  form.addEventListener('input', syncPreview);
  form.addEventListener('change', syncPreview);
  form.addEventListener('submit', submitEnvModal);

  requestAnimationFrame(() => {
    const targetId = focusKey === 'ollama_api_key' ? 'env-ollama-key'
      : focusKey === 'openrouter_api_key' ? 'env-openrouter-key'
      : focusKey === 'perplexity_api_key' ? 'env-perplexity-key'
      : focusKey === 'dol_api_key' ? 'env-dol-key'
      : focusKey === 'news_sync' ? 'env-news-sync'
      : 'env-ollama-key';
    (document.getElementById(targetId) || envModalDialog.querySelector<HTMLElement>('input, button'))?.focus();
  });
}

export async function openEnvModal(focusKey = ''): Promise<void> {
  if (isHosted()) {
    showToast('Hosted mode reads configuration from the deployment environment.');
    return;
  }
  if (!envModalEl || !envModalDialog) return;
  state.envModalReturnFocus = document.activeElement;
  envModalDialog.innerHTML = `<div class="modal-head"><h2 id="env-modal-title" class="modal-title">Service connections</h2>
    <button type="button" class="icon-btn" data-env-close aria-label="Close modal">${icon('close')}</button></div>
    <div class="modal-body"><div class="loading">Loading current configuration…</div></div>`;
  envModalEl.hidden = false;
  setModalBackgroundInert(true);
  try {
    state.envModalSnapshot = await getJSON<EnvStatusSnapshot>('/api/settings/env');
    state.navEnvStatus = state.envModalSnapshot;
    renderEnvModal(state.envModalSnapshot, focusKey);
  } catch {
    state.envModalSnapshot = { env_exists: false, env_file: 'reader/.env', keys: {} };
    renderEnvModal(state.envModalSnapshot, focusKey);
  }
}

export function closeEnvModal(restoreFocus = true): void {
  if (!envModalEl || envModalEl.hidden) return;
  envModalEl.hidden = true;
  setModalBackgroundInert(false);
  if (restoreFocus && state.envModalReturnFocus && document.contains(state.envModalReturnFocus)) {
    (state.envModalReturnFocus as HTMLElement).focus?.();
  }
  state.envModalReturnFocus = null;
}

function syncModelBadge(): void {
  syncBadgeFor(dom.modelSelect, document.getElementById('model-source-badge'));
}

export async function refreshModelsConfig(): Promise<void> {
  try {
    const cfg = await fetchTitleModels(state.currentTitle);
    if (!cfg) return;
    state.chatConfig = cfg;
    if (cfg.controller) state.assistantSettings = cfg.controller;
    const modelSelect = dom.modelSelect;
    const models = toolCapableModels(state.chatConfig.models);
    if (state.chatConfig.configured && models.length > 0) {
      modelSelect.innerHTML = models.map(m => `
        <option value="${escapeHtml(m.id)}" data-provider="${escapeHtml(m.provider || '')}" data-source="${escapeHtml(m.key_source || 'platform')}" ${m.id === state.chatConfig.default ? 'selected' : ''}>
          ${escapeHtml(modelOptionLabel(m))}
        </option>
      `).join('');
      modelSelect.hidden = false;
      syncModelBadge();
    } else {
      modelSelect.innerHTML = '';
      modelSelect.hidden = true;
      syncModelBadge();
    }
    emit('models:updated');
  } catch { /* keep existing chatConfig */ }
}

export async function submitEnvModal(e: SubmitEvent): Promise<void> {
  e.preventDefault();
  const form = e.currentTarget as HTMLFormElement;
  const saveBtn = document.getElementById('env-modal-save') as HTMLButtonElement | null;
  const errEl = document.getElementById('env-modal-error');
  if (errEl) { errEl.hidden = true; errEl.textContent = ''; }
  if (saveBtn) saveBtn.disabled = true;

  const val = (name: string) => (form.elements.namedItem(name) as HTMLInputElement | null);
  const payload = {
    dol_api_key: val('dol_api_key')?.value ?? null,
    clear_dol_api_key: Boolean(val('clear_dol_api_key')?.checked),
    ollama_api_key: val('ollama_api_key')?.value ?? null,
    clear_ollama_api_key: Boolean(val('clear_ollama_api_key')?.checked),
    openrouter_api_key: val('openrouter_api_key')?.value ?? null,
    clear_openrouter_api_key: Boolean(val('clear_openrouter_api_key')?.checked),
    perplexity_api_key: val('perplexity_api_key')?.value ?? null,
    clear_perplexity_api_key: Boolean(val('clear_perplexity_api_key')?.checked),
    perplexity_enabled: Boolean(val('perplexity_enabled')?.checked),
    news_sync: Boolean(val('news_sync')?.checked),
    news_retention_days: val('news_retention_days') ? Number(val('news_retention_days')!.value) || 365 : 365,
  };

  try {
    const res = await getJSON<{ status: EnvStatusSnapshot; news_sync_queued?: string[] }>('/api/settings/env', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const sentNewProviderKey = Boolean(
      (payload.ollama_api_key && payload.ollama_api_key.trim())
      || (payload.openrouter_api_key && payload.openrouter_api_key.trim())
      || (payload.perplexity_api_key && payload.perplexity_api_key.trim()),
    );
    if (sentNewProviderKey && !('OLLAMA_API_KEY' in (res.status?.keys || {}))) {
      if (errEl) {
        errEl.textContent = 'Key was not saved because the running server is still on older backend code. Restart FRAMEWORK once and save again.';
        errEl.hidden = false;
      }
      if (saveBtn) saveBtn.disabled = false;
      return;
    }
    state.navEnvStatus = res.status;
    state.envModalSnapshot = res.status;
    const [newsSt] = await Promise.all([
      getJSON<NewsStatusSnapshot>('/api/news/status').catch(() => null),
      refreshModelsConfig(),
    ]);
    if (newsSt) state.navNewsStatus = newsSt;
    closeEnvModal(true);
    const queued = (res.news_sync_queued || []).length > 0;
    showToast(queued ? 'Saved to reader/.env — Syncing DOL enforcement data…' : 'Saved to reader/.env — active immediately');
    emit('env:saved');
  } catch (err) {
    if (errEl) { errEl.textContent = (err instanceof Error ? err.message : '') || 'Could not save reader/.env'; errEl.hidden = false; }
    if (saveBtn) saveBtn.disabled = false;
  }
}

if (envModalEl) {
  envModalEl.addEventListener('click', (e) => {
    const t = e.target as Element | null;
    if (t === envModalEl || t?.closest('[data-env-close]')) {
      closeEnvModal(true);
      return;
    }
    const rev = t?.closest<HTMLElement>('[data-env-reveal]');
    if (rev?.dataset.envReveal) {
      const inp = document.getElementById(rev.dataset.envReveal) as HTMLInputElement | null;
      if (inp) {
        const show = inp.type === 'password';
        inp.type = show ? 'text' : 'password';
        rev.innerHTML = icon(show ? 'eyeOff' : 'eye');
      }
    }
  });
}

if (typeof document !== 'undefined') document.addEventListener('keydown', (e) => {
  if (!envModalEl || envModalEl.hidden) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    closeEnvModal(true);
    return;
  }
  trapFocusKeydown(envModalDialog, e);
});

if (typeof document !== 'undefined') document.addEventListener('click', (e) => {
  const t = e.target as Element | null;
  const trigger = t?.closest<HTMLElement>('[data-open-env]');
  if (trigger) {
    e.preventDefault();
    openEnvModal(trigger.dataset.openEnv || '');
    return;
  }
  const copyBtn = t?.closest<HTMLElement>('[data-copy-url]');
  if (copyBtn?.dataset.copyUrl) {
    const url = copyBtn.dataset.copyUrl;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(() => showToast('RSS feed URL copied')).catch(() => showToast(url, 5000));
    } else {
      showToast(url, 5000);
    }
    return;
  }
  const jump = t?.closest<HTMLElement>('[data-help-jump]');
  if (jump?.dataset.helpJump) {
    const el = document.getElementById('help-' + jump.dataset.helpJump);
    if (el) el.scrollIntoView({ behavior: reduceMotion.matches ? 'auto' : 'smooth', block: 'start' });
  }
});

export async function loadStorage(): Promise<void> {
  try { state.navStorage = await getJSON<StorageSnapshot>('/api/library/storage'); } catch { state.navStorage = { titles: [], legacy_bytes: 0, temp_files: 0, temp_bytes: 0, total_bytes: 0 }; }
  emit('env:saved');
}

on('titles:refreshed', ({ hadNone, list }) => {
  if (hadNone && list.length) refreshModelsConfig();
});
