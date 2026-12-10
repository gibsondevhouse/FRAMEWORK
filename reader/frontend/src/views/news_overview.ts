import { NewsArticle, state } from '../state';
import {
  articleNewsTitle, extLink, fmtMoney, frDocumentNumber, inspectionActivityNr,
  linkifyNewsText, newsKicker, newsPartHref, newsSectionHref, titleInstalled,
} from '../core/news_format';
import { loadProjects, WorkspaceRecord } from '../core/projects_store';
import { fmtDate, joinSep } from '../components/ui';
import { escapeHtml, icon, safeHttpUrl } from '../dom';
import { fmt } from '../usage';

// --- Newsroom Overview (#/news): Situational-awareness briefing dashboard ---
//
// Passive triage front page: what released in the last 24h (or 7d / 30d window, with an
// honest fallback to the latest publishing day on quiet weekends/holidays), where it came
// from (agency + CFR framework provenance), what its deterministic impact or gravity is,
// upcoming effective/comment clocks across the store, and intersections with installed
// frameworks and Workspace-pinned sections.

export type OverviewWindowKey = '24h' | '7d' | '30d';

export const OVERVIEW_WINDOWS: ReadonlyArray<{ key: OverviewWindowKey; days: number; label: string; short: string }> = [
  { key: '24h', days: 1, label: 'Last 24 hours', short: '24h' },
  { key: '7d', days: 7, label: 'Last 7 days', short: '7d' },
  { key: '30d', days: 30, label: 'Last 30 days', short: '30d' },
];

export function windowDaysFor(win: string | null | undefined): number {
  const hit = OVERVIEW_WINDOWS.find(w => w.key === win);
  return hit ? hit.days : 1;
}

export function normalizeOverviewWindow(win: string | null | undefined): OverviewWindowKey {
  return win === '7d' || win === '30d' ? win : '24h';
}

function etIsoDay(d: Date): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(d);
    const y = parts.find(p => p.type === 'year')?.value;
    const m = parts.find(p => p.type === 'month')?.value;
    const day = parts.find(p => p.type === 'day')?.value;
    if (y && m && day) return `${y}-${m}-${day}`;
  } catch { /* fallback below */ }
  return d.toISOString().slice(0, 10);
}

