/** Split-flap board component: anodized-aluminum mechanical cells driven by
 *  the pure engine in core/split_flap_model.ts.
 *
 *  - Visual halves are aria-hidden; one .sr-only node carries the readout.
 *  - Flips are two-phase (top fold, bottom unfold) via CSS keyframes with
 *    per-cell timers that destroy() clears.
 *  - Reduced motion (prefers-reduced-motion or html[data-motion]="less"/"none")
 *    skips the 3D rotation entirely: a 100ms opacity snap instead. */

import { createFlapQueue, diffFlapCells, normalizeFlapText, type FlapAlign } from '../core/split_flap_model';

export interface SplitFlapOpts {
  width: number;
  align?: FlapAlign;
  /** Flip duration; the fold/unfold halves each take half of it. */
  flipMs?: number;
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

function cellMarkup(char: string): string {
  return `<span class="sf-cell" aria-hidden="true">` +
    `<span class="sf-top"><span class="sf-face">${char}</span></span>` +
    `<span class="sf-bottom"><span class="sf-face">${char}</span></span>` +
    `</span>`;
}

/** Static board markup for one row. */
export function splitFlapHtml(text: string, width: number, align: FlapAlign = 'left'): string {
  const chars = [...normalizeFlapText(text, width, align)];
  return `<span class="sf-row" data-sf-row>${chars.map(cellMarkup).join('')}</span>`;
}

export function createSplitFlap(host: HTMLElement, opts: SplitFlapOpts): SplitFlapHandle {
  const width = Math.max(1, Math.floor(opts.width));
  const flipMs = Math.max(60, opts.flipMs ?? 600);
  let text = '';

  const sr = document.createElement('span');
  sr.className = 'sr-only';
  sr.setAttribute('aria-live', 'off');
  host.classList.add('sf-board');
  host.style.setProperty('--sf-flip', `${flipMs}ms`);
  host.append(sr);

  const cells: Array<{ top: HTMLElement; bottom: HTMLElement }> = [];
  for (let i = 0; i < width; i += 1) {
    const cell = document.createElement('span');
    cell.className = 'sf-cell';
    cell.setAttribute('aria-hidden', 'true');
    const top = document.createElement('span');
    top.className = 'sf-top';
    const bottom = document.createElement('span');
    bottom.className = 'sf-bottom';
    top.append(el('sf-face', ' '));
    bottom.append(el('sf-face', ' '));
    cell.append(top, bottom);
    host.append(cell);
    cells.push({ top, bottom });
  }

  function el(cls: string, char: string): HTMLElement {
    const n = document.createElement('span');
    n.className = cls;
    n.textContent = char;
    return n;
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

  const paint = (cell: { top: HTMLElement; bottom: HTMLElement }, char: string) => {
    (cell.top.firstChild as HTMLElement).textContent = char;
    (cell.bottom.firstChild as HTMLElement).textContent = char;
  };

  const flip = (index: number, from: string, to: string) => {
    const cell = cells[index];
    if (!cell) return;
    // A newer target for this cell wins: cancel any in-flight flip timers first,
    // so overlapping rapid updates can never repaint a stale character.
    clearCellTimers(index);
    const cellEl = cell.top.parentElement!;
    cellEl.classList.remove('is-flip', 'is-snap');
    const level = motionLevel();
    if (level === 'none' || level === 'less') {
      cellEl.classList.add('is-snap');
      paint(cell, to);
      const t = window.setTimeout(() => cellEl.classList.remove('is-snap'), 100);
      timers.add(t);
      cellTimers.set(index, [t]);
      return;
    }
    // Two-phase: the top half keeps the old char and folds away; the bottom
    // half swaps to the new char and unfolds from the hinge.
    (cell.top.firstChild as HTMLElement).textContent = from;
    (cell.bottom.firstChild as HTMLElement).textContent = to;
    cellEl.classList.add('is-flip');
    const t1 = window.setTimeout(() => {
      (cell.top.firstChild as HTMLElement).textContent = to;
      timers.delete(t1);
    }, flipMs / 2);
    const t2 = window.setTimeout(() => {
      cellEl.classList.remove('is-flip');
      paint(cell, to);
      timers.delete(t2);
      if (cellTimers.get(index)?.[1] === t2) cellTimers.delete(index);
    }, flipMs);
    timers.add(t1);
    timers.add(t2);
    cellTimers.set(index, [t1, t2]);
  };

  const queue = createFlapQueue({ settleMs: flipMs, align: opts.align });

  const set = (next: string) => {
    for (let i = 0; i < width; i += 1) {
      clearCellTimers(i);
      const cell = cells[i]!;
      cell.top.parentElement!.classList.remove('is-flip', 'is-snap');
    }
    text = normalizeFlapText(next, width, opts.align);
    for (let i = 0; i < width; i += 1) paint(cells[i]!, text[i] ?? ' ');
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
