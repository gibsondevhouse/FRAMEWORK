import { IbrMatch, state } from '../state';
import { getJSON } from '../api/client';
import { isHostedAdmin } from '../core/hosted';
import {
  cleanInlineLabel, copyText, escapeHtml, icon, safeHttpUrl,
  setModalBackgroundInert, smoothScrollToTarget, trapFocusKeydown,
} from '../dom';
import { clipToWorkspace, CONST_TIER, PLAW_TIER, USC_TIER, WorkspaceSectionRef } from '../core/projects_store';
import { constCitation } from '../core/constitution_text';
import { uscCite } from '../core/usc_label';
import { paragraphPathFrom } from '../citations';
import { emptyStateHtml } from '../components/ui';
import { dom } from '../state_init';

const figModal = typeof document !== 'undefined' ? document.getElementById('figure-modal') : null;
let figReturnFocus: Element | null = null;

export function closeFigureModal(): void {
  if (!figModal || figModal.hidden) return;
  figModal.hidden = true;
  setModalBackgroundInert(false);
  const dialog = figModal.querySelector('.modal-dialog');
  if (dialog) dialog.innerHTML = '';
  if (figReturnFocus && 'focus' in figReturnFocus && typeof (figReturnFocus as HTMLElement).focus === 'function') {
    (figReturnFocus as HTMLElement).focus();
  }
  figReturnFocus = null;
}

export function openFigureModal(figLink: Element | null | undefined): void {
  if (!figModal || !figLink) return;
  const img = figLink.querySelector<HTMLImageElement>('.reg-img');
  const rawFullSrc = (figLink as HTMLElement).dataset?.uprightDataUrl
    || figLink.getAttribute('href')
    || (img && img.src)
    || '';
  const fullSrc = rawFullSrc.startsWith('data:image/') ? rawFullSrc : safeHttpUrl(rawFullSrc);
  if (!fullSrc) return;
  const extHref = safeHttpUrl(figLink.getAttribute('href') || (img && img.src) || '');
  figReturnFocus = document.activeElement;
  const caption = figLink.previousElementSibling?.classList.contains('reg-label')
    ? (figLink.previousElementSibling.textContent || '').trim()
    : 'Regulatory Figure';
  const dialog = figModal.querySelector('.modal-dialog');
  if (!dialog) return;
  dialog.innerHTML = `
    <div class="modal-head">
      <div>
        <div class="doc-kicker">Figure preview</div>
        <h2 class="modal-title" id="fig-modal-title">${escapeHtml(caption)}</h2>
      </div>
      <div class="fig-modal-acts">
        <button type="button" class="btn btn-sm" id="fig-rotate-btn" title="Rotate figure 90 degrees clockwise">Rotate 90°</button>
        <button type="button" class="btn btn-sm" id="fig-invert-btn" aria-pressed="false">Invert contrast</button>
        ${extHref ? `<a class="btn btn-sm" href="${escapeHtml(extHref)}" target="_blank" rel="noopener noreferrer">${icon('external')} Full image</a>` : ''}
        <button type="button" class="icon-btn" id="fig-close-btn" aria-label="Close preview">${icon('close')}</button>
      </div>
    </div>
    <div class="fig-modal-stage">
      <img src="${escapeHtml(fullSrc)}" alt="${escapeHtml(caption)}" id="fig-modal-img">
    </div>
  `;
  figModal.hidden = false;
  setModalBackgroundInert(true);
  document.getElementById('fig-close-btn')?.focus();
}

function rotateImageOnCanvas(img: HTMLImageElement, cwDeg = 90): string | null {
  if (typeof document === 'undefined' || !img.naturalWidth || !img.naturalHeight) return null;
  try {
    const swap = cwDeg % 180 !== 0;
    const canvas = document.createElement('canvas');
    canvas.width = swap ? img.naturalHeight : img.naturalWidth;
    canvas.height = swap ? img.naturalWidth : img.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((cwDeg * Math.PI) / 180);
    ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

if (figModal) {
  figModal.addEventListener('click', (e) => {
    const t = e.target as Element | null;
    if (e.target === figModal || t?.closest('#fig-close-btn')) {
      closeFigureModal();
      return;
    }
    const rot = t?.closest('#fig-rotate-btn');
    if (rot) {
      const mImg = figModal.querySelector<HTMLImageElement>('#fig-modal-img');
      if (mImg) {
        const nextUrl = rotateImageOnCanvas(mImg, 90);
        if (nextUrl) mImg.src = nextUrl;
      }
      return;
    }
    const inv = t?.closest('#fig-invert-btn');
    if (inv) {
      const stage = figModal.querySelector('.fig-modal-stage');
      if (!stage) return;
      const on = !stage.classList.contains('is-inverted');
      stage.classList.toggle('is-inverted', on);
      inv.setAttribute('aria-pressed', String(on));
    }
  });
  figModal.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); closeFigureModal(); return; }
    trapFocusKeydown(figModal.querySelector('.modal-dialog'), e);
  });
  window.addEventListener('hashchange', closeFigureModal);
}

