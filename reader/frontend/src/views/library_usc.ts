import { state } from '../state';
import type { TransferJob } from '../state';
import { escapeHtml, icon } from '../dom';
import { followButtonHtml } from '../core/follows';
import { fmt } from '../usage';
import { plural } from '../components/sidebar';
import { fmtBytes, fmtSections, statPill, StatPillState } from '../components/ui';
import { tabLeadHtml } from '../components/page_shell';
import { landmarksCarouselHtml } from '../components/landmarks_carousel';
import { isUscAppendix, uscCite, uscTitleLabel } from '../core/usc_label';
import {
  USC_LANDMARK_STATUTES, uscDeskSummary, uscLandmarkHref, uscTitleSummary,
} from '../core/usc_text';

// Gate 63: Library metadata joins use an editorial dash, never `·` chains.
const LIB_SEP = '<span class="sep" aria-hidden="true"> — </span>';
const libJoinSep = (xs: Array<string | false | null | undefined>): string => xs.filter(Boolean).join(LIB_SEP);
import { canManage } from '../core/hosted';

// --- The U.S. Code side of the Library (#/library/usc, #/library/usc/{n}) ---
// `GET /api/usc/catalog` lists all 54 titles offline (static names, desks and implementing
// CFR titles from app/usc_titles.json, install state from each usc-{N}.sqlite3, staleness
// against the release point this server last fetched). Installs run on the shared library
// queue as title 1000 + N (`usc-title` / `usc-update`). Sections open in the in-app U.S. Code
// reader (views/reader_usc.ts, `#/usc/{t}/section/{s}`).

export const USC_JOB_BASE = 1000;

export interface UscInstalled {
  release_point: string | null;
  built_at?: string | null;
  section_count: number;
  note_count: number;
  bytes: number;
  stale: boolean;
}

export interface UscCatalogTitle {
  title: number;
  name: string;
  reserved: boolean;
  positive_law: boolean;
  desk: string;
  cfr: number[];
  installed: UscInstalled | null;
}

export interface UscCatalog {
  release: { release_point: string; current_through?: string | null } | null;
  desks: string[];
  titles: UscCatalogTitle[];
}

export interface UscTreeNode {
  t: string;
  id: string;
  l?: string;
  d?: string;
  s?: string | null;
  c?: UscTreeNode[];
}

export const uscLibHref = (title?: number | null): string => `#/library/usc${title ? `/${title}` : ''}`;
export const uscSectionHref = (title: number, id: string): string => `#/usc/${title}/section/${encodeURIComponent(id)}`;
export const uscNodeLibHref = (title: number, id: string): string => `#/usc/${title}/node/${encodeURIComponent(id)}`;
export { uscCite };

export function uscJobFor(title: number): TransferJob | undefined {
  const active = [state.jobs.current, ...state.jobs.queued].filter(Boolean) as TransferJob[];
  return active.find(j => j.title === USC_JOB_BASE + title);
}

export function uscStatus(t: UscCatalogTitle): { state: StatPillState; text: string; title?: string } {
  if (t.reserved) return { state: 'uninstalled', text: 'Reserved' };
  const j = uscJobFor(t.title);
  if (j) {
    return { state: 'busy', text: j.state === 'running' ? (j.kind === 'usc-update' ? 'Updating' : 'Downloading') : 'Queued' };
  }
  const inst = t.installed;
  if (!inst) return { state: 'uninstalled', text: 'Not installed' };
  if (inst.stale) return { state: 'stale', text: 'Update available', title: 'A newer edition of the U.S. Code is available' };
  return { state: 'synced', text: 'Installed' };
}

export function uscStatusPill(t: UscCatalogTitle, bare = false): string {
  const s = uscStatus(t);
  return statPill(s.state, s.text, { bare, title: s.title });
}

function uscAct(act: string, label: string, title: number, cls = ''): string {
  if (!canManage()) return '';
  return `<button type="button" class="lib-act${cls ? ' ' + cls : ''}" data-act="${act}" data-usc-title="${title}">${label}</button>`;
}

