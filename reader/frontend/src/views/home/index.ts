import { type NewsStatusSnapshot, state, type TitleSnapshotRow, type TransferJob } from '../../state';
import { getJSON, resolveCitation } from '../../api/client';
import { pollJobsIfActive, queueBatch, setJobs } from '../../api/jobs';
import { emit, on } from '../../core/events';
import { onView } from '../../core/view_dispatch';
import { newsStatusPillHtml } from '../../core/news_format';
import { loadProjects, type WorkspaceRecord } from '../../core/projects_store';
import { launchChatPrompt, updateChatContext } from '../../components/chat';
import { restoreTabGroup } from '../../components/reader_tabs';
import { looksLikeCitation } from '../../core/search_frameworks';
import { clearTreeSelection, plural, switchTitle } from '../../components/sidebar';
import { setViewHead } from '../../components/view_head';
import { enterView, lsGetJSON, lsSetJSON, showToast } from '../../dom';
import { routeTarget, updateRailBadge } from '../../nav';
import { ensureNavLibrary } from '../../panels/library_panel';
import { dom } from '../../state_init';
import { loadUsage, type UsageStore } from '../../usage';
import { startNewWorkspace } from '../../views/projects';
import { fetchConstitution } from '../../core/constitution';
import {
  heroPlaceholderFor, heroQuickChipsHtml, homeHeroHtml,
  type HomeNewsItem, type UpdateAttentionItem,
} from '../../components/home_hero';
import {
  HOME_NEWS_CACHE, HOME_STATUS_CACHE, installedFallbackList,
  cachedNewsStatus, frAttentionReason, collectAttentionItems,
  activeTransfersHtml, cachedNewsArticles, newsSkeletonHtml, newsSectionHtml, updatesBannerHtml,
} from './shared';
import { yourDeskPanelHtml, deadlinesCardHtml, frameworksShelfHtml } from './overview';

function renderHomeBody(
  titles: TitleSnapshotRow[],
  projects: WorkspaceRecord[],
  totalSections: number,
  status: NewsStatusSnapshot | null,
  usage: UsageStore,
  attention: UpdateAttentionItem[],
  articles: HomeNewsItem[],
  hasCachedNews: boolean,
  frameworkCount: number,
): string {
  return `
    ${activeTransfersHtml()}
    <div class="hm-stage">
      ${homeHeroHtml({ titles, attention, totalSections, frameworkCount, status })}
      ${frameworksShelfHtml(titles, status, usage)}
    </div>
    ${attention.length ? updatesBannerHtml(attention, titles) : ''}
    <div class="hm-top">
      ${yourDeskPanelHtml(titles, usage, projects)}
      <section class="hm-panel-well hm-moving-well" aria-label="What’s moving">
        <div class="hm-well-head">
          <h2 class="hm-panel-title">What’s moving</h2>
          <div class="hm-panel-acts">
            <a class="hm-inline-link" href="#/calendar">Calendar</a>
            <a class="hm-inline-link" href="#/news">Newsroom</a>
          </div>
        </div>
        <div id="hm-deadlines-slot">${deadlinesCardHtml()}</div>
        <section class="hm-news" id="hm-news" aria-label="From the Federal Register">
          ${hasCachedNews ? newsSectionHtml({ articles }, status) : newsSkeletonHtml()}
        </section>
      </section>
    </div>`;
}

function updateHeroInputHints(): void {
  const input = document.getElementById('hm-hero-input') as HTMLInputElement | null;
  const form = document.getElementById('hm-desk-form');
  const hint = document.getElementById('hm-cite-hint');
  const submitSpan = document.querySelector('#hm-hero-submit span');
  const mode = state.homeHeroMode || 'search';
  const q = input?.value ?? state.homeHeroQuery;
  state.homeHeroQuery = q;
  const isCite = mode === 'search' && Boolean(q.trim()) && looksLikeCitation(q);
  if (form) form.dataset.mode = mode;
  if (hint) hint.hidden = !isCite;
  if (submitSpan) submitSpan.textContent = mode === 'ask' ? 'Ask' : (isCite ? 'Open' : 'Search');
}

