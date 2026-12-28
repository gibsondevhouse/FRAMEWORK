import { getJSON } from '../api/client';
import {
  congressYears, lawHref, lawShort, ordinal, PlawLawRow, PlawStatus, plawCounts, plawJob, plawLibHref, plawScope,
  splitLawTypes,
} from '../core/plaw';
import {
  PLAW_LANDMARK_LAWS, PLAW_POPULAR_NAMES, groupCongressLawsByPeriod, plawLandmarkHref,
  plawPopularName, validPlawDate,
} from '../core/plaw_text';
import { landmarksCarouselHtml } from '../components/landmarks_carousel';
import { tabLeadHtml } from '../components/page_shell';
import { plural } from '../components/sidebar';
import { shortDate, statPill } from '../components/ui';
import { fmt } from '../usage';
import { escapeHtml, icon } from '../dom';
import { canManage } from '../core/hosted';
import { libDeskHtml } from './library_usc';

// --- Library → Public Laws tab (#/library/plaw[/{congress}]) ---
// Before install: what Public Laws are and two downloads (this Congress, or every Congress
// GovInfo has in USLM, the 113th on). After: Landmark Enactments carousel, even 7-tile
// Congress strip with years + counts, chronological session accordions with popular act
// names, Statutes at Large citations, Collapse all / Expand all, and cross-Congress FTS.

const MB_PER_CONGRESS = 32;

function jobLine(): string {
  const j = plawJob();
  return j ? statPill('busy', j.state === 'running' ? (j.phase || 'Downloading') : 'Queued') : '';
}

export function plawTabCounts(st: PlawStatus | null): { countLabel: string; sub: string } {
  if (!st?.installed) return { countLabel: 'Not installed', sub: 'Laws as Congress passed them' };
  const n = plawCounts(st).size;
  return { countLabel: `${fmt(st.law_count)} laws`, sub: n ? `${n} ${n === 1 ? 'Congress' : 'Congresses'} — since the ${ordinal(Math.min(...plawCounts(st).keys()))}` : 'No laws yet' };
}

/** Horizontal auto-scrolling shelf of landmark Public Laws (3:2 landscape, lead card 20% larger). */
export function plawLandmarksHtml(st: PlawStatus): string {
  const instSet = new Set(plawCounts(st).keys());
  const instKey = [...instSet].sort((a, b) => a - b).join(',');
  const items = PLAW_LANDMARK_LAWS.map(lm => ({
    label: lm.label,
    cite: lm.cite,
    why: lm.why,
    href: plawLandmarkHref(lm, instSet),
  }));
  return landmarksCarouselHtml({
    id: 'plaw-landmarks',
    ariaLabel: 'Landmark enactments',
    heading: 'Landmark enactments',
    refTier: 'usc',
    instKey,
    items,
  });
}

function congressTiles(st: PlawStatus, selected: number): string {
  const counts = plawCounts(st);
  const tiles: string[] = [];
  for (let c = st.current_congress; c >= st.first_congress; c--) {
    const n = counts.get(c);
    const on = c === selected;
    const tip = `${ordinal(c)} Congress (${congressYears(c)})${n == null ? ' — Not downloaded' : ` — ${fmt(n)} laws`}`;
    tiles.push(`<a class="plaw-cong${on ? ' is-on' : ''}${n == null ? ' is-missing' : ''}" href="${plawLibHref(c)}" title="${escapeHtml(tip)}"${on ? ' aria-current="page"' : ''}>
        <span class="plaw-cong-top">
          <span class="plaw-cong-num">${ordinal(c)}</span>
          <span class="plaw-cong-count">${n == null ? '—' : fmt(n)}</span>
        </span>
        <span class="plaw-cong-years">${n == null ? 'Not downloaded' : congressYears(c)}</span>
      </a>`);
  }
  return `<nav class="plaw-congs" aria-label="Congresses">${tiles.join('')}</nav>`;
}

function lawRow(l: PlawLawRow): string {
  const popular = plawPopularName(l.id);
  const official = l.title || 'Untitled law';
  const dateStr = validPlawDate(l.approved_date);
  const statusText = [l.bill, l.statute, dateStr ? shortDate(dateStr) : ''].filter(Boolean).join(' — ');
  const hay = `${lawShort(l)} ${l.congress}-${l.number} ${popular} ${official} ${l.bill || ''} ${l.statute || ''}`.toLowerCase();
  const titleBody = popular
    ? `<span class="const-row-body"><span class="lib-name">${escapeHtml(popular)}</span><span class="const-clauses">${escapeHtml(official)}</span></span>`
    : `<span class="lib-name">${escapeHtml(official)}</span>`;
  return `<a class="lib-row is-plaw-row" href="${lawHref(l.id)}" data-hay="${escapeHtml(hay)}">
      <span class="lib-main"><span class="lib-num">${escapeHtml(lawShort(l))}</span>${titleBody}</span>
      <span class="lib-status">${escapeHtml(statusText)}</span>
    </a>`;
}

