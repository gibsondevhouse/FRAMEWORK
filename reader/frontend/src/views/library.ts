import { state } from '../state';
import type { TransferJob } from '../state';
import { getJSON, invalidateTitleCaches } from '../api/client';
import { pollJobs, pollJobsIfActive, queueBatch, setJobs } from '../api/jobs';
import { on } from '../core/events';
import { onView } from '../core/view_dispatch';
import {
  amendedWeek, installedCorpusSummary, isStale, jobFor, jobStatus, LibraryCatalogData, LibrarySuite,
  LibraryTitleRow, rowName, suiteState, titleStatus,
} from '../core/library_meta';
import { HOME_CONTENT } from '../data/home_content';
import { updateChatContext } from '../components/chat';
import { clearTreeSelection, plural } from '../components/sidebar';
import { refreshTitles } from '../components/transfer_dock';
import { setViewHead } from '../components/view_head';
import { enterView, escapeHtml, icon, lsGet, lsGetJSON, lsSet, lsSetJSON, reduceMotion, showToast, skeletonHtml } from '../dom';
import { announce } from '../nav';
import { dom } from '../state_init';
import { fmt } from '../usage';
import { canManage } from '../core/hosted';
import { ensureFollows, followButtonHtml } from '../core/follows';
import {
  fmtBytes, fmtDate, fmtMB, fmtSections,
  emptyStateHtml, shortDate, statPill,
} from '../components/ui';
export {
  amendedWeek, fmtBytes, fmtDate, fmtMB, fmtSections, getJSON, isStale,
  jobFor, jobStatus, pollJobs, pollJobsIfActive, queueBatch, setJobs,
  shortDate, statPill, suiteState, titleStatus,
};

// Gate 63: Library metadata joins use an editorial dash, never `·` chains.
const LIB_SEP = '<span class="sep" aria-hidden="true"> — </span>';
const libJoinSep = (xs: Array<string | false | null | undefined>): string => xs.filter(Boolean).join(LIB_SEP);
import { kpiStripHtml, KpiCell, pageMastheadHtml, switchboardHtml, tabLeadHtml, bindSwitchboardKeys } from '../components/page_shell';
import { initLandmarksCarousel, landmarksCarouselHtml } from '../components/landmarks_carousel';
import { CFR_LANDMARK_REGULATIONS, cfrDeskSummary, cfrLandmarkHref, cfrTitleSearchTerms } from '../core/cfr_text';
import { createPopover, PopoverController } from '../components/popover';
import {
  authorizedBy, libDeskHtml, releaseLine, UscCatalog, UscCatalogTitle, UscSort, UscTreeNode,
  uscChipsHtml, uscDetailActions, uscDetailBodyHtml, uscDetailSub, uscJobFor, uscLibHref, uscStats,
  uscStatusPill, uscStory, uscTabHtml, uscCite,
} from './library_usc';
import { constTabCounts, constTabHtml, filterConstitutionDirectory, scheduleConstFtsSearch, syncConstFoldAllBtn } from './library_constitution';
import { plawScopeWith, plawSelected, plawTabCounts, plawTabHtml, schedulePlawFtsSearch } from './library_plaw';
import { fetchCongressLaws, fetchPlawStatus, plawCounts, PLAW_LIB_HREF, PlawLawRow, PlawStatus } from '../core/plaw';
import { uscTitleLabel } from '../core/usc_label';
import { CONST_LIB_HREF, CONST_START_HREF, clearConstCache, fetchConstitution } from '../core/constitution';
import type { ConstitutionStatus } from '../state';

export type LibSort = 'desk' | 'number' | 'updated';

export interface WireItem {
  title: number;
  amended?: string;
  count?: number;
  removed?: number;
  kind?: string;
  parts?: string[];
  first?: { name?: string };
}

export interface LibraryPartRow {
  id: string;
  l: string;
  d?: string;
  r?: boolean;
  leaves?: number;
  installed?: 'all' | 'some' | 'none';
  installed_sections?: number;
}

export interface LibraryTitleGroup {
  label?: string;
  parts: LibraryPartRow[];
}

export interface LibraryTitleDetailResponse {
  name?: string;
  reserved?: boolean;
  latest?: string | null;
  installed?: {
    whole?: boolean;
    edition?: string | null;
    section_count?: number;
  } | null;
  groups: LibraryTitleGroup[];
}

export interface LibrarySectionRow {
  id: string;
  t: 'section' | 'appendix';
  l: string;
  d?: string;
  r?: boolean;
  installed?: boolean;
}

export interface LibraryPartGroup {
  label?: string;
  sections: LibrarySectionRow[];
}

export interface LibraryPartDetailResponse {
  l: string;
  d?: string;
  installed?: 'all' | 'some' | 'none';
  groups: LibraryPartGroup[];
}

export type LibTab = 'overview' | 'constitution' | 'usc' | 'plaw' | 'cfr';
export const LIB_TAB_ORDER: LibTab[] = ['overview', 'constitution', 'usc', 'plaw', 'cfr'];
export const LIB_TAB_HREF: Record<LibTab, string> = {
  overview: '#/library', constitution: CONST_LIB_HREF, usc: '#/library/usc', plaw: PLAW_LIB_HREF, cfr: '#/library/cfr',
};

export interface LibViewState {
  /** tab = which switchboard tab; title/part = a CFR drill-down (tab 'cfr') or a U.S. Code title (tab 'usc'). */
  view: { tab: LibTab; title: number | null; part: string | null } | null;
  data: LibraryCatalogData | LibraryTitleDetailResponse | LibraryPartDetailResponse | null;
  usc: UscCatalog | null;
  constitution: ConstitutionStatus | null;
  plaw: PlawStatus | null;
  /** The Congress the Public Laws tab shows (#/library/plaw/{c}); null = the newest installed. */
  plawCongress: number | null;
  plawLaws: { congress: number; rows: PlawLawRow[] } | null;
  uscTree: { title: number; tree: UscTreeNode | null } | null;
  filter: string;
  sort: LibSort;
  cfrOnlyInstalled: boolean;
  uscSort: UscSort;
  uscOnlyInstalled: boolean;
  collapsedDesks: Set<string>;
  wire: { at: number; items: WireItem[]; failed?: boolean } | null;
  focusTab: boolean;
}

// --- Library: download titles, parts or sections from eCFR (#/library…) ---
// Three levels, like the sidebar: every title → one title's parts → one part's sections.
// Row actions (Download, Open, Update, Remove) appear on hover or focus. Downloads queue on
// the server and run one at a time; `jobs` polls while any are active, wherever you are,
// and refreshes the title list (and this page) as each finishes.
export const lib: LibViewState = {
  view: null, data: null, usc: null, constitution: null, plaw: null, plawCongress: null, plawLaws: null, uscTree: null, filter: '', sort: 'desk', cfrOnlyInstalled: false, uscSort: 'desk', uscOnlyInstalled: false, collapsedDesks: new Set(), wire: null, focusTab: false,
};

const savedSort = lsGet('libSort');
if (savedSort === 'desk' || savedSort === 'number' || savedSort === 'updated') {
  lib.sort = savedSort;
}
const savedUscSort = lsGet('libUscSort');
if (savedUscSort === 'desk' || savedUscSort === 'number') {
  lib.uscSort = savedUscSort;
}
const savedCollapsed = lsGetJSON<string[]>('libCollapsedDesks');
if (Array.isArray(savedCollapsed)) {
  lib.collapsedDesks = new Set(savedCollapsed.filter(k => typeof k === 'string'));
}

state.jobs = { current: null, queued: [], recent: [] };
state.jobsTimer = null;
state.jobsSeenActive = new Set();
// ids of jobs this page has seen queued or running
state.lastJobsKey = '';

const removeTimers = new WeakMap<Element, ReturnType<typeof setTimeout>>();
let libMorePop: PopoverController | null = null;

function ensureLibMorePop(): PopoverController {
  if (libMorePop) return libMorePop;
  const el = document.createElement('div');
  el.className = 'popover lib-more-pop';
  el.id = 'lib-more-pop';
  el.setAttribute('role', 'menu');
  el.hidden = true;
  document.body.appendChild(el);
  libMorePop = createPopover({
    el,
    triggerSelector: '[data-lib-more]',
    placement: 'bottom',
    offset: 6,
  });
  return libMorePop;
}

export function libManageBtnHtml(removeAct: 'const-remove' | 'plaw-remove', label: string): string {
  return `<button type="button" class="btn btn-icon lib-more-btn" data-lib-more="${removeAct}" data-lib-more-label="${escapeHtml(label)}" aria-label="More options for ${escapeHtml(label)}" aria-haspopup="menu" aria-expanded="false" title="More options">${icon('more')}</button>`;
}

// Status helpers are imported from core/library_meta and re-exported above.

const fetchUscCatalog = (): Promise<UscCatalog | null> => getJSON<UscCatalog>('/api/usc/catalog?appendix=true').catch(() => null);

const installedCfrSet = (): Set<number> => new Set((state.installedTitles || []).map(t => t.title));

async function fetchView(tab: LibTab, title: number | null, part: string | null): Promise<void> {
  if (tab === 'usc' && title) {
    const [cat, jobs] = await Promise.all([
      fetchUscCatalog(),
      getJSON<NonNullable<LibraryCatalogData['jobs']>>('/api/library/jobs').catch(() => null),
    ]);
    const row = cat?.titles.find(t => t.title === title);
    const tree = row?.installed ? await getJSON<UscTreeNode>(`/api/usc/${title}/tree`).catch(() => null) : null;
    if (jobs) setJobs(jobs);
    lib.usc = cat;
    lib.uscTree = { title, tree };
    return;
  }
  if (!title) {
    const [data, cat, constitution, plaw] = await Promise.all([
      getJSON<LibraryCatalogData>('/api/library'), fetchUscCatalog(), fetchConstitution({ force: true }), fetchPlawStatus(),
    ]);
    setJobs(data.jobs);
    lib.data = data;
    lib.usc = cat;
    lib.constitution = constitution;
    lib.plaw = plaw;
    if (tab === 'plaw' && plaw?.installed) {
      const sel = plawSelected(plaw, lib.plawCongress);
      if (plawCounts(plaw).has(sel) && lib.plawLaws?.congress !== sel) {
        lib.plawLaws = { congress: sel, rows: await fetchCongressLaws(sel).catch(() => []) };
      }
    }
    return;
  }
  const url = part ? `/api/library/${title}/part/${encodeURIComponent(part)}` : `/api/library/${title}`;
  const [data, cat] = await Promise.all([
    getJSON<LibraryTitleDetailResponse & LibraryPartDetailResponse>(url),
    lib.usc ? Promise.resolve(lib.usc) : fetchUscCatalog(),
  ]);
  lib.data = data;
  lib.usc = cat;
}

