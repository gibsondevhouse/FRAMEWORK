import { state, type SearchResponse } from '../state';
import { fetchSearchResults, resolveCitation, type ResolveResult } from '../api/client';
import { constCached, constHref, constUnitNameById, CONST_LIB_HREF } from '../core/constitution';
import {
  loadProjects,
  projDot,
  workspaceTierToRefTier,
} from '../core/projects_store';
import { cfrSectionHref, uscSectionHref } from '../core/routes';
import {
  FRAMEWORK_ORDER,
  frameworkGroups,
  looksLikeCitation,
  SEARCH_INCLUDE,
} from '../core/search_frameworks';
import { uscCite } from '../core/usc_label';
import { enterView, escapeHtml, icon, plural } from '../dom';
import { dom } from '../state_init';
import {
  loadRecentProvisions,
  loadUsage,
  mergedRecentProvisions,
  timeAgo,
} from '../usage';
import { NEW_TAB_HREF, syncMainTabFromRoute } from './reader_tabs';

export interface NewTabSelectionMeta {
  label?: string;
  heading?: string;
}

export interface NewTabMountOptions {
  surface: 'main' | 'split';
  onSelectHref: (href: string, meta?: NewTabSelectionMeta) => void;
}

interface PinnedEntry {
  href: string;
  tier: 'const' | 'usc' | 'plaw' | 'cfr';
  label: string;
  heading: string;
  workspaceName: string;
  dotHtml: string;
}

function installedSets() {
  const installedCfr = new Set(state.installedTitles.map(t => t.title));
  const installedUsc = new Set((state.installedUscTitles || []).map(t => t.title));
  const constInstalled = Boolean(constCached()?.installed || state.installedFrameworks.constitution);
  const plawInstalled = Boolean(state.installedFrameworks.plaw);
  return { installedCfr, installedUsc, constInstalled, plawInstalled };
}

function recentListHtml(items: ReturnType<typeof mergedRecentProvisions>): string {
  if (!items.length) return '';
  const rows = items.slice(0, 6).map(item => {
    const citePart = item.frameworkLabel && item.label && !item.label.includes(item.frameworkLabel)
      ? `${item.frameworkLabel} ${item.label}`
      : (item.label || item.frameworkLabel);
    const titleText = (item.heading || '').replace(/\.\s*$/, '').trim() || citePart;
    return `
      <a class="nt-row" href="${escapeHtml(item.href)}" data-nt-href="${escapeHtml(item.href)}" data-nt-label="${escapeHtml(citePart)}" data-nt-heading="${escapeHtml(titleText)}">
        <span class="nt-row-code" data-ref-tier="${item.refTier}">${escapeHtml(citePart)}</span>
        <span class="nt-row-title">${escapeHtml(titleText)}</span>
        <span class="nt-row-meta">${escapeHtml(timeAgo(item.visitedAt || 0))}</span>
      </a>`;
  }).join('');
  return `
    <section class="nt-section" aria-label="Recently read">
      <div class="nt-sec-head">
        <span class="nt-sec-label">Recently read</span>
      </div>
      <div class="nt-list">${rows}</div>
    </section>`;
}

