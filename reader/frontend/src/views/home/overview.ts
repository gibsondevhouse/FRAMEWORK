import { type NewsStatusSnapshot, state, type TitleSnapshotRow } from '../../state';
import { titleInstalled } from '../../core/news_format';
import { projDot, type WorkspaceRecord, CONST_TIER, PLAW_TIER, USC_TIER } from '../../core/projects_store';
import { plural } from '../../components/sidebar';
import { escapeHtml, icon, lsGetJSON } from '../../dom';
import { loadCalendarSummary } from '../../nav';
import { countdownLabel, deadlineRows } from '../../core/calendar_model';
import { fmt, loadRecentProvisions, mergedRecentProvisions, timeAgo, type UsageStore } from '../../usage';
import { uscCite } from '../../core/usc_label';
import { CONST_LIB_HREF, CONST_START_HREF, constCached, constHref } from '../../core/constitution';
import { cfrSectionHref, uscSectionHref } from '../../core/routes';
import { RECENT_FW_STORAGE_KEY } from '../../core/framework_switcher';
import { HM_SEP, hmJoinSep } from './shared';

export function workFootprintHtml(
  titles: TitleSnapshotRow[],
  usage: UsageStore,
  projects: WorkspaceRecord[],
  totalRead: number,
): string {
  const installedSet = new Set(titles.map(t => t.title));
  const visitsByTitle = new Map<number, number>();
  let totalVisits = 0;
  for (const [k, e] of Object.entries(usage.s)) {
    const ti = parseInt(k.slice(0, k.indexOf('|')), 10);
    if (!installedSet.has(ti)) continue;
    const n = Number(e.n || 1);
    visitsByTitle.set(ti, (visitsByTitle.get(ti) || 0) + n);
    totalVisits += n;
  }
  const partsExplored = Object.keys(usage.p).filter(k => installedSet.has(parseInt(k.slice(0, k.indexOf('|')), 10))).length;
  const totalPinned = projects.reduce((sum, p) => sum + (p.sections?.length || 0) + (p.cases?.length || 0), 0);
  const openTasks = projects.reduce((sum, p) => sum + (p.projects || []).filter(t => t.status !== 'done').length, 0);

  const slices = [...visitsByTitle.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([ti, visits], idx) => ({
      ti,
      visits,
      pct: totalVisits ? Math.max(4, Math.round((visits / totalVisits) * 100)) : 0,
      tone: idx === 0 ? 'cfr' : idx === 1 ? 'usc' : idx === 2 ? 'fr' : 'ibr',
    }));

  const distHtml = slices.length > 1 ? `
    <div class="hm-fp-dist">
      <div class="hm-fp-bar" role="img" aria-label="Reading activity distribution across frameworks">
        ${slices.map(s => `<span class="hm-fp-seg" data-ref-tier="${s.tone}" style="width:${s.pct}%" title="${s.ti} CFR: ${s.pct}% of study sessions"></span>`).join('')}
      </div>
      <div class="hm-fp-legend">
        ${slices.map(s => `<span class="hm-fp-leg-item" data-ref-tier="${s.tone}"><span class="hm-fp-swatch" aria-hidden="true"></span>${s.ti} CFR <strong>${s.pct}%</strong></span>`).join('')}
      </div>
    </div>` : '';

  const stats = [
    { n: totalRead, label: totalRead === 1 ? 'Section read' : 'Sections read' },
    { n: partsExplored, label: partsExplored === 1 ? 'Part explored' : 'Parts explored' },
    { n: totalPinned, label: 'Saved & clipped' },
    { n: openTasks, label: openTasks === 1 ? 'Open task' : 'Open tasks' },
  ].filter(s => s.n > 0);
  if (!stats.length) return '';

  return `
    <div class="hm-footprint" aria-label="Your work across frameworks">
      <div class="hm-fp-metrics">
        ${stats.map(s => `<div class="hm-fp-stat">
          <span class="hm-fp-num">${fmt(s.n)}</span>
          <span class="hm-fp-lbl">${escapeHtml(s.label)}</span>
        </div>`).join('')}
      </div>
      ${distHtml}
    </div>`;
}

