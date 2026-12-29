import { CorpusSummary, state } from '../state';
import { on } from '../core/events';
import { closeAllPopovers, registerPopoverCloser } from './popover';
import {
  allSystemFrameworks, authorityForCorpus, refTierForCorpus, syncCorporaState, TIER_META,
} from './corpora';
import { clearTreeSelection, switchTitle } from '../components/sidebar';
import { setViewHead } from '../components/view_head';
import { enterView, escapeHtml, icon, lsGetJSON, lsSetJSON, safeHttpUrl } from '../dom';
import { dom } from '../state_init';
import { uscCite } from '../core/usc_label';
import { shortDate } from './ui';
import { anyFrameworkInstalled, otherFrameworkInstalled } from '../core/search_frameworks';
import {
  activeFrameworkKey, buildSwitcherGroups, pushRecentFramework, RECENT_FW_STORAGE_KEY,
} from '../core/framework_switcher';

// --- Federal Framework Switcher (top bar) ---
const savedRecents = lsGetJSON<unknown>(RECENT_FW_STORAGE_KEY, []);
state.recentFrameworks = Array.isArray(savedRecents)
  ? savedRecents.filter((v): v is string => typeof v === 'string' && v.length > 0).slice(0, 4)
  : [];

function currentQueryString(): string {
  if (typeof window === 'undefined') return '';
  const hash = window.location.hash || '';
  const idx = hash.indexOf('?');
  return idx >= 0 ? hash.slice(idx + 1) : '';
}

function activeRouteKind(): 'cfr' | 'usc' | 'const' | 'plaw' | 'agenda' | 'fr' | 'corpus' | 'platform' {
  const p = (state.activeRoute || '/').split('?')[0] || '/';
  const params = new URLSearchParams(currentQueryString());
  if (/^\/constitution(?:\/|$)/.test(p)) return 'const';
  if (/^\/law\/[^/]+/.test(p) || /^\/library\/plaw(?:\/|$)/.test(p)) return 'plaw';
  if (/^\/news\/agenda(?:\/|$)/.test(p) || (p.startsWith('/news') && params.get('cat') === 'agenda')) return 'agenda';
  if (p.startsWith('/news')) return 'fr';
  if (/^\/usc\/\d+(?:\/|$)/.test(p)) return 'usc';
  if (p.startsWith('/corpus/')) {
    return state.activeCorpus?.tier === 'federal-register' ? 'fr' : 'corpus';
  }
  if (/^\/(?:title\/\d+(?:\/|$)|part\/|section\/)/.test(p)) return 'cfr';
  return 'platform';
}

function currentActiveKey(): string | null {
  return activeFrameworkKey({
    route: state.activeRoute || '/',
    query: currentQueryString(),
    currentTitle: state.currentTitle,
    currentUscTitle: state.currentUscTitle,
    activeCorpus: state.activeCorpus,
    noTitles: state.noTitles,
  });
}

function recordActiveFramework(): void {
  const key = currentActiveKey();
  if (!key) return;
  const next = pushRecentFramework(state.recentFrameworks, key);
  if (next.join('|') === state.recentFrameworks.join('|')) return;
  state.recentFrameworks = next;
  lsSetJSON(RECENT_FW_STORAGE_KEY, next);
}

/** The search box works when any framework is installed, not only a CFR title. */
const searchOn = (): boolean => !state.noTitles || otherFrameworkInstalled(state.installedFrameworks);

export function searchPlaceholderFor(_on: boolean): string {
  return 'Search';
}

/** The topbar search box alone: on whenever some framework can be searched. */
export function setSearchEnabled(on: boolean): void {
  dom.search.disabled = !on;
  dom.search.placeholder = searchPlaceholderFor(on);
}

/** The CFR reader (contents, edition) and chat. The reader needs a CFR title; chat needs any
    installed framework (search_federal / read_provision cover every corpus). */