function patchHomeDynamicBands(
  titles: TitleSnapshotRow[],
  status: NewsStatusSnapshot | null,
  articles: HomeNewsItem[] = cachedNewsArticles(),
): void {
  const usage = loadUsage();
  const projects = loadProjects();
  const totalSections = titles.reduce((a, t) => a + Number(t.section_count || 0), 0);
  const attention = collectAttentionItems(titles, status);
  const frameworkCount = homeFrameworkFamilies(status).length;

  const typingInHero = document.activeElement?.id === 'hm-hero-input';
  const tabBody = document.getElementById('hm-tab-body');
  if (!tabBody) return;

  if (!typingInHero && !document.getElementById('hm-hero')) {
    tabBody.innerHTML = renderHomeBody(
      titles, projects, totalSections, status, usage, attention, articles, true, frameworkCount,
    );
    return;
  }

  // Patch sections in place so typing focus in the hero input is never disturbed.
  const chipsEl = document.getElementById('hm-hero-chips');
  if (chipsEl && !typingInHero) {
    chipsEl.hidden = state.homeHeroMode !== 'ask';
    chipsEl.innerHTML = heroQuickChipsHtml(titles);
  }

  const updBanner = document.querySelector('#hm-tab-body > .hm-updates.is-attention');
  if (attention.length) {
    const html = updatesBannerHtml(attention, titles);
    if (updBanner) updBanner.outerHTML = html;
    else document.querySelector('.hm-stage')?.insertAdjacentHTML('afterend', html);
  } else if (updBanner) {
    updBanner.remove();
  }

  const shelfEl = document.getElementById('hm-titles');
  if (shelfEl) {
    const loaded = shelfEl.dataset.snapshotLoaded;
    shelfEl.outerHTML = frameworksShelfHtml(titles, status, usage);
    const nextShelf = document.getElementById('hm-titles');
    if (nextShelf && loaded) nextShelf.dataset.snapshotLoaded = loaded;
  }

  const deskEl = document.querySelector('.hm-desk-well');
  if (deskEl && !deskEl.contains(document.activeElement)) {
    deskEl.outerHTML = yourDeskPanelHtml(titles, usage, projects);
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
    if (box) {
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

export function renderHomeScreen({ enter = true }: { enter?: boolean } = {}): void {
  state.currentSection = null;
  state.currentPart = null;
  clearTreeSelection();
  updateChatContext();
  document.title = 'Home — FRAMEWORK';
  setViewHead('');

  const usage = loadUsage();
  const titles = installedFallbackList();
  const projects = loadProjects();
  const totalSections = titles.reduce((a, t) => a + Number(t.section_count || 0), 0);

  const cachedNews = lsGetJSON<{ data?: { articles?: HomeNewsItem[] } } | null>(HOME_NEWS_CACHE);
  const status = cachedNewsStatus();
  const attention = collectAttentionItems(titles, status);

  const scrollTop = dom.main.scrollTop;
  const frameworkCount = homeFrameworkFamilies(status).length;
  dom.view.innerHTML = `
    <div class="hm pg">
      <div id="hm-tab-body" aria-label="Home desk">
        ${renderHomeBody(
          titles,
          projects,
          totalSections,
          status,
          usage,
          attention,
          cachedNews?.data?.articles || [],
          Boolean(cachedNews && cachedNews.data),
          frameworkCount,
        )}
      </div>
    </div>`;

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
    if (box) box.innerHTML = newsSectionHtml(data, enrichedStatus);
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

onView('input', (e) => {
  const target = e.target as HTMLInputElement | null;
  if (target?.id === 'hm-hero-input') {
    updateHeroInputHints();
  }
});

onView('submit', (e) => {
  const form = (e.target as Element | null)?.closest<HTMLFormElement>('#hm-desk-form');
  if (!form) return;
  e.preventDefault();
  const input = document.getElementById('hm-hero-input') as HTMLInputElement | null;
  const q = (input?.value || '').trim();
  if (!q) {
    input?.focus();
    return;
  }
  state.homeHeroQuery = q;
  if (state.homeHeroMode === 'ask') {
    launchChatPrompt(q, { submit: true });
    return;
  }
  if (looksLikeCitation(q)) {
    void resolveCitation(q, state.currentTitle).then(res => {
      if (res?.outcome === 'resolved' && res.route) window.location.hash = res.route;
      else window.location.hash = `#/search?q=${encodeURIComponent(q)}`;
    }).catch(() => {
      window.location.hash = `#/search?q=${encodeURIComponent(q)}`;
    });
    return;
  }
  window.location.hash = `#/search?q=${encodeURIComponent(q)}`;
});

onView('click', async (e) => {
  if (!dom.view.querySelector('.hm')) return;
  const t = e.target as Element | null;

  const modeBtn = t?.closest<HTMLElement>('[data-hm-mode]');
  if (modeBtn) {
    const nextMode = modeBtn.dataset.hmMode === 'ask' ? 'ask' : 'search';
    if (nextMode !== state.homeHeroMode) {
      state.homeHeroMode = nextMode;
      const titles = state.homeSnapshot?.titles || installedFallbackList();
      document.querySelectorAll<HTMLElement>('[data-hm-mode]').forEach(btn => {
        const active = btn.dataset.hmMode === nextMode;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', String(active));
      });
      const input = document.getElementById('hm-hero-input') as HTMLInputElement | null;
      if (input) {
        input.placeholder = heroPlaceholderFor(nextMode);
        input.setAttribute('aria-label', nextMode === 'ask' ? 'Ask the assistant a question' : 'Search or enter a citation');
        input.spellcheck = nextMode === 'ask';
      }
      const iconSlot = document.getElementById('hm-desk-icon');
      if (iconSlot) {
        iconSlot.innerHTML = nextMode === 'ask'
          ? '<svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.25 9.35 6.65 13.75 8 9.35 9.35 8 13.75 6.65 9.35 2.25 8 6.65 6.65Z"/></svg>'
          : '<svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.25"/><path d="m10.2 10.2 3.3 3.3"/></svg>';
      }
      const chipsEl = document.getElementById('hm-hero-chips');
      if (chipsEl) {
        chipsEl.hidden = nextMode !== 'ask';
        chipsEl.innerHTML = heroQuickChipsHtml(titles);
      }
      updateHeroInputHints();
      input?.focus();
    }
    return;
  }

  const promptBtn = t?.closest<HTMLElement>('[data-hm-prompt]');
  if (promptBtn) {
    const prompt = promptBtn.dataset.hmPrompt || '';
    if (prompt) launchChatPrompt(prompt, { submit: true });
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
  const slot = document.getElementById('hm-deadlines-slot');
  if (slot) slot.innerHTML = deadlinesCardHtml();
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