function cleanHeading(s: string | null | undefined): string {
  return (s || '').replace(/\.\s*$/, '').trim();
}

function preferredCfrHref(
  titles: TitleSnapshotRow[],
  merged: ReturnType<typeof mergedRecentProvisions>,
): string {
  if (!titles.length) return '#/library/cfr';
  const installedSet = new Set(titles.map(t => t.title));
  const recentFw = lsGetJSON<string[]>(RECENT_FW_STORAGE_KEY) || [];
  for (const key of recentFw) {
    const m = /^cfr:(\d+)$/.exec(String(key));
    if (m) {
      const n = Number(m[1]);
      if (installedSet.has(n)) return `#/title/${n}/`;
    }
  }
  for (const item of merged) {
    if (item.cfrTitle && installedSet.has(item.cfrTitle)) return `#/title/${item.cfrTitle}/`;
  }
  if (titles.length <= 8) return `#/title/${titles[0]!.title}/`;
  return '#/library/cfr';
}

function preferredUscHref(
  uscList: Array<{ title: number }>,
  merged: ReturnType<typeof mergedRecentProvisions>,
): string {
  if (!uscList.length) return '#/library/usc';
  const installedSet = new Set(uscList.map(u => u.title));
  const recentFw = lsGetJSON<string[]>(RECENT_FW_STORAGE_KEY) || [];
  for (const key of recentFw) {
    const m = /^usc:(\d+)$/.exec(String(key));
    if (m) {
      const n = Number(m[1]);
      if (installedSet.has(n)) return `#/usc/${n}/`;
    }
  }
  for (const item of merged) {
    const m = /^#\/usc\/(\d+)(?:\/|$)/.exec(item.href);
    if (m) {
      const n = Number(m[1]);
      if (installedSet.has(n)) return `#/usc/${n}/`;
    }
  }
  if (uscList.length <= 6) return `#/usc/${uscList[0]!.title}/`;
  return '#/library/usc';
}

function mergedForInstalled(titles: TitleSnapshotRow[], usage: UsageStore) {
  const installedCfr = new Set(titles.map(t => t.title));
  const installedUsc = new Set((state.installedUscTitles || []).map(u => u.title));
  const constInstalled = Boolean(constCached()?.installed || state.installedFrameworks.constitution);
  const plawInstalled = Boolean(state.installedFrameworks.plaw);
  return mergedRecentProvisions({
    recent: loadRecentProvisions(),
    usage,
    installedCfr,
    installedUsc,
    constInstalled,
    plawInstalled,
  });
}