function pinnedListHtml(): string {
  const { installedCfr, installedUsc, constInstalled, plawInstalled } = installedSets();
  const entries: PinnedEntry[] = [];
  const projects = [...loadProjects()].sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || ''));
  for (const ws of projects) {
    const dot = projDot(ws);
    for (const s of ws.sections || []) {
      const tier = workspaceTierToRefTier(s.tier);
      let href = '';
      if (tier === 'const') {
        if (!constInstalled) continue;
        href = constHref(s.id);
      } else if (tier === 'usc') {
        if (!installedUsc.has(s.title)) continue;
        href = uscSectionHref(s.title, s.id);
      } else if (tier === 'plaw') {
        if (!plawInstalled) continue;
        href = `#/law/${encodeURIComponent(s.id)}`;
      } else {
        if (!installedCfr.has(s.title)) continue;
        href = cfrSectionHref(s.title, s.id);
      }
      const rawLabel = (s.label || `§ ${s.id}`).trim();
      const label = tier === 'usc' && !rawLabel.includes('U.S.C.')
        ? `${uscCite(s.title)} ${rawLabel}`
        : tier === 'cfr' && s.title > 0 && !rawLabel.includes('CFR')
          ? `${s.title} CFR ${rawLabel}`
          : rawLabel;
      const rawHeading = (s.heading || '').replace(/\.\s*$/, '').trim();
      const enriched = tier === 'const' && (!rawHeading || rawHeading.toLowerCase() === rawLabel.toLowerCase())
        ? constUnitNameById(s.id)
        : rawHeading;
      const heading = enriched && enriched.toLowerCase() !== label.toLowerCase() && enriched.toLowerCase() !== rawLabel.toLowerCase()
        ? enriched
        : '';
      entries.push({ href, tier, label, heading, workspaceName: ws.name, dotHtml: dot });
      if (entries.length >= 5) break;
    }
    if (entries.length >= 5) break;
  }
  if (!entries.length) return '';
  const rows = entries.map(e => `
    <a class="nt-row" href="${escapeHtml(e.href)}" data-nt-href="${escapeHtml(e.href)}" data-nt-label="${escapeHtml(e.label)}" data-nt-heading="${escapeHtml(e.heading)}">
      <span class="nt-row-code" data-ref-tier="${e.tier}">${escapeHtml(e.label)}</span>
      <span class="nt-row-title">${escapeHtml(e.heading)}</span>
      <span class="nt-row-meta nt-row-ws">${e.dotHtml}<span>${escapeHtml(e.workspaceName)}</span></span>
    </a>`).join('');
  return `
    <section class="nt-section" aria-label="Pinned in workspaces">
      <div class="nt-sec-head">
        <span class="nt-sec-label">Pinned in workspaces</span>
        <a class="nt-sec-link" href="#/projects">Workspaces</a>
      </div>
      <div class="nt-list">${rows}</div>
    </section>`;
}

function frameworkChipHtml(href: string, label: string, heading = ''): string {
  return `<a class="nt-chip" href="${escapeHtml(href)}" data-nt-href="${escapeHtml(href)}" data-nt-label="${escapeHtml(label)}" data-nt-heading="${escapeHtml(heading)}">${escapeHtml(label)}</a>`;
}

function frameworksGridHtml(recent: ReturnType<typeof mergedRecentProvisions>): string {
  const { installedUsc, constInstalled, plawInstalled } = installedSets();
  const cfrTitles = state.installedTitles;
  const uscTitles = state.installedUscTitles || [];

  const recentUsc = recent.find(r => r.key.startsWith('usc:'));
  const recentPlaw = recent.find(r => r.key.startsWith('plaw:'));
  const recentCfr = recent.find(r => r.key.startsWith('cfr:'));
  const activeCfr = cfrTitles.find(t => t.title === state.currentTitle) || cfrTitles[0] || null;

  const constChips = constInstalled
    ? [
      frameworkChipHtml(constHref('preamble'), 'Preamble', 'Preamble'),
      frameworkChipHtml(constHref('art1-s8'), 'Art. I, § 8', 'Powers of Congress'),
      frameworkChipHtml(constHref('amdt14-s1'), 'Amdt. XIV, § 1', 'Citizenship, due process & equal protection'),
    ].join('')
    : frameworkChipHtml(CONST_LIB_HREF, 'Open in Library');

  const uscChipItems: string[] = [];
  if (recentUsc) uscChipItems.push(frameworkChipHtml(recentUsc.href, recentUsc.label, recentUsc.heading));
  if (installedUsc.has(1)) uscChipItems.push(frameworkChipHtml(uscSectionHref(1, '1'), '1 U.S.C. § 1', 'Words denoting number, gender, etc.'));
  else if (uscTitles[0]) uscChipItems.push(frameworkChipHtml(`#/usc/${uscTitles[0].title}/`, uscCite(uscTitles[0].title)));
  uscChipItems.push(frameworkChipHtml('#/library/usc', 'Browse U.S.C.'));

  const plawChipItems: string[] = [];
  if (recentPlaw) plawChipItems.push(frameworkChipHtml(recentPlaw.href, recentPlaw.label, recentPlaw.heading));
  plawChipItems.push(frameworkChipHtml('#/library/plaw', 'Browse Public Laws'));

  const cfrChipItems: string[] = [];
  if (recentCfr) {
    const label = recentCfr.cfrTitle ? `${recentCfr.cfrTitle} CFR ${recentCfr.label}` : recentCfr.label;
    cfrChipItems.push(frameworkChipHtml(recentCfr.href, label, recentCfr.heading));
  }
  if (activeCfr) cfrChipItems.push(frameworkChipHtml(`#/title/${activeCfr.title}/`, `${activeCfr.title} CFR`));
  cfrChipItems.push(frameworkChipHtml('#/library/cfr', 'Browse CFR'));

  return `
    <section class="nt-section" aria-label="Federal frameworks">
      <div class="nt-sec-head">
        <span class="nt-sec-label">Frameworks</span>
        <a class="nt-sec-link" href="#/library">Library</a>
      </div>
      <div class="nt-fw-grid">
        <article class="nt-fw-cell" data-ref-tier="const">
          <div class="nt-fw-top">
            <span class="tier-pip" aria-hidden="true"></span>
            <h2 class="nt-fw-name">U.S. Constitution</h2>
            <span class="nt-fw-meta">${constInstalled ? 'Installed' : 'Not installed'}</span>
          </div>
          <p class="nt-fw-desc">The founding charter: preamble, seven articles, and 27 amendments.</p>
          <div class="nt-fw-chips">${constChips}</div>
        </article>
        <article class="nt-fw-cell" data-ref-tier="usc">
          <div class="nt-fw-top">
            <span class="tier-pip" aria-hidden="true"></span>
            <h2 class="nt-fw-name">U.S. Code</h2>
            <span class="nt-fw-meta">${uscTitles.length ? `${plural(uscTitles.length, 'title')} installed` : 'Browse catalog'}</span>
          </div>
          <p class="nt-fw-desc">Permanent federal statutes enacted by Congress across positive-law and codification titles.</p>
          <div class="nt-fw-chips">${uscChipItems.join('')}</div>
        </article>
        <article class="nt-fw-cell" data-ref-tier="plaw">
          <div class="nt-fw-top">
            <span class="tier-pip" aria-hidden="true"></span>
            <h2 class="nt-fw-name">Public Laws</h2>
            <span class="nt-fw-meta">${plawInstalled ? 'Installed' : 'Browse catalog'}</span>
          </div>
          <p class="nt-fw-desc">Enacted bills as passed by Congress, with direct links into affected U.S. Code titles.</p>
          <div class="nt-fw-chips">${plawChipItems.join('')}</div>
        </article>
        <article class="nt-fw-cell" data-ref-tier="cfr">
          <div class="nt-fw-top">
            <span class="tier-pip" aria-hidden="true"></span>
            <h2 class="nt-fw-name">Regulations (CFR)</h2>
            <span class="nt-fw-meta">${cfrTitles.length ? `${plural(cfrTitles.length, 'title')} installed` : 'Browse catalog'}</span>
          </div>
          <p class="nt-fw-desc">Codified agency rules implementing statutory mandates across 50 federal titles.</p>
          <div class="nt-fw-chips">${cfrChipItems.join('')}</div>
        </article>
      </div>
    </section>`;
}

