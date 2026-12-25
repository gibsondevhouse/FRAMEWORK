import { type AuthorityTier, type CorpusSummary, type HomeFrCat, type HomeTab, type NewsStatusSnapshot, state, type TickerTabId, type TitleSnapshotRow, type TransferJob } from '../../state';
import { getJSON } from '../../api/client';
import { pollJobsIfActive, queueBatch, setJobs } from '../../api/jobs';
import { emit, on } from '../../core/events';
import { onView } from '../../core/view_dispatch';
import { newsStatusPillHtml } from '../../core/news_format';
import { loadProjects, type WorkspaceRecord } from '../../core/projects_store';
import { updateChatContext } from '../../components/chat';
import { restoreTabGroup } from '../../components/reader_tabs';
import { clearTreeSelection, plural, switchTitle } from '../../components/sidebar';
import { setViewHead } from '../../components/view_head';
import { enterView, escapeHtml, icon, lsGetJSON, lsSetJSON, showToast } from '../../dom';
import { routeTarget, updateRailBadge } from '../../nav';
import { ensureNavLibrary } from '../../panels/library_panel';
import { dom } from '../../state_init';
import { fmt, loadUsage, type UsageStore } from '../../usage';
import { allSystemFrameworks, setActiveDesk } from '../../components/corpora';
import { shortDate } from '../../components/ui';
import { startNewWorkspace } from '../../views/projects';
import { pageMastheadHtml } from '../../components/page_shell';
import { fetchConstitution } from '../../core/constitution';
import { destroyHomeHero, mountHomeHero, patchHeroInPlace, stepTickerTab, syncTickerTabState, tickerHeroHtml, type HomeNewsItem, type RecentSectionItem, type UpdateAttentionItem } from '../../components/home_hero';
import { HOME_NEWS_CACHE, HOME_STATUS_CACHE, HOME_TAB_ORDER, HM_SEP, hmJoinSep, installedFallbackList, recentSectionsFor, readCountForTitle, cachedNewsStatus, frAttentionReason, collectAttentionItems, activeTransfersHtml, cachedNewsArticles, newsSkeletonHtml, newsSectionHtml } from './shared';
import { resumeCardHtml, deadlinesCardHtml, workspacesCardHtml, titlesBandHtml } from './overview';
import { renderUscTabHtml } from './usc_tab';
import { renderCfrTabHtml } from './cfr_tab';
import { renderFrTabHtml } from './fr_tab';

function renderHomeTabBody(
  titles: TitleSnapshotRow[],
  allFrameworks: CorpusSummary[],
  recent: RecentSectionItem[],
  projects: WorkspaceRecord[],
  totalSections: number,
  totalRead: number,
  status: NewsStatusSnapshot | null,
  usage: UsageStore,
  attention: UpdateAttentionItem[],
  articles: HomeNewsItem[],
  hasCachedNews: boolean,
  frameworkCount?: number,
): string {
  const tab = state.homeTab || 'overview';
  if (tab === 'usc') return `<div class="hm-sub-back"><button type="button" class="hm-inline-link" data-hm-tab="overview">${icon('chevronLeft')} Back to Home</button></div>${renderUscTabHtml(allFrameworks, titles, recent, projects, status, usage, articles)}`;
  if (tab === 'cfr') return `<div class="hm-sub-back"><button type="button" class="hm-inline-link" data-hm-tab="overview">${icon('chevronLeft')} Back to Home</button></div>${renderCfrTabHtml(titles, recent, projects, totalSections, totalRead, status, usage, attention)}`;
  if (tab === 'fr') return `<div class="hm-sub-back"><button type="button" class="hm-inline-link" data-hm-tab="overview">${icon('chevronLeft')} Back to Home</button></div>${renderFrTabHtml(allFrameworks, projects, status, articles, attention, hasCachedNews)}`;

  return `
    ${activeTransfersHtml()}
    ${tickerHeroHtml(allFrameworks, titles, status, attention, articles, recent, totalSections, totalRead, projects.length, frameworkCount ?? homeFrameworkFamilies(status).length)}
    <div class="hm-top">
      ${resumeCardHtml(recent, titles, usage, projects, totalRead)}
      ${workspacesCardHtml(projects)}
    </div>
    ${deadlinesCardHtml()}
    <section class="hm-news" id="hm-news" aria-label="Federal Register Pulse">
      ${hasCachedNews ? newsSectionHtml({ articles }, status) : newsSkeletonHtml()}
    </section>`;
}