export function setReaderEnabled(on: boolean): void {
  setSearchEnabled(on || otherFrameworkInstalled(state.installedFrameworks));
  dom.chatToggle.disabled = !anyFrameworkInstalled(state.installedFrameworks);
  if (!on) {
    dom.edition.textContent = '';
    dom.tree.innerHTML = '<div class="side-empty">No CFR title is installed yet. <a href="#/library/cfr">Add one from the library</a>.</div>';
  }
}

window.matchMedia('(max-width: 600px)').addEventListener?.('change', () => {
  if (dom.search) dom.search.placeholder = searchPlaceholderFor(searchOn());
});

on('title:switched', () => {
  recordActiveFramework();
  fillTitleSelect();
  if (dom.search) dom.search.placeholder = searchPlaceholderFor(true);
});

on('route:changed', () => {
  recordActiveFramework();
  fillTitleSelect();
  if (dom.search) dom.search.placeholder = searchPlaceholderFor(searchOn());
});

on('titles:refreshed', ({ hadNone, list }) => {
  fillTitleSelect();
  if (hadNone && list.length) setReaderEnabled(true);
  else if (!list.length) setReaderEnabled(false);
});

function switcherGroupsHtml(query = ''): string {
  syncCorporaState();
  const groups = buildSwitcherGroups({
    corpora: allSystemFrameworks(),
    installedFrameworks: state.installedFrameworks,
    installedUscCount: state.installedUscTitles.length,
    activeKey: currentActiveKey(),
    recentKeys: state.recentFrameworks,
    expandedMap: state.switcherExpandedGroups,
    query,
  });

  if (!groups.length) {
    return '<div class="tm-empty">No matching federal frameworks found.</div>';
  }

  return groups.map(g => {
    const headHtml = g.collapsible
      ? `<button type="button" class="tm-group-head" data-tm-toggle="${escapeHtml(g.id)}" aria-expanded="${g.expanded}">
          <span class="tier-pip" aria-hidden="true"></span>
          <span class="tm-group-label">${escapeHtml(g.label)}</span>
          <span class="tm-group-count">${g.items.length}</span>
          ${icon('chevronDown', 'tm-group-caret')}
        </button>`
      : `<div class="tm-group-head">
          ${g.id === 'recent' ? '' : '<span class="tier-pip" aria-hidden="true"></span>'}
          <span class="tm-group-label">${escapeHtml(g.label)}</span>
        </div>`;

    const rowsHtml = g.items.map(item => `
      <button type="button" class="tm-item${item.isCurrent ? ' is-current' : ''}" role="menuitemradio" aria-checked="${item.isCurrent}" data-ref-tier="${item.refTier}" ${item.cfrTitle ? `data-title="${item.cfrTitle}"` : `data-corpus-hash="${escapeHtml(item.href)}"`} title="${escapeHtml(`${item.code} — ${item.name}`)}" tabindex="-1">
        <span class="tm-num">${escapeHtml(item.code)}</span>
        <span class="tm-name">${escapeHtml(item.name)}</span>
        ${item.meta ? `<span class="tm-meta">${escapeHtml(item.meta)}</span>` : ''}
        ${item.isCurrent ? icon('check', 'tm-check') : ''}
      </button>`).join('');

    return `
      <div class="tm-group${g.expanded ? '' : ' is-collapsed'}" data-ref-tier="${g.refTier}" data-tm-group="${escapeHtml(g.id)}">
        ${headHtml}
        <div class="tm-group-list"${g.expanded ? '' : ' hidden'}>${rowsHtml}</div>
      </div>`;
  }).join('');
}

