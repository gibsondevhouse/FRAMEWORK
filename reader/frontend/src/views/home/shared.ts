import { type CorpusSummary, type HomeTab, type NewsStatusSnapshot, state, type TitleSnapshotRow } from '../../state';
import { isStale, jobFor, type LibraryTitleRow } from '../../core/library_meta';
import { fmtMoney, frDocumentNumber, linkifyNewsText, newsKicker, newsPartHref, newsSectionHref, newsStatusPillHtml, titleInstalled } from '../../core/news_format';
import { projDot, type WorkspaceRecord } from '../../core/projects_store';
import { HOME_CONTENT } from '../../data/home_content';
import { plural } from '../../components/sidebar';
import { escapeHtml, icon, lsGetJSON, safeHttpUrl, skeletonHtml } from '../../dom';
import { canManage } from '../../core/hosted';
import { fmt, timeAgo, titleHref, type UsageStore, visitedCountFor } from '../../usage';
import { authorityForCorpus, corpusHashFor, refTierForCorpus, TIER_META } from '../../components/corpora';
import { shortDate, statPill } from '../../components/ui';
import { articlePrimaryHref, sectionLinkHref, type HomeNewsItem, type RecentSectionItem, type UpdateAttentionItem } from '../../components/home_hero';

export const HOME_NEWS_CACHE = 'newsCache:v1:all';
export const HOME_STATUS_CACHE = 'newsCache:v1:status';
export const HOME_TAB_ORDER: HomeTab[] = ['overview', 'usc', 'cfr', 'fr'];

// Gate 63: Home metadata joins use an editorial dash, never `·` chains or glued arrows.
export const HM_SEP = '<span class="sep" aria-hidden="true"> — </span>';
export const hmJoinSep = (xs: Array<string | false | null | undefined>): string => xs.filter(Boolean).join(HM_SEP);







export const FEATURED_CATALOG_FALLBACK: Array<{
  title: number;
  name: string;
  agencies: string[];
  sections: number;
  size_mb: number;
  summary: string;
}> = [
  {
    title: 21,
    name: 'Food and Drugs',
    agencies: ['FDA', 'DEA'],
    sections: 8404,
    size_mb: 21.2,
    summary: 'FDA rules for food, drugs, biologics, medical devices, cosmetics and tobacco, plus controlled substances.',
  },
  {
    title: 26,
    name: 'Internal Revenue',
    agencies: ['IRS'],
    sections: 6018,
    size_mb: 83.8,
    summary: 'Federal tax regulations: income, estate, excise and employment taxes.',
  },
  {
    title: 48,
    name: 'Federal Acquisition Regulations System',
    agencies: ['GSA', 'DOD', 'NASA'],
    sections: 11185,
    size_mb: 21.3,
    summary: 'How the government buys: the Federal Acquisition Regulation and agency supplements.',
  },
  {
    title: 10,
    name: 'Energy',
    agencies: ['NRC', 'DOE'],
    sections: 5330,
    size_mb: 20.1,
    summary: 'Nuclear licensing and safety (NRC), Department of Energy programs, efficiency standards and nuclear facility oversight.',
  },
  {
    title: 12,
    name: 'Banks and Banking',
    agencies: ['OCC', 'FRS', 'FDIC', 'CFPB'],
    sections: 7193,
    size_mb: 38.0,
    summary: 'Rules for banks, credit unions and lenders: capital, consumer lending, deposit insurance and the Federal Reserve.',
  },
  {
    title: 14,
    name: 'Aeronautics and Space',
    agencies: ['FAA', 'NASA'],
    sections: 6382,
    size_mb: 16.2,
    summary: 'Aviation safety: aircraft certification, pilots, airports and air carriers, plus commercial space and NASA.',
  },
];

export function installedFallbackList(): TitleSnapshotRow[] {
  const base: TitleSnapshotRow[] = state.installedTitles.length ? state.installedTitles
    : state.metaInfo.edition ? [{
      title: state.currentTitle,
      name: state.metaInfo.name || `Title ${state.currentTitle}`,
      section_count: state.metaInfo.section_count,
      edition: state.metaInfo.edition,
    }] : [];
  const cachedByTitle = new Map(((state.homeSnapshot && state.homeSnapshot.titles) || []).map(x => [x.title, x]));
  return base.map(t => {
    const cached = cachedByTitle.get(t.title) || ({} as Partial<TitleSnapshotRow>);
    return {
      agencies: cached.agencies || [],
      summary: cached.summary || '',
      scope_parts: cached.scope_parts ?? null,
      scope_sections_count: cached.scope_sections_count || 0,
      unreadable: Boolean(cached.unreadable),
      news: cached.news || { count: 0, latest_title: null, latest_date: null },
      ...t,
    };
  });
}