export function synthesizeOverviewFromArticles(articles: NewsArticle[], days: number): NewsOverviewPayload {
  const now = new Date();
  const todayIso = etIsoDay(now);
  const todayMs = Date.parse(todayIso + 'T00:00:00Z');
  const winStart = new Date(todayMs - Math.max(1, days) * 86400000).toISOString().slice(0, 10);
  const latestPub = articles.reduce<string | null>((mx, a) => (!mx || a.published_at > mx ? a.published_at : mx), null);
  const strictItems = articles.filter(a => a.published_at >= winStart);
  const isQuiet = strictItems.length === 0 && Boolean(latestPub);
  const effectiveStart = isQuiet && latestPub ? latestPub : winStart;
  const winItems = articles.filter(a => a.published_at >= effectiveStart);

  const cats: Record<string, number> = { rules: 0, rulemaking: 0, notices: 0, public_inspection: 0, enforcement: 0 };
  const grav = { willful: 0, repeat: 0, serious: 0, gdc: 0, fatality: 0, total_penalty_usd: 0, max_penalty_usd: 0 };
  const agMap = new Map<string, OverviewAgencyBucket>();
  const cfrMap = new Map<number, { parts: Set<string>; articles: Set<string>; rules: Set<string> }>();
  const highlights: OverviewHighlight[] = [];
  let highImpactCount = 0;

  for (const a of winItems) {
    if (a.category in cats) cats[a.category] += 1;
    const reasons: string[] = [];
    let score = 0;
    const pen = a.penalty_usd || 0;
    if (a.category === 'enforcement') {
      score += 20;
      if (/fatality|catastrophe/i.test(a.title)) { score += 55; reasons.push('Fatality / Catastrophe'); grav.fatality += 1; }
      if (pen >= 100000) { score += 24; reasons.push('$100k+ penalty'); }
      else if (pen >= 50000) { score += 14; reasons.push('$50k+ penalty'); }
      if (pen > 0) {
        grav.total_penalty_usd += pen;
        if (pen > grav.max_penalty_usd) grav.max_penalty_usd = pen;
      }
    } else if (a.category === 'rules') {
      score += 50; reasons.push('Binding Final Rule');
    } else if (a.category === 'public_inspection') {
      score += 42; reasons.push('Public Inspection');
    } else if (a.category === 'rulemaking') {
      score += 28; reasons.push('Proposed Rule');
    } else {
      score += 10; reasons.push('Agency Notice');
    }
    if ((a.cfr_parts || []).length >= 3) { score += 14; reasons.push(`${a.cfr_parts!.length} CFR parts`); }
    const tier: OverviewHighlight['impact_tier'] = score >= 65 ? 'critical' : score >= 42 ? 'high' : score >= 25 ? 'moderate' : 'routine';
    if (tier === 'critical' || tier === 'high') highImpactCount += 1;

    const rawAg = a.source === 'dol_osha' ? 'OSHA' : (a.agency || 'Federal Register').replace(/-/g, ' ');
    const shortAg = a.source === 'dol_osha' ? 'OSHA' : rawAg.length <= 16 ? rawAg : rawAg.split(/\s+/).map(w => w[0]?.toUpperCase() || '').join('').slice(0, 6);
    const agKey = a.source === 'dol_osha' ? 'dol_osha' : (a.agency || 'fr');
    const prevAg = agMap.get(agKey) || {
      key: agKey, agency: a.agency || '', source: a.source || '', short_label: shortAg, label: rawAg,
      count: 0, rules_count: 0, proposed_count: 0, enforcement_count: 0, high_impact_count: 0,
      top_cfr_title: a.cfr_parts?.[0]?.title ?? (a.category === 'enforcement' ? 29 : null),
    };
    prevAg.count += 1;
    if (a.category === 'rules') prevAg.rules_count += 1;
    if (a.category === 'rulemaking') prevAg.proposed_count += 1;
    if (a.category === 'enforcement') prevAg.enforcement_count += 1;
    if (tier === 'critical' || tier === 'high') prevAg.high_impact_count += 1;
    agMap.set(agKey, prevAg);

    const guid = a.guid || a.title;
    for (const p of a.cfr_parts || []) {
      const rec = cfrMap.get(p.title) || { parts: new Set<string>(), articles: new Set<string>(), rules: new Set<string>() };
      rec.parts.add(String(p.part));
      rec.articles.add(guid);
      if (a.category === 'rules') rec.rules.add(guid);
      cfrMap.set(p.title, rec);
    }
    highlights.push({ ...a, agency_short: shortAg, agency_label: rawAg, impact_score: score, impact_tier: tier, impact_reasons: reasons });
  }

  highlights.sort((x, y) => y.impact_score - x.impact_score || y.published_at.localeCompare(x.published_at));
  const horizonIso = new Date(todayMs + 45 * 86400000).toISOString().slice(0, 10);
  const deadlines: OverviewDeadline[] = [];
  for (const a of articles) {
    const pairs: Array<[string | null | undefined, OverviewDeadline['kind']]> = [
      [a.scheduled_on, 'publish'], [a.comments_close_on, 'comments'], [a.effective_on, 'effective'],
    ];
    for (const [dt, kind] of pairs) {
      const dStr = dt?.slice(0, 10);
      if (dStr && dStr >= todayIso && dStr <= horizonIso) {
        const daysUntil = Math.max(0, Math.round((Date.parse(dStr + 'T00:00:00Z') - Date.parse(todayIso + 'T00:00:00Z')) / 86400000));
        deadlines.push({
          kind, date: dStr, days_until: daysUntil, guid: a.guid || '', title: a.title,
          category: a.category, agency_short: a.source === 'dol_osha' ? 'OSHA' : (a.agency || 'FR').replace(/-/g, ' '),
          citation: a.citation, cfr_parts: a.cfr_parts,
        });
      }
    }
  }
  deadlines.sort((x, y) => x.days_until - y.days_until);

  return {
    days, as_of: todayIso, window_start: winStart, effective_start: effectiveStart,
    is_quiet_window: isQuiet, latest_published_at: latestPub,
    totals: {
      window_count: winItems.length, strict_window_count: strictItems.length, store_total: articles.length,
      high_impact_count: highImpactCount, total_penalty_usd: grav.total_penalty_usd, categories: cats,
    },
    by_agency: [...agMap.values()].sort((x, y) => y.count - x.count).slice(0, 10),
    by_cfr_title: [...cfrMap.entries()].map(([title_num, v]) => ({
      title_num, article_count: v.articles.size, part_count: v.parts.size, rules_count: v.rules.size,
    })).sort((x, y) => y.article_count - x.article_count).slice(0, 12),
    gravity: grav,
    deadlines: deadlines.slice(0, 10),
    highlights: highlights.slice(0, 10),
    agenda_pulse: { installed: false, edition: null, major_active_count: 0, major_rules: [] },
  };
}

export interface OverviewHighlight extends NewsArticle {
  agency_short?: string;
  agency_label?: string;
  impact_score: number;
  impact_tier: 'critical' | 'high' | 'moderate' | 'routine';
  impact_reasons: string[];
}

export interface OverviewAgencyBucket {
  key: string;
  agency: string;
  source: string;
  short_label: string;
  label: string;
  count: number;
  rules_count: number;
  proposed_count: number;
  enforcement_count: number;
  high_impact_count: number;
  top_cfr_title: number | null;
}

export interface OverviewCfrBucket {
  title_num: number;
  article_count: number;
  part_count: number;
  rules_count: number;
}

export interface OverviewDeadline {
  kind: 'effective' | 'comments' | 'publish';
  date: string;
  days_until: number;
  guid: string;
  title: string;
  category: string;
  agency_short: string;
  citation?: string | null;
  cfr_parts?: Array<{ title: number; part: string | number }>;
}

export interface OverviewAgendaRule {
  rin: string;
  edition: string;
  parent_acronym?: string | null;
  agency_acronym?: string | null;
  title: string;
  stage?: string | null;
  priority?: string | null;
}

export interface NewsOverviewPayload {
  days: number;
  as_of: string;
  window_start: string;
  effective_start: string;
  is_quiet_window: boolean;
  latest_published_at: string | null;
  totals: {
    window_count: number;
    strict_window_count: number;
    store_total: number;
    high_impact_count: number;
    total_penalty_usd: number;
    categories: Record<string, number>;
  };
  by_agency: OverviewAgencyBucket[];
  by_cfr_title: OverviewCfrBucket[];
  gravity: {
    willful: number;
    repeat: number;
    serious: number;
    gdc: number;
    fatality: number;
    total_penalty_usd: number;
    max_penalty_usd: number;
  };
  deadlines: OverviewDeadline[];
  highlights: OverviewHighlight[];
  agenda_pulse: {
    installed: boolean;
    edition: string | null;
    major_active_count: number;
    major_rules: OverviewAgendaRule[];
  };
}

