import { NEWS_CITE_RE } from '../citations';
import { state } from '../state';
import type { NewsArticle } from '../state';
import { getJSON } from '../api/client';
import { emit, on } from '../core/events';
import { onView } from '../core/view_dispatch';
import {
  articleNewsTitle, extLink, fmtMoney, frDocumentNumber, inspectionActivityNr, linkifyNewsText, moneyFmt,
  NEWS_SOURCE_LABELS, newsBylineHtml, newsKicker, newsPartHref, newsSectionHref, newsStatusPillHtml,
  NewsStatusPayload, stateName, titleInstalled, US_STATE_NAMES,
} from '../core/news_format';
import {
  buildWorkspacePinIndex, matchArticleRelevance, NewsOverviewPayload, normalizeOverviewWindow,
  OverviewWindowKey, renderNewsOverviewBodyHtml, renderNewsOverviewHtml, syncOverviewToolbarDom,
  synthesizeOverviewFromArticles, windowDaysFor,
} from './news_overview';
import { clipCurrentInspection, enrichInspection, loadInspection, renderInspectionCase } from './news_case';
import { updateChatContext } from '../components/chat';
import { clearTreeSelection, plural } from '../components/sidebar';
import { setViewHead } from '../components/view_head';
import { animateCalm, enterView, escapeHtml, icon, lsGetJSON, lsSetJSON, safeHttpUrl, showToast, skeletonHtml } from '../dom';
import { routeTarget } from '../nav';
import { timeUntil } from '../panels/settings_panel';
import { dom } from '../state_init';
import { fmt, timeAgo, titleHref } from '../usage';
import { SEP, emptyStateHtml, fmtDate, joinSep, metricCardHtml, statPill } from '../components/ui';

export {
  articleNewsTitle, buildWorkspacePinIndex, enrichInspection, extLink, fmtMoney, inspectionActivityNr,
  linkifyNewsText, loadInspection, lsGetJSON, lsSetJSON, matchArticleRelevance, moneyFmt,
  NEWS_SOURCE_LABELS, newsBylineHtml, newsKicker, newsPartHref, newsSectionHref, newsStatusPillHtml,
  normalizeOverviewWindow, renderInspectionCase, safeHttpUrl, stateName, titleInstalled, US_STATE_NAMES,
  windowDaysFor,
};

// --- News (#/news): agency rulemaking and enforcement from sanctioned APIs ---
//
// The page is a newsroom front: an optional breaking banner, a lead hero card, category
// tabs with counts, a filter box (FTS inside News only), enforcement facets, and cards
// whose three bullets are built server-side from the record's own fields. A
// stale-while-revalidate cache paints the default tab instantly; opening the page on
// stale data asks the server for a sync with POST /api/news/refresh {"force": false}
// (GETs never sync). Search and routing all live in the #/news hash query.

export interface NewsScopeMeta {
  title: number;
  agency: string;
  agencySourceLabel: string;
  exampleSection: string;
}

export const NEWS_SCOPES: Record<number, NewsScopeMeta> = {
  3: { title: 3, agency: 'The President', agencySourceLabel: 'Federal Register', exampleSection: '100.1' },
  5: { title: 5, agency: 'OPM', agencySourceLabel: 'Federal Register', exampleSection: '531.602' },
  11: { title: 11, agency: 'FEC', agencySourceLabel: 'Federal Register', exampleSection: '100.1' },
  12: { title: 12, agency: 'Banking Agencies', agencySourceLabel: 'Federal Register', exampleSection: '226.1' },
  15: { title: 15, agency: 'Commerce', agencySourceLabel: 'Federal Register', exampleSection: '744.1' },
  17: { title: 17, agency: 'SEC & CFTC', agencySourceLabel: 'Federal Register', exampleSection: '240.10b-5' },
  21: { title: 21, agency: 'FDA', agencySourceLabel: 'Federal Register', exampleSection: '117.1' },
  26: { title: 26, agency: 'IRS', agencySourceLabel: 'Federal Register', exampleSection: '1.61-1' },
  29: { title: 29, agency: 'OSHA', agencySourceLabel: 'OSHA.gov', exampleSection: '1910.1030' },
  31: { title: 31, agency: 'Treasury & FinCEN', agencySourceLabel: 'Federal Register', exampleSection: '1010.380' },
  38: { title: 38, agency: 'VA', agencySourceLabel: 'Federal Register', exampleSection: '3.1' },
  40: { title: 40, agency: 'EPA', agencySourceLabel: 'Federal Register', exampleSection: '261.3' },
  42: { title: 42, agency: 'HHS & CMS', agencySourceLabel: 'Federal Register', exampleSection: '482.1' },
  48: { title: 48, agency: 'FAR', agencySourceLabel: 'Federal Register', exampleSection: '52.204-21' },
  49: { title: 49, agency: 'DOT', agencySourceLabel: 'Federal Register', exampleSection: '172.101' },
};

export function newsScope(titleNum?: number | null): NewsScopeMeta {
  if (titleNum && NEWS_SCOPES[titleNum]) return NEWS_SCOPES[titleNum];
  if (titleNum && titleNum >= 1 && titleNum <= 50) {
    return {
      title: titleNum,
      agency: `${titleNum} CFR`,
      agencySourceLabel: 'Federal Register',
      exampleSection: '1.1',
    };
  }
  return NEWS_SCOPES[29];
}

export function newsEyebrow(view: Pick<NewsViewQuery, 'cat' | 'cfr_title'>): string {
  if (view.cat === 'overview') return 'FRAMEWORK Newsroom · Situational Briefing';
  if (view.cat === 'enforcement') return 'FRAMEWORK Newsroom · DOL & OSHA';
  if (view.cfr_title) {
    const t = parseInt(view.cfr_title, 10);
    const known = NEWS_SCOPES[t];
    return known && known.agency !== `${t} CFR`
      ? `FRAMEWORK Newsroom · ${t} CFR · ${known.agency}`
      : `FRAMEWORK Newsroom · ${t} CFR`;
  }
  if (view.cat === 'public_inspection') return 'FRAMEWORK Newsroom · Public Inspection';
  return 'FRAMEWORK Newsroom · Federal Register & Agencies';
}

export function newsSubtitle(view: Pick<NewsViewQuery, 'cat' | 'cfr_title'>): string {
  if (view.cat === 'overview') return 'What released, where it came from, upcoming effective clocks, and regulatory gravity.';
  if (view.cat === 'enforcement') return 'OSHA inspection case files, high-gravity citations, and DOL Open Data archive search.';
  if (view.cat === 'public_inspection') return 'Unpublished Federal Register filings queued for upcoming publication.';
  if (view.cat === 'rules') return 'Binding final rules, amendments, and effective dates across federal agencies.';
  if (view.cat === 'rulemaking') return 'Proposed rules, notices of proposed rulemaking, and open comment windows.';
  if (view.cat === 'notices') return 'Agency notices, meetings, information collections, and orders.';
  return 'Chronological stream across Federal Register filings, Public Inspection, and DOL enforcement.';
}

export function newsSearchPlaceholder(view: Pick<NewsViewQuery, 'cat' | 'cfr_title'>): string {
  if (view.cat === 'enforcement') return 'Filter cases, employer, or § 1910.147…';
  if (view.cfr_title) {
    const scope = newsScope(parseInt(view.cfr_title, 10));
    return `Filter rules, docket, or § ${scope.exampleSection}…`;
  }
  return 'Filter rules, agency, or § section…';
}

export const NEWS_CATEGORIES: Array<{ key: string; label: string }> = [
  { key: 'overview', label: 'Overview' },
  { key: 'all', label: 'All' },
  { key: 'rules', label: 'Final Rules' },
  { key: 'rulemaking', label: 'Proposed Rules' },
  { key: 'enforcement', label: 'Enforcement & Penalties' },
  { key: 'public_inspection', label: 'Public Inspection' },
  { key: 'notices', label: 'Notices' },
  // Rendered by views/news_agenda.ts (the router sends cat=agenda there).
  { key: 'agenda', label: 'Unified Agenda' },
];

export function newsSnippetHtml(snippet?: string | null): string {
  return escapeHtml(snippet || '').replace(/\x02/g, '<mark>').replace(/\x03/g, '</mark>');
}

export interface NewsViewQuery {
  cat: string;
  win: OverviewWindowKey;
  scope: string;
  q: string;
  cfr_title: string;
  section: string;
  part: string;
  state: string;
  min_penalty: string;
  gravity: string;
  naics: string;
  gdc: string;
  fatality: string;
  jurisdiction: string;
  emphasis: string;
  dol_q: string;
  dol_mode: string;
  [key: string]: string;
}

export interface DolArchiveRow {
  activity_nr: number;
  estab_name: string;
  site_city?: string | null;
  site_state?: string | null;
  naics_code?: string | null;
  open_date?: string | null;
  insp_type_label?: string | null;
  matched_standard?: string | null;
  current_penalty?: number | null;
  hazsubs?: string[];
}

export interface DolArchivePayload {
  mode: string;
  query: string;
  results: DolArchiveRow[];
  count: number;
  offset: number;
  limit: number;
  has_more?: boolean;
  cached?: boolean;
}

export interface NewsFeedPayload {
  articles: NewsArticle[];
  total: number;
  offset?: number;
}

