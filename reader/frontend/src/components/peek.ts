import { ConstitutionUnitData, SectionDocData, SplitState, state, TransferJob, TreeNode, UscSectionData } from '../state';
import {
  cachePeekSection, fetchPartFront, fetchSectionCached, fetchSectionRaw, fetchTitleTree,
  fetchUscSection, getJSON, setBoundedCache, titleTreeCache,
} from '../api/client';
import { pollJobs } from '../api/jobs';
import { CONST_JOB_KEY, cleanConstUnitText, constCitation, constHref, constUnitName, constUnitSubhead } from '../core/constitution';
import { on } from '../core/events';
import { canManage } from '../core/hosted';
import { extractUscStatusAndNotePreview, parseLegalRefHref, ParsedLegalRef } from '../core/legal_ref';
import { lawHref, lawShort, ordinal, plawCounts, plawJob, PlawLawDetail, PlawStatus, PlawText } from '../core/plaw';
import {
  CONST_TIER, constSectionRef, DEFAULT_TIER, PLAW_TIER, plawSectionRef, projectsWith,
  USC_TIER, uscSectionRef, WorkspaceSectionRef,
} from '../core/projects_store';
import { uscCite } from '../core/usc_label';
import { uscTitleSummary } from '../core/usc_text';
import { cleanInlineLabel, escapeHtml, findPartInTree, icon, safeHttpUrl, showToast } from '../dom';
import { dom } from '../state_init';
import { USC_JOB_BASE, UscCatalog, uscJobFor } from '../views/library_usc';
import { openPinMenu } from './pin_pop';
import { scrollToAnchor } from './rail';
import { citePop, citePopEl, checkLocalCfrTarget, normalizeCfrTarget, openCfrDownloadCard, targetHashFor } from './cfr_resolver';
import { openMainReaderTab } from './reader_tabs';
import { openSplitPane } from './split_pane';
import { dockModel } from './transfer_dock';
import { transferTrackHtml } from './ui';
import { bindFigureOrientationHandler, findParagraphElement, highlightTarget, openFigureModal, parseCfrHref } from '../views/doc_utils';

interface HoverSplitSpec extends Partial<SplitState> {
  kind?: 'section' | 'part';
  title: number;
  sectionId?: string;
  partId?: string;
}

interface HoverContext {
  root: HTMLElement;
  triggerEl?: Element | null;
  jumpPara?: string;
  jumpAnchor?: string;
  split?: HoverSplitSpec | null;
  pinRef?: WorkspaceSectionRef | null;
}

interface FrameworkDlContext {
  kind: 'usc' | 'const' | 'plaw' | 'fr';
  trigger: Element;
  root: HTMLElement;
  interactive: boolean;
  uscTitle?: number;
  section?: string;
  externalUrl?: string;
  unitId?: string;
  congress?: number;
  lawId?: string;
  unit?: string | null;
  frHref?: string;
  frVol?: string;
  frPage?: string;
}

interface PendingFrameworkDownload {
  kind: 'usc' | 'const' | 'plaw' | 'fr';
  title?: number;
  section?: string;
  unitId?: string;
  lawId?: string;
  unit?: string | null;
  fromHash: string;
}

interface FrSearchMatch {
  document_number: string;
  title?: string;
  abstract?: string | null;
  snippet?: string | null;
  citation?: string | null;
  publication_date?: string | null;
}

export { parseLegalRefHref };
export type { ParsedLegalRef };

type ParsedHrefTarget =
  | { kind: 'section'; title: number; section: string; para?: string | null; unit?: string | null }
  | { kind: 'part'; title: number; part: string };

const MAX_FRAMEWORK_PEEK_CACHE = 40;
const uscPeekCache = new Map<string, UscSectionData>();
const constPeekCache = new Map<string, ConstitutionUnitData>();
const plawPeekCache = new Map<string, { law: PlawLawDetail; text: PlawText | null }>();
const frPeekCache = new Map<string, FrSearchMatch | null>();
const pendingFrameworkDownloads = new Map<number, PendingFrameworkDownload>();
let uscCatalogCache: UscCatalog | null = null;
let uscCatalogPromise: Promise<UscCatalog | null> | null = null;
let activeFrameworkDlCtx: FrameworkDlContext | null = null;

function parseTriggerLegalRef(trigger: Element, rootTitle: number): ParsedLegalRef | null {
  return parseLegalRefHref(trigger.getAttribute('href'), {
    rootTitle,
    linkText: cleanInlineLabel(trigger.textContent),
    isLocalUscClass: trigger.classList.contains('xref-usc-local'),
    installedUscTitles: (state.installedUscTitles || []).map(u => u.title),
    installedCfrTitles: (state.installedTitles || []).map(t => t.title),
    constitutionInstalled: Boolean(state.installedFrameworks?.constitution || state.currentConstUnit),
  });
}

function getUscCatalogOnce(): Promise<UscCatalog | null> {
  if (uscCatalogCache) return Promise.resolve(uscCatalogCache);
  if (!uscCatalogPromise) {
    uscCatalogPromise = getJSON<UscCatalog>('/api/usc/catalog?appendix=true')
      .then((c) => {
        uscCatalogCache = c;
        return c;
      })
      .catch(() => null)
      .finally(() => { uscCatalogPromise = null; });
  }
  return uscCatalogPromise;
}

function activeConstJob(): TransferJob | null {
  return [state.jobs?.current, ...(state.jobs?.queued || [])].find(
    j => Boolean(j && (j.title === CONST_JOB_KEY || String(j.kind || '').startsWith('const'))),
  ) || null;
}

function activeFrJob(): TransferJob | null {
  return [state.jobs?.current, ...(state.jobs?.queued || [])].find(
    j => Boolean(j && (j.kind === 'fr-build' || j.kind === 'fr-update')),
  ) || null;
}

function jobProgressHtml(job: TransferJob): string {
  const m = dockModel(job);
  const pctText = m.pct == null ? '' : ` — ${m.pct}%`;
  const isQueued = job.state === 'queued';
  return `
    <div class="resolver-progress" data-res-job="${job.id}">
      <div class="resolver-progress-head">
        <span class="stat-dot is-busy" aria-hidden="true"></span>
        <span>${escapeHtml(isQueued ? `Queued — ${job.label}` : `${m.label}${pctText}`)}</span>
      </div>
      ${transferTrackHtml(m.pct)}
      <p class="resolver-note">Downloading in background — will open automatically when ready.</p>
    </div>`;
}

function firstActiveSection(node: TreeNode | null | undefined): TreeNode | null {
  if (!node) return null;
  if (node.t === 'section' && node.id && !node.r) return node;
  for (const child of node.c || []) {
    const hit = firstActiveSection(child);
    if (hit) return hit;
  }
  return null;
}

let hoverTimer: ReturnType<typeof setTimeout> | null = null;
let closeTimer: ReturnType<typeof setTimeout> | null = null;
let hoverTarget: Element | null = null;
let hoverAbort: AbortController | null = null;
let lastHoverContext: HoverContext | null = null;

function cancelHoverTimers(): void {
  if (hoverTimer !== null) clearTimeout(hoverTimer);
  hoverTimer = null;
  if (closeTimer !== null) clearTimeout(closeTimer);
  closeTimer = null;
}

function scheduleCloseHover(): void {
  if (closeTimer !== null) clearTimeout(closeTimer);
  closeTimer = setTimeout(() => {
    if (citePop.isOpen() && !citePop.isInteractive()) {
      citePop.close(false);
    }
    hoverTarget = null;
  }, 180);
}

function clipText(txt: string | null | undefined, max = 380): string {
  const s = (txt || '').replace(/\s+/g, ' ').trim();
  return s.length <= max ? s : s.slice(0, max - 1).trimEnd() + '…';
}

function extractBranchSnippet(root: Element, paraEl: Element | null | undefined): string {
  if (!paraEl) return '';
  const all = [...root.querySelectorAll('.reg-p')];
  const idx = all.indexOf(paraEl);
  const lvlM = /\blvl-(\d+)\b/.exec(paraEl.className);
  const baseLvl = lvlM ? Number(lvlM[1]) : 0;
  const parts = [paraEl.textContent || ''];
  if (idx >= 0 && baseLvl > 0 && (paraEl.textContent || '').trim().length < 220) {
    for (let i = idx + 1; i < Math.min(all.length, idx + 3); i++) {
      const next = all[i];
      if (!next) break;
      const m = /\blvl-(\d+)\b/.exec(next.className);
      const lvl = m ? Number(m[1]) : 0;
      if (lvl <= baseLvl) break;
      parts.push(next.textContent || '');
    }
  }
  return clipText(parts.join(' '), 440);
}

function renderLocalParaPeek(trigger: HTMLElement, root: HTMLElement): string | null {
  const para = trigger.dataset.localPara || '';
  const hit = findParagraphElement(root, para);
  if (!hit) return null;
  const sec = root === dom.splitPane ? null : state.currentSection;
  const t = root === dom.splitPane ? (state.splitState?.title || state.currentTitle) : state.currentTitle;
  const secId = root === dom.splitPane ? (state.splitState?.sectionId || '') : (sec?.id || '');
  const snippet = extractBranchSnippet(root, hit);
  lastHoverContext = {
    root,
    jumpPara: para,
    split: secId ? { title: t, sectionId: secId, para } : null,
  };
  return `
    <div class="pop-head-row">
      <div class="pop-kicker">${secId ? `${t} CFR § ${escapeHtml(secId)} ` : ''}${escapeHtml(para)}</div>
      <span class="peek-badge">CLAUSE</span>
    </div>
    <p class="peek-text">${escapeHtml(snippet)}</p>
    <div class="peek-foot">
      <button type="button" class="btn btn-small" data-peek-jump="para">Jump to clause</button>
      ${secId ? '<button type="button" class="btn btn-small" data-peek-split="1">Open side-by-side</button>' : ''}
    </div>
  `;
}