export function recentSectionsFor(usage: UsageStore, installedSet: Set<number>): RecentSectionItem[] {
  const split = (key: string): [number, string] => {
    const i = key.indexOf('|');
    return [parseInt(key.slice(0, i), 10), key.slice(i + 1)];
  };
  return Object.entries(usage.s)
    .map(([k, e]) => { const [ti, id] = split(k); return { ...e, ti, id }; })
    .filter(e => installedSet.has(e.ti))
    .sort((a, b) => (b.t || 0) - (a.t || 0));
}

export function readCountForTitle(title: number, usage: UsageStore): number {
  const fromVisited = visitedCountFor(title);
  const prefix = `${title}|`;
  let fromUsage = 0;
  for (const k of Object.keys(usage.s)) {
    if (k.startsWith(prefix)) fromUsage += 1;
  }
  return Math.max(fromVisited, fromUsage);
}

export function cachedNewsStatus(): NewsStatusSnapshot | null {
  const cachedNews = lsGetJSON<{ data?: { total?: number; articles?: HomeNewsItem[] } } | null>(HOME_NEWS_CACHE);
  const fallbackTotal = Number(cachedNews?.data?.total ?? cachedNews?.data?.articles?.length ?? 0);
  if (state.navNewsStatus) {
    if (!state.navNewsStatus.articles && fallbackTotal > 0) {
      return { ...state.navNewsStatus, articles: fallbackTotal };
    }
    return state.navNewsStatus;
  }
  const cached = lsGetJSON<{ data?: NewsStatusSnapshot } | null>(HOME_STATUS_CACHE);
  if (!cached?.data) return null;
  return !cached.data.articles && fallbackTotal > 0
    ? { ...cached.data, articles: fallbackTotal }
    : cached.data;
}

export function libRowByTitle(): Map<number, LibraryTitleRow> {
  return new Map(((state.navLibData?.titles || []) as LibraryTitleRow[]).map(r => [r.title, r]));
}

export function frAttentionReason(status: NewsStatusSnapshot | null): string | null {
  if (!status || !status.sync_enabled) return null;
  const srcs = Object.values(status.sources || {}).filter(s => s && s.enabled);
  const errored = srcs.find(s => s.retry_after || s.last_error);
  if (errored) return errored.last_error || 'Last sync failed';
  const now = Date.now();
  const due = srcs.find(s => s.next_due_at && Date.parse(s.next_due_at) <= now);
  if (due) return 'New filings due for sync';
  return null;
}

export function collectAttentionItems(titles: TitleSnapshotRow[], status: NewsStatusSnapshot | null): UpdateAttentionItem[] {
  const items: UpdateAttentionItem[] = [];
  const libMap = libRowByTitle();
  for (const t of titles) {
    if (jobFor(t.title, 'title')) continue;
    if (t.unreadable) {
      items.push({
        id: `cfr-rebuild-${t.title}`,
        tier: 'cfr',
        code: `${t.title} CFR`,
        name: t.name,
        detail: 'Database unreadable — rebuild required',
        actionLabel: 'Rebuild',
        // A corrupt DB is not "installed" to the backend's update job; rebuild it through the
        // download route, which replaces the database from the current eCFR edition.
        act: 'download-title',
        titleNum: t.title,
      });
      continue;
    }
    const row = libMap.get(t.title);
    if (row && isStale(row)) {
      const fromEd = shortDate(row.installed?.edition || t.edition) || 'Installed';
      const toEd = shortDate(row.latest) || 'Latest';
      items.push({
        id: `cfr-stale-${t.title}`,
        tier: 'cfr',
        code: `${t.title} CFR`,
        name: t.name,
        detail: `${fromEd} — eCFR ${toEd}`,
        actionLabel: 'Update',
        act: 'update-title',
        titleNum: t.title,
      });
    }
  }
  const frReason = frAttentionReason(status);
  if (frReason) {
    const isSyncing = Boolean(status?.syncing);
    const isErr = Object.values(status?.sources || {}).some(s => s && s.enabled && (s.retry_after || s.last_error));
    items.push({
      id: 'fr-sync',
      tier: 'fr',
      code: 'FR',
      name: 'Federal Register',
      detail: isSyncing ? 'Syncing latest filings…' : frReason,
      actionLabel: isSyncing ? 'Syncing…' : (isErr ? 'Retry sync' : 'Sync now'),
      act: 'sync-fr',
    });
  }
  return items;
}

