import { ChatModelOption, state } from '../state';
import {
  findModel,
  formatContextWindow,
  groupModelsForPicker,
  providerDisplayName,
} from '../core/models';
import { loadFavoriteModels, toggleFavoriteModel } from '../core/preferences';
import {
  escapeHtml,
  icon,
  plural,
  setModalBackgroundInert,
  trapFocusKeydown,
} from '../dom';

// Overlay Model Picker Modal (#model-picker-modal) for Settings -> Preferences -> Assistant.
// Keeps the dialog header and search input static while refreshing only #model-picker-results
// so typing never loses focus or caret position.

export interface ModelPickerOptions {
  getSelectedId?: () => string;
  title?: string;
  subtitle?: string;
}

let modalEl: HTMLElement | null = null;
let dialogEl: HTMLElement | null = null;
let onSelectCallback: ((modelId: string) => void) | null = null;
let pickerOpts: ModelPickerOptions = {};

function currentSelectedModelId(): string {
  if (pickerOpts.getSelectedId) return pickerOpts.getSelectedId();
  return state.assistantSettings?.default_model || state.chatConfig.controller?.default_model || '';
}

function currentProviderPriority(): 'ollama_first' | 'openrouter_first' {
  return state.assistantSettings?.provider_priority
    || state.chatConfig.controller?.provider_priority
    || 'ollama_first';
}

export function modelPickerTriggerLabel(
  models: ChatModelOption[],
  defaultModelId: string,
  autoDefaultId: string | null,
): string {
  if (!defaultModelId) return `Automatic (${autoDefaultId || 'best available'})`;
  const found = findModel(models, defaultModelId);
  return found ? found.name : defaultModelId;
}

export function modelPickerTriggerHtml(opts: {
  id?: string;
  ariaLabel?: string;
  defaultModel: string;
  models: ChatModelOption[];
  autoDefault: string | null;
}): string {
  const id = opts.id || 'set-claude-model';
  const ariaLabel = opts.ariaLabel || 'Default model';
  const label = modelPickerTriggerLabel(opts.models, opts.defaultModel, opts.autoDefault);
  return `<button type="button" id="${escapeHtml(id)}" class="key-select model-picker-trigger" data-open-model-picker aria-haspopup="dialog" aria-expanded="${state.modelPickerOpen ? 'true' : 'false'}" aria-label="${escapeHtml(ariaLabel)}">
    <span class="model-picker-trigger-text">${escapeHtml(label)}</span>
  </button>`;
}

function modelRowHtml(
  m: ChatModelOption,
  opts: { selectedId: string; favSet: ReadonlySet<string>; showProvider: boolean; groupKey: string },
): string {
  const isSelected = opts.selectedId === m.id;
  const isFav = opts.favSet.has(m.id);
  const ctxLabel = formatContextWindow(m.context_window);
  const tags: string[] = [];
  if (opts.showProvider) tags.push(`<span>${escapeHtml(providerDisplayName(m))}</span>`);
  if (ctxLabel) tags.push(`<span>${escapeHtml(ctxLabel)}</span>`);
  if (m.key_source === 'byok') tags.push('<span>Your key</span>');
  const metaHtml = tags.length ? `<span class="model-row-tags">${tags.join('')}</span>` : '';
  const favAria = isFav
    ? `Remove ${m.name} from favorites`
    : `Favorite ${m.name}`;
  return `<div class="model-row${isSelected ? ' is-selected' : ''}" data-model-row="${escapeHtml(m.id)}">
    <button type="button" class="model-row-pick" data-model-pick="${escapeHtml(m.id)}" aria-pressed="${isSelected ? 'true' : 'false'}">
      <span class="model-row-main">
        <span class="model-row-title">${escapeHtml(m.name)}</span>
        ${metaHtml}
      </span>
      ${isSelected ? `<span class="model-row-state">${icon('check')} Selected</span>` : ''}
    </button>
    <button type="button" class="model-row-fav${isFav ? ' is-fav' : ''}" data-model-fav="${escapeHtml(m.id)}" data-model-fav-group="${escapeHtml(opts.groupKey)}" aria-pressed="${isFav ? 'true' : 'false'}" aria-label="${escapeHtml(favAria)}">${icon(isFav ? 'starFilled' : 'star')}</button>
  </div>`;
}

