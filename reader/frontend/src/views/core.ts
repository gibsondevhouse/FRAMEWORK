import { state, TreeNode } from '../state';
import { fetchTitleReferences, fetchTitlesSnapshot } from '../api/client';
import { cleanCfrHeading } from '../core/cfr_text';
import { incompleteTitleNotice } from '../core/integrity';
import { isStale } from '../core/library_meta';
import { onView } from '../core/view_dispatch';
import { ensureFollows, followButtonHtml } from '../core/follows';
import { HOME_CONTENT } from '../data/home_content';
import { updateChatContext } from '../components/chat';
import {
  agencyInfo, clearTreeSelection, ensureTreeLoaded, plural,
} from '../components/sidebar';
import { setViewHead } from '../components/view_head';
import { cleanInlineLabel, enterView, escapeHtml, icon, skeletonHtml } from '../dom';
import { openPanel } from '../nav';
import { dom } from '../state_init';
import { fmt, loadUsage, titleHref, visitedCountFor } from '../usage';
import { shortDate, statPill } from '../components/ui';
import { AlmanacReferencesResponse, refUi, updateRefHubDom } from './ref_almanac';

export { HOME_CONTENT };

interface MostCitedItem {
  id: string;
  label?: string;
  title?: string;
  cited_by_count: number;
}

interface TitleRefsExtended extends AlmanacReferencesResponse {
  most_cited?: MostCitedItem[];
  most_cited_total?: number;
}

interface CfrChapterPart {
  id: string;
  label: string;
  name: string;
  secCount: number;
  subpartCount: number;
  hay: string;
}

interface CfrChapterGroup {
  key: string;
  kicker: string;
  name: string;
  range: string;
  parts: CfrChapterPart[];
  totalSections: number;
  hay: string;
}

const CHAPTER_PARTS_PREVIEW_LIMIT = 30;
const COLLAPSED_PILL_LIMIT = 14;

function countLeafSections(node: TreeNode | null | undefined): number {
  if (!node) return 0;
  if (node.t === 'section' || node.t === 'appendix') return node.r ? 0 : 1;
  let total = 0;
  for (const ch of node.c || []) total += countLeafSections(ch);
  return total;
}

function countSubparts(partNode: TreeNode | null | undefined): number {
  return (partNode?.c || []).filter(
    ch => (ch.t === 'subpart' || ch.t === 'subject_group') && !ch.r && countLeafSections(ch) > 0,
  ).length;
}

function buildPartItem(partNode: TreeNode, chapterHay: string): CfrChapterPart | null {
  if (partNode.r) return null;
  const id = String(partNode.id || '').trim();
  if (!id) return null;
  const secCount = countLeafSections(partNode);
  if (!secCount) return null;
  const rawName = cleanInlineLabel(partNode.d || '');
  const name = cleanCfrHeading(rawName, id);
  const label = `Part ${id}`;
  const hay = `${label} ${id} ${name} ${chapterHay}`.toLowerCase();
  return {
    id,
    label,
    name,
    secCount,
    subpartCount: countSubparts(partNode),
    hay,
  };
}

