/** Home hero dispatch board — M7 / Campaign 014.
 *
 *  The `.hm-ticker-hero` section, extracted from `views/home.ts`: numbered
 *  hairline index tabs, serif headline, a mechanical instrument cluster on
 *  the right (split-flap counter, offline D.C. ET Register clock + 8:45 AM
 *  drop plate, a 14-day activity histogram), and a keycap footer. Pure
 *  rendering: `escapeHtml`, delegated listeners, inline SVG, zero network. */

import {
  CorpusSummary, NewsStatusSnapshot, state, TickerTabId, TitleSnapshotRow,
} from '../state';
import type { LibraryTitleRow } from '../core/library_meta';
import { amendedWeek } from '../core/library_meta';
import { statPill, shortDate } from '../components/ui';
import { fmt, timeAgo, titleHref, type UsageSectionEntry } from '../usage';
import { escapeHtml } from '../dom';
import { plural } from '../components/sidebar';
import { frDocumentNumber, inspectionActivityNr } from '../core/news_format';
import { canManage } from '../core/hosted';
import { CONST_LIB_HREF, CONST_START_HREF, constCached, constGroups, constJob } from '../core/constitution';
import { constEdition } from '../views/library_constitution';
import { corpusHashFor, SYSTEM_TIERS, TIER_META } from './corpora';
import { createSplitFlap, motionLevel, type SplitFlapHandle } from './split_flap';
import { registerScheduleState } from '../core/split_flap_model';

/* ------------------------------------------------------------------ */
/* Shared types (moved here so home.ts imports one direction only)     */
/* ------------------------------------------------------------------ */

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

interface TickerTabDef {
  id: TickerTabId;
  abbr: string;
  fullName: string;
  sub: string;
  metric: string;
  metricSub: string;
  refTier?: 'usc' | 'cfr' | 'fr' | 'pulse';
  alert?: boolean;
}

interface TickerStat {
  val: string;
  label: string;
}

interface TickerRow {
  tag: string;
  text: string;
  meta: string;
  href?: string;
}

interface TickerSlideItem {
  key: 'const' | 'usc' | 'cfr' | 'fr' | 'pulse';
  tab: TickerTabId;
  refTier: 'const' | 'usc' | 'cfr' | 'fr' | 'pulse';
  label: string;
  statusHtml: string;
  headline: string;
  rows: TickerRow[];
  footer: string;
  actionsHtml: string;
  stats: TickerStat[];
  /** Primary figure the instrument cluster's split-flap counter shows. */
  flapValue: string;
  flapLabel: string;
  /** Destination opened when the user clicks the counter readout. */
  flapHref: string;
  /** Stamp state for the 1-row status flap. */
  stamp: 'CURRENT' | 'STALE' | 'CLOSING';
}

const HH_SEP = '<span class="sep" aria-hidden="true"> — </span>';

