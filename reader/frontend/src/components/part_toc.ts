import { RefTier, state, TreeNode } from '../state';
import { dedupeCfrFrontHtml, formatCfrSubpartHeader, formatCfrTocItem } from '../core/cfr_text';
import { loadProjects } from '../core/projects_store';
import { escapeHtml, icon, lsGet, plural } from '../dom';
import { loadUsage } from '../usage';

export const TOC_VIEW_KEY = 'tocViewMode';

export function getTocViewMode(): 'cards' | 'compact' {
  return lsGet(TOC_VIEW_KEY) === 'cards' ? 'cards' : 'compact';
}

export interface PartFrontData {
  part?: string;
  subparts?: Record<string, string>;
}

export interface PartTocBuildResult {
  sectionCount: number;
  activeCount: number;
  appendixCount: number;
  reservedCount: number;
  subpartCount: number;
  activeSubpartCount: number;
  firstActiveSectionId: string | null;
  atlasHtml: string;
  groupsHtml: string;
  partAuthHtml: string;
}

const COLLAPSED_PILL_LIMIT = 14;

export function buildPartTocView({
  partNode,
  front = { part: '', subparts: {} },
  titleNum = state.currentTitle,
  tier = 'cfr',
  isSplit = false,
}: {
  partNode: TreeNode;
  front?: PartFrontData;
  titleNum?: number;
  tier?: RefTier | string;
  isSplit?: boolean;
}): PartTocBuildResult {
  const usage = loadUsage();
  const projects = loadProjects();
  const pinnedMap = new Map<string, number>();
  for (const p of projects) {
    for (const s of p.sections || []) {
      if (Number(s.title) === Number(titleNum)) {
        pinnedMap.set(String(s.id), (pinnedMap.get(String(s.id)) || 0) + 1);
      }
    }
  }

  let sectionCount = 0;
  let activeCount = 0;
  let reservedCount = 0;
  let appendixCount = 0;
  let subpartCount = 0;
  let activeSubpartCount = 0;
  let firstActiveSectionId: string | null = null;

  type RawBlock =
    | { type: 'subpart'; child: TreeNode; children: TreeNode[]; anchorId: string; kicker: string; title: string; reserved: boolean }
    | { type: 'flat'; children: TreeNode[] };

  const rawBlocks: RawBlock[] = [];
  const prefix = isSplit ? 'sp-toc-grp-' : 'toc-grp-';
  const hrefFor = (secId: string) => `#/title/${titleNum}/section/${encodeURIComponent(secId)}`;

  const countNode = (s: TreeNode) => {
    sectionCount++;
    const isRes = Boolean(s.r);
    const isApp = s.t === 'appendix';
    if (isRes) {
      reservedCount++;
    } else if (isApp) {
      appendixCount++;
      if (!firstActiveSectionId && s.id) firstActiveSectionId = String(s.id);
    } else {
      activeCount++;
      if (!firstActiveSectionId && s.id) firstActiveSectionId = String(s.id);
    }
  };

  let flatRun: TreeNode[] = [];
  const flushFlat = () => {
    if (!flatRun.length) return;
    rawBlocks.push({ type: 'flat', children: flatRun });
    flatRun = [];
  };

  for (const child of partNode.c || []) {
    if (child.t === 'subpart' || child.t === 'subject_group') {
      flushFlat();
      const children = child.c || [];
      children.forEach(countNode);
      const hdr = formatCfrSubpartHeader(child.l, child.d);
      const anchorId = `${prefix}${subpartCount}`;
      subpartCount++;
      if (children.length > 0) activeSubpartCount++;
      rawBlocks.push({
        type: 'subpart',
        child,
        children,
        anchorId,
        kicker: hdr.kicker,
        title: hdr.title,
        reserved: hdr.reserved,
      });
    } else if (child.t === 'section' || child.t === 'appendix') {
      countNode(child);
      flatRun.push(child);
    }
  }
  flushFlat();

  const rowHtml = (s: TreeNode) => {
    const item = formatCfrTocItem(s);
    const uEntry = usage.s?.[`${titleNum}|${s.id}`];
    const isPinned = pinnedMap.has(String(s.id));
    const pinCount = pinnedMap.get(String(s.id)) || 0;
    const statusText = item.reserved
      ? ''
      : isPinned
        ? (pinCount > 1 ? `Pinned ×${pinCount}` : 'Pinned')
        : uEntry
          ? 'Visited'
          : '';
    const hay = `${item.code} ${s.id || ''} ${item.title} ${item.subtitle} ${isPinned ? 'pinned' : ''} ${uEntry ? 'visited read' : ''} ${item.isAppendix ? 'appendix' : ''} ${item.reserved ? 'reserved' : ''}`.toLowerCase();

    const canSplit = !isSplit && !item.reserved;
    return `
      <div class="lib-story cfr-sec-row${item.reserved ? ' is-dim is-reserved' : ''}${item.isAppendix ? ' is-appendix' : ''}${canSplit ? ' has-actions' : ''}" data-sec-id="${escapeHtml(s.id)}" data-hay="${escapeHtml(hay)}">
        <span class="story-code">${escapeHtml(item.code)}</span>
        <div class="story-body">
          <div class="story-head-line">
            <h4 class="story-name">${item.reserved
              ? `<span>${escapeHtml(item.title)}</span>`
              : `<a href="${hrefFor(String(s.id))}">${escapeHtml(item.title)}</a>`}</h4>
          </div>
          ${item.subtitle ? `<p class="story-dek">${escapeHtml(item.subtitle)}</p>` : ''}
        </div>
        <div class="story-foot">
          ${statusText ? `<span class="story-date">${escapeHtml(statusText)}</span>` : ''}
          ${canSplit
            ? `<span class="story-actions"><button type="button" class="lib-act toc-row-split" data-toc-split="${escapeHtml(s.id)}" title="Open ${escapeHtml(item.code)} side-by-side" aria-label="Open ${escapeHtml(item.code)} side-by-side">Side-by-side</button></span>`
            : ''}
        </div>
      </div>`;
  };

  let groupsHtml = '';
  for (const blk of rawBlocks) {
    if (blk.type === 'subpart') {
      if (!blk.children.length) {
        const resLabel = blk.title === 'Reserved' ? '[Reserved]' : `${blk.title} [Reserved]`;
        const resHay = `${blk.kicker} ${blk.title} reserved`.toLowerCase();
        groupsHtml += `
          <div class="cfr-subpart-reserved" id="${escapeHtml(blk.anchorId)}" data-subpart-reserved data-hay="${escapeHtml(resHay)}">
            <span class="const-ch-kicker">${escapeHtml(blk.kicker)}</span>
            <span class="cfr-subpart-res-title">${escapeHtml(resLabel)}</span>
            <span class="lib-desk-count">Reserved</span>
          </div>`;
        continue;
      }

      const count = blk.children.length;
      const subpartHay = `${blk.kicker} ${blk.title}`.toLowerCase();
      const activeItems = blk.children.filter(c => !c.r);
      const pills = activeItems.slice(0, COLLAPSED_PILL_LIMIT).map(c => {
        const info = formatCfrTocItem(c);
        const pillLabel = info.isAppendix ? info.code : info.code.replace(/^§\s*/, '');
        return `<a class="const-ch-pill" href="${hrefFor(String(c.id))}">${escapeHtml(pillLabel)}</a>`;
      }).join('');
      const morePill = activeItems.length > COLLAPSED_PILL_LIMIT
        ? `<span class="cfr-pill-more">+${activeItems.length - COLLAPSED_PILL_LIMIT}</span>`
        : '';

      const rawSubpartFront = front.subparts?.[String(blk.child.id)] || '';
      const cleanSubpartFront = dedupeCfrFrontHtml(rawSubpartFront);
      const noteHtml = cleanSubpartFront
        ? `<div class="cfr-subpart-note">
            <button type="button" class="inline-link cfr-subpart-note-btn" data-subpart-note-toggle aria-expanded="false">Subpart authority &amp; source</button>
            <div class="cfr-front-clean" hidden>${cleanSubpartFront}</div>
          </div>`
        : '';

      groupsHtml += `
        <section class="lib-desk is-chapter cfr-subpart-desk" id="${escapeHtml(blk.anchorId)}" data-ref-tier="${tier}" data-subpart-hay="${escapeHtml(subpartHay)}">
          <header class="lib-desk-header">
            <button type="button" class="lib-desk-toggle is-chapter-toggle" data-subpart-toggle="${escapeHtml(blk.anchorId)}" aria-expanded="true">
              <span class="const-ch-kicker">${escapeHtml(blk.kicker)}</span>
              <h3 class="lib-desk-name const-ch-title">${escapeHtml(blk.title)}</h3>
              <span class="const-ch-right">
                <span class="lib-desk-count" data-subpart-count="${count}">${escapeHtml(plural(count, 'section'))}</span>
                <span class="lib-desk-chev" aria-hidden="true">${icon('chevronDown')}</span>
              </span>
            </button>
          </header>
          <div class="const-ch-preview">
            <div class="const-ch-preview-clip">
              <div class="const-ch-preview-inner">
                <span></span>
                <div class="const-ch-preview-body">
                  <div class="const-ch-pills">${pills}${morePill}</div>
                </div>
              </div>
            </div>
          </div>
          <div class="lib-desk-panel">
            <div class="lib-stories cfr-subpart-list">
              ${blk.children.map(rowHtml).join('')}
              ${noteHtml}
            </div>
          </div>
        </section>`;
    } else {
      groupsHtml += `
        <div class="lib-stories is-flat cfr-flat-list" data-ref-tier="${tier}">
          ${blk.children.map(rowHtml).join('')}
        </div>`;
    }
  }

  const cleanPartFront = dedupeCfrFrontHtml(front.part);
  const partAuthHtml = cleanPartFront
    ? `<footer class="usc-credit-block cfr-part-auth is-foldable" aria-label="Authority and source">
        <div class="usc-credit-head">
          <span class="usc-credit-title">Authority &amp; Source</span>
          <button type="button" class="inline-link cfr-part-auth-toggle" data-part-auth-toggle aria-expanded="false">Show all</button>
        </div>
        <div class="usc-credit-body cfr-front-clean">${cleanPartFront}</div>
      </footer>`
    : '';

  return {
    sectionCount,
    activeCount,
    appendixCount,
    reservedCount,
    subpartCount,
    activeSubpartCount,
    firstActiveSectionId,
    atlasHtml: '',
    groupsHtml,
    partAuthHtml,
  };
}