export function findParagraphElement(root: Element | null | undefined, pText: string | null | undefined): HTMLElement | null {
  if (!root) return null;
  const clean = (pText || '').trim();
  if (!clean) return null;
  const paras = [...root.querySelectorAll<HTMLElement>('.reg-p')];
  for (const p of paras) {
    const pm = p.querySelector('.pmark');
    if (pm && (pm.textContent || '').includes(clean)) return p;
  }
  const tokens = clean.match(/\([a-zA-Z0-9]{1,4}\)/g);
  if (!tokens || !tokens.length) return null;

  let ti = 0;
  let lastMatched: HTMLElement | null = null;
  let minLevel = 0;
  for (const p of paras) {
    const lvlMatch = /\blvl-(\d+)\b/.exec(p.className);
    const lvl = lvlMatch ? Number(lvlMatch[1]) : 0;
    const pm = p.querySelector('.pmark');
    if (!pm) continue;
    const pTokens = (pm.textContent || '').match(/\([a-zA-Z0-9]{1,4}\)/g) || [];
    if (!pTokens.length) continue;

    if (ti > 0 && lvl > 0 && lvl <= minLevel) {
      const first = (pTokens[0] || '').toLowerCase();
      if (first !== tokens[0]!.toLowerCase() && first !== (tokens[ti] || '').toLowerCase()) {
        ti = 0;
        minLevel = 0;
      }
    }
    let matchedHere = 0;
    let tempIdx = ti;
    for (const pt of pTokens) {
      if (tempIdx < tokens.length && pt.toLowerCase() === tokens[tempIdx]!.toLowerCase()) {
        tempIdx++;
        matchedHere++;
      } else {
        break;
      }
    }
    if (matchedHere > 0 && (ti === 0 || lvl > minLevel)) {
      ti = tempIdx;
      minLevel = lvl;
      lastMatched = p;
      if (ti === tokens.length) return p;
    }
  }
  return lastMatched;
}

export function findParagraphRange(root: Element | null | undefined, pText: string): HTMLElement[] {
  const clean = (pText || '').trim();
  if (!clean || !root) return [];
  const rangeM = /^\s*((?:\([a-zA-Z0-9]{1,4}\))+)\s*(?:-|–|through|to)\s*((?:\([a-zA-Z0-9]{1,4}\))+)\s*$/i.exec(clean);
  if (rangeM) {
    const startEl = findParagraphElement(root, rangeM[1]);
    const endEl = findParagraphElement(root, rangeM[2]);
    if (startEl && endEl) {
      const paras = [...root.querySelectorAll<HTMLElement>('.reg-p')];
      const i1 = paras.indexOf(startEl);
      const i2 = paras.indexOf(endEl);
      if (i1 >= 0 && i2 >= i1 && i2 - i1 < 16) return paras.slice(i1, i2 + 1);
      return [startEl];
    }
    if (startEl) return [startEl];
  }
  const hit = findParagraphElement(root, clean);
  return hit ? [hit] : [];
}

export function resolveAnchorTargets(root: Element | null | undefined, target: string): HTMLElement[] {
  if (!root || !target) return [];
  const clean = String(target).trim();
  if (!clean) return [];
  const bareId = clean.startsWith('#') ? clean.slice(1) : clean;
  if (/^(table|fig|figure|appendix|fn|ftref|sec|p)-?[a-zA-Z0-9_.-]+$/i.test(bareId)) {
    try {
      const el = root.querySelector<HTMLElement>(`#${CSS.escape(bareId)}`);
      if (el) return [el];
    } catch { /* invalid selector fallback */ }
  }
  return findParagraphRange(root, clean);
}

/** Whether `root` (or the `.full-section` containing `trigger`) holds a target anchor. */
export function hasAnchorTarget(root: Element | null | undefined, trigger: Element | null | undefined, target: string): boolean {
  const scope = trigger?.closest('.full-section') || root;
  return resolveAnchorTargets(scope, target).length > 0;
}

export function flashElements(els: HTMLElement[], scroll = true): void {
  if (!els || !els.length) return;
  for (const el of els) {
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
  }
  if (scroll) {
    smoothScrollToTarget(els[0], { block: 'center' });
  }
}

export function highlightTarget(root: Element | null | undefined, target: string, delay = 120): void {
  setTimeout(() => {
    const hits = resolveAnchorTargets(root, target);
    flashElements(hits, true);
  }, delay);
}