export interface RelevanceMatch {
  touchesInstalled: boolean;
  workspaceNames: string[];
}

export function buildWorkspacePinIndex(projects: ReadonlyArray<WorkspaceRecord>): {
  sectionsByTitle: Map<number, Map<string, string[]>>;
  partsByTitle: Map<number, Map<string, string[]>>;
} {
  const sectionsByTitle = new Map<number, Map<string, string[]>>();
  const partsByTitle = new Map<number, Map<string, string[]>>();
  for (const proj of projects) {
    for (const sec of proj.sections || []) {
      const t = Number(sec.title) || 0;
      if (t <= 0) continue;
      if (sec.id) {
        let sm = sectionsByTitle.get(t);
        if (!sm) { sm = new Map(); sectionsByTitle.set(t, sm); }
        const cur = sm.get(sec.id) || [];
        if (!cur.includes(proj.name)) cur.push(proj.name);
        sm.set(sec.id, cur);
      }
      const partId = sec.part || (sec.id && sec.id.includes('.') ? sec.id.split('.')[0] : '');
      if (partId) {
        let pm = partsByTitle.get(t);
        if (!pm) { pm = new Map(); partsByTitle.set(t, pm); }
        const cur = pm.get(String(partId)) || [];
        if (!cur.includes(proj.name)) cur.push(proj.name);
        pm.set(String(partId), cur);
      }
    }
  }
  return { sectionsByTitle, partsByTitle };
}

export function matchArticleRelevance(
  a: Pick<NewsArticle, 'category' | 'title_num' | 'cfr_parts' | 'sections'>,
  pinIndex: ReturnType<typeof buildWorkspacePinIndex>,
): RelevanceMatch {
  const defaultTitle = articleNewsTitle(a as NewsArticle);
  let touchesInstalled = false;
  const ws = new Set<string>();

  for (const p of a.cfr_parts || []) {
    if (titleInstalled(p.title)) touchesInstalled = true;
    const hit = pinIndex.partsByTitle.get(p.title)?.get(String(p.part));
    if (hit) for (const name of hit) ws.add(name);
  }
  for (const s of a.sections || []) {
    if (titleInstalled(defaultTitle)) touchesInstalled = true;
    const hit = pinIndex.sectionsByTitle.get(defaultTitle)?.get(s);
    if (hit) for (const name of hit) ws.add(name);
  }
  if (a.category === 'enforcement' && titleInstalled(29)) {
    touchesInstalled = true;
  }
  return { touchesInstalled, workspaceNames: [...ws] };
}

const CFR_TITLE_NAMES: Record<number, string> = {
  3: 'The President',
  5: 'Administrative Personnel (OPM)',
  11: 'Federal Elections (FEC)',
  12: 'Banks & Banking',
  15: 'Commerce & Foreign Trade',
  17: 'Commodity & Securities (SEC/CFTC)',
  21: 'Food & Drugs (FDA)',
  26: 'Internal Revenue (IRS)',
  29: 'Labor (DOL/OSHA)',
  31: 'Money & Finance (Treasury/FinCEN)',
  38: 'Pensions & Veterans’ Relief (VA)',
  40: 'Protection of Environment (EPA)',
  42: 'Public Health (HHS/CMS)',
  48: 'Federal Acquisition (FAR)',
  49: 'Transportation (DOT)',
};

function cfrTitleName(titleNum: number): string {
  const inst = state.installedTitles.find(t => t.title === titleNum);
  return inst?.name || CFR_TITLE_NAMES[titleNum] || `Title ${titleNum}`;
}

function articleHref(a: Pick<NewsArticle, 'category' | 'guid' | 'link'>): { href: string; external: boolean } {
  const actNr = inspectionActivityNr(a);
  if (actNr) return { href: `#/news/inspection/${actNr}`, external: false };
  const frDoc = frDocumentNumber(a);
  if (frDoc) return { href: `#/news/fr/${encodeURIComponent(frDoc)}`, external: false };
  const ext = safeHttpUrl(a.link);
  return { href: ext || '#/news?cat=all', external: Boolean(ext) };
}

function tierLabel(tier: OverviewHighlight['impact_tier']): string {
  if (tier === 'critical') return 'High gravity';
  if (tier === 'high') return 'High impact';
  if (tier === 'moderate') return 'Notable';
  return 'Routine';
}

function categoryRefTier(cat: string): string {
  if (cat === 'rules' || cat === 'rulemaking' || cat === 'public_inspection') return 'fr';
  if (cat === 'enforcement') return 'cfr';
  return 'uninstalled';
}

function windowSwitchHtml(win: OverviewWindowKey): string {
  const idx = Math.max(0, OVERVIEW_WINDOWS.findIndex(w => w.key === win));
  return `
    <div class="ov-seg" role="group" aria-label="Release window" style="--seg-idx:${idx};--seg-count:${OVERVIEW_WINDOWS.length}">
      <span class="ov-seg-thumb" aria-hidden="true"></span>
      ${OVERVIEW_WINDOWS.map(w => {
        const on = w.key === win;
        return `<button type="button" class="ov-seg-btn${on ? ' is-on' : ''}" data-ov-win="${w.key}" aria-pressed="${on}">${escapeHtml(w.label)}</button>`;
      }).join('')}
    </div>`;
}