export async function loadLibrary(tab: LibTab = 'overview', title?: number | null, part?: string | null): Promise<void> {
  const normTitle = title ?? null;
  const normPart = part ?? null;
  const seq = state.routeSeq;
  state.currentSection = null;
  state.currentPart = null;
  clearTreeSelection();
  updateChatContext();
  setViewHead('');
  const prev = lib.view;
  const sameView = Boolean(prev && prev.tab === tab && prev.title === normTitle && prev.part === normPart);
  // Switching between the front tabs keeps the page on screen while the data refreshes.
  const frontSwitch = Boolean(!normTitle && prev && !prev.title && lib.data && dom.view.querySelector('.lib-front'));
  if (!sameView) {
    lib.filter = '';
    if (!frontSwitch) dom.view.innerHTML = skeletonHtml(normTitle ? 'list' : 'cards', 'Loading the library…');
  }
  lib.view = { tab, title: normTitle, part: normPart };
  if (frontSwitch && !sameView) renderLibrary(false);
  try {
    await fetchView(tab, normTitle, normPart);
    if (seq !== state.routeSeq) return;
    renderLibrary(!sameView && !frontSwitch);
    pollJobsIfActive();
    if (!normTitle && tab === 'cfr') loadWire();
  } catch (err) {
    if (seq !== state.routeSeq) return;
    const message = err instanceof Error ? err.message : String(err);
    dom.view.innerHTML = emptyStateHtml({
      title: 'Couldn’t load the library',
      body: escapeHtml(message),
      actionsHtml: '<button type="button" class="btn" id="lib-retry">Try again</button>',
    });
    document.getElementById('lib-retry')?.addEventListener('click', () => loadLibrary(tab, normTitle, normPart));
  }
}

/** #/library/plaw[/{congress}]: the Public Laws tab, showing one Congress's laws. */
export function loadPlawTab(congress: number | null): Promise<void> {
  if (lib.plawCongress !== congress) lib.filter = '';
  lib.plawCongress = congress;
  return loadLibrary('plaw', null, null);
}

// Refetch the page's data in place (after a download or removal), keeping filter and scroll.
export async function refreshLibrary(): Promise<void> {
  if (!lib.view || !dom.view.querySelector('.lib')) return;
  const { tab, title, part } = lib.view;
  const seq = state.routeSeq;
  try {
    await fetchView(tab, title, part);
    if (seq !== state.routeSeq || !dom.view.querySelector('.lib')) return;   // navigated away mid-fetch
    renderLibrary(false);
  } catch { /* keep what's on screen */ }
}

// The library page re-renders when jobs start/finish/change state.

export function actBtn(act: string, label: string, attrs: string, cls = ''): string {
  if (!canManage()) return '';
  return `<button type="button" class="lib-act${cls ? ' ' + cls : ''}" data-act="${act}" ${attrs}>${label}</button>`;
}

export interface LibRowOpts {
  href?: string;
  num: string;
  name: string;
  status?: string;
  actions?: string;
  dim?: boolean;
  key?: string;
}

export function libRow({ href, num, name, status, actions, dim, key }: LibRowOpts): string {
  const main = href
    ? `<a class="lib-main" href="${href}"><span class="lib-num">${escapeHtml(num)}</span><span class="lib-name">${escapeHtml(name)}</span></a>`
    : `<span class="lib-main"><span class="lib-num">${escapeHtml(num)}</span><span class="lib-name">${escapeHtml(name)}</span></span>`;
  return `<div class="lib-row${dim ? ' is-dim' : ''}${actions ? ' has-actions' : ''}" data-hay="${escapeHtml(`${num} ${name}`.toLowerCase())}"${key ? ` data-key="${escapeHtml(key)}"` : ''}>
    ${main}<span class="lib-status">${status || ''}</span><span class="lib-actions">${actions || ''}</span></div>`;
}

export const libHref = (title?: number | null, part?: string | null): string =>
  (title ? `#/library/cfr/${title}` : '#/library') + (part ? `/part/${encodeURIComponent(part)}` : '');

export function renderStatusPill(t: LibraryTitleRow, opts: { bare?: boolean; title?: string } = {}): string {
  const s = titleStatus(t);
  return statPill(s.state, s.text, { title: s.title, ...opts });
}

export function relTime(ms: number): string {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return shortDate(new Date(ms).toISOString().slice(0, 10));
}

// --- The front page (#/library): a newsroom of titles ---
// Masthead (edition, counts) → four metric tiles → the broadsheet lead: the featured
// compliance suite (65%) beside the Regulatory Wire, eCFR's latest amendments (35%) → the
// other suites → every title as a brief under its topic desk (or ordered by number or by
// last amendment). Briefs: kicker (title number, agencies), status pill, headline, one-line
// summary, dateline (amended — sections — size); actions slide in on hover or focus.
export const LIB_SORTS: Array<[LibSort, string]> = [['desk', 'By topic'], ['number', 'By number'], ['updated', 'Recently amended']];

export function titleActions(t: LibraryTitleRow): string {
  if (t.reserved || jobFor(t.title, 'title')) return '';
  const inst = t.installed;
  if (!inst) return canManage() ? actBtn('download', `${icon('download')}Download`, `data-title="${t.title}"`, 'is-primary') : '';
  return `<a class="lib-act" href="#/title/${t.title}/">Read</a>`
    + followButtonHtml('cfr', String(t.title), 'lib-act fd-follow-btn')
    + (canManage() ? (inst.whole ? '' : actBtn('download', 'Download all', `data-title="${t.title}"`))
      + (isStale(t) ? actBtn('update', 'Update', `data-title="${t.title}" title="eCFR has a newer edition (${escapeHtml(fmtDate(t.latest))})"`) : '')
      + actBtn('remove', 'Remove', `data-title="${t.title}"`, 'is-danger') : '');
}

export function libStory(t: LibraryTitleRow): string {
  const inst = t.installed;
  const agencies = (t.agencies || []).slice(0, 3);
  const name = escapeHtml(t.name || '');
  const headline = t.reserved ? name : `<a href="${libHref(t.title)}">${name}</a>`;
  const sections = inst ? inst.section_count : t.sections;
  const metaParts = [
    !t.reserved && sections ? fmtSections(sections) : '',
    inst?.bytes ? fmtBytes(inst.bytes) : (!t.reserved && t.size_mb ? fmtMB(t.size_mb) : ''),
  ].filter(Boolean);
  const st = titleStatus(t);
  const statusEl = (inst || t.reserved || jobFor(t.title, 'title'))
    ? renderStatusPill(t, { bare: st.state !== 'stale' && st.state !== 'busy' })
    : '';
  const acts = titleActions(t);
  const auth = t.reserved ? [] : authorizedBy(t.title, lib.usc);
  const aliases = t.reserved ? '' : cfrTitleSearchTerms(t.title);
  const hay = `${t.title} title cfr ${t.name || ''} ${t.summary || ''} ${aliases} ${t.desk || ''} ${(t.agencies || []).join(' ')} ${auth.map(u => `${u.title} usc`).join(' ')}`.toLowerCase();
  return `<article class="lib-story${t.reserved ? ' is-dim' : ''}${acts ? ' has-actions' : ''}" data-ref-tier="cfr" data-hay="${escapeHtml(hay)}">
    <span class="story-code">Title ${t.title}</span>
    <div class="story-body">
      <div class="story-head-line">
        <h3 class="story-name">${headline}</h3>
        ${agencies.length ? `<span class="story-ag">${agencies.map(escapeHtml).join(', ')}</span>` : ''}
      </div>
      ${t.summary ? `<p class="story-dek">${escapeHtml(t.summary)}</p>` : ''}
    </div>
    <div class="story-foot">
      <span class="story-date">${libJoinSep(metaParts)}${statusEl ? `${metaParts.length ? LIB_SEP : ''}${statusEl}` : ''}</span>
      ${acts ? `<div class="story-actions">${acts}</div>` : ''}
    </div>
  </article>`;
}

export function libMetrics(d: LibraryCatalogData): string {
  const live = d.titles.filter(t => !t.reserved);
  const inst = live.filter(t => t.installed);
  const sections = inst.reduce((a, t) => a + (t.installed?.section_count || 0), 0);
  const bytes = inst.reduce((a, t) => a + (t.installed?.bytes || 0), 0);
  const stale = live.filter(isStale);
  const { cut, recent } = amendedWeek(d);
  const updating = [state.jobs.current, ...state.jobs.queued].some(j => j && j.kind === 'update');
  const cells: KpiCell[] = [
    {
      labelHtml: '<span class="stat-dot is-synced" aria-hidden="true"></span>eCFR',
      valueHtml: 'Online',
      subHtml: d.checked_at ? `Title list checked ${escapeHtml(relTime(d.checked_at * 1000))}` : `${live.length} titles tracked`,
    },
    {
      labelHtml: 'Installed',
      valueHtml: `${inst.length} <span class="pg-kpi-of">of ${live.length}</span>`,
      subHtml: libJoinSep([fmtSections(sections) || 'No sections yet', bytes ? `${fmtBytes(bytes)} on disk` : '']),
    },
    {
      labelHtml: 'Amended this week',
      valueHtml: String(recent),
      subHtml: cut ? `Since ${escapeHtml(shortDate(cut))}${recent ? `${LIB_SEP}<button type="button" class="metric-link" data-sort="updated">Show</button>` : ''}` : 'No edition date',
    },
    stale.length
      ? {
        labelHtml: '<span class="stat-dot is-stale" aria-hidden="true"></span>Editions',
        valueHtml: `${stale.length} outdated`,
        subHtml: updating ? statPill('busy', 'Updating', { bare: true })
          : (canManage() ? `<button type="button" class="metric-link is-strong" data-act="update-all">Update CFR ${icon('chevronRight')}</button>` : ''),
        alert: true,
      }
      : {
        labelHtml: 'Editions',
        valueHtml: inst.length ? 'Current' : '—',
        subHtml: inst.length ? 'Every installed title is up to date' : 'Nothing installed yet',
      },
  ];
  return kpiStripHtml(cells, { label: 'CFR at a glance', refTier: 'cfr', cls: 'lib-metrics' });
}