export interface NewsStatusResponse extends NewsStatusPayload {
  dol_configured?: boolean;
  due?: boolean;
  counts?: Record<string, number>;
  sources?: Record<string, { enabled?: boolean; last_ok_at?: string | null; retry_after?: string | null; last_error?: string | null }>;
}

export interface NewsFacetsResponse {
  states?: Array<{ code: string; count: number }>;
  top_naics?: Array<{ code: string; count: number; total_penalty_usd: number }>;
  emphasis_codes?: Array<{ code: string; count: number }>;
}

export interface NaicsSummaryResponse {
  naics: string;
  case_count: number;
  total_penalty_usd: number;
  gdc_count: number;
  fatality_count: number;
  top_sections: Array<{ section_id: string; count: number; total_penalty_usd: number }>;
}

export interface EnforcementSummaryResponse {
  total_cases?: number;
  total_penalty_usd?: number;
  avg_penalty_usd?: number;
  total_initial_usd?: number;
  total_current_usd?: number;
  avg_reduction_pct?: number;
  contested_cases?: number;
  fta_cases?: number;
  fta_total_usd?: number;
  open_abate_cases?: number;
  gravity_counts?: Record<string, number>;
  top_sections?: Array<{ section_id: string; count: number }>;
  top_states?: Array<{ code: string; total_penalty_usd: number; count: number }>;
}

export interface NewsState {
  view: NewsViewQuery | null;
  data: NewsFeedPayload | null;
  overview: NewsOverviewPayload | null;
  overviews: Partial<Record<OverviewWindowKey, NewsOverviewPayload>>;
  expandedGuids: Set<string>;
  status: NewsStatusResponse | null;
  facets: NewsFacetsResponse | null;
  summary: EnforcementSummaryResponse | null;
  naicsSummary: NaicsSummaryResponse | null;
  dolArchive: { loading: boolean; error: string; data: DolArchivePayload | null };
  facetsOpen: boolean;
  dolOpen: boolean;
  overviewSeq: number;
  watchToken: number;
}

export const newsState: NewsState = {
  view: null, data: null, overview: null, overviews: {}, expandedGuids: new Set<string>(),
  status: null, facets: null, summary: null,
  naicsSummary: null, dolArchive: { loading: false, error: '', data: null },
  facetsOpen: false, dolOpen: false, overviewSeq: 0, watchToken: 0,
};

export function newsViewFromParams(params?: URLSearchParams | null): NewsViewQuery {
  const get = (k: string) => (params?.get(k) || '').trim();
  const rawCat = get('cat');
  const jur = get('jurisdiction');
  const dm = get('dol_mode');
  const ctRaw = get('cfr_title');
  const ctNum = /^\d{1,2}$/.test(ctRaw) ? parseInt(ctRaw, 10) : 0;
  const parsed = {
    q: get('q'),
    cfr_title: ctNum >= 1 && ctNum <= 50 ? String(ctNum) : '',
    section: get('section'),
    part: get('part'),
    state: /^[A-Za-z]{2}$/.test(get('state')) ? get('state').toUpperCase() : '',
    min_penalty: /^\d+$/.test(get('min_penalty')) ? get('min_penalty') : '',
    gravity: /^[WRSOU]$/.test(get('gravity')) ? get('gravity') : '',
    naics: /^\d{2,6}$/.test(get('naics')) ? get('naics') : '',
    gdc: get('gdc') === '1' || get('gdc') === 'true' ? '1' : '',
    fatality: get('fatality') === '1' || get('fatality') === 'true' ? '1' : '',
    jurisdiction: jur === 'federal' || jur === 'state_plan' ? jur : '',
    emphasis: /^[A-Za-z0-9_-]{1,24}$/.test(get('emphasis')) ? get('emphasis').toUpperCase() : '',
    dol_q: get('dol_q'),
    dol_mode: ['employer', 'naics', 'standard', 'hazsub'].includes(dm) ? dm : (get('dol_q') ? 'employer' : ''),
  };
  const hasEnfFilter = Boolean(
    parsed.state || parsed.min_penalty || parsed.gravity || parsed.naics
    || parsed.gdc || parsed.fatality || parsed.jurisdiction || parsed.emphasis || parsed.dol_q,
  );
  const hasFeedFilter = hasEnfFilter || Boolean(parsed.q || parsed.cfr_title || parsed.section || parsed.part);
  const cat = NEWS_CATEGORIES.some(c => c.key === rawCat)
    ? rawCat
    : (hasEnfFilter ? 'enforcement' : hasFeedFilter ? 'all' : 'overview');
  return {
    cat,
    win: normalizeOverviewWindow(get('win')),
    scope: get('scope') === 'mine' ? 'mine' : '',
    ...parsed,
  };
}

export function isDefaultNewsView(view: NewsViewQuery): boolean {
  return !view.q && !view.cfr_title && !view.section && !view.part && !view.state && !view.min_penalty
    && !view.gravity && !view.naics && !view.gdc && !view.fatality && !view.jurisdiction
    && !view.emphasis && !view.dol_q;
}

const NEWS_QUERY_KEYS = [
  'q', 'cfr_title', 'section', 'part', 'state', 'min_penalty', 'gravity',
  'naics', 'gdc', 'fatality', 'jurisdiction', 'emphasis', 'dol_q', 'dol_mode',
];

export function newsHash(view: NewsViewQuery): string {
  const p = new URLSearchParams();
  if (view.cat === 'overview') {
    if (view.win && view.win !== '24h') p.set('win', view.win);
    if (view.scope === 'mine') p.set('scope', 'mine');
    const qs = p.toString();
    return '#/news' + (qs ? '?' + qs : '');
  }
  if (view.cat) p.set('cat', view.cat);
  for (const k of NEWS_QUERY_KEYS) {
    if (view[k]) p.set(k, view[k]);
  }
  const qs = p.toString();
  return '#/news' + (qs ? '?' + qs : '');
}

export function newsTabTargetView(current: NewsViewQuery, nextCat: string): NewsViewQuery {
  if (nextCat === 'overview') {
    return {
      ...current,
      cat: 'overview',
      q: '', cfr_title: '', section: '', part: '',
      state: '', min_penalty: '', gravity: '', naics: '', gdc: '', fatality: '',
      jurisdiction: '', emphasis: '', dol_q: '', dol_mode: '',
    };
  }
  if (nextCat !== 'enforcement') {
    return {
      ...current,
      cat: nextCat,
      state: '', min_penalty: '', gravity: '', naics: '', gdc: '', fatality: '',
      jurisdiction: '', emphasis: '', dol_q: '', dol_mode: '',
    };
  }
  return { ...current, cat: nextCat };
}

export function newsApiUrl(view: NewsViewQuery, offset = 0): string {
  const p = new URLSearchParams();
  if (view.cat && view.cat !== 'all' && view.cat !== 'overview') p.set('category', view.cat);
  for (const k of NEWS_QUERY_KEYS) {
    if (k === 'dol_q' || k === 'dol_mode') continue;
    if (view[k]) p.set(k, view[k]);
  }
  if (offset) p.set('offset', String(offset));
  const qs = p.toString();
  return '/api/news' + (qs ? '?' + qs : '');
}

// Tab changes get a history entry (location.hash); filters and typing rewrite in place.
export function setNewsView(next: NewsViewQuery, { replace = false } = {}): void {
  const hash = newsHash(next);
  if (replace) {
    history.replaceState(null, '', hash);
    loadNews(new URLSearchParams(hash.split('?')[1] || ''));
  } else {
    window.location.hash = hash;
  }
}

export function trimNewsForCache(data: NewsFeedPayload): NewsFeedPayload {
  return { articles: (data.articles || []).slice(0, 30), total: data.total, offset: 0 };
}

export function newsChanged(
  oldData: NewsFeedPayload | null,
  newData: NewsFeedPayload | null,
  oldStatus: NewsStatusResponse | null,
  newStatus: NewsStatusResponse | null,
): boolean {
  const guids = (d: NewsFeedPayload | null) => (d?.articles || []).map(a => a.guid || '').join('|');
  const oks = (s: NewsStatusResponse | null) => (s?.sources ? Object.values(s.sources).map(x => x.last_ok_at || '').join('|') : '');
  return guids(oldData) !== guids(newData) || oks(oldStatus) !== oks(newStatus);
}

// Repaint without jumping the page under the reader: keep the first visible card where it was.
export function preservingNewsScroll(fn: () => void): void {
  const mainRect = dom.main.getBoundingClientRect();
  let anchor: string | null = null;
  let offset = 0;
  for (const el of dom.view.querySelectorAll<HTMLElement>('[data-guid]')) {
    const r = el.getBoundingClientRect();
    if (r.bottom > mainRect.top + 8) {
      anchor = el.dataset.guid || null;
      offset = r.top - mainRect.top;
      break;
    }
  }
  const top = dom.main.scrollTop;
  fn();
  if (anchor) {
    const el = dom.view.querySelector(`[data-guid="${CSS.escape(anchor)}"]`);
    if (el) {
      const r = el.getBoundingClientRect();
      dom.main.scrollTop += (r.top - dom.main.getBoundingClientRect().top) - offset;
      return;
    }
  }
  dom.main.scrollTop = top;
}

async function fetchOverviewPayload(win: OverviewWindowKey, signal?: AbortSignal): Promise<NewsOverviewPayload> {
  const days = windowDaysFor(win);
  try {
    return await getJSON<NewsOverviewPayload>(`/api/news/overview?days=${days}`, { signal });
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    // Graceful fallback if an un-restarted local dev server predates GET /api/news/overview.
    const feed = await getJSON<NewsFeedPayload>('/api/news?limit=100', { signal });
    const syn = synthesizeOverviewFromArticles(feed.articles || [], days);
    syn.totals.store_total = feed.total || syn.totals.store_total;
    return syn;
  }
}