function scopeSwitchHtml(onlyMine: boolean, installedCount: number): string {
  if (installedCount <= 0) return '';
  return `
    <div class="ov-seg ov-seg-scope" role="group" aria-label="Framework scope" style="--seg-idx:${onlyMine ? 1 : 0};--seg-count:2">
      <span class="ov-seg-thumb" aria-hidden="true"></span>
      <button type="button" class="ov-seg-btn${!onlyMine ? ' is-on' : ''}" data-ov-scope="all" aria-pressed="${!onlyMine}">All federal</button>
      <button type="button" class="ov-seg-btn${onlyMine ? ' is-on' : ''}" data-ov-scope="mine" aria-pressed="${onlyMine}">My frameworks</button>
    </div>`;
}

function stackedCategoryBarHtml(cats: Record<string, number>, total: number): string {
  if (total <= 0) return '<div class="ov-cat-bar is-empty" aria-hidden="true"></div>';
  const segs: Array<{ key: string; label: string; count: number }> = [
    { key: 'rules', label: 'Final rules', count: cats.rules || 0 },
    { key: 'rulemaking', label: 'Proposed rules', count: cats.rulemaking || 0 },
    { key: 'public_inspection', label: 'Public inspection', count: cats.public_inspection || 0 },
    { key: 'enforcement', label: 'Enforcement', count: cats.enforcement || 0 },
    { key: 'notices', label: 'Notices', count: cats.notices || 0 },
  ].filter(s => s.count > 0);
  return `<div class="ov-cat-bar" aria-hidden="true">${segs.map(s => {
    const pct = Math.max(4, Math.round((s.count / total) * 100));
    return `<span class="ov-cat-seg" data-cat="${s.key}" style="flex-grow:${pct}" title="${escapeHtml(`${s.label}: ${s.count}`)}"></span>`;
  }).join('')}</div>`;
}

function dispatchRowHtml(
  h: OverviewHighlight,
  rel: RelevanceMatch,
  expanded: boolean,
  idx: number,
): string {
  const guid = h.guid || `item-${idx}`;
  const collapseId = `ov-collapse-${idx}`;
  const { href, external } = articleHref(h);
  const extAttrs = external ? ' target="_blank" rel="noopener noreferrer"' : '';
  const defaultTitle = articleNewsTitle(h);

  const cfrSummary = (h.cfr_parts || []).slice(0, 2).map(p => `${p.title} CFR ${p.part}`).join(', ');
  const whereBits = [
    h.agency_short || h.agency || 'Federal Register',
    h.category === 'enforcement' && h.state ? [h.city, h.state].filter(Boolean).join(', ') : cfrSummary,
    fmtDate(h.published_at),
  ].filter(Boolean);

  const badges: string[] = [];
  for (const r of (h.impact_reasons || []).slice(0, 3)) {
    badges.push(`<span class="ov-tag" data-tier="${escapeHtml(h.impact_tier)}">${escapeHtml(r)}</span>`);
  }
  if (rel.workspaceNames.length) {
    badges.push(`<span class="ov-tag is-ws" title="${escapeHtml(`Pinned in ${rel.workspaceNames.join(', ')}`)}">${icon('bookmark')} ${escapeHtml(rel.workspaceNames[0])}</span>`);
  } else if (rel.touchesInstalled) {
    badges.push('<span class="ov-tag is-installed">Installed code</span>');
  }

  const takeaways = (h.takeaways || []).map(t =>
    `<dt>${escapeHtml(t.label)}</dt><dd>${linkifyNewsText(t.text, defaultTitle)}</dd>`
  ).join('');

  const chips: string[] = [];
  for (const p of (h.cfr_parts || []).slice(0, 5)) {
    const dim = !titleInstalled(p.title);
    chips.push(`<a class="citation-chip${dim ? ' is-dim' : ''}" data-ref-tier="${dim ? 'uninstalled' : 'cfr'}" href="${newsPartHref(p.title, p.part)}">${p.title} CFR Part ${escapeHtml(String(p.part))}</a>`);
  }
  for (const s of (h.sections || []).slice(0, 4)) {
    const dim = !titleInstalled(defaultTitle);
    chips.push(`<a class="citation-chip${dim ? ' is-dim' : ''}" data-ref-tier="${dim ? 'uninstalled' : 'cfr'}" href="${newsSectionHref(defaultTitle, s)}">§ ${escapeHtml(s)}</a>`);
  }

  const actNr = inspectionActivityNr(h);
  const frDoc = !actNr ? frDocumentNumber(h) : null;
  const primaryBtn = actNr
    ? `<a class="btn btn-sm btn-accent" href="#/news/inspection/${actNr}">${icon('file')} Open case file</a>`
    : frDoc
      ? `<a class="btn btn-sm btn-accent" href="#/news/fr/${encodeURIComponent(frDoc)}">${icon('file')} Read preamble</a>`
      : extLink(h.link, `${icon('external')} Source filing`);
  const firstSec = (h.sections || [])[0];
  const firstPart = (h.cfr_parts || [])[0];
  const codeBtn = firstSec
    ? `<a class="btn btn-sm" href="${newsSectionHref(defaultTitle, firstSec)}">${icon('book')} Open § ${escapeHtml(firstSec)}</a>`
    : firstPart
      ? `<a class="btn btn-sm" href="${newsPartHref(firstPart.title, firstPart.part)}">${icon('book')} Open ${firstPart.title} CFR Part ${escapeHtml(String(firstPart.part))}</a>`
      : '';

  return `
    <article class="ov-dispatch-row" data-state="${expanded ? 'open' : 'closed'}" data-tier="${escapeHtml(h.impact_tier)}" data-cat="${escapeHtml(h.category)}" style="--stagger:${Math.min(idx, 6)}">
      <div class="ov-dispatch-main">
        <div class="ov-dispatch-meta">
          <span class="ov-cat-pip" data-cat="${escapeHtml(h.category)}" aria-hidden="true"></span>
          <span class="ov-kicker">${escapeHtml(newsKicker(h))}</span>
          <span class="sep" aria-hidden="true">·</span>
          <span class="ov-where">${escapeHtml(whereBits.join(' · '))}</span>
          ${h.penalty_usd ? `<span class="ov-figure">${escapeHtml(fmtMoney(h.penalty_usd))}</span>` : `<span class="ov-tier-word" data-tier="${escapeHtml(h.impact_tier)}">${escapeHtml(tierLabel(h.impact_tier))}</span>`}
        </div>
        <div class="ov-dispatch-head">
          <h3 class="ov-dispatch-title"><a href="${escapeHtml(href)}"${extAttrs}>${escapeHtml(h.title)}</a></h3>
          <button type="button" class="ov-expand-btn" data-ov-toggle="${escapeHtml(guid)}"
            aria-expanded="${expanded}" aria-controls="${collapseId}"
            aria-label="${expanded ? 'Hide briefing details' : 'Show briefing details'}">
            <span>Details</span>${icon('chevronDown')}
          </button>
        </div>
        ${badges.length ? `<div class="ov-tags">${badges.join('')}</div>` : ''}
      </div>
      <div class="ov-collapse" id="${collapseId}"${expanded ? '' : ' inert'}>
        <div class="ov-collapse-inner">
          <div class="ov-collapse-body">
            ${takeaways ? `<dl class="news-takeaways ov-takeaways">${takeaways}</dl>` : ''}
            ${chips.length ? `<div class="news-chips">${chips.join('')}</div>` : ''}
            <div class="ov-collapse-acts">${primaryBtn}${codeBtn}</div>
          </div>
        </div>
      </div>
    </article>`;
}