export function frCategoryLabel(cat: string): string {
  if (cat === 'public_inspection') return 'Public Inspection';
  if (cat === 'rules') return 'Final Rule';
  if (cat === 'rulemaking') return 'Proposed Rule';
  if (cat === 'notices') return 'Notice';
  return 'Filing';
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

/* ------------------------------------------------------------------ */
/* 14-day activity histogram (pure)                                    */
/* ------------------------------------------------------------------ */

/** Bin ISO dates into counts for the trailing `days` days; index 0 is the
 *  oldest day, index days-1 is today (local calendar days). */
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

/** Inline SVG micro-histogram bars; honest empty state when all bins are 0.
 *  Each bar carries its count and day for the hover readout and grows in on
 *  a CSS stagger (`--i`). */
export function heroHistogramSvgHtml(bins: number[], dayLabels: string[] = [], isoDays: string[] = []): string {
  const max = Math.max(...bins, 1);
  const w = 118;
  const h = 26;
  const gap = 2;
  const bw = (w - gap * (bins.length - 1)) / bins.length;
  const bars = bins.map((n, i) => {
    const bh = Math.max(2, Math.round((n / max) * (h - 2)));
    const x = (i * (bw + gap)).toFixed(1);
    const y = (h - bh).toFixed(1);
    const day = escapeHtml(dayLabels[i] || '');
    const iso = escapeHtml(isoDays[i] || '');
    const interactive = n > 0
      ? ` tabindex="0" role="button" aria-label="${n} ${n === 1 ? 'filing' : 'filings'}${day ? ` on ${day}` : ''}. Open the Calendar for this day"`
      : '';
    return `<rect x="${x}" y="${y}" width="${bw.toFixed(1)}" height="${bh}" rx="1" style="--i:${i}" data-count="${n}" data-day="${day}" data-iso="${iso}" class="${n > 0 ? 'has-data' : 'is-empty'}"${interactive}/>`;
  }).join('');
  return `<svg class="hm-hist-svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="group" aria-label="14-day Federal Register activity; select a day to open it in the Calendar">${bars}</svg>`;
}

/* ------------------------------------------------------------------ */
/* Slide builder (moved from views/home.ts)                            */
/* ------------------------------------------------------------------ */

function buildSystemSlides(
  allFrameworks: CorpusSummary[],
  titles: TitleSnapshotRow[],
  status: NewsStatusSnapshot | null,
  attention: UpdateAttentionItem[],
  articles: HomeNewsItem[],
  totalSections: number,
): { slides: TickerSlideItem[]; bins: number[]; days: string[]; isoDays: string[] } {
  const cfrAttention = attention.filter(a => a.tier === 'cfr');
  const cfrStaleCount = cfrAttention.length;
  const frNeedsSync = attention.some(a => a.tier === 'fr');
  const busy = Boolean(state.jobs.current || state.jobs.queued.length);

  const frArticles = (articles || [])
    .filter(a => a && a.category !== 'enforcement')
    .sort((a, b) => String(b.published_at || '').localeCompare(String(a.published_at || '')));

  const libTitles = (state.navLibData?.titles || []) as LibraryTitleRow[];
  const week = libTitles.length ? amendedWeek({ titles: libTitles }) : { newest: '', cut: '', recent: 0 };
  const amendedSorted = libTitles
    .filter(t => !t.reserved && t.amended)
    .sort((a, b) => String(b.amended || '').localeCompare(String(a.amended || '')));
  const latestEdition = week.newest || titles.reduce((m, t) => (t.edition && t.edition > m ? t.edition : m), '') || state.metaInfo.edition || '';

  // Board stamp: a deadline closing within 7 days is urgent; otherwise any
  // stale framework marks the desk, else the board is current.
  const closingSoon = frArticles.some(a => {
    if (!a.comments_close_on) return false;
    const ms = Date.parse(a.comments_close_on) - Date.now();
    return Number.isFinite(ms) && ms >= 0 && ms <= 7 * 86_400_000;
  });
  const boardStamp = closingSoon ? 'CLOSING' : attention.length ? 'STALE' : 'CURRENT';

  const activityDates = [
    ...frArticles.map(a => a.published_at),
    ...frArticles.map(a => a.comments_close_on),
  ];
  const histBins = binActivityByDay(activityDates, 14);
  const histDays = Array.from({ length: 14 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (13 - i));
    return `${d.getMonth() + 1}/${d.getDate()}`;
  });
  const histIsoDays = Array.from({ length: 14 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (13 - i));
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${d.getFullYear()}-${m}-${day}`;
  });

  const c = constCached();
  const cJob = constJob();
  const cInstalled = Boolean(c?.installed);
  const cAmend = cInstalled ? new Set(c!.outline.filter(u => u.amendment).map(u => u.amendment)).size : 0;
  const cArticles = cInstalled ? constGroups(c!.outline).articles.length : 0;
  const cNotes = cInstalled ? c!.note_count : 0;
  const constHref = cInstalled ? CONST_START_HREF : CONST_LIB_HREF;
  const constSlide: TickerSlideItem = {
    key: 'const',
    tab: 'overview',
    refTier: 'const',
    label: 'Constitution',
    statusHtml: cJob
      ? statPill('busy', cJob.state === 'running' ? 'Downloading' : 'Queued', { bare: true })
      : cInstalled ? statPill('synced', 'Installed', { bare: true })
        : `<span class="hm-sys-note">${c ? 'Not installed' : 'Checking…'}</span>`,
    headline: cInstalled ? 'U.S. Constitution' : 'The supreme law',
    rows: cInstalled
      ? [
        { tag: 'Articles', text: 'Preamble and constitutional articles', meta: `${cArticles} articles`, href: constHref },
        { tag: 'Amendments', text: 'Bill of Rights through the 27th Amendment', meta: `${cAmend} total`, href: constHref },
        { tag: 'Annotations', text: 'House Parliamentarian’s notes kept beside the text', meta: `${fmt(cNotes)} notes`, href: constHref },
      ]
      : [
        { tag: 'Source', text: 'GovInfo official bulk data, no API key needed', meta: 'Ready', href: constHref },
        { tag: 'Format', text: 'Preamble, articles, amendments and annotations', meta: 'Offline', href: constHref },
        { tag: 'Action', text: 'Install from Library to read locally', meta: 'Library', href: constHref },
      ],
    footer: cInstalled ? (constEdition(c) || 'Local archive') : 'GovInfo bulk data',
    actionsHtml: `
      <a class="btn btn-sm btn-accent" href="${constHref}">${cInstalled ? 'Open Constitution' : 'Download'}</a>
      <a class="hm-inline-link" href="#/library?tab=constitution">Manage in Library</a>`,
    stats: [
      { val: cInstalled ? String(cAmend) : '—', label: 'Amendments' },
      { val: cInstalled ? String(cArticles) : '—', label: 'Articles' },
      { val: cInstalled ? fmt(cNotes) : '—', label: 'Annotations' },
    ],
    flapValue: cInstalled ? String(cArticles) : '0',
    flapLabel: 'Articles',
    flapHref: constHref,
    stamp: boardStamp,
  };

  const slides: TickerSlideItem[] = [constSlide];
  for (const tier of SYSTEM_TIERS) {
    const meta = TIER_META[tier]!;
    const list = allFrameworks.filter(x => x.tier === tier);
    let headline = '';
    let rows: TickerRow[] = [];
    let footer = '';
    let statusHtml = '';
    let actionsHtml = '';
    let stats: TickerStat[] = [];
    let flapValue = '0';
    let flapLabel = 'Items';

    if (tier === 'federal-statute') {
      const installedUsc = list.filter(x => x.installed && x.edition);
      const latestUsc = installedUsc.sort((a, b) => String(b.edition || '').localeCompare(String(a.edition || '')))[0];
      const linkedCfrSet = new Set(list.flatMap(x => x.linked_titles || []));
      const linkedRules = frArticles.filter(a =>
        (a.category === 'rules' || a.category === 'rulemaking')
        && (a.cfr_parts || []).some(p => linkedCfrSet.has(p.title)),
      );
      const latestLinked = linkedRules[0];

      if (latestUsc) {
        statusHtml = statPill('synced', 'Current', { bare: true });
        headline = `U.S. Code updated ${shortDate(latestUsc.edition)}`;
        footer = 'Local U.S.C. edition verified';
      } else if (latestLinked) {
        statusHtml = `<span class="hm-sys-note">${escapeHtml(shortDate(latestLinked.published_at))}</span>`;
        headline = `${plural(linkedRules.length, 'related rule')} in motion`;
        footer = 'USLM public-law diffing next';
      } else {
        statusHtml = '<span class="hm-sys-note">Feed planned</span>';
        headline = 'Tracked enabling statutes';
        footer = 'USLM public-law sync planned';
      }
      rows = list.slice(0, 3).map(item => {
        const shortCode = (item.code.split('§§')[0] ?? item.code).trim();
        const linked = (item.linked_titles || [])[0];
        const linkedInstalled = linked ? titles.some(t => t.title === linked) : false;
        return {
          tag: shortCode,
          text: item.name,
          meta: linked ? (linkedInstalled ? `${linked} CFR installed` : `${linked} CFR`) : (item.installed ? 'Installed' : 'Tracked'),
          href: corpusHashFor(item),
        };
      });
      if (!rows.length) {
        rows = [{ tag: 'U.S.C.', text: 'Install U.S. Code titles from the Library to track authority chains', meta: 'Library', href: '#/library?tab=usc' }];
      }
      actionsHtml = `
        <button type="button" class="btn btn-sm" data-hm-tab="usc">Open U.S.C. desk</button>
        <a class="hm-inline-link" href="#/library?tab=usc">Browse U.S.C. titles</a>`;
      stats = [
        { val: String(list.length), label: list.length === 1 ? 'Statute' : 'Statutes' },
        { val: String(linkedCfrSet.size), label: 'Linked CFR' },
        { val: String(linkedRules.length), label: 'Related rules' },
      ];
      flapValue = String(list.length);
      flapLabel = 'Statutes';
      slides.push({ key: 'usc', tab: 'usc', refTier: 'usc', label: meta.short, statusHtml, headline, rows, footer, actionsHtml, stats, flapValue, flapLabel, flapHref: '#/library/usc', stamp: boardStamp });
    } else if (tier === 'federal-reg') {
      statusHtml = busy
        ? statPill('busy', 'Updating', { bare: true })
        : cfrStaleCount > 0
          ? statPill('stale', `${cfrStaleCount} ${cfrStaleCount === 1 ? 'update' : 'updates'}`, { bare: true })
          : statPill('synced', 'Up to date', { bare: true });

      if (cfrStaleCount > 0) {
        headline = `${plural(cfrStaleCount, 'edition update')} available`;
        footer = 'Newer eCFR edition ready to sync';
        rows = cfrAttention.slice(0, 3).map(a => ({
          tag: a.code,
          text: a.name,
          meta: a.detail,
          href: a.titleNum ? titleHref(a.titleNum) : '#/library/cfr',
        }));
      } else if (week.recent > 0) {
        const recentTitles = amendedSorted.filter(t => t.amended && t.amended >= week.cut);
        headline = `${plural(week.recent, 'title')} amended this week`;
        footer = recentTitles[0]?.amended ? `Latest amendment ${shortDate(recentTitles[0].amended)}` : `eCFR ${shortDate(latestEdition)}`;
        rows = recentTitles.slice(0, 3).map(t => ({
          tag: `${t.title} CFR`,
          text: t.name || `Title ${t.title}`,
          meta: shortDate(t.amended),
          href: titles.some(x => x.title === t.title) ? titleHref(t.title) : `#/library/cfr/${t.title}`,
        }));
      } else if (amendedSorted.length > 0) {
        headline = 'Recent CFR amendments';
        footer = latestEdition ? `eCFR edition ${shortDate(latestEdition)}` : 'Checked against eCFR';
        rows = amendedSorted.slice(0, 3).map(t => ({
          tag: `${t.title} CFR`,
          text: t.name || `Title ${t.title}`,
          meta: shortDate(t.amended),
          href: titles.some(x => x.title === t.title) ? titleHref(t.title) : `#/library/cfr/${t.title}`,
        }));
      } else if (titles.length > 0) {
        headline = 'Installed CFR titles';
        footer = latestEdition ? `All match eCFR ${shortDate(latestEdition)}` : 'Ready offline';
        rows = titles.slice(0, 3).map(t => ({
          tag: `${t.title} CFR`,
          text: t.name || `Title ${t.title}`,
          meta: t.section_count ? `${fmt(t.section_count)} §` : 'Installed',
          href: titleHref(t.title),
        }));
      } else {
        headline = 'No CFR titles installed';
        footer = 'Install any title 1–50 from Library';
        rows = [{ tag: 'eCFR', text: 'Browse all 50 federal regulatory titles to build an offline archive', meta: 'Library', href: '#/library' }];
      }
      actionsHtml = cfrStaleCount > 0 && canManage()
        ? `
          <button type="button" class="btn btn-sm btn-accent" data-hm-act="update-all-attention">Update editions</button>
          <button type="button" class="hm-inline-link" data-hm-tab="cfr">Open CFR desk</button>`
        : `
          <button type="button" class="btn btn-sm" data-hm-tab="cfr">Open CFR desk</button>
          <a class="hm-inline-link" href="#/library">Browse CFR titles</a>`;
      stats = [
        { val: String(titles.length), label: 'Installed' },
        { val: totalSections ? fmt(totalSections) : '0', label: 'Sections' },
        { val: String(week.recent), label: 'Amended wk' },
      ];
      flapValue = totalSections ? fmt(totalSections) : String(titles.length);
      flapLabel = totalSections ? 'Sections' : 'Installed';
      slides.push({ key: 'cfr', tab: 'cfr', refTier: 'cfr', label: meta.short, statusHtml, headline, rows, footer, actionsHtml, stats, flapValue, flapLabel, flapHref: '#/library/cfr', stamp: boardStamp });
    } else if (tier === 'federal-register') {
      const lead = frArticles[0];
      const lastOk = status?.sources?.federal_register?.last_ok_at;
      const frSyncing = Boolean(status?.syncing);
      const frTotal = Number(status?.articles || frArticles.length || 0);
      statusHtml = frSyncing
        ? statPill('busy', 'Syncing…', { bare: true })
        : frNeedsSync
          ? statPill('stale', 'Update due', { bare: true })
          : lead
            ? statPill('synced', lastOk ? timeAgo(Date.parse(lastOk)) : 'Current', { bare: true })
            : '<span class="hm-sys-note">Ready</span>';

      if (lead) {
        headline = 'Recent Federal Register updates';
        footer = lastOk ? `Synced ${timeAgo(Date.parse(lastOk))}` : 'Federal Register API v1';
        rows = frArticles.slice(0, 3).map(a => ({
          tag: frCategoryLabel(a.category),
          text: a.title,
          meta: shortDate(a.published_at),
          href: articlePrimaryHref(a),
        }));
        actionsHtml = `
          <button type="button" class="btn btn-sm" data-hm-tab="fr">Open FR desk</button>
          <a class="btn btn-sm" href="#/news">Open Newsroom</a>
          <a class="hm-inline-link" href="${articlePrimaryHref(lead)}">Read latest</a>`;
      } else {
        headline = 'No recent updates';
        footer = lastOk ? `Checked ${timeAgo(Date.parse(lastOk))}` : 'Federal Register API v1';
        rows = [{ tag: 'Feed', text: 'Final rules, proposed rules, notices, and public inspection filings appear here after sync', meta: 'Ready', href: '#/news' }];
        actionsHtml = `
          <button type="button" class="btn btn-sm" data-hm-tab="fr">Open FR desk</button>
          ${canManage() ? `<button type="button" class="btn btn-sm" data-hm-act="sync-fr"${frSyncing ? ' disabled' : ''}>Sync feed</button>` : ''}
          <a class="hm-inline-link" href="#/news">Open Newsroom</a>`;
      }
      stats = [
        { val: frTotal ? fmt(frTotal) : '0', label: frTotal === 1 ? 'Filing' : 'Filings' },
        { val: lead ? shortDate(lead.published_at) : '—', label: 'Latest' },
        { val: lastOk ? timeAgo(Date.parse(lastOk)) : '—', label: 'Synced' },
      ];
      flapValue = frTotal ? fmt(frTotal) : '0';
      flapLabel = frTotal === 1 ? 'Filing' : 'Filings';
      slides.push({ key: 'fr', tab: 'fr', refTier: 'fr', label: meta.short, statusHtml, headline, rows, footer, actionsHtml, stats, flapValue, flapLabel, flapHref: '#/news', stamp: boardStamp });
    }
  }

  // Pulse slide: live rollup of Federal Register rulemaking & notices
  const frRules = frArticles.filter(a => a.category === 'rules').length;
  const frProposed = frArticles.filter(a => a.category === 'rulemaking').length;
  const frNotices = frArticles.filter(a => a.category === 'notices').length;
  const deadlineItem = frArticles.find(a => a.comments_close_on);
  const pulseLastOk = status?.sources?.federal_register?.last_ok_at;
  const pulseSyncing = Boolean(status?.syncing);
  const pulseLead = frArticles[0];
  const pulseRows: TickerRow[] = [];
  if (deadlineItem) {
    pulseRows.push({
      tag: 'Deadline',
      text: deadlineItem.title,
      meta: `Closes ${shortDate(deadlineItem.comments_close_on)}`,
      href: articlePrimaryHref(deadlineItem),
    });
  }
  for (const a of frArticles) {
    if (pulseRows.length >= 3) break;
    if (deadlineItem && a === deadlineItem) continue;
    pulseRows.push({
      tag: frCategoryLabel(a.category),
      text: a.title,
      meta: shortDate(a.published_at),
      href: articlePrimaryHref(a),
    });
  }
  if (!pulseRows.length) {
    pulseRows.push({ tag: 'Pulse', text: 'Sync the feed to see recent rules, proposed rules, and comment deadlines', meta: 'Quiet', href: '#/news' });
  }
  slides.push({
    key: 'pulse',
    tab: 'pulse',
    refTier: 'pulse',
    label: 'Pulse',
    statusHtml: pulseSyncing
      ? statPill('busy', 'Syncing…', { bare: true })
      : frArticles.length
        ? statPill('synced', 'Live feed', { bare: true })
        : '<span class="hm-sys-note">Quiet</span>',
    headline: frArticles.length ? 'Latest rulemaking pulse' : 'Pulse is quiet',
    rows: pulseRows,
    footer: pulseLastOk ? `Updated ${timeAgo(Date.parse(pulseLastOk))}` : 'Federal Register Pulse',
    actionsHtml: `
      <a class="btn btn-sm" href="#/news">Open Newsroom</a>
      ${canManage() ? `<button type="button" class="hm-inline-link" data-hm-act="sync-fr"${pulseSyncing ? ' disabled' : ''}>Sync feed</button>` : ''}
      ${pulseLead ? `<a class="hm-inline-link" href="${articlePrimaryHref(pulseLead)}">Latest filing</a>` : ''}`,
    stats: [
      { val: String(frRules), label: frRules === 1 ? 'Final rule' : 'Final rules' },
      { val: String(frProposed), label: 'Proposed' },
      { val: String(frNotices), label: frNotices === 1 ? 'Notice' : 'Notices' },
    ],
    flapValue: String(frArticles.length),
    flapLabel: 'Items',
    flapHref: '#/news',
    stamp: boardStamp,
  });

  // The cluster's 14-day activity histogram: real local FR dates only.
  return { slides, bins: histBins, days: histDays, isoDays: histIsoDays };
}