interface NewsCachedItem<T> {
  t: number;
  data: T;
}

export async function loadNews(params?: URLSearchParams | null): Promise<void> {
  const seq = state.routeSeq;
  state.currentSection = null;
  state.currentPart = null;
  clearTreeSelection();
  updateChatContext();
  setViewHead('');
  document.title = 'News · FRAMEWORK';
  const view = newsViewFromParams(params);
  const ovSeq = ++newsState.overviewSeq;
  if (view.dol_q) newsState.dolOpen = true;
  const firstPaint = !dom.view.querySelector('.news-front');
  const isOverview = view.cat === 'overview';
  const cacheable = !isOverview && isDefaultNewsView(view);
  const cached = cacheable ? lsGetJSON(`newsCache:v1:${view.cat}`) as NewsCachedItem<NewsFeedPayload> | null : null;
  const cachedOv = isOverview ? lsGetJSON(`newsCache:v2:overview:${view.win}`) as NewsCachedItem<NewsOverviewPayload> | null : null;
  const cachedStatus = lsGetJSON('newsCache:v1:status') as NewsCachedItem<NewsStatusResponse> | null;

  if (isOverview && cachedOv && cachedOv.data && cachedStatus && cachedStatus.data) {
    renderNewsOverviewPage(view, cachedOv.data, cachedStatus.data, { enter: firstPaint });
  } else if (!isOverview && cached && cached.data && cachedStatus && cachedStatus.data) {
    renderNews(view, cached.data, cachedStatus.data, { enter: firstPaint, fromCache: true });
  } else {
    dom.view.innerHTML = skeletonHtml('cards', 'Loading news…');
    if (firstPaint) enterView();
  }

  let data: NewsFeedPayload | null = null;
  let overviewData: NewsOverviewPayload | null = null;
  let status: NewsStatusResponse;
  try {
    if (isOverview) {
      const [ovRes, statusRes] = await Promise.all([
        fetchOverviewPayload(view.win, state.routeAbort?.signal),
        getJSON<NewsStatusResponse>('/api/news/status', { signal: state.routeAbort?.signal }),
      ]);
      overviewData = ovRes;
      status = statusRes;
      newsState.naicsSummary = null;
    } else {
      const wantEnf = view.cat === 'enforcement';
      const [feedRes, statusRes] = await Promise.all([
        getJSON<NewsFeedPayload>(newsApiUrl(view), { signal: state.routeAbort?.signal }),
        getJSON<NewsStatusResponse>('/api/news/status', { signal: state.routeAbort?.signal }),
      ]);
      data = feedRes;
      status = statusRes;
      if (wantEnf) {
        const extras: Array<Promise<unknown>> = [];
        if (status.dol_configured && !newsState.facets) {
          extras.push(getJSON<NewsFacetsResponse>('/api/news/facets', { signal: state.routeAbort?.signal }).then(f => { newsState.facets = f; }).catch(() => {}));
        }
        if (view.naics) {
          const fed = view.jurisdiction === 'federal' ? '?federal_only=true' : '';
          extras.push(getJSON<NaicsSummaryResponse>(`/api/news/enforcement/naics/${encodeURIComponent(view.naics)}${fed}`, { signal: state.routeAbort?.signal })
            .then(n => { newsState.naicsSummary = n; }).catch(() => { newsState.naicsSummary = null; }));
        } else {
          newsState.naicsSummary = null;
        }
        extras.push(getJSON<EnforcementSummaryResponse>('/api/news/enforcement/summary', { signal: state.routeAbort?.signal }).then(s => { newsState.summary = s; }).catch(() => {}));
        await Promise.all(extras);
      } else {
        newsState.naicsSummary = null;
      }
    }
  } catch (e) {
    if ((e as Error)?.name === 'AbortError' || seq !== state.routeSeq) return;
    const msg = e instanceof Error ? e.message : String(e);
    if (isOverview && cachedOv && cachedOv.data) markNewsOffline(cachedOv.t);
    else if (!isOverview && cached && cached.data) markNewsOffline(cached.t);
    else {
      dom.view.innerHTML = `
        <div class="news-front"><header class="news-masthead"><div class="news-folio">
          <span class="news-folio-left">${escapeHtml(newsEyebrow(view))}</span>
        </div><div class="news-head"><div class="news-title-copy"><h1 class="doc-title news-display">Regulatory News</h1></div></div></header>
        <div class="empty-state"><h2>Couldn’t reach the news service</h2>
        <p>${escapeHtml(msg)}</p>
        <button type="button" class="btn" data-news-act="reload">Try again</button></div></div>`;
      showToast('Could not reach the news service');
    }
    return;
  }
  if (seq !== state.routeSeq) return;
  if (isOverview && overviewData) {
    if (ovSeq !== newsState.overviewSeq) return;
    newsState.overviews[view.win] = overviewData;
    lsSetJSON(`newsCache:v2:overview:${view.win}`, { t: Date.now(), data: overviewData });
    lsSetJSON('newsCache:v1:status', { t: Date.now(), data: status });
    renderNewsOverviewPage(view, overviewData, status, { enter: firstPaint && !(cachedOv && cachedOv.data) });
  } else if (data) {
    if (cacheable) {
      lsSetJSON(`newsCache:v1:${view.cat}`, { t: Date.now(), data: trimNewsForCache(data) });
      lsSetJSON('newsCache:v1:status', { t: Date.now(), data: status });
    }
    if (!cached || !cached.data || !cachedStatus || !cachedStatus.data
        || newsChanged(cached.data, data, cachedStatus.data, status)
        || view.cat === 'enforcement') {
      preservingNewsScroll(() => renderNews(view, data!, status, { enter: firstPaint && !(cached && cached.data) }));
    } else {
      newsState.view = view;
      newsState.data = data;
      newsState.status = status;
    }
  }

  // Refresh-on-open: only this POST can start a sync, and only for due sources.
  let watch = Boolean(status.syncing);
  if (status.sync_enabled && status.due && !status.syncing) {
    try {
      const r = await getJSON<{ queued?: unknown[] }>('/api/news/refresh', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force: false }),
      });
      watch = (r.queued || []).length > 0;
    } catch {
      // getJSON's errors carry no status code. A 409 means a sync started meanwhile.
      try { watch = Boolean((await getJSON<NewsStatusResponse>('/api/news/status')).syncing); } catch { watch = false; }
    }
    if (seq !== state.routeSeq) return;
  }
  if (watch) watchNewsSync(seq, view);
  if (view.cat === 'enforcement' && view.dol_q && status.dol_configured) {
    runDolArchiveSearch({ q: view.dol_q, mode: view.dol_mode || 'employer', state: view.state }, seq, false);
  } else if (!view.dol_q) {
    newsState.dolArchive = { loading: false, error: '', data: null };
  }
}

export function markNewsOffline(cachedAt: number): void {
  const slot = document.getElementById('news-head-status');
  if (slot) slot.innerHTML = statPill('stale', `Offline · showing saved news from ${fmtDate(new Date(cachedAt).toISOString().slice(0, 10))}`);
}

export function watchNewsSync(seq: number, view: NewsViewQuery): void {
  const token = ++newsState.watchToken;
  const started = Date.now();
  const slot = document.getElementById('news-head-status');
  if (slot) slot.innerHTML = statPill('busy', 'Checking for news…');
  const tick = async () => {
    if (seq !== state.routeSeq || token !== newsState.watchToken || Date.now() - started > 120000) return;
    let status: NewsStatusResponse;
    try { status = await getJSON<NewsStatusResponse>('/api/news/status'); } catch { return; }
    if (seq !== state.routeSeq || token !== newsState.watchToken) return;
    if (status.syncing) { setTimeout(tick, 3000); return; }
    const activeView = newsState.view || view;
    if (activeView.cat === 'overview') {
      const ovTickSeq = newsState.overviewSeq;
      let ovData: NewsOverviewPayload;
      try { ovData = await fetchOverviewPayload(activeView.win); } catch { return; }
      if (seq !== state.routeSeq || token !== newsState.watchToken || ovTickSeq !== newsState.overviewSeq) return;
      const latestView = newsState.view || activeView;
      if (latestView.cat !== 'overview' || latestView.win !== activeView.win) return;
      newsState.overviews[latestView.win] = ovData;
      lsSetJSON(`newsCache:v2:overview:${latestView.win}`, { t: Date.now(), data: ovData });
      lsSetJSON('newsCache:v1:status', { t: Date.now(), data: status });
      renderNewsOverviewPage(latestView, ovData, status, {});
      return;
    }
    let data: NewsFeedPayload;
    try { data = await getJSON<NewsFeedPayload>(newsApiUrl(activeView)); } catch { return; }
    if (seq !== state.routeSeq || token !== newsState.watchToken) return;
    if (isDefaultNewsView(activeView)) {
      lsSetJSON(`newsCache:v1:${activeView.cat}`, { t: Date.now(), data: trimNewsForCache(data) });
      lsSetJSON('newsCache:v1:status', { t: Date.now(), data: status });
    }
    if (newsChanged(newsState.data, data, newsState.status, status)) {
      preservingNewsScroll(() => renderNews(activeView, data, status, {}));
    } else {
      newsState.status = status;
      const s = document.getElementById('news-head-status');
      if (s) s.innerHTML = newsHeadStatusHtml(status);
    }
  };
  setTimeout(tick, 3000);
}