function provenanceSectionHtml(ov: NewsOverviewPayload): string {
  const agencies = ov.by_agency || [];
  const titles = ov.by_cfr_title || [];
  const maxAg = Math.max(1, ...agencies.map(a => a.count));
  const maxTitle = Math.max(1, ...titles.map(t => t.article_count));

  const agencyRows = agencies.slice(0, 6).map((a, i) => {
    const ratio = Math.max(0.06, Math.min(1, a.count / maxAg)).toFixed(3);
    const drillHref = a.source === 'dol_osha'
      ? '#/news?cat=enforcement'
      : a.top_cfr_title
        ? `#/news?cat=all&cfr_title=${a.top_cfr_title}`
        : `#/news?cat=all&q=${encodeURIComponent(a.short_label)}`;
    const subBits = [
      a.rules_count ? `${a.rules_count} final` : '',
      a.proposed_count ? `${a.proposed_count} proposed` : '',
      a.enforcement_count ? `${a.enforcement_count} enforcement` : '',
      a.top_cfr_title ? `${a.top_cfr_title} CFR` : '',
    ].filter(Boolean).join(' · ');
    return `
      <a class="ov-meter-row" href="${drillHref}" style="--stagger:${i}">
        <div class="ov-meter-top">
          <span class="ov-meter-name"><strong>${escapeHtml(a.short_label)}</strong>${a.label && a.label !== a.short_label ? ` <span class="ov-meter-sub">${escapeHtml(a.label)}</span>` : ''}</span>
          <span class="ov-meter-val">${fmt(a.count)}</span>
        </div>
        <div class="ov-meter-track" aria-hidden="true"><span class="ov-meter-fill" data-source="${escapeHtml(a.source)}" style="--meter:${ratio}"></span></div>
        ${subBits ? `<div class="ov-meter-foot">${escapeHtml(subBits)}</div>` : ''}
      </a>`;
  }).join('');

  const titleRows = titles.slice(0, 6).map((t, i) => {
    const installed = titleInstalled(t.title_num);
    const ratio = Math.max(0.06, Math.min(1, t.article_count / maxTitle)).toFixed(3);
    return `
      <a class="ov-meter-row" href="#/news?cat=all&cfr_title=${t.title_num}" style="--stagger:${i}">
        <div class="ov-meter-top">
          <span class="ov-meter-name">
            <span class="tier-pip" data-ref-tier="${installed ? 'cfr' : 'uninstalled'}" aria-hidden="true"></span>
            <strong>${t.title_num} CFR</strong>
            <span class="ov-meter-sub">${escapeHtml(cfrTitleName(t.title_num))}${installed ? ' · Installed' : ''}</span>
          </span>
          <span class="ov-meter-val">${fmt(t.article_count)}</span>
        </div>
        <div class="ov-meter-track" aria-hidden="true"><span class="ov-meter-fill${installed ? ' is-installed' : ''}" style="--meter:${ratio}"></span></div>
        <div class="ov-meter-foot">${escapeHtml([
          t.part_count ? `${t.part_count} ${t.part_count === 1 ? 'part' : 'parts'} cited` : '',
          t.rules_count ? `${t.rules_count} final ${t.rules_count === 1 ? 'rule' : 'rules'}` : '',
        ].filter(Boolean).join(' · ') || 'Referenced in filings')}</div>
      </a>`;
  }).join('');

  return `
    <section class="ov-col" aria-labelledby="ov-prov-h">
      <header class="ov-sec-head">
        <h2 class="ov-sec-title" id="ov-prov-h">Where It’s From</h2>
        <span class="ov-sec-meta">Issuing agencies &amp; affected CFR titles</span>
      </header>
      ${agencyRows ? `<div class="ov-sub-group"><h3 class="ov-sub-label">By Agency</h3><div class="ov-meter-list">${agencyRows}</div></div>`
        : '<p class="ins-muted">No agency activity in this window.</p>'}
      ${titleRows ? `<div class="ov-sub-group"><h3 class="ov-sub-label">Affected Federal Code</h3><div class="ov-meter-list">${titleRows}</div></div>` : ''}
    </section>`;
}