function patchHomeDynamicBands(
  titles: TitleSnapshotRow[],
  status: NewsStatusSnapshot | null,
  articles: HomeNewsItem[] = cachedNewsArticles(),
  replaceBody = false,
): void {
  const usage = loadUsage();
  const installed = new Set(titles.map(t => t.title));
  const recent = recentSectionsFor(usage, installed);
  const projects = loadProjects();
  const totalSections = titles.reduce((a, t) => a + Number(t.section_count || 0), 0);
  const totalRead = titles.reduce((a, t) => a + readCountForTitle(t.title, usage), 0);
  const allFrameworks = allSystemFrameworks(titles, titles, status);
  const attention = collectAttentionItems(titles, status);

  const frameworkCount = homeFrameworkFamilies(status).length;
  const folioRight = document.querySelector<HTMLElement>('.hm .pg-folio-right');
  if (folioRight) folioRight.innerHTML = homeFolioRightHtml(status);

  const activeTab = state.homeTab || 'overview';
  const tabBody = document.getElementById('hm-tab-body');
  if (tabBody && activeTab === 'overview') {
    tabBody.setAttribute('aria-label', 'Home desk');
  }

  if (replaceBody || activeTab !== 'overview' || !document.getElementById('hm-updates')) {
    if (tabBody) {
      const prevSnapLoaded = document.getElementById('hm-titles')?.dataset.snapshotLoaded;
      const prevNewsLoaded = document.getElementById('hm-news')?.dataset.newsLoaded;
      tabBody.innerHTML = renderHomeTabBody(
        titles, allFrameworks, recent, projects, totalSections, totalRead, status, usage, attention, articles, true, frameworkCount,
      );
      mountHomeHero();
      const nextTitles = document.getElementById('hm-titles');
      if (nextTitles && prevSnapLoaded) nextTitles.dataset.snapshotLoaded = prevSnapLoaded;
      const nextNews = document.getElementById('hm-news');
      if (nextNews && prevNewsLoaded) nextNews.dataset.newsLoaded = prevNewsLoaded;
    }
    return;
  }

  const updEl = document.getElementById('hm-updates');
  if (updEl) {
    // Patch in place so the console's flap instances, ET clock, live-cycle
    // state and histogram survive background refreshes.
    const patched = patchHeroInPlace(
      allFrameworks, titles, status, attention, articles, recent, totalSections, totalRead, projects.length, frameworkCount,
    );
    if (!patched) {
      updEl.outerHTML = tickerHeroHtml(allFrameworks, titles, status, attention, articles, recent, totalSections, totalRead, projects.length, frameworkCount);
      mountHomeHero();
    }
  }

  const box = document.getElementById('hm-titles');
  if (box) {
    const loaded = box.dataset.snapshotLoaded;
    box.outerHTML = titlesBandHtml(titles, allFrameworks, recent, projects, totalSections, totalRead, status, usage);
    const nextBox = document.getElementById('hm-titles');
    if (nextBox && loaded) nextBox.dataset.snapshotLoaded = loaded;
  }
}