const TICKER_SLIDE_KEYS: Array<TickerSlideItem['key']> = ['const', 'usc', 'cfr', 'fr', 'pulse'];

function tickerActiveSlideIndex(tab: TickerTabId, slideIdx: number): number {
  if (tab === 'usc') return 1;
  if (tab === 'cfr') return 2;
  if (tab === 'fr') return 3;
  if (tab === 'pulse') return 4;
  return ((slideIdx % TICKER_SLIDE_KEYS.length) + TICKER_SLIDE_KEYS.length) % TICKER_SLIDE_KEYS.length;
}

let slideGen = 0;
let slideTimerA: number | null = null;
let slideTimerB: number | null = null;

function transitionTickerSlide(nextIdx: number): void {
  const stage = document.getElementById('hm-tk-stage');
  if (!stage) return;
  const deck = stage.querySelector<HTMLElement>('#hm-tk-deck');
  if (!deck) return;
  const safeIdx = ((nextIdx % TICKER_SLIDE_KEYS.length) + TICKER_SLIDE_KEYS.length) % TICKER_SLIDE_KEYS.length;
  const slides = Array.from(deck.querySelectorAll<HTMLElement>('.hm-tk-slide'));
  const prevIdx = slides.findIndex(el => el.classList.contains('is-active'));
  const gen = ++slideGen;
  if (prevIdx >= 0 && prevIdx !== safeIdx) {
    stage.dataset.dir = safeIdx > prevIdx ? 'next' : 'prev';
  }
  // One transition at a time: cancel the previous cleanup timers so rapid
  // scrubbing (→, ], clicks) never strips a class mid-flight.
  if (slideTimerA !== null) { window.clearTimeout(slideTimerA); slideTimerA = null; }
  if (slideTimerB !== null) { window.clearTimeout(slideTimerB); slideTimerB = null; }
  slides.forEach((el, idx) => {
    if (idx === safeIdx) {
      el.classList.remove('is-leaving');
      if (!el.classList.contains('is-active')) {
        el.classList.add('is-active', 'is-entering');
        slideTimerA = window.setTimeout(() => {
          if (gen === slideGen) el.classList.remove('is-entering');
        }, 420);
        el.setAttribute('aria-hidden', 'false');
      }
    } else if (el.classList.contains('is-active')) {
      el.classList.remove('is-active', 'is-entering');
      el.classList.add('is-leaving');
      el.setAttribute('aria-hidden', 'true');
      slideTimerB = window.setTimeout(() => {
        if (gen === slideGen) el.classList.remove('is-leaving');
      }, 220);
    } else {
      el.classList.remove('is-leaving', 'is-entering');
      el.setAttribute('aria-hidden', 'true');
    }
  });

  const root = document.getElementById('hm-updates');
  if (root) root.dataset.slideKey = TICKER_SLIDE_KEYS[safeIdx] || 'const';
  applyConsole(TICKER_SLIDE_KEYS[safeIdx] || 'const');
}