function renderFootnotePeek(trigger: HTMLElement, root: HTMLElement): string | null {
  const fnId = trigger.dataset.anchor;
  if (!fnId) return null;
  const fnEl = root.querySelector(`#${CSS.escape(fnId)}`) || document.getElementById(fnId);
  if (!fnEl) return null;
  const clone = fnEl.cloneNode(true) as Element;
  clone.querySelectorAll('.fn-back').forEach(b => b.remove());
  const txt = clipText(clone.textContent, 500);
  lastHoverContext = { root, jumpAnchor: fnId };
  return `
    <div class="pop-head-row">
      <div class="pop-kicker">Footnote ${escapeHtml((trigger.textContent || '').trim())}</div>
      <span class="peek-badge">FOOTNOTE</span>
    </div>
    <p class="peek-text">${escapeHtml(txt)}</p>
    <div class="peek-foot">
      <button type="button" class="btn btn-small" data-peek-jump="anchor">Jump to footnote</button>
    </div>
  `;
}

function renderAnchorPeek(trigger: HTMLElement, root: HTMLElement): string | null {
  const anchorId = trigger.dataset.anchor;
  if (!anchorId) return null;
  const el = root.querySelector(`#${CSS.escape(anchorId)}`) || document.getElementById(anchorId);
  if (!el) return null;
  lastHoverContext = { root, jumpAnchor: anchorId };

  if (el.classList.contains('table-wrap')) {
    const caption = el.querySelector('caption')?.textContent?.trim() || (trigger.textContent || '').trim();
    const table = el.querySelector('table');
    const headRows = [...(table?.querySelectorAll('thead tr') || [])].slice(0, 2);
    const bodyRows = [...(table?.querySelectorAll('tbody tr') || table?.querySelectorAll('tr') || [])]
      .filter(r => !r.closest('thead'))
      .slice(0, 4);
    const rowHtml = (r: Element) => '<tr>' + [...r.children].slice(0, 4).map(cell => {
      const tag = cell.tagName.toLowerCase() === 'th' ? 'th' : 'td';
      return `<${tag}>${escapeHtml(clipText(cell.textContent, 48))}</${tag}>`;
    }).join('') + (r.children.length > 4 ? '<td>…</td>' : '') + '</tr>';

    return `
      <div class="pop-head-row">
        <div class="pop-kicker">${escapeHtml(clipText(caption, 90))}</div>
        <span class="peek-badge">TABLE</span>
      </div>
      <div class="peek-table-box">
        <table class="peek-table">
          ${headRows.length ? `<thead>${headRows.map(rowHtml).join('')}</thead>` : ''}
          <tbody>${bodyRows.map(rowHtml).join('')}</tbody>
        </table>
      </div>
      <div class="peek-foot">
        <button type="button" class="btn btn-small" data-peek-jump="anchor">Jump to table</button>
      </div>
    `;
  }

  if (el.classList.contains('reg-figure')) {
    const figEl = el as HTMLElement;
    const img = el.querySelector<HTMLImageElement>('.reg-img');
    const previewSrc = figEl.dataset?.uprightDataUrl || img?.src || el.getAttribute('href') || '';
    const rotAttr = figEl.dataset?.figRot === '90' ? ' data-fig-rot="90"' : '';
    const caption = el.previousElementSibling?.classList.contains('reg-label')
      ? (el.previousElementSibling.textContent || '').trim()
      : (trigger.textContent || '').trim();
    return `
      <div class="pop-head-row">
        <div class="pop-kicker">${escapeHtml(caption)}</div>
        <span class="peek-badge">FIGURE</span>
      </div>
      ${previewSrc ? `<div class="peek-fig-mat"${rotAttr}><img class="peek-fig-img" src="${escapeHtml(previewSrc)}" alt="${escapeHtml(caption)}"></div>` : ''}
      <div class="peek-foot">
        <button type="button" class="btn btn-small btn-accent" data-peek-open-fig>Open figure</button>
        <button type="button" class="btn btn-small" data-peek-jump="anchor">Jump to figure</button>
      </div>
    `;
  }

  if (el.classList.contains('reg-appendix')) {
    const head = el.querySelector('.reg-subhead, .reg-label')?.textContent?.trim() || (trigger.textContent || '').trim();
    const para = clipText(el.querySelector('.reg-p')?.textContent || el.textContent, 360);
    return `
      <div class="pop-head-row">
        <div class="pop-kicker">${escapeHtml(clipText(head, 80))}</div>
        <span class="peek-badge">APPENDIX</span>
      </div>
      <p class="peek-text">${escapeHtml(para)}</p>
      <div class="peek-foot">
        <button type="button" class="btn btn-small" data-peek-jump="anchor">Jump to appendix</button>
      </div>
    `;
  }
  return null;
}

function renderUninstalledUscCard(ctx: FrameworkDlContext): void {
  const t = ctx.uscTitle || 0;
  const sec = ctx.section || '';
  const citeLabel = sec ? `${uscCite(t)} § ${sec}` : uscCite(t);
  const catRow = uscCatalogCache?.titles.find(x => x.title === t) || null;
  const titleText = catRow?.name ? `Title ${t} — ${catRow.name}` : `Title ${t} of the United States Code`;
  const blurb = uscTitleSummary(t);
  const bodyText = blurb
    ? `${blurb} Download Title ${t} to read it offline, search it, and save excerpts.`
    : `Title ${t} isn’t installed on this computer yet. Download it to read it offline, search it, and save excerpts.`;
  const job = uscJobFor(t);
  const ext = ctx.externalUrl ? safeHttpUrl(ctx.externalUrl) : '';
  const dlBtn = (!job && canManage())
    ? `<button type="button" class="btn btn-small btn-accent" data-peek-dl="usc" data-dl-title="${t}" data-dl-sec="${escapeHtml(sec)}">${icon('download')} Download ${escapeHtml(uscCite(t))}</button>`
    : '';
  const libCls = dlBtn ? 'btn btn-small' : 'btn btn-small btn-accent';

  citePop.open(ctx.trigger, `
    <div class="pop-head-row">
      <div class="pop-kicker">${escapeHtml(citeLabel)}</div>
      <span class="peek-badge">UNINSTALLED</span>
      ${ctx.interactive ? `<button type="button" class="icon-btn pop-close" data-pop-close aria-label="Close reference actions">${icon('close')}</button>` : ''}
    </div>
    <div class="peek-title">${escapeHtml(titleText)}</div>
    <p class="peek-text">${escapeHtml(bodyText)}</p>
    ${job ? jobProgressHtml(job) : ''}
    <div class="peek-foot">
      ${dlBtn}
      <a class="${libCls}" href="#/library/usc/${t}">Open in Library</a>
      ${ext ? `<a class="btn btn-small" href="${escapeHtml(ext)}" target="_blank" rel="noopener noreferrer">${icon('external')} Cornell LII</a>` : ''}
    </div>
  `, ctx.interactive ? { interactive: true, returnFocus: ctx.trigger, focusSelector: dlBtn ? '[data-peek-dl]' : '.btn-accent', refTier: 'uninstalled' } : { interactive: false, refTier: 'uninstalled' });
}

function renderUninstalledConstCard(ctx: FrameworkDlContext): void {
  const job = activeConstJob();
  const dlBtn = (!job && canManage())
    ? `<button type="button" class="btn btn-small btn-accent" data-peek-dl="const" data-dl-unit="${escapeHtml(ctx.unitId || '')}">${icon('download')} Download Constitution</button>`
    : '';
  citePop.open(ctx.trigger, `
    <div class="pop-head-row">
      <div class="pop-kicker">U.S. Constitution</div>
      <span class="peek-badge">UNINSTALLED</span>
      ${ctx.interactive ? `<button type="button" class="icon-btn pop-close" data-pop-close aria-label="Close reference actions">${icon('close')}</button>` : ''}
    </div>
    <div class="peek-title">Constitution of the United States</div>
    <p class="peek-text">The founding charter, all 27 amendments, and House Parliamentarian annotations. Download it to read offline and save excerpts.</p>
    ${job ? jobProgressHtml(job) : ''}
    <div class="peek-foot">
      ${dlBtn}
      <a class="${dlBtn ? 'btn btn-small' : 'btn btn-small btn-accent'}" href="#/library/constitution">Open in Library</a>
    </div>
  `, ctx.interactive ? { interactive: true, returnFocus: ctx.trigger, focusSelector: dlBtn ? '[data-peek-dl]' : '.btn-accent', refTier: 'uninstalled' } : { interactive: false, refTier: 'uninstalled' });
}