export function suiteHero(s: LibrarySuite, d: LibraryCatalogData): string {
  const st = suiteState(s, d);
  const rows = st.ts.map(t => {
    const parts = (HOME_CONTENT[t.title]?.cards || []).slice(0, 3);
    const partHref = (p: string) => (t.installed && t.installed.whole ? `#/title/${t.title}/part/${encodeURIComponent(p)}` : libHref(t.title, p));
    return `<li class="suite-row">
      <span class="suite-num">${t.title}</span>
      <div class="suite-row-body">
        <a class="suite-name" href="${libHref(t.title)}">${escapeHtml(t.name || '')}</a>
        <span class="suite-ag">${(t.agencies || []).slice(0, 3).map(escapeHtml).join(' ')}</span>
        ${parts.length ? `<div class="suite-parts">${parts.map(c => {
          const [num, ...rest] = c.title.replace(/^Part\s+/, '').split(' — ');
          return `<a href="${partHref(c.part)}"><span class="suite-part-num">${escapeHtml(num)}</span>${escapeHtml(rest.join(' — '))}</a>`;
        }).join('')}</div>` : ''}
        <div class="suite-meta">${libJoinSep([
          t.amended ? `Amended ${escapeHtml(shortDate(t.amended))}` : '',
          fmtSections(t.installed ? t.installed.section_count : t.sections),
          t.size_mb ? fmtMB(t.size_mb) : '',
          t.installed && t.installed.bytes ? `${fmtBytes(t.installed.bytes)} on disk` : '',
        ].map(x => x && `<span>${x}</span>`).filter(Boolean))}</div>
      </div>
      ${t.installed || t.reserved ? renderStatusPill(t, { bare: true }) : ''}
    </li>`;
  }).join('');
  const action = st.label
    ? (canManage() ? `<button type="button" class="btn btn-accent" data-act="download-suite" data-suite="${escapeHtml(s.id)}">${icon('download')}${escapeHtml(st.label)}</button>` : '')
    : st.busy.length ? '' : `<a class="btn" href="#/title/${st.ts[0] ? st.ts[0].title : ''}/">Open in reader</a>`;
  return `<article class="suite-hero has-tier-bar" data-ref-tier="cfr" aria-labelledby="suite-${escapeHtml(s.id)}">
    <div class="story-top"><span class="story-kicker"><span class="ref-badge">Featured bundle</span>${s.badge ? `${LIB_SEP}${escapeHtml(s.badge)}` : ''}</span>${st.pill}</div>
    <h2 class="suite-title" id="suite-${escapeHtml(s.id)}">${escapeHtml(s.name)}</h2>
    <p class="suite-dek">${escapeHtml(s.summary)}</p>
    <ul class="suite-rows">${rows}</ul>
    ${(s.usc_titles || []).length ? `<div class="story-links suite-usc"><span class="story-links-lbl">Also installs the statutes</span>${uscChipsHtml((s.usc_titles || []).map(n => lib.usc?.titles.find(u => u.title === n)).filter((u): u is UscCatalogTitle => Boolean(u)))}</div>` : ''}
    <div class="suite-foot">
      <span class="suite-telemetry">${libJoinSep([plural(st.total, 'title'), fmtSections(s.sections), s.size_mb ? `${fmtMB(s.size_mb)} of text` : ''])}</span>
      ${action}
    </div>
  </article>`;
}

export function suiteCard(s: LibrarySuite, d: LibraryCatalogData): string {
  const st = suiteState(s, d);
  const titles = st.ts.length
    ? st.ts.map(t => `<a href="${libHref(t.title)}"><span class="suite-part-num">${t.title}</span>${escapeHtml(t.name || '')}</a>`).join('')
    : (s.titles || []).map(n => `<span><span class="suite-part-num">${n}</span>Title ${n} CFR</span>`).join('');
  const action = st.label
    ? actBtn('download-suite', `${icon('download')}${escapeHtml(st.label)}`, `data-suite="${escapeHtml(s.id)}"`, 'is-primary') : '';
  return `<article class="suite-card has-tier-bar" data-ref-tier="cfr">
    <div class="story-top"><span class="story-kicker"><span class="ref-badge">CFR pack</span>${s.badge ? `${LIB_SEP}${escapeHtml(s.badge)}` : ''}</span>${st.pill}</div>
    <h3 class="story-name">${escapeHtml(s.name)}</h3>
    <p class="story-dek">${escapeHtml(s.summary)}</p>
    <div class="suite-parts suite-card-titles">${titles}</div>
    <div class="story-foot"><span class="story-date">${libJoinSep([fmtSections(s.sections), fmtMB(s.size_mb)])}</span>${action}</div>
  </article>`;
}

// The Regulatory Wire: the five most recently amended titles, newest first. Dates come with
// the catalog; what changed (`/api/library/wire`, eCFR's version history) fills in after.
export function wireSummary(c: WireItem | null | undefined): string {
  if (!c) return '<span class="wire-pending" aria-hidden="true"></span>';
  if (!c.count) return '';
  if (c.removed === c.count) return escapeHtml(`${plural(c.count, 'section')} removed`);
  const verb = c.kind === 'revised' ? 'revised' : 'amended';
  const parts = (c.parts || []).slice(0, 3);
  const more = (c.parts || []).length - parts.length;
  const where = parts.length ? ` in ${parts.length + more === 1 ? 'Part' : 'Parts'} ${parts.join(', ')}${more > 0 ? ` +${more}` : ''}` : '';
  return `${escapeHtml(`${plural(c.count, 'section')} ${verb}${where}`)}${c.first && c.first.name ? `<span class="wire-first">${escapeHtml(c.first.name)}</span>` : ''}`;
}

export function libWire(d: LibraryCatalogData): string {
  const top = d.titles.filter(t => !t.reserved && Boolean(t.amended))
    .sort((a, b) => (b.amended || '').localeCompare(a.amended || '') || a.title - b.title).slice(0, 5);
  const byTitle = new Map((lib.wire?.items || []).map(c => [c.title, c]));
  const failed = Boolean(lib.wire && lib.wire.failed);
  const listHtml = top.length
    ? `<ol class="wire-items">${top.map(t => {
        const c = byTitle.get(t.title);
        // Loading: a placeholder line. Loaded: what changed, if eCFR said. Failed: nothing.
        const summary = !lib.wire ? wireSummary(null) : failed || !c || c.amended !== t.amended ? '' : wireSummary(c);
        return `<li class="wire-entry"><a href="${libHref(t.title)}">
          <span class="wire-entry-head"><span class="wire-entry-title">Title ${t.title}${(t.agencies || [])[0] ? `${LIB_SEP}${escapeHtml(t.agencies![0])}` : ''}</span>
            <time class="wire-entry-date" datetime="${escapeHtml(t.amended || '')}">${escapeHtml(shortDate(t.amended))}</time></span>
          <span class="wire-entry-name">${escapeHtml(t.name || '')}</span>
          ${summary ? `<span class="wire-entry-summary">${summary}</span>` : ''}
        </a></li>`;
      }).join('')}</ol>
      <div class="wire-foot"><button type="button" class="wire-link" data-sort="updated">All titles by last amendment ${icon('chevronRight')}</button></div>`
    : '<p class="wire-empty">No recent eCFR amendment dates in this catalog slice.</p>';
  return `<aside class="reg-wire${top.length ? '' : ' is-empty'}" id="lib-wire" aria-labelledby="wire-title">
    <div class="wire-head">
      <h2 class="wire-title" id="wire-title">${icon('activity')}The Regulatory Wire</h2>
      <span class="wire-badge">Live eCFR</span>
    </div>
    <p class="wire-sub">Latest amendments, newest first</p>
    ${listHtml}
  </aside>`;
}

export async function loadWire(): Promise<void> {
  if (lib.wire && Date.now() - lib.wire.at < 30 * 60 * 1000 && !lib.wire.failed) return;
  try {
    lib.wire = { at: Date.now(), items: await getJSON<WireItem[]>('/api/library/wire') };
  } catch {
    lib.wire = { at: Date.now(), items: [], failed: true };
  }
  const el = document.getElementById('lib-wire');
  if (el && lib.data && lib.view && !lib.view.title) el.outerHTML = libWire(lib.data as LibraryCatalogData);
}

export function cfrLandmarksHtml(d: LibraryCatalogData): string {
  const wholeSet = new Set(cfrLive(d).filter(t => t.installed?.whole).map(t => t.title));
  const instKey = [...wholeSet].sort((a, b) => a - b).join(',');
  return landmarksCarouselHtml({
    id: 'cfr-landmarks',
    ariaLabel: 'Landmark regulations',
    heading: 'Landmark regulations',
    refTier: 'cfr',
    instKey,
    items: CFR_LANDMARK_REGULATIONS.map(lm => ({
      href: cfrLandmarkHref(lm, wholeSet),
      cite: lm.cite,
      why: lm.why,
      label: lm.label,
    })),
  });
}

export function cfrChapterKeys(d: LibraryCatalogData, onlyInstalled = false): string[] {
  const live = d.titles.filter(t => !t.reserved && (!onlyInstalled || Boolean(t.installed)));
  const reserved = onlyInstalled ? [] : d.titles.filter(t => t.reserved);
  const names = [...(d.desks || [])];
  for (const t of live) if (t.desk && !names.includes(t.desk)) names.push(t.desk);
  const keys = names.filter(name => live.some(t => t.desk === name)).map(name => `cfr:${name}`);
  if (reserved.length) keys.push('cfr:Reserved');
  return keys;
}