/* ------------------------------------------------------------------ */
/* Persistent instrument console (mounted once, rolls across tabs)     */
/* ------------------------------------------------------------------ */

interface HeroModel {
  slides: TickerSlideItem[];
  bins: number[];
  days: string[];
  isoDays: string[];
  flapWidth: number;
  stampWidth: number;
}
let heroModel: HeroModel | null = null;

let consoleCounter: SplitFlapHandle | null = null;
let consoleCounterNode: HTMLElement | null = null;
let consoleCounterWidth = 0;
let consoleStamp: SplitFlapHandle | null = null;
let consoleStampNode: HTMLElement | null = null;
let consoleStampWidth = 0;
let consoleClock: SplitFlapHandle | null = null;
let consoleClockNode: HTMLElement | null = null;
let heroClockTimer: number | null = null;
let heroLiveTimer: number | null = null;
let heroLiveRemaining = 7500;
let heroLiveStartedAt = 0;
let heroLivePaused = false;
let heroAbort: AbortController | null = null;
let heroInkObserver: ResizeObserver | null = null;
let heroHistBooted = false;
let lastClockText = '';
const CLOCK_FLAP_WIDTH = 8;
const LIVE_CYCLE_MS = 7500;

function heroClockNow() {
  const s = registerScheduleState(new Date());
  return { time: s.clockEt, drop: s.countdownLabel, sub: s.statusLabel };
}

interface ConsoleEls {
  counter: HTMLElement | null;
  counterLink: HTMLAnchorElement | null;
  stamp: HTMLElement | null;
  clockFlap: HTMLElement | null;
  lbl: HTMLElement | null;
  drop: HTMLElement | null;
  dropSub: HTMLElement | null;
  hist: HTMLElement | null;
  histSvg: HTMLElement | null;
}

function consoleEls(root: HTMLElement): ConsoleEls {
  const c = root.querySelector<HTMLElement>('.hm-tk-console');
  return {
    counter: c?.querySelector<HTMLElement>('[data-hm-flap]') ?? null,
    counterLink: c?.querySelector<HTMLAnchorElement>('[data-hm-flap-link]') ?? null,
    stamp: c?.querySelector<HTMLElement>('[data-hm-stamp]') ?? null,
    clockFlap: c?.querySelector<HTMLElement>('[data-hm-clock-flap]') ?? null,
    lbl: c?.querySelector<HTMLElement>('.hm-tk-flap-lbl') ?? null,
    drop: c?.querySelector<HTMLElement>('[data-hm-drop]') ?? null,
    dropSub: c?.querySelector<HTMLElement>('[data-hm-drop-sub]') ?? null,
    hist: c?.querySelector<HTMLElement>('.hm-tk-hist') ?? null,
    histSvg: c?.querySelector<HTMLElement>('.hm-hist-svg') ?? null,
  };
}

function paintHeroClock(): void {
  const root = document.getElementById('hm-updates');
  if (!root) return;
  const els = consoleEls(root);
  const now = heroClockNow();
  if (els.clockFlap) {
    if (!(consoleClockNode && consoleClockNode.isConnected && consoleClockNode === els.clockFlap)) {
      consoleClock?.destroy();
      consoleClock = createSplitFlap(els.clockFlap, { width: CLOCK_FLAP_WIDTH, flipMs: 440, align: 'right', staggerMs: 18 });
      consoleClockNode = els.clockFlap;
      consoleClock.set(lastClockText);
    }
    consoleClock?.update(now.time);
    lastClockText = now.time;
  }
  if (els.drop) els.drop.textContent = now.drop;
  if (els.dropSub) els.dropSub.textContent = now.sub;
}