/** Horizontal auto-scrolling shelf of landmark statutes (3:2 landscape, lead card 20% larger). */
export function uscLandmarksHtml(cat: UscCatalog): string {
  const instSet = new Set(cat.titles.filter(t => t.installed).map(t => t.title));
  const instKey = [...instSet].sort((a, b) => a - b).join(',');
  const items = USC_LANDMARK_STATUTES.map(lm => ({
    label: lm.label,
    cite: lm.cite,
    why: lm.why,
    href: uscLandmarkHref(lm, instSet),
  }));
  return landmarksCarouselHtml({
    id: 'usc-landmarks',
    ariaLabel: 'Landmark statutes',
    heading: 'Landmark statutes',
    refTier: 'usc',
    instKey,
    items,
  });
}

/** Hover actions on a U.S. Code brief or row. */
export function uscActions(t: UscCatalogTitle): string {
  if (t.reserved || uscJobFor(t.title)) return '';
  if (!t.installed) return uscAct('usc-download', `${icon('download')}Download`, t.title, 'is-primary');
  return `<a class="lib-act" href="#/usc/${t.title}/">Read</a>`
    + followButtonHtml('usc', String(t.title), 'lib-act fd-follow-btn')
    + (t.installed.stale ? uscAct('usc-update', 'Update', t.title) : '')
    + uscAct('usc-remove', 'Remove', t.title, 'is-danger');
}

/** CFR chips: installed titles open their start page, others their Library page. */
export function cfrChipsHtml(titles: number[], installedCfr: Set<number>): string {
  return titles.map(n => installedCfr.has(n)
    ? `<a class="citation-chip" data-ref-tier="cfr" href="#/title/${n}/">${n} CFR</a>`
    : `<a class="citation-chip is-dim" data-ref-tier="uninstalled" href="#/library/cfr/${n}" title="Not installed">${n} CFR</a>`).join('');
}

/** U.S. Code chips for a CFR title ("Authorized by"). */
export function uscChipsHtml(titles: UscCatalogTitle[]): string {
  return titles.map(u => `<a class="citation-chip${u.installed ? '' : ' is-dim'}" data-ref-tier="${u.installed ? 'usc' : 'uninstalled'}" href="${uscLibHref(u.title)}"${u.installed ? '' : ' title="Not installed"'}>${uscCite(u.title)}</a>`).join('');
}

export function authorizedBy(cfrTitle: number, cat: UscCatalog | null): UscCatalogTitle[] {
  return (cat?.titles || []).filter(u => !u.reserved && u.cfr.includes(cfrTitle));
}

export function uscStory(t: UscCatalogTitle, installedCfr: Set<number>): string {
  const inst = t.installed;
  const code = uscCite(t.title);
  const name = escapeHtml(t.name);
  const headline = t.reserved ? name : `<a href="${uscLibHref(t.title)}">${name}</a>`;
  const metaTags = [
    t.positive_law ? 'Positive law' : '',
    t.cfr.length ? `${t.cfr.slice(0, 3).map(n => `${n} CFR`).join(', ')}${t.cfr.length > 3 ? ` +${t.cfr.length - 3}` : ''}` : '',
  ].filter(Boolean).join(' — ');
  const summary = uscTitleSummary(t.title);
  const dateline = libJoinSep([
    inst ? fmtSections(inst.section_count) : '',
    inst && inst.bytes ? fmtBytes(inst.bytes) : '',
  ]);
  const status = uscStatus(t);
  const statusEl = (inst || t.reserved || uscJobFor(t.title))
    ? uscStatusPill(t, status.state !== 'stale' && status.state !== 'busy')
    : '';
  const acts = uscActions(t);
  const hay = `${isUscAppendix(t.title) ? `${code} appendix app.` : t.title} usc u.s.c. title ${t.name} ${summary} ${t.desk} ${t.positive_law ? 'positive law' : ''} ${t.cfr.map(n => `${n} cfr`).join(' ')}`.toLowerCase();
  void installedCfr;
  return `<article class="lib-story${t.reserved ? ' is-dim' : ''}${acts ? ' has-actions' : ''}" data-ref-tier="usc" data-hay="${escapeHtml(hay)}">
    <span class="story-code">${escapeHtml(code)}</span>
    <div class="story-body">
      <div class="story-head-line">
        <h3 class="story-name">${headline}</h3>
        ${metaTags ? `<span class="story-ag">${escapeHtml(metaTags)}</span>` : ''}
      </div>
      ${summary ? `<p class="story-dek">${escapeHtml(summary)}</p>` : ''}
    </div>
    <div class="story-foot">
      <span class="story-date">${dateline}${statusEl ? `${dateline ? LIB_SEP : ''}${statusEl}` : ''}</span>
      ${acts ? `<div class="story-actions">${acts}</div>` : ''}
    </div>
  </article>`;
}