function clocksAndGravitySectionHtml(ov: NewsOverviewPayload, dolConfigured: boolean): string {
  const deadlines = ov.deadlines || [];
  const grav = ov.gravity;
  const ag = ov.agenda_pulse;

  const kindLabel = (k: OverviewDeadline['kind']) =>
    k === 'publish' ? 'Publishes' : k === 'comments' ? 'Comments close' : 'Takes effect';
  const countdownText = (d: number) =>
    d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : `In ${d}d`;

  const deadlineRows = deadlines.slice(0, 6).map(d => {
    const frDoc = /^fr:([A-Za-z0-9._-]+)$/.exec(d.guid)?.[1];
    const href = d.category === 'public_inspection'
      ? '#/news?cat=public_inspection'
      : frDoc ? `#/news/fr/${encodeURIComponent(frDoc)}` : '#/news?cat=rules';
    return `
      <a class="ov-clock-row" href="${href}" data-clock-kind="${escapeHtml(d.kind)}">
        <span class="ov-clock-badge${d.days_until <= 7 ? ' is-urgent' : ''}">${escapeHtml(countdownText(d.days_until))}</span>
        <span class="ov-clock-body">
          <span class="ov-clock-title">${escapeHtml(d.title)}</span>
          <span class="ov-clock-meta">${escapeHtml([kindLabel(d.kind) + ' ' + fmtDate(d.date), d.agency_short, d.citation || ''].filter(Boolean).join(' · '))}</span>
        </span>
      </a>`;
  }).join('');

  const hasEnforcement = grav.willful || grav.repeat || grav.serious || grav.gdc || grav.fatality || grav.total_penalty_usd > 0;
  const gravityBlock = hasEnforcement ? `
    <div class="ov-sub-group">
      <div class="ov-sub-head">
        <h3 class="ov-sub-label">Enforcement Gravity</h3>
        <a class="inline-link" href="#/news?cat=enforcement">Open Enforcement ${icon('chevronRight')}</a>
      </div>
      <div class="ov-grav-grid">
        <a class="ov-grav-cell${grav.fatality ? ' is-alert' : ''}" href="#/news?cat=enforcement&fatality=1">
          <span class="ov-grav-val">${fmt(grav.fatality)}</span>
          <span class="ov-grav-lbl">Fatality / Catastrophe</span>
        </a>
        <a class="ov-grav-cell${grav.willful ? ' is-alert' : ''}" href="#/news?cat=enforcement&gravity=W">
          <span class="ov-grav-val">${fmt(grav.willful)}</span>
          <span class="ov-grav-lbl">Willful Citations</span>
        </a>
        <a class="ov-grav-cell" href="#/news?cat=enforcement&gravity=R">
          <span class="ov-grav-val">${fmt(grav.repeat)}</span>
          <span class="ov-grav-lbl">Repeat Citations</span>
        </a>
        <a class="ov-grav-cell" href="#/news?cat=enforcement&gdc=1">
          <span class="ov-grav-val">${fmt(grav.gdc)}</span>
          <span class="ov-grav-lbl">5(a)(1) General Duty</span>
        </a>
      </div>
    </div>` : (!dolConfigured ? `
    <div class="ov-sub-group">
      <div class="ov-note-row">
        <span>Enforcement gravity metrics activate with a free DOL Open Data key.</span>
        <button type="button" class="inline-link" data-open-env="dol_api_key">Configure DOL key ${icon('chevronRight')}</button>
      </div>
    </div>` : '');

  const agendaBlock = ag?.installed && ag.major_active_count > 0 ? `
    <div class="ov-sub-group">
      <div class="ov-sub-head">
        <h3 class="ov-sub-label">Unified Agenda · ${fmt(ag.major_active_count)} Active Major Rules</h3>
        <a class="inline-link" href="#/news?cat=agenda">Browse Agenda ${icon('chevronRight')}</a>
      </div>
      <div class="ov-clock-list">
        ${ag.major_rules.slice(0, 3).map(r => `
          <a class="ov-clock-row" href="#/news/agenda/${encodeURIComponent(r.rin)}">
            <span class="ov-clock-badge is-major">Major</span>
            <span class="ov-clock-body">
              <span class="ov-clock-title">${escapeHtml(r.title)}</span>
              <span class="ov-clock-meta">${escapeHtml([r.rin, r.parent_acronym || r.agency_acronym || '', r.stage || ''].filter(Boolean).join(' · '))}</span>
            </span>
          </a>`).join('')}
      </div>
    </div>` : '';

  return `
    <section class="ov-col" aria-labelledby="ov-clock-h">
      <header class="ov-sec-head">
        <h2 class="ov-sec-title" id="ov-clock-h">Clocks &amp; Gravity</h2>
        <span class="ov-sec-meta">Upcoming effective dates, comment closures &amp; severity</span>
      </header>
      <div class="ov-sub-group">
        <h3 class="ov-sub-label">Imminent Federal Register Clocks (Next 45d)</h3>
        ${deadlineRows ? `<div class="ov-clock-list">${deadlineRows}</div>`
          : '<p class="ins-muted">No upcoming effective dates or comment deadlines in the next 45 days.</p>'}
      </div>
      ${gravityBlock}
      ${agendaBlock}
    </section>`;
}