/** Roll the single persistent console to the values of `key`. */
function applyConsole(key: string): void {
  const root = document.getElementById('hm-updates');
  if (!root || !heroModel) return;
  const slide = heroModel.slides.find(s => s.key === key) ?? heroModel.slides[0];
  if (!slide) return;
  const els = consoleEls(root);

  if (els.counter) {
    if (!(consoleCounterNode && consoleCounterNode.isConnected && consoleCounterNode === els.counter && consoleCounterWidth === heroModel.flapWidth)) {
      consoleCounter?.destroy();
      consoleCounter = createSplitFlap(els.counter, {
        width: heroModel.flapWidth,
        flipMs: 520,
        align: 'right',
        mode: 'count',
        maxSteps: 6,
        stepMs: 80,
      });
      consoleCounterNode = els.counter;
      consoleCounterWidth = heroModel.flapWidth;
      consoleCounter.set(slide.flapValue);
    } else {
      consoleCounter?.update(slide.flapValue);
    }
    els.counter.dataset.hmFlap = slide.flapValue;
  }
  if (els.counterLink) {
    els.counterLink.href = slide.flapHref;
    els.counterLink.setAttribute('aria-label', `${slide.flapValue} ${slide.flapLabel} — open ${slide.label}`);
  }
  if (els.stamp) {
    const width = heroModel.stampWidth;
    if (!(consoleStampNode && consoleStampNode.isConnected && consoleStampNode === els.stamp && consoleStampWidth === width)) {
      consoleStamp?.destroy();
      consoleStamp = createSplitFlap(els.stamp, { width, flipMs: 420, staggerMs: 20 });
      consoleStampNode = els.stamp;
      consoleStampWidth = width;
      consoleStamp.set(slide.stamp);
    } else {
      consoleStamp?.update(slide.stamp);
    }
    els.stamp.dataset.hmStamp = slide.stamp;
  }
  if (els.lbl) els.lbl.textContent = slide.flapLabel;
  paintHeroClock();
}

/* ------------------------------------------------------------------ */
/* Ink bar, live cycle, hover readouts                                 */
/* ------------------------------------------------------------------ */

function positionHeroInk(animate: boolean): void {
  const root = document.getElementById('hm-updates');
  if (!root) return;
  const rail = root.querySelector<HTMLElement>('.hm-tk-rail');
  const ink = rail?.querySelector<HTMLElement>('.hm-tk-ink');
  const openBtn = root.querySelector<HTMLElement>('.hm-tk-tab.is-open');
  if (!rail || !ink || !openBtn) return;
  ink.classList.toggle('is-static', !animate);
  ink.dataset.refTier = openBtn.dataset.refTier || '';
  const rr = rail.getBoundingClientRect();
  const br = openBtn.getBoundingClientRect();
  const x = Math.round(br.left - rr.left);
  const y = Math.max(0, Math.round(br.bottom - rr.top - 2));
  ink.style.transform = `translate(${x}px, ${y}px) scaleX(${Math.max(1, Math.round(br.width))})`;
  if (!animate) {
    void ink.offsetWidth;
    ink.classList.remove('is-static');
  }
}

function restartLiveSweep(): void {
  const root = document.getElementById('hm-updates');
  const ink = root?.querySelector<HTMLElement>('.hm-tk-ink');
  if (!ink) return;
  ink.classList.remove('is-sweep');
  void ink.offsetWidth;
  if (root?.dataset.live === '1') ink.classList.add('is-sweep');
}

function stopLiveSweep(): void {
  document.getElementById('hm-updates')?.querySelector<HTMLElement>('.hm-tk-ink')?.classList.remove('is-sweep');
}

function advanceLive(): void {
  const root = document.getElementById('hm-updates');
  if (!root || root.dataset.live !== '1' || heroLivePaused) return;
  const order: TickerTabId[] = ['overview', 'usc', 'cfr', 'fr', 'pulse'];
  const cur = (root.dataset.activeTier === 'desk' ? 'overview' : root.dataset.activeTier) as TickerTabId;
  const next = order[(order.indexOf(cur) + 1) % order.length]!;
  state.homeTickerTab = next;
  syncTickerTabState(next);
}

function armLiveTimer(): void {
  if (heroLiveTimer !== null) return;
  heroLiveStartedAt = Date.now();
  heroLiveTimer = window.setTimeout(() => {
    heroLiveTimer = null;
    if (document.getElementById('hm-updates')?.dataset.live !== '1' || heroLivePaused) return;
    advanceLive();
    heroLiveRemaining = LIVE_CYCLE_MS;
    restartLiveSweep();
    armLiveTimer();
  }, heroLiveRemaining);
}

function pauseLive(): void {
  if (heroLivePaused) return;
  heroLivePaused = true;
  if (heroLiveTimer !== null) {
    window.clearTimeout(heroLiveTimer);
    heroLiveTimer = null;
    heroLiveRemaining = Math.max(200, heroLiveRemaining - (Date.now() - heroLiveStartedAt));
  }
}

function resumeLive(): void {
  if (!heroLivePaused) return;
  heroLivePaused = false;
  if (document.getElementById('hm-updates')?.dataset.live === '1') armLiveTimer();
}

function stopLiveCycle(): void {
  if (heroLiveTimer !== null) {
    window.clearTimeout(heroLiveTimer);
    heroLiveTimer = null;
  }
  heroLiveRemaining = LIVE_CYCLE_MS;
  heroLivePaused = false;
  stopLiveSweep();
}

/* ------------------------------------------------------------------ */
/* Mount / destroy                                                     */
/* ------------------------------------------------------------------ */

export function mountHomeHero(): void {
  const root = document.getElementById('hm-updates');
  if (!root) return;
  heroAbort?.abort();
  heroAbort = new AbortController();
  const { signal } = heroAbort;

  // Live-cycle toggle (a real button, outside the aria-hidden keycaps).
  const liveBtn = root.querySelector<HTMLElement>('[data-hm-live]');
  liveBtn?.addEventListener('click', () => {
    const on = root.dataset.live !== '1';
    root.dataset.live = on ? '1' : '';
    liveBtn.setAttribute('aria-pressed', String(on));
    liveBtn.textContent = on ? 'Live cycle: on' : 'Live cycle';
    if (on) {
      heroLivePaused = false;
      heroLiveRemaining = LIVE_CYCLE_MS;
      armLiveTimer();
      restartLiveSweep();
    } else {
      stopLiveCycle();
    }
  }, { signal });

  // Pause both the sweep and the timer while the reader is on the board.
  root.addEventListener('pointerenter', pauseLive, { signal });
  root.addEventListener('pointerleave', resumeLive, { signal });
  root.addEventListener('focusin', pauseLive, { signal });
  root.addEventListener('focusout', resumeLive, { signal });

  // Histogram hover readout.
  const histLabel = () => root.querySelector<HTMLElement>('.hm-tk-console [data-hm-hist-lbl]');
  root.addEventListener('pointerover', (ev) => {
    const bar = (ev.target as Element | null)?.closest?.('.hm-hist-svg rect');
    if (!bar) return;
    const label = histLabel();
    if (!label) return;
    const count = Number(bar.getAttribute('data-count') || 0);
    const day = bar.getAttribute('data-day') || '';
    label.textContent = `${count} ${count === 1 ? 'filing' : 'filings'}${day ? ` — ${day}` : ''}`;
  }, { signal });
  root.addEventListener('pointerout', (ev) => {
    const bar = (ev.target as Element | null)?.closest?.('.hm-hist-svg rect');
    if (!bar) return;
    const label = histLabel();
    if (label) label.textContent = '14-day activity';
  }, { signal });

  // Histogram bar click / keyboard opens that day in the Calendar (falls back to Newsroom).
  const histBarHref = (bar: Element): string => {
    const iso = bar.getAttribute('data-iso') || '';
    return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `#/calendar?date=${iso}` : '#/news';
  };
  root.addEventListener('click', (ev) => {
    const t = ev.target as Element | null;
    const histBar = t?.closest('.hm-hist-svg rect.has-data');
    if (histBar) {
      window.location.hash = histBarHref(histBar);
      return;
    }
    const stepBtn = t?.closest<HTMLElement>('[data-hm-step]');
    if (stepBtn) {
      stepTickerTab(stepBtn.dataset.hmStep === 'prev' ? 'ArrowLeft' : 'ArrowRight');
      return;
    }
    const stampBtn = t?.closest<HTMLElement>('[data-hm-console-act="stamp"]');
    if (stampBtn) {
      const stamp = stampBtn.dataset.hmStamp || 'CURRENT';
      if (stamp === 'CLOSING') {
        window.location.hash = '#/news?cat=rulemaking';
      } else if (stamp === 'STALE') {
        const updateAllBtn = root.querySelector<HTMLElement>('[data-hm-act="update-all-attention"]');
        if (updateAllBtn) updateAllBtn.click();
        else window.location.hash = '#/library';
      } else {
        const checkBtn = root.querySelector<HTMLElement>('[data-hm-act="check-updates"]');
        if (checkBtn) checkBtn.click();
        else window.location.hash = '#/library';
      }
    }
  }, { signal });
  root.addEventListener('keydown', (ev) => {
    const e = ev as KeyboardEvent;
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const bar = (e.target as Element | null)?.closest?.('.hm-hist-svg rect.has-data');
    if (!bar) return;
    e.preventDefault();
    window.location.hash = histBarHref(bar);
  }, { signal });

  // Histogram entrance grows once per page session; later patches stay calm.
  const svg = consoleEls(root).histSvg;
  if (svg) {
    const boot = !heroHistBooted;
    heroHistBooted = true;
    if (boot && motionLevel() === 'full') {
      svg.classList.add('is-boot');
      window.setTimeout(() => svg.classList.remove('is-boot'), 1200);
    }
  }

  // Ink bar follows layout shifts (sidebar collapse, Ask Claude, resize).
  const rail = root.querySelector<HTMLElement>('.hm-tk-rail');
  if (rail && typeof ResizeObserver !== 'undefined') {
    heroInkObserver = new ResizeObserver(() => positionHeroInk(false));
    heroInkObserver.observe(rail);
  }

  if (heroClockTimer === null) {
    heroClockTimer = window.setInterval(() => {
      if (!document.getElementById('hm-updates')) {
        destroyHomeHero();
        return;
      }
      paintHeroClock();
    }, 30_000);
  }

  syncTickerTabState(state.homeTickerTab || 'overview');
  positionHeroInk(false);
  if (root.dataset.live === '1') { armLiveTimer(); restartLiveSweep(); }
}