function groupSectionHtml(opts: {
  groupKey: string;
  label: string;
  countLabel: string;
  models: ChatModelOption[];
  selectedId: string;
  favSet: ReadonlySet<string>;
  showProvider: boolean;
  isFavorites?: boolean;
  searching: boolean;
}): string {
  const collapsed = !opts.searching && state.modelPickerCollapsed.includes(opts.groupKey);
  const expanded = !collapsed;
  const titleHtml = opts.isFavorites
    ? `${icon('starFilled', 'model-group-star')} ${escapeHtml(opts.label)}`
    : escapeHtml(opts.label);
  return `<section class="model-group" data-model-group="${escapeHtml(opts.groupKey)}"${opts.isFavorites ? '' : ` data-provider-section="${escapeHtml(opts.groupKey)}"`}>
    <button type="button" class="model-group-head" data-model-group-toggle="${escapeHtml(opts.groupKey)}" aria-expanded="${expanded ? 'true' : 'false'}">
      ${icon('chevronDown', 'model-group-chev')}
      <span class="model-group-title">${titleHtml}</span>
      <span class="model-group-count">${escapeHtml(opts.countLabel)}</span>
    </button>
    <div class="model-group-body"${expanded ? '' : ' hidden'}>
      ${opts.models.map(m => modelRowHtml(m, {
        selectedId: opts.selectedId,
        favSet: opts.favSet,
        showProvider: opts.showProvider,
        groupKey: opts.groupKey,
      })).join('')}
    </div>
  </section>`;
}

function syncToolbarAndFooter(): void {
  if (!dialogEl) return;
  const selectedId = currentSelectedModelId();
  const deselectBtn = dialogEl.querySelector<HTMLButtonElement>('[data-model-deselect]');
  if (deselectBtn) deselectBtn.disabled = !selectedId;
  const footStatus = dialogEl.querySelector<HTMLElement>('#model-picker-foot-status');
  if (footStatus) {
    if (selectedId) {
      const found = findModel(state.chatConfig.models, selectedId);
      footStatus.textContent = `Selected: ${found ? found.name : selectedId}`;
    } else {
      footStatus.textContent = 'Using Automatic model selection';
    }
  }
}

function renderResults(): void {
  if (!dialogEl) return;
  const listEl = dialogEl.querySelector<HTMLElement>('#model-picker-results');
  if (!listEl) return;

  const selectedId = currentSelectedModelId();
  const autoDefault = state.chatConfig.default || 'best available';
  const query = state.modelPickerQuery;
  const qLower = query.trim().toLowerCase();
  const searching = qLower.length > 0;
  const favSet = new Set(state.favoriteModels);
  const grouped = groupModelsForPicker(state.chatConfig.models, {
    query,
    favorites: favSet,
    providerPriority: currentProviderPriority(),
  });

  const parts: string[] = [];
  const showAuto = !searching || `automatic ${autoDefault}`.toLowerCase().includes(qLower);
  if (showAuto) {
    const autoSelected = !selectedId;
    parts.push(`<button type="button" id="model-picker-auto" class="model-auto-row${autoSelected ? ' is-selected' : ''}" data-model-pick="" aria-pressed="${autoSelected ? 'true' : 'false'}">
      <span class="model-row-main">
        <span class="model-row-title">Automatic</span>
        <span class="model-row-tags"><span>Uses ${escapeHtml(autoDefault)} from your preferred service</span></span>
      </span>
      ${autoSelected ? `<span class="model-row-state">${icon('check')} Selected</span>` : ''}
    </button>`);
  }

  if (grouped.favorites.length > 0) {
    parts.push(groupSectionHtml({
      groupKey: 'favorites',
      label: 'Favorites',
      countLabel: String(grouped.favorites.length),
      models: grouped.favorites,
      selectedId,
      favSet,
      showProvider: true,
      isFavorites: true,
      searching,
    }));
  }

  for (const g of grouped.groups) {
    parts.push(groupSectionHtml({
      groupKey: g.provider,
      label: g.label,
      countLabel: plural(g.models.length, 'model'),
      models: g.models,
      selectedId,
      favSet,
      showProvider: false,
      searching,
    }));
  }

  if (grouped.totalMatched === 0) {
    parts.push(`<div class="model-empty">
      <p>No models match “${escapeHtml(query.trim())}”.</p>
      <button type="button" class="btn btn-sm" data-model-clear-query>Clear filter</button>
    </div>`);
  }

  listEl.innerHTML = parts.join('');
  syncToolbarAndFooter();
}

