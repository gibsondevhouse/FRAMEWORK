/** Pure split-flap engine: text normalization, per-cell diffing, a coalescing
 *  target queue, and the Washington D.C. Federal Register Public Inspection
 *  desk schedule (8:45 AM ET weekdays). Zero DOM, zero dependencies.
 *
 *  The mechanical metaphor: a Solari departure board. Every visible change is
 *  a physical flip of the cells whose character actually changed; unchanged
 *  digits stay still. Rapid target updates coalesce so the board always
 *  settles on the latest target with no stuck half-flipped cell. */

export type FlapAlign = 'left' | 'right';

/** Characters a flap can physically print. Uppercase alphanumerics plus the
 *  punctuation the board shows. Anything else folds to a blank cell. */
const FLAP_SAFE = /[A-Z0-9 !#$%&'()*+,./:;<=>?@[\]^_`{|}~"—-]/;

export function normalizeFlapText(raw: string, width: number, align: FlapAlign = 'left'): string {
  const safe = [...String(raw ?? '')]
    .map((ch) => {
      const up = ch.toUpperCase();
      return FLAP_SAFE.test(up) ? up : ' ';
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  if (safe.length >= width) return safe.slice(0, width);
  const pad = ' '.repeat(width - safe.length);
  return align === 'right' ? pad + safe : safe + pad;
}

export interface FlapCell {
  index: number;
  from: string;
  to: string;
}

/** Return only the cell indices whose character actually changed, so
 *  unchanged digits stay still during a board update. */
export function diffFlapCells(
  prev: string,
  next: string,
  width: number,
  align: FlapAlign = 'left',
): FlapCell[] {
  const a = normalizeFlapText(prev, width, align);
  const b = normalizeFlapText(next, width, align);
  const cells: FlapCell[] = [];
  for (let i = 0; i < width; i += 1) {
    if (a[i] !== b[i]) cells.push({ index: i, from: a[i] ?? ' ', to: b[i] ?? ' ' });
  }
  return cells;
}

/* ------------------------------------------------------------------ */
/* Count-up / count-down step planner                                  */
/* ------------------------------------------------------------------ */

export type FlapDirection = 'up' | 'down' | 'none';

export interface FlapStepPlan {
  steps: string[];
  direction: FlapDirection;
}

const NUMERIC_FLAP_RE = /^\d[\d,]*$/;
const COMMA_FMT = new Intl.NumberFormat('en-US');

/** Plan intermediate display strings when rolling a numeric flap board up or
 *  down to a new target. Non-numeric values fall back to a single direct swap. */
export function planFlapSteps(
  from: string,
  to: string,
  opts: { maxSteps?: number } = {},
): FlapStepPlan {
  const fromTrim = String(from ?? '').trim();
  const toTrim = String(to ?? '').trim();
  if (fromTrim === toTrim) return { steps: [], direction: 'none' };
  if (!NUMERIC_FLAP_RE.test(fromTrim) || !NUMERIC_FLAP_RE.test(toTrim)) {
    return { steps: [toTrim], direction: 'none' };
  }
  const a = Number(fromTrim.replace(/,/g, ''));
  const b = Number(toTrim.replace(/,/g, ''));
  if (!Number.isFinite(a) || !Number.isFinite(b) || a === b) {
    return { steps: a === b ? [] : [toTrim], direction: 'none' };
  }
  const direction: FlapDirection = b > a ? 'up' : 'down';
  const sign = b > a ? 1 : -1;
  const delta = Math.abs(b - a);
  const maxSteps = Math.max(1, Math.floor(opts.maxSteps ?? 6));
  const useCommas = toTrim.includes(',') || fromTrim.includes(',');
  const format = (n: number): string => (useCommas && n >= 1000 ? COMMA_FMT.format(n) : String(n));

  if (delta <= maxSteps) {
    const steps: string[] = [];
    for (let i = 1; i <= delta; i += 1) {
      steps.push(format(a + sign * i));
    }
    return { steps, direction };
  }

  const steps: string[] = [];
  let prevVal = a;
  for (let i = 1; i <= maxSteps; i += 1) {
    const t = i / maxSteps;
    const eased = 1 - Math.pow(1 - t, 2.2);
    const val = i === maxSteps ? b : Math.round(a + sign * delta * eased);
    if ((sign > 0 && val > prevVal && val <= b) || (sign < 0 && val < prevVal && val >= b)) {
      steps.push(format(val));
      prevVal = val;
    }
  }
  if (steps[steps.length - 1] !== format(b)) {
    steps.push(format(b));
  }
  return { steps, direction };
}

/* ------------------------------------------------------------------ */
/* Coalescing queue                                                    */
/* ------------------------------------------------------------------ */

export interface FlapFlipEvent {
  /** Cells to animate, in reading order. `from` is the character currently
   *  displayed on the board (mid-flight included), never the settled text. */
  cells: FlapCell[];
  /** Monotonic update generation; the component drops stale timers by it. */
  generation: number;
}

export interface FlapQueue {
  /** Request a new board text. Returns the flip event for this update
   *  (possibly empty when nothing visible changed) and schedules the settle. */
  push(text: string, width: number): FlapFlipEvent;
  /** Adopt `text` as the currently displayed board with no flips (used after an
   *  instant paint, so the next push diffs against what is actually shown). */
  prime(text: string, width: number): void;
  /** The text the board has settled on. */
  settled(): string;
  /** The latest requested text while a flip is in flight, else null. */
  pending(): string | null;
  /** Force the pending text to settle immediately (destroys the timer). */
  settleNow(): string;
  /** Clear the in-flight timer. The board keeps its settled text. */
  destroy(): void;
}

interface FlapQueueOpts {
  /** Milliseconds a flip takes before the board settles. */
  settleMs?: number;
  /** Alignment used to normalize board text (must match the painted board). */
  align?: FlapAlign;
  /** Injectable timer (tests flush synchronously). */
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export function createFlapQueue(opts: FlapQueueOpts = {}): FlapQueue {
  const settleMs = opts.settleMs ?? 600;
  const align = opts.align ?? 'left';
  const setTimer = opts.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));

  let settledText = '';
  let cellTargets: string[] = [];
  let pendingText: string | null = null;
  let timer: unknown = null;
  let generation = 0;

  const cancel = () => {
    if (timer !== null) { clearTimer(timer); timer = null; }
  };

  const settle = () => {
    timer = null;
    if (pendingText === null) return;
    settledText = pendingText;
    pendingText = null;
  };

  return {
    push(text, width) {
      const next = normalizeFlapText(text, width, align);
      if (next === pendingText) {
        return { cells: [], generation };
      }
      const cells: FlapCell[] = [];
      for (let i = 0; i < next.length; i += 1) {
        // Diff against what each cell is currently animating toward, so a
        // digit that already flipped to its target stays still on re-push.
        const from = cellTargets[i] ?? (settledText[i] ?? ' ');
        const to = next[i] ?? ' ';
        if (from !== to) cells.push({ index: i, from, to });
        cellTargets[i] = to;
      }
      if (cells.length === 0 && next === settledText) {
        // Nothing moved and nothing is new: no flip, no timer.
        pendingText = null;
        return { cells, generation };
      }
      pendingText = next;
      cancel();
      generation += 1;
      timer = setTimer(settle, settleMs);
      return { cells, generation };
    },
    prime(text, width) {
      cancel();
      const shown = normalizeFlapText(text, width, align);
      settledText = shown;
      cellTargets = [...shown];
      pendingText = null;
    },
    settled: () => settledText,
    pending: () => pendingText,
    settleNow() {
      settle();
      return settledText;
    },
    destroy() {
      cancel();
    },
  };
}

/* ------------------------------------------------------------------ */
/* D.C. Register desk clock (offline, America/New_York)                 */
/* ------------------------------------------------------------------ */

export interface RegisterScheduleState {
  /** Wall-clock time in Washington D.C., e.g. "8:44 AM". */
  clockEt: string;
  /** Board status line, e.g. "Public Inspection desk opens at 8:45 AM ET". */
  statusLabel: string;
  /** Short countdown for the flap readout, e.g. "opens in 12m" / "open until 5:00 PM". */
  countdownLabel: string;
  /** True while the desk is open (weekdays 8:45 AM – 5:00 PM ET). */
  isOpen: boolean;
}

const ET_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});
const WEEKDAY_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  weekday: 'short',
});