export function activeTransfersHtml(): string {
  const j = state.jobs.current;
  const queued = state.jobs.queued || [];
  if (!j && !queued.length) return '';
  const pill = statPill('busy', j ? (j.state === 'running' ? j.phase || 'Downloading' : 'Queued') : 'Queued');
  const text = j ? j.label : 'Preparing download';
  const more = queued.length ? ` — +${queued.length} queued` : '';
  return `
    <a class="hm-transfer" href="#/library">
      ${pill}
      <span class="hm-transfer-text">${escapeHtml(text)}${escapeHtml(more)}</span>
      <span class="hm-transfer-cta">Watch in Library ${icon('chevronRight')}</span>
    </a>`;
}

export function cachedNewsArticles(): HomeNewsItem[] {
  const cachedNews = lsGetJSON<{ data?: { articles?: HomeNewsItem[] } } | null>(HOME_NEWS_CACHE);
  return Array.isArray(cachedNews?.data?.articles) ? cachedNews!.data!.articles! : [];
}





export function articleDateNoteHtml(a: HomeNewsItem): string {
  if (a.comments_close_on) {
    return `<span class="hm-fr-date-badge is-deadline">Comments close ${escapeHtml(shortDate(a.comments_close_on))}</span>`;
  }
  if (a.effective_on) {
    if (a.effective_status === 'Delayed') {
      return '<span class="hm-fr-date-badge is-delayed">Effective date delayed</span>';
    }
    const label = a.effective_status === 'Scheduled' ? 'Scheduled' : 'Effective';
    return `<span class="hm-fr-date-badge is-effective">${label} ${escapeHtml(shortDate(a.effective_on))}</span>`;
  }
  if (a.scheduled_on) {
    return `<span class="hm-fr-date-badge">Publishes ${escapeHtml(shortDate(a.scheduled_on))}</span>`;
  }
  return '';
}



export function titleLivingSignalHtml(t: TitleSnapshotRow, recent: RecentSectionItem[], projects: WorkspaceRecord[]): string {
  const lastInTitle = recent.find(e => e.ti === t.title);
  if (lastInTitle) {
    return `<a class="hm-signal-link" href="${sectionLinkHref(lastInTitle)}">Last read ${escapeHtml(lastInTitle.l)}${HM_SEP}${escapeHtml(timeAgo(lastInTitle.t || 0))}</a>`;
  }
  const ws = projects.find(p => (p.sections || []).some(s =>
    s.title === t.title && (s.tier || 'federal-reg') === 'federal-reg'));
  if (ws) {
    return `<a class="hm-signal-link" href="#/projects/${encodeURIComponent(ws.id)}">${projDot(ws)}In ${escapeHtml(ws.name)}</a>`;
  }
  if (t.news && t.news.count > 0) {
    return `<a class="hm-signal-link" href="#/news">${escapeHtml(plural(t.news.count, 'recent update'))}</a>`;
  }
  return `<span class="hm-signal-muted">${t.section_count ? `${fmt(t.section_count)} sections ready` : 'Ready offline'}</span>`;
}

export function titleStatusHtml(t: TitleSnapshotRow, staleSet: Set<number>): string {
  if (t.unreadable) return statPill('stale', 'Needs rebuild', { bare: true });
  const j = jobFor(t.title, 'title');
  if (j) return statPill('busy', j.state === 'running' ? 'Updating' : 'Queued', { bare: true });
  if (staleSet.has(t.title)) return statPill('stale', 'Update available', { bare: true });
  if (t.partial) {
    const parts = (t.scope_parts || []).length;
    const text = parts ? `Partial, ${plural(parts, 'part')}` : 'Partial';
    return statPill('partial', text, { bare: true });
  }
  return `<span class="hm-title-ed">${escapeHtml(shortDate(t.edition) || 'Ready')}</span>`;
}