function setTriggerExpanded(expanded: boolean): void {
  const ref = state.modelPickerReturnFocus;
  const trigger = (ref instanceof HTMLElement && ref.matches('[aria-haspopup="dialog"]'))
    ? ref
    : document.getElementById('set-claude-model');
  if (trigger) trigger.setAttribute('aria-expanded', expanded ? 'true' : 'false');
}

function handleBackdropClick(e: MouseEvent): void {
  const t = e.target as Element | null;
  if (!t || !modalEl) return;
  if (t === modalEl || t.closest('[data-model-modal-close]')) {
    closeModelPickerModal(true);
    return;
  }

  const toggleBtn = t.closest<HTMLElement>('[data-model-group-toggle]');
  if (toggleBtn?.dataset.modelGroupToggle) {
    const key = toggleBtn.dataset.modelGroupToggle;
    const idx = state.modelPickerCollapsed.indexOf(key);
    if (idx >= 0) state.modelPickerCollapsed.splice(idx, 1);
    else state.modelPickerCollapsed.push(key);
    renderResults();
    dialogEl?.querySelector<HTMLElement>(`[data-model-group-toggle="${CSS.escape(key)}"]`)?.focus();
    return;
  }

  const favBtn = t.closest<HTMLElement>('[data-model-fav]');
  if (favBtn?.dataset.modelFav) {
    const modelId = favBtn.dataset.modelFav;
    const groupKey = favBtn.dataset.modelFavGroup || '';
    state.favoriteModels = toggleFavoriteModel(modelId, state.favoriteModels);
    renderResults();
    const target = (groupKey
      ? dialogEl?.querySelector<HTMLElement>(`[data-model-fav="${CSS.escape(modelId)}"][data-model-fav-group="${CSS.escape(groupKey)}"]`)
      : null)
      || dialogEl?.querySelector<HTMLElement>(`[data-model-fav="${CSS.escape(modelId)}"]`)
      || dialogEl?.querySelector<HTMLElement>('#model-picker-search');
    target?.focus();
    return;
  }

  const deselectBtn = t.closest<HTMLElement>('[data-model-deselect]');
  if (deselectBtn) {
    onSelectCallback?.('');
    renderResults();
    const nextFocus = dialogEl?.querySelector<HTMLElement>('#model-picker-auto')
      || dialogEl?.querySelector<HTMLElement>('#model-picker-search');
    nextFocus?.focus();
    return;
  }

  const clearBtn = t.closest<HTMLElement>('[data-model-clear-query]');
  if (clearBtn) {
    state.modelPickerQuery = '';
    const search = dialogEl?.querySelector<HTMLInputElement>('#model-picker-search');
    if (search) {
      search.value = '';
      search.focus();
    }
    renderResults();
    return;
  }

  const pickBtn = t.closest<HTMLElement>('[data-model-pick]');
  if (pickBtn) {
    const pickedId = pickBtn.dataset.modelPick ?? '';
    const curId = currentSelectedModelId();
    if (pickedId !== '' && pickedId === curId) {
      // Clicking the already-selected model deselects back to Automatic in place.
      onSelectCallback?.('');
      renderResults();
      const target = dialogEl?.querySelector<HTMLElement>(`[data-model-pick="${CSS.escape(pickedId)}"]`)
        || dialogEl?.querySelector<HTMLElement>('#model-picker-auto');
      target?.focus();
      return;
    }
    onSelectCallback?.(pickedId);
    closeModelPickerModal(true);
  }
}

function handleSearchInput(e: Event): void {
  const input = e.target as HTMLInputElement | null;
  if (!input || input.id !== 'model-picker-search') return;
  state.modelPickerQuery = input.value;
  renderResults();
}