function collectChapterGroups(root: TreeNode | null | undefined, titleNum: number): CfrChapterGroup[] {
  if (!root) return [];
  const groups: CfrChapterGroup[] = [];
  const seenKeys = new Set<string>();

  const uniqueKey = (raw: string): string => {
    let k = raw || 'group';
    let i = 2;
    while (seenKeys.has(k)) { k = `${raw}-${i++}`; }
    seenKeys.add(k);
    return k;
  };

  const collectParts = (node: TreeNode, chapterHay: string, out: CfrChapterPart[]): void => {
    if (node.r) return;
    if (node.t === 'part') {
      const item = buildPartItem(node, chapterHay);
      if (item) out.push(item);
      return;
    }
    for (const ch of node.c || []) collectParts(ch, chapterHay, out);
  };

  const walk = (node: TreeNode): void => {
    if (!node || node.r) return;
    if (node.t === 'chapter') {
      const info = agencyInfo(node);
      const kicker = info.code;
      const name = cleanCfrHeading(info.name) || kicker;
      const chapterHay = `${kicker} ${name} ${node.id || ''}`.toLowerCase();
      const parts: CfrChapterPart[] = [];
      for (const ch of node.c || []) collectParts(ch, chapterHay, parts);
      if (parts.length) {
        groups.push({
          key: uniqueKey(`ch-${String(node.id || kicker)}`),
          kicker,
          name,
          range: info.range,
          parts,
          totalSections: parts.reduce((sum, p) => sum + p.secCount, 0),
          hay: chapterHay,
        });
      }
      return;
    }
    if (node.t === 'part') {
      const fallback = groups.find(g => g.key === `title-${titleNum}-parts`);
      const item = buildPartItem(node, `title ${titleNum}`);
      if (!item) return;
      if (fallback) {
        fallback.parts.push(item);
        fallback.totalSections += item.secCount;
      } else {
        groups.push({
          key: uniqueKey(`title-${titleNum}-parts`),
          kicker: `Title ${titleNum}`,
          name: 'Parts',
          range: '',
          parts: [item],
          totalSections: item.secCount,
          hay: `title ${titleNum} parts`,
        });
      }
      return;
    }
    // Check if a subtitle holds parts directly (no nested chapter nodes).
    if (node.t === 'subtitle') {
      const hasChildChapters = (node.c || []).some(c => c.t === 'chapter' && !c.r);
      if (!hasChildChapters) {
        const info = agencyInfo(node);
        const kicker = info.code;
        const name = cleanCfrHeading(info.name) || kicker;
        const chapterHay = `${kicker} ${name} ${node.id || ''}`.toLowerCase();
        const parts: CfrChapterPart[] = [];
        for (const ch of node.c || []) collectParts(ch, chapterHay, parts);
        if (parts.length) {
          groups.push({
            key: uniqueKey(`sub-${String(node.id || kicker)}`),
            kicker,
            name,
            range: info.range,
            parts,
            totalSections: parts.reduce((sum, p) => sum + p.secCount, 0),
            hay: chapterHay,
          });
        }
        return;
      }
    }
    for (const ch of node.c || []) walk(ch);
  };

  walk(root);
  return groups;
}

function resumeActionHtml(titleNum: number): string {
  const usage = loadUsage();
  const recent = Object.entries(usage.s || {})
    .map(([key, e]) => {
      const pipe = key.indexOf('|');
      if (pipe < 0 || !e) return null;
      return { title: Number(key.slice(0, pipe)), id: key.slice(pipe + 1), ...e };
    })
    .filter((e): e is NonNullable<typeof e> => Boolean(e && e.title === titleNum && e.id))
    .sort((a, b) => (b.t || 0) - (a.t || 0))[0];

  if (recent) {
    const href = titleHref(titleNum, 'section/' + encodeURIComponent(recent.id) + (recent.u ? '/' + encodeURIComponent(recent.u) : ''));
    const label = cleanInlineLabel(recent.l || `§ ${recent.id}`);
    return `<a class="btn btn-sm btn-accent title-resume" href="${href}">${icon('book')} Continue in Title ${titleNum}: ${escapeHtml(label)}</a>`;
  }

  const groups = collectChapterGroups(state.treeData, titleNum);
  const firstPart = groups[0]?.parts[0];
  if (firstPart) {
    return `<a class="btn btn-sm btn-accent title-resume" href="${titleHref(titleNum, 'part/' + encodeURIComponent(firstPart.id))}">Start reading ${icon('chevronRight')}</a>`;
  }
  return '';
}