const OPEN_H = 8;
const OPEN_M = 45;
const CLOSE_H = 17;

/** ET wall-clock parts of an absolute instant, from Intl parts. */
function etParts(d: Date): { hour: number; minute: number; weekday: string } {
  const parts = ET_FMT.formatToParts(d);
  let hour = 0;
  let minute = 0;
  let dayPeriod = 'AM';
  for (const p of parts) {
    if (p.type === 'hour') hour = Number(p.value);
    else if (p.type === 'minute') minute = Number(p.value);
    else if (p.type === 'dayPeriod') dayPeriod = p.value;
  }
  if (dayPeriod === 'PM' && hour !== 12) hour += 12;
  if (dayPeriod === 'AM' && hour === 12) hour = 0;
  return { hour, minute, weekday: WEEKDAY_FMT.format(d) };
}

const isWeekend = (weekday: string) => weekday === 'Sat' || weekday === 'Sun';

/** Milliseconds from `from` to the next 8:45 AM ET on a weekday.
 *  Probes in 30-minute steps, then backs up and forward-fills minute by
 *  minute to land exactly on 8:45 (bounded: ≤ 31 refinement steps). */
function msToNextOpen(from: Date): number {
  const step = 30 * 60 * 1000;
  const minStep = 60 * 1000;
  const target = OPEN_H * 60 + OPEN_M;
  let t = from.getTime();
  let found = false;
  for (let i = 0; i < 7 * 48; i += 1) {
    const { hour, minute, weekday } = etParts(new Date(t));
    if (!isWeekend(weekday) && hour * 60 + minute >= target) { found = true; break; }
    t += step;
  }
  if (!found) return t - from.getTime();
  while (etParts(new Date(t - minStep)).hour * 60 + etParts(new Date(t - minStep)).minute >= target) t -= minStep;
  while (etParts(new Date(t)).hour * 60 + etParts(new Date(t)).minute < target) t += minStep;
  return t - from.getTime();
}

