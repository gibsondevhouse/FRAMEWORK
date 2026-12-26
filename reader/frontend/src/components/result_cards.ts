import type { ChatCard } from '../state';
import { escapeHtml } from '../dom';

/** Result cards (Campaign 020): one card per tool result, linking into the reader at the exact
 *  provision. Pure + DOM-free so both chat surfaces and the node unit tests share it. */

const CORPUS_KICKER: Record<string, string> = {
  cfr: 'CFR',
  usc: 'U.S.C.',
  constitution: 'U.S. Const.',
  plaw: 'Pub. L.',
  fr: 'Fed. Reg.',
  agenda: 'Unified Agenda',
};

function str(value: unknown, max: number): string {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

function safeCardRoute(value: unknown): string {
  const route = str(value, 400).trim();
  return route.startsWith('#/') ? route : '';
}

export function cardHtml(card: ChatCard): string {
  const corpus = str(card.corpus, 24);
  const kicker = CORPUS_KICKER[corpus] || corpus.toUpperCase();
  const title = escapeHtml(str(card.title, 160) || str(card.citation, 160));
  const subtitle = str(card.subtitle, 160);
  const excerpt = str(card.excerpt, 260);
  const citation = str(card.citation, 160);
  const route = safeCardRoute(card.route);
  const inner = `<span class="rc-kicker">${escapeHtml(kicker)}</span>`
    + `<span class="rc-title">${title}</span>`
    + (subtitle ? `<span class="rc-sub">${escapeHtml(subtitle)}</span>` : '')
    + (excerpt ? `<span class="rc-excerpt">${escapeHtml(excerpt)}</span>` : '')
    + (citation ? `<span class="rc-cite">${escapeHtml(citation)}</span>` : '');
  return route
    ? `<a class="rc-card" href="${escapeHtml(route)}" data-rc-corpus="${escapeHtml(corpus)}">${inner}</a>`
    : `<div class="rc-card is-static" data-rc-corpus="${escapeHtml(corpus)}">${inner}</div>`;
}

/** Cards persisted on a thread message's `meta` (or carried by any unknown meta object). */
export function cardsFromMeta(meta: unknown): ChatCard[] {
  if (!meta || typeof meta !== 'object') return [];
  const raw = (meta as { cards?: unknown }).cards;
  if (!Array.isArray(raw)) return [];
  const out: ChatCard[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const title = str(r.title, 160) || str(r.citation, 160);
    if (!title) continue;
    out.push({
      v: typeof r.v === 'number' ? r.v : 1,
      corpus: str(r.corpus, 24),
      kind: str(r.kind, 32) || 'result',
      title,
      subtitle: str(r.subtitle, 160),
      citation: str(r.citation, 160),
      route: safeCardRoute(r.route),
      excerpt: str(r.excerpt, 260),
    });
    if (out.length >= 12) break;
  }
  return out;
}

export function resultCardsHtml(cards: ChatCard[] | undefined | null): string {
  const valid = (cards || []).filter(c => c && typeof c.title === 'string' && c.title.trim());
  if (!valid.length) return '';
  return `<div class="rc-list" aria-label="Sources">${valid.slice(0, 12).map(cardHtml).join('')}</div>`;
}
