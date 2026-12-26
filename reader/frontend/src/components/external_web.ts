import type { ResearchResult } from '../state';
import { escapeHtml, safeHttpUrl } from '../dom';

/** Opt-in external-web research results (Campaign 022). Deliberately separate from
 *  `components/result_cards.ts` (corpus cards): a dashed "outside FRAMEWORK corpus" banner,
 *  escaped plain-text answer, and `safeHttpUrl`-filtered web citations only. */

export const EXTERNAL_WEB_LABEL = 'External web — outside FRAMEWORK corpus';

export function externalWebCitationsHtml(citations: unknown): string {
  if (!Array.isArray(citations)) return '';
  const rows: string[] = [];
  for (const raw of citations) {
    if (!raw || typeof raw !== 'object') continue;
    const c = raw as { title?: unknown; url?: unknown };
    const title = escapeHtml(typeof c.title === 'string' && c.title ? c.title : String(c.url || 'Source'));
    const href = safeHttpUrl(c.url);
    rows.push(href
      ? `<li><a class="web-cite-link" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${title}</a></li>`
      : `<li class="web-cite-static">${title}</li>`);
  }
  return rows.length ? `<ul class="web-cite-list">${rows.join('')}</ul>` : '';
}

export function externalWebResultHtml(result: ResearchResult | null | undefined): string {
  if (!result || typeof result.answer !== 'string') return '';
  const label = escapeHtml(result.provenance_label || EXTERNAL_WEB_LABEL);
  const query = result.query ? `<div class="web-query">${escapeHtml(result.query)}</div>` : '';
  const cached = result.cached ? '<span class="web-cached">Cached</span>' : '';
  const citations = externalWebCitationsHtml(result.citations);
  return `<article class="web-card" data-provenance="external_web">
    <span class="web-card-kicker">External web · not a corpus source</span>
    <div class="web-banner" role="note">${label}</div>
    ${query}
    <div class="web-answer">${escapeHtml(result.answer)}</div>
    ${citations ? `<div class="web-cites"><div class="web-cites-label">Web citations ${cached}</div>${citations}</div>`
      : (cached ? `<div class="web-cites-label">${cached}</div>` : '')}
  </article>`;
}