function previewPills(laws: PlawLawRow[]): string {
  const popular = laws.filter(l => Boolean(plawPopularName(l.id)));
  const rest = laws.filter(l => !plawPopularName(l.id));
  const chosen = [...popular, ...rest].slice(0, 10).sort((a, b) => b.number - a.number);
  return chosen.map(l => {
    const pop = plawPopularName(l.id);
    const tip = `${lawShort(l)} — ${pop || l.title || 'Untitled law'}`;
    return `<button type="button" class="const-ch-pill${pop ? ' is-installed' : ''}" data-const-jump="${escapeHtml(lawHref(l.id))}" title="${escapeHtml(tip)}">${escapeHtml(lawShort(l))}</button>`;
  }).join('');
}

export function plawChapterKeys(sel: number, laws: PlawLawRow[] | null): string[] {
  if (!laws || !laws.length) return [];
  const { public: pub, private: pvt } = splitLawTypes(laws);
  const keys = groupCongressLawsByPeriod(sel, pub).map(g => g.key);
  if (pvt.length) keys.push(`plaw:${sel}:private`);
  return keys;
}

/** The selected Congress's laws grouped into chronological session chapters (+ Private Laws). */
function lawListHtml(sel: number, laws: PlawLawRow[], collapsedDesks: Set<string>): string {
  if (!laws.length) return '<p class="lib-none">No laws yet in this Congress.</p>';
  const { public: pub, private: pvt } = splitLawTypes(laws);
  const periodGroups = groupCongressLawsByPeriod(sel, pub);
  const parts = periodGroups.map(g => libDeskHtml({
    key: g.key,
    chapter: true,
    kicker: g.kicker,
    name: g.title,
    ariaLabel: g.ariaLabel,
    count: g.laws.length,
    unit: 'law',
    summary: g.summary,
    previewPillsHtml: previewPills(g.laws),
    bodyHtml: g.laws.map(lawRow).join(''),
    collapsed: collapsedDesks.has(g.key),
  }));
  if (pvt.length) {
    const pvtKey = `plaw:${sel}:private`;
    parts.push(libDeskHtml({
      key: pvtKey,
      chapter: true,
      kicker: 'Private Laws',
      name: 'Individual Relief & Private Acts',
      ariaLabel: 'Private laws',
      count: pvt.length,
      unit: 'private law',
      summary: 'Individual relief statutes enacted for named persons or claims rather than general public application.',
      previewPillsHtml: previewPills(pvt),
      bodyHtml: pvt.map(lawRow).join(''),
      collapsed: collapsedDesks.has(pvtKey),
    }));
  }
  return parts.join('');
}

interface PlawSearchHit extends PlawLawRow {
  snippet?: string | null;
  exact?: boolean;
}

interface PlawSearchResponse {
  installed: boolean;
  total: number;
  results: PlawSearchHit[];
}

let plawFtsTimer: ReturnType<typeof setTimeout> | null = null;
let plawFtsAbort: AbortController | null = null;
let plawFtsSeq = 0;