/** Stop every hero timer; the clock interval re-arms on the next mount. */
export function destroyHomeHero(): void {
  if (heroClockTimer !== null) {
    window.clearInterval(heroClockTimer);
    heroClockTimer = null;
  }
  if (heroLiveTimer !== null) {
    window.clearTimeout(heroLiveTimer);
    heroLiveTimer = null;
  }
  if (slideTimerA !== null) { window.clearTimeout(slideTimerA); slideTimerA = null; }
  if (slideTimerB !== null) { window.clearTimeout(slideTimerB); slideTimerB = null; }
  consoleCounter?.destroy();
  consoleCounter = null;
  consoleCounterNode = null;
  consoleCounterWidth = 0;
  consoleStamp?.destroy();
  consoleStamp = null;
  consoleStampNode = null;
  consoleStampWidth = 0;
  consoleClock?.destroy();
  consoleClock = null;
  consoleClockNode = null;
  heroAbort?.abort();
  heroAbort = null;
  heroInkObserver?.disconnect();
  heroInkObserver = null;
  heroLivePaused = false;
  heroLiveRemaining = LIVE_CYCLE_MS;
}

/* ------------------------------------------------------------------ */
/* Hero render (moved from views/home.ts)                              */
/* ------------------------------------------------------------------ */

export function tickerHeroHtml(
  allFrameworks: CorpusSummary[],
  titles: TitleSnapshotRow[],
  status: NewsStatusSnapshot | null,
  attention: UpdateAttentionItem[],
  articles: HomeNewsItem[],
  recent: RecentSectionItem[],
  totalSections: number,
  totalRead: number,
  projectsCount: number,
  frameworkFamilyCount?: number,
): string {
  const checkedAt = (state.navLibData as { checked_at?: number } | null)?.checked_at;
  const frSyncing = Boolean(status?.syncing);
  const openTab: TickerTabId = state.homeTickerTab || 'overview';
  const activeSlideIdx = tickerActiveSlideIndex(openTab, state.homeTickerSlide || 0);
  const { slides, bins, days, isoDays } = buildSystemSlides(allFrameworks, titles, status, attention, articles, totalSections);
  const activeSlide = slides[activeSlideIdx] ?? slides[0]!;
  const flapWidth = Math.max(1, ...slides.map(s => s.flapValue.length));
  const stampWidth = Math.max(4, ...slides.map(s => s.stamp.length));
  heroModel = { slides, bins, days, isoDays, flapWidth, stampWidth };

  const uscCount = allFrameworks.filter(c => c.tier === 'federal-statute').length;
  const cfrCount = titles.length;
  const frCount = Number(status?.articles || 0);
  const pulseCount = articles.filter(a => a && a.category !== 'enforcement').length;
  const cfrAlert = attention.some(a => a.tier === 'cfr');
  const frAlert = attention.some(a => a.tier === 'fr');

  const tabs: TickerTabDef[] = [
    {
      id: 'overview',
      abbr: 'Desk',
      fullName: 'Overview',
      sub: totalRead
        ? `${plural(totalRead, 'section')} studied${projectsCount ? ` across ${plural(projectsCount, 'workspace')}` : ''}`
        : 'All systems, reading desk and workspaces',
      metric: String(frameworkFamilyCount ?? allFrameworks.length),
      metricSub: (frameworkFamilyCount ?? allFrameworks.length) === 1 ? 'framework' : 'frameworks',
      alert: attention.length > 0,
    },
    {
      id: 'usc',
      abbr: 'U.S.C.',
      fullName: 'United States Code',
      sub: 'Enabling acts & CFR delegation chains',
      metric: String(uscCount),
      metricSub: uscCount === 1 ? 'statute' : 'statutes',
      refTier: 'usc',
    },
    {
      id: 'cfr',
      abbr: 'CFR',
      fullName: 'Code of Federal Regulations',
      sub: totalSections
        ? `${fmt(totalSections)} offline sections indexed locally`
        : 'Codified rules & offline editions',
      metric: String(cfrCount),
      metricSub: cfrCount === 1 ? 'title' : 'titles',
      refTier: 'cfr',
      alert: cfrAlert,
    },
    {
      id: 'fr',
      abbr: 'FR',
      fullName: 'Federal Register',
      sub: 'Daily rules, deadlines & public dockets',
      metric: frCount ? fmt(frCount) : '—',
      metricSub: frCount === 1 ? 'filing' : 'filings',
      refTier: 'fr',
      alert: frAlert,
    },
    {
      id: 'pulse',
      abbr: 'Pulse',
      fullName: 'Federal Register Pulse',
      sub: 'Latest rules, proposals and deadlines',
      metric: pulseCount ? fmt(pulseCount) : '0',
      metricSub: pulseCount === 1 ? 'item' : 'items',
      refTier: 'pulse',
    },
  ];

  const tabsHtml = tabs.map((t, idx) => {
    const isOpen = openTab === t.id;
    const tierAttr = t.refTier ? ` data-ref-tier="${t.refTier}"` : '';
    const num = String(idx + 1).padStart(2, '0');
    return `
      <button
        type="button"
        class="hm-tk-tab${isOpen ? ' is-open' : ''}${t.alert ? ' has-alert' : ''}"
        id="hm-tk-tab-${t.id}"
        data-hm-tk-tab="${t.id}"
        ${tierAttr}
        role="tab"
        aria-selected="${isOpen}"
        aria-expanded="${isOpen}"
      >
        <span class="hm-tk-tab-top">
          <span class="hm-tk-index">${num}</span>
          <span class="hm-tk-abbr">${escapeHtml(t.abbr)}</span>
          <span class="hm-tk-mini-num">${escapeHtml(t.metric)}<span class="hm-tk-metric-unit"> ${escapeHtml(t.metricSub)}</span></span>
        </span>
        <span class="hm-tk-expand" aria-hidden="${!isOpen}">
          <span class="hm-tk-expand-inner">
            <span class="hm-tk-fullname">${escapeHtml(t.fullName)}</span>
            <span class="hm-tk-sub">${escapeHtml(t.sub)}</span>
          </span>
        </span>
      </button>`;
  }).join('');

  const slidesHtml = slides.map((s, idx) => {
    const isActive = idx === activeSlideIdx;
    const idAttr = s.key === 'const' ? ' id="hm-sys-const"' : '';
    const rowsHtml = s.rows.map(r => {
      const inner = `
        <span class="hm-tk-row-tag">${escapeHtml(r.tag)}</span>
        <span class="hm-tk-row-text">${escapeHtml(r.text)}</span>
        <span class="hm-tk-row-meta">${escapeHtml(r.meta)}</span>`;
      if (r.href) {
        return `<a class="hm-tk-row is-link" href="${r.href}">${inner}</a>`;
      }
      return `<div class="hm-tk-row">${inner}</div>`;
    }).join('');
    return `
      <div class="hm-tk-slide${isActive ? ' is-active' : ''}"${idAttr} data-ref-tier="${s.refTier}" data-tk-slide="${s.key}" aria-hidden="${!isActive}">
        <div class="hm-tk-slide-main">
          <div class="hm-tk-slide-meta">
            <span class="hm-tk-slide-status">${s.statusHtml}</span>
            <span class="hm-tk-slide-foot">${escapeHtml(s.footer)}</span>
          </div>
          <div class="hm-tk-slide-headline">${escapeHtml(s.headline)}</div>
          <div class="hm-tk-rows">${rowsHtml}</div>
          <div class="hm-tk-slide-acts">${s.actionsHtml}</div>
        </div>
      </div>`;
  }).join('');

  const consoleHtml = `
    <aside class="hm-tk-console" aria-label="${escapeHtml(activeSlide.label)} instruments">
      <button type="button" class="hm-tk-stamp hm-tk-console-btn" data-hm-stamp="${activeSlide.stamp}" data-hm-console-act="stamp" title="Check edition status or open updates" aria-label="Status: ${escapeHtml(activeSlide.stamp)}"></button>
      <a class="hm-tk-flap-link" data-hm-flap-link href="${activeSlide.flapHref}" aria-label="${escapeHtml(activeSlide.flapValue)} ${escapeHtml(activeSlide.flapLabel)} — open ${escapeHtml(activeSlide.label)}">
        <span class="hm-tk-flap" data-hm-flap="${escapeHtml(activeSlide.flapValue)}" aria-hidden="true"></span>
        <span class="hm-tk-flap-lbl">${escapeHtml(activeSlide.flapLabel)}</span>
      </a>
      <a class="hm-tk-clock-wrap hm-tk-console-link" href="#/news?cat=public_inspection" title="Open Federal Register Public Inspection desk">
        <span class="hm-tk-clock-lbl">D.C. Register — ET</span>
        <span class="hm-tk-clock-flap" data-hm-clock-flap aria-hidden="true"></span>
        <span class="hm-tk-drop" data-hm-drop></span>
        <span class="hm-tk-drop-sub" data-hm-drop-sub></span>
      </a>
      <span class="hm-tk-hist">${heroHistogramSvgHtml(bins, days, isoDays)}<span class="hm-tk-hist-lbl" data-hm-hist-lbl>14-day activity</span></span>
    </aside>`;

  const verifiedText = checkedAt
    ? `Checked ${timeAgo(checkedAt * 1000)}`
    : titles.length
      ? `${plural(titles.length, 'CFR title')} & FR feed ready on this device`
      : 'Federal Register feed ready';

  const lastRead = recent[0];
  const resumeLinkHtml = lastRead
    ? `<a class="hm-inline-link hm-tk-resume" href="${sectionLinkHref(lastRead)}">Resume ${escapeHtml(lastRead.l)}</a>`
    : '';

  const statusLineHtml = attention.length
    ? `
      <div class="hm-tk-base-left">
        <span class="stat-dot is-stale" aria-hidden="true"></span>
        <span class="hm-tk-base-title">${escapeHtml(plural(attention.length, 'framework'))} need${attention.length === 1 ? 's' : ''} updating</span>
        <span class="hm-tk-base-meta">${escapeHtml(verifiedText)}</span>
      </div>
      <div class="hm-tk-base-acts">
        ${resumeLinkHtml}
        ${canManage() && attention.length > 1 ? `<button type="button" class="hm-inline-link" data-hm-act="update-all-attention">Update all (${attention.length})</button>` : ''}
        ${canManage() ? `<button type="button" class="hm-inline-link" data-hm-act="check-updates">Recheck</button>` : ''}
        <a class="hm-inline-link" href="#/library">Browse library</a>
      </div>`
    : `
      <div class="hm-tk-base-left">
        <span class="stat-dot is-synced" aria-hidden="true"></span>
        <span class="hm-tk-base-title">All editions current</span>
        <span class="hm-tk-base-meta">${escapeHtml(verifiedText)}</span>
      </div>
      <div class="hm-tk-base-acts">
        ${resumeLinkHtml}
        ${canManage() ? `<button type="button" class="hm-inline-link" data-hm-act="check-updates">Check for updates</button>` : ''}
        <a class="hm-inline-link" href="#/library">Browse library</a>
      </div>`;

  const attentionListHtml = attention.length
    ? `
      <div class="hm-tk-attn">
        ${attention.map(item => `
          <div class="hm-tk-attn-row" data-ref-tier="${item.tier}">
            <span class="tier-pip" aria-hidden="true"></span>
            <span class="hm-upd-code">${escapeHtml(item.code)}</span>
            <span class="hm-upd-name">${escapeHtml(item.name)}</span>
            <span class="hm-upd-detail">${escapeHtml(item.detail)}</span>
            ${canManage() ? `<button type="button" class="btn btn-sm" data-hm-act="${item.act}"${item.titleNum ? ` data-title="${item.titleNum}"` : ''}${item.act === 'sync-fr' && frSyncing ? ' disabled' : ''}>${escapeHtml(item.actionLabel)}</button>` : ''}
          </div>`).join('')}
      </div>`
    : '';

  const openTierAttr = openTab === 'usc' || openTab === 'cfr' || openTab === 'fr' || openTab === 'pulse'
    ? ` data-active-tier="${openTab}"`
    : ' data-active-tier="desk"';

  return `
    <section
      class="hm-updates hm-ticker-hero hm-systems ${attention.length ? 'is-attention' : 'is-synced'} has-open-tab"
      id="hm-updates"
      ${openTierAttr}
      data-slide-key="${TICKER_SLIDE_KEYS[activeSlideIdx] || 'const'}"
      aria-label="${attention.length ? 'Frameworks needing updates' : 'Federal framework live ticker'}"
    >
      <div class="hm-tk-rail" role="tablist" aria-label="Federal framework tickers">
        ${tabsHtml}
        <span class="hm-tk-ink" aria-hidden="true"></span>
      </div>
      <div class="hm-tk-stage" id="hm-tk-stage" aria-live="polite">
        <div class="hm-tk-deck" id="hm-tk-deck">${slidesHtml}</div>
        ${consoleHtml}
      </div>
      <div class="hm-tk-base">
        <div class="hm-tk-base-status">${statusLineHtml}</div>
        <span class="hm-tk-keycaps" aria-hidden="true">
          <span class="hm-tk-keycap-set"><kbd>←</kbd><kbd>→</kbd> tabs</span>
          ${HH_SEP}<span class="hm-tk-keycap-set"><kbd>G</kbd><kbd>D</kbd> calendar</span>
          ${HH_SEP}<span class="hm-tk-keycap-set"><kbd>/</kbd> search</span>
        </span>
        <div class="hm-tk-step-group" role="group" aria-label="Step hero tabs">
          <button type="button" class="icon-btn hm-tk-step" data-hm-step="prev" aria-label="Previous framework tab" title="Previous tab ([)">‹</button>
          <button type="button" class="icon-btn hm-tk-step" data-hm-step="next" aria-label="Next framework tab" title="Next tab (])">›</button>
        </div>
        <button type="button" class="hm-inline-link hm-tk-live" data-hm-live aria-pressed="false">Live cycle</button>
      </div>
      <div class="hm-tk-attn-host" data-hm-attn>${attentionListHtml}</div>
    </section>`;
}

