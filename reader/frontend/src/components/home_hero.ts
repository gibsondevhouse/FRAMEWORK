/** Home Hero — Search, Citation & Ask Research Desk.
 *
 *  Replaces the retired split-flap dispatch board and 01–05 sub-tabs with a
 *  calm editorial omnibox card. Pure rendering: escapeHtml, delegated listeners,
 *  inline SVG icons, zero network calls. */

import { NewsStatusSnapshot, state, TitleSnapshotRow } from '../state';
import { frDocumentNumber, inspectionActivityNr } from '../core/news_format';
import { HOME_PROMPTS, looksLikeCitation } from '../core/search_frameworks';
import { escapeHtml, icon } from '../dom';
import { titleHref, type UsageSectionEntry } from '../usage';

export interface RecentSectionItem extends UsageSectionEntry {
  ti: number;
  id: string;
}

export interface HomeNewsItem {
  guid?: string;
  category: string;
  title: string;
  link?: string;
  published_at: string;
  agency?: string;
  citation?: string | null;
  action?: string | null;
  effective_on?: string | null;
  effective_status?: string | null;
  comments_close_on?: string | null;
  scheduled_on?: string | null;
  docket_ids?: string[];
  penalty_usd?: number;
  snippet?: string;
  takeaways?: Array<{ label: string; text: string }>;
  cfr_parts?: Array<{ title: number; part: string | number }>;
  sections?: string[];
}

export interface UpdateAttentionItem {
  id: string;
  tier: 'cfr' | 'fr';
  code: string;
  name: string;
  detail: string;
  actionLabel: string;
  act: 'update-title' | 'download-title' | 'sync-fr';
  titleNum?: number;
}

export function articlePrimaryHref(a: HomeNewsItem): string {
  const docNum = frDocumentNumber(a);
  if (docNum) return `#/news/fr/${encodeURIComponent(docNum)}`;
  const actNr = inspectionActivityNr(a);
  if (actNr) return `#/news/inspection/${encodeURIComponent(actNr)}`;
  return `#/news?cat=${encodeURIComponent(a.category || 'all')}`;
}

export function sectionLinkHref(e: { ti: number; id: string; u?: string }): string {
  return titleHref(e.ti, 'section/' + encodeURIComponent(e.id) + (e.u ? '/' + encodeURIComponent(e.u) : ''));
}

/** Bin ISO dates into counts for the trailing `days` days; index 0 is the oldest day. */
export function binActivityByDay(dates: Array<string | undefined | null>, days: number, now: Date = new Date()): number[] {
  const bins = Array.from({ length: days }, () => 0);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dayMs = 86_400_000;
  for (const raw of dates) {
    if (!raw) continue;
    const t = Date.parse(raw);
    if (!Number.isFinite(t)) continue;
    const d = new Date(t);
    const local = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const idx = days - 1 - Math.round((today - local) / dayMs);
    if (idx >= 0 && idx < days) bins[idx] = (bins[idx] ?? 0) + 1;
  }
  return bins;
}

export function heroQuickChipsHtml(titles: TitleSnapshotRow[]): string {
  const mode = state.homeHeroMode || 'search';
  if (mode !== 'ask') return '';
  const prompts: string[] = [];
  for (const t of titles) {
    const list = HOME_PROMPTS[t.title];
    if (list?.length) prompts.push(list[0]!);
    if (prompts.length >= 3) break;
  }
  if (prompts.length < 3) {
    const fallbacks = [
      'Summarize recent rulemaking across my installed titles.',
      'Compare statutory authority with implementing CFR rules.',
      'What deadlines should I watch this month?',
    ];
    for (const f of fallbacks) {
      if (!prompts.includes(f)) prompts.push(f);
      if (prompts.length >= 3) break;
    }
  }
  return prompts.map(p => `<button type="button" class="hm-hero-chip is-prompt" data-hm-prompt="${escapeHtml(p)}">${icon('sparkle')}<span>${escapeHtml(p)}</span></button>`).join('');
}

export function heroPlaceholderFor(mode: 'search' | 'ask'): string {
  return mode === 'ask'
    ? 'Ask a question in plain English…'
    : 'Search a topic, or enter a section like 29 CFR 1910.1200…';
}

export function homeHeroHtml(opts: {
  titles: TitleSnapshotRow[];
  attention?: UpdateAttentionItem[];
  totalSections?: number;
  frameworkCount?: number;
  status?: NewsStatusSnapshot | null;
}): string {
  const mode = state.homeHeroMode || 'search';
  const query = state.homeHeroQuery || '';
  const isCite = mode === 'search' && Boolean(query.trim()) && looksLikeCitation(query);
  const submitLabel = mode === 'ask' ? 'Ask' : (isCite ? 'Open' : 'Search');

  return `
    <section class="hm-hero" id="hm-hero" aria-label="Research desk">
      <h1 class="hm-hero-title">What are you looking into?</h1>
      <p class="hm-hero-sub">Search a topic, jump to a citation, or ask across your library.</p>
      <form class="hm-desk-card" id="hm-desk-form" role="search" data-mode="${mode}">
        <div class="hm-desk-input-row">
          <span class="hm-desk-icon" id="hm-desk-icon" aria-hidden="true">${icon(mode === 'ask' ? 'sparkle' : 'search')}</span>
          <input
            id="hm-hero-input"
            class="hm-desk-input"
            type="text"
            value="${escapeHtml(query)}"
            placeholder="${escapeHtml(heroPlaceholderFor(mode))}"
            aria-label="${mode === 'ask' ? 'Ask the assistant a question' : 'Search or enter a citation'}"
            autocomplete="off"
            spellcheck="${mode === 'ask' ? 'true' : 'false'}"
          >
          <span class="hm-cite-hint" id="hm-cite-hint"${isCite ? '' : ' hidden'}>Citation</span>
        </div>
        <div class="hm-desk-bar">
          <div class="hm-mode-seg" role="group" aria-label="Research desk mode">
            <button type="button" class="hm-mode-pill${mode === 'search' ? ' active' : ''}" data-hm-mode="search" aria-pressed="${mode === 'search'}">Search</button>
            <button type="button" class="hm-mode-pill${mode === 'ask' ? ' active' : ''}" data-hm-mode="ask" aria-pressed="${mode === 'ask'}">Ask assistant</button>
          </div>
          <div class="hm-desk-right">
            <button type="submit" class="btn btn-sm btn-accent hm-desk-submit" id="hm-hero-submit">
              <span>${submitLabel}</span>${icon('arrowRight')}
            </button>
          </div>
        </div>
      </form>
      <div class="hm-hero-chips" id="hm-hero-chips"${mode === 'ask' ? '' : ' hidden'}>
        ${heroQuickChipsHtml(opts.titles)}
      </div>
    </section>`;
}
