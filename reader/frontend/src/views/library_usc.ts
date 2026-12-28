import { state } from '../state';
import type { TransferJob } from '../state';
import { escapeHtml, icon } from '../dom';
import { followButtonHtml } from '../core/follows';
import { fmt } from '../usage';
import { plural } from '../components/sidebar';
import { fmtBytes, fmtSections, statPill, StatPillState } from '../components/ui';
import { tabLeadHtml } from '../components/page_shell';
import { isUscAppendix, uscCite, uscTitleLabel } from '../core/usc_label';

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
  if (inst.stale) return { state: 'stale', text: 'Update available', title: 'The OLRC has a newer release point' };
  return { state: 'synced', text: 'Installed', title: inst.release_point ? `Release point ${inst.release_point}` : '' };
}

export function uscStatusPill(t: UscCatalogTitle, bare = false): string {
  const s = uscStatus(t);
  return statPill(s.state, s.text, { bare, title: s.title });
}

function uscAct(act: string, label: string, title: number, cls = ''): string {
  if (!canManage()) return '';
  return `<button type="button" class="lib-act${cls ? ' ' + cls : ''}" data-act="${act}" data-usc-title="${title}">${label}</button>`;
}

/** Hover actions on a U.S. Code brief or row. */
export function uscActions(t: UscCatalogTitle): string {
  if (t.reserved || uscJobFor(t.title)) return '';
  if (!t.installed) return uscAct('usc-download', `${icon('download')}Download`, t.title, 'is-primary');
  return `<a class="lib-act" href="${uscLibHref(t.title)}">Open</a>`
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
  const noteParts = [
    t.positive_law ? 'Positive law' : '',
    t.cfr.length ? `Implements ${t.cfr.slice(0, 3).map(n => `${n} CFR`).join(', ')}${t.cfr.length > 3 ? ` +${t.cfr.length - 3}` : ''}` : '',
  ].filter(Boolean);
  const dateline = libJoinSep([
    inst ? fmtSections(inst.section_count) : '',
    inst && inst.bytes ? fmtBytes(inst.bytes) : '',
  ]);
  const statusEl = (inst || t.reserved || uscJobFor(t.title)) ? uscStatusPill(t, !inst) : '';
  const acts = uscActions(t);
  const hay = `${isUscAppendix(t.title) ? `${code} appendix app.` : t.title} usc u.s.c. title ${t.name} ${t.desk} ${t.positive_law ? 'positive law' : ''} ${t.cfr.map(n => `${n} cfr`).join(' ')}`.toLowerCase();
  void installedCfr;
  return `<article class="lib-story${t.reserved ? ' is-dim' : ''}${acts ? ' has-actions' : ''}" data-ref-tier="usc" data-hay="${escapeHtml(hay)}">
    <span class="story-code">${escapeHtml(code)}</span>
    <div class="story-body">
      <h3 class="story-name">${headline}</h3>
      ${noteParts.length ? `<p class="story-dek">${escapeHtml(noteParts.join(' — '))}</p>` : ''}
    </div>
    <div class="story-foot">
      <span class="story-date">${dateline}${statusEl ? `${dateline ? LIB_SEP : ''}${statusEl}` : ''}</span>
      ${acts ? `<div class="story-actions">${acts}</div>` : ''}
    </div>
  </article>`;
}

export type UscSort = 'desk' | 'number';

export function libDeskHtml(opts: {
  key: string;
  name: string;
  count: number;
  bodyHtml: string;
  extraClass?: string;
  collapsed?: boolean;
}): string {
  const collapsed = Boolean(opts.collapsed);
  return `<section class="lib-desk${opts.extraClass || ''}${collapsed ? ' is-collapsed' : ''}" aria-label="${escapeHtml(opts.name)}">
      <header class="lib-desk-header">
        <button type="button" class="lib-desk-toggle" data-desk-toggle="${escapeHtml(opts.key)}" aria-expanded="${!collapsed}">
          <span class="lib-desk-head-left">
            <span class="lib-desk-chev" aria-hidden="true">${icon('chevronDown')}</span>
            <h3 class="lib-desk-name">${escapeHtml(opts.name)}</h3>
          </span>
          <span class="lib-desk-count">${plural(opts.count, 'title')}</span>
        </button>
      </header>
      <div class="lib-stories">${opts.bodyHtml}</div>
    </section>`;
}