function slugifyAnchor(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

export function enhanceDomAnchors(root: Element | null = dom.view): void {
  if (!root) return;
  const targets = new Map<string, { label: string; id: string }>();

  let figSeq = 0;
  for (const fig of root.querySelectorAll('.reg-figure')) {
    const cap = fig.previousElementSibling?.classList.contains('reg-label')
      ? (fig.previousElementSibling.textContent || '').trim()
      : '';
    const m = /^\s*(Figure\s+[A-Z0-9]+(?:[.-][A-Z0-9]+)*)\b/i.exec(cap);
    if (!fig.id) {
      figSeq++;
      const base = m ? `fig-${slugifyAnchor(m[1]!.replace(/^figure\s+/i, ''))}` : `fig-${figSeq}`;
      let id = base;
      let n = 2;
      while (root.querySelector(`#${CSS.escape(id)}`)) {
        id = `${base}-${n++}`;
      }
      fig.id = id;
    }
    if (m) targets.set(m[1]!.toLowerCase(), { label: m[1]!, id: fig.id });
  }

  for (const w of root.querySelectorAll('.table-wrap[id^="table-"]')) {
    const cap = w.querySelector('caption')?.textContent || '';
    const m = /^\s*(Table\s+[A-Z0-9]+(?:[.-][A-Z0-9]+)*)\b/i.exec(cap);
    if (m) targets.set(m[1]!.toLowerCase(), { label: m[1]!, id: w.id });
  }

  for (const appEl of root.querySelectorAll('.reg-appendix[id^="appendix-"]')) {
    const head = appEl.querySelector('.cfr-appendix-kicker, .cfr-appendix-title, .reg-subhead, .reg-label, .reg-p')?.textContent || '';
    const m = /^\s*(Appendix\s+[A-Z0-9]+(?:[.-][A-Z0-9]+)*)\b/i.exec(head);
    if (m) targets.set(m[1]!.toLowerCase(), { label: m[1]!, id: appEl.id });
  }

  if (!targets.size) return;
  // Longest labels first so `Table 1-A` links before `Table 1` can shadow it.
  const pattern = [...targets.keys()]
    .sort((a, b) => b.length - a.length)
    .map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|');
  const re = new RegExp(`\\b(${pattern})\\b`, 'gi');

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent || !parent.closest('.reg-body') || parent.closest('a, button, caption, .reg-table')) {
        return NodeFilter.FILTER_REJECT;
      }
      const txt = node.nodeValue || '';
      return /(?:table|figure|appendix)/i.test(txt) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });

  const nodes: Node[] = [];
  let n: Node | null;
  while ((n = walker.nextNode())) nodes.push(n);
  for (const textNode of nodes) {
    const val = textNode.nodeValue || '';
    re.lastIndex = 0;
    if (!re.test(val)) continue;
    re.lastIndex = 0;
    const frag = document.createDocumentFragment();
    let last = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(val)) !== null) {
      if (match.index > last) frag.appendChild(document.createTextNode(val.slice(last, match.index)));
      const hit = targets.get(match[1]!.toLowerCase());
      if (hit) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'xref xref-anchor';
        btn.dataset.anchor = hit.id;
        btn.textContent = match[0];
        frag.appendChild(btn);
      } else {
        frag.appendChild(document.createTextNode(match[0]));
      }
      last = match.index + match[0].length;
    }
    if (last < val.length) frag.appendChild(document.createTextNode(val.slice(last)));
    textNode.parentNode?.replaceChild(frag, textNode);
  }
}

export function resolveParagraphPath(root: Element | null | undefined, paraEl: Element | null | undefined): string {
  if (!root || !paraEl) return '';
  const scope = paraEl.closest('.reg-unit') || root;
  const paras = [...scope.querySelectorAll('.reg-p')];
  const idx = paras.indexOf(paraEl);
  const levelOf = (el: Element): number => Number(/\blvl-(\d+)\b/.exec(el.className)?.[1] || 0);
  const marksOf = (el: Element): string => el.querySelector('.pmark')?.textContent || '';
  if (idx < 0) return paragraphPathFrom([{ lvl: 1, marks: marksOf(paraEl) }], 0);
  return paragraphPathFrom(paras.map(p => ({ lvl: levelOf(p), marks: marksOf(p) })), idx);
}

export function formatCfrCitation(title: number | string, sectionLabelOrId: string, para = ''): string {
  const cleanLabel = String(sectionLabelOrId || '').trim();
  const numPart = cleanLabel.startsWith('§') ? cleanLabel : `§ ${cleanLabel}`;
  return `${title} C.F.R. ${numPart}${para || ''}`;
}

/** The citation for a workspace reference: "29 U.S.C. § 655(b)(1)" for a statute, else CFR form. */
export function formatRefCitation(ref: WorkspaceSectionRef, para = ''): string {
  if (ref.tier === USC_TIER) return `${uscCite(ref.title)} § ${ref.id}${para || ''}`;
  if (ref.tier === CONST_TIER) return constCitation(ref.label);
  if (ref.tier === PLAW_TIER) return `${ref.label}${para ? ` ${para}` : ''}`;
  return formatCfrCitation(ref.title, cleanInlineLabel(ref.label), para);
}