export function renderNewsOverviewBodyHtml(opts: {
  overview: NewsOverviewPayload;
  win: OverviewWindowKey;
  onlyMine: boolean;
  expandedGuids: ReadonlySet<string>;
  dolConfigured: boolean;
}): string {
  const { overview: ov, win, onlyMine, expandedGuids, dolConfigured } = opts;
  const projects = loadProjects();
  const pinIndex = buildWorkspacePinIndex(projects);
  const installedCount = state.installedTitles.length;

  const annotated = (ov.highlights || []).map(h => ({
    item: h,
    rel: matchArticleRelevance(h, pinIndex),
  }));
  const relevantHighlightCount = annotated.filter(x => x.rel.touchesInstalled || x.rel.workspaceNames.length > 0).length;
  const installedCfrWindowCount = (ov.by_cfr_title || [])
    .filter(t => titleInstalled(t.title_num))
    .reduce((acc, t) => acc + t.article_count, 0);
  const myScopeCount = Math.max(installedCfrWindowCount, relevantHighlightCount);

  const visibleHighlights = onlyMine
    ? annotated.filter(x => x.rel.touchesInstalled || x.rel.workspaceNames.length > 0)
    : annotated;

  const winMeta = OVERVIEW_WINDOWS.find(w => w.key === win) || OVERVIEW_WINDOWS[0];
  const cats = ov.totals.categories || {};
  const totalInWin = ov.totals.window_count;

  const quietBanner = ov.is_quiet_window && ov.latest_published_at ? `
    <div class="ov-quiet-banner" role="status">
      <span class="ov-quiet-dot" aria-hidden="true"></span>
      <span class="ov-quiet-text"><strong>0 releases in the ${escapeHtml(winMeta.label.toLowerCase())}</strong> (weekend / federal publishing pause) · showing the latest publishing day (<strong>${escapeHtml(fmtDate(ov.latest_published_at))}</strong>, ${fmt(totalInWin)} ${totalInWin === 1 ? 'item' : 'items'}).</span>
      ${win === '24h' ? '<button type="button" class="inline-link" data-ov-win="7d">Switch to 7 days</button>' : ''}
    </div>` : '';

  const nearestClock = ov.deadlines?.[0];
  const clockSub = nearestClock
    ? `${escapeHtml(nearestClock.agency_short)} · ${nearestClock.days_until === 0 ? 'today' : `in ${nearestClock.days_until}d`}`
    : 'Next 45 days';

  const catSummary = joinSep([
    cats.rules ? `<a class="metric-link" href="#/news?cat=rules">${fmt(cats.rules)} final</a>` : '',
    cats.rulemaking ? `<a class="metric-link" href="#/news?cat=rulemaking">${fmt(cats.rulemaking)} proposed</a>` : '',
    cats.public_inspection ? `<a class="metric-link" href="#/news?cat=public_inspection">${fmt(cats.public_inspection)} on deck</a>` : '',
    cats.enforcement ? `<a class="metric-link" href="#/news?cat=enforcement">${fmt(cats.enforcement)} enforcement</a>` : '',
    cats.notices ? `<a class="metric-link" href="#/news?cat=notices">${fmt(cats.notices)} notices</a>` : '',
  ].filter(Boolean));

  const highSubBits = [
    cats.rules ? `${fmt(cats.rules)} binding ${cats.rules === 1 ? 'rule' : 'rules'}` : '',
    ov.gravity.willful + ov.gravity.fatality > 0 ? `${fmt(ov.gravity.willful + ov.gravity.fatality)} willful/fatality` : '',
    ov.totals.total_penalty_usd > 0 ? `${fmtMoney(ov.totals.total_penalty_usd)} penalties` : '',
  ].filter(Boolean).join(' · ') || 'Scored from record fields';

  const fwSub = installedCount > 0
    ? `${installedCount} installed CFR ${installedCount === 1 ? 'title' : 'titles'}${projects.length ? ` · ${projects.length} ${projects.length === 1 ? 'workspace' : 'workspaces'}` : ''}`
    : '<a class="metric-link" href="#/library">Install frameworks in Library</a>';

  return `
      ${quietBanner}
      <section class="ov-pulse-strip" aria-label="Situational summary">
        <div class="ov-pulse-cell">
          <span class="ov-pulse-lbl">${escapeHtml(ov.is_quiet_window ? 'Latest Publishing Batch' : winMeta.label)}</span>
          <span class="ov-pulse-val">${fmt(totalInWin)} <span class="ov-pulse-unit">${totalInWin === 1 ? 'release' : 'releases'}</span></span>
          ${stackedCategoryBarHtml(cats, totalInWin)}
          <span class="ov-pulse-sub">${catSummary || 'No releases in window'}</span>
        </div>
        <div class="ov-pulse-cell${ov.totals.high_impact_count > 0 ? ' is-accent' : ''}">
          <span class="ov-pulse-lbl">High Impact &amp; Gravity</span>
          <span class="ov-pulse-val">${fmt(ov.totals.high_impact_count)} <span class="ov-pulse-unit">priority</span></span>
          <span class="ov-pulse-sub">${escapeHtml(highSubBits)}</span>
        </div>
        <div class="ov-pulse-cell${nearestClock && nearestClock.days_until <= 7 ? ' is-warn' : ''}">
          <span class="ov-pulse-lbl">Imminent Clocks</span>
          <span class="ov-pulse-val">${fmt(ov.deadlines.length)} <span class="ov-pulse-unit">upcoming</span></span>
          <span class="ov-pulse-sub">${clockSub}</span>
        </div>
        <div class="ov-pulse-cell">
          <span class="ov-pulse-lbl">Your Frameworks</span>
          <span class="ov-pulse-val">${fmt(myScopeCount)} <span class="ov-pulse-unit">affecting code</span></span>
          <span class="ov-pulse-sub">${fwSub}</span>
        </div>
      </section>

      <section class="ov-dispatch" aria-labelledby="ov-dispatch-h">
        <header class="ov-sec-head">
          <div>
            <h2 class="ov-sec-title" id="ov-dispatch-h">Priority Dispatch</h2>
            <p class="ov-sec-desc">Ranked by binding legal effect, CFR breadth, deadline urgency, and enforcement gravity.</p>
          </div>
          <span class="ov-sec-meta">${fmt(visibleHighlights.length)} shown</span>
        </header>
        ${visibleHighlights.length
          ? `<div class="ov-dispatch-list">${visibleHighlights.slice(0, 8).map((x, idx) => {
              const g = x.item.guid || `item-${idx}`;
              const isOpen = expandedGuids.has(g) || (idx === 0 && !expandedGuids.has(`__closed:${g}`));
              return dispatchRowHtml(x.item, x.rel, isOpen, idx);
            }).join('')}</div>`
          : `<div class="empty-state ov-empty"><h3>${onlyMine ? 'No priority items touched your installed frameworks in this window' : 'No releases in this window'}</h3>
              <p>${onlyMine ? 'Switch back to All federal or widen the release window to 30 days.' : 'Check for updates or widen the release window.'}</p>
              ${onlyMine ? '<button type="button" class="btn btn-sm" data-ov-scope="all">Show all federal releases</button>' : ''}</div>`}
      </section>

      <div class="ov-matrix">
        ${provenanceSectionHtml(ov)}
        ${clocksAndGravitySectionHtml(ov, dolConfigured)}
      </div>`;
}

