import { state } from '../state';
import { fetchSearchResults, resolveCitation, ResolveResult } from '../api/client';
import { toggleChat } from '../components/chat';
import { commandItemsHtml, runCommand } from '../components/palette';
import { escapeHtml, safeHttpUrl } from '../dom';
import { FRAMEWORK_ORDER, frameworkGroups, looksLikeCitation, SEARCH_INCLUDE } from '../core/search_frameworks';
export { looksLikeCitation };
import type { SearchResponse } from '../state';
import { dom } from '../state_init';

/** Quick matches with no CFR title installed: up to three rows per installed framework, in
 *  authority-chain order, twelve at most. (With a CFR title the dropdown stays CFR-only.) */
const TYPEAHEAD_ROWS = 12;
const dolModeFor = (term: string): 'standard' | 'naics' | 'employer' =>
  /^\d{4}\.\d+/.test(term) ? 'standard' : /^\d{2,6}$/.test(term) ? 'naics' : 'employer';

/** A resolver row for the live search dropdown: open locally, pick a candidate, or official source. */
export function resolveHintHtml(res: ResolveResult | null, q: string): string {
  if (!res) return '';
  if (res.outcome === 'resolved' && res.route) {
    const citation = res.citation || q;
    const edition = res.edition ? ` — ${escapeHtml(String(res.edition))}` : '';
    const local = res.fetched_at ? ` — local copy${res.fetched_at.length >= 10 ? ` from ${escapeHtml(res.fetched_at.slice(0, 10))}` : ''}` : '';
    return `<a class="sd-item sd-resolved" href="${escapeHtml(res.route)}">
        <div class="sd-item-top">
          <span class="sd-label">Resolved</span>
          <span class="sd-item-title">${escapeHtml(citation)}</span>
          <span class="ref-badge">Open</span>
        </div>
        <span class="sd-snippet">Open in the reader${edition}${local}</span>
      </a>`;
  }
  if (res.outcome === 'ambiguous' && res.candidates?.length) {
    return res.candidates.slice(0, 3).map(c => {
      const href = c.route || `#/search?q=${encodeURIComponent(q)}`;
      return `<a class="sd-item sd-resolved" href="${escapeHtml(href)}">
          <div class="sd-item-top">
            <span class="sd-label">Multiple matches</span>
            <span class="sd-item-title">${escapeHtml(c.citation || c.urri || q)}</span>
            ${c.part ? `<span class="ref-badge">Part ${escapeHtml(String(c.part))}</span>` : ''}
          </div>
          <span class="sd-snippet">Pick this provision</span>
        </a>`;
    }).join('');
  }
  if (res.outcome === 'not_installed') {
    const citation = escapeHtml(res.citation || q);
    const url = safeHttpUrl(res.url || '');
    const href = url || '#/library';
    const attrs = url ? ' target="_blank" rel="noopener noreferrer"' : '';
    return `<a class="sd-item sd-resolved sd-external" href="${escapeHtml(href)}"${attrs}>
        <div class="sd-item-top">
          <span class="sd-label">Not installed</span>
          <span class="sd-item-title">${citation}</span>
          <span class="ref-badge">${url ? 'Official source' : 'Library'}</span>
        </div>
        <span class="sd-snippet">${url ? 'Not in the local copy — open at the official source' : 'Not installed — open the Library to download it'}</span>
      </a>`;
  }
  return '';
}
export function frameworkTypeaheadHtml(data: SearchResponse): string {
  const groups = frameworkGroups(data);
  const total = groups.reduce((n, g) => n + g.total, 0);
  const picked: string[] = [];
  for (const k of FRAMEWORK_ORDER) {
    const g = groups.find(x => x.key === k);
    if (!g) continue;
    for (const r of g.rows.slice(0, 3)) {
      if (picked.length >= TYPEAHEAD_ROWS) break;
      const i = picked.length;
      const snip = r.snippet.replace(/[\x02\x03]/g, '');
      picked.push(`
        <a class="sd-item" id="sd-opt-${i}" role="option" data-ref-tier="${g.tier}" href="${escapeHtml(r.href)}">
          <div class="sd-item-top">
            <span class="sd-label">${escapeHtml(r.num)}</span>
            <span class="sd-item-title">${escapeHtml(r.name)}</span>
            <span class="ref-badge">${escapeHtml(g.short)}</span>
          </div>
          ${snip ? `<span class="sd-snippet">${escapeHtml(snip)}</span>` : ''}
        </a>`);
    }
  }
  if (!picked.length) return '<div class="sd-list"><div class="sd-empty">No quick matches. Press <kbd>Enter</kbd> to search the full text.</div></div>';
  return `<div class="sd-list">${picked.join('')}</div><div class="sd-footer"><kbd>Enter</kbd> All ${total.toLocaleString()} results<span class="sd-hint">Type <kbd>&gt;</kbd> for commands</span></div>`;
}