async function hydrateHome(seq: number): Promise<void> {
  const titlesPromise = getJSON<{ ai_configured: boolean; titles: TitleSnapshotRow[] }>('/api/titles/snapshot').then(snap => {
    if (seq !== state.routeSeq) return;
    if (snap && Array.isArray(snap.titles)) {
      state.homeSnapshot = snap;
      patchHomeDynamicBands(snap.titles, cachedNewsStatus());
    }
  }).catch(() => {}).finally(() => {
    const el = document.getElementById('hm-titles');
    if (el && seq === state.routeSeq) el.dataset.snapshotLoaded = '1';
  });

  const newsPromise = Promise.all([
    getJSON<{ articles?: HomeNewsItem[]; total?: number }>('/api/news?limit=12'),
    getJSON<NewsStatusSnapshot>('/api/news/status'),
  ]).then(([data, status]) => {
    if (seq !== state.routeSeq) return;
    const totalArticles = Number(data?.total ?? data?.articles?.length ?? 0);
    const enrichedStatus = status
      ? { ...status, articles: status.articles || totalArticles }
      : null;
    if (enrichedStatus) {
      state.navNewsStatus = enrichedStatus;
      lsSetJSON(HOME_STATUS_CACHE, { t: Date.now(), data: enrichedStatus });
      updateRailBadge();
    }
    const freshArticles = Array.isArray(data?.articles) ? data!.articles! : [];
    if (freshArticles.length) {
      lsSetJSON(HOME_NEWS_CACHE, { t: Date.now(), data: { articles: freshArticles.slice(0, 30), total: data.total, offset: 0 } });
    }
    const box = document.getElementById('hm-news');
    if (box && (state.homeTab || 'overview') === 'overview') {
      box.innerHTML = newsSectionHtml(data, enrichedStatus);
    }
    const titles = state.homeSnapshot?.titles || installedFallbackList();
    patchHomeDynamicBands(titles, enrichedStatus, freshArticles);
    if (enrichedStatus?.syncing) watchHomeNewsSync(seq);
  }).catch(() => {
    if (seq !== state.routeSeq) return;
    const box = document.getElementById('hm-news');
    if (box) box.innerHTML = newsSectionHtml({ articles: [] }, null);
  }).finally(() => {
    const el = document.getElementById('hm-news');
    if (el && seq === state.routeSeq) el.dataset.newsLoaded = '1';
  });

  // Silently check eCFR catalog staleness (cached 60s; gracefully ignored if offline)
  const libPromise = ensureNavLibrary().then(() => {
    if (seq !== state.routeSeq) return;
    updateRailBadge();
    const titles = state.homeSnapshot?.titles || installedFallbackList();
    patchHomeDynamicBands(titles, cachedNewsStatus());
  }).catch(() => {});

  const constPromise = fetchConstitution().then(() => {
    if (seq !== state.routeSeq) return;
    const titles = state.homeSnapshot?.titles || installedFallbackList();
    patchHomeDynamicBands(titles, cachedNewsStatus());
  }).catch(() => {});

  await Promise.allSettled([titlesPromise, newsPromise, libPromise, constPromise]);
}

/** Framework families the app can actually open here, used by the Home folio and the Desk
 *  tab so both show one number. The Federal Register counts once the Newsroom feed has any
 *  status or cached filings, even before the search archive is built. */
function homeFrameworkFamilies(status: NewsStatusSnapshot | null): string[] {
  const fw = state.installedFrameworks;
  const cached = lsGetJSON<{ data?: { articles?: HomeNewsItem[] } } | null>(HOME_NEWS_CACHE);
  const frFeed = Boolean(fw.fr || status?.articles || status?.sources?.federal_register?.last_ok_at
    || cached?.data?.articles?.length);
  return [
    fw.constitution ? 'Const.' : '',
    (state.installedUscTitles || []).length || fw.usc ? 'U.S.C.' : '',
    state.installedTitles.length || fw.cfr ? 'CFR' : '',
    fw.plaw ? 'Pub. L.' : '',
    frFeed ? 'FR' : '',
    fw.agenda ? 'Agenda' : '',
  ].filter(Boolean);
}

function homeFolioRightHtml(status: NewsStatusSnapshot | null): string {
  const codes = homeFrameworkFamilies(status);
  return `<span>${escapeHtml(plural(codes.length, 'federal framework'))}</span>${HM_SEP}<span>${codes.length ? escapeHtml(codes.join(' / ')) : 'Nothing installed yet'}</span>`;
}

