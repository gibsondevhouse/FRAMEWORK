// Pure month-grid, date and view-model helpers for the deadlines calendar.
//
// No DOM, no fetch, no clock: every function takes the values it needs, so the
// grid keyboard contract and the countdown wording can be unit-tested under
// Node and reused by the view. Dates are ISO `YYYY-MM-DD` strings throughout;
// the arithmetic runs on UTC midnights so a DST change can never shift a day.

export type CalendarSource = 'fr' | 'pi' | 'agenda' | 'plaw';
export type CalendarKind =
  | 'comment_deadline' | 'effective_date' | 'scheduled_pi' | 'publication'
  | 'agenda_nprm' | 'agenda_final_rule' | 'agenda_comment_end' | 'plaw_enacted';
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
  /** Unified Agenda milestones only: the RIN and the edition it came from. */
  rin?: string;
  edition?: string;
  /**
   * A month-precision Agenda step that falls in the edition's run month — the source's
   * "date not yet set" placeholder, never a commitment to that month.
   */
  undated?: boolean;
  /** A Public Law event only: the law's id, for `#/law/{id}`. */
  law_id?: string;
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
  /** Workspace-pinned sections, resolved when the Workspaces preset is on. */
  pins: Array<{ title: number; id: string }>;
}

/** Reading order of the kinds wherever they share a day or a legend. */
export const KIND_ORDER: CalendarKind[] = [
  'comment_deadline', 'effective_date', 'scheduled_pi', 'publication',
  'agenda_nprm', 'agenda_final_rule', 'agenda_comment_end', 'plaw_enacted',
];

export const KIND_LABELS: Record<CalendarKind, string> = {
  comment_deadline: 'Comments close',
  effective_date: 'Effective',
  scheduled_pi: 'On inspection',
  publication: 'Published',
  agenda_nprm: 'Proposed rule (Agenda)',
  agenda_final_rule: 'Final rule (Agenda)',
  agenda_comment_end: 'Comments close (Agenda)',
  plaw_enacted: 'Enacted',
};

export const KIND_SHORT_LABELS: Record<CalendarKind, string> = {
  comment_deadline: 'Comment',
  effective_date: 'Effective',
  scheduled_pi: 'Inspection',
  publication: 'Published',
  agenda_nprm: 'Agenda NPRM',
  agenda_final_rule: 'Agenda final',
  agenda_comment_end: 'Agenda comment',
  plaw_enacted: 'Enacted',
};