function renderPartRowHtml(titleNum: number, p: CfrChapterPart, hidden = false): string {
  const href = titleHref(titleNum, `part/${encodeURIComponent(p.id)}`);
  const metaParts = [plural(p.secCount, 'section')];
  if (p.subpartCount) metaParts.push(plural(p.subpartCount, 'subpart'));
  return `
    <div class="lib-story cfr-part-row" data-cfr-part-hay="${escapeHtml(p.hay)}"${hidden ? ' hidden' : ''}>
      <span class="story-code">${escapeHtml(p.label)}</span>
      <div class="story-body">
        <div class="story-head-line">
          <h4 class="story-name"><a href="${href}">${escapeHtml(p.name || p.label)}</a></h4>
        </div>
        <p class="story-dek">${escapeHtml(metaParts.join(' · '))}</p>
      </div>
      <div class="story-foot">
        <span class="story-date">${fmt(p.secCount)} §</span>
        <span class="story-actions">
          <a class="lib-act" href="${href}">Open ${icon('chevronRight')}</a>
        </span>
      </div>
    </div>`;
}

function chaptersDirectoryHtml(titleNum: number): string {
  const groups = collectChapterGroups(state.treeData, titleNum);
  if (!groups.length) {
    return `
      <div class="ts-sec-flag">
        <span class="ts-flag-label">Chapters &amp; Parts</span>
        <span class="ts-flag-meta">Loading structure…</span>
      </div>
      <div class="cfr-ts-empty">${skeletonHtml('list', 'Loading chapters and parts…')}</div>`;
  }

  const totalParts = groups.reduce((s, g) => s + g.parts.length, 0);
  const q = refUi.partQ.trim().toLowerCase();
  const isFiltering = Boolean(q);
  const allCollapsed = groups.length > 0 && groups.every(g => refUi.collapsedChapters.has(g.key));

  const sectionsHtml = groups.map(g => {
    const matchedParts = q ? g.parts.filter(p => p.hay.includes(q)) : g.parts;
    const chHidden = isFiltering && matchedParts.length === 0;
    const collapsed = !isFiltering && refUi.collapsedChapters.has(g.key);
    const expandedList = refUi.expandedPartLists.has(g.key);
    const visibleParts = g.parts.slice(0, CHAPTER_PARTS_PREVIEW_LIMIT);
    const overflowParts = g.parts.slice(CHAPTER_PARTS_PREVIEW_LIMIT);
    const hasOverflow = overflowParts.length > 0;
    const countLabel = isFiltering
      ? `${plural(matchedParts.length, 'part')}`
      : `${plural(g.parts.length, 'part')} · ${fmt(g.totalSections)} §`;

    const pills = g.parts.slice(0, COLLAPSED_PILL_LIMIT).map(p =>
      `<a class="const-ch-pill" href="${titleHref(titleNum, 'part/' + encodeURIComponent(p.id))}">${escapeHtml(p.id)}</a>`,
    ).join('');
    const morePill = g.parts.length > COLLAPSED_PILL_LIMIT
      ? `<span class="cfr-pill-more">+${g.parts.length - COLLAPSED_PILL_LIMIT}</span>`
      : '';

    const partRowsVisible = visibleParts.map(p =>
      renderPartRowHtml(titleNum, p, isFiltering && !p.hay.includes(q)),
    ).join('');
    const partRowsOverflow = hasOverflow
      ? `<div class="cfr-parts-overflow${expandedList ? ' is-expanded' : ''}" data-cfr-overflow="${escapeHtml(g.key)}">
          ${overflowParts.map(p => renderPartRowHtml(titleNum, p, isFiltering && !p.hay.includes(q))).join('')}
        </div>
        <button type="button" class="inline-link cfr-parts-expand" data-cfr-parts-expand="${escapeHtml(g.key)}" aria-expanded="${expandedList}">
          ${expandedList ? `Show first ${CHAPTER_PARTS_PREVIEW_LIMIT} parts` : `Show all ${g.parts.length} parts (+${overflowParts.length} more)`}
        </button>`
      : '';

    return `
      <section class="lib-desk is-chapter cfr-ch-desk${collapsed ? ' is-collapsed' : ''}${isFiltering ? ' is-filtering' : ''}" data-cfr-ch-key="${escapeHtml(g.key)}"${chHidden ? ' hidden' : ''}>
        <header class="lib-desk-header">
          <button type="button" class="lib-desk-toggle is-chapter-toggle" data-cfr-ch-toggle="${escapeHtml(g.key)}" aria-expanded="${!collapsed}">
            <span class="const-ch-kicker">${escapeHtml(g.kicker)}</span>
            <h3 class="lib-desk-name const-ch-title">${escapeHtml(g.name)}</h3>
            <span class="const-ch-right">
              <span class="lib-desk-count">${escapeHtml(countLabel)}</span>
              <span class="lib-desk-chev" aria-hidden="true">${icon('chevronDown')}</span>
            </span>
          </button>
        </header>
        <div class="const-ch-preview">
          <div class="const-ch-preview-clip">
            <div class="const-ch-preview-inner">
              <span></span>
              <div class="const-ch-preview-body">
                ${g.range ? `<p class="const-ch-summary">Parts ${escapeHtml(g.range)}</p>` : ''}
                <div class="const-ch-pills">${pills}${morePill}</div>
              </div>
            </div>
          </div>
        </div>
        <div class="lib-desk-panel">
          <div class="lib-stories cfr-ch-parts">
            ${partRowsVisible}
            ${partRowsOverflow}
          </div>
        </div>
      </section>`;
  }).join('');

  const visibleCount = isFiltering
    ? groups.reduce((s, g) => s + g.parts.filter(p => p.hay.includes(q)).length, 0)
    : totalParts;

  return `
    <div class="ts-sec-flag cfr-ts-dir-head">
      <div class="cfr-ts-dir-title">
        <span class="ts-flag-label">Chapters &amp; Parts</span>
        <span class="ts-flag-meta" id="cfr-ts-dir-meta">${isFiltering ? `${visibleCount} of ${totalParts} parts shown` : `${plural(groups.length, 'chapter')} · ${plural(totalParts, 'part')}`}</span>
      </div>
      <div class="cfr-ts-dir-tools">
        <input type="search" class="search-filter-input cfr-ts-filter" id="cfr-ts-filter" value="${escapeHtml(refUi.partQ)}" placeholder="Filter chapters or parts…" aria-label="Filter chapters and parts" autocomplete="off" spellcheck="false">
        ${groups.length >= 2 ? `<button type="button" class="inline-link cfr-ts-fold-all" data-cfr-ts-fold-all>${allCollapsed ? 'Expand all' : 'Collapse all'}</button>` : ''}
      </div>
    </div>
    <div class="cfr-ts-groups" id="cfr-ts-groups">${sectionsHtml}</div>
    <p class="cfr-ts-empty muted" id="cfr-ts-empty"${visibleCount > 0 ? ' hidden' : ''}>No chapters or parts match that filter.</p>`;
}