export function renderHomeScreen({ enter = true }: { enter?: boolean } = {}): void {
  state.currentSection = null;
  state.currentPart = null;
  clearTreeSelection();
  updateChatContext();
  document.title = 'Home — FRAMEWORK';
  setViewHead('');
  destroyHomeHero();

  const usage = loadUsage();
  const titles = installedFallbackList();
  const installed = new Set(titles.map(t => t.title));
  const recent = recentSectionsFor(usage, installed);
  const projects = loadProjects();
  const totalSections = titles.reduce((a, t) => a + Number(t.section_count || 0), 0);
  const totalRead = titles.reduce((a, t) => a + readCountForTitle(t.title, usage), 0);

  const cachedNews = lsGetJSON<{ data?: { articles?: HomeNewsItem[] } } | null>(HOME_NEWS_CACHE);
  const status = cachedNewsStatus();
  const allFrameworks = allSystemFrameworks(titles, titles, status);
  const attention = collectAttentionItems(titles, status);

  const sub = hmJoinSep([
    'Federal codes, statutes & daily rulemaking',
    totalRead ? `${fmt(totalRead)} ${totalRead === 1 ? 'section' : 'sections'} studied` : '',
    projects.length ? escapeHtml(plural(projects.length, 'active workspace')) : '',
  ]);

  const scrollTop = dom.main.scrollTop;
  const edText = state.metaInfo.edition ? `Edition ${escapeHtml(shortDate(state.metaInfo.edition))}` : 'Local Archive';
  const frameworkCount = homeFrameworkFamilies(status).length;
  dom.view.innerHTML = `
    <div class="hm pg">
      ${pageMastheadHtml({
        folioLeftHtml: `<span class="pg-folio-brand">FRAMEWORK</span>${HM_SEP}<span>${edText}</span>`,
        folioRightHtml: homeFolioRightHtml(status),
        title: 'Home',
        subHtml: sub,
        actionsHtml: `<button type="button" class="btn btn-sm" data-hm-act="new-workspace">${icon('plus')} New workspace</button>
            <a class="btn btn-sm" href="#/library">${icon('download')} Library</a>`,
      })}
      <div id="hm-tab-body" role="tabpanel" aria-label="Home desk">
        ${renderHomeTabBody(
          titles,
          allFrameworks,
          recent,
          projects,
          totalSections,
          totalRead,
          status,
          usage,
          attention,
          cachedNews?.data?.articles || [],
          Boolean(cachedNews && cachedNews.data),
          frameworkCount,
        )}
      </div>
    </div>`;

  mountHomeHero();
  if (enter) enterView();
  else dom.main.scrollTop = scrollTop;
  hydrateHome(state.routeSeq);
}

function watchHomeNewsSync(seq: number): void {
  const token = ++state.homeSyncToken;
  const started = Date.now();
  const tick = async () => {
    if (seq !== state.routeSeq || token !== state.homeSyncToken || Date.now() - started > 60000) return;
    let status: NewsStatusSnapshot;
    try { status = await getJSON<NewsStatusSnapshot>('/api/news/status'); } catch { return; }
    if (seq !== state.routeSeq || token !== state.homeSyncToken) return;
    if (status.syncing) {
      setTimeout(tick, 2000);
      return;
    }
    let data: { articles?: HomeNewsItem[]; total?: number } = { articles: [] };
    try { data = await getJSON<{ articles?: HomeNewsItem[]; total?: number }>('/api/news?limit=12'); } catch { /* ignore */ }
    if (seq !== state.routeSeq || token !== state.homeSyncToken) return;
    const totalArticles = Number(data?.total ?? data?.articles?.length ?? 0);
    const enrichedStatus: NewsStatusSnapshot = { ...status, articles: status.articles || totalArticles };
    state.navNewsStatus = enrichedStatus;
    lsSetJSON(HOME_STATUS_CACHE, { t: Date.now(), data: enrichedStatus });
    const freshArticles = Array.isArray(data?.articles) ? data.articles : [];
    if (freshArticles.length) {
      lsSetJSON(HOME_NEWS_CACHE, { t: Date.now(), data: { articles: freshArticles.slice(0, 30), total: data.total, offset: 0 } });
    }
    updateRailBadge();
    const box = document.getElementById('hm-news');
    if (box && (state.homeTab || 'overview') === 'overview') {
      box.innerHTML = newsSectionHtml(data, enrichedStatus);
    }
    const titles = state.homeSnapshot?.titles || installedFallbackList();
    patchHomeDynamicBands(titles, enrichedStatus, freshArticles);
    const errReason = Object.values(enrichedStatus.sources || {}).find(s => s && s.enabled && s.last_error)?.last_error;
    if (errReason) showToast(errReason, 5000);
    else showToast('Federal Register updated');
  };
  setTimeout(tick, 2000);
}