/** Debounced `/api/plaw/search` fallback across every installed Congress and full statutory text. */
export function schedulePlawFtsSearch(opts: {
  query: string;
  ftsEl: HTMLElement | null;
  noneEl: HTMLElement | null;
  localCount: number;
  selectedCongress: number;
  installedCongresses?: Set<number>;
}): void {
  const { query, ftsEl, noneEl, localCount, selectedCongress, installedCongresses } = opts;
  if (plawFtsTimer !== null) {
    clearTimeout(plawFtsTimer);
    plawFtsTimer = null;
  }
  if (plawFtsAbort) {
    plawFtsAbort.abort();
    plawFtsAbort = null;
  }
  const q = query.trim();
  const seq = ++plawFtsSeq;
  if (!ftsEl || q.length < 3) {
    if (ftsEl) {
      ftsEl.hidden = true;
      ftsEl.innerHTML = '';
    }
    return;
  }

  plawFtsTimer = setTimeout(async () => {
    const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
    plawFtsAbort = ac;
    try {
      const data = await getJSON<PlawSearchResponse>(
        `/api/plaw/search?q=${encodeURIComponent(q)}&limit=8`,
        ac ? { signal: ac.signal } : undefined,
      );
      if (seq !== plawFtsSeq || !ftsEl.isConnected) return;
      const results = data.results || [];
      const qWords = q.toLowerCase().split(/\s+/).filter(Boolean);
      const popMatches: PlawSearchHit[] = [];
      const seenIds = new Set<string>();
      for (const [id, name] of Object.entries(PLAW_POPULAR_NAMES)) {
        const hay = `${id} pub. l. ${id} ${name}`.toLowerCase();
        if (qWords.every(w => hay.includes(w))) {
          const [cgStr, numStr] = id.split('-');
          const cg = Number(cgStr);
          const num = Number(numStr);
          if (cg && num && (!installedCongresses || installedCongresses.has(cg))) {
            seenIds.add(id);
            popMatches.push({
              id,
              congress: cg,
              law_type: 'public',
              number: num,
              citation: `Public Law ${cg}-${num}`,
              statute: null,
              title: name,
              approved_date: null,
              bill: null,
              snippet: null,
              exact: true,
            });
          }
        }
      }
      const merged: PlawSearchHit[] = [...popMatches];
      for (const r of results) {
        if (!seenIds.has(r.id)) {
          seenIds.add(r.id);
          merged.push(r);
        }
      }
      const shownHits = merged.slice(0, 8);
      if (!shownHits.length) {
        ftsEl.hidden = true;
        ftsEl.innerHTML = '';
        if (noneEl) noneEl.hidden = localCount > 0;
        return;
      }
      const matchTotal = Math.max(data.total || 0, shownHits.length);
      ftsEl.innerHTML = `<section class="const-fts" aria-label="Matches across all installed Congresses">
          <div class="const-fts-head">
            <h3 class="const-fts-title">Matches across all installed Congresses</h3>
            <span class="const-fts-meta">${escapeHtml(`${matchTotal} ${matchTotal === 1 ? 'match' : 'matches'}`)}</span>
          </div>
          <div class="const-fts-list">
            ${shownHits.map(r => {
              const title = plawPopularName(r.id) || r.title || 'Untitled law';
              const snip = r.snippet
                ? escapeHtml(r.snippet).replace(/\x02/g, '<mark>').replace(/\x03/g, '</mark>')
                : '';
              const congBadge = r.congress !== selectedCongress
                ? `<span class="const-fts-kind">${escapeHtml(`${ordinal(r.congress)} Congress`)}</span>`
                : '';
              return `<a class="const-fts-row" href="${lawHref(r.id)}">
                <span class="const-fts-top">
                  <span class="const-fts-cite">${escapeHtml(lawShort(r))}</span>
                  <span class="const-fts-unit">${escapeHtml(title)}</span>
                  ${congBadge}
                </span>
                ${snip ? `<span class="const-fts-snip">${snip}</span>` : ''}
              </a>`;
            }).join('')}
          </div>
        </section>`;
      ftsEl.hidden = false;
      if (noneEl) noneEl.hidden = true;
    } catch {
      /* ignore aborted or failed background search */
    }
  }, 180);
}