function applyPartFilterDom(titleNum: number): void {
  const groups = collectChapterGroups(state.treeData, titleNum);
  const q = refUi.partQ.trim().toLowerCase();
  const isFiltering = Boolean(q);
  const totalParts = groups.reduce((s, g) => s + g.parts.length, 0);
  let visibleParts = 0;

  for (const desk of dom.view.querySelectorAll<HTMLElement>('.cfr-ch-desk')) {
    const key = desk.dataset.cfrChKey || '';
    const g = groups.find(x => x.key === key);
    if (!g) continue;
    let grpShown = 0;
    for (const row of desk.querySelectorAll<HTMLElement>('.cfr-part-row')) {
      const hay = row.dataset.cfrPartHay || '';
      const show = !isFiltering || hay.includes(q);
      row.hidden = !show;
      if (show) { grpShown++; visibleParts++; }
    }
    desk.classList.toggle('is-filtering', isFiltering);
    const collapsed = !isFiltering && refUi.collapsedChapters.has(key);
    desk.classList.toggle('is-collapsed', collapsed);
    desk.hidden = isFiltering && grpShown === 0;
    const toggle = desk.querySelector<HTMLButtonElement>('[data-cfr-ch-toggle]');
    if (toggle) toggle.setAttribute('aria-expanded', String(!collapsed));
    const cnt = desk.querySelector('.lib-desk-count');
    if (cnt) {
      cnt.textContent = isFiltering
        ? `${plural(grpShown, 'part')}`
        : `${plural(g.parts.length, 'part')} · ${fmt(g.totalSections)} §`;
    }
  }

  const metaEl = document.getElementById('cfr-ts-dir-meta');
  if (metaEl) {
    metaEl.textContent = isFiltering
      ? `${visibleParts} of ${totalParts} parts shown`
      : `${plural(groups.length, 'chapter')} · ${plural(totalParts, 'part')}`;
  }
  const emptyEl = document.getElementById('cfr-ts-empty');
  if (emptyEl) emptyEl.hidden = !isFiltering || visibleParts > 0;
}