async function syncFrOnHome(force: boolean): Promise<boolean> {
  const seq = state.routeSeq;
  const prev = cachedNewsStatus();
  const optimistic: NewsStatusSnapshot = {
    sync_enabled: prev?.sync_enabled ?? true,
    syncing: true,
    dol_configured: prev?.dol_configured ?? false,
    articles: prev?.articles,
    sources: prev?.sources || {},
  };
  state.navNewsStatus = optimistic;
  patchHomeDynamicBands(state.homeSnapshot?.titles || installedFallbackList(), optimistic);
  const pillSlot = document.getElementById('hm-news-pill');
  if (pillSlot) pillSlot.innerHTML = newsStatusPillHtml(optimistic);

  try {
    const res = await getJSON<{ queued?: unknown[] }>('/api/news/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ force }),
    });
    if (res && Array.isArray(res.queued) && res.queued.length === 0) {
      await hydrateHome(seq);
      return false;
    }
    watchHomeNewsSync(seq);
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Sync failed';
    if (/already running/i.test(msg)) {
      watchHomeNewsSync(seq);
      return true;
    }
    state.navNewsStatus = prev;
    patchHomeDynamicBands(state.homeSnapshot?.titles || installedFallbackList(), prev);
    throw err;
  }
}

export function refreshHomeIfActive(): void {
  if (routeTarget() === 'overview' && dom.view.querySelector('.hm')) {
    renderHomeScreen({ enter: false });
  }
}

function activateHomeTab(nextTab: HomeTab, focusTab = false): void {
  if (!HOME_TAB_ORDER.includes(nextTab)) return;
  if (nextTab !== state.homeTab) {
    state.homeTab = nextTab;
    const titles = state.homeSnapshot?.titles || installedFallbackList();
    patchHomeDynamicBands(titles, cachedNewsStatus(), cachedNewsArticles(), true);
  }
  if (focusTab) {
    document.getElementById(`hm-tab-${nextTab}`)?.focus();
  }
}

onView('keydown', (ev) => {
  const e = ev as KeyboardEvent;
  const tkTabBtn = (e.target as Element | null)?.closest<HTMLElement>('.hm-ticker-hero [data-hm-tk-tab]');
  if (tkTabBtn) {
    if (e.key === 'Escape' && state.homeTickerTab !== 'overview') {
      e.preventDefault();
      state.homeTickerTab = 'overview';
      syncTickerTabState('overview');
      return;
    }
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      stepTickerTab(e.key);
      return;
    }
  }
  // `[` / `]` step the numbered index tabs from anywhere on Home that isn't typing.
  if ((e.key === '[' || e.key === ']') && state.homeTab === 'overview' && document.getElementById('hm-updates')) {
    const el = e.target as Element | null;
    if (!el?.closest('input, textarea, select, [contenteditable="true"]')) {
      e.preventDefault();
      stepTickerTab(e.key);
      return;
    }
  }

  const tabBtn = (e.target as Element | null)?.closest<HTMLElement>('#hm-tabs [data-hm-tab]');
  if (!tabBtn) return;
  const cur = (tabBtn.dataset.hmTab || 'overview') as HomeTab;
  const idx = HOME_TAB_ORDER.indexOf(cur);
  if (idx < 0) return;

  let nextIdx = -1;
  if (e.key === 'ArrowRight') nextIdx = (idx + 1) % HOME_TAB_ORDER.length;
  else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + HOME_TAB_ORDER.length) % HOME_TAB_ORDER.length;
  else if (e.key === 'Home') nextIdx = 0;
  else if (e.key === 'End') nextIdx = HOME_TAB_ORDER.length - 1;

  if (nextIdx >= 0) {
    e.preventDefault();
    activateHomeTab(HOME_TAB_ORDER[nextIdx]!, true);
  }
});