export function plawTabHtml(
  st: PlawStatus | null,
  congress: number | null,
  laws: PlawLawRow[] | null,
  filter: string,
  collapsedDesks: Set<string> = new Set(),
  manageBtnHtml = '',
): string {
  if (!st) return `<div class="empty-state"><h2>Public Laws didn’t load</h2><p>Reload the page to try again.</p></div>`;
  const job = jobLine();
  const span = st.current_congress - st.first_congress + 1;
  if (!st.installed) {
    return `
      ${tabLeadHtml({
        refTier: 'usc',
        kickerHtml: `Not installed — About ${MB_PER_CONGRESS} MB per Congress`,
        title: 'Public Laws',
        subHtml: `Individual acts of Congress as enacted, linked to the sections they amend in the U.S. Code. Available from the ${ordinal(st.first_congress)} Congress (2013) onward.`,
        actionsHtml: job || (canManage() ? `<button type="button" class="btn btn-accent" data-act="plaw-download" data-congresses="${st.current_congress}">${icon('download')} Download the ${ordinal(st.current_congress)} Congress</button>`
          + `<button type="button" class="btn" data-act="plaw-download" data-congresses="all">Every Congress (about ${span * MB_PER_CONGRESS} MB)</button>` : ''),
      })}
      <div class="plaw-explain">
        <p><strong>What you get.</strong> Every public law with its title, originating bill, signing date, Statutes at Large citation, and full text readable section by section.</p>
        <p><strong>How it connects.</strong> The U.S. Code shows law as it stands today. Public Laws show what each act changed and when, linking back to the sections it amended.</p>
      </div>`;
  }
  const counts = plawCounts(st);
  const sel = plawSelected(st, congress);
  const scope = plawScope(st);
  const missing = !counts.has(sel);
  const newest = st.meta.built_at ? shortDate(st.meta.built_at.slice(0, 10)) : '';
  const kicker = `${fmt(st.law_count)} laws across ${counts.size} ${counts.size === 1 ? 'Congress' : 'Congresses'}`;
  const split = laws ? splitLawTypes(laws) : null;
  const toolsMeta = split
    ? `${ordinal(sel)} Congress (${congressYears(sel)}) — ${plural(split.public.length, 'public law')}${split.private.length ? `, ${fmt(split.private.length)} private` : ''}`
    : `${ordinal(sel)} Congress (${congressYears(sel)})`;
  const chapterKeys = plawChapterKeys(sel, laws);
  const allCollapsed = chapterKeys.length > 0 && chapterKeys.every(k => collapsedDesks.has(k));
  const lead = tabLeadHtml({
    refTier: 'usc',
    kickerHtml: escapeHtml(kicker),
    title: 'Public Laws',
    subHtml: escapeHtml([
      scope?.follow ? 'New Congresses added automatically' : '',
      newest ? `Updated ${newest}` : '',
      'Open a law to read it section by section and follow changes into the U.S. Code.',
    ].filter(Boolean).join(' — ')),
    actionsHtml: job || (`<a class="btn" href="#/law/">${icon('info')} Info</a>`
      + (canManage() ? `<button type="button" class="btn lib-icon-btn" data-act="plaw-update" aria-label="Check for updates" title="Check for updates">${icon('refresh')}</button>${manageBtnHtml}` : '')),
  });
  const body = missing
    ? `<div class="empty-state"><h2>The ${ordinal(sel)} Congress isn’t downloaded</h2>
        ${canManage() ? `<p>Add it to read its laws (about ${MB_PER_CONGRESS} MB).</p>
        ${job || `<p><button type="button" class="btn btn-accent" data-act="plaw-add" data-congress="${sel}">${icon('download')} Add the ${ordinal(sel)} Congress</button></p>`}`
        : '<p>An administrator has not installed this Congress on this server.</p>'}
      </div>`
    : `<div class="lib-tools">
        <input class="lib-filter" id="lib-filter" type="search" placeholder="Filter laws, acts, numbers, or search all Congresses…" aria-label="Filter laws" autocomplete="off" spellcheck="false" value="${escapeHtml(filter)}">
        <div class="lib-tools-right">
          <span class="lib-tools-meta">${escapeHtml(toolsMeta)}</span>
          ${chapterKeys.length ? `<button type="button" class="inline-link const-fold-all" data-const-fold-all aria-label="${allCollapsed ? 'Expand all chapters' : 'Collapse all chapters'}">${allCollapsed ? 'Expand all' : 'Collapse all'}</button>` : ''}
        </div>
      </div>
      <div class="lib-list" id="lib-list" data-ref-tier="usc">${laws ? lawListHtml(sel, laws, collapsedDesks) : '<p class="lib-none">Loading laws…</p>'}</div>
      <div id="plaw-fts-box" class="const-fts-wrap" hidden></div>
      <div class="lib-none" id="lib-none" aria-live="polite" hidden>No law matches. Try words from its title, a popular act name (“CHIPS”, “CARES”), a number (“118-5”), or a bill (“H.R. 3746”).</div>`;
  return `${lead}${plawLandmarksHtml(st)}${congressTiles(st, sel)}${body}`;
}

/** The congresses a rebuild should hold once `add` is included (the stored scope plus it). */
export function plawScopeWith(st: PlawStatus | null, add: number): number[] {
  const have = new Set([...(plawScope(st)?.congresses || []), ...plawCounts(st).keys()]);
  have.add(add);
  return [...have].sort((a, b) => a - b);
}

/** The Congress the tab shows: the one asked for when it's in range, else the newest installed. */
export function plawSelected(st: PlawStatus | null, congress: number | null): number {
  if (!st) return congress || 0;
  if (congress && congress >= st.first_congress && congress <= st.current_congress) return congress;
  const counts = plawCounts(st);
  return counts.size ? Math.max(...counts.keys()) : st.current_congress;
}