function renderMostCitedHtml(data: TitleRefsExtended, titleNum: number): string {
  const list = (data && data.most_cited) || [];
  if (!list.length) return '';
  return `
    <div class="ts-rail-head">
      <span class="hm-kicker">Most-cited in Title ${titleNum}</span>
      <span class="ts-rail-count">${fmt(data.most_cited_total || list.length)} sections</span>
    </div>
    <ol class="ts-cited-list">
      ${list.slice(0, 5).map((s, idx) => `
        <li>
          <a class="ts-cited-row" href="${titleHref(titleNum, 'section/' + encodeURIComponent(s.id))}">
            <span class="ts-cited-rank">${idx + 1}</span>
            <span class="ts-cited-body">
              <span class="ts-cited-num">${escapeHtml(s.label || '§ ' + s.id)}</span>
              <span class="ts-cited-name">${escapeHtml(s.title || '')}</span>
            </span>
            <span class="ts-cited-cites">${plural(s.cited_by_count, 'cite')}</span>
          </a>
        </li>`).join('')}
    </ol>`;
}

function renderMastheadStatusHtml(titleNum: number): string {
  const libRow = (state.navLibData && state.navLibData.titles || []).find(x => x.title === titleNum);
  if (libRow && isStale(libRow)) return statPill('stale', 'Update available', { bare: true });
  if (state.metaInfo.partial) return statPill('partial', 'Partial install', { bare: true });
  return statPill('synced', 'Installed', { bare: true });
}