function handleKeydown(e: KeyboardEvent): void {
  if (!state.modelPickerOpen || !modalEl || modalEl.hidden) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    closeModelPickerModal(true);
    return;
  }
  trapFocusKeydown(dialogEl, e);
}

function ensureModalMounted(): void {
  if (typeof document === 'undefined') return;
  if (modalEl && dialogEl && document.body.contains(modalEl)) return;

  modalEl = document.createElement('div');
  modalEl.id = 'model-picker-modal';
  modalEl.className = 'modal-backdrop';
  modalEl.hidden = true;
  modalEl.innerHTML = `<div class="modal-dialog model-modal-dialog" role="dialog" aria-modal="true" aria-labelledby="model-picker-title">
    <div class="modal-head">
      <div>
        <h2 id="model-picker-title" class="modal-title">Default model</h2>
        <p class="model-modal-sub">Pick a preferred model across your connected services, star favorites, or leave on Automatic.</p>
      </div>
      <button type="button" class="icon-btn" data-model-modal-close aria-label="Close model picker">${icon('close')}</button>
    </div>
    <div class="model-modal-toolbar">
      <div class="model-search-wrap">
        ${icon('search')}
        <input id="model-picker-search" class="key-input model-search-input" type="search" placeholder="Filter by model or provider…" autocomplete="off" spellcheck="false" aria-label="Filter models">
      </div>
      <button type="button" class="btn btn-sm model-deselect-btn" data-model-deselect>Deselect</button>
    </div>
    <div id="model-picker-results" class="model-modal-list"></div>
    <div class="modal-foot model-modal-foot">
      <span id="model-picker-foot-status" class="model-modal-foot-status" aria-live="polite"></span>
      <button type="button" class="btn" data-model-modal-close>Done</button>
    </div>
  </div>`;

  dialogEl = modalEl.querySelector<HTMLElement>('.modal-dialog');
  modalEl.addEventListener('click', handleBackdropClick);
  modalEl.addEventListener('input', handleSearchInput);
  document.body.appendChild(modalEl);
  document.addEventListener('keydown', handleKeydown);
}

export function openModelPickerModal(
  onSelect: (modelId: string) => void,
  returnFocusEl?: Element | null,
  opts: ModelPickerOptions = {},
): void {
  ensureModalMounted();
  if (!modalEl || !dialogEl) return;

  onSelectCallback = onSelect;
  pickerOpts = opts;
  state.modelPickerReturnFocus = returnFocusEl || document.activeElement;
  state.favoriteModels = loadFavoriteModels();
  state.modelPickerQuery = '';
  state.modelPickerOpen = true;

  const titleEl = dialogEl.querySelector<HTMLElement>('#model-picker-title');
  if (titleEl) titleEl.textContent = opts.title || 'Default model';
  const subEl = dialogEl.querySelector<HTMLElement>('.model-modal-sub');
  if (subEl) {
    subEl.textContent = opts.subtitle
      || 'Pick a preferred model across your connected services, star favorites, or leave on Automatic.';
  }

  const search = dialogEl.querySelector<HTMLInputElement>('#model-picker-search');
  if (search) search.value = '';

  renderResults();
  modalEl.hidden = false;
  setTriggerExpanded(true);
  setModalBackgroundInert(true);

  requestAnimationFrame(() => {
    search?.focus();
  });
}

export function closeModelPickerModal(restoreFocus = true): void {
  if (!modalEl || modalEl.hidden) {
    state.modelPickerOpen = false;
    return;
  }
  const returnRef = state.modelPickerReturnFocus;
  const returnId = (returnRef instanceof HTMLElement && returnRef.id) ? returnRef.id : 'set-claude-model';
  modalEl.hidden = true;
  state.modelPickerOpen = false;
  setTriggerExpanded(false);
  state.modelPickerReturnFocus = null;
  pickerOpts = {};

  const envModal = document.getElementById('env-modal');
  if (!envModal || envModal.hidden) setModalBackgroundInert(false);

  if (restoreFocus) {
    const target = (returnRef && document.contains(returnRef) ? returnRef : document.getElementById(returnId)) as HTMLElement | null;
    target?.focus?.();
  }
}

export function refreshModelPickerModalIfOpen(): void {
  if (!state.modelPickerOpen || !modalEl || modalEl.hidden) return;
  renderResults();
}