export function syncTickerTabState(nextTab: TickerTabId): void {
  const root = document.getElementById('hm-updates');
  if (!root || !root.classList.contains('hm-ticker-hero')) return;

  root.classList.add('has-open-tab');
  root.dataset.activeTier = nextTab === 'usc' || nextTab === 'cfr' || nextTab === 'fr' || nextTab === 'pulse' ? nextTab : 'desk';

  root.querySelectorAll<HTMLButtonElement>('[data-hm-tk-tab]').forEach(btn => {
    const id = btn.dataset.hmTkTab as TickerTabId;
    const isOpen = nextTab === id;
    btn.classList.toggle('is-open', isOpen);
    btn.setAttribute('aria-selected', String(isOpen));
    btn.setAttribute('aria-expanded', String(isOpen));
    // Roving tabindex: only the open tab sits in the Tab order.
    btn.tabIndex = isOpen ? 0 : -1;
    const expand = btn.querySelector('.hm-tk-expand');
    if (expand) expand.setAttribute('aria-hidden', String(!isOpen));
  });

  positionHeroInk(true);

  const nextSlideIdx = tickerActiveSlideIndex(nextTab, state.homeTickerSlide || 0);
  transitionTickerSlide(nextSlideIdx);
}

/** Patch the live hero in place on background refreshes: deck, tabs, status
 *  and attention list swap while the persistent console (flap instances,
 *  clock, histogram) keeps running. Returns false if the hero is absent. */