export function titlePartsHtml(t: TitleSnapshotRow): string {
  if (t.partial && t.scope_parts && t.scope_parts.length) {
    return `
      <div class="hm-title-parts">
        ${t.scope_parts.slice(0, 3).map(p => `<a class="hm-part-chip" href="${titleHref(t.title, 'part/' + encodeURIComponent(p))}"><span class="hm-part-num">Part ${escapeHtml(p)}</span></a>`).join('')}
        ${t.scope_parts.length > 3 ? `<span class="hm-part-more">+${t.scope_parts.length - 3} more</span>` : ''}
      </div>`;
  }
  const parts = ((HOME_CONTENT[t.title] || { cards: [] }).cards || []).slice(0, 3);
  if (parts.length) {
    return `
      <div class="hm-title-parts">
        ${parts.map(c => {
          const label = c.title.replace(/^Part\s+\d+\s*[—–-]\s*/, '');
          return `<a class="hm-part-chip" href="${titleHref(t.title, 'part/' + encodeURIComponent(c.part))}"><span class="hm-part-num">${escapeHtml(c.part)}</span><span>${escapeHtml(label)}</span></a>`;
        }).join('')}
      </div>`;
  }
  return `
    <div class="hm-title-parts">
      <a class="hm-part-chip" href="${titleHref(t.title)}">Browse contents</a>
    </div>`;
}

export function cfrCardHtml(
  t: TitleSnapshotRow,
  staleSet: Set<number>,
  recent: RecentSectionItem[],
  projects: WorkspaceRecord[],
  usage: UsageStore,
): string {
  const read = readCountForTitle(t.title, usage);
  const count = Number(t.section_count || 0);
  const pct = count ? Math.min(100, (read / count) * 100) : 0;
  const agencies = (t.agencies || []).slice(0, 2);
  const pinnedInTitle = projects.reduce((sum, p) => sum + (p.sections || []).filter(s =>
    s.title === t.title && (s.tier || 'federal-reg') === 'federal-reg').length, 0);
  const isTitleStale = staleSet.has(t.title) || Boolean(t.unreadable);
  const busy = Boolean(jobFor(t.title, 'title'));

  return `
    <article class="hm-title-card has-tier-bar" data-ref-tier="cfr">
      <div class="hm-title-top">
        <span class="hm-title-kicker">${t.title} CFR${agencies.length ? `${HM_SEP}<span class="hm-title-ag">${agencies.map(escapeHtml).join(', ')}</span>` : ''}</span>
        ${titleStatusHtml(t, staleSet)}
      </div>
      <h3 class="hm-title-name"><a href="${titleHref(t.title)}">${escapeHtml(t.name)}</a></h3>
      ${t.summary
        ? `<p class="hm-title-desc">${escapeHtml(t.summary)}</p>`
        : !(state.homeSnapshot && Array.isArray(state.homeSnapshot.titles))
          ? skeletonHtml('summary')
          : ''}
      ${titlePartsHtml(t)}
      <div class="hm-title-foot">
        <div class="hm-title-signal-row">
          ${titleLivingSignalHtml(t, recent, projects)}
          ${isTitleStale && !busy && canManage()
            ? `<button type="button" class="hm-inline-link is-warn" data-hm-act="${t.unreadable ? 'download-title' : 'update-title'}" data-title="${t.title}">${t.unreadable ? 'Rebuild' : 'Update'}</button>`
            : t.partial
              ? `<a class="hm-inline-link" href="#/library/${t.title}">Add parts</a>`
              : `<a class="hm-inline-link" href="${titleHref(t.title)}">Open ${icon('chevronRight')}</a>`}
        </div>
        <div class="hm-prog-meta">
          <span>${fmt(read)} of ${fmt(count)} read</span>
          ${pinnedInTitle ? `<span>${plural(pinnedInTitle, 'saved')}</span>` : ''}
        </div>
        <div class="hm-prog-track" title="${fmt(read)} of ${fmt(count)} sections read" aria-hidden="true"><span style="width:${read ? Math.max(3, Math.round(pct)) : 0}%"></span></div>
      </div>
    </article>`;
}

