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

export function providerDisplayName(m: Pick<ChatModelOption, 'provider' | 'provider_label'>): string {
  const explicit = (m.provider_label || '').trim();
  if (explicit) return explicit;
  const key = (m.provider || '').trim().toLowerCase();
  if (key === 'ollama') return 'Ollama Cloud';
  if (key === 'openrouter') return 'OpenRouter';
  if (!key) return 'Connected service';
  return key.charAt(0).toUpperCase() + key.slice(1);
}

export function formatContextWindow(tokens: number | null | undefined): string {
  if (!tokens || tokens <= 0) return '';
  if (tokens >= 1_000_000) {
    const val = tokens / 1_000_000;
    const rounded = Number.isInteger(val) ? String(val) : val.toFixed(1).replace(/\.0$/, '');
    return `${rounded}M context`;
  }
  const k = tokens % 1000 === 0
    ? tokens / 1000
    : tokens % 1024 === 0
      ? tokens / 1024
      : Math.round(tokens / 1000);
  return `${k}k context`;
}

export interface ModelProviderGroup {
  provider: string;
  label: string;
  models: ChatModelOption[];
}

export interface GroupedModelsForPicker {
  favorites: ChatModelOption[];
  groups: ModelProviderGroup[];
  totalMatched: number;
  totalAvailable: number;
}

export function groupModelsForPicker(
  models: ChatModelOption[],
  opts: {
    query?: string;
    favorites?: ReadonlySet<string> | readonly string[];
    providerPriority?: 'ollama_first' | 'openrouter_first';
  } = {},
): GroupedModelsForPicker {
  const available = toolCapableModels(models);
  const tokens = (opts.query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = tokens.length
    ? available.filter((m) => {
        const hay = `${m.name} ${m.id} ${providerDisplayName(m)} ${m.provider || ''}`.toLowerCase();
        return tokens.every(tok => hay.includes(tok));
      })
    : available;

  const order = opts.providerPriority === 'openrouter_first'
    ? ['openrouter', 'ollama']
    : ['ollama', 'openrouter'];

  const groupMap = new Map<string, ModelProviderGroup>();
  for (const m of matches) {
    const key = (m.provider || 'other').trim().toLowerCase() || 'other';
    const existing = groupMap.get(key);
    if (existing) {
      existing.models.push(m);
    } else {
      groupMap.set(key, {
        provider: key,
        label: providerDisplayName(m),
        models: [m],
      });
    }
  }

  const groups = [...groupMap.values()].sort((a, b) => {
    const ai = order.indexOf(a.provider);
    const bi = order.indexOf(b.provider);
    if (ai >= 0 && bi >= 0) return ai - bi;
    if (ai >= 0) return -1;
    if (bi >= 0) return 1;
    return a.label.localeCompare(b.label);
  });

  const favSet = opts.favorites instanceof Set
    ? opts.favorites
    : new Set(opts.favorites || []);
  const favorites: ChatModelOption[] = [];
  if (favSet.size) {
    for (const g of groups) {
      for (const m of g.models) {
        if (favSet.has(m.id)) favorites.push(m);
      }
    }
  }

  return {
    favorites,
    groups,
    totalMatched: matches.length,
    totalAvailable: available.length,
  };
}