export function wrapIbrMentions(root: Element | null | undefined, ibrList: IbrMatch[]): void {
  if (!root || !Array.isArray(ibrList) || !ibrList.length) return;
  const byMatch = new Map<string, IbrMatch>();
  for (const item of ibrList) {
    if (!item || !item.match_text) continue;
    byMatch.set(item.match_text.toLowerCase(), item);
    if (item.code) byMatch.set(item.code.toLowerCase(), item);
  }
  if (!byMatch.size) return;
  const escaped = [...byMatch.keys()]
    .sort((a, b) => b.length - a.length)
    .map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|');
  const re = new RegExp(`(${escaped})`, 'gi');

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent || !parent.closest('.reg-body') || parent.closest('a, button, .pmark, .runin')) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const nodes: Node[] = [];
  let n: Node | null;
  while ((n = walker.nextNode())) nodes.push(n);
  for (const textNode of nodes) {
    const val = textNode.nodeValue || '';
    re.lastIndex = 0;
    if (!re.test(val)) continue;
    re.lastIndex = 0;
    const frag = document.createDocumentFragment();
    let last = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(val)) !== null) {
      if (match.index > last) frag.appendChild(document.createTextNode(val.slice(last, match.index)));
      const item = byMatch.get(match[1]!.toLowerCase());
      if (item) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'xref xref-ibr';
        btn.dataset.ibrCode = item.code;
        btn.title = item.approved_in
          ? `${item.code} — ${item.exact ? 'IBR approved' : 'Closest approved edition (edition mismatch)'} in ${item.approved_in.label}${item.approved_in.para || ''}`
          : `${item.code} (${item.org_name || item.org})`;
        btn.textContent = match[0];
        frag.appendChild(btn);
      } else {
        frag.appendChild(document.createTextNode(match[0]));
      }
      last = match.index + match[0].length;
    }
    if (last < val.length) frag.appendChild(document.createTextNode(val.slice(last)));
    textNode.parentNode?.replaceChild(frag, textNode);
  }
}

export interface ParsedAppendixHeading {
  code: string;
  kicker: string;
  title: string;
  status: string;
}

const APPENDIX_HEAD_RE = /^Appendix\s+([A-Z0-9]+(?:[.-][A-Z0-9]+)*)\s*(?:to\s+(§+\s*[0-9A-Za-z.-]+(?:\s*,\s*Subpart\s+[A-Z0-9]+)?|Part\s+[0-9A-Za-z.-]+|Subpart\s+[A-Z0-9]+))?\s*[—–\-:]?\s*(.*)$/i;
const APPENDIX_STATUS_RE = /\s*\((Mandatory|Non-?Mandatory|Informative|Reserved)\)\s*$/i;

export function parseCfrAppendixHeading(raw: string): ParsedAppendixHeading | null {
  const clean = (raw || '').replace(/\s+/g, ' ').trim();
  const m = APPENDIX_HEAD_RE.exec(clean);
  if (!m) return null;
  const code = m[1]!.trim();
  const scope = (m[2] || '').replace(/\s+/g, ' ').trim();
  let rest = (m[3] || '').replace(/^[\s—–\-:]+/, '').trim();
  let status = '';
  const sm = APPENDIX_STATUS_RE.exec(rest);
  if (sm) {
    status = sm[1]!.replace(/^nonmandatory$/i, 'Non-Mandatory');
    rest = rest.slice(0, sm.index).trim();
  }
  const kickerBase = scope ? `Appendix ${code} to ${scope}` : `Appendix ${code}`;
  const kicker = status ? `${kickerBase} · ${status}` : kickerBase;
  return {
    code,
    kicker,
    title: rest || kickerBase,
    status,
  };
}

/** Detect broadside pages printed sideways (90° CCW) from a grayscale pixel buffer. */
export function detectSidewaysImagePixels(gray: Uint8Array, width: number, height: number): 0 | 90 {
  if (width < 2 || height < 2 || gray.length < width * height) return 0;
  if (height <= width * 1.25) return 0;
  let rowDiff = 0;
  let colDiff = 0;
  const rowCounts = new Float64Array(height);
  const colCounts = new Float64Array(width);
  for (let y = 0; y < height; y++) {
    let rc = 0;
    const base = y * width;
    for (let x = 0; x < width; x++) {
      if (gray[base + x]! < 200) {
        rc++;
        colCounts[x] = colCounts[x]! + 1;
      }
    }
    rowCounts[y] = rc / width;
  }
  for (let x = 0; x < width; x++) colCounts[x] = colCounts[x]! / height;
  for (let y = 0; y < height - 1; y++) rowDiff += Math.abs(rowCounts[y + 1]! - rowCounts[y]!);
  for (let x = 0; x < width - 1; x++) colDiff += Math.abs(colCounts[x + 1]! - colCounts[x]!);
  rowDiff /= (height - 1);
  colDiff /= (width - 1);

  let hTrans = 0;
  let vTrans = 0;
  for (let y = 0; y < height; y++) {
    const base = y * width;
    for (let x = 0; x < width - 1; x++) {
      if ((gray[base + x]! < 200) !== (gray[base + x + 1]! < 200)) hTrans++;
    }
  }
  for (let y = 0; y < height - 1; y++) {
    const base = y * width;
    for (let x = 0; x < width; x++) {
      if ((gray[base + x]! < 200) !== (gray[base + width + x]! < 200)) vTrans++;
    }
  }
  const total = width * height;
  hTrans /= total;
  vTrans /= total;
  return colDiff > rowDiff * 1.8 && hTrans > vTrans * 1.25 ? 90 : 0;
}