export function libTitleList(d: LibraryCatalogData, sort: LibSort, onlyInstalled = false): string {
  const live = d.titles.filter(t => !t.reserved && (!onlyInstalled || Boolean(t.installed)));
  const reserved = onlyInstalled ? [] : d.titles.filter(t => t.reserved);
  const desk = (name: string, ts: LibraryTitleRow[], extra = '') => {
    const key = `cfr:${name}`;
    const isRes = name === 'Reserved';
    const instCount = ts.filter(t => t.installed).length;
    const countLabel = plural(ts.length, 'title');
    const kicker = isRes
      ? 'Reserved'
      : instCount > 0 ? `${instCount} of ${ts.length} installed` : countLabel;
    const pills = isRes
      ? ''
      : ts.map(t => `<button type="button" class="const-ch-pill${t.installed ? ' is-installed' : ''}" data-const-jump="${escapeHtml(t.installed ? `#/title/${t.title}/` : libHref(t.title))}" title="${escapeHtml(`${t.title} CFR — ${t.name || ''}${t.installed ? ' (Installed)' : ''}`)}">${t.title} CFR</button>`).join('');
    return libDeskHtml({
      key,
      chapter: true,
      kicker,
      name,
      ariaLabel: name,
      count: ts.length,
      unit: 'title',
      countLabel,
      summary: cfrDeskSummary(name),
      previewPillsHtml: pills,
      bodyHtml: ts.map(libStory).join(''),
      extraClass: extra,
      collapsed: lib.collapsedDesks.has(key),
    });
  };
  if (sort === 'number' || sort === 'updated') {
    const ordered = sort === 'number' ? live : [...live].sort((a, b) => (b.amended || '').localeCompare(a.amended || '') || a.title - b.title);
    return (ordered.length ? `<div class="lib-stories is-flat">${ordered.map(libStory).join('')}</div>` : '')
      + (reserved.length ? desk('Reserved', reserved) : '');
  }
  const names = [...(d.desks || [])];
  for (const t of live) if (t.desk && !names.includes(t.desk)) names.push(t.desk);
  return names.map(name => {
    const ts = live.filter(t => t.desk === name);
    return ts.length ? desk(name, ts) : '';
  }).join('') + (reserved.length ? desk('Reserved', reserved) : '');
}

// --- The front tabs (#/library, #/library/usc, #/library/cfr) ---
// One masthead and switchboard (components/page_shell) over three panels: Overview (both
// codes: updates due, bundles, what's installed), U.S. Code (views/library_usc) and CFR
// (eCFR metrics, the featured bundle beside the Regulatory Wire, every title by desk).
// The Federal Register lives in the Newsroom; the masthead links there.

function cfrLive(d: LibraryCatalogData): LibraryTitleRow[] {
  return d.titles.filter(t => !t.reserved);
}

function anyUpdating(): boolean {
  return [state.jobs.current, ...state.jobs.queued].some(j => j && (j.kind === 'update' || j.kind === 'usc-update'));
}

function collectionCount(d: LibraryCatalogData, cat: UscCatalog | null): number {
  const live = cfrLive(d);
  const inst = live.filter(t => t.installed);
  const u = uscStats(cat);
  return [
    Boolean(lib.constitution?.installed),
    u.inst.length > 0,
    Boolean(lib.plaw?.installed),
    inst.length > 0,
  ].filter(Boolean).length;
}

function libTabsHtml(d: LibraryCatalogData, cat: UscCatalog | null, tab: LibTab): string {
  const live = cfrLive(d);
  const inst = live.filter(t => t.installed);
  const stale = live.filter(isStale);
  const u = uscStats(cat);
  const due = stale.length + u.stale.length;
  const { newest } = amendedWeek(d);
  const installedCollections = collectionCount(d, cat);
  return switchboardHtml({
    id: 'lib-tabs',
    idPrefix: 'lib-tab',
    dataAttr: 'lib-tab',
    panelId: 'lib-tab-body',
    label: 'Library sections',
    active: tab,
    tabs: [
      {
        id: 'overview', label: 'Overview', abbr: 'Overview', href: LIB_TAB_HREF.overview,
        countLabel: `${installedCollections} of 4`,
        sub: due ? `${due} ${due === 1 ? 'update' : 'updates'} available` : `${inst.length + u.inst.length} titles installed`,
        alert: due > 0,
      },
      {
        id: 'constitution', label: 'Constitution', abbr: 'Const.', refTier: 'const', href: LIB_TAB_HREF.constitution,
        ...constTabCounts(lib.constitution),
      },
      {
        id: 'usc', label: 'U.S. Code', abbr: 'U.S.C.', refTier: 'usc', href: LIB_TAB_HREF.usc,
        countLabel: `${u.inst.filter(t => t.title < 100).length}/${u.main.length || 53}`,
        sub: releaseLine(cat),
        alert: u.stale.length > 0, alertTitle: 'Updates available',
      },
      {
        id: 'plaw', label: 'Public Laws', abbr: 'Pub. L.', refTier: 'usc', href: LIB_TAB_HREF.plaw,
        ...plawTabCounts(lib.plaw),
      },
      {
        id: 'cfr', label: 'Regulations', abbr: 'CFR', refTier: 'cfr', href: LIB_TAB_HREF.cfr,
        countLabel: `${inst.length}/${live.length}`,
        sub: newest ? `Edition ${shortDate(newest)}` : 'Federal regulations',
        alert: stale.length > 0, alertTitle: 'Updates available',
      },
    ],
  });
}

function updateRows(d: LibraryCatalogData, cat: UscCatalog | null): string {
  const rows: string[] = [];
  for (const t of uscStats(cat).stale) {
    const j = uscJobFor(t.title);
    const staleLabel = cat?.release?.current_through ? `Edition ${cat.release.current_through} available` : 'Update available';
    rows.push(libRow({
      href: uscLibHref(t.title), num: uscCite(t.title), name: t.name,
      status: j ? jobStatus(j) : statPill('stale', staleLabel, { bare: true }),
      actions: j ? '' : (canManage() ? `<button type="button" class="lib-act" data-act="usc-update" data-usc-title="${t.title}">Update</button>` : ''),
    }));
  }
  for (const t of cfrLive(d).filter(isStale)) {
    const j = jobFor(t.title, 'title');
    rows.push(libRow({
      href: libHref(t.title), num: `${t.title} CFR`, name: t.name || '',
      status: j ? jobStatus(j) : statPill('stale', `Edition ${shortDate(t.latest)} available`, { bare: true }),
      actions: j ? '' : actBtn('update', 'Update', `data-title="${t.title}"`),
    }));
  }
  return rows.join('');
}

function corpusRowHtml(opts: {
  id: string;
  refTier: string;
  title: string;
  desc: string;
  status: string;
  href: string;
  infoHref: string;
  actionLabel: string;
}): string {
  return `<article class="lib-corpus-row" id="${escapeHtml(opts.id)}" data-ref-tier="${escapeHtml(opts.refTier)}">
    <div class="lib-fw-top">
      <a class="lib-corpus-title" href="${escapeHtml(opts.href)}">${escapeHtml(opts.title)}</a>
      <span class="lib-corpus-status">${escapeHtml(opts.status)}</span>
    </div>
    <p class="lib-corpus-desc">${escapeHtml(opts.desc)}</p>
    <div class="lib-fw-actions">
      <a class="btn btn-sm" href="${escapeHtml(opts.href)}">${escapeHtml(opts.actionLabel)}</a>
      <a class="btn btn-sm lib-fw-info" href="${escapeHtml(opts.infoHref)}" aria-label="About ${escapeHtml(opts.title)}">${icon('info')} Info</a>
    </div>
  </article>`;
}

function overviewHtml(d: LibraryCatalogData, cat: UscCatalog | null): string {
  const live = cfrLive(d);
  const inst = live.filter(t => t.installed);
  const u = uscStats(cat);
  const constInstalled = Boolean(lib.constitution?.installed);
  const constBytes = Number(lib.constitution?.meta?.xml_bytes || 0);
  const plawInstalled = Boolean(lib.plaw?.installed);
  const plawLaws = Number(lib.plaw?.law_count || 0);
  const cfrBytes = inst.reduce((a, t) => a + (t.installed?.bytes || 0), 0);
  const due = live.filter(isStale).length + u.stale.length;
  const rows = updateRows(d, cat);
  const unchecked = u.inst.length && !cat?.release
    ? `<div class="lib-row has-note"><span class="lib-main"><span class="lib-num">U.S.C.</span><span class="lib-name">U.S. Code updates haven’t been checked yet</span></span><span class="lib-status">${canManage() ? `<button type="button" class="lib-act" data-act="usc-check">Check now</button>` : ''}</span><span class="lib-actions"></span></div>` : '';
  const updates = rows || unchecked
    ? `<section class="lib-well lib-updates-well" aria-label="Updates available">
        <div class="lib-well-head"><h2 class="lib-well-title">Updates available</h2>${due ? `<span class="lib-well-meta">${plural(due, 'title')}</span>` : ''}</div>
        <div class="lib-list">${rows}${unchecked}</div>
      </section>` : '';

  const collections = `<section class="lib-fw-band" aria-label="Frameworks">
    <div class="lib-collections is-grid-2x2">
      ${corpusRowHtml({
        id: 'lib-col-const', refTier: 'const', title: 'U.S. Constitution',
        desc: 'Separates power across three coequal branches, divides authority with the States, and anchors individual rights across the original 1787 charter and 27 amendments.',
        status: constInstalled ? ['Installed', constBytes ? fmtBytes(constBytes) : ''].filter(Boolean).join(' — ') : 'Not installed',
        href: LIB_TAB_HREF.constitution,
        infoHref: CONST_START_HREF,
        actionLabel: constInstalled ? 'Open' : 'Browse',
      })}
      ${corpusRowHtml({
        id: 'lib-col-usc', refTier: 'usc', title: 'U.S. Code',
        desc: 'Consolidates the general and permanent statutes passed by Congress into 54 subject-matter titles, presenting federal statutory law as it stands in force today.',
        status: u.inst.length ? [`${u.inst.filter(t => t.title < 100).length} of ${u.main.length || 53} titles`, u.bytes ? fmtBytes(u.bytes) : ''].filter(Boolean).join(' — ') : 'Not installed',
        href: LIB_TAB_HREF.usc,
        infoHref: '#/usc/',
        actionLabel: u.inst.length ? 'Open' : 'Browse',
      })}
      ${corpusRowHtml({
        id: 'lib-col-plaw', refTier: 'usc', title: 'Public Laws',
        desc: 'Preserves every act of Congress intact as passed and signed in chronological order, recording the exact text that enacted, amended, or repealed sections of the U.S. Code.',
        status: plawInstalled ? `${fmt(plawLaws)} laws` : 'Not installed',
        href: LIB_TAB_HREF.plaw,
        infoHref: '#/law/',
        actionLabel: plawInstalled ? 'Open' : 'Browse',
      })}
      ${corpusRowHtml({
        id: 'lib-col-cfr', refTier: 'cfr', title: 'Regulations',
        desc: 'Codifies the binding rules, technical standards, and procedures issued by executive departments and federal agencies across the 50 titles of the Code of Federal Regulations.',
        status: inst.length ? [`${inst.length} of ${live.length} titles`, cfrBytes ? fmtBytes(cfrBytes) : ''].filter(Boolean).join(' — ') : 'Not installed',
        href: LIB_TAB_HREF.cfr,
        infoHref: '#/cfr/',
        actionLabel: inst.length ? 'Open' : 'Browse',
      })}
    </div>
  </section>`;

  const cfrInst = installedCfrSet();
  const totalInstalled = inst.length + u.inst.length;
  const groups: string[] = [];
  if (u.inst.length) {
    const key = 'overview:United States Code';
    groups.push(libDeskHtml({
      key,
      name: 'United States Code',
      count: u.inst.length,
      bodyHtml: u.inst.map(t => uscStory(t, cfrInst)).join(''),
      collapsed: lib.collapsedDesks.has(key),
    }));
  }
  if (inst.length) {
    const key = 'overview:Code of Federal Regulations';
    groups.push(libDeskHtml({
      key,
      name: 'Code of Federal Regulations',
      count: inst.length,
      bodyHtml: inst.map(libStory).join(''),
      collapsed: lib.collapsedDesks.has(key),
    }));
  }
  const hasAny = groups.length > 0 || constInstalled || plawInstalled;
  const installed = `<section class="lib-band" aria-label="Installed">
    <div class="lib-installed-head">
      <h2 class="lib-installed-title">Installed</h2>
      ${totalInstalled ? `<span class="lib-well-meta">${plural(totalInstalled, 'title')}</span>` : ''}
    </div>
    ${totalInstalled > 6 ? `<div class="lib-tools"><input class="lib-filter" id="lib-filter" type="search" placeholder="Filter installed titles…" aria-label="Filter installed titles" autocomplete="off" spellcheck="false" value="${escapeHtml(lib.filter)}"></div>` : ''}
    ${hasAny
      ? `<div class="lib-list" id="lib-list">${groups.join('')}</div><div class="lib-none" id="lib-none" aria-live="polite" hidden>No installed title matches.</div>`
      : emptyStateHtml({
        title: 'Nothing installed yet',
        body: 'Choose a framework above to download statutes, regulations, or the Constitution for offline reading.',
        actionsHtml: `<a class="btn" href="${LIB_TAB_HREF.usc}">Browse U.S. Code</a><a class="btn" href="${LIB_TAB_HREF.cfr}">Browse Regulations</a>`,
      })}
  </section>`;
  return `${updates}${collections}${installed}`;
}

function cfrTabHtml(d: LibraryCatalogData): string {
  const live = cfrLive(d);
  const inst = live.filter(t => t.installed);
  const bytes = inst.reduce((a, t) => a + (t.installed?.bytes || 0), 0);
  const stale = live.filter(isStale);
  const { newest } = amendedWeek(d);
  const updating = [state.jobs.current, ...state.jobs.queued].some(j => j && j.kind === 'update');
  const effectiveOnlyInstalled = lib.cfrOnlyInstalled && inst.length > 0 && inst.length < live.length;
  const chapterKeys = cfrChapterKeys(d, effectiveOnlyInstalled);
  const allCollapsed = chapterKeys.length > 0 && chapterKeys.every(k => lib.collapsedDesks.has(k));
  const kicker = [
    `${inst.length} of ${live.length} titles installed`,
    bytes ? fmtBytes(bytes) : '',
  ].filter(Boolean).join(' — ');
  const installedSeg = inst.length > 0 && inst.length < live.length
    ? `<div class="seg lib-seg" role="group" aria-label="Filter installed CFR titles">
        <button type="button" data-cfr-filter="all" aria-pressed="${!effectiveOnlyInstalled}">All</button>
        <button type="button" data-cfr-filter="installed" aria-pressed="${effectiveOnlyInstalled}">Installed (${inst.length})</button>
      </div>`
    : '';
  return `
    ${tabLeadHtml({
      refTier: 'cfr',
      kickerHtml: escapeHtml(kicker),
      title: 'Code of Federal Regulations',
      subHtml: escapeHtml([
        newest ? `Edition ${shortDate(newest)}` : '',
        'Download whole titles, individual parts, or sections for offline reading.',
      ].filter(Boolean).join(' — ')),
      actionsHtml: `<a class="btn" href="#/cfr/">${icon('info')} Info</a>`
        + (canManage() && !updating
          ? (stale.length
            ? `<button type="button" class="btn btn-accent" data-act="update-all">${icon('download')} Update ${plural(stale.length, 'title')}</button>`
            : `<button type="button" class="btn lib-icon-btn" data-act="update-all" aria-label="Check for updates" title="Check for updates">${icon('refresh')}</button>`)
          : ''),
    })}
    ${cfrLandmarksHtml(d)}
    <div class="lib-tools">
      <input class="lib-filter" id="lib-filter" type="search" placeholder="Filter titles, agencies (OSHA, EPA, FDA), or topics…" aria-label="Filter CFR titles or agencies" autocomplete="off" spellcheck="false" value="${escapeHtml(lib.filter)}">
      <div class="lib-tools-right">
        ${installedSeg}
        <div class="seg lib-seg" role="group" aria-label="Order titles">${LIB_SORTS.map(([k, label]) =>
          `<button type="button" data-sort="${k}" aria-pressed="${lib.sort === k}">${label}</button>`).join('')}</div>
        <button type="button" class="inline-link const-fold-all" data-const-fold-all aria-label="${allCollapsed ? 'Expand all chapters' : 'Collapse all chapters'}"${lib.sort !== 'desk' ? ' hidden' : ''}>${allCollapsed ? 'Expand all' : 'Collapse all'}</button>
      </div>
    </div>
    <div class="lib-list" id="lib-list" data-ref-tier="cfr">${libTitleList(d, lib.sort, effectiveOnlyInstalled)}</div>
    <div class="lib-none" id="lib-none" aria-live="polite" hidden>No title matches. Try an agency (“OSHA”), acronym (“HIPAA”, “FAR”), or topic.</div>`;
}

export function libFrontHtml(d: LibraryCatalogData, cat: UscCatalog | null = lib.usc, tab: LibTab = lib.view?.tab || 'overview'): string {
  const live = cfrLive(d);
  const u = uscStats(cat);
  const due = live.filter(isStale).length + u.stale.length;
  const summary = installedCorpusSummary({
    catalog: d,
    usc: state.installedUscTitles,
    constitution: lib.constitution,
    plaw: lib.plaw,
  });
  const installedCollections = collectionCount(d, cat);
  const masthead = pageMastheadHtml({
    title: 'Library',
    subHtml: libJoinSep([
      `${installedCollections} of 4 frameworks installed`,
      summary.totals.bytes ? `${fmtBytes(summary.totals.bytes)} on this computer` : '',
      due ? `${plural(due, 'update')} available` : '',
    ]),
    actionsHtml: (due && !anyUpdating() && canManage() ? `<button type="button" class="btn btn-sm btn-accent" data-act="update-everything">${icon('download')} Update all (${due})</button>` : '')
      + `<a class="btn btn-sm" href="#/settings/sources">Storage &amp; schedules</a>`
      + `<a class="btn btn-sm" href="#/news">${icon('news')} Federal Register</a>`,
    tabsHtml: libTabsHtml(d, cat, tab),
  });
  const body = tab === 'constitution' ? constTabHtml(lib.constitution, lib.filter, lib.collapsedDesks, libManageBtnHtml('const-remove', 'U.S. Constitution'))
    : tab === 'usc' ? uscTabHtml(cat, lib.filter, installedCfrSet(), lib.uscSort, lib.collapsedDesks, lib.uscOnlyInstalled)
    : tab === 'plaw' ? plawTabHtml(lib.plaw, lib.plawCongress,
      lib.plawLaws && lib.plawLaws.congress === plawSelected(lib.plaw, lib.plawCongress) ? lib.plawLaws.rows : null, lib.filter, lib.collapsedDesks, libManageBtnHtml('plaw-remove', 'Public Laws'))
    : tab === 'cfr' ? cfrTabHtml(d)
      : overviewHtml(d, cat);
  return `<div class="lib lib-front pg" data-lib-tab="${tab}">
    ${masthead}
    <div id="lib-tab-body" class="pg-tab-body" role="tabpanel" aria-labelledby="lib-tab-${tab}">${body}</div>
  </div>`;
}

function renderFront(fresh: boolean): void {
  const d = lib.data as LibraryCatalogData;
  const tab = lib.view?.tab || 'overview';
  const tabTitle = { overview: '', constitution: 'Constitution — ', usc: 'U.S. Code — ', plaw: 'Public Laws — ', cfr: 'CFR — ' }[tab];
  document.title = `${tabTitle}Library — FRAMEWORK`;
  const scrollTop = dom.main.scrollTop;
  // A re-render replaces the tabs, so keep keyboard focus on the tablist when it was there.
  const keepTabFocus = lib.focusTab || Boolean(document.activeElement?.closest('#lib-tabs'));
  const html = libFrontHtml(d, lib.usc, tab);
  const shell = !fresh && dom.view.querySelector<HTMLElement>(`.lib-front[data-lib-tab="${tab}"]`);
  if (shell) {
    // Patch in place: the filter box (and its focus and caret) stays the same element.
    const tmp = document.createElement('div');
    tmp.innerHTML = html;
    const next = tmp.firstElementChild as HTMLElement;
    shell.querySelector('.pg-masthead')?.replaceWith(next.querySelector('.pg-masthead')!);
    const body = shell.querySelector('#lib-tab-body');
    const nextBody = next.querySelector('#lib-tab-body');
    const tools = body?.querySelector(':scope > .lib-tools');
    if (body && nextBody) {
      const landmarks = body.querySelector<HTMLElement>(':scope > .const-landmarks');
      const nextLandmarks = nextBody.querySelector<HTMLElement>(':scope > .const-landmarks');
      const reuseLandmarks = Boolean(
        landmarks && nextLandmarks && (landmarks.dataset.instKey || '') === (nextLandmarks.dataset.instKey || ''),
      );
      const ftsBox = body.querySelector(':scope > #const-fts-box, :scope > #plaw-fts-box');
      const toolsMeta = tools?.querySelector('.lib-tools-meta');
      const nextToolsMeta = nextBody.querySelector('.lib-tools-meta');
      if (toolsMeta && nextToolsMeta) toolsMeta.textContent = nextToolsMeta.textContent;
      const nodes = [...nextBody.children].map(n => {
        if (tools && n.classList.contains('lib-tools')) return tools;
        if (reuseLandmarks && landmarks && n.classList.contains('const-landmarks')) return landmarks;
        if (ftsBox && n.id === ftsBox.id) return ftsBox;
        return n;
      });
      body.replaceChildren(...nodes);
    }
    for (const btn of shell.querySelectorAll<HTMLElement>('.lib-seg [data-sort]')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.sort === lib.sort));
    }
    for (const btn of shell.querySelectorAll<HTMLElement>('.lib-seg [data-cfr-filter]')) {
      btn.setAttribute('aria-pressed', String((btn.dataset.cfrFilter === 'installed') === lib.cfrOnlyInstalled));
    }
    for (const btn of shell.querySelectorAll<HTMLElement>('.lib-seg [data-usc-sort]')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.uscSort === lib.uscSort));
    }
    for (const btn of shell.querySelectorAll<HTMLElement>('.lib-seg [data-usc-filter]')) {
      btn.setAttribute('aria-pressed', String((btn.dataset.uscFilter === 'installed') === lib.uscOnlyInstalled));
    }
    syncConstFoldAllBtn(shell);
    applyLibraryFilter();
    dom.main.scrollTop = scrollTop;
  } else {
    dom.view.innerHTML = html;
    applyLibraryFilter();
    if (fresh) enterView();
    else dom.main.scrollTop = scrollTop;
  }
  if (tab === 'constitution' || tab === 'usc' || tab === 'plaw' || tab === 'cfr') {
    initLandmarksCarousel();
  }
  if (keepTabFocus) {
    lib.focusTab = false;
    document.getElementById(`lib-tab-${tab}`)?.focus();
  }
  void ensureFollows();
}