/** Which source emits each kind; the toolbar hides the kinds of a switched-off source. */
export const KIND_SOURCE: Record<CalendarKind, CalendarSource> = {
  comment_deadline: 'fr',
  effective_date: 'fr',
  publication: 'fr',
  scheduled_pi: 'pi',
  agenda_nprm: 'agenda',
  agenda_final_rule: 'agenda',
  agenda_comment_end: 'agenda',
  plaw_enacted: 'plaw',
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
  // Enacted laws carry a signing date but belong to the month's list, not a day cell.
  if (event.kind === 'plaw_enacted') return null;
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

/** The kinds the calendar asks for unless the query says otherwise. */
export const DEFAULT_CALENDAR_TYPES: readonly CalendarKind[] = ['comment_deadline', 'effective_date', 'scheduled_pi'];

export type CalendarView = 'month' | 'radar';
export type CalendarPreset = 'installed' | 'workspaces';

/** The sources the calendar asks for unless the source chips say otherwise. */
export const DEFAULT_CALENDAR_SOURCES: readonly CalendarSource[] = ['fr', 'pi'];

/** Which kinds each source can emit — mirrors `calendar.SOURCE_KINDS` on the server. */
export const SOURCE_KINDS: Record<CalendarSource, CalendarKind[]> = {
  fr: ['comment_deadline', 'effective_date', 'publication'],
  pi: ['scheduled_pi'],
  agenda: ['agenda_nprm', 'agenda_final_rule', 'agenda_comment_end'],
  plaw: ['plaw_enacted'],
};

/** The kinds a window of these sources asks for by default: all of theirs but the opt-in publication. */
export function defaultKindsForSources(sources: readonly CalendarSource[]): CalendarKind[] {
  return KIND_ORDER.filter((kind) => kind !== 'publication'
    && sources.some((source) => SOURCE_KINDS[source].includes(kind)));
}

export interface CalendarFilters {
  types: CalendarKind[];
  /** Server-side (`source=`): switching one refetches the window. */
  sources: CalendarSource[];
  agency: string;
  title: string;
  part: string;
  doctype: string;
}

export function defaultFilters(): CalendarFilters {
  return {
    types: [...DEFAULT_CALENDAR_TYPES],
    sources: [...DEFAULT_CALENDAR_SOURCES],
    agency: '',
    title: '',
    part: '',
    doctype: '',
  };
}

const isDefaultSourceSet = (sources: readonly CalendarSource[]): boolean =>
  sources.length === DEFAULT_CALENDAR_SOURCES.length
  && DEFAULT_CALENDAR_SOURCES.every((source) => sources.includes(source));

/** True when any filter narrows the fetched window. */
export function filtersActive(filters: CalendarFilters): boolean {
  return (
    filters.types.length !== DEFAULT_CALENDAR_TYPES.length ||
    DEFAULT_CALENDAR_TYPES.some((kind) => !filters.types.includes(kind)) ||
    !isDefaultSourceSet(filters.sources) ||
    Boolean(filters.agency || filters.title || filters.part || filters.doctype)
  );
}

/** Month-precision milestones dated in `monthKey` (`YYYY-MM`), in stored order. */
export function projectedEvents(events: CalendarEvent[], monthKey: string): CalendarEvent[] {
  return events.filter((event) => event.precision === 'month' && event.date.slice(0, 7) === monthKey);
}

export interface ProjectedGroup {
  /** The agency slug, `''` when the event names no agency, or `undated`. */
  key: string;
  /** A readable heading: the agency's name, or "Date not yet set". */
  label: string;
  events: CalendarEvent[];
}

export interface ProjectedPlan {
  /** Real month projections, grouped by agency and largest group first. */
  dated: ProjectedGroup[];
  /** The edition's run-month placeholders: one group, "Date not yet set". */
  undated: ProjectedGroup;
}

/** Rows a collapsed agency group previews before "Show N more". */
export const PROJECTED_PREVIEW_ROWS = 3;
/** Agency groups a collapsed banner previews before "Show N more groups". */
export const PROJECTED_MAX_GROUPS = 6;

const byKindThenTitle = (a: CalendarEvent, b: CalendarEvent): number =>
  KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind)
  || a.title.localeCompare(b.title)
  || a.document_number.localeCompare(b.document_number);

/**
 * Split month-precision Agenda steps into the real month projections (grouped by agency,
 * largest first so the busiest desk leads) and the edition's run-month placeholders, which
 * share one "Date not yet set" group rather than reading as a claim about that month.
 */
export function projectedPlan(events: CalendarEvent[]): ProjectedPlan {
  const dated = new Map<string, CalendarEvent[]>();
  const undated: CalendarEvent[] = [];
  for (const event of events) {
    if (event.undated) {
      undated.push(event);
      continue;
    }
    const key = event.agency || event.agencies[0] || '';
    const group = dated.get(key);
    if (group) group.push(event);
    else dated.set(key, [event]);
  }
  const groups: ProjectedGroup[] = [...dated.entries()]
    .map(([key, list]) => ({ key, label: agencyLabel(key) || 'Other agencies', events: list.sort(byKindThenTitle) }))
    .sort((a, b) => b.events.length - a.events.length || a.label.localeCompare(b.label));
  undated.sort(byKindThenTitle);
  return { dated: groups, undated: { key: 'undated', label: 'Date not yet set', events: undated } };
}

/** The rows a group shows: its preview slice, or all of them once revealed. */
export function visibleProjectedRows(
  group: ProjectedGroup,
  expanded: boolean,
): { rows: CalendarEvent[]; more: number } {
  if (expanded || group.events.length <= PROJECTED_PREVIEW_ROWS) {
    return { rows: group.events, more: 0 };
  }
  return { rows: group.events.slice(0, PROJECTED_PREVIEW_ROWS), more: group.events.length - PROJECTED_PREVIEW_ROWS };
}

