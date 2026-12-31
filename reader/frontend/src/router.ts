import { CorpusSummary, state } from './state';
import { emit, on } from './core/events';
import { renderResolverPage } from './components/cfr_resolver';
import { findSystemFramework, parseCorpusPath, syncCorporaState } from './components/corpora';
import { clearTreeSelection, switchTitle } from './components/sidebar';
import { renderCorpusStaging, renderNotFound } from './components/title_switcher';
import { hideMainTabs } from './components/reader_tabs';
import { renderMainNewTab } from './components/new_tab_view';
import { setViewHead } from './components/view_head';
import { applyNav, renderCorpusDrawer, syncNavToRoute } from './nav';
import { renderDataSourcesPage, renderIntegrityPage, renderSettingsDownloadsPage, renderSettingsKeysPage, renderSettingsPage, renderSettingsUsagePage } from './panels/settings_panel';
import { isHostedAdmin } from './core/hosted';
import { dom } from './state_init';
import { renderCalendar } from './views/calendar';
import { renderAuthPage, renderHostedAccount, renderHostedAdmin } from './views/hosted';
import { renderLegalPage } from './views/legal';
import { renderHome } from './views/core';
import { renderHomeScreen } from './views/home';
import { renderChatHome } from './views/chat_home';
import { renderFeed } from './views/feed';
import { loadHelp } from './views/help';
import { loadLibrary, loadPlawTab } from './views/library';
import { loadInspection, loadNews } from './views/news';
import { loadFrDocument } from './views/news_fr';
import { loadAgendaRule, loadAgendaTab } from './views/news_agenda';
import { renderProjects } from './views/projects';
import { loadSection } from './views/reader';
import { loadPart, loadPartFull } from './views/reader_part';
import { loadUscRoute } from './views/reader_usc';
import { loadConstitutionRoute } from './views/reader_constitution';
import { loadLawRoute } from './views/reader_plaw';
import { loadCfrFrameworkLanding, loadPlawFrameworkLanding, loadUscFrameworkLanding } from './views/framework_landings';
import { loadSearchPage } from './views/search';
import { renderWelcome } from './views/welcome';
import { otherFrameworkInstalled } from './core/search_frameworks';

// --- Router ---
export function parseHash(): { path: string; params: URLSearchParams } {
  const hash = window.location.hash || '#/';
  const [pathPart, queryPart] = hash.slice(1).split('?');
  const params = new URLSearchParams(queryPart || '');
  return { path: pathPart || '/', params };
}