function renderUninstalledPlawCard(ctx: FrameworkDlContext): void {
  const lawId = ctx.lawId || '';
  const cong = ctx.congress || parseInt(lawId.split('-')[0] || '0', 10) || 0;
  const numMatch = /-(\d+)$/.exec(lawId);
  const govUrl = (cong && numMatch) ? `https://www.govinfo.gov/app/details/PLAW-${cong}publ${numMatch[1]}` : '';
  const job = plawJob();
  const canDl = cong >= 113 && canManage() && !job;
  const dlBtn = canDl
    ? `<button type="button" class="btn btn-small btn-accent" data-peek-dl="plaw" data-dl-congress="${cong}" data-dl-law="${escapeHtml(lawId)}">${icon('download')} Download ${escapeHtml(ordinal(cong))} Congress</button>`
    : '';
  const kicker = lawId ? `Pub. L. ${lawId}` : 'Public Law';
  citePop.open(ctx.trigger, `
    <div class="pop-head-row">
      <div class="pop-kicker">${escapeHtml(kicker)}</div>
      <span class="peek-badge">UNINSTALLED</span>
      ${ctx.interactive ? `<button type="button" class="icon-btn pop-close" data-pop-close aria-label="Close reference actions">${icon('close')}</button>` : ''}
    </div>
    <div class="peek-title">${cong ? `${ordinal(cong)} Congress — Public Laws` : 'Public Laws (Statutes at Large)'}</div>
    <p class="peek-text">${cong >= 113
      ? `Laws from the ${ordinal(cong)} Congress aren’t downloaded yet. Download that Congress to read full slip laws and trace U.S. Code placements.`
      : 'Full USLM slip laws on GovInfo begin with the 113th Congress (2013–2014).'}</p>
    ${job ? jobProgressHtml(job) : ''}
    <div class="peek-foot">
      ${dlBtn}
      <a class="${dlBtn ? 'btn btn-small' : 'btn btn-small btn-accent'}" href="#/library/plaw${cong >= 113 ? `/${cong}` : ''}">Open in Library</a>
      ${govUrl ? `<a class="btn btn-small" href="${escapeHtml(govUrl)}" target="_blank" rel="noopener noreferrer">${icon('external')} GovInfo</a>` : ''}
    </div>
  `, ctx.interactive ? { interactive: true, returnFocus: ctx.trigger, focusSelector: dlBtn ? '[data-peek-dl]' : '.btn-accent', refTier: 'uninstalled' } : { interactive: false, refTier: 'uninstalled' });
}

function renderUninstalledFrCard(ctx: FrameworkDlContext): void {
  const vol = ctx.frVol || '';
  const page = ctx.frPage || '';
  const kicker = vol && page ? `${vol} FR ${page}` : cleanInlineLabel(ctx.trigger.textContent) || 'Federal Register';
  const ext = ctx.frHref ? safeHttpUrl(ctx.frHref) : '';
  const job = activeFrJob();
  const dlBtn = (!job && canManage())
    ? `<button type="button" class="btn btn-small btn-accent" data-peek-dl="fr">${icon('download')} Download Federal Register</button>`
    : '';
  citePop.open(ctx.trigger, `
    <div class="pop-head-row">
      <div class="pop-kicker">${escapeHtml(kicker)}</div>
      <span class="peek-badge">UNINSTALLED</span>
      ${ctx.interactive ? `<button type="button" class="icon-btn pop-close" data-pop-close aria-label="Close reference actions">${icon('close')}</button>` : ''}
    </div>
    <div class="peek-title">Federal Register Publication</div>
    <p class="peek-text">Rulemaking history, preamble, and final rule publication at Volume ${escapeHtml(vol || '—')}, page ${escapeHtml(page || '—')}. Download the Federal Register archive to search and preview documents in-app.</p>
    ${job ? jobProgressHtml(job) : ''}
    <div class="peek-foot">
      ${dlBtn}
      ${ext ? `<a class="btn btn-small" href="${escapeHtml(ext)}" target="_blank" rel="noopener noreferrer">${icon('external')} FederalRegister.gov</a>` : ''}
    </div>
  `, ctx.interactive ? { interactive: true, returnFocus: ctx.trigger, focusSelector: dlBtn ? '[data-peek-dl]' : '.btn', refTier: 'uninstalled' } : { interactive: false, refTier: 'uninstalled' });
}

function rerenderActiveFrameworkDlCtx(): void {
  const ctx = activeFrameworkDlCtx;
  if (!ctx || !citePop.isOpen()) return;
  if (ctx.kind === 'usc') renderUninstalledUscCard(ctx);
  else if (ctx.kind === 'const') renderUninstalledConstCard(ctx);
  else if (ctx.kind === 'plaw') renderUninstalledPlawCard(ctx);
  else if (ctx.kind === 'fr') renderUninstalledFrCard(ctx);
}

async function openFrHrefPeek(
  trigger: Element,
  _root: HTMLElement,
  { interactive = false }: { interactive?: boolean } = {},
): Promise<void> {
  const href = trigger.getAttribute('href') || '';
  const m = /\/citation\/(\d+)-FR-(\d+)/i.exec(href);
  const vol = m ? m[1]! : '';
  const page = m ? m[2]! : '';
  const kicker = vol && page ? `${vol} FR ${page}` : cleanInlineLabel(trigger.textContent);
  const ext = safeHttpUrl(href);

  if (!state.installedFrameworks?.fr) {
    lastHoverContext = null;
    const ctx: FrameworkDlContext = { kind: 'fr', trigger, root: _root, interactive, frHref: href, frVol: vol, frPage: page };
    activeFrameworkDlCtx = ctx;
    renderUninstalledFrCard(ctx);
    return;
  }

  activeFrameworkDlCtx = null;
  const cacheKey = vol && page ? `${vol}-FR-${page}` : '';
  let hit: FrSearchMatch | null | undefined = cacheKey ? frPeekCache.get(cacheKey) : undefined;
  const waitedForFetch = Boolean(cacheKey && hit === undefined);
  if (cacheKey && hit === undefined) {
    const sig = beginHoverFetch();
    try {
      const res = await getJSON<{ results?: FrSearchMatch[] }>(
        `/api/fr/search?q=${encodeURIComponent(`${vol} FR ${page}`)}&limit=1`,
        { signal: sig },
      );
      hit = res.results?.[0] || null;
      setBoundedCache(frPeekCache, cacheKey, hit, MAX_FRAMEWORK_PEEK_CACHE);
    } catch {
      hit = null;
    }
    if (shouldDropPeek(trigger, interactive, waitedForFetch)) return;
  }

  lastHoverContext = hit
    ? {
        root: _root,
        triggerEl: trigger,
        split: null,
        pinRef: null,
      }
    : null;
  const docHref = hit?.document_number ? `#/news/fr/${encodeURIComponent(hit.document_number)}` : '';
  const body = hit
    ? clipText(hit.abstract || hit.snippet || `Published ${hit.publication_date || ''}.`, 420)
    : `Rulemaking history, preamble, and final rule publication at Volume ${vol || '—'}, page ${page || '—'}.`;
  citePop.open(trigger, `
    <div class="pop-head-row">
      <div class="pop-kicker">${escapeHtml(hit?.citation || kicker)}</div>
      <span class="peek-badge">FED. REGISTER</span>
      ${interactive ? `<button type="button" class="icon-btn pop-close" data-pop-close aria-label="Close reference actions">${icon('close')}</button>` : ''}
    </div>
    <div class="peek-title">${escapeHtml(hit?.title || 'Federal Register Publication')}</div>
    <p class="peek-text">${escapeHtml(body)}</p>
    <div class="peek-foot">
      ${docHref ? `<a class="btn btn-small btn-accent" href="${escapeHtml(docHref)}">Read</a>` : ''}
      ${ext ? `<a class="btn btn-small" href="${escapeHtml(ext)}" target="_blank" rel="noopener noreferrer">${icon('external')} FederalRegister.gov</a>` : ''}
    </div>
  `, interactive ? { interactive: true, returnFocus: trigger, refTier: 'fr' } : { interactive: false, refTier: 'fr' });
}

function peekActionsHtml({
  isSplitRoot = false,
  hasPin = false,
  isPinned = false,
}: {
  isSplitRoot?: boolean;
  hasPin?: boolean;
  isPinned?: boolean;
} = {}): string {
  const pinBtn = hasPin
    ? `<button type="button" class="btn btn-small${isPinned ? ' is-pinned' : ''}" data-peek-pin="1">${icon(isPinned ? 'bookmarkFilled' : 'bookmark')} ${isPinned ? 'In workspace' : 'Add to workspace'}</button>`
    : '';
  if (isSplitRoot) {
    return `
      <button type="button" class="btn btn-small btn-accent" data-peek-tab="1">Read</button>
      <button type="button" class="btn btn-small" data-peek-split="1">Side-by-side tab</button>
      <button type="button" class="btn btn-small" data-peek-replace-split="1">Open in this pane</button>
      ${pinBtn}
    `;
  }
  return `
    <button type="button" class="btn btn-small btn-accent" data-peek-tab="1">Read</button>
    <button type="button" class="btn btn-small" data-peek-split="1">Read side-by-side</button>
    ${pinBtn}
  `;
}

function beginHoverFetch(): AbortSignal | undefined {
  if (hoverAbort) {
    try { hoverAbort.abort(); } catch { /* ignore */ }
  }
  hoverAbort = typeof AbortController !== 'undefined' ? new AbortController() : null;
  return hoverAbort?.signal;
}

function shouldDropPeek(trigger: Element, interactive: boolean, waitedForFetch: boolean): boolean {
  if (!interactive && (hoverTarget !== trigger || (citePop.isOpen() && citePop.isInteractive()))) return true;
  if (interactive && waitedForFetch && citePop.getAnchor() !== trigger) return true;
  return false;
}