function renderUscDetail(fresh: boolean): void {
  const title = lib.view?.title || 0;
  const t = lib.usc?.titles.find(x => x.title === title);
  const tree = lib.uscTree && lib.uscTree.title === title ? lib.uscTree.tree : null;
  if (!t) {
    dom.view.innerHTML = emptyStateHtml({
      title: `U.S. Code Title ${title} isn’t in the catalog`,
      body: 'Titles are numbered 1 to 54, and 53 is reserved.',
      actionsHtml: `<a class="btn" href="${LIB_TAB_HREF.usc}">All U.S. Code titles</a>`,
    });
    return;
  }
  document.title = `${uscCite(title)} — Library — FRAMEWORK`;
  const scrollTop = dom.main.scrollTop;
  const html = `<div class="lib lib-usc-title pg" data-lib-view="usc|${title}">
    ${pageMastheadHtml({
      folioLeftHtml: `<a href="#/library">Library</a>${LIB_SEP}<a href="${LIB_TAB_HREF.usc}">U.S. Code</a>`,
      folioRightHtml: `<span>${escapeHtml(uscCite(title))}</span>${LIB_SEP}${uscStatusPill(t, true)}`,
      title: `Title ${uscTitleLabel(title)} — ${t.name}`,
      subHtml: uscDetailSub(t),
      actionsHtml: uscDetailActions(t, tree),
    })}
    <div class="pg-tab-body">${uscDetailBodyHtml(t, tree, installedCfrSet())}</div>
  </div>`;
  const filterEl = document.getElementById('lib-filter') as HTMLInputElement | null;
  const keep = !fresh && filterEl && dom.view.querySelector(`.lib[data-lib-view="usc|${title}"]`);
  dom.view.innerHTML = html;
  if (keep) {
    const next = document.getElementById('lib-filter') as HTMLInputElement | null;
    if (next) next.value = lib.filter;
  }
  applyLibraryFilter();
  if (fresh) enterView();
  else dom.main.scrollTop = scrollTop;
}

