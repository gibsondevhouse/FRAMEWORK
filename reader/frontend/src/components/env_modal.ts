import { ChatModelOption, EnvStatusSnapshot, NewsStatusSnapshot, state, StorageSnapshot } from '../state';
import { fetchAiModels, getJSON, testAiConnection } from '../api/client';
import { otherFrameworkInstalled } from '../core/search_frameworks';
import { emit, on } from '../core/events';
import { statPill } from './ui';
import { escapeHtml, icon, lsGet, lsSet, plural, reduceMotion, setModalBackgroundInert, showToast, trapFocusKeydown } from '../dom';
import { dom } from '../state_init';

export const LOCAL_AI_MODEL_LS_KEY = 'localAiModel';

export function formatModelOptionLabel(m: ChatModelOption): string {
  const parts: string[] = [];
  if (m.parameter_size) parts.push(m.parameter_size);
  const ctx = m.context_length ?? m.profile?.num_ctx;
  if (ctx) parts.push(ctx >= 1024 ? `${Math.round(ctx / 1024)}k` : `${ctx}`);
  if (m.supports_tools === true) parts.push('tools');
  else if (m.supports_tools === false) parts.push('auto-search');
  return parts.length ? `${m.id} (${parts.join(' · ')})` : (m.name || m.id);
}

// --- .env Editor Modal ---
export const envModalEl = typeof document !== 'undefined' ? (document.getElementById('env-modal') as HTMLElement | null) : null;
export const envModalDialog = envModalEl ? envModalEl.querySelector<HTMLElement>('.modal-dialog') : null;

state.envModalReturnFocus = null;
state.envModalSnapshot = null;

export function envPreviewText(form: HTMLFormElement, snapshot: EnvStatusSnapshot | null | undefined): string {
  const keys = (snapshot && snapshot.keys) || {};
  const dolInput = form.querySelector<HTMLInputElement>('#env-dol-key');
  const dolClear = form.querySelector<HTMLInputElement>('#env-dol-clear');
  const localUrlInput = form.querySelector<HTMLInputElement>('#env-local-ai-url');
  const localProvSelect = form.querySelector<HTMLSelectElement>('#env-local-ai-provider');
  const localModelInput = form.querySelector<HTMLInputElement>('#env-local-ai-model');
  const localKeyInput = form.querySelector<HTMLInputElement>('#env-local-ai-key');
  const localKeyClear = form.querySelector<HTMLInputElement>('#env-local-ai-clear');
  const syncInput = form.querySelector<HTMLInputElement>('#env-news-sync');
  const retInput = form.querySelector<HTMLInputElement>('#env-news-retention');

  const dolVal = dolClear && dolClear.checked ? ''
    : (dolInput && dolInput.value.trim()) ? '••••(new key)'
    : (keys.DOL_API_KEY && keys.DOL_API_KEY.masked) || '';
  const localUrlVal = (localUrlInput && localUrlInput.value.trim()) || 'http://127.0.0.1:11434';
  const localProvVal = (localProvSelect && localProvSelect.value) || 'auto';
  const localModelVal = (localModelInput && localModelInput.value.trim()) || '';
  const localKeyVal = localKeyClear && localKeyClear.checked ? ''
    : (localKeyInput && localKeyInput.value.trim()) ? '••••(new key)'
    : (keys.LOCAL_AI_API_KEY && keys.LOCAL_AI_API_KEY.masked) || '';
  const syncVal = syncInput && syncInput.checked ? '1' : '0';
  const retVal = (retInput && retInput.value.trim()) || '365';

  const lines = [
    `LOCAL_AI_URL=${localUrlVal}`,
    `LOCAL_AI_PROVIDER=${localProvVal}`,
    `LOCAL_AI_MODEL=${localModelVal}`,
  ];
  if (localKeyVal) lines.push(`LOCAL_AI_API_KEY=${localKeyVal}`);
  lines.push(
    `DOL_API_KEY=${dolVal}`,
    `NEWS_SYNC=${syncVal}`,
    `NEWS_RETENTION_DAYS=${retVal}`,
  );
  return lines.join('\n');
}

