import type { ChatModelOption } from '../state';

/** Helpers for the multi-provider model pickers (Campaign 021): tool-capable filtering,
 *  provider + BYOK/Platform labels and badge text. Only tool-capable models ever appear. */

export function toolCapableModels(models: ChatModelOption[]): ChatModelOption[] {
  return (models || []).filter(m => m.tools !== false);
}

export function modelSourceLabel(m: ChatModelOption | null | undefined): 'BYOK' | 'Platform' {
  return m?.key_source === 'byok' ? 'BYOK' : 'Platform';
}

export function modelOptionLabel(m: ChatModelOption): string {
  const provider = m.provider_label || m.provider || '';
  const source = modelSourceLabel(m);
  return provider ? `${provider} · ${source} — ${m.name}` : m.name;
}

export function findModel(models: ChatModelOption[], id: string | null | undefined): ChatModelOption | null {
  if (!id) return null;
  return models.find(m => m.id === id) ?? null;
}

export function selectedModel(models: ChatModelOption[], selectedId: string | null | undefined): ChatModelOption | null {
  return findModel(models, selectedId) || models[0] || null;
}

/** Provider + BYOK/Platform badge beside a model `<select>` (sidebar picker). */
export function syncBadgeFor(select: HTMLSelectElement | null, badge: HTMLElement | null): void {
  if (!badge) return;
  const opt = select && !select.hidden ? select.options[select.selectedIndex] : undefined;
  if (!select || select.hidden || !opt) {
    badge.hidden = true;
    badge.textContent = '';
    badge.className = 'chat-model-badge';
    return;
  }
  const source = opt.dataset.source === 'byok' ? 'BYOK' : 'Platform';
  const provider = opt.dataset.provider || '';
  badge.hidden = false;
  badge.textContent = provider ? `${provider} · ${source}` : source;
  badge.className = `chat-model-badge is-${source === 'BYOK' ? 'byok' : 'platform'}`;
}