export function extraFrameworkCardHtml(
  c: CorpusSummary,
  status: NewsStatusSnapshot | null,
): string {
  const refTier = refTierForCorpus(c);
  const meta = TIER_META[c.tier] || TIER_META['federal-statute']!;
  const href = corpusHashFor(c);
  const isInstalled = c.installed !== false;

  let statusPill: string;
  let chipsHtml: string;
  let footLeft: string;
  let footRight = `<a class="hm-inline-link" href="${escapeHtml(href)}">Open framework ${icon('chevronRight')}</a>`;

  if (c.tier === 'federal-register') {
    const frReason = frAttentionReason(status);
    const frSyncing = Boolean(status?.syncing);
    const articles = Number(status?.articles || c.section_count || 0);
    statusPill = frSyncing
      ? statPill('busy', 'Syncing…', { bare: true })
      : frReason
        ? statPill('stale', 'Sync due', { bare: true })
        : articles > 0
          ? statPill('synced', 'Synced', { bare: true })
          : statPill('partial', 'Ready', { bare: true });
    chipsHtml = `
      <div class="hm-title-parts">
        <a class="hm-part-chip" href="#/news?cat=rules"><span class="hm-part-num">Final Rules</span></a>
        <a class="hm-part-chip" href="#/news?cat=rulemaking"><span class="hm-part-num">Proposed</span></a>
        <a class="hm-part-chip" href="#/news?cat=notices"><span class="hm-part-num">Notices</span></a>
      </div>`;
    footLeft = `<span class="hm-signal-muted">${escapeHtml(
      articles ? `${fmt(articles)} filings cached` : 'Federal Register API v1',
    )}</span>`;
    footRight = frSyncing
      ? '<span class="hm-signal-muted">Syncing…</span>'
      : frReason
        ? (canManage()
          ? '<button type="button" class="hm-inline-link is-warn" data-hm-act="sync-fr">Sync now</button>'
          : `<a class="hm-inline-link" href="#/news">Newsroom ${icon('chevronRight')}</a>`)
        : `<a class="hm-inline-link" href="#/news">Newsroom ${icon('chevronRight')}</a>`;
  } else {
    statusPill = isInstalled
      ? statPill('synced', 'Installed', { bare: true })
      : statPill('partial', c.status_label || 'Statutory', { bare: true });
    const ext = safeHttpUrl(c.external_url);
    const auth = authorityForCorpus(c);
    const provChips = (auth?.provisions || []).slice(0, 2).map(p => {
      const ok = titleInstalled(p.cfrTitle);
      const targetHref = ok
        ? (p.cfrSection ? `#/title/${p.cfrTitle}/section/${encodeURIComponent(p.cfrSection)}` : `#/title/${p.cfrTitle}/part/${encodeURIComponent(p.cfrPart || '')}`)
        : `#/library/${p.cfrTitle}`;
      const label = p.cfrSection ? `${p.cfrTitle} CFR § ${p.cfrSection}` : `${p.cfrTitle} CFR Part ${p.cfrPart}`;
      return `<a class="hm-part-chip" href="${targetHref}"><span class="hm-part-num">${escapeHtml(p.cite.replace(/^\d+\s+U\.S\.C\.\s*/, ''))}</span><span>${escapeHtml(label)}</span></a>`;
    }).join('');
    const linked = !provChips ? (c.linked_titles || [])
      .filter(n => titleInstalled(n))
      .slice(0, 2)
      .map(n => `<a class="hm-part-chip" href="#/title/${n}/"><span class="hm-part-num">${n} CFR</span><span>Implementing rules</span></a>`)
      .join('') : '';
    chipsHtml = `
      <div class="hm-title-parts">
        ${provChips || linked}
        ${ext ? `<a class="hm-part-chip" href="${escapeHtml(ext)}" target="_blank" rel="noopener noreferrer">Official U.S.C. ${icon('external')}</a>` : ''}
      </div>`;
    footLeft = `<span class="hm-signal-muted">${escapeHtml(c.status_label || 'Federal statutory authority')}</span>`;
  }

  const kickerLead = c.tier === 'federal-register'
    ? 'Federal Register'
    : c.tier === 'federal-statute'
      ? c.code
      : `${c.code} — ${meta.short}`;

  return `
    <article class="hm-title-card has-tier-bar" data-ref-tier="${refTier}">
      <div class="hm-title-top">
        <span class="hm-title-kicker">${escapeHtml(kickerLead)}${c.tier !== 'federal-statute' && c.agencies.length ? `${HM_SEP}<span class="hm-title-ag">${c.agencies.slice(0, 2).map(escapeHtml).join(', ')}</span>` : ''}</span>
        ${statusPill}
      </div>
      <h3 class="hm-title-name"><a href="${escapeHtml(href)}">${escapeHtml(c.name)}</a></h3>
      ${c.summary ? `<p class="hm-title-desc">${escapeHtml(c.summary)}</p>` : ''}
      ${chipsHtml}
      <div class="hm-title-foot">
        <div class="hm-title-signal-row">
          ${footLeft}
          ${footRight}
        </div>
        <div class="hm-prog-track is-tier" aria-hidden="true"><span style="width:${isInstalled ? 100 : 28}%"></span></div>
      </div>
    </article>`;
}


