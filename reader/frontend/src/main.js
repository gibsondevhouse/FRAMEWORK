import './state_init';
import './core/events';
import './core/micro_ui';
import './core/follows';
import './core/view_dispatch';
import './data/home_content';
import './dom';
import './api/client';
import './api/hosted_fetch';
import './core/library_meta';
import { hydrateWorkspaces } from './core/projects_store';
import './core/news_format';
import './api/jobs';
import './components/corpora';
import './components/ui';
import './router';
import './views/ref_almanac';
import './views/core';
import './usage';
import './views/hosted';
import './views/legal';
import './views/home';
import './views/welcome';
import './views/library';
import './components/transfer_dock';
import './components/title_switcher';
import './components/view_head';
import './components/part_toc';
import './components/refs_popovers';
import './views/reader';
import './views/reader_usc';
import './components/rail';
import './views/reader_part';
import './views/search';
import './components/search_bar';
import './components/sidebar';
import './views/projects';
import './panels/projects_panel';
import './views/news_case';
import './views/news';
import './components/news_activity';
import './components/pin_pop';
import './components/palette';
import './nav';
import './panels/shared';
import './panels/library_panel';
import './panels/settings_panel';
import './views/help';
import './components/env_modal';
import './panels/recent_panel';
import './panels/drawer_width';
import './components/chat';
import './views/chat_home';
import './views/feed';
import './components/selection_tool';
import './components/popover';
import './components/select_menu';
import './components/reader_tabs';
import './components/split_pane';
import './components/cfr_resolver';
import './components/peek';
import { state } from './state';
import { fetchInstalledFrameworks, fetchHostedSession, fetchInstalledTitles, fetchInstalledUscTitles, fetchTitleMeta, getJSON } from './api/client';
import { syncHostedChrome } from './core/hosted';
import { mergeFrameworks, otherFrameworkInstalled } from './core/search_frameworks';
import { pollJobsIfActive, setJobs } from './api/jobs';
import { refreshModelsConfig } from './components/env_modal';
import { ensureTreeLoaded, switchTitle } from './components/sidebar';
import { syncCorporaState } from './components/corpora';
import { fillTitleSelect, setReaderEnabled, setSearchEnabled } from './components/title_switcher';
import { isMac } from './dom';
import { loadCalendarSummary, updateRailBadge, updateRailHome } from './nav';
import { restoreSessionTabsSnapshot } from './components/reader_tabs';
import { restoreSplitTabs } from './components/split_pane';
import { handleRoute } from './router';
import { dom } from './state_init';

export const chatKbd = document.getElementById('chat-kbd');

if (chatKbd) chatKbd.textContent = isMac ? '⌘J' : 'Ctrl J';
 // ⌘K is search


// --- Init ---
export async function init() {
  try {
    // Hosted accounts: resolve the session first. A signed-out or not-yet-entitled visitor gets
    // the sign-in / account screen from the router, and no corpus requests are made.
    state.hostedSession = await fetchHostedSession().catch(() => null);
    syncHostedChrome();
    const hosted = state.hostedSession?.hosted === true;
    if (hosted && !(state.hostedSession?.authenticated && state.hostedSession?.entitlement?.entitled)) {
      await handleRoute();
      return;
    }
    // Adopt the server's workspaces (or push the browser's up on first run) without blocking.
    void hydrateWorkspaces();
    const [cfrTitles, uscTitles, frameworks] = await Promise.all([
      fetchInstalledTitles(),
      fetchInstalledUscTitles().catch(() => []),
      fetchInstalledFrameworks(),
    ]);
    state.installedTitles = cfrTitles;
    state.installedUscTitles = uscTitles;
    state.installedFrameworks = mergeFrameworks(frameworks, cfrTitles.length, uscTitles.length);
    state.noTitles = state.installedTitles.length === 0;
    syncCorporaState();
    // Select the first installed CFR title if none is active yet.
    const firstTitle = state.installedTitles[0];
    if (firstTitle && !state.installedTitles.some(t => t.title === state.currentTitle)) {
      await switchTitle(firstTitle.title);
    }
    fillTitleSelect();
    updateRailHome();
    updateRailBadge();
    void loadCalendarSummary();

    if (state.noTitles) {
      // No CFR title: no contents or metadata to load. With nothing installed the
      // router shows the profile picker on Home and reader routes; with another framework
      // installed, Home, search and the assistant stay open and only the CFR reader routes
      // show the picker.
      setReaderEnabled(false);
      setSearchEnabled(otherFrameworkInstalled(state.installedFrameworks));
      await refreshModelsConfig();
    } else {
      const [meta] = await Promise.all([
        fetchTitleMeta(state.currentTitle).catch(() => null),
        refreshModelsConfig(),
        ensureTreeLoaded()
      ]);

      if (meta) {
        state.metaInfo = meta;
        dom.edition.textContent = `eCFR ${state.metaInfo.edition || ''}`;
      }
      setReaderEnabled(true);
    }
  } catch (e) {
    console.warn('Initialization warnings:', e);
  }

  const sessionSnap = restoreSessionTabsSnapshot();
  await handleRoute();
  if (sessionSnap?.splitTabs?.length && (state.currentSection || state.currentPart)) {
    const idx = Math.max(0, sessionSnap.splitTabs.findIndex(t => t.id === sessionSnap.activeSplitTabId));
    restoreSplitTabs(sessionSnap.splitTabs, idx, sessionSnap.splitWide);
  }
  // A download may already be running (started in another tab or before a reload).
  getJSON('/api/library/jobs').then(snap => { setJobs(/** @type {import('./state').JobsSnapshot} */ (snap)); pollJobsIfActive(); }).catch(() => {});
}


init();