export function yourDeskPanelHtml(
  titles: TitleSnapshotRow[],
  usage: UsageStore,
  projects: WorkspaceRecord[],
): string {
  const titleNameByNum = new Map(titles.map(t => [t.title, t.name]));
  const merged = mergedForInstalled(titles, usage);

  let resumeBody: string;
  if (merged.length) {
    const last = merged[0]!;
    const expanded = Boolean(state.homeHistoryExpanded);
    const trail = expanded ? merged.slice(1, 9) : merged.slice(1, 3);
    const hasMore = merged.length > 3;
    const cfrName = last.cfrTitle ? titleNameByNum.get(last.cfrTitle) : undefined;
    const heading = cleanHeading(last.heading);
    const fullTitle = heading ? `${last.label} — ${heading}` : last.label;

    resumeBody = `
      <div class="hm-sub-head">
        <span class="hm-kicker">Continue reading</span>
        <span class="hm-time">${escapeHtml(timeAgo(last.visitedAt || 0))}</span>
      </div>
      <div class="hm-resume-loc">
        ${cfrName ? `<span class="hm-loc-name">${escapeHtml(cfrName)}</span>${HM_SEP}` : ''}
        <span class="hm-loc-tier" data-ref-tier="${last.refTier}">${escapeHtml(last.frameworkLabel)}</span>
        ${last.parentLabel ? `${HM_SEP}${last.parentHref ? `<a href="${escapeHtml(last.parentHref)}">${escapeHtml(last.parentLabel)}</a>` : `<span>${escapeHtml(last.parentLabel)}</span>`}` : ''}
        ${last.unitLabel ? `${HM_SEP}<span class="hm-unit-badge">${escapeHtml(last.unitLabel)}</span>` : ''}
      </div>
      <a class="hm-resume-title" href="${escapeHtml(last.href)}">${escapeHtml(fullTitle)}</a>
      <div class="hm-resume-acts">
        <a class="btn btn-sm btn-accent" href="${escapeHtml(last.href)}">Continue</a>
        ${last.parentLabel && last.parentHref ? `<a class="hm-inline-link hm-part-link" href="${escapeHtml(last.parentHref)}">Browse ${escapeHtml(last.parentLabel)}</a>` : ''}
        ${last.cfrTitle && last.cfrSection ? `<button type="button" class="hm-inline-link" data-hm-act="resume-split" data-title="${last.cfrTitle}" data-section="${escapeHtml(last.cfrSection)}"${last.cfrUnit ? ` data-unit="${escapeHtml(last.cfrUnit)}"` : ''}>${icon('stack')} Side-by-side</button>` : ''}
      </div>
      ${trail.length ? `
        <div class="hm-trail">
          <div class="hm-trail-head">
            <span class="hm-kicker">Recently read</span>
            ${hasMore ? `<button type="button" class="hm-inline-link" data-hm-act="toggle-history">${expanded ? 'Show less' : `Show all (${merged.length - 1})`}</button>` : ''}
          </div>
          <div class="hm-trail-list">
            ${trail.map(e => {
              const rowHeading = cleanHeading(e.heading) || e.label;
              const citeNum = String(e.label || '').replace(/^§\s*/, '');
              const citeText = e.frameworkLabel && citeNum ? `${e.frameworkLabel} ${citeNum}` : (e.frameworkLabel || e.label);
              return `
                <a class="hm-trail-row" href="${escapeHtml(e.href)}">
                  <span class="hm-row-text">${escapeHtml(rowHeading)}</span>
                  <span class="hm-row-cite">${escapeHtml(citeText)}</span>
                  <span class="hm-row-val">${escapeHtml(timeAgo(e.visitedAt || 0))}</span>
                </a>`;
            }).join('')}
          </div>
        </div>` : ''}`;
  } else {
    resumeBody = `
      <div class="hm-sub-head">
        <span class="hm-kicker">Continue reading</span>
      </div>
      <p class="hm-desk-empty">Sections and notices you open will appear here so you can pick right back up.</p>`;
  }

  const sortedWs = [...projects].sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || '')).slice(0, 3);
  const wsBody = sortedWs.length ? `
    <div class="hm-ws-list">
      ${sortedWs.map(p => {
        const chips = (p.sections || []).slice(0, 3).map(s => {
          const tier = s.tier || 'federal-reg';
          const label = escapeHtml(s.label || '§ ' + s.id);
          if (tier === CONST_TIER) {
            const ok = constCached()?.installed !== false;
            const tip = ok ? '' : ' title="The Constitution isn’t installed. Open Library"';
            return `<a class="citation-chip${ok ? '' : ' is-dim'}" data-ref-tier="${ok ? 'const' : 'uninstalled'}" href="${ok ? constHref(s.id) : CONST_LIB_HREF}"${tip}>${label}</a>`;
          }
          if (tier === USC_TIER) {
            const ok = (state.installedUscTitles || []).some(t => t.title === s.title);
            const href = ok ? uscSectionHref(s.title, s.id) : `#/library/usc/${s.title}`;
            const tip = ok ? '' : ` title="${escapeHtml(uscCite(s.title))} isn’t installed. Open Library"`;
            return `<a class="citation-chip${ok ? '' : ' is-dim'}" data-ref-tier="${ok ? 'usc' : 'uninstalled'}" href="${href}"${tip}>${label}</a>`;
          }
          if (tier === PLAW_TIER) {
            const ok = state.installedFrameworks?.plaw !== false;
            const href = ok ? `#/law/${encodeURIComponent(s.id)}` : '#/library/plaw';
            const tip = ok ? '' : ' title="Public Laws aren’t installed. Open Library"';
            return `<a class="citation-chip${ok ? '' : ' is-dim'}" data-ref-tier="${ok ? 'usc' : 'uninstalled'}" href="${href}"${tip}>${label}</a>`;
          }
          const ok = titleInstalled(s.title);
          const href = ok ? cfrSectionHref(s.title, s.id) : `#/library/${s.title}`;
          const tip = ok ? '' : ` title="Title ${s.title} isn’t installed. Open Library"`;
          return `<a class="citation-chip${ok ? '' : ' is-dim'}" data-ref-tier="${ok ? 'cfr' : 'uninstalled'}" href="${href}"${tip}>${label}</a>`;
        }).join('');
        const extra = (p.sections || []).length - 3;
        const tasks = p.projects || [];
        const openTasks = tasks.filter(x => x.status !== 'done').length;
        const tabGroups = p.tab_groups || [];
        const firstGroup = tabGroups[0];
        const metaParts = [
          plural(p.sections.length, 'section'),
          tasks.length ? `${openTasks}/${tasks.length} open` : '',
          escapeHtml(timeAgo(Date.parse(p.updated_at) || Date.now())),
        ];
        return `
          <article class="hm-ws-item">
            <div class="hm-ws-top">
              <a class="hm-ws-name" href="#/projects/${encodeURIComponent(p.id)}">${projDot(p)}<span>${escapeHtml(p.name)}</span></a>
              <span class="hm-ws-meta">${hmJoinSep(metaParts)}</span>
            </div>
            ${(chips || firstGroup) ? `<div class="hm-ws-chips">
              ${chips}
              ${extra > 0 ? `<a class="hm-more-chip" href="#/projects/${encodeURIComponent(p.id)}">+${extra}</a>` : ''}
              ${firstGroup ? `<button type="button" class="hm-more-chip is-action" data-hm-act="restore-tabgroup" data-proj-id="${escapeHtml(p.id)}" data-group-id="${escapeHtml(firstGroup.id)}" title="Restore saved reader tab group: ${escapeHtml(firstGroup.name)}">Restore tabs</button>` : ''}
            </div>` : ''}
          </article>`;
      }).join('')}
    </div>` : `
    <div class="hm-ws-empty">
      <span class="hm-desk-empty">Group sections, notes, and side-by-side tabs by topic.</span>
      <button type="button" class="btn btn-sm" data-hm-act="new-workspace">${icon('plus')} Create workspace</button>
    </div>`;

  return `
    <section class="hm-panel-well hm-desk-well" aria-label="Your desk">
      <div class="hm-well-head">
        <h2 class="hm-panel-title">Your desk</h2>
        <div class="hm-panel-acts">
          <button type="button" class="hm-inline-link" data-hm-act="new-workspace">New workspace</button>
          <a class="hm-inline-link" href="#/projects">All workspaces</a>
        </div>
      </div>
      <section class="hm-resume" aria-label="Continue reading">
        ${resumeBody}
      </section>
      <section class="hm-ws" aria-label="Workspaces">
        <div class="hm-sub-head">
          <span class="hm-kicker">Workspaces${projects.length ? ` (${projects.length})` : ''}</span>
        </div>
        ${wsBody}
      </section>
    </section>`;
}

const deadlineDaysText = (days: number): string => {
  if (days === 0) return 'Closes today';
  if (days === 1) return 'Closes tomorrow';
  return `Closes in ${days} days`;
};

/** The next comment deadlines, or nothing: absent when there are none. */
export function deadlinesCardHtml(): string {
  const summary = state.calendarSummary;
  if (!summary) {
    void loadCalendarSummary();
    return '';
  }
  const rows = deadlineRows(summary.upcoming);
  if (!rows.length) return '';
  return `
    <div class="hm-deadlines" id="hm-deadlines" aria-label="Upcoming comment deadlines">
      <div class="hm-sub-head">
        <span class="hm-kicker">Closing soon</span>
        <a class="hm-inline-link" href="#/calendar">Calendar</a>
      </div>
      <div class="hm-trail-list">
        ${rows.map(row => {
          const countdown = countdownLabel(row.date, summary.reference_date);
          const when = countdown && countdown.state !== 'past' ? deadlineDaysText(countdown.days) : '';
          const meta = hmJoinSep([escapeHtml(row.agency), when]);
          return `
            <a class="hm-trail-row hm-deadline-row" href="${escapeHtml(row.href)}" title="${escapeHtml(`${row.agency} — ${row.title}`)}">
              <span class="hm-tag" data-ref-tier="fr">${escapeHtml(row.label)}</span>
              <span class="hm-dead-body">
                <span class="hm-dead-title">${escapeHtml(row.title)}</span>
                <span class="hm-dead-meta">${meta}</span>
              </span>
            </a>`;
        }).join('')}
      </div>
    </div>`;
}

/** Compact 1-row launch strip for the 6 federal frameworks. */
export function frameworksShelfHtml(titles: TitleSnapshotRow[], status: NewsStatusSnapshot | null, usage?: UsageStore): string {
  const constInstalled = Boolean(constCached()?.installed || state.installedFrameworks.constitution);
  const uscList = state.installedUscTitles || [];
  const plawInstalled = Boolean(state.installedFrameworks.plaw);
  const agendaInstalled = Boolean(state.installedFrameworks.agenda);
  const frArticles = Number(status?.articles || 0);
  const frReady = Boolean(state.installedFrameworks.fr || frArticles > 0 || status?.sources?.federal_register?.last_ok_at);
  const merged = usage ? mergedForInstalled(titles, usage) : [];

  return `
    <nav class="hm-systems" id="hm-titles" aria-label="Federal frameworks">
      <div class="hm-sys-strip">
        <a class="hm-sys-card${constInstalled ? ' is-installed' : ''}" id="hm-sys-const" data-ref-tier="const" data-hm-tier="federal-constitution" href="${constInstalled ? CONST_START_HREF : CONST_LIB_HREF}">
          <span class="hm-sys-label">Constitution</span>
          <span class="hm-sys-note">${constInstalled ? 'Installed' : 'Add'}</span>
        </a>
        <a class="hm-sys-card${uscList.length ? ' is-installed' : ''}" id="hm-sys-usc" data-ref-tier="usc" data-hm-tier="federal-statute" href="${preferredUscHref(uscList, merged)}">
          <span class="hm-sys-label">U.S. Code</span>
          <span class="hm-sys-note">${uscList.length ? fmt(uscList.length) : 'Add'}</span>
        </a>
        <a class="hm-sys-card${titles.length ? ' is-installed' : ''}" id="hm-sys-cfr" data-ref-tier="cfr" data-hm-tier="federal-reg" href="${preferredCfrHref(titles, merged)}">
          <span class="hm-sys-label">Regulations</span>
          <span class="hm-sys-note">${titles.length ? fmt(titles.length) : 'Add'}</span>
        </a>
        <a class="hm-sys-card${plawInstalled ? ' is-installed' : ''}" id="hm-sys-plaw" data-ref-tier="usc" data-hm-tier="federal-plaw" href="#/library/plaw">
          <span class="hm-sys-label">Public Laws</span>
          <span class="hm-sys-note">${plawInstalled ? 'Ready' : 'Add'}</span>
        </a>
        <a class="hm-sys-card${frReady ? ' is-installed' : ''}" id="hm-sys-fr" data-ref-tier="fr" data-hm-tier="federal-register" href="#/news">
          <span class="hm-sys-label">Federal Register</span>
          <span class="hm-sys-note">${frArticles > 0 ? fmt(frArticles) : 'Feed'}</span>
        </a>
        <a class="hm-sys-card${agendaInstalled ? ' is-installed' : ''}" id="hm-sys-agenda" data-ref-tier="fr" data-hm-tier="federal-agenda" href="${agendaInstalled ? '#/news?cat=agenda' : '#/settings/sources'}">
          <span class="hm-sys-label">Unified Agenda</span>
          <span class="hm-sys-note">${agendaInstalled ? 'Ready' : 'Set up'}</span>
        </a>
      </div>
    </nav>`;
}