/** Offline schedule state for the 8:45 AM ET Public Inspection desk. */
export function registerScheduleState(now: Date): RegisterScheduleState {
  const { hour, minute, weekday } = etParts(now);
  const min = hour * 60 + minute;
  const openMin = OPEN_H * 60 + OPEN_M;
  const closeMin = CLOSE_H * 60;
  const isOpen = !isWeekend(weekday) && min >= openMin && min < closeMin;
  const clockEt = ET_FMT.format(now);

  let statusLabel: string;
  let countdownLabel: string;
  if (isOpen) {
    statusLabel = 'Public Inspection desk is open';
    countdownLabel = 'open until 5:00 PM ET';
  } else if (isWeekend(weekday)) {
    statusLabel = 'Public Inspection desk opens Monday at 8:45 AM ET';
    const ms = msToNextOpen(now);
    const d = Math.floor(ms / 86_400_000);
    const h = Math.floor((ms % 86_400_000) / 3_600_000);
    const m = Math.floor((ms % 3_600_000) / 60_000);
    countdownLabel = `opens in ${d > 0 ? `${d}d ` : ''}${h}h ${m}m`;
  } else if (min < openMin) {
    statusLabel = 'Public Inspection desk opens at 8:45 AM ET';
    const ms = openMin - min;
    const h = Math.floor(ms / 60);
    const m = ms % 60;
    countdownLabel = `opens in ${h > 0 ? `${h}h ${m}m` : `${m}m`}`;
  } else {
    statusLabel = 'Public Inspection desk closed for the day';
    countdownLabel = 'opens tomorrow at 8:45 AM ET';
  }
  return { clockEt, statusLabel, countdownLabel, isOpen };
}
