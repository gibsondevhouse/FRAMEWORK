// Pure month-grid, date and view-model helpers for the deadlines calendar.
//
// No DOM, no fetch, no clock: every function takes the values it needs, so the
// grid keyboard contract and the countdown wording can be unit-tested under
// Node and reused by the view. Dates are ISO `YYYY-MM-DD` strings throughout;
// the arithmetic runs on UTC midnights so a DST change can never shift a day.

export type CalendarSource = 'fr' | 'pi';
export type CalendarKind = 'comment_deadline' | 'effective_date' | 'scheduled_pi' | 'publication';
export type CalendarPrecision = 'day' | 'month';

export interface CalendarCfrRef {
  title: number;
  part: string;
  section: string;
}

export interface CalendarLifecycle {
  publication_date: string | null;
  comments_close_on: string | null;
  effective_on: string | null;
  scheduled_on: string | null;
}

export interface CalendarEvent {
  id: string;
  source: CalendarSource;
  kind: CalendarKind;
  date: string;
  precision: CalendarPrecision;
  title: string;
  agency: string | null;
  agencies: string[];
  doc_type: string | null;
  document_number: string;
  citation: string | null;
  cfr_refs: CalendarCfrRef[];
  docket_ids: string[];
  rins: string[];
  lifecycle: CalendarLifecycle;
}

export interface CalendarResponse {
  reference_date: string;
  start: string;
  end: string;
  events: CalendarEvent[];
}

/** What `#/calendar` holds while it is on screen (`state.calendar`). */
export interface CalendarViewState {
  data: CalendarResponse | null;
  /** First day of the month the grid is showing. */
  month: string;
  selected: string;
  /** The roving-tabindex day. */
  focused: string;
  loading: boolean;
  error: string;
  /** Supersedes a slower month fetch when the user steps twice. */
  token: number;
}

/** Reading order of the kinds wherever they share a day or a legend. */
export const KIND_ORDER: CalendarKind[] = ['comment_deadline', 'effective_date', 'scheduled_pi', 'publication'];

export const KIND_LABELS: Record<CalendarKind, string> = {
  comment_deadline: 'Comments close',
  effective_date: 'Effective',
  scheduled_pi: 'On inspection',
  publication: 'Published',
};

export const KIND_SHORT_LABELS: Record<CalendarKind, string> = {
  comment_deadline: 'Comment',
  effective_date: 'Effective',
  scheduled_pi: 'Inspection',
  publication: 'Published',
};

const ISO_DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

const pad2 = (n: number): string => String(n).padStart(2, '0');
const pad4 = (n: number): string => String(n).padStart(4, '0');

export const isLeapYear = (year: number): boolean => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

export function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