/** The agency groups a banner shows: the largest few, or all of them once revealed. */
export function visibleProjectedGroups(
  groups: ProjectedGroup[],
  expanded: boolean,
): { groups: ProjectedGroup[]; more: number } {
  if (expanded || groups.length <= PROJECTED_MAX_GROUPS) {
    return { groups, more: 0 };
  }
  return { groups: groups.slice(0, PROJECTED_MAX_GROUPS), more: groups.length - PROJECTED_MAX_GROUPS };
}

/** Enacted Public Laws of `monthKey` — a list, never a day cell. */
export function enactedEvents(events: CalendarEvent[], monthKey: string): CalendarEvent[] {
  return events.filter((event) => event.kind === 'plaw_enacted' && event.date.slice(0, 7) === monthKey);
}

export interface RadarBuckets {
  /** 0–7 days ahead inclusive. */
  week: CalendarEvent[];
  /** 8–30 days ahead inclusive. */
  days30: CalendarEvent[];
  /** 31–90 days ahead inclusive. */
  days90: CalendarEvent[];
}

const byDateThenKind = (a: CalendarEvent, b: CalendarEvent): number =>
  a.date.localeCompare(b.date) ||
  KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
  a.document_number.localeCompare(b.document_number);

/**
 * The next 90 days in three bands, one event per deadline. Past days and
 * month-precision events stay out — the radar only counts down to real days.
 */
export function radarBuckets(events: CalendarEvent[], referenceDate: string): RadarBuckets {
  const buckets: RadarBuckets = { week: [], days30: [], days90: [] };
  if (!isIsoDay(referenceDate)) return buckets;
  for (const event of events) {
    const day = eventDayKey(event);
    if (!day) continue;
    const days = daysBetween(referenceDate, day);
    if (days < 0 || days > 90) continue;
    if (days <= 7) buckets.week.push(event);
    else if (days <= 30) buckets.days30.push(event);
    else buckets.days90.push(event);
  }
  buckets.week.sort(byDateThenKind);
  buckets.days30.sort(byDateThenKind);
  buckets.days90.sort(byDateThenKind);
  return buckets;
}

const hasText = (haystack: string, needle: string): boolean => haystack.toLowerCase().includes(needle);

/** Apply the toolbar filters to what the window already fetched. */
export function filterEvents(events: CalendarEvent[], filters: CalendarFilters): CalendarEvent[] {
  const agency = filters.agency.trim().toLowerCase();
  const title = filters.title.trim();
  const part = filters.part.trim();
  const doctype = filters.doctype.trim().toLowerCase();
  return events.filter((event) => {
    // The source chips refetch server-side; this keeps a stale payload honest in the meantime.
    if (!filters.sources.includes(event.source)) return false;
    if (!filters.types.includes(event.kind)) return false;
    if (agency && !(event.agency && hasText(event.agency, agency)) && !event.agencies.some((a) => hasText(a, agency))) return false;
    if (title && !event.cfr_refs.some((ref) => String(ref.title) === title)) return false;
    if (part && !event.cfr_refs.some((ref) => ref.part === part || hasText(ref.part, part))) return false;
    if (doctype && !(event.doc_type && hasText(event.doc_type, doctype))) return false;
    return true;
  });
}

export interface FacetCount {
  value: string;
  label: string;
  count: number;
}

export interface CalendarFacets {
  types: Record<CalendarKind, number>;
  agencies: FacetCount[];
  doctypes: FacetCount[];
}

const byCountThenLabel = (a: FacetCount, b: FacetCount): number => b.count - a.count || a.label.localeCompare(b.label);

/** How many events each toolbar option would keep, computed on the unfiltered window. */
export function facetCounts(events: CalendarEvent[]): CalendarFacets {
  const types = Object.fromEntries(KIND_ORDER.map((kind) => [kind, 0])) as Record<CalendarKind, number>;
  const agencies = new Map<string, number>();
  const doctypes = new Map<string, number>();
  for (const event of events) {
    types[event.kind] += 1;
    if (event.agency) agencies.set(event.agency, (agencies.get(event.agency) || 0) + 1);
    if (event.doc_type) doctypes.set(event.doc_type, (doctypes.get(event.doc_type) || 0) + 1);
  }
  return {
    types,
    agencies: [...agencies.entries()]
      .map(([value, count]) => ({ value, label: agencyLabel(value), count }))
      .sort(byCountThenLabel),
    doctypes: [...doctypes.entries()]
      .map(([value, count]) => ({ value, label: value, count }))
      .sort(byCountThenLabel),
  };
}