export async function refreshNewsCommand(): Promise<void> {
  try {
    await getJSON('/api/news/refresh', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ force: true }),
    });
    showToast('Checking for news…');
    if (routeTarget() === 'news' && newsState.view) watchNewsSync(state.routeSeq, newsState.view);
  } catch (err) {
    const m = err instanceof Error ? err.message : String(err);
    showToast(/already running/i.test(m) ? 'Already checking for news'
      : /sync is off/i.test(m) ? 'News sync is off' : m);
  }
}

// --- Newsroom rendering ---

export function newsHeadStatusHtml(status: NewsStatusResponse | null | undefined): string {
  if (!status) return '';
  const pill = newsStatusPillHtml(status);
  if (!status.sync_enabled || status.syncing) return pill;
  const enabled = Object.values(status.sources || {}).filter(s => s.enabled);
  const lastOk = enabled.map(s => s.last_ok_at).filter(Boolean).sort().pop();
  const failed = enabled.find(s => s.last_error);
  if (failed && lastOk) return `${pill} <button type="button" class="btn btn-sm" data-news-act="refresh">Retry</button>`;
  return `${pill} <button type="button" class="btn btn-sm" data-news-act="refresh">Refresh</button>`;
}

export function newsBreakingHtml(articles: NewsArticle[]): string {
  const today = Date.now();
  const daysAgo = (iso: string) => (today - Date.parse(iso + 'T00:00:00')) / 86400000;
  const pi = articles.find(a => a.category === 'public_inspection' && daysAgo(a.published_at) <= 3);
  const fine = articles.find(a => a.category === 'enforcement' && (a.penalty_usd || 0) >= 50000
    && daysAgo(a.published_at) <= 14);
  const hit = pi || fine;
  if (!hit) return '';
  const tag = pi ? 'Public inspection' : 'Enforcement';
  const actNr = !pi ? inspectionActivityNr(hit) : null;
  const href = pi ? safeHttpUrl(hit.link) : actNr ? `#/news/inspection/${actNr}` : '#/news?cat=enforcement';
  const ext = pi && href ? ' target="_blank" rel="noopener"' : '';
  if (!href) return '';
  return `<a class="news-breaking" href="${escapeHtml(href)}"${ext}>
    <span class="news-breaking-tag">${icon('activity')} ${escapeHtml(tag.toUpperCase())} · ${escapeHtml(fmtDate(hit.published_at))}</span>
    <span class="news-breaking-text">${escapeHtml(hit.title)}</span>${icon('chevronRight')}</a>`;
}

export function newsChipsHtml(a: NewsArticle): string {
  const chips: string[] = [];
  const defaultTitle = articleNewsTitle(a);
  for (const r of a.cfr_parts || []) {
    const href = newsPartHref(r.title, r.part);
    const dim = !titleInstalled(r.title);
    chips.push(`<a class="citation-chip${dim ? ' is-dim' : ''}" data-ref-tier="${dim ? 'uninstalled' : 'cfr'}" href="${href}"${dim ? ` title="Title ${r.title} isn’t installed. Open the library"` : ''}>${r.title} CFR Part ${escapeHtml(String(r.part))}</a>`);
  }
  for (const s of a.sections || []) {
    const dim = !titleInstalled(defaultTitle);
    chips.push(`<a class="citation-chip${dim ? ' is-dim' : ''}" data-ref-tier="${dim ? 'uninstalled' : 'cfr'}" href="${newsSectionHref(defaultTitle, s)}"${dim ? ` title="Title ${defaultTitle} isn’t installed. Open the library"` : ''}>§ ${escapeHtml(s)}</a>`);
  }
  if (!chips.length) return '';
  const extra = chips.length - 6;
  const shown = extra > 0
    ? chips.slice(0, 6).join('') + chips.slice(6).map(c => c.replace('citation-chip', 'citation-chip is-extra')).join('')
      + `<button type="button" class="citation-chip news-chip-more" data-news-act="expand-chips">+${extra}</button>`
    : chips.join('');
  return `<div class="news-chips">${shown}</div>`;
}

export function newsActionsHtml(a: NewsArticle): string {
  const out: string[] = [];
  const defaultTitle = articleNewsTitle(a);
  const scope = newsScope(defaultTitle);
  const actNr = inspectionActivityNr(a);
  const frDoc = !actNr ? frDocumentNumber(a) : null;
  if (actNr) {
    out.push(`<a class="btn btn-sm btn-accent" href="#/news/inspection/${actNr}">${icon('file')} Case file</a>`);
  } else if (frDoc) {
    out.push(`<a class="btn btn-sm btn-accent" href="#/news/fr/${encodeURIComponent(frDoc)}">${icon('file')} Full text</a>`);
  }
  const srcLabel = a.source === 'dol_osha' ? scope.agencySourceLabel : 'Federal Register';
  const link = safeHttpUrl(a.link);
  if (link) out.push(`<a class="btn btn-sm" target="_blank" rel="noopener" href="${escapeHtml(link)}">${icon('external')} ${escapeHtml(srcLabel)}</a>`);
  const pdf = safeHttpUrl(a.pdf_url || '');
  if (pdf) out.push(`<a class="btn btn-sm" target="_blank" rel="noopener" href="${escapeHtml(pdf)}">${icon('external')} PDF</a>`);
  const sec = (a.sections || [])[0];
  const partRef = (a.cfr_parts || [])[0];
  const secCls = actNr || frDoc ? 'btn btn-sm' : 'btn btn-sm btn-accent';
  if (sec) out.push(`<a class="${secCls}" href="${newsSectionHref(defaultTitle, sec)}">${icon('book')} Open § ${escapeHtml(sec)}</a>`);
  else if (partRef) out.push(`<a class="${secCls}" href="${newsPartHref(partRef.title, partRef.part)}">${icon('book')} Open Part ${escapeHtml(String(partRef.part))}</a>`);
  return out.join('');
}

export function newsCardHtml(a: NewsArticle, { hero = false }: { hero?: boolean } = {}): string {
  const tag = hero ? 'section' : 'article';
  // The penalty figure is plain tabular text, never a statPill (pills mean sync state).
  const figure = a.penalty_usd ? `<span class="news-figure">${escapeHtml(fmtMoney(a.penalty_usd))}</span>` : '';
  const defaultTitle = articleNewsTitle(a);
  const rows = (a.takeaways || []).map((t, i) => {
    const text = i === 0 && a.snippet ? newsSnippetHtml(a.snippet) : linkifyNewsText(t.text, defaultTitle);
    return `<dt>${escapeHtml(t.label)}</dt><dd>${text}</dd>`;
  }).join('');
  const actNr = inspectionActivityNr(a);
  const frDoc = !actNr ? frDocumentNumber(a) : null;
  const titleHtml = actNr
    ? `<a href="#/news/inspection/${actNr}">${escapeHtml(a.title)}</a>`
    : frDoc
      ? `<a href="#/news/fr/${encodeURIComponent(frDoc)}">${escapeHtml(a.title)}</a>`
      : extLink(a.link, escapeHtml(a.title));
  return `
    <${tag} class="news-card${hero ? ' news-hero' : ''}" data-guid="${escapeHtml(a.guid || '')}" data-cat="${escapeHtml(a.category)}">
      <div class="news-card-top"><span class="news-kicker-wrap"><span class="ov-cat-pip" data-cat="${escapeHtml(a.category)}" aria-hidden="true"></span><span class="news-kicker">${escapeHtml(newsKicker(a))}</span></span>${figure}</div>
      <h2 class="news-card-title">${titleHtml}</h2>
      ${newsBylineHtml(a)}
      ${rows ? `<dl class="news-takeaways">${rows}</dl>` : ''}
      ${newsChipsHtml(a)}
      <div class="news-card-foot">${newsActionsHtml(a)}</div>
    </${tag}>`;
}

export function newsTabsHtml(view: NewsViewQuery, status: NewsStatusResponse | null | undefined): string {
  const counts = status?.counts || {};
  return `<div class="lib-seg news-tabs" role="tablist" aria-label="News categories">${NEWS_CATEGORIES.map(c => {
    const on = view.cat === c.key;
    const n = counts[c.key];
    return `<button type="button" role="tab" aria-selected="${on}" tabindex="${on ? 0 : -1}" data-news-cat="${c.key}">${escapeHtml(c.label)}${n ? ` <span class="news-tab-count">${n}</span>` : ''}</button>`;
  }).join('')}</div>`;
}

const ENFORCEMENT_FACET_KEYS = [
  'state', 'min_penalty', 'gravity', 'jurisdiction', 'naics', 'emphasis', 'gdc', 'fatality',
] as const;

export function activeEnforcementFacetCount(view: NewsViewQuery): number {
  return ENFORCEMENT_FACET_KEYS.reduce((n, k) => n + (view[k] ? 1 : 0), 0);
}