export function patchHeroInPlace(
  allFrameworks: CorpusSummary[],
  titles: TitleSnapshotRow[],
  status: NewsStatusSnapshot | null,
  attention: UpdateAttentionItem[],
  articles: HomeNewsItem[],
  recent: RecentSectionItem[],
  totalSections: number,
  totalRead: number,
  projectsCount: number,
  frameworkFamilyCount?: number,
): boolean {
  const root = document.getElementById('hm-updates');
  if (!root || !root.classList.contains('hm-ticker-hero')) return false;
  const tpl = document.createElement('template');
  tpl.innerHTML = tickerHeroHtml(allFrameworks, titles, status, attention, articles, recent, totalSections, totalRead, projectsCount, frameworkFamilyCount);
  const fresh = tpl.content.querySelector<HTMLElement>('#hm-updates');
  if (!fresh) return false;

  root.className = fresh.className;
  root.dataset.slideKey = fresh.dataset.slideKey || root.dataset.slideKey || 'const';
  root.setAttribute('aria-label', fresh.getAttribute('aria-label') || '');
  const liveBtn = root.querySelector<HTMLElement>('[data-hm-live]');
  if (liveBtn && root.dataset.live === '1') liveBtn.textContent = 'Live cycle: on';

  // Tabs: patch metrics/alerts in place, preserving focus + roving tabindex.
  root.querySelectorAll<HTMLElement>('[data-hm-tk-tab]').forEach(btn => {
    const id = btn.dataset.hmTkTab || '';
    const freshBtn = fresh.querySelector<HTMLElement>(`[data-hm-tk-tab="${id}"]`);
    if (!freshBtn) return;
    btn.classList.toggle('has-alert', freshBtn.classList.contains('has-alert'));
    const num = btn.querySelector('.hm-tk-mini-num');
    const freshNum = freshBtn.querySelector('.hm-tk-mini-num');
    if (num && freshNum) num.innerHTML = freshNum.innerHTML;
    const sub = btn.querySelector('.hm-tk-sub');
    const freshSub = freshBtn.querySelector('.hm-tk-sub');
    if (sub && freshSub) sub.textContent = freshSub.textContent || '';
  });

  const deck = root.querySelector<HTMLElement>('#hm-tk-deck');
  const freshDeck = fresh.querySelector<HTMLElement>('#hm-tk-deck');
  if (deck && freshDeck) deck.innerHTML = freshDeck.innerHTML;

  const statusHost = root.querySelector<HTMLElement>('.hm-tk-base-status');
  const freshStatus = fresh.querySelector<HTMLElement>('.hm-tk-base-status');
  if (statusHost && freshStatus) statusHost.innerHTML = freshStatus.innerHTML;

  const attnHost = root.querySelector<HTMLElement>('[data-hm-attn]');
  const freshAttn = fresh.querySelector<HTMLElement>('[data-hm-attn]');
  if (attnHost && freshAttn) attnHost.innerHTML = freshAttn.innerHTML;

  // Histogram bars refresh without replaying the entrance (no is-boot class).
  const oldSvg = root.querySelector<HTMLElement>('.hm-tk-console .hm-hist-svg');
  const newSvg = fresh.querySelector<HTMLElement>('.hm-tk-console .hm-hist-svg');
  if (oldSvg && newSvg) oldSvg.replaceWith(newSvg.cloneNode(true));

  syncTickerTabState(state.homeTickerTab || 'overview');
  return true;
}

const HERO_TAB_ORDER: TickerTabId[] = ['overview', 'usc', 'cfr', 'fr', 'pulse'];

/** Keyboard stepping shared by the view-level keydown handler: arrow keys,
 *  Home/End and the `[` / `]` shortcuts move through the numbered index tabs. */
export function stepTickerTab(key: 'ArrowRight' | 'ArrowLeft' | 'Home' | 'End' | '[' | ']'): boolean {
  const root = document.getElementById('hm-updates');
  if (!root) return false;
  const cur = (root.dataset.activeTier === 'desk' ? 'overview' : root.dataset.activeTier) as TickerTabId;
  const idx = HERO_TAB_ORDER.indexOf(cur);
  if (idx < 0) return false;
  let nextIdx = -1;
  if (key === 'ArrowRight' || key === ']') nextIdx = (idx + 1) % HERO_TAB_ORDER.length;
  else if (key === 'ArrowLeft' || key === '[') nextIdx = (idx - 1 + HERO_TAB_ORDER.length) % HERO_TAB_ORDER.length;
  else if (key === 'Home') nextIdx = 0;
  else if (key === 'End') nextIdx = HERO_TAB_ORDER.length - 1;
  if (nextIdx < 0) return false;
  const next = HERO_TAB_ORDER[nextIdx]!;
  state.homeTickerTab = next;
  syncTickerTabState(next);
  document.getElementById(`hm-tk-tab-${next}`)?.focus();
  return true;
}