export type CalendarScope =
  | { kind: 'installed'; titles: number[] }
  | { kind: 'workspaces'; pins: Array<{ title: number; id: string }> };

/** The part a pinned section id belongs to (`1910.1200` → `1910`). */
export function pinPart(id: string): string {
  const dot = id.indexOf('.');
  return dot > 0 ? id.slice(0, dot) : id;
}

/** A deadline that cites the pinned section itself, or its part for part-level references. */
export function pinMatchesEvent(event: CalendarEvent, pin: { title: number; id: string }): boolean {
  const part = pinPart(pin.id);
  return event.cfr_refs.some((ref) => ref.title === pin.title && (ref.section === pin.id || ref.part === part));
}

export function scopeEvents(events: CalendarEvent[], scope: CalendarScope): CalendarEvent[] {
  if (scope.kind === 'installed') {
    const titles = new Set(scope.titles);
    return events.filter((event) => event.cfr_refs.some((ref) => titles.has(ref.title)));
  }
  return events.filter((event) => scope.pins.some((pin) => pinMatchesEvent(event, pin)));
}

export interface CalendarQueryState {
  view: CalendarView;
  date: string;
  filters: CalendarFilters;
  preset: CalendarPreset | null;
}

export function defaultQueryState(): CalendarQueryState {
  return { view: 'month', date: '', filters: defaultFilters(), preset: null };
}

export const parseSources = (raw: string | null): CalendarSource[] => {
  if (raw === null) return [...DEFAULT_CALENDAR_SOURCES];
  const picked = raw
    .split(',')
    .map((part) => part.trim() as CalendarSource)
    .filter((source) => (['fr', 'pi', 'agenda', 'plaw'] as CalendarSource[]).includes(source));
  return picked.length ? Array.from(new Set(picked)) : [...DEFAULT_CALENDAR_SOURCES];
};

const parseKinds = (raw: string | null): CalendarKind[] => {
  if (raw === null) return [...DEFAULT_CALENDAR_TYPES];
  return raw
    .split(',')
    .map((part) => part.trim() as CalendarKind)
    .filter((kind) => KIND_ORDER.includes(kind));
};

/** Every typed field `#/calendar` reads off its hash query. */
export function decodeCalendarQuery(params: URLSearchParams): CalendarQueryState {
  const date = params.get('date') || '';
  const preset = params.get('preset');
  const sources = parseSources(params.get('source'));
  return {
    view: params.get('view') === 'radar' ? 'radar' : 'month',
    date: isIsoDay(date) ? date : '',
    filters: {
      // An omitted `types` follows the sources, exactly as the server's `default_kinds` does.
      types: params.get('types') === null ? defaultKindsForSources(sources) : parseKinds(params.get('types')),
      sources,
      agency: (params.get('agency') || '').trim(),
      title: (params.get('title') || '').trim(),
      part: (params.get('part') || '').trim(),
      doctype: (params.get('doctype') || '').trim(),
    },
    preset: preset === 'installed' || preset === 'workspaces' ? preset : null,
  };
}

const isDefaultTypeSet = (types: readonly CalendarKind[]): boolean =>
  types.length === DEFAULT_CALENDAR_TYPES.length && DEFAULT_CALENDAR_TYPES.every((kind) => types.includes(kind));

/** The query record, defaults and empties dropped. */
export function calendarQueryRecord(state: CalendarQueryState): Record<string, string | undefined> {
  const types = state.filters.types;
  const defaultTypes = isDefaultTypeSet(types);
  return {
    view: state.view === 'radar' ? 'radar' : undefined,
    date: isIsoDay(state.date) ? state.date : undefined,
    types: defaultTypes ? undefined : types.join(','),
    source: isDefaultSourceSet(state.filters.sources) ? undefined : state.filters.sources.join(','),
    agency: state.filters.agency.trim() || undefined,
    title: state.filters.title.trim() || undefined,
    part: state.filters.part.trim() || undefined,
    doctype: state.filters.doctype.trim() || undefined,
    preset: state.preset || undefined,
  };
}

