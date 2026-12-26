import { type CorpusSummary, type NewsStatusSnapshot, state, type TitleSnapshotRow } from '../../state';
import { isStale } from '../../core/library_meta';
import { titleInstalled } from '../../core/news_format';
import { projDot, type WorkspaceRecord, CONST_TIER, USC_TIER } from '../../core/projects_store';
import { HOME_CONTENT } from '../../data/home_content';
import { plural } from '../../components/sidebar';
import { escapeHtml, icon } from '../../dom';
import { loadCalendarSummary } from '../../nav';
import { countdownLabel, deadlineRows } from '../../core/calendar_model';
import { fmt, timeAgo, titleHref, type UsageStore } from '../../usage';
import { deskFilterRibbonHtml, mapRawDeskToId, syncCorporaState, SYSTEM_TIERS, TIER_META } from '../../components/corpora';
import { uscCite } from '../../core/usc_label';
import { CONST_LIB_HREF, constCached, constHref } from '../../core/constitution';
import { cfrSectionHref, uscSectionHref } from '../../core/routes';
import { sectionLinkHref, type RecentSectionItem } from '../../components/home_hero';
import { HM_SEP, hmJoinSep, cfrCardHtml, extraFrameworkCardHtml } from './shared';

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

  // Only the metrics with real activity: zero counters are noise, and no activity at all
  // drops the whole block instead of printing a row of zeros on Home.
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
export function resumeCardHtml(
  recent: RecentSectionItem[],
  titles: TitleSnapshotRow[],
  usage: UsageStore,
  projects: WorkspaceRecord[],
  totalRead: number,
): string {
  const footprint = workFootprintHtml(titles, usage, projects, totalRead);

  if (recent.length) {
    const last = recent[0]!;
    const href = sectionLinkHref(last);
    const expanded = Boolean(state.homeHistoryExpanded);
    const trail = expanded ? recent.slice(1, 13) : recent.slice(1, 4);
    const hasMore = recent.length > 4;

    return `
      <section class="hm-resume" aria-label="Continue reading">
        <div class="hm-card-top">
          <span class="hm-kicker">Continue reading</span>
          <span class="hm-time">${escapeHtml(timeAgo(last.t || 0))}</span>
        </div>
        <div class="hm-resume-loc">
          <span class="hm-loc-tier" data-ref-tier="cfr">${last.ti} CFR</span>
          ${last.p ? `${HM_SEP}<a href="${titleHref(last.ti, 'part/' + encodeURIComponent(last.p))}">Part ${escapeHtml(last.p)}</a>` : ''}
          ${last.ul ? `${HM_SEP}<span class="hm-unit-badge">${escapeHtml(last.ul)}</span>` : ''}
        </div>
        <a class="hm-resume-title" href="${href}">${escapeHtml(last.l)} ${escapeHtml(last.h || '')}</a>
        <div class="hm-resume-acts">
          <a class="btn btn-sm btn-accent" href="${href}">Resume reading ${icon('chevronRight')}</a>
          ${last.p ? `<a class="hm-inline-link hm-part-link" href="${titleHref(last.ti, 'part/' + encodeURIComponent(last.p))}">Open Part ${escapeHtml(last.p)} ${icon('chevronRight')}</a>` : ''}
          <button type="button" class="hm-inline-link" data-hm-act="resume-split" data-title="${last.ti}" data-section="${escapeHtml(last.id)}"${last.u ? ` data-unit="${escapeHtml(last.u)}"` : ''}>${icon('stack')} Side-by-side</button>
        </div>
        ${footprint}
        ${trail.length ? `
          <div class="hm-trail">
            <div class="hm-trail-head">
              <span class="hm-kicker">Recently opened</span>
              ${hasMore ? `<button type="button" class="hm-inline-link" data-hm-act="toggle-history">${expanded ? 'Show less' : `Show all (${recent.length - 1})`}</button>` : ''}
            </div>
            <div class="hm-trail-list">
              ${trail.map(e => `
                <a class="hm-trail-row" href="${sectionLinkHref(e)}">
                  <span class="hm-tag" data-ref-tier="cfr">${e.ti} CFR</span>
                  <span class="hm-row-num">${escapeHtml(String(e.l || e.id).replace(/^§\s*/, ''))}</span>
                  <span class="hm-row-text">${escapeHtml(e.h || '')}</span>
                  <span class="hm-row-val">${escapeHtml(timeAgo(e.t || 0))}</span>
                </a>`).join('')}
            </div>
          </div>` : ''}
      </section>`;
  }

  const starters: Array<{ ti: number; part: string; kicker: string; title: string }> = [];
  for (const t of titles) {
    if (t.partial && t.scope_parts && t.scope_parts.length) {
      for (const p of t.scope_parts.slice(0, 2)) {
        starters.push({ ti: t.title, part: p, kicker: `${t.title} CFR`, title: `Part ${p}` });
        if (starters.length >= 4) break;
      }
    } else {
      const c = HOME_CONTENT[t.title];
      if (c) {
        for (const card of c.cards.slice(0, 2)) {
          starters.push({ ti: t.title, part: card.part, kicker: `${t.title} CFR — ${card.kicker}`, title: card.title });
          if (starters.length >= 4) break;
        }
      }
    }
    if (starters.length >= 4) break;
  }

  return `
    <section class="hm-resume" aria-label="Start reading">
      <div class="hm-card-top">
        <span class="hm-kicker">Start here</span>
      </div>
      <div class="hm-resume-title is-static">Open a federal code or rulemaking feed</div>
      <p class="hm-muted">Open a framework from the tabs above, check the Federal Register, or search across every installed framework from the top bar.</p>
      ${starters.length ? `
        <div class="hm-starter-grid">
          ${starters.map(s => `
            <a class="hm-starter" href="${titleHref(s.ti, 'part/' + encodeURIComponent(s.part))}">
              <span class="hm-starter-kicker">${escapeHtml(s.kicker)}</span>
              <span class="hm-starter-name">${escapeHtml(s.title)}</span>
            </a>`).join('')}
        </div>` : ''}
      ${footprint}
    </section>`;
}