bindSwitchboardKeys('#lib-tabs', 'lib-tab', () => LIB_TAB_ORDER, (id) => {
  lib.focusTab = true;
  window.location.hash = LIB_TAB_HREF[id as LibTab] || LIB_TAB_HREF.overview;
});

export function renderLibrary(fresh: boolean): void {
  if (!lib.view) return;
  const { tab, title, part } = lib.view;
  if (tab === 'usc' && title) {
    renderUscDetail(fresh);
    return;
  }
  if (!lib.data) return;
  if (!title) {
    renderFront(fresh);
    return;
  }
  const scrollTop = dom.main.scrollTop;

  let crumbs: string, heading: string, sub: string, head: string, body: string, placeholder: string;

  if (!part) {
    const d = lib.data as LibraryTitleDetailResponse;
    document.title = `Title ${title} — Library — FRAMEWORK`;
    const inst = d.installed;
    crumbs = `<a href="${libHref()}">Library</a>${LIB_SEP}<a href="${LIB_TAB_HREF.cfr}">Regulations</a>`;
    heading = `Title ${title} — ${d.name || ''}`;
    sub = inst
      ? (inst.whole ? `Installed — ${fmtDate(inst.edition)} — ${fmt(inst.section_count)} sections`
        : `Partly installed — ${fmt(inst.section_count)} ${inst.section_count === 1 ? 'section' : 'sections'}`)
      : `Not installed — eCFR edition ${fmtDate(d.latest)}`;
    placeholder = 'Filter parts';
    const j = jobFor(title, 'title');
    head = d.reserved ? '' : j ? `<span class="lib-head-status">${jobStatus(j)}</span>`
      : (inst && inst.whole ? `<a class="btn" href="#/title/${title}/">Read</a>`
        : (canManage() ? `<button type="button" class="btn" data-act="download" data-title="${title}">${icon('download')} Download whole title</button>` : ''));
    body = d.groups.map(g => `
      ${g.label ? `<div class="lib-label">${escapeHtml(g.label)}</div>` : ''}
      ${g.parts.map(p => {
        const pj = jobFor(title, 'part', p.id);
        if (p.r || !p.leaves) return libRow({ num: p.l.replace(/^Parts?\s+/, ''), name: rowName(p.l.replace(/^Parts?\s+/, ''), p.d || 'Reserved'), status: 'Reserved', dim: true });
        const status = p.installed === 'all' ? statPill('synced', 'Installed', { bare: true })
          : p.installed === 'some' ? statPill('partial', `${p.installed_sections} of ${fmt(p.leaves)}`, { bare: true, title: 'Sections installed' })
          : escapeHtml(fmtSections(p.leaves));
        const acts = p.installed === 'all'
          ? `<a class="lib-act" href="#/title/${title}/part/${encodeURIComponent(p.id)}">Read</a>`
          : (canManage() ? actBtn('download', 'Download part', `data-title="${title}" data-part="${escapeHtml(p.id)}"`) : '');
        return libRow({ href: libHref(title, p.id), num: p.id, name: rowName(p.id, p.d || p.l), status: pj ? jobStatus(pj) : status, actions: pj ? '' : acts, key: `p${p.id}` });
      }).join('')}`).join('');
  } else {
    const d = lib.data as LibraryPartDetailResponse;
    document.title = `Part ${part} — Library — FRAMEWORK`;
    crumbs = `<a href="${libHref()}">Library</a>${LIB_SEP}<a href="${LIB_TAB_HREF.cfr}">Regulations</a>${LIB_SEP}<a href="${libHref(title)}">Title ${title}</a>`;
    heading = `${d.l} — ${d.d || ''}`;
    const count = d.groups.reduce((a, g) => a + g.sections.filter(s => !s.r).length, 0);
    const countText = fmtSections(count) || '0 sections';
    sub = d.installed === 'all' ? `Installed — ${countText}` : d.installed === 'some' ? `Partly installed — ${countText}` : countText;
    placeholder = 'Filter sections';
    const j = jobFor(title, 'part', part);
    head = j ? `<span class="lib-head-status">${jobStatus(j)}</span>`
      : d.installed === 'all' ? `<a class="btn" href="#/title/${title}/part/${encodeURIComponent(part)}">Read</a>`
      : (canManage() ? `<button type="button" class="btn" data-act="download" data-title="${title}" data-part="${escapeHtml(part)}">${icon('download')} Download part</button>` : '');
    body = d.groups.map(g => `
      ${g.label ? `<div class="lib-label">${escapeHtml(g.label)}</div>` : ''}
      ${g.sections.map(s => {
        const num = s.t === 'appendix' ? s.l : s.l.replace(/^§\s*/, '');
        const name = s.t === 'appendix' ? (s.d && s.d !== s.l ? s.d.replace(s.l, '').replace(/^\s*[—–-]\s*/, '') : '') : (s.d || '');
        if (s.r) return libRow({ num, name: rowName(num, name || 'Reserved'), status: 'Reserved', dim: true });
        const sj = jobFor(title, 'section', s.id);
        const acts = s.installed
          ? `<a class="lib-act" href="#/title/${title}/section/${encodeURIComponent(s.id)}">Read</a>`
          : actBtn('download', 'Download', `data-title="${title}" data-part="${escapeHtml(part)}" data-section="${escapeHtml(s.id)}" data-kind="${s.t}"`);
        return libRow({ num, name, status: sj ? jobStatus(sj) : (s.installed ? statPill('synced', 'Installed', { bare: true }) : ''), actions: sj ? '' : acts, key: `s${s.id}` });
      }).join('')}`).join('');
  }

  const viewKey = `${title}|${part || ''}`;
  const curShell = !fresh && dom.view.querySelector(`.lib[data-lib-view="${CSS.escape(viewKey)}"]`);
  if (curShell) {
    const subEl = document.getElementById('lib-sub-slot');
    const headEl = document.getElementById('lib-head-act-slot');
    const listEl = document.getElementById('lib-list');
    if (subEl) subEl.textContent = sub;
    if (headEl) headEl.innerHTML = head;
    if (listEl) listEl.innerHTML = body;
    applyLibraryFilter();
    dom.main.scrollTop = scrollTop;
    return;
  }

  dom.view.innerHTML = `
    <div class="lib pg" data-lib-view="${escapeHtml(viewKey)}">
      ${pageMastheadHtml({
        folioLeftHtml: crumbs,
        folioRightHtml: part ? `<span>${title} CFR ${escapeHtml(part)}</span>` : `<span>${title} CFR</span>`,
        title: heading,
        subHtml: `<span id="lib-sub-slot">${escapeHtml(sub)}</span>`,
        actionsHtml: `<span id="lib-head-act-slot">${head}</span>`,
      })}
      <div class="pg-tab-body">
        ${!part && authorizedBy(title, lib.usc).length ? `<section class="lib-links-band" aria-label="Authorizing statutes"><span class="story-links-lbl">Authorized by</span>${uscChipsHtml(authorizedBy(title, lib.usc))}</section>` : ''}
        <div class="lib-tools">
          <input class="lib-filter" id="lib-filter" type="search" placeholder="${placeholder}…" aria-label="${placeholder}" autocomplete="off" spellcheck="false" value="${escapeHtml(lib.filter)}">
        </div>
        <div class="lib-list" id="lib-list">${body}</div>
        <div class="lib-none" id="lib-none" aria-live="polite" hidden>Nothing matches.</div>
      </div>
    </div>`;
  applyLibraryFilter();
  if (fresh) enterView();
  else dom.main.scrollTop = scrollTop;
  void ensureFollows();
}