export type UscSort = 'desk' | 'number';

export function libDeskHtml(opts: {
  id?: string;
  key: string;
  name: string;
  ariaLabel?: string;
  count: number;
  unit?: string;
  countLabel?: string;
  countFixed?: boolean;
  bodyHtml: string;
  extraClass?: string;
  collapsed?: boolean;
  chapter?: boolean;
  kicker?: string;
  summary?: string;
  previewPillsHtml?: string;
}): string {
  const collapsed = Boolean(opts.collapsed);
  const unit = opts.unit || 'title';
  const countLabel = opts.countLabel ?? plural(opts.count, unit);
  const ariaLabel = opts.ariaLabel || opts.name;
  const headerHtml = opts.chapter
    ? `<button type="button" class="lib-desk-toggle is-chapter-toggle" data-desk-toggle="${escapeHtml(opts.key)}" aria-expanded="${!collapsed}">
          <span class="const-ch-kicker">${escapeHtml(opts.kicker || '')}</span>
          <h3 class="lib-desk-name const-ch-title">${escapeHtml(opts.name)}</h3>
          <span class="const-ch-right">
            <span class="lib-desk-count">${escapeHtml(countLabel)}</span>
            <span class="lib-desk-chev" aria-hidden="true">${icon('chevronDown')}</span>
          </span>
        </button>`
    : `<button type="button" class="lib-desk-toggle" data-desk-toggle="${escapeHtml(opts.key)}" aria-expanded="${!collapsed}">
          <span class="lib-desk-head-left">
            <span class="lib-desk-chev" aria-hidden="true">${icon('chevronDown')}</span>
            <h3 class="lib-desk-name">${escapeHtml(opts.name)}</h3>
          </span>
          <span class="lib-desk-count">${escapeHtml(countLabel)}</span>
        </button>`;
  const previewHtml = opts.chapter && (opts.summary || opts.previewPillsHtml)
    ? `<div class="const-ch-preview">
        <div class="const-ch-preview-clip">
          <div class="const-ch-preview-inner">
            <span class="const-ch-preview-spacer" aria-hidden="true"></span>
            <div class="const-ch-preview-body">
              ${opts.summary ? `<p class="const-ch-summary">${escapeHtml(opts.summary)}</p>` : ''}
              ${opts.previewPillsHtml ? `<div class="const-ch-pills" role="group" aria-label="Quick jump">${opts.previewPillsHtml}</div>` : ''}
            </div>
          </div>
        </div>
      </div>`
    : '';
  return `<section${opts.id ? ` id="${escapeHtml(opts.id)}"` : ''} class="lib-desk${opts.chapter ? ' is-chapter' : ''}${opts.extraClass || ''}${collapsed ? ' is-collapsed' : ''}" aria-label="${escapeHtml(ariaLabel)}" data-unit="${escapeHtml(unit)}" data-default-count="${escapeHtml(countLabel)}"${opts.countFixed ? ' data-count-fixed="1"' : ''}>
      <header class="lib-desk-header">
        ${headerHtml}
      </header>
      ${previewHtml}
      <div class="lib-desk-panel">
        <div class="lib-stories">${opts.bodyHtml}</div>
      </div>
    </section>`;
}

export function uscChapterKeys(cat: UscCatalog, onlyInstalled = false): string[] {
  const live = cat.titles.filter(t => !t.reserved && (!onlyInstalled || Boolean(t.installed)));
  const reserved = onlyInstalled ? [] : cat.titles.filter(t => t.reserved);
  const main = live.filter(t => !isUscAppendix(t.title));
  const appendices = live.filter(t => isUscAppendix(t.title));
  const names = [...cat.desks];
  for (const t of main) if (!names.includes(t.desk)) names.push(t.desk);
  const keys = names.filter(n => main.some(t => t.desk === n)).map(n => `usc:${n}`);
  if (appendices.length) keys.push('usc:Appendices');
  if (reserved.length) keys.push('usc:Reserved');
  return keys;
}