async function openUscHrefPeek(
  trigger: Element,
  root: HTMLElement,
  parsed: Extract<ParsedLegalRef, { kind: 'usc' }>,
  { interactive = false }: { interactive?: boolean } = {},
): Promise<void> {
  const citeLabel = parsed.section ? `${uscCite(parsed.title)} § ${parsed.section}` : uscCite(parsed.title);
  if (!parsed.installed) {
    lastHoverContext = null;
    const ctx: FrameworkDlContext = {
      kind: 'usc',
      trigger,
      root,
      interactive,
      uscTitle: parsed.title,
      section: parsed.section,
      externalUrl: parsed.externalUrl,
    };
    activeFrameworkDlCtx = ctx;
    renderUninstalledUscCard(ctx);
    if (!uscCatalogCache) {
      const cat = await getUscCatalogOnce();
      if (cat && activeFrameworkDlCtx === ctx && citePop.isOpen()) {
        renderUninstalledUscCard(ctx);
      }
    }
    return;
  }

  activeFrameworkDlCtx = null;
  if (!parsed.section) {
    lastHoverContext = null;
    const catRow = uscCatalogCache?.titles.find(x => x.title === parsed.title) || null;
    const blurb = uscTitleSummary(parsed.title);
    citePop.open(trigger, `
      <div class="pop-head-row">
        <div class="pop-kicker">${escapeHtml(uscCite(parsed.title))}</div>
        <span class="peek-badge">U.S. CODE</span>
        ${interactive ? `<button type="button" class="icon-btn pop-close" data-pop-close aria-label="Close reference actions">${icon('close')}</button>` : ''}
      </div>
      <div class="peek-title">${escapeHtml(catRow?.name ? `Title ${parsed.title} — ${catRow.name}` : `Title ${parsed.title} of the United States Code`)}</div>
      ${blurb ? `<p class="peek-text">${escapeHtml(blurb)}</p>` : ''}
      <div class="peek-foot">
        <a class="btn btn-small btn-accent" href="#/usc/${parsed.title}/">Open Title ${parsed.title}</a>
      </div>
    `, interactive ? { interactive: true, returnFocus: trigger, refTier: 'usc' } : { interactive: false, refTier: 'usc' });
    return;
  }

  const sig = beginHoverFetch();
  const isSplitRoot = root === dom.splitPane;
  const cacheKey = `${parsed.title}|${parsed.section}`;
  const isPinned = projectsWith(parsed.title, parsed.section, USC_TIER).length > 0;
  let pinRef = uscSectionRef(parsed.title, { id: parsed.section, label: `§ ${parsed.section}` });
  const splitSpec: HoverSplitSpec = {
    tier: 'usc',
    kind: 'section',
    title: parsed.title,
    sectionId: parsed.section,
    para: parsed.para,
    label: citeLabel,
    href: parsed.href,
  };
  lastHoverContext = { root, triggerEl: trigger, pinRef, split: splitSpec };

  let data = uscPeekCache.get(cacheKey);
  const waitedForFetch = !data;
  if (!data && interactive) {
    citePop.open(trigger, `
      <div class="pop-head-row">
        <div class="pop-kicker">${escapeHtml(citeLabel)}${parsed.para ? ' ' + escapeHtml(parsed.para) : ''}</div>
        <span class="peek-badge">U.S. CODE</span>
        <button type="button" class="icon-btn pop-close" data-pop-close aria-label="Close reference actions">${icon('close')}</button>
      </div>
      <div class="peek-foot is-compact">
        ${peekActionsHtml({ isSplitRoot, hasPin: true, isPinned })}
      </div>
    `, { interactive: true, returnFocus: trigger, focusSelector: '[data-peek-tab]', refTier: 'usc' });
  }

  if (!data) {
    try {
      data = await fetchUscSection(parsed.title, parsed.section, { signal: sig }, '');
      setBoundedCache(uscPeekCache, cacheKey, data, MAX_FRAMEWORK_PEEK_CACHE);
    } catch {
      return;
    }
  }
  if (shouldDropPeek(trigger, interactive, waitedForFetch)) return;

  const doc = new DOMParser().parseFromString(data.html || '', 'text/html');
  let snippet = '';
  if (parsed.para) {
    const hit = findParagraphElement(doc.body, parsed.para);
    if (hit) snippet = extractBranchSnippet(doc.body, hit);
  }
  if (!snippet) {
    const firstParas = [...doc.body.querySelectorAll('.reg-p')].slice(0, 2);
    snippet = clipText(firstParas.map(p => p.textContent).join(' '), 420)
      || clipText(doc.body.textContent, 420);
  }

  const enriched = extractUscStatusAndNotePreview(data);
  if (!snippet) {
    snippet = enriched.noteSnippet
      || (data.status ? `This section is ${data.status.toLowerCase()}.` : '');
  }

  const label = cleanInlineLabel(data.label) || `§ ${parsed.section}`;
  const heading = enriched.heading || cleanInlineLabel(data.heading || '');
  pinRef = uscSectionRef(parsed.title, {
    id: data.id || parsed.section,
    label,
    heading,
    edition: data.edition ?? null,
    fetched_at: data.fetched_at ?? null,
    source_status: data.source_status ?? null,
  });
  lastHoverContext = {
    root,
    triggerEl: trigger,
    pinRef,
    split: { ...splitSpec, sectionId: data.id || parsed.section, label: `${uscCite(parsed.title)} ${label}`, heading },
  };

  citePop.open(trigger, `
    <div class="pop-head-row">
      <div class="pop-kicker">${escapeHtml(uscCite(parsed.title))} ${escapeHtml(label)}${parsed.para ? ' ' + escapeHtml(parsed.para) : ''}</div>
      <span class="peek-badge">U.S. CODE</span>
      ${interactive ? `<button type="button" class="icon-btn pop-close" data-pop-close aria-label="Close reference actions">${icon('close')}</button>` : ''}
    </div>
    ${heading ? `<div class="peek-title">${escapeHtml(heading)}</div>` : ''}
    ${snippet ? `<p class="peek-text">${escapeHtml(snippet)}</p>` : ''}
    <div class="peek-foot">
      ${peekActionsHtml({ isSplitRoot, hasPin: true, isPinned: projectsWith(parsed.title, pinRef.id, USC_TIER).length > 0 })}
    </div>
  `, interactive ? { interactive: true, returnFocus: trigger, focusSelector: '[data-peek-tab]', refTier: 'usc' } : { interactive: false, refTier: 'usc' });
}

async function openConstHrefPeek(
  trigger: Element,
  root: HTMLElement,
  parsed: Extract<ParsedLegalRef, { kind: 'const' }>,
  { interactive = false }: { interactive?: boolean } = {},
): Promise<void> {
  if (!parsed.installed) {
    lastHoverContext = null;
    const ctx: FrameworkDlContext = { kind: 'const', trigger, root, interactive, unitId: parsed.unitId };
    activeFrameworkDlCtx = ctx;
    renderUninstalledConstCard(ctx);
    return;
  }

  activeFrameworkDlCtx = null;
  const sig = beginHoverFetch();
  const isSplitRoot = root === dom.splitPane;
  let data = constPeekCache.get(parsed.unitId);
  const waitedForFetch = !data;
  const fallbackPin = constSectionRef({ id: parsed.unitId, label: cleanInlineLabel(trigger.textContent) || parsed.unitId });
  lastHoverContext = {
    root,
    triggerEl: trigger,
    pinRef: fallbackPin,
    split: { tier: 'const', kind: 'section', title: 0, sectionId: parsed.unitId, label: fallbackPin.label, href: parsed.href },
  };

  if (!data && interactive) {
    citePop.open(trigger, `
      <div class="pop-head-row">
        <div class="pop-kicker">${escapeHtml(fallbackPin.label)}</div>
        <span class="peek-badge">CONSTITUTION</span>
        <button type="button" class="icon-btn pop-close" data-pop-close aria-label="Close reference actions">${icon('close')}</button>
      </div>
      <div class="peek-foot is-compact">
        ${peekActionsHtml({ isSplitRoot, hasPin: true, isPinned: projectsWith(0, parsed.unitId, CONST_TIER).length > 0 })}
      </div>
    `, { interactive: true, returnFocus: trigger, focusSelector: '[data-peek-tab]', refTier: 'const' });
  }

  if (!data) {
    try {
      data = await getJSON<ConstitutionUnitData>(`/api/constitution/unit/${encodeURIComponent(parsed.unitId)}`, { signal: sig });
      setBoundedCache(constPeekCache, parsed.unitId, data, MAX_FRAMEWORK_PEEK_CACHE);
    } catch {
      return;
    }
  }
  if (shouldDropPeek(trigger, interactive, waitedForFetch)) return;

  const heading = constUnitSubhead(data, 0) || constUnitName(data);
  const cite = constCitation(data.label);
  const snippet = clipText(cleanConstUnitText(data.id, data.text), 400);
  const pinRef = constSectionRef({ id: data.id, label: data.label, heading });
  lastHoverContext = {
    root,
    triggerEl: trigger,
    pinRef,
    split: { tier: 'const', kind: 'section', title: 0, sectionId: data.id, label: cite, heading, href: constHref(data.id) },
  };

  citePop.open(trigger, `
    <div class="pop-head-row">
      <div class="pop-kicker">${escapeHtml(cite)}</div>
      <span class="peek-badge">CONSTITUTION</span>
      ${interactive ? `<button type="button" class="icon-btn pop-close" data-pop-close aria-label="Close reference actions">${icon('close')}</button>` : ''}
    </div>
    ${heading ? `<div class="peek-title">${escapeHtml(heading)}</div>` : ''}
    ${snippet ? `<p class="peek-text">${escapeHtml(snippet)}</p>` : ''}
    <div class="peek-foot">
      ${peekActionsHtml({ isSplitRoot, hasPin: true, isPinned: projectsWith(0, data.id, CONST_TIER).length > 0 })}
    </div>
  `, interactive ? { interactive: true, returnFocus: trigger, focusSelector: '[data-peek-tab]', refTier: 'const' } : { interactive: false, refTier: 'const' });
}