export function uscTitleList(
  cat: UscCatalog,
  installedCfr: Set<number>,
  sort: UscSort = 'desk',
  collapsedDesks: Set<string> = new Set(),
): string {
  const live = cat.titles.filter(t => !t.reserved);
  const reserved = cat.titles.filter(t => t.reserved);
  const desk = (name: string, ts: UscCatalogTitle[]) => {
    const key = `usc:${name}`;
    return libDeskHtml({
      key,
      name,
      count: ts.length,
      bodyHtml: ts.map(t => uscStory(t, installedCfr)).join(''),
      collapsed: collapsedDesks.has(key),
    });
  };
  const main = live.filter(t => !isUscAppendix(t.title));
  const appendices = live.filter(t => isUscAppendix(t.title));
  if (sort === 'number') {
    const ordered = [...main].sort((a, b) => a.title - b.title);
    return desk('All titles by number', ordered)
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
  if (!r) return 'Release point not checked yet';
  return `Release point ${r.release_point}${r.current_through ? `, current through ${r.current_through}` : ''}`;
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
): string {
  if (!cat) {
    return `<div class="empty-state"><h2>The U.S. Code catalog didn’t load</h2><p>Reload the page to try again.</p></div>`;
  }
  const s = uscStats(cat);
  const updateAll = s.stale.length && !uscCheckBusy() && canManage()
    ? `<button type="button" class="btn btn-accent" data-act="usc-update-all">${icon('download')} Update ${plural(s.stale.length, 'title')}</button>` : '';
  const kicker = [
    `${s.inst.filter(t => t.title < 100).length} of ${s.main.length} titles installed`,
    s.bytes ? fmtBytes(s.bytes) : '',
  ].filter(Boolean).join(' — ');
  return `
    ${tabLeadHtml({
      refTier: 'usc',
      kickerHtml: escapeHtml(kicker),
      title: 'United States Code',
      subHtml: `${escapeHtml(releaseLine(cat))}. Permanent federal laws passed by Congress, with statutory notes kept separate from the text.`,
      actionsHtml: canManage() ? `<button type="button" class="btn" data-act="usc-check">${icon('refresh')} Check for updates</button>${updateAll}` : '',
    })}
    <div class="lib-tools">
      <input class="lib-filter" id="lib-filter" type="search" placeholder="Filter titles, topics or CFR titles…" aria-label="Filter U.S. Code titles" autocomplete="off" spellcheck="false" value="${escapeHtml(filter)}">
      <div class="seg lib-seg" role="group" aria-label="Order U.S. Code titles">
        <button type="button" data-usc-sort="desk" aria-pressed="${sort === 'desk'}">By topic</button>
        <button type="button" data-usc-sort="number" aria-pressed="${sort === 'number'}">By number</button>
      </div>
    </div>
    <div class="lib-list" id="lib-list">${uscTitleList(cat, installedCfr, sort, collapsedDesks)}</div>
    <div class="lib-none" id="lib-none" aria-live="polite" hidden>No title matches. Try a topic (“labor”) or a CFR title (“29 cfr”).</div>`;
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
        <p>${canManage() ? 'Download the whole title from the Office of the Law Revision Counsel to see its chapters and read its sections offline.' : 'An administrator has not installed this title on this server.'}</p>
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
    inst.release_point ? `Release ${escapeHtml(inst.release_point)}` : '',
    fmtSections(inst.section_count),
    inst.note_count ? `${fmt(inst.note_count)} notes` : '',
    t.positive_law ? 'Positive law' : '',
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
  return `<a class="btn btn-accent" href="#/usc/${t.title}/">${icon('book')} Open in reader</a>`
    + (first ? `<a class="btn" href="${uscSectionHref(t.title, first)}">First section</a>` : '')
    + (canManage()
      ? (t.installed.stale ? `<button type="button" class="btn" data-act="usc-update" data-usc-title="${t.title}">Update</button>` : '')
        + `<button type="button" class="btn" data-act="usc-remove" data-usc-title="${t.title}">Remove</button>`
      : '');
}