export function uscTitleList(
  cat: UscCatalog,
  installedCfr: Set<number>,
  sort: UscSort = 'desk',
  collapsedDesks: Set<string> = new Set(),
  onlyInstalled = false,
): string {
  const live = cat.titles.filter(t => !t.reserved && (!onlyInstalled || Boolean(t.installed)));
  const reserved = onlyInstalled ? [] : cat.titles.filter(t => t.reserved);
  const desk = (name: string, ts: UscCatalogTitle[]) => {
    const key = `usc:${name}`;
    const instCount = ts.filter(t => t.installed).length;
    const isApp = name === 'Appendices';
    const isRes = name === 'Reserved';
    const countLabel = isApp
      ? `${ts.length} ${ts.length === 1 ? 'appendix' : 'appendices'}`
      : plural(ts.length, 'title');
    const kicker = isRes
      ? 'Reserved'
      : instCount > 0 ? `${instCount} of ${ts.length} installed` : countLabel;
    const pills = isRes
      ? ''
      : ts.map(t => `<button type="button" class="const-ch-pill${t.installed ? ' is-installed' : ''}" data-const-jump="${escapeHtml(t.installed ? `#/usc/${t.title}/` : uscLibHref(t.title))}" title="${escapeHtml(`${uscCite(t.title)} — ${t.name}${t.installed ? ' (Installed)' : ''}`)}">${escapeHtml(uscCite(t.title))}</button>`).join('');
    return libDeskHtml({
      key,
      chapter: true,
      kicker,
      name,
      ariaLabel: name,
      count: ts.length,
      unit: 'title',
      countLabel,
      summary: uscDeskSummary(name),
      previewPillsHtml: pills,
      bodyHtml: ts.map(t => uscStory(t, installedCfr)).join(''),
      collapsed: collapsedDesks.has(key),
    });
  };
  const main = live.filter(t => !isUscAppendix(t.title));
  const appendices = live.filter(t => isUscAppendix(t.title));
  if (sort === 'number') {
    const ordered = [...main].sort((a, b) => a.title - b.title);
    return (ordered.length ? `<div class="lib-stories is-flat">${ordered.map(t => uscStory(t, installedCfr)).join('')}</div>` : '')
      + (appendices.length ? desk('Appendices', appendices) : '')
      + (reserved.length ? desk('Reserved', reserved) : '');
  }
  const names = [...cat.desks];
  for (const t of main) if (!names.includes(t.desk)) names.push(t.desk);
  return names.map(n => {
    const ts = main.filter(t => t.desk === n);
    return ts.length ? desk(n, ts) : '';
  }).join('')
    + (appendices.length ? desk('Appendices', appendices) : '')
    + (reserved.length ? desk('Reserved', reserved) : '');
}

export function uscStats(cat: UscCatalog | null) {
  const live = (cat?.titles || []).filter(t => !t.reserved);
  const inst = live.filter(t => t.installed);
  return {
    live,
    /** Titles 1–54 only: the "of 53" counts leave the four appendix titles out. */
    main: live.filter(t => !isUscAppendix(t.title)),
    inst,
    stale: inst.filter(t => t.installed!.stale),
    sections: inst.reduce((a, t) => a + (t.installed?.section_count || 0), 0),
    notes: inst.reduce((a, t) => a + (t.installed?.note_count || 0), 0),
    bytes: inst.reduce((a, t) => a + (t.installed?.bytes || 0), 0),
  };
}

export function releaseLine(cat: UscCatalog | null): string {
  const r = cat?.release;
  if (!r) return 'Updates not checked yet';
  if (r.current_through) return `Current through ${r.current_through}`;
  return 'Current edition';
}

export function uscCheckBusy(): boolean {
  return state.jobs.current?.kind === 'usc-update' || state.jobs.queued.some(j => j.kind === 'usc-update');
}

/** The U.S. Code tab: uniform lead, filter/sort toolbar, and hairline directory rows. */
export function uscTabHtml(
  cat: UscCatalog | null,
  filter: string,
  installedCfr: Set<number>,
  sort: UscSort = 'desk',
  collapsedDesks: Set<string> = new Set(),
  onlyInstalled = false,
): string {
  if (!cat) {
    return `<div class="empty-state"><h2>The U.S. Code catalog didn’t load</h2><p>Reload the page to try again.</p></div>`;
  }
  const s = uscStats(cat);
  const effectiveOnlyInstalled = onlyInstalled && s.inst.length > 0;
  const chapterKeys = uscChapterKeys(cat, effectiveOnlyInstalled);
  const allCollapsed = chapterKeys.length > 0 && chapterKeys.every(k => collapsedDesks.has(k));
  const updateAll = s.stale.length && !uscCheckBusy() && canManage()
    ? `<button type="button" class="btn btn-accent" data-act="usc-update-all">${icon('download')} Update ${plural(s.stale.length, 'title')}</button>` : '';
  const kicker = [
    `${s.inst.filter(t => t.title < 100).length} of ${s.main.length} titles installed`,
    s.bytes ? fmtBytes(s.bytes) : '',
  ].filter(Boolean).join(' — ');
  const installedSeg = s.inst.length > 0
    ? `<div class="seg lib-seg" role="group" aria-label="Filter installed U.S. Code titles">
        <button type="button" data-usc-filter="all" aria-pressed="${!effectiveOnlyInstalled}">All</button>
        <button type="button" data-usc-filter="installed" aria-pressed="${effectiveOnlyInstalled}">Installed (${s.inst.length})</button>
      </div>`
    : '';
  return `
    ${tabLeadHtml({
      refTier: 'usc',
      kickerHtml: escapeHtml(kicker),
      title: 'United States Code',
      subHtml: `${escapeHtml(releaseLine(cat))}. Permanent federal laws passed by Congress, with statutory notes kept separate from the text.`,
      actionsHtml: `<a class="btn" href="#/usc/">${icon('info')} Info</a>`
        + (canManage() ? `<button type="button" class="btn lib-icon-btn" data-act="usc-check" aria-label="Check for updates" title="Check for updates">${icon('refresh')}</button>${updateAll}` : ''),
    })}
    ${uscLandmarksHtml(cat)}
    <div class="lib-tools">
      <input class="lib-filter" id="lib-filter" type="search" placeholder="Filter titles, acts (FOIA, APA), topics, or CFR…" aria-label="Filter U.S. Code titles" autocomplete="off" spellcheck="false" value="${escapeHtml(filter)}">
      <div class="lib-tools-right">
        ${installedSeg}
        <div class="seg lib-seg" role="group" aria-label="Order U.S. Code titles">
          <button type="button" data-usc-sort="desk" aria-pressed="${sort === 'desk'}">By topic</button>
          <button type="button" data-usc-sort="number" aria-pressed="${sort === 'number'}">By number</button>
        </div>
        <button type="button" class="inline-link const-fold-all" data-const-fold-all aria-label="${allCollapsed ? 'Expand all chapters' : 'Collapse all chapters'}"${sort !== 'desk' ? ' hidden' : ''}>${allCollapsed ? 'Expand all' : 'Collapse all'}</button>
      </div>
    </div>
    <div class="lib-list" id="lib-list" data-ref-tier="usc">${uscTitleList(cat, installedCfr, sort, collapsedDesks, effectiveOnlyInstalled)}</div>
    <div class="lib-none" id="lib-none" aria-live="polite" hidden>No title matches. Try an act (“FOIA”, “FLSA”), a topic (“labor”), or a CFR title (“29 cfr”).</div>`;
}

// --- One title (#/library/usc/{n}): chapters with section counts ---

function leafStats(n: UscTreeNode): { total: number; inactive: number; first: string | null } {
  if (n.t === 'section') return { total: 1, inactive: n.s ? 1 : 0, first: n.s ? null : n.id };
  let total = 0, inactive = 0, first: string | null = null;
  for (const c of n.c || []) {
    const s = leafStats(c);
    total += s.total;
    inactive += s.inactive;
    first = first || s.first;
  }
  return { total, inactive, first };
}

export function uscChaptersHtml(title: number, tree: UscTreeNode | null): string {
  if (!tree) return '';
  const top = tree.c || [];
  return top.map(n => {
    const s = leafStats(n);
    const num = n.t === 'section' ? (n.l || n.id).replace(/^§\s*/, '§ ') : (n.l || n.id);
    const name = n.d || '';
    const dim = s.total > 0 && s.inactive === s.total;
    const status = s.total
      ? `${escapeHtml(fmtSections(s.total - s.inactive) || 'No active sections')}${s.inactive ? `<span class="lib-row-note">${s.inactive} repealed or omitted</span>` : ''}`
      : '';
    const open = s.first ? `<a class="lib-act" href="${uscSectionHref(title, s.first)}">Read</a>` : '';
    const rowHref = n.t === 'section' ? uscSectionHref(title, n.id) : uscNodeLibHref(title, n.id);
    return `<div class="lib-row${dim ? ' is-dim' : ''}${open ? ' has-actions' : ''}" data-hay="${escapeHtml(`${num} ${name}`.toLowerCase())}">
      <a class="lib-main" href="${rowHref}"><span class="lib-num">${escapeHtml(num)}</span><span class="lib-name">${escapeHtml(name)}</span></a>
      <span class="lib-status">${status}</span><span class="lib-actions">${open}</span></div>`;
  }).join('');
}

export function uscDetailBodyHtml(t: UscCatalogTitle, tree: UscTreeNode | null, installedCfr: Set<number>): string {
  const inst = t.installed;
  const implemented = t.cfr.length
    ? `<section class="lib-links-band" aria-label="Implementing regulations">
        <span class="story-links-lbl">Implemented by</span>${cfrChipsHtml(t.cfr, installedCfr)}
      </section>` : '';
  if (!inst) {
    return `${implemented}
      <div class="empty-state"><h2>${escapeHtml(`${uscCite(t.title)} isn’t installed`)}</h2>
        <p>${canManage() ? 'Download the whole title to see its chapters and read its sections offline.' : 'An administrator has not installed this title on this server.'}</p>
        ${t.reserved || uscJobFor(t.title) || !canManage() ? '' : `<p><button type="button" class="btn btn-accent" data-act="usc-download" data-usc-title="${t.title}">${icon('download')} Download Title ${uscTitleLabel(t.title)}</button></p>`}
      </div>`;
  }
  return `${implemented}
    <input class="lib-filter" id="lib-filter" type="search" placeholder="Filter chapters…" aria-label="Filter chapters" autocomplete="off" spellcheck="false">
    <div class="lib-list" id="lib-list">${tree ? uscChaptersHtml(t.title, tree) : '<p class="lib-none">Couldn’t read this title’s contents.</p>'}</div>
    <div class="lib-none" id="lib-none" aria-live="polite" hidden>Nothing matches.</div>`;
}

export function uscDetailSub(t: UscCatalogTitle): string {
  const inst = t.installed;
  if (!inst) return libJoinSep(['Not installed', t.positive_law ? 'Positive law' : '', escapeHtml(t.desk)]);
  return libJoinSep([
    inst.stale ? 'Update available' : 'Installed',
    fmtSections(inst.section_count),
    inst.note_count ? `${fmt(inst.note_count)} notes` : '',
    t.positive_law ? 'Positive law' : '',
    inst.bytes ? fmtBytes(inst.bytes) : '',
  ]);
}

export function uscDetailActions(t: UscCatalogTitle, tree: UscTreeNode | null): string {
  const j = uscJobFor(t.title);
  if (j) return uscStatusPill(t);
  if (t.reserved) return '';
  if (!t.installed) {
    return canManage()
      ? `<button type="button" class="btn btn-accent" data-act="usc-download" data-usc-title="${t.title}">${icon('download')} Download title</button>`
      : '';
  }
  const first = tree ? leafStats(tree).first : null;
  return `<a class="btn btn-accent" href="#/usc/${t.title}/">${icon('book')} Read</a>`
    + (first ? `<a class="btn" href="${uscSectionHref(t.title, first)}">First section</a>` : '')
    + (canManage()
      ? (t.installed.stale ? `<button type="button" class="btn" data-act="usc-update" data-usc-title="${t.title}">Update</button>` : '')
        + `<button type="button" class="btn" data-act="usc-remove" data-usc-title="${t.title}">Remove</button>`
      : '');
}