const orientationBoundRoots = new WeakSet<Element>();
const modalBoundRoots = new WeakSet<Element>();
const brokenFallbackRoots = new WeakMap<Element, (() => string) | undefined>();

function detectImageRotationViaCanvas(img: HTMLImageElement): 0 | 90 {
  if (typeof document === 'undefined' || !img.naturalWidth || !img.naturalHeight) return 0;
  if (img.naturalHeight <= img.naturalWidth * 1.25 || img.naturalHeight < 300) return 0;
  try {
    const scale = Math.min(1, 360 / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(2, Math.round(img.naturalWidth * scale));
    const h = Math.max(2, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return 0;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const rgba = ctx.getImageData(0, 0, w, h).data;
    const gray = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
      gray[i] = Math.round((rgba[p]! * 299 + rgba[p + 1]! * 587 + rgba[p + 2]! * 114) / 1000);
    }
    return detectSidewaysImagePixels(gray, w, h);
  } catch {
    return 0;
  }
}

export function applyFigureOrientation(img: HTMLImageElement): void {
  if (img.dataset.uprightApplied === '1' || !img.complete || !img.naturalWidth || !img.naturalHeight) return;
  const fig = img.closest<HTMLElement>('.reg-figure, .peek-fig-mat');
  if (!fig) return;
  let rot: 0 | 90 = Number(fig.dataset.figRot || 0) === 90 ? 90 : 0;
  if (rot === 0 && img.naturalHeight > img.naturalWidth * 1.25 && img.naturalHeight >= 300) {
    rot = detectImageRotationViaCanvas(img);
  }
  if (rot !== 90) return;
  const dataUrl = rotateImageOnCanvas(img, 90);
  if (!dataUrl) return;
  img.dataset.uprightApplied = '1';
  fig.dataset.figRot = '90';
  fig.dataset.uprightDataUrl = dataUrl;
  img.src = dataUrl;
}

export function bindFigureOrientationHandler(root: Element | null | undefined): void {
  if (!root || orientationBoundRoots.has(root)) return;
  orientationBoundRoots.add(root);
  root.addEventListener('load', (e) => {
    const img = e.target;
    if (img instanceof HTMLImageElement && (img.classList.contains('reg-img') || img.classList.contains('peek-fig-img'))) {
      applyFigureOrientation(img);
    }
  }, true);
}

export function bindFigureClickModal(root: Element | null | undefined): void {
  if (!root || modalBoundRoots.has(root)) return;
  modalBoundRoots.add(root);
  root.addEventListener('click', (e) => {
    const ev = e as MouseEvent;
    if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    const figLink = (e.target as Element | null)?.closest('a.reg-figure:not(.is-broken)');
    if (figLink && root.contains(figLink)) {
      e.preventDefault();
      openFigureModal(figLink);
    }
  });
}

async function fetchCachedFigureMap(
  opts: { title?: number; sectionId?: string; part?: string },
  uncachedIds: string[],
): Promise<Record<string, { url: string; rotation?: number }>> {
  const out: Record<string, { url: string; rotation?: number }> = {};
  if (opts.title) {
    const res = await getJSON<{
      cached?: number;
      figures?: Record<string, { url: string; rotation?: number }>;
    }>('/api/figures/cache', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: opts.title,
        ...(opts.sectionId ? { section_id: opts.sectionId } : {}),
        ...(opts.part ? { part: opts.part } : {}),
      }),
    });
    return res?.figures || out;
  }
  const uniqueIds = [...new Set(uncachedIds.filter(Boolean))];
  for (let i = 0; i < uniqueIds.length; i += 150) {
    const batch = uniqueIds.slice(i, i + 150);
    const res = await getJSON<{
      cached?: number;
      figures?: Record<string, { url: string; rotation?: number }>;
    }>('/api/figures/cache', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: batch }),
    });
    Object.assign(out, res?.figures || {});
  }
  return out;
}