/** `YYYY-MM-DD`, or false when the parts are not a real calendar day. */
export function isIsoDay(value: string): boolean {
  const m = ISO_DAY_RE.exec(value);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

function toUtc(iso: string): Date {
  const year = Number(iso.slice(0, 4));
  const month = Number(iso.slice(5, 7));
  const day = Number(iso.slice(8, 10));
  return new Date(Date.UTC(year, month - 1, day));
}

function fromUtc(date: Date): string {
  return `${pad4(date.getUTCFullYear())}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

export function addDays(iso: string, days: number): string {
  const date = toUtc(iso);
  date.setUTCDate(date.getUTCDate() + days);
  return fromUtc(date);
}

/** 0 = Sunday … 6 = Saturday. */
export function dayOfWeek(iso: string): number {
  return toUtc(iso).getUTCDay();
}

/** Signed whole days from `from` to `to` (`+3` means `to` is three days later). */
export function daysBetween(from: string, to: string): number {
  return Math.round((toUtc(to).getTime() - toUtc(from).getTime()) / MS_PER_DAY);
}

export function monthOf(iso: string): { year: number; month: number } {
  return { year: Number(iso.slice(0, 4)), month: Number(iso.slice(5, 7)) };
}

/** The month an ISO day belongs to, as its first and last day. */
export function monthWindow(iso: string): { start: string; end: string } {
  const { year, month } = monthOf(iso);
  return {
    start: `${pad4(year)}-${pad2(month)}-01`,
    end: `${pad4(year)}-${pad2(month)}-${pad2(daysInMonth(year, month))}`,
  };
}

/** The same day-of-month `months` away, clamped into the target month. */
export function shiftMonth(iso: string, months: number): string {
  const { year, month } = monthOf(iso);
  const total = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(total / 12);
  const targetMonth = (((total % 12) + 12) % 12) + 1;
  const day = Math.min(Number(iso.slice(8, 10)), daysInMonth(targetYear, targetMonth));
  return `${pad4(targetYear)}-${pad2(targetMonth)}-${pad2(day)}`;
}

/**
 * The six Sunday-first weeks (42 ISO keys) that hold `year`-`month`.
 * Leading and trailing keys belong to the neighbouring months, so a date
 * grid can render a stable 6x7 shape that never reflows between months.
 */
export function monthMatrix(year: number, month: number): string[] {
  const first = `${pad4(year)}-${pad2(month)}-01`;
  const start = addDays(first, -dayOfWeek(first));
  const days: string[] = [];
  for (let i = 0; i < 42; i += 1) days.push(addDays(start, i));
  return days;
}

/**
 * `?date=` — the raw value when it is a real day (out-of-range days are
 * clamped into their month), otherwise the caller's reference date.
 */
export function parseDateParam(raw: string | null | undefined, referenceDate: string): string {
  if (!raw) return referenceDate;
  const m = ISO_DAY_RE.exec(String(raw).slice(0, 10));
  if (!m) return referenceDate;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (year < 1000 || year > 9999 || month < 1 || month > 12) return referenceDate;
  const day = Math.min(Math.max(1, Number(m[3])), daysInMonth(year, month));
  return `${pad4(year)}-${pad2(month)}-${pad2(day)}`;
}

/** The day a day-precision event belongs on, or null for a month-wide event. */
export function eventDayKey(event: CalendarEvent): string | null {
  if (event.precision !== 'day') return null;
  return isIsoDay(event.date) ? event.date.slice(0, 10) : null;
}

export type Countdown =
  | { state: 'today'; days: 0 }
  | { state: 'future'; days: number }
  | { state: 'past'; days: number };

/** Days from the reference date to `date`, `today` when they coincide. */
export function countdownLabel(date: string, referenceDate: string): Countdown | null {
  if (!isIsoDay(date) || !isIsoDay(referenceDate)) return null;
  const days = daysBetween(referenceDate, date);
  if (days === 0) return { state: 'today', days: 0 };
  return days < 0 ? { state: 'past', days: -days } : { state: 'future', days };
}

export interface LifecycleStep {
  key: keyof CalendarLifecycle;
  label: string;
  date: string;
}

const LIFECYCLE_ORDER: Array<{ key: keyof CalendarLifecycle; label: string }> = [
  { key: 'scheduled_on', label: 'On inspection' },
  { key: 'publication_date', label: 'Published' },
  { key: 'comments_close_on', label: 'Comments close' },
  { key: 'effective_on', label: 'Effective' },
];

/** The document's own dates in reading order, skipping absent or malformed ones. */
export function lifecycleSteps(event: CalendarEvent): LifecycleStep[] {
  const steps: LifecycleStep[] = [];
  for (const step of LIFECYCLE_ORDER) {
    const date = event.lifecycle[step.key];
    if (!date || !isIsoDay(date)) continue;
    steps.push({ key: step.key, label: step.label, date: date.slice(0, 10) });
  }
  return steps;
}

/** Events grouped by day key, each day in kind order, month-precision events dropped. */
export function eventsByDay(events: CalendarEvent[]): Map<string, CalendarEvent[]> {
  const out = new Map<string, CalendarEvent[]>();
  const sorted = [...events].sort((a, b) => {
    const ka = KIND_ORDER.indexOf(a.kind);
    const kb = KIND_ORDER.indexOf(b.kind);
    if (ka !== kb) return ka - kb;
    return a.date.localeCompare(b.date) || a.document_number.localeCompare(b.document_number);
  });
  for (const event of sorted) {
    const key = eventDayKey(event);
    if (!key) continue;
    const list = out.get(key);
    if (list) list.push(event);
    else out.set(key, [event]);
  }
  return out;
}

/** A readable agency from its FR slug (`osha` → `OSHA`, hyphenated names title-cased). */
export function agencyLabel(slug: string | null | undefined): string {
  if (!slug) return '';
  const text = slug.replace(/[-_]+/g, ' ').trim();
  if (!text) return '';
  if (!text.includes(' ') && text.length <= 5) return text.toUpperCase();
  const small = new Set(['and', 'of', 'the', 'for', 'in', 'on', 'to']);
  return text
    .split(' ')
    .map((word, i) => {
      if (i > 0 && small.has(word.toLowerCase())) return word.toLowerCase();
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ');
}

export interface GridMove {
  /** The day the roving tabindex should land on. */
  date: string;
  /** Whole months the focused day moved (0 for day/week steps). */
  monthDelta: number;
}

export type GridKeyResult = GridMove | { select: true } | null;

/**
 * The APG date-grid keys: arrows move a day/week, Home/End the week's
 * Sunday/Saturday, PageUp/PageDown a month (Shift: a year) with the day
 * clamped, Enter/Space choose. Anything else returns null and is ignored.
 */
export function gridKeyMove(key: string, shift: boolean, focusedDate: string): GridKeyResult {
  if (!isIsoDay(focusedDate)) return null;
  switch (key) {
    case 'ArrowLeft':
      return { date: addDays(focusedDate, -1), monthDelta: 0 };
    case 'ArrowRight':
      return { date: addDays(focusedDate, 1), monthDelta: 0 };
    case 'ArrowUp':
      return { date: addDays(focusedDate, -7), monthDelta: 0 };
    case 'ArrowDown':
      return { date: addDays(focusedDate, 7), monthDelta: 0 };
    case 'Home':
      return { date: addDays(focusedDate, -dayOfWeek(focusedDate)), monthDelta: 0 };
    case 'End':
      return { date: addDays(focusedDate, 6 - dayOfWeek(focusedDate)), monthDelta: 0 };
    case 'PageUp':
      return { date: shiftMonth(focusedDate, shift ? -12 : -1), monthDelta: shift ? -12 : -1 };
    case 'PageDown':
      return { date: shiftMonth(focusedDate, shift ? 12 : 1), monthDelta: shift ? 12 : 1 };
    case 'Enter':
    case ' ':
      return { select: true };
    default:
      return null;
  }
}