export async function handleRoute(): Promise<void> {
  const { path, params } = parseHash();
  state.activeRoute = path;
  state.currentEmptyMainTab = false;
  const seq = ++state.routeSeq;
  if (state.routeAbort) { try { state.routeAbort.abort(); } catch { /* ignore */ } }
  state.routeAbort = typeof AbortController !== 'undefined' ? new AbortController() : null;

  syncNavToRoute(path);

  // Hosted multi-subscriber mode: authenticated + entitled accounts use the app as usual;
  // signed-out visitors get the sign-in screens, and an authenticated account that still
  // needs email verification or a subscription only reaches its account / billing page.
  const hostedSession = state.hostedSession;
  if (hostedSession?.hosted) {
    const authPath = /^\/(login|signup|forgot|reset|verify|terms|privacy)\/?$/.test(path);
    const root = document.documentElement;
    const legalKind = path === '/terms' ? 'terms' : path === '/privacy' ? 'privacy' : null;
    if (!hostedSession.authenticated) {
      root.classList.add('hosted-auth');
      if (legalKind) {
        void renderLegalPage(legalKind);
      } else if (!authPath) {
        history.replaceState(null, '', '#/login');
        renderAuthPage('/login', params);
      } else {
        renderAuthPage(path, params);
      }
      applyNav();
      return;
    }
    if (authPath) {
      // Clicking a verification or reset link while already signed in must still show that
      // page (signup auto-signs-in, so the verify link arrives with a session cookie); the
      // legal pages stay reachable for signed-in accounts too.
      if (legalKind) {
        void renderLegalPage(legalKind);
        applyNav();
        return;
      }
      if (/^\/(verify|reset)\/?$/.test(path)) {
        renderAuthPage(path, params);
        applyNav();
        return;
      }
      history.replaceState(null, '', '#/');
      await handleRoute();
      return;
    }
    if (!hostedSession.entitlement?.entitled) {
      root.classList.add('hosted-auth');
      const onAccount = path === '/account' || path === '/account/';
      if (legalKind) {
        void renderLegalPage(legalKind);
        applyNav();
        return;
      }
      if (!onAccount) {
        history.replaceState(null, '', '#/account');
        state.activeRoute = '/account';
      }
      await renderHostedAccount(onAccount ? params : new URLSearchParams());
      applyNav();
      return;
    }
    root.classList.remove('hosted-auth');
    if (legalKind) {
      void renderLegalPage(legalKind);
      applyNav();
      return;
    }
    if (path === '/account' || path === '/account/') {
      await renderHostedAccount(params);
      applyNav();
      return;
    }
    if (path === '/admin' || path === '/admin/') {
      if (isHostedAdmin()) await renderHostedAdmin();
      else {
        hideMainTabs();
        setViewHead('');
        renderNotFound();
      }
      applyNav();
      return;
    }
    // Role-aware landing: administrators land on the subscriber console, subscribers on the
    // chat-first home. `#/chat` itself is reachable by both.
    if (path === '/' || path === '') {
      history.replaceState(null, '', isHostedAdmin() ? '#/admin' : '#/chat');
      await handleRoute();
      return;
    }
    if (path === '/chat' || path === '/chat/') {
      hideMainTabs();
      await renderChatHome();
      applyNav();
      return;
    }
    if (path === '/feed' || path === '/feed/') {
      hideMainTabs();
      await renderFeed();
      applyNav();
      return;
    }
    if (!isHostedAdmin() && /^\/settings\/(sources|downloads|integrity)\/?$/.test(path)) {
      history.replaceState(null, '', '#/settings');
      state.activeRoute = '/settings';
      emit('route:changed', { path: '/settings' });
      renderSettingsPage({ enter: true });
      applyNav();
      return;
    }
  }

  // No CFR title: cross-framework pages always open. With another framework installed, Home
  // and search do too, and only the CFR reader routes show the profile picker; with nothing
  // installed at all, Home is the picker.
  const crossFramework = /^\/(calendar|library|news|projects|settings|help|corpus|usc|constitution|law|cfr|chat|feed|tab)(\/|$)/.test(path)
    || (otherFrameworkInstalled(state.installedFrameworks) && /^\/(search(\/|$)|$)/.test(path));
  if (state.noTitles && !crossFramework) {
    emit('route:changed', { path });
    await renderWelcome();
    return;
  }

  if (/^\/tab\/new\/?$/.test(path)) {
    clearTreeSelection();
    setViewHead('');
    state.currentSection = null;
    state.currentPart = null;
    state.currentUscTitle = null;
    state.currentUscNode = null;
    state.currentUscSection = null;
    state.currentConstUnit = null;
    state.currentPlaw = null;
    state.activeCorpus = null;
    state.currentEmptyMainTab = true;
    renderMainNewTab();
    applyNav();
    emit('route:changed', { path });
    return;
  }

  if (/^\/usc\/?$/.test(path)) {
    hideMainTabs();
    clearTreeSelection();
    setViewHead('');
    state.currentUscTitle = null;
    state.currentUscNode = null;
    state.currentUscSection = null;
    state.activeCorpus = null;
    await loadUscFrameworkLanding();
    applyNav();
    emit('route:changed', { path });
    return;
  }

  if (/^\/law\/?$/.test(path)) {
    hideMainTabs();
    clearTreeSelection();
    setViewHead('');
    state.activeCorpus = null;
    await loadPlawFrameworkLanding();
    applyNav();
    emit('route:changed', { path });
    return;
  }

  if (/^\/cfr\/?$/.test(path)) {
    hideMainTabs();
    clearTreeSelection();
    setViewHead('');
    state.activeCorpus = null;
    await loadCfrFrameworkLanding();
    applyNav();
    emit('route:changed', { path });
    return;
  }

  const uscMatch = /^\/usc\/(\d+)(?:\/(.*))?$/.exec(path);
  if (uscMatch) {
    hideMainTabs();
    clearTreeSelection();
    state.currentConstUnit = null;
    state.currentPlaw = null;
    state.currentSection = null;
    state.currentPart = null;
    const uscTitle = parseInt(uscMatch[1]!, 10);
    const rest = (uscMatch[2] || '').replace(/^\/+/, '');
    const decodeUsc = (s: string): string => { try { return decodeURIComponent(s); } catch { return s; } };
    if (rest.startsWith('section/')) {
      const [rawId, rawView] = rest.slice('section/'.length).split('/');
      await loadUscRoute(uscTitle, { sectionId: decodeUsc(rawId!), view: rawView ? decodeUsc(rawView) : null, para: params.get('p') });
    } else if (rest.startsWith('node/')) {
      const nodeId = decodeUsc(rest.slice('node/'.length));
      await loadUscRoute(uscTitle, { nodeId });
    } else {
      await loadUscRoute(uscTitle);
    }
    applyNav();
    emit('route:changed', { path });
    return;
  }
  state.currentUscTitle = null;
  state.currentUscNode = null;
  state.currentUscSection = null;

  const constMatch = /^\/constitution(?:\/([^/]*))?\/?$/.exec(path);
  if (constMatch) {
    hideMainTabs();
    clearTreeSelection();
    state.currentPlaw = null;
    state.currentSection = null;
    state.currentPart = null;
    let unitId: string | null;
    try { unitId = constMatch[1] ? decodeURIComponent(constMatch[1]) : null; } catch { unitId = constMatch[1] || null; }
    await loadConstitutionRoute(unitId, params.get('cl'));
    applyNav();
    emit('route:changed', { path });
    return;
  }
  state.currentConstUnit = null;

  const lawMatch = /^\/law\/([^/]+)(?:\/([^/]+))?\/?$/.exec(path);
  if (lawMatch) {
    hideMainTabs();
    clearTreeSelection();
    state.currentSection = null;
    state.currentPart = null;
    const dec = (s: string): string => { try { return decodeURIComponent(s); } catch { return s; } };
    await loadLawRoute(dec(lawMatch[1]!), lawMatch[2] ? dec(lawMatch[2]) : null);
    applyNav();
    emit('route:changed', { path });
    return;
  }
  state.currentPlaw = null;

  let checkPath = path;
  let titleMatch: RegExpMatchArray | [string, string, string] | null = path.match(/^\/title\/(\d+)(\/.*)?$/);
  const corpusMatch = !titleMatch ? parseCorpusPath(path) : null;
  if (corpusMatch) {
    syncCorporaState();
    const isCfr = corpusMatch.tier === 'federal-reg' || corpusMatch.tier === 'cfr';
    const cfrTitleNum = isCfr ? parseInt(corpusMatch.code, 10) : NaN;
    if (isCfr && Number.isFinite(cfrTitleNum)) {
      titleMatch = [path, String(cfrTitleNum), corpusMatch.subPath];
      // `/corpus/cfr/29/...` is a CFR reader route: reconcile the nav to the canonical
      // `/title/29/...` shape so the reader drawer (not the corpus panel) is active.
      syncNavToRoute(`/title/${cfrTitleNum}${corpusMatch.subPath || '/'}`);
    } else if (corpusMatch.tier === 'state' || corpusMatch.tier === 'county') {
      state.activeCorpus = null;
      emit('route:changed', { path });
      renderNotFound();
      return;
    } else {
      const matchedCorpus = findSystemFramework(corpusMatch.tier, corpusMatch.jurisdiction, corpusMatch.code)
        || state.corpora.find(c =>
          c.tier === corpusMatch.tier
          && c.jurisdiction.toLowerCase() === corpusMatch.jurisdiction.toLowerCase()
          && String(c.code).toLowerCase() === String(corpusMatch.code).toLowerCase(),
        );
      clearTreeSelection();
      setViewHead('');
      const fallbackCorpus: CorpusSummary = matchedCorpus || {
        corpus_id: `${corpusMatch.jurisdiction}:${corpusMatch.tier}:${corpusMatch.code}`,
        tier: corpusMatch.tier as CorpusSummary['tier'],
        jurisdiction: corpusMatch.jurisdiction,
        jurisdiction_label: 'Federal',
        code: corpusMatch.code,
        name: corpusMatch.code,
        desk: 'all',
        agencies: [],
        installed: false,
      };
      state.activeCorpus = fallbackCorpus;
      renderCorpusDrawer(fallbackCorpus);
      applyNav();
      emit('route:changed', { path });
      renderCorpusStaging(fallbackCorpus);
      return;
    }
  }
  state.activeCorpus = null;
  emit('route:changed', { path });
  if (titleMatch) {
    const targetTitle = parseInt(titleMatch[1], 10);
    const subPath = titleMatch[2] || '/';
    const installed = state.installedTitles.some(t => t.title === targetTitle);
    if (!installed && targetTitle >= 1 && targetTitle <= 50) {
      let section: string | null = null;
      let part: string | null = null;
      if (subPath.startsWith('/section/')) {
        const rest = subPath.slice('/section/'.length);
        const slash = rest.indexOf('/');
        try { section = decodeURIComponent(slash < 0 ? rest : rest.slice(0, slash)); } catch { section = rest; }
      } else if (subPath.startsWith('/part/')) {
        part = subPath.slice('/part/'.length).replace(/\/full$/, '');
        try { part = decodeURIComponent(part); } catch { /* keep raw */ }
      }
      clearTreeSelection();
      setViewHead('');
      await renderResolverPage(dom.view, { title: targetTitle, section, part, para: params.get('p') });
      return;
    }
    if (!installed) {
      renderNotFound();
      return;
    }
    if (targetTitle && targetTitle !== state.currentTitle) {
      await switchTitle(targetTitle);
      if (seq !== state.routeSeq) return;
    }
    checkPath = subPath;
  }

  const decode = (s: string): string => { try { return decodeURIComponent(s); } catch { return s; } };

  if (checkPath === '/' || checkPath === '') {
    hideMainTabs();
    if (titleMatch) renderHome();
    else renderHomeScreen();
  } else if (checkPath.startsWith('/section/')) {
    const rest = checkPath.slice('/section/'.length);
    const slash = rest.indexOf('/');
    const sectionId = decode(slash < 0 ? rest : rest.slice(0, slash));
    const view = slash < 0 ? null : decode(rest.slice(slash + 1)) || null;
    await loadSection(sectionId, params, view);
  } else if (checkPath.startsWith('/part/')) {
    const rest = checkPath.replace('/part/', '');
    const fullMatch = rest.match(/^(.+?)\/full$/);
    if (fullMatch) await loadPartFull(fullMatch[1]!, params);
    else await loadPart(rest);
  } else if (checkPath === '/library' || checkPath.startsWith('/library/')) {
    hideMainTabs();
    // #/library (Overview) — #/library/usc[/{n}] — #/library/cfr[/{n}[/part/{p}]]; the older
    // #/library/{n}[/part/{p}] CFR links are rewritten to their /cfr/ form.
    const legacy = /^\/library\/(\d+)((?:\/part\/.+)?)\/?$/.exec(checkPath);
    const usc = /^\/library\/usc(?:\/(\d+))?\/?$/.exec(checkPath);
    const constTab = /^\/library\/constitution\/?$/.test(checkPath);
    const plawTab = /^\/library\/plaw(?:\/(\d+))?\/?$/.exec(checkPath);
    const cfr = /^\/library\/cfr(?:\/(\d+)(?:\/part\/(.+))?)?\/?$/.exec(checkPath);
    if (legacy) {
      history.replaceState(null, '', `#/library/cfr/${legacy[1]}${legacy[2]}`);
      const m = /^\/part\/(.+)$/.exec(legacy[2]!);
      await loadLibrary('cfr', parseInt(legacy[1]!, 10), m ? decode(m[1]!) : null);
    } else if (constTab) await loadLibrary('constitution', null, null);
    else if (plawTab) await loadPlawTab(plawTab[1] ? parseInt(plawTab[1], 10) : null);
    else if (usc) await loadLibrary('usc', usc[1] ? parseInt(usc[1], 10) : null, null);
    else if (cfr) await loadLibrary('cfr', cfr[1] ? parseInt(cfr[1], 10) : null, cfr[2] ? decode(cfr[2]) : null);
    else if (/^\/library\/?$/.test(checkPath)) await loadLibrary('overview', null, null);
    else renderNotFound();
  } else if (!titleMatch && (checkPath === '/chat' || checkPath === '/chat/')) {
    hideMainTabs();
    await renderChatHome();
  } else if (!titleMatch && (checkPath === '/feed' || checkPath === '/feed/')) {
    hideMainTabs();
    await renderFeed();
  } else if (!titleMatch && (checkPath === '/projects' || checkPath.startsWith('/projects/'))) {
    hideMainTabs();
    const id = checkPath.slice('/projects/'.length);
    renderProjects(id ? decodeURIComponent(id) : null);
  } else if (!titleMatch && (checkPath === '/calendar' || checkPath === '/calendar/')) {
    hideMainTabs();
    await renderCalendar(params);
  } else if (!titleMatch && (checkPath === '/news' || checkPath === '/news/')) {
    hideMainTabs();
    if (params?.get('cat') === 'agenda') await loadAgendaTab(params);
    else await loadNews(params);
  } else if (!titleMatch && /^\/news\/agenda\/[0-9A-Za-z-]{4,20}\/?$/.test(checkPath)) {
    hideMainTabs();
    await loadAgendaRule(decodeURIComponent(checkPath.split('/')[3]!).toUpperCase(), params);
  } else if (!titleMatch && /^\/news\/inspection\/\d+\/?$/.test(checkPath)) {
    hideMainTabs();
    const actNr = parseInt(checkPath.split('/')[3]!, 10);
    await loadInspection(actNr);
  } else if (!titleMatch && /^\/news\/fr\/([A-Za-z0-9._-]+)\/?$/.test(checkPath)) {
    hideMainTabs();
    const docNum = checkPath.replace(/^\/news\/fr\//, '').replace(/\/$/, '');
    await loadFrDocument(docNum);
  } else if (!titleMatch && (checkPath === '/help' || checkPath === '/help/')) {
    hideMainTabs();
    await loadHelp();
  } else if (!titleMatch && (checkPath === '/settings' || checkPath === '/settings/')) {
    hideMainTabs();
    renderSettingsPage({ enter: true });
  } else if (!titleMatch && /^\/settings\/keys\/?$/.test(checkPath)) {
    hideMainTabs();
    await renderSettingsKeysPage({ enter: true });
  } else if (!titleMatch && /^\/settings\/usage\/?$/.test(checkPath)) {
    hideMainTabs();
    await renderSettingsUsagePage({ enter: true });
  } else if (!titleMatch && /^\/settings\/sources\/?$/.test(checkPath)) {
    hideMainTabs();
    await renderDataSourcesPage({ enter: true });
  } else if (!titleMatch && /^\/settings\/downloads\/?$/.test(checkPath)) {
    hideMainTabs();
    await renderSettingsDownloadsPage({ enter: true });
  } else if (!titleMatch && /^\/settings\/integrity\/?$/.test(checkPath)) {
    hideMainTabs();
    await renderIntegrityPage({ enter: true });
  } else if (checkPath.startsWith('/search')) {
    hideMainTabs();
    const q = params.get('q') || '';
    dom.search.value = q;
    await loadSearchPage(q, params.get('scope'), params.get('in'));
  } else {
    hideMainTabs();
    renderNotFound();
  }
}

if (typeof window !== 'undefined') window.addEventListener('hashchange', () => { handleRoute(); });
on('route:refresh', () => { handleRoute(); });