export function fillTitleSelect(): void {
  if (!dom.titleSelect) return;
  syncCorporaState();
  const kind = activeRouteKind();
  const numEl = document.getElementById('title-select-num');
  const nameEl = document.getElementById('title-select-name');

  if (kind === 'const') {
    if (numEl) numEl.textContent = 'U.S. Const.';
    if (nameEl) nameEl.textContent = 'Constitution';
    dom.titleSelect.dataset.refTier = 'const';
    dom.titleSelect.title = 'U.S. Constitution — switch federal framework';
    if (dom.edition) {
      const constEd = state.activeCorpus?.tier === 'federal-constitution' ? (state.activeCorpus.edition || '') : '';
      dom.edition.textContent = constEd;
      dom.edition.title = constEd ? 'Constitution edition' : '';
    }
  } else if (kind === 'plaw') {
    const onLaw = /^\/law\/[^/]+/.test((state.activeRoute || '/').split('?')[0] || '') ? state.currentPlaw : null;
    if (numEl) numEl.textContent = onLaw?.label || 'Pub. L.';
    if (nameEl) nameEl.textContent = onLaw ? (onLaw.title || 'Public Law') : 'Public Laws';
    dom.titleSelect.dataset.refTier = 'usc';
    dom.titleSelect.title = onLaw
      ? `${onLaw.label}: ${onLaw.title} — switch federal framework`
      : 'Public Laws — switch federal framework';
    if (dom.edition) {
      dom.edition.textContent = onLaw?.edition || '';
      dom.edition.title = onLaw?.edition ? `${onLaw.label} session` : '';
    }
  } else if (kind === 'agenda') {
    if (numEl) numEl.textContent = 'Agenda';
    if (nameEl) nameEl.textContent = 'Unified Agenda';
    dom.titleSelect.dataset.refTier = 'fr';
    dom.titleSelect.title = 'Unified Agenda — switch federal framework';
    if (dom.edition) {
      dom.edition.textContent = '';
      dom.edition.title = '';
    }
  } else if (kind === 'fr') {
    if (numEl) numEl.textContent = 'FR';
    if (nameEl) nameEl.textContent = 'Federal Register';
    dom.titleSelect.dataset.refTier = 'fr';
    dom.titleSelect.title = 'Federal Register — switch federal framework';
    if (dom.edition) {
      const frDate = state.navNewsStatus?.sources?.federal_register?.last_ok_at?.slice(0, 10) || '';
      dom.edition.textContent = frDate ? `Updated ${shortDate(frDate)}` : 'Federal Register';
      dom.edition.title = 'Federal Register feed';
    }
  } else if (kind === 'usc' && state.currentUscTitle) {
    const curUsc = state.installedUscTitles.find(u => u.title === state.currentUscTitle);
    const name = curUsc?.title_name || state.activeCorpus?.name || `Title ${state.currentUscTitle}`;
    if (numEl) numEl.textContent = uscCite(state.currentUscTitle);
    if (nameEl) nameEl.textContent = name;
    dom.titleSelect.dataset.refTier = 'usc';
    dom.titleSelect.title = `${uscCite(state.currentUscTitle)}: ${name} — switch federal framework`;
    if (dom.edition) {
      dom.edition.textContent = curUsc?.release_point ? `Release ${curUsc.release_point}` : 'U.S. Code';
      dom.edition.title = `${uscCite(state.currentUscTitle)} release point`;
    }
  } else if (kind === 'corpus' && state.activeCorpus) {
    const shortCode = state.activeCorpus.tier === 'federal-statute'
      ? (state.activeCorpus.code.split('§§')[0] ?? '').trim()
      : state.activeCorpus.code;
    if (numEl) numEl.textContent = shortCode;
    if (nameEl) nameEl.textContent = state.activeCorpus.name;
    dom.titleSelect.dataset.refTier = refTierForCorpus(state.activeCorpus);
    dom.titleSelect.title = `${state.activeCorpus.code}: ${state.activeCorpus.name} — switch federal framework`;
    if (dom.edition) {
      dom.edition.textContent = state.activeCorpus.edition || (state.activeCorpus.tier === 'federal-statute' ? 'U.S. Code' : '');
      dom.edition.title = `${state.activeCorpus.code} edition`;
    }
  } else if (kind === 'cfr' && !state.noTitles) {
    const cur = state.installedTitles.find(t => t.title === state.currentTitle);
    const name = cur ? cur.name : (state.metaInfo.name || '');
    const ed = cur?.edition || state.metaInfo.edition || '';
    if (numEl) numEl.textContent = `${state.currentTitle} CFR`;
    if (nameEl) nameEl.textContent = name;
    dom.titleSelect.dataset.refTier = 'cfr';
    dom.titleSelect.title = `${state.currentTitle} CFR${name ? ': ' + name : ''} — switch federal framework`;
    if (dom.edition) {
      dom.edition.textContent = ed ? `Edition ${shortDate(ed) || ed}` : '';
      dom.edition.title = ed ? `CFR edition ${ed}` : '';
    }
  } else {
    if (numEl) numEl.textContent = 'Federal';
    if (nameEl) nameEl.textContent = anyFrameworkInstalled(state.installedFrameworks) ? 'Switch framework' : 'Browse library';
    dom.titleSelect.dataset.refTier = 'local';
    dom.titleSelect.title = 'Switch federal framework (U.S.C., CFR, Federal Register)';
    if (dom.edition) {
      dom.edition.textContent = '';
      dom.edition.title = '';
    }
  }

  const prevQ = !dom.titlePop.hidden
    ? ((document.getElementById('title-pop-q') as HTMLInputElement | null)?.value || '')
    : '';

  dom.titlePop.innerHTML = `
    <div class="tm-head">
      ${icon('search', 'tm-head-icon')}
      <input type="search" class="tm-search" id="title-pop-q" value="${escapeHtml(prevQ)}" placeholder="Filter by title, citation, or agency…" aria-label="Filter federal frameworks" autocomplete="off" spellcheck="false">
    </div>
    <div class="tm-scroll" id="tm-groups">${switcherGroupsHtml(prevQ)}</div>
    <div class="tm-foot">
      <a class="tm-item tm-download" role="menuitem" href="#/library" tabindex="-1">${icon('download')}<span class="tm-name">Open Library &amp; downloads…</span></a>
    </div>`;
}