export async function ensureOfflineFigures(
  root: Element | null | undefined,
  opts: { title?: number; sectionId?: string; part?: string } = {},
): Promise<void> {
  if (typeof document === 'undefined' || !root) return;
  for (const img of root.querySelectorAll<HTMLImageElement>('img.reg-img')) {
    if (img.complete && img.naturalWidth > 0) applyFigureOrientation(img);
  }
  if (state.hostedSession?.hosted && !isHostedAdmin()) return;
  const uncached = [...root.querySelectorAll<HTMLAnchorElement>('.reg-figure[data-uncached-fig]')];
  if (!uncached.length) return;
  try {
    const ids = uncached.map(el => el.dataset.uncachedFig || '').filter(Boolean);
    const map = await fetchCachedFigureMap(opts, ids);
    if (!root.isConnected) return;
    for (const fig of root.querySelectorAll<HTMLAnchorElement>('.reg-figure[data-uncached-fig]')) {
      const fid = fig.dataset.uncachedFig || '';
      const hit = map[fid];
      if (!hit?.url) continue;
      delete fig.dataset.uncachedFig;
      fig.dataset.figId = fid;
      fig.classList.remove('is-broken');
      fig.classList.add('is-cached');
      if (hit.rotation === 90) fig.dataset.figRot = '90';
      else delete fig.dataset.figRot;
      fig.href = hit.url;
      fig.title = 'Open full-size figure';
      let img = fig.querySelector<HTMLImageElement>('img.reg-img');
      if (!img) {
        img = document.createElement('img');
        img.className = 'reg-img';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.alt = 'Figure';
        fig.innerHTML = '';
        fig.appendChild(img);
      }
      delete img.dataset.uprightApplied;
      img.src = hit.url;
      const note = root.querySelector(`.reg-figure-note[data-fig-note="${CSS.escape(fid)}"]`)
        || (fig.nextElementSibling?.classList.contains('reg-figure-note') ? fig.nextElementSibling : null);
      note?.remove();
      if (img.complete && img.naturalWidth > 0) applyFigureOrientation(img);
    }
  } catch {
    // Offline or blocked: keep the graceful remote link fallback.
  }
}

export function enhanceDefinedTerms(root: ParentNode | null): void {
  if (!root) return;
  // Restrained emphasis on lead-in defined terms (e.g. "<em>Hazard category</em> means…" or USLM <dfn>).
  for (const p of root.querySelectorAll<HTMLElement>('.reg-p')) {
    let firstContent: Node | null = null;
    for (const node of p.childNodes) {
      if (node.nodeType === Node.TEXT_NODE && !(node.nodeValue || '').trim()) continue;
      if (node instanceof Element && node.classList.contains('pmark')) continue;
      firstContent = node;
      break;
    }
    if (firstContent instanceof HTMLElement && (firstContent.tagName === 'EM' || firstContent.tagName === 'DFN')) {
      const hasTrailing = Boolean(
        (firstContent.nextSibling?.nodeType === Node.TEXT_NODE && (firstContent.nextSibling.nodeValue || '').trim())
        || firstContent.nextElementSibling,
      );
      if (hasTrailing) firstContent.classList.add('def-term');
    }
  }
}

export function enhanceCfrSectionDom(root: ParentNode | null): void {
  if (!root) return;
  for (const runin of root.querySelectorAll<HTMLElement>('.reg-body > .reg-p.lvl-1 > strong.runin, .reg-unit .reg-body > .reg-p.lvl-1 > strong.runin')) {
    const txt = (runin.textContent || '').replace(/[.\s]*[—–]+\s*$/, '').replace(/\.\s*$/, '').trim();
    if (txt) runin.textContent = txt;
  }
  enhanceDefinedTerms(root);
  // Clear editorial banners and separators for embedded CFR appendices.
  for (const h3 of [...root.querySelectorAll<HTMLElement>('h3.reg-subhead')]) {
    const parsed = parseCfrAppendixHeading(h3.textContent || '');
    if (!parsed) continue;
    const banner = document.createElement('header');
    banner.className = 'cfr-appendix-banner';
    banner.innerHTML = `<div class="cfr-appendix-kicker">${escapeHtml(parsed.kicker)}</div><h3 class="cfr-appendix-title">${escapeHtml(parsed.title)}</h3>`;
    h3.replaceWith(banner);
    const unit = banner.closest<HTMLElement>('.reg-unit');
    if (unit) unit.classList.add('is-appendix-start');
  }
  for (const unit of root.querySelectorAll<HTMLElement>('.reg-unit[data-unit^="appendix-"]')) {
    if (!unit.classList.contains('is-appendix-start')) unit.classList.add('is-appendix-chapter');
  }
  for (const img of root.querySelectorAll<HTMLImageElement>('img.reg-img')) {
    if (img.complete && img.naturalWidth > 0) applyFigureOrientation(img);
  }
  for (const details of [...root.querySelectorAll<HTMLDetailsElement>('details.reg-history')]) {
    const clone = details.cloneNode(true) as HTMLDetailsElement;
    clone.querySelector('summary')?.remove();
    const bodyHtml = clone.innerHTML.trim();
    const plainLen = (clone.textContent || '').replace(/\s+/g, ' ').trim().length;
    const foldable = plainLen > 260;
    const footer = document.createElement('footer');
    footer.className = `usc-credit-block cfr-history-block${foldable ? ' is-foldable' : ''}`;
    footer.setAttribute('aria-label', 'Source and amendment history');
    footer.innerHTML = `<div class="usc-credit-head">
        <span class="usc-credit-title">Source &amp; Amendment History</span>
      </div>
      <div class="usc-credit-body">${bodyHtml}</div>
      ${foldable ? '<button type="button" class="inline-link usc-credit-toggle" data-cfr-history-toggle aria-expanded="false">Show full history</button>' : ''}`;
    details.replaceWith(footer);
  }
}