export function newsFilterChipsHtml(view: NewsViewQuery): string {
  const chips: string[] = [];
  const chip = (key: string, label: string) =>
    chips.push(`<button type="button" class="news-filter-chip" data-news-act="clear-filter" data-filter-key="${key}" aria-label="Remove filter: ${escapeHtml(label)}">${escapeHtml(label)}${icon('close')}</button>`);
  if (view.cfr_title) chip('cfr_title', `${view.cfr_title} CFR`);
  if (view.section) chip('section', `Citing § ${view.section}`);
  if (view.part) chip('part', `Citing Part ${view.part}`);
  if (view.state) chip('state', stateName(view.state));
  if (view.min_penalty) chip('min_penalty', `Over ${fmtMoney(Number(view.min_penalty))}`);
  if (view.gravity) chip('gravity', ({ W: 'Willful', R: 'Repeat', S: 'Serious', O: 'Other-than-Serious', U: 'Unclassified' }[view.gravity] || view.gravity));
  if (view.naics) chip('naics', `NAICS ${view.naics}`);
  if (view.gdc) chip('gdc', 'General Duty 5(a)(1)');
  if (view.fatality) chip('fatality', 'Fatality / Accident');
  if (view.jurisdiction === 'federal') chip('jurisdiction', 'Federal OSHA');
  else if (view.jurisdiction === 'state_plan') chip('jurisdiction', 'State Plan');
  if (view.emphasis) chip('emphasis', `Emphasis ${view.emphasis}`);
  if (view.dol_q) chip('dol_q', `DOL archive: “${view.dol_q}”`);
  if (!chips.length) return '';
  const clearAll = chips.length >= 2
    ? `<button type="button" class="inline-link news-filter-clear" data-news-act="clear-all-filters">Clear all</button>`
    : '';
  return `<div class="news-filter-chips">${chips.join('')}${clearAll}</div>`;
}

export function enforcementToolbarHtml(view: NewsViewQuery, status: NewsStatusResponse | null | undefined): string {
  if (view.cat !== 'enforcement' || !status || !status.dol_configured) return '';
  const facetCount = activeEnforcementFacetCount(view);
  const facetsOpen = newsState.facetsOpen;
  const dolOpen = newsState.dolOpen;
  const dolActive = Boolean(view.dol_q || newsState.dolArchive.data);
  return `<div class="news-enf-tools" role="toolbar" aria-label="Enforcement tools">
    <button type="button" class="btn btn-sm${facetsOpen || facetCount ? ' is-active' : ''}"
      data-news-act="toggle-facets" aria-expanded="${facetsOpen}" aria-controls="news-facets-drawer">
      <span>Filters${facetCount ? ` · ${facetCount}` : ''}</span>
      ${icon(facetsOpen ? 'chevronUp' : 'chevronDown')}
    </button>
    <button type="button" class="btn btn-sm${dolOpen || dolActive ? ' is-active' : ''}"
      data-news-act="toggle-dol" aria-expanded="${dolOpen}" aria-controls="dol-archive-panel">
      ${icon('search')}
      <span>Search DOL Archive</span>
      ${icon(dolOpen ? 'chevronUp' : 'chevronDown')}
    </button>
  </div>`;
}

export function newsFacetsHtml(view: NewsViewQuery, status: NewsStatusResponse | null | undefined): string {
  // Only on the Enforcement tab, and only with a DOL key: FR records have no state,
  // penalty or gravity, so the facets would just confuse other tabs.
  if (view.cat !== 'enforcement' || !status || !status.dol_configured) return '';
  const states = newsState.facets?.states || [];
  const naicsList = newsState.facets?.top_naics || [];
  const emphList = newsState.facets?.emphasis_codes || [];
  const sel = (v: string, cur: string) => (v === cur ? ' selected' : '');
  const hidden = newsState.facetsOpen ? '' : ' hidden';
  return `<div class="news-facets" id="news-facets-drawer"${hidden}>
    <select name="state" data-news-facet="state" aria-label="State">
      <option value="">All states</option>
      ${states.map(s => `<option value="${escapeHtml(s.code)}"${sel(s.code, view.state)}>${escapeHtml(stateName(s.code))} (${s.count})</option>`).join('')}
    </select>
    <select name="min_penalty" data-news-facet="min_penalty" aria-label="Minimum penalty">
      <option value="">Any penalty</option>
      ${[25000, 100000, 250000].map(v => `<option value="${v}"${sel(String(v), view.min_penalty)}>Over ${fmtMoney(v)}</option>`).join('')}
    </select>
    <select name="gravity" data-news-facet="gravity" aria-label="Violation gravity">
      <option value="">Any gravity</option>
      ${[['W', 'Willful'], ['R', 'Repeat'], ['S', 'Serious']].map(([v, l]) => `<option value="${v}"${sel(v, view.gravity)}>${l}</option>`).join('')}
    </select>
    <select name="jurisdiction" data-news-facet="jurisdiction" aria-label="Jurisdiction">
      <option value="">Federal &amp; State Plan</option>
      <option value="federal"${sel('federal', view.jurisdiction)}>Federal OSHA</option>
      <option value="state_plan"${sel('state_plan', view.jurisdiction)}>State Plan</option>
    </select>
    ${naicsList.length ? `<select name="naics" data-news-facet="naics" aria-label="Industry NAICS">
      <option value="">All industries (NAICS)</option>
      ${naicsList.map(n => `<option value="${escapeHtml(n.code)}"${sel(n.code, view.naics)}>NAICS ${escapeHtml(n.code)} (${n.count})</option>`).join('')}
    </select>` : ''}
    ${emphList.length ? `<select name="emphasis" data-news-facet="emphasis" aria-label="Emphasis program">
      <option value="">All emphasis programs</option>
      ${emphList.map(e => `<option value="${escapeHtml(e.code)}"${sel(e.code, view.emphasis)}>${escapeHtml(e.code)} (${e.count})</option>`).join('')}
    </select>` : ''}
    <button type="button" class="btn btn-sm${view.gdc ? ' is-active' : ''}" data-news-toggle="gdc" aria-pressed="${Boolean(view.gdc)}">5(a)(1) General Duty</button>
    <button type="button" class="btn btn-sm${view.fatality ? ' is-active' : ''}" data-news-toggle="fatality" aria-pressed="${Boolean(view.fatality)}">Fatality / Accident</button>
  </div>`;
}

export function newsEmptyHtml(view: NewsViewQuery, status: NewsStatusResponse | null | undefined): string {
  const s: Partial<NewsStatusResponse> = status || {};
  if (!s.sync_enabled && !(s.counts && s.counts.all)) {
    return `<div class="empty-state"><h2>News sync is off</h2>
      <p>Set <code>NEWS_SYNC=1</code> in <code>reader/.env</code> and restart FRAMEWORK.</p></div>`;
  }
  if (view.cat === 'enforcement' && !view.q && !s.dol_configured) {
    return `<div class="news-setup">
      <h3>Enforcement data needs a free DOL API key</h3>
      <p>Register at <a href="https://dataportal.dol.gov/registration" target="_blank" rel="noopener">dataportal.dol.gov/registration</a>,
      then save <code>DOL_API_KEY</code> in <code>reader/.env</code> using the setup guide or in-app editor.
      Federal Register news works without it.</p>
      <div class="news-setup-actions">
        <button type="button" class="btn btn-sm btn-accent" data-open-env="dol_api_key">${icon('key')} Add DOL key</button>
        <a class="btn btn-sm" href="#/help">${icon('help')} Connections &amp; API keys</a>
      </div></div>`;
  }
  if (view.q) {
    const tab = NEWS_CATEGORIES.find(c => c.key === view.cat) || NEWS_CATEGORIES[0];
    const widen = view.cat !== 'all'
      ? `<button type="button" class="btn" data-news-act="search-all">Search all news</button>` : '';
    return `<div class="empty-state"><h2>No news matches “${escapeHtml(view.q)}” in ${escapeHtml(tab.label)}</h2>${widen}</div>`;
  }
  const enabled = Object.values(s.sources || {}).filter(x => x.enabled);
  const neverSynced = enabled.every(x => !x.last_ok_at);
  const failed = enabled.find(x => x.last_error);
  if (neverSynced && failed) {
    const retry = failed.retry_after ? `<p>Retrying ${escapeHtml(timeUntil(failed.retry_after))}.</p>` : '';
    return `<div class="empty-state"><h2>Couldn’t fetch the news</h2>
      <p>${escapeHtml(failed.last_error || '')}</p>${retry}
      <button type="button" class="btn" data-news-act="refresh">Retry</button></div>`;
  }
  if (neverSynced) {
    return `<div class="empty-state">${statPill('busy', 'Fetching from the Federal Register…')}
      <p class="dr-note">The first sync takes a few seconds.</p></div>`;
  }
  if (view.cat === 'public_inspection') {
    return `<div class="empty-state"><h2>No filings on Public Inspection right now</h2>
      <p>Public Inspection holds unpublished Federal Register rules and notices queued for upcoming publication.</p>
      <button type="button" class="btn btn-sm" data-news-act="refresh">Check now</button></div>`;
  }
  return '<div class="empty-state"><h2>Nothing here yet</h2><p>No items match this view.</p></div>';
}