/** `#/calendar` or `#/calendar?view=radar&…`, always in a stable key order. */
export function calendarHash(state: CalendarQueryState): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(calendarQueryRecord(state))) {
    if (value !== undefined) params.set(key, value);
  }
  const qs = params.toString();
  return qs ? `#/calendar?${qs}` : '#/calendar';
}

/** Replace the address bar without a history entry; a no-op outside a browser. */
export function writeCalendarHash(state: CalendarQueryState): void {
  if (typeof history === 'undefined') return;
  history.replaceState(null, '', calendarHash(state));
}

export interface CalendarExportTarget {
  /** The window on screen: the month bounds or the radar's 90 days. */
  start: string;
  end: string;
  filters: CalendarFilters;
}

/**
 * The `.ics` download for one deadline (`{id}`) or for the whole view, carrying
 * the active filter bar so the file matches what the page shows. Only the
 * fields that narrow the window are sent; the server's defaults fill the rest.
 */
export function exportHref(target: { id: string } | CalendarExportTarget): string {
  if ('id' in target) return `/api/calendar/export.ics?id=${encodeURIComponent(target.id)}`;
  const params = new URLSearchParams();
  params.set('start', target.start);
  params.set('end', target.end);
  if (!isDefaultTypeSet(target.filters.types)) params.set('types', target.filters.types.join(','));
  if (!isDefaultSourceSet(target.filters.sources)) params.set('source', target.filters.sources.join(','));
  const agency = target.filters.agency.trim();
  if (agency) params.set('agency', agency);
  const title = target.filters.title.trim();
  if (title) params.set('title', title);
  const part = target.filters.part.trim();
  if (part) params.set('part', part);
  const doctype = target.filters.doctype.trim();
  if (doctype) params.set('doc_type', doctype);
  return `/api/calendar/export.ics?${params.toString()}`;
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

/** title → the edition on disk, from the library rows (`installed.edition`). */
export function installedEditionMap(
  rows: Array<{ title: number; installed?: { edition?: string | null } | null }> | null | undefined,
): Map<number, string> {
  const map = new Map<number, string>();
  for (const row of rows || []) {
    const edition = row.installed?.edition;
    if (edition) map.set(row.title, edition);
  }
  return map;
}

/**
 * Plain-text freshness notes for an effective date that lands after the local
 * edition of a title it cites: the reader would be reading superseded text.
 * Only effective dates can outrun an edition; the other kinds say nothing.
 */
export function staleEditionNotes(event: CalendarEvent, editions: Map<number, string>): string[] {
  if (event.kind !== 'effective_date') return [];
  const notes: string[] = [];
  const seen = new Set<number>();
  for (const ref of event.cfr_refs) {
    if (seen.has(ref.title)) continue;
    seen.add(ref.title);
    const edition = editions.get(ref.title);
    if (edition && event.date > edition) {
      notes.push(`${ref.title} CFR local edition is ${edition} — this effective date is newer`);
    }
  }
  return notes;
}

export interface DeadlineSummaryItem {
  id: string;
  date: string;
  title: string;
  agency: string | null;
  document_number: string;
  citation: string | null;
}

export interface DeadlineRow {
  id: string;
  date: string;
  /** "Dec 15" — the month-day stamp a Home row shows. */
  label: string;
  href: string;
  title: string;
  agency: string;
  citation: string;
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The Home card's rows: at most `limit`, each opening its own day in `#/calendar`. */
export function deadlineRows(items: DeadlineSummaryItem[], limit = 3): DeadlineRow[] {
  const rows: DeadlineRow[] = [];
  for (const item of items) {
    if (rows.length >= limit) break;
    if (!isIsoDay(item.date)) continue;
    const date = item.date.slice(0, 10);
    const month = MONTHS_SHORT[Number(date.slice(5, 7)) - 1] || '';
    rows.push({
      id: item.id,
      date,
      label: `${month} ${Number(date.slice(8, 10))}`.trim(),
      href: `#/calendar?date=${date}`,
      title: item.title,
      agency: agencyLabel(item.agency),
      citation: item.citation || '',
    });
  }
  return rows;
}