export function pulseChipsHtml(a: HomeNewsItem): string {
  const chips: string[] = [];
  for (const r of (a.cfr_parts || []).slice(0, 2)) {
    const ok = titleInstalled(r.title);
    chips.push(`<a class="citation-chip${ok ? '' : ' is-dim'}" data-ref-tier="${ok ? 'cfr' : 'uninstalled'}" href="${newsPartHref(r.title, r.part)}">${r.title} CFR Part ${escapeHtml(String(r.part))}</a>`);
  }
  for (const s of (a.sections || []).slice(0, Math.max(0, 3 - chips.length))) {
    const ok = titleInstalled(29);
    chips.push(`<a class="citation-chip${ok ? '' : ' is-dim'}" data-ref-tier="${ok ? 'cfr' : 'uninstalled'}" href="${newsSectionHref(29, s)}">§ ${escapeHtml(s)}</a>`);
  }
  return chips.length ? `<div class="hm-news-chips">${chips.join('')}</div>` : '';
}

export function newsSkeletonHtml(heading = 'Federal Register Pulse'): string {
  return `
    <div class="hm-panel-head">
      <h2 class="hm-panel-title">${icon('news')} ${escapeHtml(heading)}</h2>
      <div class="hm-panel-acts">
        <a class="hm-inline-link" href="#/news">Open Newsroom ${icon('chevronRight')}</a>
      </div>
    </div>
    <div class="hm-news-skel" aria-busy="true" aria-label="Loading Federal Register updates…">
      ${[1, 2, 3].map(() => `<div class="hm-news-skel-item">${skeletonHtml('pulse')}</div>`).join('')}
    </div>`;
}

export function newsDispatchCardHtml(a: HomeNewsItem): string {
  const href = articlePrimaryHref(a);
  const docNum = frDocumentNumber(a);
  const dateBadge = articleDateNoteHtml(a);
  const takeaway = a.takeaways?.[0]?.text || a.action || '';
  return `
    <article class="hm-news-item">
      <div class="hm-news-top">
        <span class="hm-news-kicker">${escapeHtml(newsKicker(a))}</span>
        <span class="hm-news-right">
          ${a.penalty_usd ? `<span class="hm-news-fig">${escapeHtml(fmtMoney(a.penalty_usd))}</span>` : ''}
          <time class="hm-news-date">${escapeHtml(shortDate(a.published_at))}</time>
        </span>
      </div>
      <a class="hm-news-title" href="${href}">${escapeHtml(a.title)}</a>
      ${takeaway ? `<p class="hm-news-summary">${linkifyNewsText(takeaway)}</p>` : ''}
      <div class="hm-news-foot">
        ${pulseChipsHtml(a)}
        <div class="hm-news-meta-row">
          ${dateBadge}
          <a class="hm-inline-link hm-news-open" href="${href}">${docNum ? 'Read preamble' : 'Open filing'} ${icon('chevronRight')}</a>
        </div>
      </div>
    </article>`;
}