// --- Live Search Dropdown ---
state.searchTimer = null;
state.sdActive = -1;
let searchAbort: AbortController | null = null;
let sdCloseTimer: ReturnType<typeof setTimeout> | null = null;

function isDropdownOpen(): boolean {
  return !dom.searchDropdown.hidden && dom.searchDropdown.classList.contains('is-open');
}

function setDropdownOpen(open: boolean): void {
  if (sdCloseTimer !== null) {
    clearTimeout(sdCloseTimer);
    sdCloseTimer = null;
  }
  if (open) {
    const wasHidden = dom.searchDropdown.hidden;
    dom.searchDropdown.hidden = false;
    dom.search.setAttribute('aria-expanded', 'true');
    if (wasHidden) void dom.searchDropdown.offsetWidth;
    document.body.classList.add('search-open');
    dom.searchDropdown.classList.add('is-open');
    return;
  }
  document.body.classList.remove('search-open');
  dom.searchDropdown.classList.remove('is-open');
  dom.search.setAttribute('aria-expanded', 'false');
  dom.search.removeAttribute('aria-activedescendant');
  state.sdActive = -1;
  if (dom.searchDropdown.hidden) return;
  const noMotion = document.documentElement.dataset.motion === 'none'
    || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (noMotion) {
    dom.searchDropdown.hidden = true;
    return;
  }
  sdCloseTimer = setTimeout(() => {
    sdCloseTimer = null;
    if (!dom.searchDropdown.classList.contains('is-open')) {
      dom.searchDropdown.hidden = true;
    }
  }, 200);
}

export function moveSdActive(delta: number): void {
  const items = [...dom.searchDropdown.querySelectorAll<HTMLElement>('.sd-item')];
  if (!isDropdownOpen() || !items.length) return;
  const active = state.sdActive ?? -1;
  state.sdActive = (active + delta + items.length) % items.length;
  items.forEach((el, i) => {
    const on = i === state.sdActive;
    el.classList.toggle('active', on);
    if (on) {
      if (!el.id) el.id = `sd-opt-${i}`;
      dom.search.setAttribute('aria-activedescendant', el.id);
    }
  });
  items[state.sdActive]?.scrollIntoView({ block: 'nearest' });
}

dom.search.addEventListener('input', () => {
  if (state.searchTimer) clearTimeout(state.searchTimer);
  if (searchAbort) { try { searchAbort.abort(); } catch { /* ignore */ } searchAbort = null; }
  state.sdActive = -1;
  const q = dom.search.value.trim();
  if (!q) {
    setDropdownOpen(false);
    return;
  }
  if (q.startsWith('>')) {
    dom.searchDropdown.innerHTML = commandItemsHtml(q.slice(1));
    setDropdownOpen(true);
    moveSdActive(1);
    return;
  }
  if (/^dol:/i.test(q)) {
    const term = q.slice(4).trim();
    const mode = dolModeFor(term);
    dom.searchDropdown.innerHTML = term
      ? `<div class="sd-list"><a class="sd-item sd-dol-hint" href="#/news?cat=enforcement&dol_q=${encodeURIComponent(term)}&dol_mode=${mode}">
           <div class="sd-item-top">
             <span class="sd-label">DOL Archive</span>
             <span class="sd-item-title">Search live OSHA inspections for “${escapeHtml(term)}”</span>
           </div>
           <span class="sd-snippet">Press <kbd>Enter</kbd> to query DOL Open Data API v4 (no network calls while typing)</span>
         </a></div><div class="sd-footer">Press <kbd>Enter</kbd> to run live DOL search</div>`
      : `<div class="sd-list"><div class="sd-empty">Type an employer, NAICS, or 29 CFR section after <code>dol:</code> and press <kbd>Enter</kbd>.</div></div><div class="sd-footer">DOL Open Data API v4</div>`;
    setDropdownOpen(true);
    return;
  }
  state.searchTimer = setTimeout(async () => {
    searchAbort = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const ctrl = searchAbort;
    try {
      const citeLike = looksLikeCitation(q);
      const resolvedPromise = citeLike
        ? resolveCitation(q, state.currentTitle, { signal: ctrl?.signal }).catch(() => null)
        : Promise.resolve(null);
      if (state.noTitles) {
        const data = await fetchSearchResults('all', q, TYPEAHEAD_ROWS, { signal: ctrl?.signal }, SEARCH_INCLUDE);
        if (ctrl?.signal?.aborted || dom.search.value.trim() !== q) return;
        const resolved = await resolvedPromise;
        if (ctrl?.signal?.aborted || dom.search.value.trim() !== q) return;
        const hint = resolveHintHtml(resolved, q);
        const body = frameworkTypeaheadHtml(data);
        dom.searchDropdown.innerHTML = hint
          ? body.replace('<div class="sd-list">', `<div class="sd-list">${hint}`)
          : body;
        setDropdownOpen(true);
        return;
      }
      const data = await fetchSearchResults(state.currentTitle, q, 12, { signal: ctrl?.signal });
      const resolved = await resolvedPromise;
      if (ctrl?.signal?.aborted || dom.search.value.trim() !== q) return;
      const hint = resolveHintHtml(resolved, q);
      if (!data.results || data.results.length === 0) {
        dom.searchDropdown.innerHTML = hint
          ? `<div class="sd-list">${hint}</div><div class="sd-footer">Press <kbd>Enter</kbd> to search the full text<span class="sd-hint">Type <kbd>&gt;</kbd> for commands</span></div>`
          : `<div class="sd-list"><div class="sd-empty">No quick matches. Press <kbd>Enter</kbd> to search the full text.</div></div><div class="sd-footer"><span class="sd-hint">Type <kbd>&gt;</kbd> for commands</span></div>`;
      } else {
        const items = data.results.map((r, i) => {
          const snip = (r.snippet || '').replace(/[\x02\x03]/g, '');
          const rTitle = r.title || state.currentTitle;
          return `
            <a class="sd-item" id="sd-opt-${i}" role="option" data-ref-tier="cfr" href="#/title/${rTitle}/section/${encodeURIComponent(r.id)}">
              <div class="sd-item-top">
                <span class="sd-label">${escapeHtml(r.label)}</span>
                <span class="sd-item-title">${escapeHtml(r.title_label || r.title)}</span>
                <span class="ref-badge">${rTitle} CFR</span>
              </div>
              ${snip ? `<span class="sd-snippet">${escapeHtml(snip)}</span>` : ''}
            </a>
          `;
        }).join('');
        dom.searchDropdown.innerHTML = `<div class="sd-list">${hint}${items}</div><div class="sd-footer"><kbd>Enter</kbd> All ${Number(data.total).toLocaleString()} results<span class="sd-hint">Type <kbd>&gt;</kbd> for commands</span></div>`;
      }
      setDropdownOpen(true);
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') return;
      setDropdownOpen(false);
    }
  }, 180);
});