export const titleMenuItems = (): HTMLElement[] =>
  [...dom.titlePop.querySelectorAll<HTMLElement>('.tm-item')].filter(el => !el.closest('[hidden]'));

export function openTitleMenu(focusWhich: 'first' | 'last' | 'current' = 'current'): void {
  if (!dom.titlePop.hidden) return;
  closeAllPopovers(closeTitleMenu, false);
  fillTitleSelect();
  dom.titlePop.hidden = false;
  dom.titleSelect.setAttribute('aria-expanded', 'true');
  const searchEl = document.getElementById('title-pop-q');
  const items = titleMenuItems();
  const target = focusWhich === 'first' ? items[0]
    : focusWhich === 'last' ? items[items.length - 1]
    : searchEl || dom.titlePop.querySelector<HTMLElement>('.is-current') || items[0];
  target?.focus({ preventScroll: true });
  document.addEventListener('pointerdown', onTitleMenuOutside, true);
}

export function closeTitleMenu(returnFocus = false): void {
  if (dom.titlePop.hidden) return;
  dom.titlePop.hidden = true;
  dom.titleSelect.setAttribute('aria-expanded', 'false');
  document.removeEventListener('pointerdown', onTitleMenuOutside, true);
  if (returnFocus) dom.titleSelect.focus();
}

registerPopoverCloser(closeTitleMenu);

export function onTitleMenuOutside(e: Event): void {
  const menu = document.getElementById('title-menu');
  if (menu && !menu.contains(e.target as Node | null)) closeTitleMenu(false);
}

dom.titleSelect.addEventListener('click', () => {
  if (dom.titlePop.hidden) openTitleMenu();
  else closeTitleMenu(false);
});

dom.titleSelect.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    openTitleMenu(e.key === 'ArrowUp' ? 'last' : 'current');
  }
});

dom.titlePop.addEventListener('input', (e) => {
  const target = e.target as HTMLInputElement | null;
  if (!target || target.id !== 'title-pop-q') return;
  const groups = document.getElementById('tm-groups');
  if (groups) groups.innerHTML = switcherGroupsHtml(target.value);
});