function buildSearchResultsHtml(resolved: ResolveResult | null, data: SearchResponse | null, q: string): string {
  const rows: string[] = [];
  if (resolved?.outcome === 'resolved' && resolved.route) {
    const cite = resolved.citation || q;
    const ed = resolved.edition ? `Edition ${resolved.edition}` : 'Direct citation match';
    rows.push(`
      <a class="nt-res-row is-resolved" href="${escapeHtml(resolved.route)}" data-nt-href="${escapeHtml(resolved.route)}" data-nt-label="${escapeHtml(cite)}">
        <div class="nt-res-top">
          <span class="nt-res-code">${escapeHtml(cite)}</span>
          <span class="nt-res-title">Open citation directly</span>
          <span class="nt-res-badge">Citation</span>
        </div>
        <span class="nt-res-snip">${escapeHtml(ed)}</span>
      </a>`);
  } else if (resolved?.outcome === 'ambiguous' && resolved.candidates?.length) {
    for (const c of resolved.candidates.slice(0, 3)) {
      const route = c.route || `#/search?q=${encodeURIComponent(q)}`;
      const label = c.citation || c.urri || q;
      rows.push(`
        <a class="nt-res-row" href="${escapeHtml(route)}" data-nt-href="${escapeHtml(route)}" data-nt-label="${escapeHtml(label)}">
          <div class="nt-res-top">
            <span class="nt-res-code">${escapeHtml(label)}</span>
            <span class="nt-res-title">${c.part ? `Part ${escapeHtml(String(c.part))}` : 'Matching provision'}</span>
            <span class="nt-res-badge">Match</span>
          </div>
        </a>`);
    }
  } else if (resolved?.outcome === 'not_installed') {
    const cite = resolved.citation || q;
    rows.push(`
      <a class="nt-res-row" href="#/library" data-nt-href="#/library" data-nt-label="Library">
        <div class="nt-res-top">
          <span class="nt-res-code">${escapeHtml(cite)}</span>
          <span class="nt-res-title">Not installed locally</span>
          <span class="nt-res-badge">Library</span>
        </div>
        <span class="nt-res-snip">Download this title in the Library to read it inside FRAMEWORK.</span>
      </a>`);
  }

  if (data) {
    const groups = frameworkGroups(data);
    for (const k of FRAMEWORK_ORDER) {
      const g = groups.find(x => x.key === k);
      if (!g) continue;
      for (const r of g.rows.slice(0, 3)) {
        const snip = r.snippet.replace(/[\x02\x03]/g, '');
        rows.push(`
          <a class="nt-res-row" href="${escapeHtml(r.href)}" data-nt-href="${escapeHtml(r.href)}" data-nt-label="${escapeHtml(r.num)}" data-nt-heading="${escapeHtml(r.name)}" data-ref-tier="${g.tier}">
            <div class="nt-res-top">
              <span class="nt-res-code">${escapeHtml(r.num)}</span>
              <span class="nt-res-title">${escapeHtml(r.name)}</span>
              <span class="nt-res-badge">${escapeHtml(g.short)}</span>
            </div>
            ${snip ? `<span class="nt-res-snip">${escapeHtml(snip)}</span>` : ''}
          </a>`);
        if (rows.length >= 12) break;
      }
      if (rows.length >= 12) break;
    }
  }

  if (!rows.length) {
    return `<div class="nt-res-empty">No quick matches for “${escapeHtml(q)}”. Press <kbd>Enter</kbd> to search the full library.</div>`;
  }
  return rows.join('');
}