export function applyLibraryFilter(): void {
  const words = lib.filter.toLowerCase().split(/\s+/).filter(Boolean);
  const list = document.getElementById('lib-list');
  const noneEl = document.getElementById('lib-none');
  if (!list) return;
  if (dom.view.querySelector('.lib-front[data-lib-tab="constitution"]')) {
    const ftsEl = document.getElementById('const-fts-box');
    const localCount = filterConstitutionDirectory({
      listEl: list,
      noneEl,
      landmarksEl: document.getElementById('const-landmarks'),
      ftsEl,
      query: lib.filter,
    });
    if (lib.constitution?.installed) {
      scheduleConstFtsSearch({
        query: lib.filter,
        outline: lib.constitution.outline,
        ftsEl,
        noneEl,
        localCount,
      });
    }
    return;
  }
  const isCfrTab = Boolean(dom.view.querySelector('.lib-front[data-lib-tab="cfr"]'));
  if (isCfrTab) {
    const cfrLandmarks = document.getElementById('cfr-landmarks');
    if (cfrLandmarks) cfrLandmarks.hidden = words.length > 0;
    const foldBtn = list.parentElement?.querySelector<HTMLButtonElement>('[data-const-fold-all]');
    if (foldBtn) foldBtn.hidden = words.length > 0 || lib.sort !== 'desk';
  }
  const isUscTab = Boolean(dom.view.querySelector('.lib-front[data-lib-tab="usc"]'));
  if (isUscTab) {
    const uscLandmarks = document.getElementById('usc-landmarks');
    if (uscLandmarks) uscLandmarks.hidden = words.length > 0;
    const foldBtn = list.parentElement?.querySelector<HTMLButtonElement>('[data-const-fold-all]');
    if (foldBtn) foldBtn.hidden = words.length > 0 || lib.uscSort !== 'desk';
  }
  const isPlawTab = Boolean(dom.view.querySelector('.lib-front[data-lib-tab="plaw"]'));
  if (isPlawTab) {
    const plawLandmarks = document.getElementById('plaw-landmarks');
    if (plawLandmarks) plawLandmarks.hidden = words.length > 0;
    const foldBtn = list.parentElement?.querySelector<HTMLButtonElement>('[data-const-fold-all]');
    if (foldBtn) foldBtn.hidden = words.length > 0;
  }
  const hasGroups = Boolean(list.querySelector(':scope > .lib-desk, :scope > .lib-stories.is-flat'));
  if (hasGroups) {
    let n = 0;
    for (const row of list.querySelectorAll<HTMLElement>(':scope > .lib-row')) {
      const ok = words.every(w => (row.dataset.hay || '').includes(w));
      row.hidden = !ok;
      if (ok) n++;
    }
    for (const flat of list.querySelectorAll<HTMLElement>(':scope > .lib-stories.is-flat')) {
      let k = 0;
      for (const el of flat.querySelectorAll<HTMLElement>('.lib-story, .lib-row')) {
        const ok = words.every(w => (el.dataset.hay || '').includes(w));
        el.hidden = !ok;
        if (ok) k++;
      }
      flat.hidden = k === 0;
      n += k;
    }
    for (const desk of list.querySelectorAll<HTMLElement>(':scope > .lib-desk')) {
      const items = [...desk.querySelectorAll<HTMLElement>('.lib-story, .lib-row')];
      let k = 0;
      for (const el of items) {
        const ok = words.every(w => (el.dataset.hay || '').includes(w));
        el.hidden = !ok;
        if (ok) k++;
      }
      desk.hidden = k === 0;
      desk.classList.toggle('is-filtering', words.length > 0);
      const countEl = desk.querySelector('.lib-desk-count');
      if (countEl) {
        const unit = desk.dataset.unit || 'title';
        const defaultCount = desk.dataset.defaultCount || plural(items.length, unit);
        if (desk.dataset.countFixed === '1') {
          countEl.textContent = words.length ? `${k} matching` : defaultCount;
        } else {
          countEl.textContent = words.length && k !== items.length ? `${k} of ${plural(items.length, unit)}` : defaultCount;
        }
      }
      n += k;
    }
    if (noneEl) noneEl.hidden = n > 0;
    if (isPlawTab && lib.plaw?.installed) {
      schedulePlawFtsSearch({
        query: lib.filter,
        ftsEl: document.getElementById('plaw-fts-box'),
        noneEl,
        localCount: n,
        selectedCongress: plawSelected(lib.plaw, lib.plawCongress),
        installedCongresses: new Set(plawCounts(lib.plaw).keys()),
      });
    }
    return;
  }
  let shown = 0;
  let label: HTMLElement | null = null;
  let labelHas = false;
  const closeLabel = () => { if (label) label.hidden = !labelHas; };
  for (const child of list.children) {
    const el = child as HTMLElement;
    if (el.classList.contains('lib-label')) {
      closeLabel();
      label = el;
      labelHas = false;
      continue;
    }
    const hay = el.dataset.hay || '';
    const ok = words.every(w => hay.includes(w));
    el.hidden = !ok;
    if (ok) { shown++; labelHas = true; }
  }
  closeLabel();
  if (noneEl) noneEl.hidden = shown > 0;
}

onView('input', (e) => {
  const target = e.target as HTMLInputElement | null;
  if (!target || target.id !== 'lib-filter') return;
  lib.filter = target.value;
  applyLibraryFilter();
});