onView('click', async (e) => {
  if (!dom.view.querySelector('.hm')) return;
  const t = e.target as Element | null;

  const tkTabBtn = t?.closest<HTMLElement>('[data-hm-tk-tab]');
  if (tkTabBtn) {
    const clickedTab = (tkTabBtn.dataset.hmTkTab || 'overview') as TickerTabId;
    const nextTab: TickerTabId = state.homeTickerTab === clickedTab && clickedTab !== 'overview' ? 'overview' : clickedTab;
    state.homeTickerTab = nextTab;
    syncTickerTabState(nextTab);
    return;
  }

  const tabBtn = t?.closest<HTMLElement>('[data-hm-tab]');
  if (tabBtn) {
    const nextTab = (tabBtn.dataset.hmTab || 'overview') as HomeTab;
    activateHomeTab(nextTab, false);
    return;
  }

  const frCatBtn = t?.closest<HTMLElement>('[data-hm-fr-cat]');
  if (frCatBtn) {
    const nextCat = (frCatBtn.dataset.hmFrCat || 'all') as HomeFrCat;
    state.homeFrCat = state.homeFrCat === nextCat && nextCat !== 'all' ? 'all' : nextCat;
    const titles = state.homeSnapshot?.titles || installedFallbackList();
    patchHomeDynamicBands(titles, cachedNewsStatus(), cachedNewsArticles(), true);
    return;
  }

  const tierBtn = t?.closest<HTMLElement>('[data-hm-tier]');
  if (tierBtn) {
    const nextTier = (tierBtn.dataset.hmTier || 'all') as 'all' | AuthorityTier;
    state.homeTierFilter = state.homeTierFilter === nextTier && nextTier !== 'all' ? 'all' : nextTier;
    const titles = state.homeSnapshot?.titles || installedFallbackList();
    patchHomeDynamicBands(titles, cachedNewsStatus());
    return;
  }

  const deskBtn = t?.closest<HTMLElement>('[data-desk]');
  if (deskBtn) {
    setActiveDesk(deskBtn.dataset.desk || 'all');
    const titles = state.homeSnapshot?.titles || installedFallbackList();
    patchHomeDynamicBands(titles, cachedNewsStatus());
    return;
  }

  const actEl = t?.closest<HTMLElement>('[data-hm-act]');
  if (!actEl) return;
  const act = actEl.dataset.hmAct;

  if (act === 'new-workspace') {
    startNewWorkspace();
  } else if (act === 'toggle-history') {
    state.homeHistoryExpanded = !state.homeHistoryExpanded;
    renderHomeScreen({ enter: false });
  } else if (act === 'resume-split') {
    const titleNum = Number(actEl.dataset.title) || state.currentTitle;
    const secId = actEl.dataset.section || '';
    const unit = actEl.dataset.unit || null;
    if (secId) {
      emit('split:open', { title: titleNum, sectionId: secId, unit, pushHistory: true });
    }
  } else if (act === 'restore-tabgroup') {
    const projId = actEl.dataset.projId;
    const groupId = actEl.dataset.groupId;
    const proj = loadProjects().find(p => p.id === projId);
    const grp = proj?.tab_groups?.find(g => g.id === groupId);
    if (grp) restoreTabGroup(grp);
  } else if (act === 'open-contents') {
    const titleNum = Number(actEl.dataset.title);
    if (titleNum && titleNum !== state.currentTitle) await switchTitle(titleNum);
    window.location.hash = `#/title/${titleNum || state.currentTitle}/`;
  } else if (act === 'download-title') {
    const titleNum = Number(actEl.dataset.title);
    if (!titleNum) return;
    (actEl as HTMLButtonElement).disabled = true;
    try {
      const job = await getJSON<TransferJob>('/api/library/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: titleNum, kind: 'section' }),
      });
      const snap = await getJSON<import('../../state').JobsSnapshot>('/api/library/jobs');
      setJobs(snap);
      pollJobsIfActive();
      showToast(job?.label ? `Queued download for ${job.label}` : `Queued download for Title ${titleNum}`);
      refreshHomeIfActive();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Download failed', 5000);
      (actEl as HTMLButtonElement).disabled = false;
    }
  } else if (act === 'update-title') {
    const titleNum = Number(actEl.dataset.title);
    if (!titleNum) return;
    (actEl as HTMLButtonElement).disabled = true;
    try {
      const job = await getJSON<TransferJob>(`/api/library/${titleNum}/update`, { method: 'POST' });
      const snap = await getJSON<import('../../state').JobsSnapshot>('/api/library/jobs');
      setJobs(snap);
      pollJobsIfActive();
      showToast(job?.label ? `Queued update for ${job.label}` : `Queued update for Title ${titleNum}`);
      refreshHomeIfActive();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Update failed', 5000);
      (actEl as HTMLButtonElement).disabled = false;
    }
  } else if (act === 'update-all' || act === 'update-all-attention') {
    (actEl as HTMLButtonElement).disabled = true;
    try {
      const titles = state.homeSnapshot?.titles || installedFallbackList();
      const attention = collectAttentionItems(titles, cachedNewsStatus());
      const rebuilds = attention.filter(a => a.id.startsWith('cfr-rebuild-') && a.titleNum).map(a => a.titleNum as number);
      const hasFr = attention.some(a => a.tier === 'fr');
      const hasStaleCfr = attention.some(a => a.tier === 'cfr' && !a.id.startsWith('cfr-rebuild-'));
      for (const titleNum of rebuilds) {
        await getJSON<TransferJob>('/api/library/download', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: titleNum, kind: 'section' }),
        });
      }
      if (hasStaleCfr || act === 'update-all') {
        await queueBatch('/api/library/update-all', null, 'Every installed title is already current');
      }
      if (hasFr && act === 'update-all-attention') {
        await syncFrOnHome(true);
      }
      refreshHomeIfActive();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Update failed', 5000);
      (actEl as HTMLButtonElement).disabled = false;
    }
  } else if (act === 'check-updates') {
    const btn = actEl as HTMLButtonElement;
    const prevHtml = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = 'Checking…';
    try {
      const [, newsStatus] = await Promise.all([
        ensureNavLibrary(true),
        getJSON<NewsStatusSnapshot>('/api/news/status').catch(() => cachedNewsStatus()),
      ]);
      if (newsStatus) {
        state.navNewsStatus = newsStatus;
        lsSetJSON(HOME_STATUS_CACHE, { t: Date.now(), data: newsStatus });
      }
      updateRailBadge();
      const titles = state.homeSnapshot?.titles || installedFallbackList();
      patchHomeDynamicBands(titles, newsStatus || cachedNewsStatus());
      const attention = collectAttentionItems(titles, newsStatus || cachedNewsStatus());
      if (newsStatus?.sync_enabled && !newsStatus.syncing && frAttentionReason(newsStatus)) {
        await syncFrOnHome(false).catch(() => false);
      }
      showToast(attention.length ? `${plural(attention.length, 'update')} available` : 'All frameworks are up to date');
    } catch {
      showToast('Couldn’t reach update services right now', 4000);
    } finally {
      if (btn.isConnected) {
        btn.disabled = false;
        btn.innerHTML = prevHtml;
      }
    }
  } else if (act === 'sync-fr') {
    (actEl as HTMLButtonElement).disabled = true;
    try {
      const started = await syncFrOnHome(true);
      showToast(started ? 'Syncing Federal Register…' : 'Federal Register is already up to date');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Sync failed', 4000);
      if ((actEl as HTMLButtonElement).isConnected) (actEl as HTMLButtonElement).disabled = false;
    }
  }
});