dom.titlePop.addEventListener('keydown', (e) => {
  const target = e.target as HTMLElement | null;
  if (target?.id === 'title-pop-q') {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      titleMenuItems()[0]?.focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeTitleMenu(true);
    }
    return;
  }
  const items = titleMenuItems();
  const i = items.indexOf(document.activeElement as HTMLElement);
  const go = (n: number) => { e.preventDefault(); items[(n + items.length) % items.length]?.focus(); };
  if (e.key === 'ArrowDown') go(i + 1);
  else if (e.key === 'ArrowUp') {
    if (i <= 0) {
      const qEl = document.getElementById('title-pop-q');
      if (qEl) { e.preventDefault(); qEl.focus(); return; }
    }
    go(i - 1);
  } else if (e.key === 'Home') go(0);
  else if (e.key === 'End') go(items.length - 1);
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeTitleMenu(true); }
  else if (e.key === 'Tab') closeTitleMenu(false);
});

dom.titlePop.addEventListener('click', async (e) => {
  const t = e.target as Element | null;
  const toggleBtn = t?.closest<HTMLElement>('[data-tm-toggle]');
  if (toggleBtn) {
    const id = toggleBtn.dataset.tmToggle || '';
    if (!id) return;
    const next = toggleBtn.getAttribute('aria-expanded') !== 'true';
    state.switcherExpandedGroups[id] = next;
    const qVal = (document.getElementById('title-pop-q') as HTMLInputElement | null)?.value || '';
    const groups = document.getElementById('tm-groups');
    if (groups) {
      groups.innerHTML = switcherGroupsHtml(qVal);
      groups.querySelector<HTMLElement>(`[data-tm-toggle="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
    }
    return;
  }
  const item = t?.closest<HTMLElement>('.tm-item');
  if (!item) return;
  closeTitleMenu(false);
  if (item.classList.contains('tm-download')) return;
  if (item.dataset.corpusHash) {
    window.location.hash = item.dataset.corpusHash;
    return;
  }
  const newTitle = parseInt(item.dataset.title || '', 10);
  if (newTitle) {
    if (newTitle !== state.currentTitle) await switchTitle(newTitle);
    window.location.hash = `#/title/${newTitle}/`;
  } else {
    dom.titleSelect.focus();
  }
});

export function renderCorpusStaging(corpus: CorpusSummary): void {
  const meta = TIER_META[corpus.tier] || TIER_META['federal-statute']!;
  const refTier = refTierForCorpus(corpus);
  const linked = (corpus.linked_titles || [])
    .map(n => state.installedTitles.find(t => t.title === n))
    .filter((t): t is NonNullable<typeof t> => Boolean(t));
  const extUrl = safeHttpUrl(corpus.external_url);
  const dolOn = Boolean(state.navNewsStatus?.dol_configured);
  const frQuick = corpus.tier === 'federal-register' ? `
    <div class="hm-title-parts">
      <a class="hm-part-chip" href="#/news?cat=rules"><span class="hm-part-num">Final Rules</span></a>
      <a class="hm-part-chip" href="#/news?cat=rulemaking"><span class="hm-part-num">Proposed Rules</span></a>
      <a class="hm-part-chip" href="#/news?cat=notices"><span class="hm-part-num">Notices</span></a>
      <a class="hm-part-chip" href="#/news?cat=public_inspection"><span class="hm-part-num">Public Inspection</span></a>
      ${dolOn ? '<a class="hm-part-chip" href="#/news?cat=enforcement"><span class="hm-part-num">Enforcement</span></a>' : ''}
    </div>` : '';
  const linkedChips = linked.length ? `
    <div class="hm-title-parts">
      ${linked.map(t => `<a class="citation-chip" data-ref-tier="cfr" href="#/title/${t.title}/"><span class="citation-chip-cite">${t.title} CFR</span><span class="citation-chip-name">${escapeHtml(t.name)}</span></a>`).join('')}
    </div>` : '';

  const auth = authorityForCorpus(corpus);
  const authDetailHtml = auth ? `
    <div class="hm-usc-dossier">
      <div class="hm-usc-sec-lbl">Principal Enacted Acts</div>
      <div class="hm-usc-acts">
        ${auth.acts.map(a => `<span class="hm-usc-act">${escapeHtml(a)}</span>`).join('')}
      </div>
      <div class="hm-usc-sec-lbl">Key Enabling Provisions &amp; Implementing CFR Rules</div>
      <div class="hm-usc-provs">
        ${auth.provisions.map(p => {
          const isInst = state.installedTitles.some(x => x.title === p.cfrTitle);
          const cfrHref = isInst
            ? (p.cfrSection ? `#/title/${p.cfrTitle}/section/${encodeURIComponent(p.cfrSection)}` : `#/title/${p.cfrTitle}/part/${encodeURIComponent(p.cfrPart || '')}`)
            : `#/library/${p.cfrTitle}`;
          const cfrLabel = p.cfrSection ? `${p.cfrTitle} CFR § ${p.cfrSection}` : `${p.cfrTitle} CFR Part ${p.cfrPart}`;
          return `
            <div class="hm-usc-prov-row">
              <div class="hm-usc-prov-main">
                <span class="hm-usc-prov-cite">${escapeHtml(p.cite)}</span>
                <span class="hm-usc-prov-title">${escapeHtml(p.title)}</span>
              </div>
              <a class="citation-chip${isInst ? '' : ' is-dim'}" data-ref-tier="${isInst ? 'cfr' : 'uninstalled'}" href="${cfrHref}">${escapeHtml(cfrLabel)}</a>
            </div>`;
        }).join('')}
      </div>
    </div>` : '';

  const jurText = corpus.jurisdiction_label || 'Federal';
  document.title = `${corpus.code} — ${corpus.name} — FRAMEWORK`;
  dom.view.innerHTML = `
    <div class="resolver-card has-tier-bar" data-ref-tier="${refTier}">
      <div class="doc-kicker"><span class="ref-badge">${escapeHtml(meta.tag)}</span> <span class="sep" aria-hidden="true">—</span> ${escapeHtml(jurText)}${corpus.status_label ? ` (${escapeHtml(corpus.status_label)})` : ''}</div>
      <h1 class="doc-title">${escapeHtml(corpus.code)} — ${escapeHtml(corpus.name)}</h1>
      <p class="resolver-msg">${escapeHtml(corpus.summary || `This ${meta.label.toLowerCase()} framework is integrated into FRAMEWORK’s federal navigation and authority chain.`)}</p>
      ${frQuick}
      ${linkedChips}
      ${authDetailHtml}
      <div class="resolver-acts">
        ${corpus.tier === 'federal-register' ? `<a class="btn btn-accent" href="#/news">Open Newsroom</a>` : ''}
        ${extUrl ? `<a class="btn btn-accent" href="${escapeHtml(extUrl)}" target="_blank" rel="noopener noreferrer">Open Official U.S.C. ${icon('external')}</a>` : ''}
        <a class="btn" href="#/library">Browse Library</a>
        <a class="btn" href="#/">Back to Home</a>
      </div>
    </div>
  `;
  enterView();
}

export function renderNotFound(): void {
  clearTreeSelection();
  document.title = 'Not found — FRAMEWORK';
  setViewHead('');
  const onTitleRoute = /^\/title\/\d+/.test(state.activeRoute || '');
  dom.view.innerHTML = `
    <div class="empty-state">
      <h2>Page not found</h2>
      <p>${onTitleRoute ? `That section or part isn’t in ${state.currentTitle} CFR.` : 'That federal framework or provision could not be found.'}</p>
      <a href="${onTitleRoute ? `#/title/${state.currentTitle}/` : '#/'}" class="btn">${onTitleRoute ? `Back to ${state.currentTitle} CFR` : 'Back to Home'}</a>
    </div>
  `;
  enterView();
}