// Ordering: the segmented control, and the "Show" / "All titles by last amendment" links in
// the metrics and the wire, which jump to the list ordered by amendment.
onView('click', (e) => {
  const target = e.target as Element | null;
  const moreBtn = target?.closest<HTMLButtonElement>('button[data-lib-more]');
  if (moreBtn && dom.view.querySelector('.lib')?.contains(moreBtn)) {
    const pop = ensureLibMorePop();
    if (pop.isOpen() && pop.getAnchor() === moreBtn) {
      pop.close(true);
      return;
    }
    const removeAct = moreBtn.dataset.libMore === 'const-remove' ? 'const-remove' : 'plaw-remove';
    pop.open(
      moreBtn,
      `<button type="button" class="lib-more-item is-danger" role="menuitem" data-act="${removeAct}">Remove framework</button>`,
      { focusSelector: '[role="menuitem"]' },
    );
    return;
  }
  const jumpBtn = target?.closest<HTMLButtonElement>('button.const-ch-pill[data-const-jump]');
  if (jumpBtn && dom.view.querySelector('.lib')?.contains(jumpBtn)) {
    const href = jumpBtn.dataset.constJump || '';
    if (href) {
      if ((e as MouseEvent).metaKey || (e as MouseEvent).ctrlKey) window.open(href, '_blank');
      else window.location.hash = href;
    }
    return;
  }
  const foldAllBtn = target?.closest<HTMLButtonElement>('button[data-const-fold-all]');
  if (foldAllBtn && dom.view.querySelector('.lib')?.contains(foldAllBtn)) {
    const desks = [...dom.view.querySelectorAll<HTMLElement>('#lib-list > .lib-desk')];
    const shouldCollapse = !desks.every(d => d.classList.contains('is-collapsed'));
    for (const desk of desks) {
      const btn = desk.querySelector<HTMLButtonElement>('button[data-desk-toggle]');
      const key = btn?.dataset.deskToggle || '';
      desk.classList.toggle('is-collapsed', shouldCollapse);
      if (btn) btn.setAttribute('aria-expanded', String(!shouldCollapse));
      if (key) {
        if (shouldCollapse) lib.collapsedDesks.add(key);
        else lib.collapsedDesks.delete(key);
      }
    }
    lsSetJSON('libCollapsedDesks', [...lib.collapsedDesks]);
    syncConstFoldAllBtn(dom.view);
    return;
  }
  const deskBtn = target?.closest<HTMLButtonElement>('button[data-desk-toggle]');
  if (deskBtn && dom.view.querySelector('.lib')?.contains(deskBtn)) {
    const key = deskBtn.dataset.deskToggle || '';
    const desk = deskBtn.closest('.lib-desk');
    if (key && desk) {
      const nextCollapsed = !lib.collapsedDesks.has(key);
      if (nextCollapsed) lib.collapsedDesks.add(key);
      else lib.collapsedDesks.delete(key);
      desk.classList.toggle('is-collapsed', nextCollapsed);
      deskBtn.setAttribute('aria-expanded', String(!nextCollapsed));
      lsSetJSON('libCollapsedDesks', [...lib.collapsedDesks]);
      syncConstFoldAllBtn(dom.view);
    }
    return;
  }
  const cfrFilterBtn = target?.closest<HTMLButtonElement>('button[data-cfr-filter]');
  if (cfrFilterBtn && dom.view.querySelector('.lib')?.contains(cfrFilterBtn)) {
    const nextOnly = cfrFilterBtn.dataset.cfrFilter === 'installed';
    if (nextOnly !== lib.cfrOnlyInstalled) {
      lib.cfrOnlyInstalled = nextOnly;
      renderLibrary(false);
    }
    dom.view.querySelector<HTMLElement>(`.lib-seg [data-cfr-filter="${lib.cfrOnlyInstalled ? 'installed' : 'all'}"]`)?.focus();
    return;
  }
  const uscFilterBtn = target?.closest<HTMLButtonElement>('button[data-usc-filter]');
  if (uscFilterBtn && dom.view.querySelector('.lib')?.contains(uscFilterBtn)) {
    const nextOnly = uscFilterBtn.dataset.uscFilter === 'installed';
    if (nextOnly !== lib.uscOnlyInstalled) {
      lib.uscOnlyInstalled = nextOnly;
      renderLibrary(false);
    }
    dom.view.querySelector<HTMLElement>(`.lib-seg [data-usc-filter="${lib.uscOnlyInstalled ? 'installed' : 'all'}"]`)?.focus();
    return;
  }
  const uscSortBtn = target?.closest<HTMLButtonElement>('button[data-usc-sort]');
  if (uscSortBtn && dom.view.querySelector('.lib')?.contains(uscSortBtn)) {
    const next = uscSortBtn.dataset.uscSort;
    if ((next === 'desk' || next === 'number') && next !== lib.uscSort) {
      lib.uscSort = next;
      lsSet('libUscSort', lib.uscSort);
      renderLibrary(false);
    }
    dom.view.querySelector<HTMLElement>(`.lib-seg [data-usc-sort="${lib.uscSort}"]`)?.focus();
    return;
  }
  const sortBtn = target?.closest<HTMLButtonElement>('button[data-sort]');
  if (!sortBtn || !dom.view.querySelector('.lib')?.contains(sortBtn)) return;
  const fromSeg = Boolean(sortBtn.closest('.lib-seg'));
  const nextSort = sortBtn.dataset.sort;
  if ((nextSort === 'desk' || nextSort === 'number' || nextSort === 'updated') && nextSort !== lib.sort) {
    lib.sort = nextSort;
    lsSet('libSort', lib.sort);
    renderLibrary(false);
  }
  if (fromSeg) dom.view.querySelector<HTMLElement>(`.lib-seg [data-sort="${lib.sort}"]`)?.focus();
  else {
    const tools = dom.view.querySelector('.lib-tools');
    if (tools) tools.scrollIntoView({ behavior: reduceMotion.matches ? 'auto' : 'smooth', block: 'start' });
  }
});

on('jobs:updated', (snap) => {
  if (!dom.view.querySelector('.lib')) return;
  const activeJobs = [snap.current, ...(snap.queued || [])].filter((j): j is TransferJob => Boolean(j));
  const key = activeJobs.map(j => `${j.id}${j.state[0]}`).join(',');
  if (key !== state.lastJobsKey) {
    state.lastJobsKey = key;
    renderLibrary(false);
  }
});

on('jobs:finished', () => {
  if (dom.view.querySelector('.lib')) refreshLibrary();
});

async function handleLibAct(btn: HTMLButtonElement): Promise<void> {
  const isUsc = btn.dataset.uscTitle !== undefined;
  const title = parseInt((isUsc ? btn.dataset.uscTitle : btn.dataset.title) || '', 10);
  const act = btn.dataset.act;
  if (act === 'remove' || act === 'usc-remove' || act === 'const-remove' || act === 'plaw-remove') {
    const what = act === 'usc-remove' ? uscCite(title) : act === 'const-remove' ? 'the Constitution'
      : act === 'plaw-remove' ? 'Public Laws' : `Title ${title}`;
    // Two clicks: the first arms the button for a few seconds.
    if (!btn.classList.contains('is-armed')) {
      btn.classList.add('is-armed');
      const prevLabel = btn.textContent || 'Remove';
      btn.dataset.origLabel = prevLabel;
      btn.textContent = 'Confirm remove';
      announce(`Press again to confirm removing ${what}`);
      clearTimeout(removeTimers.get(btn));
      removeTimers.set(btn, setTimeout(() => { btn.classList.remove('is-armed'); btn.textContent = btn.dataset.origLabel || 'Remove'; }, 4000));
      return;
    }
    btn.disabled = true;
    try {
      if (act === 'usc-remove') {
        await getJSON(`/api/usc/${title}`, { method: 'DELETE' });
        showToast(`Removed ${what}`);
        await refreshTitles();
      } else if (act === 'const-remove') {
        await getJSON('/api/constitution', { method: 'DELETE' });
        clearConstCache();
        showToast('Removed the Constitution');
        libMorePop?.close(false);
        await refreshTitles();
        void fetchConstitution({ force: true });
      } else if (act === 'plaw-remove') {
        await getJSON('/api/plaw', { method: 'DELETE' });
        lib.plawLaws = null;
        showToast('Removed Public Laws');
        libMorePop?.close(false);
        await refreshTitles();
      } else {
        await getJSON(`/api/library/${title}`, { method: 'DELETE' });
        invalidateTitleCaches([title]);
        showToast(`Removed ${what}`);
        await refreshTitles();
      }
      await refreshLibrary();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 5000);
      btn.disabled = false;
    }
    return;
  }
  btn.disabled = true;
  try {
    if (act === 'download-suite') {
      await queueBatch('/api/library/batch-download', { suite: btn.dataset.suite }, 'Every title in this suite is installed and current');
      return;
    }
    if (act === 'update-all') {
      await queueBatch('/api/library/update-all', null, 'Every installed title is already current');
      return;
    }
    if (act === 'usc-check') {
      // The one explicit network check for the U.S. Code: ask the OLRC for its release point.
      try {
        const r = await getJSON<{ release_point: string; current_through?: string | null; titles: Array<{ stale: boolean }> }>('/api/usc/release?refresh=true');
        const behind = r.titles.filter(t => t.stale).length;
        showToast(behind
          ? `${behind} U.S. Code ${behind === 1 ? 'title has' : 'titles have'} an update available`
          : `U.S. Code is up to date${r.current_through ? ` (through ${r.current_through})` : ''}`);
      } finally {
        await refreshLibrary();
      }
      return;
    }
    if (act === 'usc-update-all') {
      await queueBatch('/api/usc/update-all', null, 'Every installed U.S. Code title is already current');
      return;
    }
    if (act === 'update-everything') {
      const cfr = await getJSON<{ queued?: TransferJob[] }>('/api/library/update-all', { method: 'POST' });
      const usc = await getJSON<{ queued?: TransferJob[] }>('/api/usc/update-all', { method: 'POST' }).catch(() => ({ queued: [] as TransferJob[] }));
      const queued = [...(cfr.queued || []), ...(usc.queued || [])];
      for (const j of queued) state.jobsSeenActive.add(j.id);
      if (!queued.length) {
        showToast('CFR and U.S.C. are already current');
        btn.disabled = false;
      }
      await pollJobs();
      return;
    }
    if (act === 'plaw-download' || act === 'plaw-add' || act === 'plaw-update') {
      const all = btn.dataset.congresses === 'all';
      const congresses = act === 'plaw-add' ? plawScopeWith(lib.plaw, parseInt(btn.dataset.congress || '0', 10))
        : act === 'plaw-download' && !all ? [parseInt(btn.dataset.congresses || '0', 10)] : null;
      const res = act === 'plaw-update'
        ? await getJSON<{ job: TransferJob }>('/api/plaw/update', { method: 'POST' })
        : await getJSON<{ job: TransferJob }>('/api/plaw/build', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(congresses ? { congresses } : {}),
        });
      state.jobsSeenActive.add(res.job.id);
      lib.plawLaws = null;
      await pollJobs();
      return;
    }
    if (act === 'const-download' || act === 'const-update') {
      const res = await getJSON<{ job: TransferJob }>(`/api/constitution/${act === 'const-update' ? 'update' : 'build'}`, { method: 'POST' });
      state.jobsSeenActive.add(res.job.id);
      await pollJobs();
      return;
    }
    if (act === 'usc-download' || act === 'usc-update') {
      const job = await getJSON<{ job: TransferJob }>('/api/usc/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title }),
      });
      state.jobsSeenActive.add(job.job.id);
      await pollJobs();
      return;
    }
    const job = act === 'update'
      ? await getJSON<TransferJob>(`/api/library/${title}/update`, { method: 'POST' })
      : await getJSON<TransferJob>('/api/library/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          part: btn.dataset.part || null,
          section: btn.dataset.section || null,
          kind: btn.dataset.kind === 'appendix' ? 'appendix' : 'section',
        }),
      });
    state.jobsSeenActive.add(job.id);
    await pollJobs();
  } catch (err) {
    showToast(err instanceof Error ? err.message : String(err), 5000);
    btn.disabled = false;
  }
}

onView('click', (e) => {
  const target = e.target as Element | null;
  const btn = target?.closest<HTMLButtonElement>('button[data-act]');
  if (!btn || !dom.view.querySelector('.lib')?.contains(btn)) return;
  void handleLibAct(btn);
});

if (typeof document !== 'undefined') {
  document.addEventListener('click', (e) => {
    const target = e.target as Element | null;
    const btn = target?.closest<HTMLButtonElement>('#lib-more-pop button[data-act]');
    if (!btn) return;
    void handleLibAct(btn);
  });
}