export function enforcementSummaryHtml(view: NewsViewQuery): string {
  const s = newsState.summary;
  if (view.cat !== 'enforcement' || !isDefaultNewsView(view) || !s || !s.total_cases) return '';
  const g = s.gravity_counts || {};
  const highGrav = (g.W || 0) + (g.R || 0);
  const topSec = (s.top_sections || [])[0];
  const topState = (s.top_states || [])[0];
  return `
    <section class="ins-summary-strip" aria-label="Enforcement telemetry">
      ${metricCardHtml({
        label: 'Tracked penalties',
        value: escapeHtml(fmtMoney(s.total_penalty_usd || 0)),
        sub: escapeHtml([
          `${plural(s.total_cases, 'case')} · avg ${fmtMoney(s.avg_penalty_usd || 0)}`,
          s.contested_cases ? `${s.contested_cases} contested` : '',
          s.fta_cases ? `${s.fta_cases} FTA` : '',
        ].filter(Boolean).join(' · ')),
      })}
      ${metricCardHtml({
        label: 'High gravity',
        value: fmt(highGrav),
        of: 'cases',
        sub: joinSep([
          g.W ? `<button type="button" class="metric-link" data-news-quick-gravity="W">${g.W} Willful</button>` : '0 Willful',
          g.R ? `<button type="button" class="metric-link" data-news-quick-gravity="R">${g.R} Repeat</button>` : '0 Repeat',
        ]),
      })}
      ${topSec
        ? metricCardHtml({
          label: 'Top cited standard',
          value: `<a class="ins-tile-link" href="${newsSectionHref(29, topSec.section_id)}">§ ${escapeHtml(topSec.section_id)}</a>`,
          sub: `<button type="button" class="metric-link" data-news-quick-sec="${escapeHtml(topSec.section_id)}">Filter ${plural(topSec.count, 'case')} ${icon('chevronRight')}</button>`,
        })
        : metricCardHtml({ label: 'Top cited standard', value: '—', sub: 'No CFR mappings yet' })}
      ${topState
        ? metricCardHtml({
          label: 'Top state',
          value: escapeHtml(stateName(topState.code)),
          sub: `<button type="button" class="metric-link" data-news-quick-state="${escapeHtml(topState.code)}">${escapeHtml(fmtMoney(topState.total_penalty_usd))} · ${plural(topState.count, 'case')} ${icon('chevronRight')}</button>`,
        })
        : metricCardHtml({ label: 'Top state', value: '—', sub: 'No state data' })}
    </section>`;
}

export function naicsBenchmarkHtml(view: NewsViewQuery): string {
  const n = newsState.naicsSummary;
  if (view.cat !== 'enforcement' || !view.naics || !n || !n.case_count) return '';
  const secs = (n.top_sections || []).slice(0, 6);
  return `
    <section class="ins-panel ins-naics-bench" aria-label="NAICS industry benchmark">
      <div class="ins-panel-head">
        <h2 class="ins-panel-title">Industry Benchmark · NAICS ${escapeHtml(n.naics)}</h2>
        <span class="ins-panel-meta">${escapeHtml([
          plural(n.case_count, 'case'),
          fmtMoney(n.total_penalty_usd),
          n.gdc_count ? `${n.gdc_count} GDC` : '',
          n.fatality_count ? `${n.fatality_count} fatality` : '',
        ].filter(Boolean).join(' · '))}</span>
      </div>
      ${secs.length ? `<div class="news-chips">${secs.map(s => `<a class="citation-chip" href="${newsSectionHref(29, s.section_id)}">§ ${escapeHtml(s.section_id)} (${s.count})</a>`).join('')}</div>` : '<p class="ins-muted">No Federal 29 CFR sections mapped yet for this NAICS.</p>'}
    </section>`;
}

export function dolArchiveHtml(view: NewsViewQuery, status: NewsStatusResponse | null | undefined): string {
  if (view.cat !== 'enforcement' || !status?.dol_configured) return '';
  const d = newsState.dolArchive;
  const mode = view.dol_mode || d.data?.mode || 'employer';
  const sel = (v: string) => (v === mode ? ' selected' : '');
  let bodyHtml = '';
  if (d.loading) {
    bodyHtml = `<div class="dol-archive-status">${statPill('busy', 'Searching DOL Open Data API v4…')}</div>`;
  } else if (d.error) {
    bodyHtml = `<div class="dol-archive-status">${statPill('stale', d.error)}</div>`;
  } else if (d.data) {
    const rows = d.data.results || [];
    if (!rows.length) {
      bodyHtml = `<p class="ins-muted">No live DOL inspections matched “${escapeHtml(d.data.query)}”.</p>`;
    } else {
      bodyHtml = `
        <div class="dol-archive-meta">${escapeHtml(`${rows.length} live ${rows.length === 1 ? 'result' : 'results'}`)}${d.data.cached ? ' · cached' : ''}</div>
        <div class="dol-archive-list">
          ${rows.map(r => {
            const loc = [r.site_city, r.site_state].filter(Boolean).join(', ');
            const meta = [
              r.insp_type_label || 'OSHA inspection',
              loc,
              r.naics_code ? `NAICS ${r.naics_code}` : '',
              r.open_date ? fmtDate(r.open_date) : '',
              r.matched_standard || '',
              r.current_penalty ? fmtMoney(r.current_penalty) : '',
              (r.hazsubs || []).length ? r.hazsubs!.join(', ') : '',
            ].filter(Boolean).join(' · ');
            return `
              <a class="ins-related-row" href="#/news/inspection/${r.activity_nr}">
                <div class="ins-related-main">
                  <span class="ins-related-nr">${escapeHtml(r.estab_name)} <span class="dol-act-id">#${r.activity_nr}</span></span>
                  <span class="ins-related-meta">${escapeHtml(meta)}</span>
                </div>
                <span class="ins-related-arrow">${icon('chevronRight')}</span>
              </a>`;
          }).join('')}
        </div>
        ${d.data.has_more ? `<div class="dol-archive-more"><button type="button" class="btn btn-sm" data-news-act="dol-more">Load next 25</button></div>` : ''}`;
    }
  }
  const hidden = newsState.dolOpen ? '' : ' hidden';
  return `
    <section class="ins-panel dol-archive-panel" id="dol-archive-panel" aria-label="Search full DOL archive"${hidden}>
      <div class="ins-panel-head">
        <h2 class="ins-panel-title">Search Full DOL Archive</h2>
        <span class="ins-panel-meta">Explicit submit · cached 10m</span>
      </div>
      <form class="dol-archive-form" data-dol-search>
        <select name="mode" aria-label="DOL search mode">
          <option value="employer"${sel('employer')}>Employer</option>
          <option value="naics"${sel('naics')}>NAICS</option>
          <option value="standard"${sel('standard')}>29 CFR Section</option>
          <option value="hazsub"${sel('hazsub')}>Hazard Substance</option>
        </select>
        <input type="search" name="q" class="news-q dol-q-input" value="${escapeHtml(view.dol_q)}"
          placeholder="e.g. Amazon, 238160, 1910.147, or Silica…" aria-label="DOL archive query" autocomplete="off">
        <button type="submit" class="btn btn-sm btn-accent">Search DOL</button>
      </form>
      <div id="dol-archive-body">${bodyHtml}</div>
    </section>`;
}

export async function runDolArchiveSearch(
  opts: { q: string; mode: string; state?: string; offset?: number },
  seq: number,
  append = false,
): Promise<void> {
  const q = opts.q.trim();
  if (!q) return;
  newsState.dolArchive = {
    loading: !append,
    error: '',
    data: append ? newsState.dolArchive.data : null,
  };
  const body = document.getElementById('dol-archive-body');
  if (body && !append) body.innerHTML = `<div class="dol-archive-status">${statPill('busy', 'Searching DOL Open Data API v4…')}</div>`;
  try {
    const p = new URLSearchParams({ q, mode: opts.mode || 'employer', limit: '25' });
    if (opts.state) p.set('state', opts.state);
    if (opts.offset) p.set('offset', String(opts.offset));
    const res = await getJSON<DolArchivePayload>(`/api/news/dol/search?${p.toString()}`);
    if (seq !== state.routeSeq) return;
    if (append && newsState.dolArchive.data) {
      const seen = new Set(newsState.dolArchive.data.results.map(r => r.activity_nr));
      const merged = newsState.dolArchive.data.results.concat(res.results.filter(r => !seen.has(r.activity_nr)));
      newsState.dolArchive = { loading: false, error: '', data: { ...res, results: merged } };
    } else {
      newsState.dolArchive = { loading: false, error: '', data: res };
    }
  } catch (err) {
    if (seq !== state.routeSeq) return;
    newsState.dolArchive = {
      loading: false,
      error: err instanceof Error ? err.message : 'DOL search failed',
      data: append ? newsState.dolArchive.data : null,
    };
  }
  if (newsState.view && newsState.status) {
    const panel = dom.view.querySelector('.dol-archive-panel');
    if (panel) panel.outerHTML = dolArchiveHtml(newsState.view, newsState.status);
  }
}

export function newsMastheadHtml(opts: {
  eyebrow: string;
  subtitle: string;
  statusId: string;
  statusHtml: string;
  searchHtml: string;
  tabsHtml: string;
}): string {
  return `
    <header class="news-masthead">
      <div class="news-folio">
        <span class="news-folio-left doc-kicker">${escapeHtml(opts.eyebrow)}</span>
        <div class="news-head-status" id="${escapeHtml(opts.statusId)}" aria-live="polite">${opts.statusHtml}</div>
      </div>
      <div class="news-head">
        <div class="news-title-copy">
          <h1 class="doc-title news-display">Regulatory News</h1>
          <p class="news-sub">${escapeHtml(opts.subtitle)}</p>
        </div>
        ${opts.searchHtml}
      </div>
      <div class="news-bar">
        ${opts.tabsHtml}
      </div>
    </header>`;
}

