/** Split-flap board component: anodized-aluminum mechanical cells driven by
 *  the pure engine in core/split_flap_model.ts.
 *
 *  - Visual layers are aria-hidden; one .sr-only node carries the readout.
 *  - Each cell has 4 layers: static top (shows `to`), static bottom (shows
 *    `from`), flap-top (folds 0 -> -90 deg showing `from`) and flap-bottom
 *    (unfolds 90 -> 0 deg showing `to` half a cycle later). Sequential
 *    hinge physics, per-cell left-to-right stagger, hinge shading.
 *  - Reduced motion (prefers-reduced-motion or html[data-motion]="less"/"none")
 *    skips the 3D rotation entirely: a 100ms opacity snap instead. */

import { createFlapQueue, diffFlapCells, normalizeFlapText, type FlapAlign } from '../core/split_flap_model';

export interface SplitFlapOpts {
  width: number;
  align?: FlapAlign;
  /** Full top+bottom flip cycle for one cell (before any stagger). */
  flipMs?: number;
  /** Left-to-right stagger added per cell index. */
  staggerMs?: number;
}

export interface SplitFlapHandle {
  /** Animate to `text`; unchanged cells stay still. */
  update(text: string): void;
  /** Set the board instantly, no animation. */
  set(text: string): void;
  /** Clear every timer; the board keeps its current text. */
  destroy(): void;
}

const motionReduced = () =>
  typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function motionLevel(): 'full' | 'less' | 'none' {
  const attr = document.documentElement.dataset.motion;
  if (attr === 'none' || attr === 'less' || attr === 'full') return attr;
  return motionReduced() ? 'none' : 'full';
}

const DEFAULT_STAGGER_MS = 26;

function cellMarkup(char: string): string {
  return `<span class="sf-cell" aria-hidden="true">` +
    `<span class="sf-half sf-static-top"><span class="sf-face">${char}</span></span>` +
    `<span class="sf-half sf-static-bottom"><span class="sf-face">${char}</span></span>` +
    `<span class="sf-half sf-flap sf-flap-top"><span class="sf-face">${char}</span></span>` +
    `<span class="sf-half sf-flap sf-flap-bottom"><span class="sf-face">${char}</span></span>` +
    `</span>`;
}

/** Static board markup for one row (rest state: statics and flaps agree). */
export function splitFlapHtml(text: string, width: number, align: FlapAlign = 'left'): string {
  const chars = [...normalizeFlapText(text, width, align)];
  return `<span class="sf-row" data-sf-row>${chars.map(cellMarkup).join('')}</span>`;
}

interface CellLayers {
  el: HTMLElement;
  stF: HTMLElement; // static top face (target char, revealed as flap folds)
  sbF: HTMLElement; // static bottom face (old char until flap unfolds)
  ftF: HTMLElement; // flap top face (old char, folds away)
  fbF: HTMLElement; // flap bottom face (new char, unfolds)
}