async function openPlawHrefPeek(
  trigger: Element,
  root: HTMLElement,
  parsed: Extract<ParsedLegalRef, { kind: 'plaw' }>,
  { interactive = false }: { interactive?: boolean } = {},
): Promise<void> {
  const fallbackCong = parseInt(parsed.lawId.split('-')[0] || '0', 10) || 0;
  if (!state.installedFrameworks?.plaw) {
    lastHoverContext = null;
    const ctx: FrameworkDlContext = { kind: 'plaw', trigger, root, interactive, lawId: parsed.lawId, congress: fallbackCong, unit: parsed.unit };
    activeFrameworkDlCtx = ctx;
    renderUninstalledPlawCard(ctx);
    return;
  }

  activeFrameworkDlCtx = null;
  const sig = beginHoverFetch();
  const isSplitRoot = root === dom.splitPane;
  const cacheKey = `${parsed.lawId}|${parsed.unit || ''}`;
  let cached = plawPeekCache.get(cacheKey);
  const waitedForFetch = !cached;
  const fallbackLabel = cleanInlineLabel(trigger.textContent) || `Pub. L. ${parsed.lawId}`;
  lastHoverContext = {
    root,
    triggerEl: trigger,
    pinRef: plawSectionRef({ id: parsed.lawId, congress: fallbackCong, label: fallbackLabel }),
    split: { tier: 'plaw', kind: 'section', title: fallbackCong, sectionId: parsed.lawId, unit: parsed.unit, label: fallbackLabel, href: parsed.href },
  };

  if (!cached && interactive) {
    citePop.open(trigger, `
      <div class="pop-head-row">
        <div class="pop-kicker">${escapeHtml(fallbackLabel)}</div>
        <span class="peek-badge">PUBLIC LAW</span>
        <button type="button" class="icon-btn pop-close" data-pop-close aria-label="Close reference actions">${icon('close')}</button>
      </div>
      <div class="peek-foot is-compact">
        ${peekActionsHtml({ isSplitRoot, hasPin: true, isPinned: projectsWith(fallbackCong, parsed.lawId, PLAW_TIER).length > 0 })}
      </div>
    `, { interactive: true, returnFocus: trigger, focusSelector: '[data-peek-tab]', refTier: 'plaw' });
  }

  if (!cached) {
    try {
      const enc = encodeURIComponent(parsed.lawId);
      const textQs = parsed.unit ? `?unit=${encodeURIComponent(parsed.unit)}` : '?unit=';
      const [law, text] = await Promise.all([
        getJSON<PlawLawDetail>(`/api/plaw/law/${enc}?text=false`, { signal: sig }),
        getJSON<PlawText>(`/api/plaw/law/${enc}/text${textQs}`, { signal: sig }).catch(() => null),
      ]);
      cached = { law, text };
      setBoundedCache(plawPeekCache, cacheKey, cached, MAX_FRAMEWORK_PEEK_CACHE);
    } catch {
      if (shouldDropPeek(trigger, interactive, waitedForFetch)) return;
      lastHoverContext = null;
      const ctx: FrameworkDlContext = { kind: 'plaw', trigger, root, interactive, lawId: parsed.lawId, congress: fallbackCong, unit: parsed.unit };
      activeFrameworkDlCtx = ctx;
      renderUninstalledPlawCard(ctx);
      return;
    }
  }
  if (shouldDropPeek(trigger, interactive, waitedForFetch)) return;

  const { law, text } = cached;
  const short = lawShort(law);
  const officialTitle = cleanInlineLabel(law.title || '');
  const displayTitle = cleanInlineLabel(text?.short_title || '') || officialTitle;
  let snippet = '';
  if (text?.html) {
    const doc = new DOMParser().parseFromString(text.html, 'text/html');
    doc.body.querySelectorAll('.plaw-sidenote').forEach(el => el.remove());
    const paras = [...doc.body.querySelectorAll('.reg-p, .plaw-enact')].slice(0, 2);
    snippet = clipText(paras.map(p => p.textContent).join(' '), 400) || clipText(doc.body.textContent, 400);
  }
  if (!snippet) {
    snippet = (text?.short_title && officialTitle)
      ? officialTitle
      : [ordinal(law.congress) + ' Congress', law.statute, law.bill].filter(Boolean).join(' · ');
  }
  const pinRef = plawSectionRef({ id: law.id, congress: law.congress, label: short, title: displayTitle });
  lastHoverContext = {
    root,
    triggerEl: trigger,
    pinRef,
    split: { tier: 'plaw', kind: 'section', title: law.congress, sectionId: law.id, unit: parsed.unit, label: short, heading: displayTitle, href: lawHref(law.id, parsed.unit) },
  };

  citePop.open(trigger, `
    <div class="pop-head-row">
      <div class="pop-kicker">${escapeHtml(short)}</div>
      <span class="peek-badge">${law.law_type === 'private' ? 'PRIVATE LAW' : 'PUBLIC LAW'}</span>
      ${interactive ? `<button type="button" class="icon-btn pop-close" data-pop-close aria-label="Close reference actions">${icon('close')}</button>` : ''}
    </div>
    ${displayTitle ? `<div class="peek-title">${escapeHtml(displayTitle)}</div>` : ''}
    ${snippet ? `<p class="peek-text">${escapeHtml(snippet)}</p>` : ''}
    <div class="peek-foot">
      ${peekActionsHtml({ isSplitRoot, hasPin: true, isPinned: projectsWith(law.congress, law.id, PLAW_TIER).length > 0 })}
    </div>
  `, interactive ? { interactive: true, returnFocus: trigger, focusSelector: '[data-peek-tab]', refTier: 'plaw' } : { interactive: false, refTier: 'plaw' });
}

async function openSectionHrefPeek(
  trigger: Element,
  root: HTMLElement,
  parsed: Extract<ParsedHrefTarget, { kind: 'section' }>,
  rootTitle: number,
  { interactive = false }: { interactive?: boolean } = {},
): Promise<void> {
  const pClause = parsed.para && /^\(([a-z])\)/i.exec(parsed.para.trim());
  const unitKey = parsed.unit === 'full' ? null : (parsed.unit || (pClause ? pClause[1]!.toLowerCase() : ''));
  const lookupKey = unitKey === null ? `${parsed.title}|${parsed.section}|full`
    : unitKey ? `${parsed.title}|${parsed.section}|${unitKey}` : '';

  const sig = beginHoverFetch();

  const isCross = Number(parsed.title) !== Number(rootTitle) || trigger.classList.contains('xref-cross');
  const tier = isCross ? 'cross' : 'cfr';
  const isSplitRoot = root === dom.splitPane;
  const fallbackPin: WorkspaceSectionRef = {
    title: parsed.title,
    id: parsed.section,
    label: `§ ${parsed.section}`,
    tier: DEFAULT_TIER,
    jurisdiction: 'US',
  };
  const isPinned = projectsWith(parsed.title, parsed.section, DEFAULT_TIER).length > 0;
  lastHoverContext = {
    root,
    triggerEl: trigger,
    pinRef: fallbackPin,
    split: { kind: 'section', tier, title: parsed.title, sectionId: parsed.section, para: parsed.para, unit: parsed.unit },
  };

  let data: SectionDocData | undefined = lookupKey ? state.peekCache.get(lookupKey) : undefined;
  const waitedForFetch = !data;
  if (!data && interactive) {
    citePop.open(trigger, `
      <div class="pop-head-row">
        <div class="pop-kicker">${parsed.title} CFR § ${escapeHtml(parsed.section)}${parsed.para ? ' ' + escapeHtml(parsed.para) : ''}</div>
        <span class="peek-badge">${isCross ? `CROSS-TITLE — ${parsed.title} CFR` : `${parsed.title} CFR`}</span>
        <button type="button" class="icon-btn pop-close" data-pop-close aria-label="Close reference actions">${icon('close')}</button>
      </div>
      <div class="peek-foot is-compact">
        ${peekActionsHtml({ isSplitRoot, hasPin: true, isPinned })}
      </div>
    `, { interactive: true, returnFocus: trigger, focusSelector: '[data-peek-tab]', refTier: tier });
  }

  if (!data) {
    const qs = unitKey === null ? '' : '?unit=' + encodeURIComponent(unitKey);
    try {
      const res = await fetchSectionRaw(parsed.title, parsed.section, qs, { signal: sig });
      if (!res.ok) return;
      data = (await res.json()) as SectionDocData;
      // Cache under the unit actually returned (a bare link's `?unit=` returns Unit 1, not `full`).
      cachePeekSection(`${parsed.title}|${parsed.section}|${data.unit || 'full'}`, data);
    } catch {
      return;
    }
  }
  if (shouldDropPeek(trigger, interactive, waitedForFetch)) return;

  const doc = new DOMParser().parseFromString(data.html || '', 'text/html');
  let snippet = '';
  if (parsed.para) {
    const hit = findParagraphElement(doc.body, parsed.para);
    if (hit) snippet = extractBranchSnippet(doc.body, hit);
  }
  if (!snippet) {
    const bodyParas = [...doc.body.querySelectorAll('.reg-p')].filter(p => !p.closest('.reg-callout')).slice(0, 2);
    const callouts = [...doc.body.querySelectorAll('.reg-callout')].slice(0, 2);
    snippet = clipText(bodyParas.map(p => p.textContent).join(' '), 420)
      || clipText(callouts.map(p => p.textContent).join(' '), 420)
      || clipText(doc.body.querySelector('.table-wrap')?.textContent, 360)
      || (data.reserved ? 'This section is reserved.' : '');
  }

  const label = cleanInlineLabel(data.label);
  const titleText = cleanInlineLabel(data.section_title || data.title_label || '');
  const pinRef: WorkspaceSectionRef = {
    title: parsed.title,
    id: data.id || parsed.section,
    label: label || `§ ${parsed.section}`,
    heading: titleText,
    part: data.part || '',
    tier: DEFAULT_TIER,
    jurisdiction: 'US',
    edition: data.edition ?? null,
    fetched_at: data.fetched_at ?? null,
    source_status: data.source_status ?? null,
    ecfr_url: data.ecfr_url ?? null,
  };
  lastHoverContext = {
    root,
    triggerEl: trigger,
    pinRef,
    split: { kind: 'section', tier, title: parsed.title, sectionId: parsed.section, para: parsed.para, unit: parsed.unit, label: `${parsed.title} CFR ${label}`, heading: titleText },
  };

  citePop.open(trigger, `
    <div class="pop-head-row">
      <div class="pop-kicker">${parsed.title} CFR ${escapeHtml(label)}${parsed.para ? ' ' + escapeHtml(parsed.para) : ''}</div>
      <span class="peek-badge">${isCross ? `CROSS-TITLE — ${parsed.title} CFR` : `${parsed.title} CFR`}</span>
      ${interactive ? `<button type="button" class="icon-btn pop-close" data-pop-close aria-label="Close reference actions">${icon('close')}</button>` : ''}
    </div>
    ${titleText ? `<div class="peek-title">${escapeHtml(titleText)}</div>` : ''}
    ${snippet ? `<p class="peek-text">${escapeHtml(snippet)}</p>` : ''}
    <div class="peek-foot">
      ${peekActionsHtml({ isSplitRoot, hasPin: true, isPinned: projectsWith(parsed.title, pinRef.id, DEFAULT_TIER).length > 0 })}
    </div>
  `, interactive ? { interactive: true, returnFocus: trigger, focusSelector: '[data-peek-tab]', refTier: tier } : { interactive: false, refTier: tier });
}