const deadlineDaysText = (days: number): string => {
  if (days === 0) return 'Closes today';
  if (days === 1) return 'Closes tomorrow';
  return `Closes in ${days} days`;
};

/** The next comment deadlines, or nothing: the card is absent when there are none. */
export function deadlinesCardHtml(): string {
  const summary = state.calendarSummary;
  if (!summary) {
    // The same request feeds the sidebar pill; its `calendar:summary` event repaints this slot.
    void loadCalendarSummary();
    return '';
  }
  const rows = deadlineRows(summary.upcoming);
  if (!rows.length) return '';
  return `
    <section class="hm-ws hm-deadlines" id="hm-deadlines" aria-label="Upcoming comment deadlines">
      <div class="hm-panel-head">
        <h2 class="hm-panel-title">Upcoming deadlines <span class="hm-count">${rows.length}</span></h2>
        <a class="hm-inline-link" href="#/calendar">Open calendar ${icon('chevronRight')}</a>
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
    </section>`;
}

export function workspacesCardHtml(projects: WorkspaceRecord[]): string {
  const sorted = [...projects].sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || '')).slice(0, 3);
  const body = sorted.length ? `
    <div class="hm-ws-list">
      ${sorted.map(p => {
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
          const ok = titleInstalled(s.title);
          const href = ok ? cfrSectionHref(s.title, s.id) : `#/library/${s.title}`;
          const tip = ok ? '' : ` title="Title ${s.title} isn’t installed. Open Library"`;
          return `<a class="citation-chip${ok ? '' : ' is-dim'}" data-ref-tier="${ok ? 'cfr' : 'uninstalled'}" href="${href}"${tip}>${label}</a>`;
        }).join('');
        const extra = (p.sections || []).length - 3;
        const tasks = p.projects || [];
        const openTasks = tasks.filter(x => x.status !== 'done').length;
        const cases = (p.cases || []).length;
        const tabGroups = p.tab_groups || [];
        const firstGroup = tabGroups[0];
        const metaParts = [
          plural(p.sections.length, 'section'),
          tasks.length ? `${openTasks}/${tasks.length} open tasks` : '',
          cases ? plural(cases, 'case') : '',
          tabGroups.length ? plural(tabGroups.length, 'tab group') : '',
          escapeHtml(timeAgo(Date.parse(p.updated_at) || Date.now())),
        ];
        return `
          <article class="hm-ws-item">
            <div class="hm-ws-top">
              <a class="hm-ws-name" href="#/projects/${encodeURIComponent(p.id)}">${projDot(p)}<span>${escapeHtml(p.name)}</span></a>
              <span class="hm-ws-meta">${hmJoinSep(metaParts)}</span>
            </div>
            ${p.description ? `<p class="hm-ws-desc">${escapeHtml(p.description)}</p>` : ''}
            ${(chips || firstGroup) ? `<div class="hm-ws-chips">
              ${chips}
              ${extra > 0 ? `<a class="hm-more-chip" href="#/projects/${encodeURIComponent(p.id)}">+${extra}</a>` : ''}
              ${firstGroup ? `<button type="button" class="hm-more-chip is-action" data-hm-act="restore-tabgroup" data-proj-id="${escapeHtml(p.id)}" data-group-id="${escapeHtml(firstGroup.id)}" title="Restore saved reader tab group: ${escapeHtml(firstGroup.name)}">Restore tabs ${icon('chevronRight')}</button>` : ''}
            </div>` : ''}
          </article>`;
      }).join('')}
    </div>` : `
    <div class="hm-empty-block">
      <div class="hm-empty-title">Organize your federal research</div>
      <p class="hm-muted">Pin provisions, save clips, and keep side-by-side reading sets together.</p>
      <div class="hm-empty-acts">
        <button type="button" class="btn btn-sm" data-hm-act="new-workspace">${icon('plus')} Create workspace</button>
      </div>
    </div>`;

  return `
    <section class="hm-ws" aria-label="Workspaces">
      <div class="hm-panel-head">
        <h2 class="hm-panel-title">Workspaces${projects.length ? ` <span class="hm-count">${projects.length}</span>` : ''}</h2>
        <div class="hm-panel-acts">
          <button type="button" class="hm-inline-link" data-hm-act="new-workspace">+ New</button>
          <a class="hm-inline-link" href="#/projects">View all</a>
        </div>
      </div>
      ${body}
    </section>`;
}



export function titlesBandHtml(
  titles: TitleSnapshotRow[],
  allFrameworks: CorpusSummary[],
  recent: RecentSectionItem[],
  projects: WorkspaceRecord[],
  totalSections: number,
  totalRead: number,
  status: NewsStatusSnapshot | null,
  usage: UsageStore,
): string {
  const staleSet = new Set(((state.navLibData && state.navLibData.titles) || []).filter(isStale).map(t => t.title));
  syncCorporaState();
  const deskId = state.activeDesk || 'all';
  const tierFilter = state.homeTierFilter || 'all';
  const snapByTitle = new Map(titles.map(t => [t.title, t]));

  const filteredByTier = tierFilter === 'all'
    ? allFrameworks
    : allFrameworks.filter(c => c.tier === tierFilter);
  const filtered = deskId === 'all'
    ? filteredByTier
    : filteredByTier.filter(c => c.tier === 'federal-register' || mapRawDeskToId(c.desk, c.title_num ?? null) === deskId);
  const shown = filtered.length ? filtered : filteredByTier;

  const tierCounts = new Map<string, number>([['all', allFrameworks.length]]);
  for (const c of allFrameworks) tierCounts.set(c.tier, (tierCounts.get(c.tier) || 0) + 1);

  const tierTabsHtml = `
    <div class="hm-tier-tabs" role="group" aria-label="Filter by legal framework system">
      <button type="button" class="hm-tier-tab${tierFilter === 'all' ? ' is-active' : ''}" data-hm-tier="all" aria-pressed="${tierFilter === 'all'}">
        <span>All</span><span class="hm-tier-count">${tierCounts.get('all') || 0}</span>
      </button>
      ${SYSTEM_TIERS.map(t => {
        const m = TIER_META[t]!;
        const cnt = tierCounts.get(t) || 0;
        const on = tierFilter === t;
        return `<button type="button" class="hm-tier-tab${on ? ' is-active' : ''}" data-ref-tier="${m.refTier}" data-hm-tier="${escapeHtml(t)}" aria-pressed="${on}">
          <span>${escapeHtml(m.short)}</span><span class="hm-tier-count">${cnt}</span>
        </button>`;
      }).join('')}
    </div>`;

  const ribbonHtml = deskFilterRibbonHtml(deskId, filteredByTier);

  // Order cards in federal authority order matching Band 1: U.S.C., CFR, Federal Register
  const orderRank: Record<string, number> = {
    'federal-statute': 0,
    'federal-reg': 1,
    'federal-register': 2,
    'standard': 3,
  };
  const ordered = [...shown].sort((a, b) => (orderRank[a.tier] ?? 9) - (orderRank[b.tier] ?? 9));

  const cards = ordered.map(c => {
    if (c.tier === 'federal-reg' && c.title_num != null) {
      const snap = snapByTitle.get(c.title_num);
      if (snap) return cfrCardHtml(snap, staleSet, recent, projects, usage);
    }
    return extraFrameworkCardHtml(c, status);
  }).join('');

  return `
    <section class="hm-titles" id="hm-titles" aria-label="Federal frameworks">
      <div class="hm-sec-flag">
        <div class="hm-sec-head-left">
          <h2 class="hm-flag-label">Federal Frameworks</h2>
          <span class="hm-sec-meta">${hmJoinSep([plural(shown.length, 'framework'), totalSections ? `${fmt(totalSections)} offline sections` : '', totalRead ? `${fmt(totalRead)} read` : ''])}</span>
        </div>
        <a class="hm-inline-link" href="#/library">Add or update frameworks ${icon('chevronRight')}</a>
      </div>
      <div class="hm-filters">
        ${tierTabsHtml}
        ${ribbonHtml}
      </div>
      <div class="hm-title-grid">${cards}</div>
    </section>`;
}