export async function renderHome(): Promise<void> {
  state.currentSection = null;
  state.currentPart = null;
  state.currentPlaw = null;
  clearTreeSelection();
  updateChatContext();

  const titleNum = state.currentTitle;
  const seq = state.routeSeq;
  if (refUi.title !== titleNum) {
    refUi.title = titleNum;
    refUi.beat = 'front';
    refUi.cat = 'all';
    refUi.q = '';
    refUi.expanded = false;
    refUi.hubOpen = false;
    refUi.partQ = '';
    refUi.collapsedChapters = new Set();
    refUi.expandedPartLists = new Set();
  }

  document.title = `Title ${titleNum} — FRAMEWORK`;
  setViewHead('');

  const snapRow = state.homeSnapshot?.titles?.find(x => x.title === titleNum);
  const rawName = state.metaInfo.name || snapRow?.name || '';
  const name = cleanCfrHeading(rawName);
  const content = HOME_CONTENT[titleNum];
  const tagline = content?.tagline
    || snapRow?.summary
    || `Read, search, and research Title ${titleNum} of the Code of Federal Regulations.`;
  const count = Number(state.metaInfo.section_count || 0);
  const readCount = visitedCountFor(titleNum);
  const edLabel = state.metaInfo.edition ? `Edition ${shortDate(state.metaInfo.edition) || state.metaInfo.edition}` : '';
  const incomplete = incompleteTitleNotice(state.metaInfo);
  const sep = '<span class="sep" aria-hidden="true">—</span>';

  dom.view.innerHTML = `
    <div class="ts-front">
      <header class="const-doc-head cfr-ts-head ts-masthead home-hero">
        <div class="doc-kicker" data-ref-tier="cfr">
          <a href="#/library/cfr">Regulations</a>${sep}<span data-cfr-ts-desk>${titleNum} CFR${snapRow?.desk ? ` · ${escapeHtml(snapRow.desk)}` : ''}</span>${edLabel ? `${sep}<span>${escapeHtml(edLabel)}</span>` : ''}${count ? `${sep}<span>${fmt(count)} sections</span>` : ''}${readCount ? `${sep}<span>${fmt(readCount)} read</span>` : ''}${sep}${renderMastheadStatusHtml(titleNum)}
        </div>
        <h1 class="const-unit-title">
          <span class="const-title-eyebrow cfr-title-eyebrow">TITLE ${titleNum} · CODE OF FEDERAL REGULATIONS</span>
          <span class="const-title-name">${escapeHtml(name || `Title ${titleNum}`)}</span>
        </h1>
        <p class="const-doc-deck">
          <span>${escapeHtml(tagline)}</span>
          <span class="const-doc-cite">${titleNum} CFR</span>
        </p>
        <div class="doc-actions">
          <span id="cfr-ts-resume-slot">${resumeActionHtml(titleNum)}</span>
          <button type="button" class="btn btn-sm" id="home-open-contents">${icon('book')} Contents</button>
          ${followButtonHtml('cfr', String(titleNum), 'btn btn-sm fd-follow-btn')}
          <a class="btn btn-sm" href="#/library/${titleNum}">Title in Library</a>
        </div>
        ${incomplete ? `<p class="ts-incomplete" role="note">${icon('help')}<span>${escapeHtml(incomplete)} <a href="#/library/${titleNum}">Update it in the Library</a> or see <a href="#/settings/integrity">Data integrity</a>.</span></p>` : ''}
      </header>

      <section id="ts-main-slot" class="ts-section cfr-ts-dir" aria-label="Chapters and parts">
        ${chaptersDirectoryHtml(titleNum)}
      </section>

      <section class="ref-hub ts-almanac${refUi.hubOpen ? ' is-open' : ' is-collapsed'}" id="ts-almanac" aria-label="References and authorities">
        <button type="button" class="ref-hub-toggle" id="ref-hub-toggle" aria-expanded="${refUi.hubOpen}" aria-controls="ref-hub-panel">
          <span class="ref-hub-toggle-left">
            <span class="ts-flag-label">References &amp; Authorities</span>
            <span class="ref-total-pill" id="ref-total-count">Indexing…</span>
          </span>
          <span class="lib-desk-chev" aria-hidden="true">${icon('chevronDown')}</span>
        </button>
        <div class="ref-hub-panel" id="ref-hub-panel">
          <div class="ref-hub-panel-clip">
            <div class="ts-cited-block" id="ts-cited-slot">
              <div class="ts-rail-head"><span class="hm-kicker">Most-cited in Title ${titleNum}</span></div>
              ${skeletonHtml('lines')}
            </div>
            <div id="ref-web-ibr-wrap">
              <p class="ref-hub-sub">Standards organizations, incorporated consensus standards, federal portals, and external authorities cited across Title ${titleNum}.</p>
              <div class="ref-controls">
                <div class="ref-cats" id="ref-cats-slot" role="group" aria-label="Filter by category"></div>
                <input type="search" class="search-filter-input ref-search" id="ref-filter" value="${escapeHtml(refUi.q)}" placeholder="Filter domains, standards, or citing sections…" aria-label="Filter references" autocomplete="off" spellcheck="false">
              </div>
              <div id="ref-list-slot">${skeletonHtml('list', 'Indexing references…')}</div>
            </div>
            <div id="ref-colophon-slot" class="ts-colophon" hidden></div>
          </div>
        </div>
      </section>
    </div>`;

  enterView();
  void ensureFollows();

  const signal = state.routeAbort?.signal;

  if (!state.treeData) {
    try {
      await ensureTreeLoaded();
      if (seq !== state.routeSeq) return;
      const mainSlot = document.getElementById('ts-main-slot');
      if (mainSlot) mainSlot.innerHTML = chaptersDirectoryHtml(titleNum);
      const resumeSlot = document.getElementById('cfr-ts-resume-slot');
      if (resumeSlot && !resumeSlot.firstElementChild) {
        resumeSlot.innerHTML = resumeActionHtml(titleNum);
      }
    } catch { /* keep graceful empty state */ }
  }

  if (!snapRow) {
    fetchTitlesSnapshot({ signal }).then(snap => {
      if (!snap || seq !== state.routeSeq) return;
      state.homeSnapshot = snap;
      const row = snap.titles?.find(x => x.title === titleNum);
      if (!row) return;
      const deckSpan = dom.view.querySelector('.cfr-ts-head .const-doc-deck > span:first-child');
      if (!content && row.summary && deckSpan) deckSpan.textContent = row.summary;
      const crumbSpan = dom.view.querySelector('[data-cfr-ts-desk]');
      if (row.desk && crumbSpan) crumbSpan.textContent = `${titleNum} CFR · ${row.desk}`;
    }).catch(() => {});
  }

  let refData: TitleRefsExtended | null = null;
  try {
    refData = (await fetchTitleReferences(titleNum, { signal })) as TitleRefsExtended;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') return;
  }
  if (seq !== state.routeSeq) return;

  const citedSlot = document.getElementById('ts-cited-slot');
  if (refData) {
    if (citedSlot) {
      const citedHtml = renderMostCitedHtml(refData, titleNum);
      if (citedHtml) citedSlot.innerHTML = citedHtml;
      else citedSlot.hidden = true;
    }
    updateRefHubDom(refData, titleNum);
  } else {
    if (citedSlot) citedSlot.hidden = true;
    const listEl = document.getElementById('ref-list-slot');
    if (listEl) listEl.innerHTML = '<div class="ref-empty">Couldn’t load references for this title.</div>';
  }
}