export function updatesBannerHtml(attention: UpdateAttentionItem[], titles: TitleSnapshotRow[]): string {
  const checkedAt = (state.navLibData as { checked_at?: number } | null)?.checked_at;
  const frSyncing = Boolean(cachedNewsStatus()?.syncing);

  if (attention.length) {
    return `
      <section class="hm-updates is-attention" id="hm-updates" aria-label="Frameworks needing updates">
        <div class="hm-upd-head">
          <div class="hm-upd-title-wrap">
            <span class="stat-dot is-stale" aria-hidden="true"></span>
            <h2 class="hm-upd-title">${escapeHtml(plural(attention.length, 'framework'))} need${attention.length === 1 ? 's' : ''} updating</h2>
            <span class="hm-upd-sub">Keep offline editions and Federal Register filings current</span>
          </div>
          <div class="hm-upd-head-acts">
            ${canManage() && attention.length > 1 ? `<button type="button" class="btn btn-sm btn-accent" data-hm-act="update-all-attention">Update all (${attention.length})</button>` : ''}
            ${canManage() ? `<button type="button" class="btn btn-sm" data-hm-act="check-updates">${icon('refresh')} Recheck</button>` : ''}
          </div>
        </div>
        <div class="hm-upd-list">
          ${attention.map(item => `
            <div class="hm-upd-row" data-ref-tier="${item.tier}">
              <span class="tier-pip" aria-hidden="true"></span>
              <span class="hm-upd-code">${escapeHtml(item.code)}</span>
              <span class="hm-upd-name">${escapeHtml(item.name)}</span>
              <span class="hm-upd-detail">${escapeHtml(item.detail)}</span>
              ${canManage() ? `<button type="button" class="btn btn-sm" data-hm-act="${item.act}"${item.titleNum ? ` data-title="${item.titleNum}"` : ''}${item.act === 'sync-fr' && frSyncing ? ' disabled' : ''}>${escapeHtml(item.actionLabel)}</button>` : `<a class="hm-inline-link" href="#/news">Newsroom ${icon('chevronRight')}</a>`}
            </div>`).join('')}
        </div>
      </section>`;
  }

  const verifiedText = checkedAt
    ? `Checked ${timeAgo(checkedAt * 1000)}`
    : titles.length
      ? `${plural(titles.length, 'CFR title')} & FR feed ready on this device`
      : 'Federal Register feed ready';

  return `
    <section class="hm-updates is-synced" id="hm-updates" aria-label="Framework update status">
      <div class="hm-upd-calm">
        <div class="hm-upd-calm-left">
          <span class="stat-dot is-synced" aria-hidden="true"></span>
          <span class="hm-upd-calm-title">All editions current</span>
          ${HM_SEP}
          <span class="hm-upd-calm-meta">${escapeHtml(verifiedText)}</span>
        </div>
        <div class="hm-upd-calm-acts">
          ${canManage() ? `<button type="button" class="hm-inline-link" data-hm-act="check-updates">${icon('refresh')} Check for updates</button>` : ''}
          <a class="hm-inline-link" href="#/library">Browse library ${icon('chevronRight')}</a>
        </div>
      </div>
    </section>`;
}

export function newsSectionHtml(
  data: { articles?: HomeNewsItem[] } | null | undefined,
  status: NewsStatusSnapshot | null | undefined,
  opts: { limit?: number; heading?: string } = {},
): string {
  const articles = (data && data.articles) || [];
  const pill = newsStatusPillHtml(status);
  const limit = opts.limit || 3;
  const heading = opts.heading || 'Federal Register Pulse';
  if (!articles.length) {
    const canSync = status?.sync_enabled !== false && canManage();
    const syncing = Boolean(status?.syncing);
    return `
      <div class="hm-news-quiet">
        <span class="hm-news-quiet-label">${icon('news')} No Federal Register filings cached yet</span>
        <div class="hm-panel-acts">
          ${canSync ? `<button type="button" class="btn btn-sm" data-hm-act="sync-fr"${syncing ? ' disabled' : ''}>${syncing ? 'Syncing…' : 'Sync now'}</button>` : ''}
          <a class="hm-inline-link" href="#/news">Open Newsroom ${icon('chevronRight')}</a>
        </div>
      </div>`;
  }
  const items = articles.slice(0, limit).map(newsDispatchCardHtml).join('');

  return `
    <div class="hm-panel-head">
      <h2 class="hm-panel-title">${escapeHtml(heading)}</h2>
      <div class="hm-panel-acts">
        <span id="hm-news-pill">${pill}</span>
        <a class="hm-inline-link" href="#/news">Open Newsroom ${icon('chevronRight')}</a>
      </div>
    </div>
    <div class="hm-news-grid">${items}</div>`;
}