export function renderViewError(
  container: Element | null | undefined,
  title: string,
  message: string,
  { retryLabel = 'Try again', onRetry = null }: { retryLabel?: string; onRetry?: (() => void) | null } = {},
): void {
  if (!container) return;
  container.innerHTML = emptyStateHtml({
    title,
    body: escapeHtml(message),
    actionsHtml: onRetry ? `<button type="button" class="btn" id="view-err-retry">${escapeHtml(retryLabel)}</button>` : '',
  });
  if (onRetry) {
    document.getElementById('view-err-retry')?.addEventListener('click', onRetry);
  }
}

export type ParsedCfrHref =
  | { kind: 'section'; title: number; section: string; unit: string | null; para: string | null }
  | { kind: 'part'; title: number; part: string };

export function parseCfrHref(href: string | null | undefined, fallbackTitle = 0): ParsedCfrHref | null {
  if (!href) return null;
  if (href.startsWith('#')) {
    const [pathPart = '', qs] = href.slice(1).split('?');
    const params = new URLSearchParams(qs || '');
    const mCorpusSec = /^\/corpus\/(?:federal-reg|cfr)\/[^/]+\/(\d+)\/section\/([^/]+)(?:\/([^/]+))?$/.exec(pathPart);
    if (mCorpusSec) {
      return {
        kind: 'section',
        title: parseInt(mCorpusSec[1]!, 10),
        section: decodeURIComponent(mCorpusSec[2]!),
        unit: mCorpusSec[3] ? decodeURIComponent(mCorpusSec[3]) : null,
        para: params.get('p') || null,
      };
    }
    const mTitleSec = /^\/title\/(\d+)\/section\/([^/]+)(?:\/([^/]+))?$/.exec(pathPart);
    if (mTitleSec) {
      return {
        kind: 'section',
        title: parseInt(mTitleSec[1]!, 10),
        section: decodeURIComponent(mTitleSec[2]!),
        unit: mTitleSec[3] ? decodeURIComponent(mTitleSec[3]) : null,
        para: params.get('p') || null,
      };
    }
    const mSec = /^\/section\/([^/]+)(?:\/([^/]+))?$/.exec(pathPart);
    if (mSec && fallbackTitle > 0) {
      return {
        kind: 'section',
        title: fallbackTitle,
        section: decodeURIComponent(mSec[1]!),
        unit: mSec[2] ? decodeURIComponent(mSec[2]) : null,
        para: params.get('p') || null,
      };
    }
    const mCorpusPart = /^\/corpus\/(?:federal-reg|cfr)\/[^/]+\/(\d+)\/part\/([^/]+)$/.exec(pathPart);
    if (mCorpusPart) {
      return {
        kind: 'part',
        title: parseInt(mCorpusPart[1]!, 10),
        part: decodeURIComponent(mCorpusPart[2]!),
      };
    }
    const mTitlePart = /^\/title\/(\d+)\/part\/([^/]+)$/.exec(pathPart);
    if (mTitlePart) {
      return {
        kind: 'part',
        title: parseInt(mTitlePart[1]!, 10),
        part: decodeURIComponent(mTitlePart[2]!),
      };
    }
    const mPart = /^\/part\/([^/]+)$/.exec(pathPart);
    if (mPart && fallbackTitle > 0) {
      return {
        kind: 'part',
        title: fallbackTitle,
        part: decodeURIComponent(mPart[1]!),
      };
    }
  }
  return null;
}

export function bindBrokenImageFallback(root: Element | null | undefined, getEcfrUrl?: () => string): void {
  if (!root) return;
  const alreadyBound = brokenFallbackRoots.has(root);
  brokenFallbackRoots.set(root, getEcfrUrl);
  if (alreadyBound) return;
  root.addEventListener('error', (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || !img.classList.contains('reg-img')) return;
    const fig = img.closest<HTMLAnchorElement>('.reg-figure');
    if (!fig || fig.classList.contains('is-broken')) return;
    fig.classList.add('is-broken');
    const url = safeHttpUrl(brokenFallbackRoots.get(root)?.() || '');
    if (url) fig.href = url;
    fig.title = 'Figure not cached offline — open the official source';
    fig.innerHTML = `${icon('external')}<span>Figure — not cached offline; view on eCFR</span>`;
  }, true);
}