export function renderNewsOverviewHtml(opts: {
  overview: NewsOverviewPayload;
  win: OverviewWindowKey;
  onlyMine: boolean;
  expandedGuids: ReadonlySet<string>;
  dolConfigured: boolean;
}): string {
  const { overview: ov, win, onlyMine } = opts;
  const installedCount = state.installedTitles.length;
  return `
    <div class="ov-desk" id="ov-stage">
      <div class="ov-toolbar" id="ov-toolbar">
        <div class="ov-toolbar-left">
          ${windowSwitchHtml(win)}
          ${scopeSwitchHtml(onlyMine, installedCount)}
        </div>
        <a class="inline-link ov-all-link" id="ov-all-link" href="#/news?cat=all">Browse chronological feed (${fmt(ov.totals.store_total)}) ${icon('arrowRight')}</a>
      </div>
      <div class="ov-body" id="ov-body">
        ${renderNewsOverviewBodyHtml(opts)}
      </div>
    </div>`;
}

export function syncOverviewToolbarDom(root: ParentNode, win: OverviewWindowKey, onlyMine: boolean): void {
  const winIdx = Math.max(0, OVERVIEW_WINDOWS.findIndex(w => w.key === win));
  const winSeg = root.querySelector<HTMLElement>('.ov-seg:not(.ov-seg-scope)');
  if (winSeg) {
    winSeg.style.setProperty('--seg-idx', String(winIdx));
    for (const btn of winSeg.querySelectorAll<HTMLButtonElement>('[data-ov-win]')) {
      const on = btn.dataset.ovWin === win;
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-pressed', String(on));
    }
  }
  const scopeSeg = root.querySelector<HTMLElement>('.ov-seg-scope');
  if (scopeSeg) {
    scopeSeg.style.setProperty('--seg-idx', onlyMine ? '1' : '0');
    for (const btn of scopeSeg.querySelectorAll<HTMLButtonElement>('[data-ov-scope]')) {
      const on = (btn.dataset.ovScope === 'mine') === onlyMine;
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-pressed', String(on));
    }
  }
}