async function openPartHrefPeek(
  trigger: Element,
  root: HTMLElement,
  parsed: Extract<ParsedHrefTarget, { kind: 'part' }>,
  rootTitle: number,
  { interactive = false }: { interactive?: boolean } = {},
): Promise<void> {
  activeFrameworkDlCtx = null;
  const isCross = Number(parsed.title) !== Number(rootTitle) || trigger.classList.contains('xref-cross');
  const tier = isCross ? 'cross' : 'cfr';
  const isSplitRoot = root === dom.splitPane;
  lastHoverContext = {
    root,
    triggerEl: trigger,
    split: { kind: 'part', tier, title: parsed.title, partId: parsed.part },
  };
  citePop.open(trigger, `
    <div class="pop-head-row">
      <div class="pop-kicker">${parsed.title} CFR Part ${escapeHtml(parsed.part)}</div>
      <span class="peek-badge">${isCross ? `CROSS-TITLE — PART` : `PART ${escapeHtml(parsed.part)}`}</span>
      ${interactive ? `<button type="button" class="icon-btn pop-close" data-pop-close aria-label="Close reference actions">${icon('close')}</button>` : ''}
    </div>
    <p class="peek-text">Loading part overview…</p>
    <div class="peek-foot">
      ${peekActionsHtml({ isSplitRoot })}
    </div>
  `, interactive ? { interactive: true, returnFocus: trigger, focusSelector: '[data-peek-tab]', refTier: tier } : { interactive: false, refTier: tier });

  const sig = beginHoverFetch();
  try {
    const tree = parsed.title === state.currentTitle && state.treeData
      ? state.treeData
      : (titleTreeCache.get(parsed.title) || await fetchTitleTree(parsed.title, { signal: sig }));
    if (shouldDropPeek(trigger, interactive, true)) return;
    const partNode = findPartInTree(tree, parsed.part);
    const partHeading = cleanInlineLabel(partNode?.d || partNode?.l || '');
    const firstSec = firstActiveSection(partNode);
    let snippet = '';
    if (firstSec?.id) {
      const sec = await fetchSectionCached(parsed.title, firstSec.id, '?unit=', undefined, { signal: sig }).catch(() => null);
      if (shouldDropPeek(trigger, interactive, true)) return;
      if (sec) {
        const doc = new DOMParser().parseFromString(sec.html || '', 'text/html');
        const bodyParas = [...doc.body.querySelectorAll('.reg-p')].filter(p => !p.closest('.reg-callout')).slice(0, 1);
        const excerpt = clipText(bodyParas.map(p => p.textContent).join(' '), 300);
        const secHead = cleanInlineLabel(sec.section_title || sec.title_label || '');
        const prefix = `§ ${firstSec.id}${secHead ? ` ${secHead}` : ''}`;
        snippet = excerpt ? `${prefix} — ${excerpt}` : prefix;
      }
    }
    if (!snippet) {
      const frontRes = await fetchPartFront(parsed.title, parsed.part, { signal: sig }).catch(() => null);
      if (frontRes?.ok) {
        const front = await frontRes.json() as { part?: string };
        const doc = new DOMParser().parseFromString(front.part || '', 'text/html');
        snippet = clipText(doc.body.textContent, 360);
      }
    }
    if (shouldDropPeek(trigger, interactive, true)) return;
    citePop.open(trigger, `
      <div class="pop-head-row">
        <div class="pop-kicker">${parsed.title} CFR Part ${escapeHtml(parsed.part)}</div>
        <span class="peek-badge">${isCross ? `CROSS-TITLE — PART` : `PART ${escapeHtml(parsed.part)}`}</span>
        ${interactive ? `<button type="button" class="icon-btn pop-close" data-pop-close aria-label="Close reference actions">${icon('close')}</button>` : ''}
      </div>
      ${partHeading ? `<div class="peek-title">${escapeHtml(partHeading)}</div>` : ''}
      ${snippet ? `<p class="peek-text">${escapeHtml(snippet)}</p>` : ''}
      <div class="peek-foot">
        ${peekActionsHtml({ isSplitRoot })}
      </div>
    `, interactive ? { interactive: true, returnFocus: trigger, focusSelector: '[data-peek-tab]', refTier: tier } : { interactive: false, refTier: tier });
  } catch {
    /* keep initial open card if tree fetch fails */
  }
}

function renderIbrPeek(trigger: HTMLElement, root: HTMLElement): string | null {
  const code = trigger.dataset.ibrCode;
  if (!code) return null;
  const t = root === dom.splitPane ? (state.splitState?.title || state.currentTitle) : state.currentTitle;
  const secId = root === dom.splitPane ? (state.splitState?.sectionId || '') : (state.currentSection?.id || '');
  const graph = secId ? state.graphCache.get(`${t}|${secId}`) : null;
  const item = graph?.ibr?.find(x => x.code === code);
  if (!item) return null;

  const app = item.approved_in;
  const appHref = app
    ? `#/title/${t}/section/${encodeURIComponent(app.section_id)}${app.para ? '?p=' + encodeURIComponent(app.para) : ''}`
    : '';
  lastHoverContext = app
    ? { root, split: { kind: 'section', title: t, sectionId: app.section_id, para: app.para || null } }
    : null;

  return `
    <div class="pop-head-row">
      <div class="pop-kicker">${escapeHtml(item.code)}</div>
      <span class="peek-badge">IBR — ${escapeHtml(item.org)}</span>
    </div>
    ${item.org_name ? `<div class="peek-title">${escapeHtml(item.org_name)}</div>` : ''}
    ${app
      ? `<p class="peek-text"><strong>${item.ambiguous ? 'Approved in multiple parts — check edition' : item.exact ? 'IBR approved' : 'Closest approved edition'} in ${escapeHtml(app.label)}${escapeHtml(app.para || '')}:</strong> ${escapeHtml(app.excerpt)}</p>`
      : `<p class="peek-text">Consensus technical standard published by ${escapeHtml(item.org_name || item.org)}.</p>`}
    <div class="peek-foot">
      ${app ? `<button type="button" class="btn btn-small" data-peek-split="1">Open side-by-side</button>` : ''}
      ${app ? `<button type="button" class="btn btn-small" data-peek-tab="1">Open in reader tab</button>` : ''}
      ${app ? `<a class="btn btn-small" href="${escapeHtml(appHref)}">Open ${escapeHtml(app.label)}</a>` : ''}
      ${safeHttpUrl(item.org_url) ? `<a class="btn btn-small" href="${escapeHtml(safeHttpUrl(item.org_url))}" target="_blank" rel="noopener noreferrer">${icon('external')} ${escapeHtml(item.org)}</a>` : ''}
    </div>
  `;
}

function getPeekTrigger(el: EventTarget | null): HTMLElement | null {
  return (el as Element | null)?.closest<HTMLElement>(
    'a.xref-local[data-local-para], .ftref[data-anchor], button.xref-anchor[data-anchor], button.xref-ibr[data-ibr-code], a.xref-external[data-cfr-title], a.xref-usc, a.xref-plaw, a.const-amdt-ref, a.const-superseded-tag, a.xref-fr, a.xref[href], a.xref-cross[href], a.citation-chip[href*="/section/"], a.citation-chip[href^="#/usc/"], a.citation-chip[href^="#/law/"], a.citation-chip[href^="#/constitution/"], a.citation-chip[data-ref-tier="uninstalled"]',
  ) || null;
}