export function createParaToolsController({
  root,
  bodySelector = '.reg-body',
  paraSelector = '.reg-body .reg-p[id]',
  isActive,
  getSectionRef,
  formatCite = formatRefCitation,
  citeTitle = 'Copy legal citation',
  allowUnmarked = false,
}: {
  root: Element | null | undefined;
  bodySelector?: string;
  paraSelector?: string;
  isActive: () => boolean;
  getSectionRef: () => WorkspaceSectionRef | null;
  /** The citation Cite copies and Clip records; CFR form unless a corpus passes its own. */
  formatCite?: (ref: WorkspaceSectionRef, para: string, el: Element) => string;
  citeTitle?: string;
  /** Allow paragraph tools on unlettered paragraphs without `.pmark` (e.g. short Public Law sections). */
  allowUnmarked?: boolean;
}) {
  let bar: HTMLDivElement | null = null;
  let target: Element | null = null;

  const hide = () => {
    if (bar) bar.hidden = true;
    target = null;
  };

  const canAttach = (pEl: Element | null | undefined): pEl is Element =>
    Boolean(pEl && (allowUnmarked || pEl.querySelector('.pmark')));

  const show = (pEl: Element) => {
    if (!root?.querySelector(bodySelector) || !canAttach(pEl)) {
      hide();
      return;
    }
    if (!bar || !bar.isConnected) {
      bar = document.createElement('div');
      bar.className = 'para-tools';
      bar.setAttribute('aria-label', 'Paragraph actions');
      bar.innerHTML = `
        <button type="button" class="para-tool-btn" data-para-act="copy" title="${escapeHtml(citeTitle)}">${icon('link')} Cite</button>
        <button type="button" class="para-tool-btn" data-para-act="clip" title="Clip clause to workspace">${icon('bookmark')} Clip</button>
      `;
    }
    target = pEl;
    bar.hidden = false;
    pEl.appendChild(bar);
  };

  if (root) {
    root.addEventListener('mouseover', (e) => {
      if (!isActive()) return;
      const t = e.target as Element | null;
      if (bar && t && bar.contains(t)) return;
      const p = t?.closest(paraSelector);
      if (canAttach(p)) {
        if (p !== target) show(p);
      } else {
        hide();
      }
    });
    root.addEventListener('mouseleave', hide);
    // Keyboard path for Cite/Clip: tabbing into a citation link inside a paragraph reveals the
    // same paragraph tools (the bar's buttons follow in the tab order).
    root.addEventListener('focusin', (e) => {
      if (!isActive()) return;
      const t = e.target as Element | null;
      if (bar && t && bar.contains(t)) return;
      const p = t?.closest<HTMLElement>(paraSelector);
      if (canAttach(p)) show(p);
    });
    root.addEventListener('focusout', (e) => {
      const next = (e as FocusEvent).relatedTarget as Element | null;
      if (!next || !next.closest?.(paraSelector)) hide();
    });
  }

  const handleClick = async (e: Event): Promise<boolean> => {
    const btn = (e.target as Element | null)?.closest<HTMLElement>('.para-tool-btn[data-para-act]');
    if (!btn || !target || !isActive()) return false;
    e.preventDefault();
    e.stopPropagation();
    const ref = getSectionRef();
    if (!ref) return true;
    const para = resolveParagraphPath(root, target);
    const cite = formatCite(ref, para, target);
    if (btn.dataset.paraAct === 'copy') {
      await copyText(cite, `Copied ${cite}`, 'Couldn’t copy citation');
    } else if (btn.dataset.paraAct === 'clip') {
      const clone = target.cloneNode(true) as Element;
      clone.querySelectorAll('.para-tools').forEach(x => x.remove());
      // Footnotes referenced inside the clause: capture their text, drop the marker buttons.
      const footnotes: string[] = [];
      clone.querySelectorAll<HTMLElement>('.ftref[data-anchor]').forEach((ft) => {
        const anchor = ft.getAttribute('data-anchor');
        if (anchor) {
          const note = root?.querySelector<HTMLElement>(`.reg-footnote[id="${CSS.escape(anchor)}"]`);
          if (note) {
            const nc = note.cloneNode(true) as Element;
            nc.querySelectorAll('.fn-back').forEach(x => x.remove());
            const text = (nc.textContent || '').replace(/\s+/g, ' ').trim();
            if (text) footnotes.push(text);
          }
        }
        ft.remove();
      });
      // The full, untruncated clause text (no silent 320-char slice).
      const excerpt = (clone.textContent || '').replace(/\s+/g, ' ').trim();
      clipToWorkspace(ref, {
        para,
        quote: excerpt,
        cite,
        footnotes,
        edition: ref.edition || '',
        fetchedAt: ref.fetched_at || '',
        sourceUrl: ref.ecfr_url || '',
      });
    }
    return true;
  };

  return { hide, handleClick };
}