dom.search.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    const items = dom.searchDropdown.querySelectorAll<HTMLElement>('.sd-item');
    const active = state.sdActive ?? -1;
    if (isDropdownOpen() && active >= 0 && items[active]) {
      const cmd = items[active].dataset.cmd;
      setDropdownOpen(false);
      dom.search.blur();
      if (cmd || dom.search.value.trim().startsWith('>')) dom.search.value = '';
      if (cmd) { runCommand(cmd); return; }
      const href = items[active].getAttribute('href');
      if (href) window.location.hash = href;
      setDropdownOpen(false);
      dom.search.blur();
      return;
    }
    setDropdownOpen(false);
    const q = dom.search.value.trim();
    if (/^dol:/i.test(q)) {
      const term = q.slice(4).trim();
      if (term) {
        const mode = dolModeFor(term);
        dom.search.blur();
        window.location.hash = `#/news?cat=enforcement&dol_q=${encodeURIComponent(term)}&dol_mode=${mode}`;
      }
      return;
    }
    if (q && !q.startsWith('>')) {
      if (looksLikeCitation(q)) {
        dom.search.blur();
        setDropdownOpen(false);
        void resolveCitation(q, state.currentTitle).then(res => {
          if (res?.outcome === 'resolved' && res.route) window.location.hash = res.route;
          else window.location.hash = `#/search?q=${encodeURIComponent(q)}`;
        }).catch(() => {
          window.location.hash = `#/search?q=${encodeURIComponent(q)}`;
        });
        return;
      }
      window.location.hash = `#/search?q=${encodeURIComponent(q)}`;
    }
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (isDropdownOpen()) {
      e.preventDefault();
      moveSdActive(e.key === 'ArrowDown' ? 1 : -1);
    }
  } else if (e.key === 'Escape') {
    setDropdownOpen(false);
  }
});

dom.searchDropdown.addEventListener('click', (e) => {
  const target = e.target as Element | null;
  const item = target?.closest<HTMLElement>('.sd-cmd');
  if (!item) {
    if (target?.closest('.sd-item, .sd-dol-hint')) setDropdownOpen(false);
    return;
  }
  setDropdownOpen(false);
  dom.search.value = '';
  if (item.dataset.cmd) { e.preventDefault(); runCommand(item.dataset.cmd); }
});

document.getElementById('main-search-scrim')?.addEventListener('click', () => {
  setDropdownOpen(false);
});

document.addEventListener('click', (e) => {
  const t = e.target as Node | null;
  if (!dom.search.contains(t) && !dom.searchDropdown.contains(t)) {
    setDropdownOpen(false);
  }
});

document.addEventListener('keydown', (e) => {
  const active = document.activeElement as HTMLElement | null;
  const typing = active && (/^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName) || active.isContentEditable);
  if ((e.key === '/' && !typing) || ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'k')) {
    if (dom.search.disabled) return;
    e.preventDefault();
    dom.search.focus();
    dom.search.select();
  } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'j' || (e.shiftKey && e.key.toLowerCase() === 'k'))) {
    e.preventDefault();
    toggleChat();
  }
});