onView('input', (e) => {
  const inp = e.target as HTMLInputElement | null;
  if (!inp || !dom.view.querySelector('.ts-front')) return;
  if (inp.id === 'cfr-ts-filter') {
    refUi.partQ = inp.value;
    applyPartFilterDom(state.currentTitle);
    return;
  }
  if (inp.id === 'ref-filter' && dom.view.querySelector('.ref-hub')) {
    refUi.q = inp.value;
    refUi.expanded = false;
    const data = state.refsCache.get(state.currentTitle) as AlmanacReferencesResponse | undefined;
    if (data) updateRefHubDom(data, state.currentTitle);
  }
});

onView('click', (e) => {
  if (!dom.view.querySelector('.ts-front')) return;
  const t = e.target as Element | null;
  if (!t) return;

  if (t.closest('#home-open-contents')) {
    openPanel('reader', { focus: true });
    return;
  }

  const hubToggle = t.closest<HTMLButtonElement>('#ref-hub-toggle');
  if (hubToggle) {
    refUi.hubOpen = !refUi.hubOpen;
    const hub = document.getElementById('ts-almanac');
    if (hub) {
      hub.classList.toggle('is-open', refUi.hubOpen);
      hub.classList.toggle('is-collapsed', !refUi.hubOpen);
    }
    hubToggle.setAttribute('aria-expanded', String(refUi.hubOpen));
    return;
  }

  const chToggle = t.closest<HTMLElement>('[data-cfr-ch-toggle]');
  if (chToggle) {
    const key = chToggle.dataset.cfrChToggle || '';
    if (key) {
      if (refUi.collapsedChapters.has(key)) refUi.collapsedChapters.delete(key);
      else refUi.collapsedChapters.add(key);
      const desk = chToggle.closest<HTMLElement>('.cfr-ch-desk');
      const collapsed = refUi.collapsedChapters.has(key);
      if (desk) desk.classList.toggle('is-collapsed', collapsed);
      chToggle.setAttribute('aria-expanded', String(!collapsed));
      const foldAll = dom.view.querySelector<HTMLButtonElement>('[data-cfr-ts-fold-all]');
      if (foldAll) {
        const desks = [...dom.view.querySelectorAll<HTMLElement>('.cfr-ch-desk')];
        const allCol = desks.length > 0 && desks.every(d => d.classList.contains('is-collapsed'));
        foldAll.textContent = allCol ? 'Expand all' : 'Collapse all';
      }
    }
    return;
  }

  const foldAllBtn = t.closest<HTMLButtonElement>('[data-cfr-ts-fold-all]');
  if (foldAllBtn) {
    const desks = [...dom.view.querySelectorAll<HTMLElement>('.cfr-ch-desk')];
    const shouldExpand = desks.length > 0 && desks.every(d => refUi.collapsedChapters.has(d.dataset.cfrChKey || ''));
    for (const d of desks) {
      const key = d.dataset.cfrChKey || '';
      if (!key) continue;
      if (shouldExpand) refUi.collapsedChapters.delete(key);
      else refUi.collapsedChapters.add(key);
      d.classList.toggle('is-collapsed', !shouldExpand);
      const btn = d.querySelector<HTMLButtonElement>('[data-cfr-ch-toggle]');
      if (btn) btn.setAttribute('aria-expanded', String(shouldExpand));
    }
    foldAllBtn.textContent = shouldExpand ? 'Collapse all' : 'Expand all';
    return;
  }

  const expandParts = t.closest<HTMLButtonElement>('[data-cfr-parts-expand]');
  if (expandParts) {
    const key = expandParts.dataset.cfrPartsExpand || '';
    if (key) {
      const isExp = refUi.expandedPartLists.has(key);
      if (isExp) refUi.expandedPartLists.delete(key);
      else refUi.expandedPartLists.add(key);
      const nowExp = !isExp;
      const box = dom.view.querySelector<HTMLElement>(`.cfr-parts-overflow[data-cfr-overflow="${CSS.escape(key)}"]`);
      if (box) box.classList.toggle('is-expanded', nowExp);
      expandParts.setAttribute('aria-expanded', String(nowExp));
      const groups = collectChapterGroups(state.treeData, state.currentTitle);
      const g = groups.find(x => x.key === key);
      if (g) {
        const extra = Math.max(0, g.parts.length - CHAPTER_PARTS_PREVIEW_LIMIT);
        expandParts.textContent = nowExp
          ? `Show first ${CHAPTER_PARTS_PREVIEW_LIMIT} parts`
          : `Show all ${g.parts.length} parts (+${extra} more)`;
      }
    }
    return;
  }

  if (!dom.view.querySelector('.ref-hub')) return;
  const catBtn = t.closest<HTMLElement>('[data-ref-cat]');
  if (catBtn && catBtn.dataset.refCat) {
    refUi.cat = catBtn.dataset.refCat;
    refUi.expanded = false;
    const data = state.refsCache.get(state.currentTitle) as AlmanacReferencesResponse | undefined;
    if (data) updateRefHubDom(data, state.currentTitle);
    return;
  }
  if (t.closest('#ref-show-all')) {
    refUi.expanded = true;
    const data = state.refsCache.get(state.currentTitle) as AlmanacReferencesResponse | undefined;
    if (data) updateRefHubDom(data, state.currentTitle);
  }
});