export function renderNewsOverviewPage(
  view: NewsViewQuery,
  overview: NewsOverviewPayload,
  status: NewsStatusResponse,
  opts: { enter?: boolean } = {},
): void {
  newsState.view = view;
  newsState.overview = overview;
  newsState.status = status;

  const qEl = document.getElementById('news-q') as HTMLInputElement | null;
  const qFocus = qEl && document.activeElement === qEl
    ? { value: qEl.value, start: qEl.selectionStart ?? qEl.value.length, end: qEl.selectionEnd ?? qEl.value.length } : null;

  const breaking = newsBreakingHtml(overview.highlights || []);
  const bodyHtml = (!status.sync_enabled && !(status.counts && status.counts.all))
    ? newsEmptyHtml(view, status)
    : renderNewsOverviewHtml({
        overview,
        win: view.win,
        onlyMine: view.scope === 'mine',
        expandedGuids: newsState.expandedGuids,
        dolConfigured: Boolean(status.dol_configured),
      });

  dom.view.innerHTML = `
    <div class="news-front news-overview-front">
      ${newsMastheadHtml({
        eyebrow: newsEyebrow(view),
        subtitle: newsSubtitle(view),
        statusId: 'news-head-status',
        statusHtml: newsHeadStatusHtml(status),
        searchHtml: `<input type="search" class="news-q" id="news-q" value="${escapeHtml(view.q)}"
          placeholder="${escapeHtml(newsSearchPlaceholder(view))}" aria-label="Search news" autocomplete="off" spellcheck="false">`,
        tabsHtml: newsTabsHtml(view, status),
      })}
      ${breaking}
      ${bodyHtml}
    </div>`;
  if (opts.enter) enterView();
  if (qFocus) {
    const q = document.getElementById('news-q') as HTMLInputElement | null;
    if (q) {
      q.value = qFocus.value;
      q.focus();
      try { q.setSelectionRange(qFocus.start, qFocus.end); } catch { /* type=search quirks */ }
    }
  }
}

export function renderNews(
  view: NewsViewQuery,
  data: NewsFeedPayload,
  status: NewsStatusResponse,
  opts: { enter?: boolean; fromCache?: boolean } = {},
): void {
  newsState.view = view;
  newsState.data = data;
  newsState.status = status;
  const articles = data.articles || [];
  // The lead hero: the newest Final Rule within 30 days on All, else the tab's newest.
  let hero: NewsArticle | null = null;
  if (articles.length) {
    const fresh = (a: NewsArticle) => (Date.now() - Date.parse(a.published_at + 'T00:00:00')) / 86400000 <= 30;
    hero = (view.cat === 'all' ? articles.find(a => a.category === 'rules' && fresh(a)) : null) || articles[0];
  }
  const feed = articles.filter(a => !hero || a.guid !== hero.guid);
  const more = data.total > articles.length
    ? `<div class="news-more"><button type="button" class="btn" data-news-act="more">Load more</button></div>` : '';

  // Keep the reader's place in the filter box across re-renders.
  const qEl = document.getElementById('news-q') as HTMLInputElement | null;
  const qFocus = qEl && document.activeElement === qEl
    ? { value: qEl.value, start: qEl.selectionStart ?? qEl.value.length, end: qEl.selectionEnd ?? qEl.value.length } : null;

  dom.view.innerHTML = `
    <div class="news-front">
      ${newsMastheadHtml({
        eyebrow: newsEyebrow(view),
        subtitle: newsSubtitle(view),
        statusId: 'news-head-status',
        statusHtml: newsHeadStatusHtml(status),
        searchHtml: `<input type="search" class="news-q" id="news-q" value="${escapeHtml(view.q)}"
          placeholder="${escapeHtml(newsSearchPlaceholder(view))}" aria-label="Search news" autocomplete="off" spellcheck="false">`,
        tabsHtml: newsTabsHtml(view, status),
      })}
      ${newsBreakingHtml(articles)}
      ${newsFilterChipsHtml(view)}
      ${enforcementToolbarHtml(view, status)}
      ${newsFacetsHtml(view, status)}
      ${dolArchiveHtml(view, status)}
      ${enforcementSummaryHtml(view)}
      ${naicsBenchmarkHtml(view)}
      ${articles.length ? `
        ${hero ? newsCardHtml(hero, { hero: true }) : ''}
        <div class="news-grid" id="news-grid">${feed.map(a => newsCardHtml(a)).join('')}</div>
        ${more}` : newsEmptyHtml(view, status)}
    </div>`;
  if (opts.enter) enterView();
  if (qFocus) {
    const q = document.getElementById('news-q') as HTMLInputElement | null;
    if (q) {
      q.value = qFocus.value;
      q.focus();
      try { q.setSelectionRange(qFocus.start, qFocus.end); } catch { /* type=search quirks */ }
    }
  }
}

export async function loadMoreNews(): Promise<void> {
  const seq = state.routeSeq;
  const { view, data } = newsState;
  if (!view || !data) return;
  const moreBtn = dom.view.querySelector<HTMLButtonElement>('[data-news-act="more"]');
  if (moreBtn) {
    moreBtn.disabled = true;
    moreBtn.textContent = 'Loading…';
  }
  let page: NewsFeedPayload;
  try {
    page = await getJSON<NewsFeedPayload>(newsApiUrl(view, data.articles.length));
  } catch {
    if (moreBtn && moreBtn.isConnected) {
      moreBtn.disabled = false;
      moreBtn.textContent = 'Load more';
    }
    showToast('Could not load more news');
    return;
  }
  if (seq !== state.routeSeq || newsState.data !== data) return;
  data.articles = data.articles.concat(page.articles || []);
  data.total = page.total;
  const grid = document.getElementById('news-grid');
  if (grid) {
    const shown = new Set([...dom.view.querySelectorAll<HTMLElement>('[data-guid]')].map(el => el.dataset.guid));
    grid.insertAdjacentHTML('beforeend',
      (page.articles || []).filter(a => !shown.has(a.guid)).map(a => newsCardHtml(a)).join(''));
  }
  const btn = dom.view.querySelector<HTMLButtonElement>('[data-news-act="more"]');
  if (btn) {
    if (data.articles.length >= data.total) btn.closest('.news-more')?.remove();
    else {
      btn.disabled = false;
      btn.textContent = 'Load more';
    }
  }
}

async function switchOverviewWindow(nextWin: OverviewWindowKey): Promise<void> {
  if (!newsState.view || newsState.view.cat !== 'overview') return;
  const seq = state.routeSeq;
  const ovSeq = ++newsState.overviewSeq;
  const nextView: NewsViewQuery = { ...newsState.view, win: nextWin };
  newsState.view = nextView;
  history.replaceState(null, '', newsHash(nextView));
  syncOverviewToolbarDom(dom.view, nextWin, nextView.scope === 'mine');

  const paintBody = (ov: NewsOverviewPayload) => {
    const curView = newsState.view || nextView;
    newsState.overview = ov;
    const bodyEl = document.getElementById('ov-body');
    if (bodyEl) {
      bodyEl.innerHTML = renderNewsOverviewBodyHtml({
        overview: ov,
        win: curView.win,
        onlyMine: curView.scope === 'mine',
        expandedGuids: newsState.expandedGuids,
        dolConfigured: Boolean(newsState.status?.dol_configured),
      });
      animateCalm(bodyEl, { fromY: 6, fromScale: 1, duration: 220 });
    }
  };

  const mem = newsState.overviews[nextWin];
  if (mem) paintBody(mem);

  try {
    const fresh = await fetchOverviewPayload(nextWin, state.routeAbort?.signal);
    if (seq !== state.routeSeq || ovSeq !== newsState.overviewSeq || newsState.view?.win !== nextWin) return;
    newsState.overviews[nextWin] = fresh;
    lsSetJSON(`newsCache:v2:overview:${nextWin}`, { t: Date.now(), data: fresh });
    if (!mem || JSON.stringify(mem.totals) !== JSON.stringify(fresh.totals)) paintBody(fresh);
  } catch {
    if (!mem) showToast('Could not load overview window');
  }
}

function switchOverviewScope(nextScope: string): void {
  if (!newsState.view || newsState.view.cat !== 'overview' || !newsState.overview) return;
  newsState.overviewSeq += 1;
  const clean = nextScope === 'mine' ? 'mine' : '';
  const nextView: NewsViewQuery = { ...newsState.view, scope: clean };
  newsState.view = nextView;
  history.replaceState(null, '', newsHash(nextView));
  syncOverviewToolbarDom(dom.view, nextView.win, clean === 'mine');
  const bodyEl = document.getElementById('ov-body');
  if (bodyEl) {
    bodyEl.innerHTML = renderNewsOverviewBodyHtml({
      overview: newsState.overview,
      win: nextView.win,
      onlyMine: clean === 'mine',
      expandedGuids: newsState.expandedGuids,
      dolConfigured: Boolean(newsState.status?.dol_configured),
    });
    animateCalm(bodyEl, { fromY: 4, fromScale: 1, duration: 190 });
  }
}

