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

import {
  createFlapQueue,
  diffFlapCells,
  normalizeFlapText,
  planFlapSteps,
  type FlapAlign,
  type FlapDirection,
} from '../core/split_flap_model';

export interface SplitFlapOpts {
  width: number;
  align?: FlapAlign;
  /** Full top+bottom flip cycle for one cell (before any stagger). */
  flipMs?: number;
  /** Left-to-right stagger added per cell index. */
  staggerMs?: number;
  /** Count mode steps numeric boards up/down instead of jumping in one flip. */
  mode?: 'direct' | 'count';
  /** Maximum intermediate steps when counting large deltas. */
  maxSteps?: number;
  /** Delay between consecutive count steps in milliseconds. */
  stepMs?: number;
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
  const mode = opts.mode ?? 'direct';
  const maxSteps = Math.max(1, Math.floor(opts.maxSteps ?? 6));
  const stepMs = Math.max(30, opts.stepMs ?? 80);
  let text = '';
  let currentShown = ' '.repeat(width);
  let stepGen = 0;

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
  const stepTimers = new Set<number>();
  const cellTimers = new Map<number, number[]>();

  const clearStepChain = () => {
    stepGen += 1;
    for (const t of stepTimers) {
      window.clearTimeout(t);
      timers.delete(t);
    }
    stepTimers.clear();
  };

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

  const flip = (
    index: number,
    from: string,
    to: string,
    dir: FlapDirection = 'up',
    customFlipMs?: number,
    customStaggerMs?: number,
  ) => {
    const cell = cells[index];
    if (!cell) return;
    // A newer target for this cell wins: cancel any in-flight flip timers first,
    // so overlapping rapid updates can never repaint a stale character.
    clearCellTimers(index);
    const wasFlipping = cell.el.classList.contains('is-flip');
    cell.el.classList.remove('is-flip', 'is-snap');
    const level = motionLevel();
    if (level !== 'full') {
      delete cell.el.dataset.sfDir;
      cell.el.style.removeProperty('--sf-delay');
      cell.el.style.removeProperty('--sf-flip');
      cell.el.classList.add('is-snap');
      paintRest(cell, to);
      const t = window.setTimeout(() => cell.el.classList.remove('is-snap'), 100);
      timers.add(t);
      cellTimers.set(index, [t]);
      return;
    }
    const effFlip = customFlipMs ?? flipMs;
    const effStagger = customStaggerMs ?? staggerMs;
    const delay = index * effStagger;
    cell.el.dataset.sfDir = dir === 'down' ? 'down' : 'up';
    if (customFlipMs !== undefined) {
      cell.el.style.setProperty('--sf-flip', `${effFlip}ms`);
    } else {
      cell.el.style.removeProperty('--sf-flip');
    }
    if (dir === 'down') {
      // Reverse roll (bottom-to-top): bottom flap folds up showing `from`,
      // top flap unfolds down showing `to`, revealing `to` on static bottom.
      cell.stF.textContent = from;
      cell.sbF.textContent = to;
      cell.fbF.textContent = from;
      cell.ftF.textContent = to;
    } else {
      // Forward roll (top-to-bottom): top flap folds away showing `from`,
      // bottom flap unfolds showing `to`, revealing `to` on static top.
      cell.stF.textContent = to;
      cell.sbF.textContent = from;
      cell.ftF.textContent = from;
      cell.fbF.textContent = to;
    }
    cell.el.style.setProperty('--sf-delay', `${delay}ms`);
    if (wasFlipping) void cell.el.offsetWidth;
    cell.el.classList.add('is-flip');
    const t = window.setTimeout(() => {
      cell.el.classList.remove('is-flip');
      delete cell.el.dataset.sfDir;
      cell.el.style.removeProperty('--sf-delay');
      cell.el.style.removeProperty('--sf-flip');
      paintRest(cell, to);
      timers.delete(t);
      cellTimers.delete(index);
    }, delay + effFlip);
    timers.add(t);
    cellTimers.set(index, [t]);
  };

  const queue = createFlapQueue({ settleMs: flipMs, align: opts.align });

  const set = (next: string) => {
    clearStepChain();
    for (let i = 0; i < width; i += 1) {
      clearCellTimers(i);
      const cell = cells[i]!;
      cell.el.classList.remove('is-flip', 'is-snap');
      delete cell.el.dataset.sfDir;
      cell.el.style.removeProperty('--sf-delay');
      cell.el.style.removeProperty('--sf-flip');
    }
    text = normalizeFlapText(next, width, opts.align);
    currentShown = text;
    for (let i = 0; i < width; i += 1) paintRest(cells[i]!, text[i] ?? ' ');
    sr.textContent = text.trim();
    // The board now shows `text`: tell the queue so the next update flips only
    // the digits that actually change.
    queue.prime(text, width);
  };

  const update = (next: string) => {
    clearStepChain();
    const target = normalizeFlapText(next, width, opts.align);
    if (mode === 'count' && motionLevel() === 'full') {
      const plan = planFlapSteps(currentShown.trim(), next.trim(), { maxSteps });
      if (plan.steps.length === 0) return;
      if (plan.steps.length === 1) {
        const single = normalizeFlapText(plan.steps[0]!, width, opts.align);
        const event = queue.push(single, width);
        for (const c of event.cells) flip(c.index, c.from, c.to, plan.direction);
        currentShown = single;
        if (event.cells.length || queue.pending() !== null) {
          sr.textContent = single.trim();
        }
        return;
      }
      const myGen = stepGen;
      sr.textContent = target.trim();
      const effStagger = Math.min(staggerMs, 10);
      plan.steps.forEach((stepVal, i) => {
        const runStep = () => {
          if (myGen !== stepGen) return;
          const stepTarget = normalizeFlapText(stepVal, width, opts.align);
          const diff = diffFlapCells(currentShown, stepTarget, width, opts.align);
          currentShown = stepTarget;
          queue.prime(stepTarget, width);
          const isLast = i === plan.steps.length - 1;
          const effFlip = isLast ? Math.min(flipMs, 180) : Math.min(flipMs, stepMs + 25);
          for (const c of diff) flip(c.index, c.from, c.to, plan.direction, effFlip, effStagger);
        };
        if (i === 0) {
          runStep();
        } else {
          const st = window.setTimeout(() => {
            stepTimers.delete(st);
            timers.delete(st);
            runStep();
          }, i * stepMs);
          timers.add(st);
          stepTimers.add(st);
        }
      });
      return;
    }

    const event = queue.push(target, width);
    for (const c of event.cells) flip(c.index, c.from, c.to);
    currentShown = target;
    if (event.cells.length || queue.pending() !== null) {
      sr.textContent = target.trim();
    }
  };

  set(' '.repeat(width));
  return {
    update,
    set,
    destroy() {
      clearStepChain();
      for (const t of timers) window.clearTimeout(t);
      timers.clear();
      queue.destroy();
      host.replaceChildren(sr);
    },
  };
}

// Keep diffFlapCells imported-reachable for direct callers (parity with the engine).
export { diffFlapCells };