function handleHoverOver(e: Event, root: HTMLElement): void {
  if (citePop.isOpen() && citePop.isInteractive()) return;
  const caps = (e as Event & { sourceCapabilities?: { firesTouchEvents?: boolean } }).sourceCapabilities;
  if (caps?.firesTouchEvents) return;
  if ((window.getSelection()?.toString() || '').trim().length > 0) return;
  const trigger = getPeekTrigger(e.target);
  if (!trigger || !root.contains(trigger)) return;
  if (trigger === hoverTarget) {
    if (closeTimer !== null) clearTimeout(closeTimer);
    closeTimer = null;
    return;
  }

  cancelHoverTimers();
  hoverTarget = trigger;
  const rootTitle = root === dom.splitPane ? (state.splitState?.title || state.currentTitle) : state.currentTitle;

  hoverTimer = setTimeout(() => {
    if (hoverTarget !== trigger || (citePop.isOpen() && citePop.isInteractive())) return;
    const scope = (trigger.closest('.full-section') || root) as HTMLElement;

    if (trigger.matches('a.xref-local[data-local-para]')) {
      const html = renderLocalParaPeek(trigger, scope);
      if (html) citePop.open(trigger, html, { interactive: false, refTier: 'local' });
      return;
    }
    if (trigger.matches('.ftref[data-anchor]')) {
      const html = renderFootnotePeek(trigger, scope);
      if (html) citePop.open(trigger, html, { interactive: false, refTier: 'local' });
      return;
    }
    if (trigger.matches('button.xref-anchor[data-anchor]')) {
      const html = renderAnchorPeek(trigger, scope);
      if (html) citePop.open(trigger, html, { interactive: false, refTier: 'local' });
      return;
    }
    if (trigger.matches('button.xref-ibr[data-ibr-code]')) {
      const html = renderIbrPeek(trigger, root);
      if (html) citePop.open(trigger, html, { interactive: false, refTier: 'ibr' });
      return;
    }
    if (trigger.matches('a.xref-external[data-cfr-title]')) {
      lastHoverContext = null;
      activeFrameworkDlCtx = null;
      openCfrDownloadCard(trigger, {
        title: trigger.dataset.cfrTitle,
        part: trigger.dataset.cfrPart,
        section: trigger.dataset.cfrSection,
        para: trigger.dataset.cfrPara,
        ecfrUrl: trigger.getAttribute('href'),
      }, { interactive: false });
      return;
    }
    if (trigger.matches('a.xref-fr')) {
      openFrHrefPeek(trigger, root, { interactive: false });
      return;
    }
    const ref = parseTriggerLegalRef(trigger, rootTitle);
    if (!ref) return;
    if (ref.kind === 'usc') {
      openUscHrefPeek(trigger, root, ref);
    } else if (ref.kind === 'const') {
      openConstHrefPeek(trigger, root, ref);
    } else if (ref.kind === 'plaw') {
      openPlawHrefPeek(trigger, root, ref);
    } else if (ref.kind === 'cfr-uninstalled') {
      lastHoverContext = null;
      activeFrameworkDlCtx = null;
      openCfrDownloadCard(trigger, { title: ref.title, part: ref.part }, { interactive: false });
    } else if (ref.kind === 'cfr-section') {
      activeFrameworkDlCtx = null;
      openSectionHrefPeek(trigger, root, { kind: 'section', title: ref.title, section: ref.section, para: ref.para, unit: ref.unit }, rootTitle);
    } else if (ref.kind === 'cfr-part' && trigger.classList.contains('xref')) {
      activeFrameworkDlCtx = null;
      openPartHrefPeek(trigger, root, { kind: 'part', title: ref.title, part: ref.part }, rootTitle);
    }
  }, 250);
}

function handleHoverOut(e: MouseEvent): void {
  if (!hoverTarget) return;
  const related = e.relatedTarget as Node | null;
  if (related && (hoverTarget.contains(related) || citePopEl?.contains(related))) return;
  if (hoverTimer !== null) clearTimeout(hoverTimer);
  hoverTimer = null;
  if (!citePop.isInteractive()) scheduleCloseHover();
}

for (const root of [dom.view, dom.splitPane].filter(Boolean)) {
  root.addEventListener('mouseover', (e) => handleHoverOver(e, root));
  // Keyboard path for citation peeks: tabbing to a citation link opens the same peek.
  root.addEventListener('focusin', (e) => {
    const t = e.target as Element | null;
    if (t && t.matches('a.xref, a.xref-local, a.const-amdt-ref, a.const-superseded-tag, a.xref-plaw, .ftref[data-anchor], button.xref-anchor[data-anchor]')) {
      handleHoverOver(e, root);
    }
  });
  root.addEventListener('mouseout', handleHoverOut);
  root.addEventListener('click', (e) => {
    const ibrBtn = (e.target as Element | null)?.closest<HTMLElement>('button.xref-ibr[data-ibr-code]');
    if (!ibrBtn || !root.contains(ibrBtn)) return;
    const html = renderIbrPeek(ibrBtn, root);
    if (html) {
      e.preventDefault();
      cancelHoverTimers();
      citePop.open(ibrBtn, html, { interactive: true, returnFocus: ibrBtn, refTier: 'ibr' });
    }
  });
}

if (dom.citePop) {
  bindFigureOrientationHandler(dom.citePop);
  dom.citePop.addEventListener('mouseenter', () => {
    if (closeTimer !== null) clearTimeout(closeTimer);
    closeTimer = null;
  });
  dom.citePop.addEventListener('mouseleave', () => {
    if (!citePop.isInteractive()) scheduleCloseHover();
  });
  dom.citePop.addEventListener('click', (e) => {
    const t = e.target as Element | null;
    const openFigBtn = t?.closest<HTMLElement>('[data-peek-open-fig]');
    const figAnchor = lastHoverContext?.jumpAnchor;
    if (openFigBtn && lastHoverContext && figAnchor) {
      const figEl = lastHoverContext.root.querySelector<HTMLElement>(`#${CSS.escape(figAnchor)}`);
      citePop.close(false);
      if (figEl) openFigureModal(figEl);
      return;
    }
    const jumpBtn = t?.closest<HTMLElement>('[data-peek-jump]');
    if (jumpBtn && lastHoverContext) {
      const ctx = lastHoverContext;
      citePop.close(false);
      if (jumpBtn.dataset.peekJump === 'para' && ctx.jumpPara) {
        highlightTarget(ctx.root, ctx.jumpPara, 0);
      } else if (jumpBtn.dataset.peekJump === 'anchor' && ctx.jumpAnchor) {
        scrollToAnchor(ctx.jumpAnchor, ctx.root);
      }
      return;
    }
    const dlBtn = t?.closest<HTMLButtonElement>('[data-peek-dl]');
    if (dlBtn) {
      e.preventDefault();
      const kind = dlBtn.dataset.peekDl as 'usc' | 'const' | 'plaw' | 'fr' | undefined;
      if (!kind) return;
      if (activeFrameworkDlCtx && !activeFrameworkDlCtx.interactive) {
        activeFrameworkDlCtx.interactive = true;
        citePop.setInteractive(true);
        citePopEl?.classList.remove('is-peek');
      }
      dlBtn.disabled = true;
      (async () => {
        try {
          if (kind === 'usc') {
            const title = Number(dlBtn.dataset.dlTitle || 0);
            const section = dlBtn.dataset.dlSec || '';
            const res = await getJSON<{ job: TransferJob }>('/api/usc/download', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ title }),
            });
            state.jobsSeenActive.add(res.job.id);
            pendingFrameworkDownloads.set(res.job.id, { kind: 'usc', title, section, fromHash: window.location.hash || '#/' });
          } else if (kind === 'const') {
            const unitId = dlBtn.dataset.dlUnit || '';
            const res = await getJSON<{ job: TransferJob }>('/api/constitution/build', { method: 'POST' });
            state.jobsSeenActive.add(res.job.id);
            pendingFrameworkDownloads.set(res.job.id, { kind: 'const', unitId, fromHash: window.location.hash || '#/' });
          } else if (kind === 'plaw') {
            const cong = Number(dlBtn.dataset.dlCongress || 0);
            const lawId = dlBtn.dataset.dlLaw || '';
            const statusRes = await getJSON<{ status: PlawStatus }>('/api/plaw?limit=1').catch(() => null);
            const existing = statusRes ? [...plawCounts(statusRes.status).keys()] : [];
            const congresses = [...new Set([...existing, ...(cong >= 113 ? [cong] : [])])].sort((a, b) => a - b);
            const res = await getJSON<{ job: TransferJob }>('/api/plaw/build', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(congresses.length ? { congresses } : {}),
            });
            state.jobsSeenActive.add(res.job.id);
            pendingFrameworkDownloads.set(res.job.id, { kind: 'plaw', title: cong, lawId, fromHash: window.location.hash || '#/' });
          } else if (kind === 'fr') {
            const res = await getJSON<{ job: TransferJob }>('/api/fr/update', { method: 'POST' });
            state.jobsSeenActive.add(res.job.id);
            pendingFrameworkDownloads.set(res.job.id, { kind: 'fr', fromHash: window.location.hash || '#/' });
          }
          await pollJobs();
          rerenderActiveFrameworkDlCtx();
        } catch (err) {
          dlBtn.disabled = false;
          showToast(err instanceof Error ? err.message : 'Download failed', 5000);
        }
      })();
      return;
    }
    const pinBtn = t?.closest('[data-peek-pin]');
    if (pinBtn && lastHoverContext?.pinRef) {
      e.preventDefault();
      const anchor = lastHoverContext.triggerEl?.isConnected ? lastHoverContext.triggerEl : null;
      const ref = lastHoverContext.pinRef;
      openPinMenu(anchor, ref);
      return;
    }
    const splitBtn = t?.closest('[data-peek-split]');
    if (splitBtn && lastHoverContext?.split) {
      const sp = lastHoverContext.split;
      citePop.close(false);
      openSplitPane({ ...sp, newTab: true, pushHistory: true });
      return;
    }
    const replaceSplitBtn = t?.closest('[data-peek-replace-split]');
    if (replaceSplitBtn && lastHoverContext?.split) {
      const sp = lastHoverContext.split;
      citePop.close(false);
      openSplitPane({ ...sp, newTab: false, pushHistory: true });
      return;
    }
    const tabBtn = t?.closest('[data-peek-tab]');
    if (tabBtn && lastHoverContext?.split) {
      const sp = lastHoverContext.split;
      citePop.close(false);
      openMainReaderTab({ ...sp });
      return;
    }
    if (t?.closest('a[href^="#"]')) {
      citePop.close(false);
    }
  });
}