export function renderEnvModal(env: EnvStatusSnapshot | null | undefined, focusKey = ''): void {
  if (!envModalDialog) return;
  const keys = (env && env.keys) || {};
  const dol = keys.DOL_API_KEY || {};
  const localUrl = String((keys.LOCAL_AI_URL && keys.LOCAL_AI_URL.value) || 'http://127.0.0.1:11434');
  const localProv = String((keys.LOCAL_AI_PROVIDER && keys.LOCAL_AI_PROVIDER.value) || 'auto');
  const localModel = String((keys.LOCAL_AI_MODEL && keys.LOCAL_AI_MODEL.value) || '');
  const localKey = keys.LOCAL_AI_API_KEY || {};
  const newsSync = keys.NEWS_SYNC ? Boolean(keys.NEWS_SYNC.value) : true;
  const retDays = Number((keys.NEWS_RETENTION_DAYS && keys.NEWS_RETENTION_DAYS.value) || 365);
  const provLabel = state.chatConfig.provider === 'openai' ? 'Local server' : 'Ollama';
  const aiPillHtml = state.chatConfig.configured
    ? statPill('synced', `Connected (${provLabel})`)
    : statPill(state.chatConfig.reachable ? 'stale' : 'uninstalled', state.chatConfig.reachable ? 'No models' : 'Offline');

  if (focusKey.startsWith('local_ai')) {
    const models = state.chatConfig.models || [];
    const hasSavedInList = !localModel || models.some(m => m.id === localModel);
    const selectOptionsHtml = [
      `<option value=""${localModel === '' ? ' selected' : ''}>Auto (recommended)</option>`,
      ...(!hasSavedInList ? [`<option value="${escapeHtml(localModel)}" selected>${escapeHtml(localModel)}</option>`] : []),
      ...models.map(m => `<option value="${escapeHtml(m.id)}"${localModel === m.id ? ' selected' : ''}>${escapeHtml(formatModelOptionLabel(m))}</option>`),
    ].join('');

    envModalDialog.innerHTML = `
      <div class="modal-head">
        <div>
          <h2 id="env-modal-title" class="modal-title">Local AI</h2>
        </div>
        <button type="button" class="icon-btn" data-env-close aria-label="Close modal">${icon('close')}</button>
      </div>
      <form id="env-modal-form" class="modal-body" data-env-scope="ai" autocomplete="off">
        <p class="modal-intro">Ask AI runs on this computer. Nothing is sent to a cloud.</p>

        <div class="env-field">
          <div class="env-field-head">
            <label for="env-local-ai-url">Endpoint</label>
            <span id="env-local-ai-pill">${aiPillHtml}</span>
          </div>
          <div class="env-secret-row">
            <input id="env-local-ai-url" name="local_ai_url" type="url" value="${escapeHtml(localUrl)}" placeholder="http://127.0.0.1:11434" spellcheck="false" autocomplete="off">
            <button type="button" class="btn btn-sm" id="env-local-ai-test" data-env-test>${icon('activity')} Test connection</button>
          </div>
          <p class="env-field-help" id="env-local-ai-status" aria-live="polite" hidden></p>
        </div>

        <div class="env-field">
          <label for="env-local-ai-model">Model</label>
          <select id="env-local-ai-model" name="local_ai_model" class="set-select" style="width:100%;margin:0;height:32px">${selectOptionsHtml}</select>
          <p class="env-field-help">4B+ tool-capable models are the sweet spot; 1–3B models use Auto-search and shorter answers.</p>
        </div>

        <details class="env-advanced"${focusKey === 'local_ai_api_key' ? ' open' : ''}>
          <summary>Connection type and token</summary>
          <div class="env-advanced-body">
            <div class="env-field">
              <label for="env-local-ai-provider">Connection type <code>LOCAL_AI_PROVIDER</code></label>
              <select id="env-local-ai-provider" name="local_ai_provider" class="set-select" style="width:100%;margin:0;height:32px">
                <option value="auto"${localProv === 'auto' ? ' selected' : ''}>Auto-detect (Ollama or /v1)</option>
                <option value="ollama"${localProv === 'ollama' ? ' selected' : ''}>Ollama</option>
                <option value="openai"${localProv === 'openai' ? ' selected' : ''}>OpenAI-compatible (/v1)</option>
              </select>
            </div>
            <div class="env-field">
              <div class="env-field-head">
                <label for="env-local-ai-key">Token <code>LOCAL_AI_API_KEY</code></label>
                ${localKey.configured ? statPill('synced', `Saved (${localKey.masked || 'set'})`) : statPill('uninstalled', 'Not set')}
              </div>
              <div class="env-secret-row">
                <input id="env-local-ai-key" name="local_ai_api_key" type="password" placeholder="${localKey.configured ? 'Leave blank to keep existing token' : 'Optional bearer token for protected local servers'}" spellcheck="false" autocomplete="off">
                <button type="button" class="btn btn-sm" data-env-reveal="env-local-ai-key" aria-label="Show or hide Local AI token">${icon('eye')}</button>
              </div>
              ${localKey.configured ? `<label class="env-clear-check"><input type="checkbox" id="env-local-ai-clear" name="clear_local_ai_api_key"> Remove saved token</label>` : ''}
            </div>
          </div>
        </details>

        <p class="modal-error" id="env-modal-error" role="alert" hidden></p>

        <div class="modal-foot">
          <button type="button" class="btn" data-env-close>Cancel</button>
          <button type="button" class="btn" data-env-all-settings>All settings</button>
          <button type="submit" class="btn btn-accent" id="env-modal-save">${icon('check')} Save</button>
        </div>
      </form>`;

    const aiForm = document.getElementById('env-modal-form') as HTMLFormElement | null;
    if (aiForm) aiForm.addEventListener('submit', submitEnvModal);
    requestAnimationFrame(() => {
      const targetId = focusKey === 'local_ai_model' ? 'env-local-ai-model'
        : focusKey === 'local_ai_api_key' ? 'env-local-ai-key'
        : 'env-local-ai-url';
      (document.getElementById(targetId) || envModalDialog.querySelector<HTMLElement>('input, select, button'))?.focus();
    });
    return;
  }

  const modelOptionsHtml = state.chatConfig.models
    .map(m => `<option value="${escapeHtml(m.id)}"></option>`)
    .join('');

  envModalDialog.innerHTML = `
    <div class="modal-head">
      <div>
        <div class="doc-kicker">${env && env.env_exists ? 'Update local settings' : 'Create reader/.env'}</div>
        <h2 id="env-modal-title" class="modal-title">Configure Local AI &amp; Sync Settings</h2>
      </div>
      <button type="button" class="icon-btn" data-env-close aria-label="Close modal">${icon('close')}</button>
    </div>
    <form id="env-modal-form" class="modal-body" autocomplete="off">
      <p class="modal-intro">Settings are saved privately to <code>reader/.env</code> on your computer and take effect immediately—no restart needed. Leave an existing key blank to keep it unchanged.</p>

      <div class="env-field">
        <div class="env-field-head">
          <label for="env-local-ai-url">Local AI Endpoint <code>LOCAL_AI_URL</code></label>
          <span id="env-local-ai-pill">${aiPillHtml}</span>
        </div>
        <p class="env-field-help">Loopback or private LAN URL for Ollama (<code>http://127.0.0.1:11434</code>), LM Studio (<code>:1234/v1</code>), or <code>llama.cpp</code> / MLX (<code>:8080/v1</code>). This release runs Ask AI only against a model on your own computer or private LAN; cloud endpoints are blocked (future releases will add opt-in OpenRouter).</p>
        <div class="env-secret-row">
          <input id="env-local-ai-url" name="local_ai_url" type="url" value="${escapeHtml(localUrl)}" placeholder="http://127.0.0.1:11434" spellcheck="false" autocomplete="off">
          <button type="button" class="btn btn-sm" id="env-local-ai-test" data-env-test>${icon('activity')} Test connection</button>
        </div>
        <p class="env-field-help" id="env-local-ai-status" aria-live="polite" hidden></p>
      </div>

      <div class="env-field-row">
        <div class="env-field" style="flex:1 1 200px;min-width:0">
          <label for="env-local-ai-provider">Runtime Protocol <code>LOCAL_AI_PROVIDER</code></label>
          <select id="env-local-ai-provider" name="local_ai_provider" class="set-select" style="width:100%;margin:0;height:32px">
            <option value="auto"${localProv === 'auto' ? ' selected' : ''}>Auto-detect (Ollama or /v1)</option>
            <option value="ollama"${localProv === 'ollama' ? ' selected' : ''}>Ollama native</option>
            <option value="openai"${localProv === 'openai' ? ' selected' : ''}>OpenAI-compatible (/v1)</option>
          </select>
        </div>
        <div class="env-field" style="flex:1 1 200px;min-width:0">
          <label for="env-local-ai-model">Preferred Model <code>LOCAL_AI_MODEL</code></label>
          <input id="env-local-ai-model" name="local_ai_model" type="text" list="env-local-ai-models" value="${escapeHtml(localModel)}" placeholder="Auto (first tool-capable)" spellcheck="false">
          <datalist id="env-local-ai-models">${modelOptionsHtml}</datalist>
          <p class="env-field-help">4B+ tool-capable models are the sweet spot; 1–3B models use Auto-search and shorter answers.</p>
        </div>
      </div>

      <div class="env-field">
        <div class="env-field-head">
          <label for="env-dol-key">DOL API Key <code>DOL_API_KEY</code></label>
          ${dol.configured ? statPill('synced', `Saved (${dol.masked || 'set'})`) : statPill('uninstalled', 'Not set')}
        </div>
        <p class="env-field-help">Free key from <a href="https://dataportal.dol.gov/registration" target="_blank" rel="noopener">dataportal.dol.gov/registration</a> for OSHA inspections and penalties.</p>
        <div class="env-secret-row">
          <input id="env-dol-key" name="dol_api_key" type="password" placeholder="${dol.configured ? 'Leave blank to keep existing key, or paste new key' : 'Paste your DOL X-API-KEY'}" spellcheck="false" autocomplete="off">
          <button type="button" class="btn btn-sm" data-env-reveal="env-dol-key" aria-label="Show or hide DOL key">${icon('eye')}</button>
        </div>
        ${dol.configured ? `<label class="env-clear-check"><input type="checkbox" id="env-dol-clear" name="clear_dol_api_key"> Remove saved DOL key</label>` : ''}
      </div>

      <details class="env-advanced"${focusKey === 'news_sync' || focusKey === 'local_ai_api_key' ? ' open' : ''}>
        <summary>Advanced options (Local AI bearer token &amp; News sync)</summary>
        <div class="env-advanced-body">
          <div class="env-field">
            <div class="env-field-head">
              <label for="env-local-ai-key">Optional Local AI Token <code>LOCAL_AI_API_KEY</code></label>
              ${localKey.configured ? statPill('synced', `Saved (${localKey.masked || 'set'})`) : statPill('uninstalled', 'Not set')}
            </div>
            <div class="env-secret-row">
              <input id="env-local-ai-key" name="local_ai_api_key" type="password" placeholder="${localKey.configured ? 'Leave blank to keep existing token' : 'Optional bearer token for protected local servers'}" spellcheck="false" autocomplete="off">
              <button type="button" class="btn btn-sm" data-env-reveal="env-local-ai-key" aria-label="Show or hide Local AI token">${icon('eye')}</button>
            </div>
            ${localKey.configured ? `<label class="env-clear-check"><input type="checkbox" id="env-local-ai-clear" name="clear_local_ai_api_key"> Remove saved Local AI token</label>` : ''}
          </div>
          <div class="env-field-row">
            <label class="env-toggle-row"><input type="checkbox" id="env-news-sync" name="news_sync"${newsSync ? ' checked' : ''}> <span>Enable background news sync (<code>NEWS_SYNC</code>)</span></label>
            <div class="env-days-field">
              <label for="env-news-retention">Retention (days)</label>
              <input id="env-news-retention" name="news_retention_days" type="number" min="1" max="3650" value="${Number(retDays)}">
            </div>
          </div>
        </div>
      </details>

      <div class="env-preview-wrap">
        <span class="env-preview-label">Preview of <code>reader/.env</code></span>
        <pre class="env-preview" id="env-preview"></pre>
      </div>

      <p class="modal-error" id="env-modal-error" role="alert" hidden></p>

      <div class="modal-foot">
        <button type="button" class="btn" data-env-close>Cancel</button>
        <button type="submit" class="btn btn-accent" id="env-modal-save">${icon('check')} Save to reader/.env</button>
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
    const targetId = focusKey === 'dol_api_key' ? 'env-dol-key'
      : (focusKey === 'local_ai_url' || focusKey === 'local_ai_model') ? 'env-local-ai-url'
      : focusKey === 'local_ai_api_key' ? 'env-local-ai-key'
      : focusKey === 'news_sync' ? 'env-news-sync'
      : 'env-local-ai-url';
    (document.getElementById(targetId) || envModalDialog.querySelector<HTMLElement>('input, button'))?.focus();
  });
}

export async function openEnvModal(focusKey = ''): Promise<void> {
  if (!envModalEl || !envModalDialog) return;
  state.envModalReturnFocus = document.activeElement;
  envModalDialog.innerHTML = `<div class="modal-head"><h2 id="env-modal-title" class="modal-title">Configure reader/.env</h2>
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

export async function refreshModelsConfig(force = false): Promise<void> {
  if (state.noTitles && !otherFrameworkInstalled(state.installedFrameworks)) return;
  try {
    const prevSelected = dom.modelSelect?.value || lsGet(LOCAL_AI_MODEL_LS_KEY);
    const cfg = await fetchAiModels(force);
    if (!cfg) return;
    state.chatConfig = cfg;
    const modelSelect = dom.modelSelect;
    if (state.chatConfig.configured && state.chatConfig.models.length > 0) {
      const selected = (prevSelected && state.chatConfig.models.some(m => m.id === prevSelected))
        ? prevSelected
        : state.chatConfig.default;
      if (selected) lsSet(LOCAL_AI_MODEL_LS_KEY, selected);
      modelSelect.innerHTML = state.chatConfig.models.map(m => `
        <option value="${escapeHtml(m.id)}" ${m.id === selected ? 'selected' : ''}>
          ${escapeHtml(formatModelOptionLabel(m))}
        </option>
      `).join('');
      const selectedMeta = state.chatConfig.models.find(m => m.id === selected) || state.chatConfig.models[0];
      if (selectedMeta) {
        const cap = selectedMeta.supports_tools === false ? 'Auto-search' : 'Tool-capable';
        const think = selectedMeta.supports_thinking ? ' · Thinking' : '';
        modelSelect.title = `${formatModelOptionLabel(selectedMeta)} · ${cap}${think}`;
      }
      modelSelect.hidden = false;
    } else {
      modelSelect.innerHTML = '';
      modelSelect.title = 'Local AI model';
      modelSelect.hidden = true;
    }
    emit('models:updated');
  } catch { /* keep existing chatConfig */ }
}

export async function submitEnvModal(e: SubmitEvent): Promise<void> {
  e.preventDefault();
  const form = e.currentTarget as HTMLFormElement;
  const isAiOnly = form.dataset.envScope === 'ai';
  const saveBtn = document.getElementById('env-modal-save') as HTMLButtonElement | null;
  const errEl = document.getElementById('env-modal-error');
  if (errEl) { errEl.hidden = true; errEl.textContent = ''; }
  if (saveBtn) saveBtn.disabled = true;

  const val = (name: string) => (form.elements.namedItem(name) as HTMLInputElement | null);
  let payload: Record<string, unknown>;
  if (isAiOnly) {
    payload = {
      local_ai_url: val('local_ai_url')?.value ?? null,
      local_ai_model: val('local_ai_model')?.value ?? '',
    };
    const provEl = form.elements.namedItem('local_ai_provider') as HTMLSelectElement | null;
    if (provEl) payload.local_ai_provider = provEl.value;
    const keyEl = val('local_ai_api_key');
    if (keyEl && keyEl.value.trim()) payload.local_ai_api_key = keyEl.value;
    const clearEl = val('clear_local_ai_api_key');
    if (clearEl?.checked) payload.clear_local_ai_api_key = true;
  } else {
    payload = {
      local_ai_url: val('local_ai_url')?.value ?? null,
      local_ai_provider: val('local_ai_provider')?.value ?? null,
      local_ai_model: val('local_ai_model')?.value ?? null,
      local_ai_api_key: val('local_ai_api_key')?.value ?? null,
      clear_local_ai_api_key: Boolean(val('clear_local_ai_api_key')?.checked),
      dol_api_key: val('dol_api_key')?.value ?? null,
      clear_dol_api_key: Boolean(val('clear_dol_api_key')?.checked),
      news_sync: Boolean(val('news_sync')?.checked),
      news_retention_days: val('news_retention_days') ? Number(val('news_retention_days')!.value) || 365 : 365,
    };
  }

  try {
    const res = await getJSON<{ status: EnvStatusSnapshot; news_sync_queued?: string[] }>('/api/settings/env', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    state.navEnvStatus = res.status;
    state.envModalSnapshot = res.status;
    if (isAiOnly) {
      await refreshModelsConfig();
      closeEnvModal(true);
      showToast('Saved. Local AI settings updated.');
      emit('env:saved');
      return;
    }
    const [newsSt] = await Promise.all([
      getJSON<NewsStatusSnapshot>('/api/news/status').catch(() => null),
      refreshModelsConfig(),
    ]);
    if (newsSt) state.navNewsStatus = newsSt;
    closeEnvModal(true);
    const queued = (res.news_sync_queued || []).length > 0;
    showToast(queued ? 'Saved to reader/.env · Syncing DOL enforcement data…' : 'Saved to reader/.env — active immediately');
    emit('env:saved');
  } catch (err) {
    if (errEl) { errEl.textContent = (err instanceof Error ? err.message : '') || (isAiOnly ? 'Could not save Local AI settings' : 'Could not save reader/.env'); errEl.hidden = false; }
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
    const testBtn = t?.closest<HTMLButtonElement>('[data-env-test]');
    if (testBtn) {
      void runEnvAiTest(testBtn);
      return;
    }
    if (t?.closest('[data-env-all-settings]')) {
      renderEnvModal(state.envModalSnapshot, '');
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

async function runEnvAiTest(btn: HTMLButtonElement): Promise<void> {
  const urlInput = document.getElementById('env-local-ai-url') as HTMLInputElement | null;
  const provSelect = document.getElementById('env-local-ai-provider') as HTMLSelectElement | null;
  const pillWrap = document.getElementById('env-local-ai-pill');
  const statusEl = document.getElementById('env-local-ai-status');
  const datalist = document.getElementById('env-local-ai-models');
  const modelSelect = document.querySelector<HTMLSelectElement>('select#env-local-ai-model');

  btn.disabled = true;
  btn.textContent = 'Testing…';
  if (pillWrap) pillWrap.innerHTML = statPill('busy', 'Testing…');
  if (statusEl) {
    statusEl.hidden = false;
    statusEl.style.color = '';
    statusEl.textContent = 'Probing local AI endpoint…';
  }

  try {
    const res = await testAiConnection({
      url: urlInput?.value.trim() || undefined,
      provider: provSelect?.value || undefined,
    });
    const provLabel = res.provider === 'openai' ? 'Local server' : 'Ollama';
    if (res.configured && res.models.length) {
      if (pillWrap) pillWrap.innerHTML = statPill('synced', `Connected (${provLabel})`);
      if (datalist) {
        datalist.innerHTML = res.models.map(m => `<option value="${escapeHtml(m.id)}"></option>`).join('');
      }
      if (modelSelect) {
        const curVal = modelSelect.value;
        const keepCur = curVal !== '' && res.models.some(m => m.id === curVal);
        const selVal = keepCur ? curVal : '';
        modelSelect.innerHTML = [
          `<option value=""${selVal === '' ? ' selected' : ''}>Auto (recommended)</option>`,
          ...res.models.map(m => `<option value="${escapeHtml(m.id)}"${selVal === m.id ? ' selected' : ''}>${escapeHtml(formatModelOptionLabel(m))}</option>`),
        ].join('');
      }
      if (statusEl) {
        const sample = res.models.slice(0, 3).map(m => m.name).join(', ');
        const more = res.models.length > 3 ? `, +${res.models.length - 3} more` : '';
        statusEl.style.color = 'var(--ok)';
        statusEl.textContent = `Connected via ${provLabel} · ${plural(res.models.length, 'model')} available (${sample}${more}).`;
      }
    } else {
      if (pillWrap) pillWrap.innerHTML = statPill(res.reachable ? 'stale' : 'uninstalled', res.reachable ? 'No models' : 'Offline');
      if (statusEl) {
        statusEl.style.color = res.reachable ? 'var(--warn)' : 'var(--danger)';
        statusEl.textContent = [res.error || 'No local AI server detected.', res.hint || ''].filter(Boolean).join(' ');
      }
    }
  } catch (err) {
    if (pillWrap) pillWrap.innerHTML = statPill('stale', 'Invalid URL');
    if (statusEl) {
      statusEl.style.color = 'var(--danger)';
      statusEl.textContent = (err instanceof Error ? err.message : '') || 'Could not reach local AI endpoint.';
    }
  } finally {
    btn.disabled = false;
    btn.innerHTML = `${icon('activity')} Test connection`;
  }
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