export function positionCarousel(_carousel: HTMLElement | null | undefined): void {
  // Retired with thumbnail carousels; retained for caller compatibility.
}

export function initPartTocCarousels(
  _container: Element | null | undefined,
  _opts: { titleNum?: number; signal?: AbortSignal } = {},
): void {
  // Retired with thumbnail carousels; no background preview fetches are issued.
}

export function handlePartTocCarouselClick(
  e: Event,
  root: Element | null | undefined,
  _opts: { titleNum?: number; signal?: AbortSignal } = {},
): boolean {
  const t = e.target as Element | null;
  if (!t) return false;
  const scope = root || document;

  const subpartToggle = t.closest<HTMLButtonElement>('[data-subpart-toggle]');
  if (subpartToggle) {
    const desk = subpartToggle.closest<HTMLElement>('.cfr-subpart-desk');
    if (desk) {
      const collapsed = desk.classList.toggle('is-collapsed');
      subpartToggle.setAttribute('aria-expanded', String(!collapsed));
      const foldAll = scope.querySelector<HTMLButtonElement>('[data-part-fold-all]');
      if (foldAll) {
        const desks = [...scope.querySelectorAll<HTMLElement>('.cfr-subpart-desk')];
        const allCol = desks.length > 0 && desks.every(d => d.classList.contains('is-collapsed'));
        foldAll.textContent = allCol ? 'Expand all' : 'Collapse all';
      }
    }
    return true;
  }

  const foldAllBtn = t.closest<HTMLButtonElement>('[data-part-fold-all]');
  if (foldAllBtn) {
    const desks = [...scope.querySelectorAll<HTMLElement>('.cfr-subpart-desk')];
    const shouldExpand = desks.length > 0 && desks.every(d => d.classList.contains('is-collapsed'));
    for (const d of desks) {
      d.classList.toggle('is-collapsed', !shouldExpand);
      const btn = d.querySelector<HTMLButtonElement>('[data-subpart-toggle]');
      if (btn) btn.setAttribute('aria-expanded', String(shouldExpand));
    }
    foldAllBtn.textContent = shouldExpand ? 'Collapse all' : 'Expand all';
    return true;
  }

  const noteBtn = t.closest<HTMLButtonElement>('[data-subpart-note-toggle]');
  if (noteBtn) {
    const panel = noteBtn.parentElement?.querySelector<HTMLElement>('.cfr-front-clean');
    if (panel) {
      const nextOpen = panel.hidden;
      panel.hidden = !nextOpen;
      noteBtn.setAttribute('aria-expanded', String(nextOpen));
      noteBtn.textContent = nextOpen ? 'Hide subpart authority & source' : 'Subpart authority & source';
    }
    return true;
  }

  const authToggle = t.closest<HTMLButtonElement>('[data-part-auth-toggle]');
  if (authToggle) {
    const block = authToggle.closest<HTMLElement>('.cfr-part-auth');
    if (block) {
      const expanded = block.classList.toggle('is-expanded');
      authToggle.setAttribute('aria-expanded', String(expanded));
      authToggle.textContent = expanded ? 'Collapse' : 'Show all';
    }
    return true;
  }

  return false;
}

export function handlePartTocCarouselKeydown(
  _e: KeyboardEvent,
  _opts: { titleNum?: number; signal?: AbortSignal } = {},
): boolean {
  return false;
}