async function handleCfrLinkClick(e: MouseEvent, root: HTMLElement): Promise<void> {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
  const link = (e.target as Element | null)?.closest('a');
  if (!link || !root.contains(link)) return;

  const isSplitChild = root === dom.splitPane;
  const rootTitle = isSplitChild ? (state.splitState?.title || state.currentTitle) : state.currentTitle;
  const inDocScope = (root === dom.view || root === dom.splitPane)
    && !link.classList.contains('xref-local')
    && Boolean(link.closest('.reg-body, .full-section, .front-matter, .fr-doc-body, .const-body, .const-notes, .usc-notes, .usc-credit-block, .cfr-history-block'))
    && !link.closest('#plaw-usc, #usc-cited, #cite-pop');

  if (link.matches('a.xref-external[data-cfr-title]')) {
    e.preventDefault();
    cancelHoverTimers();
    const target = normalizeCfrTarget({
      title: link.dataset.cfrTitle,
      part: link.dataset.cfrPart,
      section: link.dataset.cfrSection,
      para: link.dataset.cfrPara,
      ecfrUrl: link.getAttribute('href'),
    });
    const status = await checkLocalCfrTarget(target);
    if (status.installed) {
      if ((e.altKey || isSplitChild) && (target.section || target.part)) {
        openSplitPane(target.section
          ? { kind: 'section', title: target.title, sectionId: target.section, para: target.para, pushHistory: true }
          : { kind: 'part', title: target.title, partId: target.part || undefined, pushHistory: true });
      } else {
        if (target.section) {
          await openSectionHrefPeek(link, root, { kind: 'section', title: target.title, section: target.section, para: target.para, unit: null }, rootTitle, { interactive: true });
        } else if (target.part) {
          openPartHrefPeek(link, root, { kind: 'part', title: target.title, part: target.part }, rootTitle, { interactive: true });
        } else {
          window.location.hash = targetHashFor(target);
        }
      }
      return;
    }
    openCfrDownloadCard(link, target, { openInSplit: e.altKey || isSplitChild });
    return;
  }

  // Inline legal cross-references across all four framework readers open the 3-action peek card
  // (or straight into side-by-side on Alt+Click).
  if (inDocScope && link.matches('a.xref-usc, a.const-amdt-ref, a.const-superseded-tag, a.xref-plaw')) {
    const ref = parseTriggerLegalRef(link, rootTitle);
    if (ref && (ref.kind === 'usc' || ref.kind === 'const' || ref.kind === 'plaw')) {
      e.preventDefault();
      cancelHoverTimers();
      if (e.altKey && ref.installed) {
        if (ref.kind === 'usc') {
          openSplitPane({ tier: 'usc', kind: 'section', title: ref.title, sectionId: ref.section, para: ref.para, href: ref.href, pushHistory: true });
        } else if (ref.kind === 'const') {
          openSplitPane({ tier: 'const', kind: 'section', title: 0, sectionId: ref.unitId, href: ref.href, pushHistory: true });
        } else {
          openSplitPane({ tier: 'plaw', kind: 'section', title: parseInt(ref.lawId.split('-')[0] || '0', 10) || 0, sectionId: ref.lawId, unit: ref.unit, href: ref.href, pushHistory: true });
        }
        return;
      }
      if (ref.kind === 'usc') await openUscHrefPeek(link, root, ref, { interactive: true });
      else if (ref.kind === 'const') await openConstHrefPeek(link, root, ref, { interactive: true });
      else await openPlawHrefPeek(link, root, ref, { interactive: true });
      return;
    }
  }

  if (link.matches('a.xref-usc-local[href^="/usc/"]')) {
    const m = /^\/usc\/(\d+)\/(.+)$/.exec(link.getAttribute('href') || '');
    if (m) {
      e.preventDefault();
      cancelHoverTimers();
      window.location.hash = `#/usc/${m[1]}/section/${m[2]}`;
      return;
    }
  }

  const isDocRef = inDocScope && link.matches('a.xref[href^="#"]');
  if (isDocRef && !e.altKey) {
    const parsed = parseCfrHref(link.getAttribute('href'), rootTitle) as ParsedHrefTarget | null;
    if (parsed && parsed.kind === 'section') {
      e.preventDefault();
      cancelHoverTimers();
      openSectionHrefPeek(link, root, parsed, rootTitle, { interactive: true });
      return;
    }
    if (parsed && parsed.kind === 'part') {
      e.preventDefault();
      cancelHoverTimers();
      openPartHrefPeek(link, root, parsed, rootTitle, { interactive: true });
      return;
    }
  }

  if (!e.altKey) return;

  if (link.matches('a.xref-local[data-local-para]')) {
    const secId = isSplitChild ? state.splitState?.sectionId : state.currentSection?.id;
    if (secId) {
      e.preventDefault();
      cancelHoverTimers();
      openSplitPane({ title: rootTitle, sectionId: secId, para: link.dataset.localPara, pushHistory: true });
    }
    return;
  }

  const parsed = parseCfrHref(link.getAttribute('href'), rootTitle) as ParsedHrefTarget | null;
  if (parsed && parsed.kind === 'section') {
    e.preventDefault();
    cancelHoverTimers();
    openSplitPane({
      kind: 'section',
      title: parsed.title,
      sectionId: parsed.section,
      para: parsed.para,
      unit: parsed.unit,
      pushHistory: true,
    });
  } else if (parsed && parsed.kind === 'part') {
    e.preventDefault();
    cancelHoverTimers();
    openSplitPane({
      kind: 'part',
      title: parsed.title,
      partId: parsed.part,
      pushHistory: true,
    });
  }
}

for (const root of [dom.view, dom.splitPane, dom.tree].filter(Boolean)) {
  root.addEventListener('click', (e) => handleCfrLinkClick(e, root));
}

on('jobs:updated', () => {
  if (activeFrameworkDlCtx && citePop.isOpen() && citePopEl?.querySelector('[data-peek-dl], [data-res-job]')) {
    rerenderActiveFrameworkDlCtx();
  }
});

on('jobs:finished', ({ finished }) => {
  if (!finished.length) return;
  for (const j of finished) {
    if (j.state === 'done' && typeof j.title === 'number' && j.title > USC_JOB_BASE && j.title < 2000) {
      const uscTitle = j.title - USC_JOB_BASE;
      uscCatalogCache = null;
      for (const k of [...uscPeekCache.keys()]) {
        if (k.startsWith(`${uscTitle}|`)) uscPeekCache.delete(k);
      }
      for (const root of [dom.view, dom.splitPane].filter(Boolean)) {
        for (const a of root.querySelectorAll<HTMLAnchorElement>('a.xref-usc')) {
          const parsed = parseLegalRefHref(a.getAttribute('href'), { installedUscTitles: [uscTitle] });
          if (parsed?.kind === 'usc' && parsed.title === uscTitle && parsed.section) {
            a.classList.add('xref-usc-local');
            a.href = `#/usc/${uscTitle}/section/${encodeURIComponent(parsed.section)}`;
            a.removeAttribute('target');
            a.removeAttribute('rel');
          }
        }
      }
    }
    const pending = pendingFrameworkDownloads.get(j.id);
    if (!pending) continue;
    pendingFrameworkDownloads.delete(j.id);
    if (j.state !== 'done') continue;
    if (window.location.hash !== pending.fromHash) continue;
    if (activeFrameworkDlCtx && citePop.isOpen()) {
      activeFrameworkDlCtx = null;
      citePop.close(false);
    }
    if (pending.kind === 'usc' && pending.title) {
      if (pending.section) {
        openMainReaderTab({
          tier: 'usc',
          kind: 'section',
          title: pending.title,
          sectionId: pending.section,
          label: `${uscCite(pending.title)} § ${pending.section}`,
          href: `#/usc/${pending.title}/section/${encodeURIComponent(pending.section)}`,
        });
      } else {
        window.location.hash = `#/usc/${pending.title}/`;
      }
    } else if (pending.kind === 'const' && pending.unitId) {
      openMainReaderTab({
        tier: 'const',
        kind: 'section',
        title: 0,
        sectionId: pending.unitId,
        label: 'U.S. Const.',
        href: constHref(pending.unitId),
      });
    } else if (pending.kind === 'plaw' && pending.lawId) {
      openMainReaderTab({
        tier: 'plaw',
        kind: 'section',
        title: pending.title || 0,
        sectionId: pending.lawId,
        label: `Pub. L. ${pending.lawId}`,
        href: lawHref(pending.lawId, pending.unit),
      });
    }
  }
});

if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', () => {
    activeFrameworkDlCtx = null;
  });
}