on('projects:changed', ({ quiet }) => { if (!quiet) refreshHomeIfActive(); });
on('env:saved', () => refreshHomeIfActive());
on('calendar:summary', () => {
  if (routeTarget() !== 'overview' || !dom.view.querySelector('.hm')) return;
  const html = deadlinesCardHtml();
  const slot = document.getElementById('hm-deadlines');
  if (slot) {
    if (html) slot.outerHTML = html;
    else slot.remove();
  } else if (html) {
    document.getElementById('hm-news')?.insertAdjacentHTML('beforebegin', html);
  }
});
on('jobs:updated', () => {
  if (routeTarget() === 'overview' && dom.view.querySelector('.hm')) {
    const existing = dom.view.querySelector('.hm-transfer');
    const html = activeTransfersHtml();
    const key = `${state.jobs.current?.id || ''}|${state.jobs.current?.phase || ''}|${state.jobs.queued.length}`;
    const box = dom.view.querySelector('.hm');
    const prevKey = box?.getAttribute('data-jobs-key') || '';
    if (Boolean(existing) !== Boolean(html) || key !== prevKey) {
      refreshHomeIfActive();
      dom.view.querySelector('.hm')?.setAttribute('data-jobs-key', key);
    }
  }
});
on('jobs:finished', () => { refreshHomeIfActive(); });