export function createSplitFlap(host: HTMLElement, opts: SplitFlapOpts): SplitFlapHandle {
  const width = Math.max(1, Math.floor(opts.width));
  const flipMs = Math.max(80, opts.flipMs ?? 520);
  const staggerMs = Math.max(0, opts.staggerMs ?? DEFAULT_STAGGER_MS);
  let text = '';

  const sr = document.createElement('span');
  sr.className = 'sr-only';
  sr.setAttribute('aria-live', 'off');
  host.classList.add('sf-board');
  host.style.setProperty('--sf-flip', `${flipMs}ms`);
  host.append(sr);

  const mkFace = (cls: string): HTMLElement => {
    const n = document.createElement('span');
    n.className = cls;
    n.textContent = ' ';
    return n;
  };
  const mkHalf = (cls: string): HTMLElement => {
    const n = document.createElement('span');
    n.className = cls;
    return n;
  };

  const cells: CellLayers[] = [];
  for (let i = 0; i < width; i += 1) {
    const el = mkHalf('sf-cell');
    el.setAttribute('aria-hidden', 'true');
    const parts: Array<[string, string]> = [
      ['sf-half sf-static-top', 'st'],
      ['sf-half sf-static-bottom', 'sb'],
      ['sf-half sf-flap sf-flap-top', 'ft'],
      ['sf-half sf-flap sf-flap-bottom', 'fb'],
    ];
    const faces: Record<string, HTMLElement> = {};
    for (const [cls, key] of parts) {
      const half = mkHalf(cls);
      const face = mkFace('sf-face');
      half.append(face);
      el.append(half);
      faces[key] = face;
    }
    host.append(el);
    cells.push({ el, stF: faces.st!, sbF: faces.sb!, ftF: faces.ft!, fbF: faces.fb! });
  }

  const timers = new Set<number>();
  const cellTimers = new Map<number, number[]>();

  const clearCellTimers = (index: number) => {
    const pending = cellTimers.get(index);
    if (!pending) return;
    for (const t of pending) {
      window.clearTimeout(t);
      timers.delete(t);
    }
    cellTimers.delete(index);
  };

  const paintRest = (cell: CellLayers, char: string) => {
    cell.stF.textContent = char;
    cell.sbF.textContent = char;
    cell.ftF.textContent = char;
    cell.fbF.textContent = char;
  };

  const flip = (index: number, from: string, to: string) => {
    const cell = cells[index];
    if (!cell) return;
    // A newer target for this cell wins: cancel any in-flight flip timers first,
    // so overlapping rapid updates can never repaint a stale character.
    clearCellTimers(index);
    cell.el.classList.remove('is-flip', 'is-snap');
    const level = motionLevel();
    if (level !== 'full') {
      cell.el.classList.add('is-snap');
      paintRest(cell, to);
      const t = window.setTimeout(() => cell.el.classList.remove('is-snap'), 100);
      timers.add(t);
      cellTimers.set(index, [t]);
      return;
    }
    const delay = index * staggerMs;
    // Under the folding top flap sits the NEW top half; on the bottom half the
    // OLD lower half shows until the unfolding flap covers it.
    cell.stF.textContent = to;
    cell.sbF.textContent = from;
    cell.ftF.textContent = from;
    cell.fbF.textContent = to;
    cell.el.style.setProperty('--sf-delay', `${delay}ms`);
    cell.el.classList.add('is-flip');
    const t = window.setTimeout(() => {
      cell.el.classList.remove('is-flip');
      cell.el.style.removeProperty('--sf-delay');
      paintRest(cell, to);
      timers.delete(t);
      cellTimers.delete(index);
    }, delay + flipMs);
    timers.add(t);
    cellTimers.set(index, [t]);
  };

  const queue = createFlapQueue({ settleMs: flipMs, align: opts.align });

  const set = (next: string) => {
    for (let i = 0; i < width; i += 1) {
      clearCellTimers(i);
      const cell = cells[i]!;
      cell.el.classList.remove('is-flip', 'is-snap');
      cell.el.style.removeProperty('--sf-delay');
    }
    text = normalizeFlapText(next, width, opts.align);
    for (let i = 0; i < width; i += 1) paintRest(cells[i]!, text[i] ?? ' ');
    sr.textContent = text.trim();
    // The board now shows `text`: tell the queue so the next update flips only
    // the digits that actually change.
    queue.prime(text, width);
  };

  const update = (next: string) => {
    const target = normalizeFlapText(next, width, opts.align);
    const event = queue.push(target, width);
    for (const c of event.cells) flip(c.index, c.from, c.to);
    if (event.cells.length || queue.pending() !== null) {
      sr.textContent = target.trim();
    }
  };

  set(' '.repeat(width));
  return {
    update,
    set,
    destroy() {
      for (const t of timers) window.clearTimeout(t);
      timers.clear();
      queue.destroy();
      host.replaceChildren(sr);
    },
  };
}

// Keep diffFlapCells imported-reachable for direct callers (parity with the engine).
export { diffFlapCells };