// Delegated events for the whole newsroom (no inline handlers).
onView('click', (e) => {
  const target = e.target as Element | null;
  if (!target) return;
  const ovWin = target.closest<HTMLElement>('[data-ov-win]');
  if (ovWin && newsState.view?.cat === 'overview') {
    void switchOverviewWindow(normalizeOverviewWindow(ovWin.dataset.ovWin));
    return;
  }
  const ovScope = target.closest<HTMLElement>('[data-ov-scope]');
  if (ovScope && newsState.view?.cat === 'overview') {
    switchOverviewScope(ovScope.dataset.ovScope || 'all');
    return;
  }
  const ovToggle = target.closest<HTMLButtonElement>('[data-ov-toggle]');
  if (ovToggle) {
    const guid = ovToggle.dataset.ovToggle || '';
    const row = ovToggle.closest<HTMLElement>('.ov-dispatch-row');
    const collapse = row?.querySelector<HTMLElement>('.ov-collapse');
    if (row && collapse) {
      const nowOpen = row.dataset.state !== 'open';
      row.dataset.state = nowOpen ? 'open' : 'closed';
      collapse.inert = !nowOpen;
      ovToggle.setAttribute('aria-expanded', String(nowOpen));
      ovToggle.setAttribute('aria-label', nowOpen ? 'Hide briefing details' : 'Show briefing details');
      if (guid) {
        if (nowOpen) {
          newsState.expandedGuids.add(guid);
          newsState.expandedGuids.delete(`__closed:${guid}`);
        } else {
          newsState.expandedGuids.delete(guid);
          newsState.expandedGuids.add(`__closed:${guid}`);
        }
      }
    }
    return;
  }
  const tab = target.closest<HTMLElement>('[data-news-cat]');
  if (tab && newsState.view) {
    const nextCat = tab.dataset.newsCat || 'overview';
    if (nextCat === 'enforcement' && newsState.view.cat !== 'enforcement') {
      newsState.dolArchive = { loading: false, error: '', data: null };
    }
    setNewsView(newsTabTargetView(newsState.view, nextCat));
    return;
  }
  const qGrav = target.closest<HTMLElement>('[data-news-quick-gravity]');
  if (qGrav && newsState.view) {
    setNewsView({ ...newsState.view, cat: 'enforcement', gravity: qGrav.dataset.newsQuickGravity || '' }, { replace: true });
    return;
  }
  const qSec = target.closest<HTMLElement>('[data-news-quick-sec]');
  if (qSec && newsState.view) {
    setNewsView({ ...newsState.view, cat: 'enforcement', section: qSec.dataset.newsQuickSec || '' }, { replace: true });
    return;
  }
  const qState = target.closest<HTMLElement>('[data-news-quick-state]');
  if (qState && newsState.view) {
    setNewsView({ ...newsState.view, cat: 'enforcement', state: qState.dataset.newsQuickState || '' }, { replace: true });
    return;
  }
  const tog = target.closest<HTMLElement>('[data-news-toggle]');
  if (tog && newsState.view && tog.dataset.newsToggle) {
    const k = tog.dataset.newsToggle;
    setNewsView({ ...newsState.view, cat: 'enforcement', [k]: newsState.view[k] ? '' : '1' }, { replace: true });
    return;
  }
  const insAct = target.closest<HTMLButtonElement>('[data-ins-act="enrich"]');
  if (insAct) {
    const actNr = parseInt(insAct.dataset.actNr || '', 10);
    if (!Number.isNaN(actNr)) {
      insAct.disabled = true;
      const slot = document.getElementById('ins-status-slot');
      if (slot) slot.innerHTML = statPill('busy', 'Refreshing from DOL…');
      enrichInspection(actNr, state.routeSeq, true);
    }
    return;
  }
  const clipAct = target.closest<HTMLElement>('[data-ins-act="clip"]');
  if (clipAct) {
    clipCurrentInspection();
    return;
  }
  const act = target.closest<HTMLElement>('[data-news-act]');
  if (!act) return;
  const kind = act.dataset.newsAct;
  if (kind === 'refresh') refreshNewsCommand();
  else if (kind === 'reload') emit('route:refresh');
  else if (kind === 'more') loadMoreNews();
  else if (kind === 'dol-more' && newsState.dolArchive.data && newsState.view) {
    const prev = newsState.dolArchive.data;
    runDolArchiveSearch(
      { q: prev.query, mode: prev.mode, state: newsState.view.state, offset: prev.offset + prev.limit },
      state.routeSeq,
      true,
    );
  } else if (kind === 'search-all' && newsState.view) setNewsView({ ...newsState.view, cat: 'all' });
  else if (kind === 'toggle-facets') {
    newsState.facetsOpen = !newsState.facetsOpen;
    const drawer = document.getElementById('news-facets-drawer');
    if (drawer) drawer.hidden = !newsState.facetsOpen;
    act.setAttribute('aria-expanded', String(newsState.facetsOpen));
    act.classList.toggle('is-active', newsState.facetsOpen || Boolean(newsState.view && activeEnforcementFacetCount(newsState.view)));
    const svg = act.querySelector('svg:last-of-type');
    if (svg) svg.outerHTML = icon(newsState.facetsOpen ? 'chevronUp' : 'chevronDown');
  } else if (kind === 'toggle-dol') {
    newsState.dolOpen = !newsState.dolOpen;
    const panel = document.getElementById('dol-archive-panel');
    if (panel) panel.hidden = !newsState.dolOpen;
    act.setAttribute('aria-expanded', String(newsState.dolOpen));
    const dolActive = Boolean(newsState.view?.dol_q || newsState.dolArchive.data);
    act.classList.toggle('is-active', newsState.dolOpen || dolActive);
    const svg = act.querySelector('svg:last-of-type');
    if (svg) svg.outerHTML = icon(newsState.dolOpen ? 'chevronUp' : 'chevronDown');
    if (newsState.dolOpen) {
      panel?.querySelector<HTMLInputElement>('.dol-q-input')?.focus();
    }
  } else if (kind === 'clear-filter' && newsState.view && act.dataset.filterKey) {
    const key = act.dataset.filterKey;
    const patch: Record<string, string> = { [key]: '' };
    if (key === 'dol_q') {
      patch.dol_mode = '';
      newsState.dolArchive = { loading: false, error: '', data: null };
    }
    setNewsView({ ...newsState.view, ...patch }, { replace: true });
  } else if (kind === 'clear-all-filters' && newsState.view) {
    newsState.dolArchive = { loading: false, error: '', data: null };
    setNewsView({
      ...newsState.view,
      cfr_title: '', section: '', part: '', state: '', min_penalty: '', gravity: '',
      naics: '', gdc: '', fatality: '', jurisdiction: '', emphasis: '', dol_q: '', dol_mode: '',
    }, { replace: true });
  } else if (kind === 'expand-chips') {
    const row = act.closest('.news-chips');
    if (row) { row.classList.add('is-expanded'); act.remove(); }
  }
});

state.newsQTimer = null;

onView('input', (e) => {
  const target = e.target as HTMLInputElement | null;
  if (!target || target.id !== 'news-q' || !newsState.view) return;
  clearTimeout(state.newsQTimer as ReturnType<typeof setTimeout>);
  const q = target.value.trim();
  state.newsQTimer = setTimeout(() => {
    if (!newsState.view || q === newsState.view.q) return;
    const nextCat = q && newsState.view.cat === 'overview' ? 'all' : newsState.view.cat;
    setNewsView({ ...newsState.view, cat: nextCat, q }, { replace: true });
  }, 250);
});

onView('keydown', (e) => {
  const ke = e as KeyboardEvent;
  const target = e.target as HTMLElement | null;
  if (!target) return;
  if (target.id === 'news-q' && ke.key === 'Escape' && (target as HTMLInputElement).value) {
    (target as HTMLInputElement).value = '';
    if (newsState.view && newsState.view.q) setNewsView({ ...newsState.view, q: '' }, { replace: true });
    return;
  }
  const tab = target.closest<HTMLElement>('.news-tabs [role="tab"]');
  if (!tab) return;
  const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
  if (!keys.includes(ke.key)) return;
  ke.preventDefault();
  const tabs = [...dom.view.querySelectorAll<HTMLElement>('.news-tabs [role="tab"]')];
  const i = tabs.indexOf(tab);
  const next = ke.key === 'Home' ? 0 : ke.key === 'End' ? tabs.length - 1
    : (i + (ke.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
  tabs[next].focus();
});

onView('change', (e) => {
  const target = e.target as Element | null;
  const facet = target?.closest<HTMLSelectElement>('[data-news-facet]');
  if (!facet || !newsState.view || !facet.dataset.newsFacet) return;
  setNewsView({ ...newsState.view, [facet.dataset.newsFacet]: facet.value }, { replace: true });
});

onView('submit', (e) => {
  const form = (e.target as Element | null)?.closest<HTMLFormElement>('[data-dol-search]');
  if (!form || !newsState.view) return;
  e.preventDefault();
  const fd = new FormData(form);
  const q = String(fd.get('q') || '').trim();
  const mode = String(fd.get('mode') || 'employer').trim();
  if (!q) {
    form.querySelector<HTMLInputElement>('.dol-q-input')?.focus();
    showToast('Enter an employer, NAICS code, section, or substance to search DOL');
    return;
  }
  newsState.dolOpen = true;
  const next = { ...newsState.view, cat: 'enforcement', dol_q: q, dol_mode: mode };
  history.replaceState(null, '', newsHash(next));
  newsState.view = next;
  runDolArchiveSearch({ q, mode, state: next.state }, state.routeSeq, false);
});

on('news:refresh', () => refreshNewsCommand());
on('env:saved', () => { if (routeTarget() === 'news') emit('route:refresh'); });