export function mountNewTabView(container: HTMLElement, opts: NewTabMountOptions): void {
  const isSplit = opts.surface === 'split';
  const inputId = `nt-${opts.surface}-input`;
  const usage = loadUsage();
  const { installedCfr, installedUsc, constInstalled, plawInstalled } = installedSets();
  const recent = mergedRecentProvisions({
    recent: loadRecentProvisions(),
    usage,
    installedCfr,
    installedUsc,
    constInstalled,
    plawInstalled,
  });

  const headHtml = isSplit
    ? ''
    : `
      <header class="nt-head">
        <div class="nt-eyebrow">NEW READER TAB</div>
        <h1 class="nt-title">Open a provision</h1>
        <p class="nt-sub">Jump directly to a citation, search across your installed federal frameworks, or pick up where you left off.</p>
      </header>`;

  container.innerHTML = `
    <div class="nt-desk${isSplit ? ' is-split' : ''}" data-nt-surface="${opts.surface}">
      ${headHtml}
      <form class="nt-omnibox" role="search" novalidate>
        <span class="nt-search-icon" aria-hidden="true">${icon('search')}</span>
        <input id="${inputId}" class="nt-input" type="search" placeholder="Search or enter a citation (29 CFR 1910.1200, 42 U.S.C. 1983, Art. I § 8)…" aria-label="Search or enter a citation" autocomplete="off" spellcheck="false">
        <span class="nt-cite-pill" hidden>Citation</span>
        <button type="submit" class="btn btn-sm nt-submit">Search</button>
      </form>
      <div class="nt-results" role="listbox" aria-label="Matching provisions" hidden></div>
      <div class="nt-sections">
        ${recentListHtml(recent)}
        ${pinnedListHtml()}
        ${frameworksGridHtml(recent)}
      </div>
    </div>`;

  const root = container.querySelector<HTMLElement>('.nt-desk');
  const form = root?.querySelector<HTMLFormElement>('.nt-omnibox');
  const input = root?.querySelector<HTMLInputElement>(`#${inputId}`);
  const citePill = root?.querySelector<HTMLElement>('.nt-cite-pill');
  const submitBtn = root?.querySelector<HTMLButtonElement>('.nt-submit');
  const resultsEl = root?.querySelector<HTMLElement>('.nt-results');
  const sectionsEl = root?.querySelector<HTMLElement>('.nt-sections');
  if (!root || !form || !input || !resultsEl || !sectionsEl) return;

  let timer: ReturnType<typeof setTimeout> | null = null;
  let searchAbort: AbortController | null = null;
  let activeIdx = -1;

  const setActive = (next: number) => {
    const items = [...resultsEl.querySelectorAll<HTMLElement>('.nt-res-row')];
    if (!items.length) { activeIdx = -1; return; }
    activeIdx = (next + items.length) % items.length;
    items.forEach((el, i) => {
      const on = i === activeIdx;
      el.classList.toggle('is-active', on);
      el.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    items[activeIdx]?.scrollIntoView({ block: 'nearest' });
  };

  const resetResults = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    if (searchAbort) { try { searchAbort.abort(); } catch { /* ignore */ } searchAbort = null; }
    activeIdx = -1;
    resultsEl.hidden = true;
    resultsEl.innerHTML = '';
    sectionsEl.hidden = false;
  };

  const triggerSelect = (href: string, meta?: NewTabSelectionMeta) => {
    resetResults();
    opts.onSelectHref(href, meta);
  };

  input.addEventListener('input', () => {
    const q = input.value.trim();
    const isCite = Boolean(q) && looksLikeCitation(q);
    if (citePill) citePill.hidden = !isCite;
    if (submitBtn) submitBtn.textContent = isCite ? 'Open' : 'Search';
    if (!q) {
      resetResults();
      return;
    }
    if (timer) clearTimeout(timer);
    if (searchAbort) { try { searchAbort.abort(); } catch { /* ignore */ } searchAbort = null; }
    activeIdx = -1;
    timer = setTimeout(async () => {
      if (!input.isConnected || !resultsEl.isConnected) return;
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      searchAbort = ctrl;
      try {
        const [resolved, data] = await Promise.all([
          isCite
            ? resolveCitation(q, state.currentTitle, { signal: ctrl?.signal }).catch(() => null)
            : Promise.resolve(null),
          fetchSearchResults('all', q, 10, { signal: ctrl?.signal }, SEARCH_INCLUDE).catch(() => null),
        ]);
        if (ctrl?.signal.aborted || !input.isConnected || !resultsEl.isConnected || input.value.trim() !== q) return;
        resultsEl.innerHTML = buildSearchResultsHtml(resolved, data, q);
        resultsEl.hidden = false;
        sectionsEl.hidden = true;
      } catch {
        if (!ctrl?.signal.aborted && root.isConnected) {
          resultsEl.innerHTML = `<div class="nt-res-empty">Couldn’t search right now. Press <kbd>Enter</kbd> to open full search.</div>`;
          resultsEl.hidden = false;
          sectionsEl.hidden = true;
        }
      }
    }, 160);
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && !resultsEl.hidden) {
      e.preventDefault();
      setActive(activeIdx + 1);
    } else if (e.key === 'ArrowUp' && !resultsEl.hidden) {
      e.preventDefault();
      setActive(activeIdx - 1);
    } else if (e.key === 'Escape' && input.value) {
      e.preventDefault();
      e.stopPropagation();
      input.value = '';
      if (citePill) citePill.hidden = true;
      if (submitBtn) submitBtn.textContent = 'Search';
      resetResults();
    }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const items = [...resultsEl.querySelectorAll<HTMLElement>('.nt-res-row')];
    if (!resultsEl.hidden && activeIdx >= 0 && items[activeIdx]) {
      const el = items[activeIdx]!;
      const href = el.dataset.ntHref || el.getAttribute('href');
      if (href) {
        triggerSelect(href, { label: el.dataset.ntLabel, heading: el.dataset.ntHeading });
        return;
      }
    }
    const q = input.value.trim();
    if (!q) {
      input.focus();
      return;
    }
    if (looksLikeCitation(q)) {
      try {
        const res = await resolveCitation(q, state.currentTitle);
        if (res?.outcome === 'resolved' && res.route) {
          triggerSelect(res.route, { label: res.citation || q });
          return;
        }
      } catch { /* fall through to search */ }
    }
    if (isSplit && items[0]?.dataset.ntHref) {
      triggerSelect(items[0].dataset.ntHref, { label: items[0].dataset.ntLabel, heading: items[0].dataset.ntHeading });
      return;
    }
    triggerSelect(`#/search?q=${encodeURIComponent(q)}`);
  });

  root.addEventListener('click', (e) => {
    if ((e as MouseEvent).metaKey || (e as MouseEvent).ctrlKey || (e as MouseEvent).shiftKey || (e as MouseEvent).altKey) return;
    const link = (e.target as Element | null)?.closest<HTMLElement>('[data-nt-href]');
    if (!link?.dataset.ntHref) return;
    e.preventDefault();
    triggerSelect(link.dataset.ntHref, {
      label: link.dataset.ntLabel,
      heading: link.dataset.ntHeading,
    });
  });

  requestAnimationFrame(() => {
    if (input.isConnected) input.focus({ preventScroll: true });
  });
}

export function renderMainNewTab(): void {
  document.title = 'New tab — FRAMEWORK';
  syncMainTabFromRoute({
    kind: 'empty',
    tier: 'local',
    title: 0,
    label: 'New tab',
    href: NEW_TAB_HREF,
  });
  mountNewTabView(dom.view, {
    surface: 'main',
    onSelectHref: (href) => {
      window.location.hash = href;
    },
  });
  enterView();
}
