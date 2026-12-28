import { ApiError, getJSON } from '../api/client';
import { updateChatContext } from '../components/chat';
import { clearTreeSelection } from '../components/sidebar';
import { emptyStateHtml, fmtDate } from '../components/ui';
import { setViewHead } from '../components/view_head';
import {
  addDays,
  agencyLabel,
  countdownLabel,
  DEFAULT_CALENDAR_SOURCES,
  decodeCalendarQuery,
  defaultFilters,
  defaultKindsForSources,
  enactedEvents,
  eventsByDay,
  exportHref,
  facetCounts,
  filterEvents,
  filtersActive,
  gridKeyMove,
  installedEditionMap,
  isIsoDay,
  KIND_LABELS,
  KIND_ORDER,
  KIND_SHORT_LABELS,
  KIND_SOURCE,
  lifecycleSteps,
  monthMatrix,
  monthOf,
  monthWindow,
  PROJECTED_MAX_GROUPS,
  PROJECTED_PREVIEW_ROWS,
  projectedEvents,
  projectedPlan,
  radarBuckets,
  scopeEvents,
  shiftMonth,
  staleEditionNotes,
  visibleProjectedGroups,
  visibleProjectedRows,
  writeCalendarHash,
} from '../core/calendar_model';
import type { LibraryTitleRow } from '../core/library_meta';
import type {
  CalendarEvent,
  CalendarKind,
  CalendarSource,
  CalendarPreset,
  CalendarQueryState,
  CalendarResponse,
  CalendarView,
  CalendarViewState,
  Countdown,
  GridMove,
  ProjectedGroup,
  ProjectedPlan,
} from '../core/calendar_model';
import { newsPartHref, newsSectionHref } from '../core/news_format';
import { loadProjects } from '../core/projects_store';
import { applyCalendarPrefsToParams, hasSavedCalendarPrefs } from '../core/preferences';
import { ensureNavLibrary } from '../panels/library_panel';
import { frDocumentHref } from '../core/routes';
import { agendaHref } from '../core/agenda';
import { lawHref } from '../core/plaw';
import { onView } from '../core/view_dispatch';
import { dom } from '../state_init';
import { state } from '../state';
import { enterView, escapeHtml, plural, skeletonHtml } from '../dom';

// --- Calendar (#/calendar): federal deadlines as a month grid + day detail ---
// The API derives every date from stores already on disk (the Federal Register archive and
// the Newsroom's inspection filings) and answers in Eastern time, so "today" and the grid
// never disagree with Washington. This view is a WAI-ARIA date grid: one roving tabindex
// cell, arrows/Home/End/Page keys through the pure `gridKeyMove`, Enter to open a day.

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const monthLabel = (start: string): string => {
  const date = new Date(`${start}T12:00:00`);
  return Number.isNaN(date.getTime())
    ? start
    : date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
};

const weekdayName = (iso: string): string => {
  const date = new Date(`${iso}T12:00:00`);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(undefined, { weekday: 'long' });
};

const countdownText = (countdown: Countdown | null): string => {
  if (!countdown) return '';
  if (countdown.state === 'today') return 'Today';
  if (countdown.state === 'future') return countdown.days === 1 ? 'Tomorrow' : `In ${countdown.days} days`;
  return countdown.days === 1 ? 'Yesterday' : `${countdown.days} days ago`;
};

const queryState = (): CalendarQueryState => {
  const cal = state.calendar;
  // The radar counts from Washington's today, and picking today is the default month:
  // neither needs a date in the URL.
  const date = state.calendarView === 'radar' || cal.selected === cal.data?.reference_date
    ? ''
    : cal.selected;
  return {
    view: state.calendarView,
    date,
    filters: state.calendarFilters,
    preset: state.calendarPreset,
  };
};

const writeHash = (): void => writeCalendarHash(queryState());

const isDefaultSources = (sources: readonly CalendarSource[]): boolean =>
  sources.length === DEFAULT_CALENDAR_SOURCES.length
  && DEFAULT_CALENDAR_SOURCES.every(source => sources.includes(source));

/** `&source=agenda` — the chips are a server-side filter, so the fetch carries them. */
const sourceQuery = (): string => {
  const sources = state.calendarFilters.sources;
  return isDefaultSources(sources) ? '' : `&source=${sources.join(',')}`;
};

/** `start`/`end` plus the source filter, which only rides along when the chips narrowed it. */
const windowUrl = (query: string): string => {
  const source = sourceQuery();
  if (source) return `/api/calendar?${query}${source}`;
  return query ? `/api/calendar?${query}` : '/api/calendar';
};

// Read-only: a Workspace pin only narrows what the calendar shows, never the Workspace.
function workspacePinsFromProjects(): Array<{ title: number; id: string }> {
  const pins: Array<{ title: number; id: string }> = [];
  const seen = new Set<string>();
  for (const workspace of loadProjects()) {
    for (const section of workspace.sections) {
      const key = `${section.title}|${section.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      pins.push({ title: section.title, id: section.id });
    }
  }
  return pins;
}

/** The fetched window narrowed by the toolbar filters and My Scope preset. */
function visibleEvents(events: CalendarEvent[]): CalendarEvent[] {
  let out = filterEvents(events, state.calendarFilters);
  if (state.calendarPreset === 'installed') {
    out = scopeEvents(out, { kind: 'installed', titles: state.installedTitles.map(t => t.title) });
  } else if (state.calendarPreset === 'workspaces') {
    out = scopeEvents(out, { kind: 'workspaces', pins: state.calendar.pins });
  }
  return out;
}

const errorMessage = (err: unknown): string => {
  if (err instanceof ApiError) return err.message;
  return 'The calendar could not load. The server may still be starting.';
};

function focusCell(day: string): void {
  if (!day) return;
  const el = dom.view.querySelector(`td[data-day="${day}"]`) as HTMLElement | null;
  el?.focus();
}

/** Keep focus on a Projected reveal button across the in-place repaint. */
function focusProjRow(key: string): void {
  const button = [...dom.view.querySelectorAll<HTMLElement>('[data-cal-proj-more]')]
    .find(el => el.dataset.calProjMore === key);
  button?.focus();
}

function focusProjAll(): void {
  const button = dom.view.querySelector('[data-cal-proj-all]') as HTMLElement | null;
  button?.focus();
}

function lifecycleClass(date: string, reference: string): string {
  if (date < reference) return 'is-past';
  return date === reference ? 'is-today' : 'is-next';
}

/** Day-cell summary: one compact line per kind (with a ×N count) instead of truncated
 *  titles, which are unreadable in a 90px cell. Full titles live in the day detail and
 *  the title tooltip. `+N more` selects the day. */
function dayPillsHtml(list: CalendarEvent[], key: string): string {
  if (!list.length) return '';
  const counts = new Map<string, number>();
  for (const e of list) counts.set(e.kind, (counts.get(e.kind) || 0) + 1);
  const kinds = KIND_ORDER.filter(k => counts.has(k));
  const shown = kinds.slice(0, 3);
  const rows = shown.map(kind => {
    const n = counts.get(kind) || 0;
    const titles = list.filter(e => e.kind === kind).map(e => e.title);
    const tip = n === 1
      ? `${KIND_LABELS[kind]}: ${titles[0]}`
      : `${n} ${KIND_LABELS[kind].toLowerCase()}: ${titles.slice(0, 3).join('; ')}${n > 3 ? '…' : ''}`;
    return `<span class="cal-pill" data-k="${kind}" title="${escapeHtml(tip)}">`
      + `<span class="cal-pill-k">${escapeHtml(KIND_SHORT_LABELS[kind])}</span>`
      + (n > 1 ? `<span class="cal-pill-n">×${n}</span>` : '')
      + '</span>';
  }).join('');
  const shownCount = shown.reduce((sum, k) => sum + (counts.get(k) || 0), 0);
  const rest = list.length - shownCount;
  const more = rest > 0 ? `<button type="button" class="cal-more" data-cal-more="${key}">+${rest} more</button>` : '';
  return rows + more;
}

function freshNoteHtml(event: CalendarEvent, editions: Map<number, string>): string {
  const notes = staleEditionNotes(event, editions);
  return notes.length
    ? `<ul class="cal-fresh">${notes.map(note => `<li>${escapeHtml(note)}</li>`).join('')}</ul>`
    : '';
}

/** One deadline as a calendar file, for a phone or a desktop calendar app. */
const icsLinkHtml = (event: CalendarEvent): string =>
  `<a class="cal-ics" data-cal-ics href="${escapeHtml(exportHref({ id: event.id }))}" download>Add to Calendar (.ics)</a>`;

/** The toolbar's whole-view export, carrying the same filters the page is showing. */
const exportViewLink = (data: CalendarResponse): string =>
  `<a class="btn cal-export" data-cal-export href="${escapeHtml(exportHref({ start: data.start, end: data.end, filters: state.calendarFilters }))}" download>Export view (.ics)</a>`;

const agencyText = (event: CalendarEvent): string =>
  agencyLabel(event.agency) || event.agencies.map(a => agencyLabel(a)).join(', ');

/** The title, linked to where that framework reads it: Newsroom, Agenda RIN or the law. */
function eventTitleHtml(event: CalendarEvent, className: string): string {
  const text = escapeHtml(event.title);
  if (event.source === 'fr') {
    return `<a class="${className}" href="${escapeHtml(frDocumentHref(event.document_number))}">${text}</a>`;
  }
  if (event.kind === 'plaw_enacted' && event.law_id) {
    return `<a class="${className}" href="${escapeHtml(lawHref(event.law_id))}">${text}</a>`;
  }
  if (event.source === 'agenda' && event.rin) {
    return `<a class="${className}" href="${escapeHtml(agendaHref(event.rin, event.edition))}">${text}</a>`;
  }
  return `<span class="${className}">${text}</span>`;
}

function eventCardHtml(event: CalendarEvent, reference: string, editions: Map<number, string>): string {
  const steps = lifecycleSteps(event);
  const countdown = countdownLabel(event.date, reference);
  const agency = agencyText(event);
  const cfr = event.cfr_refs.map((ref) => {
    const label = `${ref.title} CFR ${ref.section ? `§ ${ref.section}` : `Part ${ref.part}`}`;
    const href = ref.section
      ? newsSectionHref(ref.title, ref.section)
      : ref.part ? newsPartHref(ref.title, ref.part) : '';
    return href
      ? `<a class="citation-chip" data-ref-tier="cfr" href="${escapeHtml(href)}">${escapeHtml(label)}</a>`
      : `<span class="citation-chip" data-ref-tier="cfr">${escapeHtml(label)}</span>`;
  }).join('');
  const tags = [
    ...event.docket_ids.map(id => `<span class="cal-tag">${escapeHtml(id)}</span>`),
    ...event.rins.map(id => `<span class="cal-tag">RIN ${escapeHtml(id)}</span>`),
  ].join('');
  const meta = [agency, event.doc_type, event.citation].filter(Boolean).join(' — ');
  const title = eventTitleHtml(event, 'cal-ev-title');
  return `<li class="cal-ev" data-k="${event.kind}">
      <div class="cal-ev-top">
        <span class="cal-kind" data-k="${event.kind}">${escapeHtml(KIND_LABELS[event.kind])}</span>
        ${countdown ? `<span class="cal-when">${escapeHtml(countdownText(countdown))}</span>` : ''}
      </div>
      <h3 class="cal-ev-h">${title}</h3>
      ${meta ? `<p class="cal-ev-meta">${escapeHtml(meta)}</p>` : ''}
      ${cfr ? `<div class="cal-chips">${cfr}</div>` : ''}
      ${tags ? `<p class="cal-tags">${tags}</p>` : ''}
      ${freshNoteHtml(event, editions)}
      ${steps.length ? `<ol class="cal-life">${steps.map(step =>
        `<li class="${lifecycleClass(step.date, reference)}"><span class="cal-life-label">${escapeHtml(step.label)}</span><span class="cal-life-date">${escapeHtml(fmtDate(step.date))}</span></li>`
      ).join('')}</ol>` : ''}
      ${event.source === 'fr'
        ? `<a class="cal-ev-open" href="${escapeHtml(frDocumentHref(event.document_number))}">Read in the Newsroom</a>${icsLinkHtml(event)}`
        : event.kind === 'plaw_enacted' && event.law_id
          ? `<a class="cal-ev-open" href="${escapeHtml(lawHref(event.law_id))}">Read the law</a>${icsLinkHtml(event)}`
          : event.source === 'agenda' && event.rin
            ? `<a class="cal-ev-open" href="${escapeHtml(agendaHref(event.rin, event.edition))}">Read the rulemaking</a>${icsLinkHtml(event)}`
            : `<p class="cal-ev-note">On public inspection — the published text appears once it prints.</p>${icsLinkHtml(event)}`}
    </li>`;
}

function detailHtml(data: CalendarResponse, cal: CalendarViewState, events: CalendarEvent[], editions: Map<number, string>): string {
  const list = eventsByDay(events).get(cal.selected) || [];
  const countdown = countdownLabel(cal.selected, data.reference_date);
  const emptyDay = `<div class="cal-day-empty">
      <p>No federal deadlines on this day.</p>
      <p class="cal-day-links"><a href="#/news">Newsroom</a><a href="#/library">Library</a></p>
    </div>`;
  return `<aside class="cal-detail" data-cal-detail aria-label="${escapeHtml(fmtDate(cal.selected))} deadlines">
      <div class="cal-detail-head">
        <div>
          <div class="cal-detail-kicker">${escapeHtml(weekdayName(cal.selected))}</div>
          <h2 class="cal-detail-date">${escapeHtml(fmtDate(cal.selected))}</h2>
        </div>
        ${countdown ? `<span class="cal-when">${escapeHtml(countdownText(countdown))}</span>` : ''}
      </div>
      ${list.length ? `<ul class="cal-events">${list.map(event => eventCardHtml(event, data.reference_date, editions)).join('')}</ul>` : emptyDay}
      <p class="cal-source-note">Dates come from the Federal Register archive, the Newsroom cache, the Unified Agenda and Public Laws on this computer; the calendar reads them, it never fetches. Verify against the official edition before acting.</p>
    </aside>`;
}

function emptyMonthHtml(): string {
  const noSources = !state.installedFrameworks.fr
    && state.navNewsStatus != null
    && !state.navNewsStatus.articles;
  const title = noSources ? 'The calendar has no sources yet' : 'No federal deadlines this month';
  const body = noSources
    ? 'The calendar assembles dates from stores already on this computer. Add the Federal Register archive in the Library, or open the Newsroom so its Federal Register and inspection items sync; either one fills this grid.'
    : 'None of the switched-on sources has a comment deadline, effective date, scheduled filing or enactment dated this month. Step to another month, or turn on another source.';
  return `<div class="cal-empty">${emptyStateHtml({
    title,
    body,
    actionsHtml: '<a class="btn" href="#/news">Open the Newsroom</a><a class="btn" href="#/library">Open the Library</a>',
  })}</div>`;
}

// Which agency groups and rows the Projected banner has revealed this month; cleared
// whenever a new window is fetched so a fresh month starts collapsed.
let projectedExpanded = new Set<string>();
let projectedGroupsExpanded = false;

/** One month-precision Agenda step: a title link, its kind and its RIN (and month, in the radar). */
function projectedRowHtml(event: CalendarEvent, showMonth: boolean): string {
  const href = event.rin ? agendaHref(event.rin, event.edition) : '';
  const meta = [
    event.rin ? `RIN ${event.rin}` : '',
    showMonth && !event.undated ? monthLabel(event.date) : '',
  ].filter(Boolean).join(' — ');
  return `<li class="cal-projected-row" data-k="${event.kind}">
          <span class="cal-kind" data-k="${event.kind}">${escapeHtml(KIND_SHORT_LABELS[event.kind])}</span>
          ${href
            ? `<a class="cal-projected-title" href="${escapeHtml(href)}">${escapeHtml(event.title)}</a>`
            : `<span class="cal-projected-title">${escapeHtml(event.title)}</span>`}
          <span class="cal-projected-meta">${escapeHtml(meta)}</span>
        </li>`;
}

/** A group's rows, capped with a "Show N more" reveal; the button stays put so focus holds. */
function projectedListHtml(group: ProjectedGroup, expanded: boolean, showMonth: boolean): string {
  const { rows, more } = visibleProjectedRows(group, expanded);
  const button = group.events.length > PROJECTED_PREVIEW_ROWS
    ? `<button type="button" class="cal-proj-more" data-cal-proj-more="${escapeHtml(group.key)}">${expanded ? 'Show fewer' : `Show ${more} more`}</button>`
    : '';
  return `<ul class="cal-projected-list">${rows.map((event) => projectedRowHtml(event, showMonth)).join('')}</ul>${button}`;
}

function projectedGroupHtml(group: ProjectedGroup, expanded: boolean, showMonth: boolean): string {
  return `<div class="cal-proj-group" data-proj-group="${escapeHtml(group.key)}">
          <div class="cal-proj-group-h">
            <span class="cal-proj-group-label">${escapeHtml(group.label)}</span>
            <span class="cal-proj-group-n">${group.events.length}</span>
          </div>
          ${projectedListHtml(group, expanded, showMonth)}
        </div>`;
}

/** The grouped body shared by the month banner and the radar's Projected section. */
function projectedBodyHtml(plan: ProjectedPlan, showMonth: boolean): string {
  const parts: string[] = [];
  if (plan.dated.length) {
    const { groups, more } = visibleProjectedGroups(plan.dated, projectedGroupsExpanded);
    parts.push(`<div class="cal-proj-groups">${groups
      .map((group) => projectedGroupHtml(group, projectedExpanded.has(group.key), showMonth)).join('')}</div>`);
    if (plan.dated.length > PROJECTED_MAX_GROUPS) {
      parts.push(`<button type="button" class="cal-proj-more cal-proj-all" data-cal-proj-all>${projectedGroupsExpanded ? 'Show fewer agency groups' : `Show ${more} more agency groups`}</button>`);
    }
  }
  if (plan.undated.events.length) {
    parts.push(`<div class="cal-proj-undated" data-proj-undated>
          <div class="cal-proj-group-h">
            <span class="cal-proj-group-label">Date not yet set</span>
            <span class="cal-proj-group-n">${plan.undated.events.length}</span>
          </div>
          <p class="cal-proj-note">This edition of the Unified Agenda lists these steps with no date. They are not tied to any day or month until the agency prints one.</p>
          ${projectedListHtml(plan.undated, projectedExpanded.has(plan.undated.key), false)}
        </div>`);
  }
  return parts.join('');
}

/** Agenda milestones the source knows only to the month — a grouped banner, never a day cell. */
function projectedHtml(events: CalendarEvent[]): string {
  if (!events.length) return '';
  return `<section class="cal-projected" data-cal-projected aria-labelledby="cal-projected-h">
      <div class="cal-projected-head">
        <h2 class="cal-projected-h" id="cal-projected-h">Projected milestones</h2>
        <p class="cal-projected-note">The Unified Agenda names the month, not the day, for these agency steps.</p>
      </div>
      ${projectedBodyHtml(projectedPlan(events), false)}
    </section>`;
}

/** Laws signed in the shown month: a list under the grid, because a signing has no deadline duty. */
function enactedHtml(events: CalendarEvent[]): string {
  if (!events.length) return '';
  return `<section class="cal-enacted" data-cal-enacted aria-labelledby="cal-enacted-h">
        <h2 class="cal-enacted-h" id="cal-enacted-h">Enacted this month</h2>
        <ul class="cal-enacted-list">${events.map((event) => `<li class="cal-enacted-row">
          ${event.law_id
            ? `<a class="cal-enacted-title" href="${escapeHtml(lawHref(event.law_id))}">${escapeHtml(event.title)}</a>`
            : `<span class="cal-enacted-title">${escapeHtml(event.title)}</span>`}
          <span class="cal-enacted-meta">${escapeHtml([event.citation, fmtDate(event.date)].filter(Boolean).join(' — '))}</span>
        </li>`).join('')}</ul>
      </section>`;
}

function selectOptions(items: Array<{ value: string; label: string; count: number }>, current: string, allLabel: string): string {
  const extra = current && !items.some(item => item.value === current)
    ? `<option value="${escapeHtml(current)}" selected>${escapeHtml(current)}</option>`
    : '';
  return `<option value="">${escapeHtml(allLabel)}</option>${extra}${items.map(item =>
    `<option value="${escapeHtml(item.value)}"${item.value === current ? ' selected' : ''}>${escapeHtml(item.label)} (${item.count})</option>`
  ).join('')}`;
}

/** View toggle, My Scope presets and the facet filter bar; every control writes the hash query. */
function controlsHtml(data: CalendarResponse): string {
  const facets = facetCounts(data.events);
  const filters = state.calendarFilters;
  const segment = (attr: string, value: string, label: string, on: boolean) =>
    `<button type="button" class="cal-seg" ${attr}="${value}" aria-pressed="${on}">${label}</button>`;
  return `<div class="cal-controls">
    <div class="cal-controls-row">
      <div class="cal-seg-group" role="group" aria-label="Calendar view">
        ${segment('data-cal-view', 'month', 'Month', state.calendarView === 'month')}
        ${segment('data-cal-view', 'radar', 'Radar', state.calendarView === 'radar')}
      </div>
      <div class="cal-seg-group" role="group" aria-label="My scope">
        <span class="cal-seg-label">My scope</span>
        ${segment('data-cal-preset', 'installed', 'Installed titles', state.calendarPreset === 'installed')}
        ${segment('data-cal-preset', 'workspaces', 'My Workspaces', state.calendarPreset === 'workspaces')}
      </div>
      <div class="cal-seg-group" role="group" aria-label="Sources">
        <span class="cal-seg-label">Sources</span>
        ${segment('data-cal-source', 'fr', 'Federal Register', filters.sources.includes('fr') && filters.sources.includes('pi'))}
        ${segment('data-cal-source', 'agenda', 'Unified Agenda', filters.sources.includes('agenda'))}
        ${segment('data-cal-source', 'plaw', 'Public Laws', filters.sources.includes('plaw'))}
      </div>
    </div>
    <div class="cal-filters">
      <fieldset class="cal-kinds">
        <legend>Kinds</legend>
        ${KIND_ORDER.filter(kind => filters.sources.includes(KIND_SOURCE[kind])).map(kind => `<label class="cal-check" data-k="${kind}">
          <input type="checkbox" data-cal-kind="${kind}"${filters.types.includes(kind) ? ' checked' : ''}>
          <span>${escapeHtml(KIND_LABELS[kind])}</span>
          <span class="cal-check-n">${facets.types[kind]}</span>
        </label>`).join('')}
      </fieldset>
      <div class="cal-fields">
        <label class="cal-field">Agency
          <select data-cal-filter="agency">${selectOptions(facets.agencies, filters.agency, 'All agencies')}</select>
        </label>
        <label class="cal-field">CFR title
          <input data-cal-filter="title" inputmode="numeric" autocomplete="off" spellcheck="false" value="${escapeHtml(filters.title)}" placeholder="e.g. 29">
        </label>
        <label class="cal-field">Part
          <input data-cal-filter="part" inputmode="numeric" autocomplete="off" spellcheck="false" value="${escapeHtml(filters.part)}" placeholder="e.g. 1910">
        </label>
        <label class="cal-field">Document type
          <select data-cal-filter="doctype">${selectOptions(facets.doctypes, filters.doctype, 'All types')}</select>
        </label>
      </div>
    </div>
  </div>`;
}

function filteredEmptyHtml(): string {
  return `<div class="cal-empty cal-filtered">${emptyStateHtml({
    title: 'No deadlines match these filters',
    body: 'The filters narrow the deadlines already loaded for this window. Clear them to see everything again.',
    actionsHtml: '<button type="button" class="btn" data-cal-reset>Reset filters</button>',
  })}</div>`;
}

function radarRowHtml(event: CalendarEvent, reference: string, editions: Map<number, string>): string {
  const countdown = countdownLabel(event.date, reference);
  const agency = agencyText(event);
  const title = eventTitleHtml(event, 'cal-radar-title');
  return `<li class="cal-radar-row" data-k="${event.kind}">
      <time class="cal-radar-date" datetime="${event.date}">${escapeHtml(fmtDate(event.date))}</time>
      <span class="cal-kind" data-k="${event.kind}">${escapeHtml(KIND_SHORT_LABELS[event.kind])}</span>
      <div class="cal-radar-main">${title}${agency ? `<span class="cal-radar-agency">${escapeHtml(agency)}</span>` : ''}${freshNoteHtml(event, editions)}${icsLinkHtml(event)}</div>
      ${countdown ? `<span class="cal-when">${escapeHtml(countdownText(countdown))}</span>` : ''}
    </li>`;
}

const RADAR_BANDS: Array<{ key: keyof ReturnType<typeof radarBuckets>; label: string; empty: string }> = [
  { key: 'week', label: 'This Week', empty: 'Nothing due this week.' },
  { key: 'days30', label: 'Next 30 Days', empty: 'Nothing due in the next 30 days.' },
  { key: 'days90', label: 'Next 90 Days', empty: 'Nothing due in days 31–90.' },
];

function radarHtml(data: CalendarResponse, events: CalendarEvent[], editions: Map<number, string>): string {
  const buckets = radarBuckets(events, data.reference_date);
  const projected = events.filter(event => event.precision === 'month');
  const total = buckets.week.length + buckets.days30.length + buckets.days90.length;
  return `<div class="cal-radar">
      <div class="cal-toolbar is-radar">
        <h2 class="cal-month">Next 90 days</h2>
        <p class="cal-count">${escapeHtml(plural(total, 'deadline'))} ahead</p>
        ${exportViewLink(data)}
      </div>
      ${RADAR_BANDS.map(band => `<section class="cal-radar-sec" data-cal-bucket="${band.key}" aria-labelledby="cal-radar-${band.key}">
        <h3 class="cal-radar-h" id="cal-radar-${band.key}">${band.label}<span class="cal-radar-n">${escapeHtml(plural(buckets[band.key].length, 'deadline'))}</span></h3>
        ${buckets[band.key].length
          ? `<ul class="cal-radar-list">${buckets[band.key].map(event => radarRowHtml(event, data.reference_date, editions)).join('')}</ul>`
          : `<p class="cal-radar-empty">${band.empty}</p>`}
      </section>`).join('')}
      ${projected.length ? `<section class="cal-radar-sec is-projected" data-cal-bucket="projected" aria-labelledby="cal-radar-projected">
        <h3 class="cal-radar-h" id="cal-radar-projected">Projected<span class="cal-radar-n">${escapeHtml(plural(projected.length, 'projection'))}</span></h3>
        ${projectedBodyHtml(projectedPlan(projected), true)}
      </section>` : ''}
      <p class="cal-source-note">The radar counts from ${escapeHtml(fmtDate(data.reference_date))} in Washington to days 1–90 ahead. The bands hold day-precision deadlines; Agenda month-only steps sit under Projected until an agency prints a date.</p>
    </div>`;
}

function monthHtml(data: CalendarResponse, cal: CalendarViewState, events: CalendarEvent[], editions: Map<number, string>): string {
  const byDay = eventsByDay(events);
  const monthKey = data.start.slice(0, 7);
  const { year, month } = monthOf(data.start);
  const grid = monthMatrix(year, month);
  const empty = events.length === 0;
  const projected = projectedEvents(events, monthKey);
  const enacted = enactedEvents(events, monthKey);
  const narrowed = filtersActive(state.calendarFilters) || state.calendarPreset !== null;

  const cellHtml = (key: string): string => {
    const list = byDay.get(key) || [];
    const inMonth = key.slice(0, 7) === monthKey;
    const selected = key === cal.selected;
    const today = key === data.reference_date;
    const focused = key === cal.focused;
    const label = `${fmtDate(key)}${list.length ? `, ${plural(list.length, 'deadline')}` : ''}`;
    const classes = ['cal-day', inMonth ? '' : 'is-outside', selected ? 'is-selected' : '', today ? 'is-today' : '']
      .filter(Boolean).join(' ');
    return `<td role="gridcell" class="${classes}" data-day="${key}" tabindex="${focused ? '0' : '-1'}"`
      + `${selected ? ' aria-selected="true"' : ''}${today ? ' aria-current="date"' : ''}`
      + ` aria-label="${escapeHtml(label)}">`
      + `<div class="cal-day-head"><span class="cal-day-num">${Number(key.slice(8, 10))}</span>`
      + `${today ? '<span class="cal-today">Today</span>' : ''}</div>`
      + `<div class="cal-pills">${dayPillsHtml(list, key)}</div>`
      + '</td>';
  };
  const rows = Array.from({ length: 6 }, (_, week) =>
    `<tr role="row">${grid.slice(week * 7, week * 7 + 7).map(cellHtml).join('')}</tr>`
  ).join('');

  return `<div class="cal-toolbar"${cal.loading ? ' aria-busy="true"' : ''}>
      <div class="cal-nav">
        <button type="button" class="btn" data-cal-nav="prev">Previous</button>
        <button type="button" class="btn" data-cal-nav="today">Today</button>
        <button type="button" class="btn" data-cal-nav="next">Next</button>
      </div>
      <h2 class="cal-month" id="cal-month" aria-live="polite">${escapeHtml(monthLabel(data.start))}</h2>
      <p class="cal-count">${escapeHtml(plural(events.length, 'deadline'))} this month</p>
      ${exportViewLink(data)}
    </div>
    ${projectedHtml(projected)}
    <div class="cal-body${empty ? ' is-empty' : ''}">
      <div class="cal-gridwrap">
        <table class="cal-grid" role="grid" aria-label="Federal deadlines calendar">
          <thead><tr role="row">${WEEKDAYS.map(name =>
            `<th role="columnheader" scope="col" abbr="${name}">${name.slice(0, 3)}</th>`
          ).join('')}</tr></thead>
          <tbody>${rows}</tbody>
        </table>
        <p class="cal-hint" id="cal-hint">Arrow keys move by day; Home and End take the week’s ends; Page Up and Page Down step a month, with Shift a year. Enter opens the focused day.</p>
        ${empty ? (narrowed ? filteredEmptyHtml() : emptyMonthHtml()) : ''}
        ${enactedHtml(enacted)}
      </div>
      ${empty ? '' : detailHtml(data, cal, events, editions)}
    </div>`;
}

function calendarHtml(data: CalendarResponse, cal: CalendarViewState, events: CalendarEvent[]): string {
  const editions = installedEditionMap((state.navLibData?.titles || []) as LibraryTitleRow[]);
  const legend = KIND_ORDER
    .filter(kind => state.calendarFilters.sources.includes(KIND_SOURCE[kind])
      && state.calendarFilters.types.includes(kind))
    .map(kind =>
      `<li class="cal-key" data-k="${kind}"><span class="cal-dot" aria-hidden="true"></span>${escapeHtml(KIND_LABELS[kind])}</li>`
    ).join('');
  return `<div class="cal-front">
    <header class="cal-head">
      <div>
        <div class="doc-kicker">Federal deadlines — Eastern time</div>
        <h1 class="doc-title">Calendar</h1>
        <p class="cal-sub">Comment deadlines, effective dates, public-inspection filings and enacted laws assembled from stores already on this computer. Switch a source on to widen the net. “Today” is ${escapeHtml(fmtDate(data.reference_date))} in Washington.</p>
      </div>
      ${legend ? `<ul class="cal-legend" aria-label="Deadline kinds">${legend}</ul>` : ''}
    </header>
    ${controlsHtml(data)}
    ${state.calendarView === 'radar' ? radarHtml(data, events, editions) : monthHtml(data, cal, events, editions)}
  </div>`;
}

function paintCalendar(opts: { enter?: boolean; focus?: boolean; focusFilter?: string; focusKind?: string; focusSource?: CalendarSource } = {}): void {
  const cal = state.calendar;
  const top = dom.main.scrollTop;
  if (!cal.data) {
    dom.view.innerHTML = cal.error
      ? `<div class="cal-front"><div class="cal-head"><div><div class="doc-kicker">Federal deadlines — Eastern time</div><h1 class="doc-title">Calendar</h1></div></div>`
        + emptyStateHtml({
          title: 'The calendar didn’t load',
          body: escapeHtml(cal.error),
          actionsHtml: '<button type="button" class="btn" data-cal-retry>Try again</button>',
        })
        + '</div>'
      : skeletonHtml('cards', 'Loading federal deadlines…');
  } else {
    dom.view.innerHTML = calendarHtml(cal.data, cal, visibleEvents(cal.data.events));
  }
  if (opts.enter) enterView();
  else dom.main.scrollTop = top;
  if (opts.focus) focusCell(cal.focused);
  if (opts.focusFilter) {
    const el = dom.view.querySelector(`[data-cal-filter="${opts.focusFilter}"]`) as HTMLElement | null;
    el?.focus();
  }
  if (opts.focusKind) {
    const el = dom.view.querySelector(`[data-cal-kind="${opts.focusKind}"]`) as HTMLElement | null;
    el?.focus();
  }
  if (opts.focusSource) {
    const el = dom.view.querySelector(`[data-cal-source="${opts.focusSource}"]`) as HTMLElement | null;
    el?.focus();
  }
}

/**
 * Fetch the window the view needs — the shown month, or the 90 days from the
 * server's ET reference date for the radar. `day` comes from `?date=`; an empty
 * one means "whatever month the server is in".
 */
async function fetchWindow(day: string, opts: { initial?: boolean; focus?: boolean; focusSource?: CalendarSource } = {}): Promise<void> {
  const seq = state.routeSeq;
  const cal = state.calendar;
  const token = cal.token + 1;
  const explicit = Boolean(day) && isIsoDay(day);
  // A fresh window starts the Projected banner collapsed again.
  projectedExpanded = new Set<string>();
  projectedGroupsExpanded = false;
  state.calendar = { ...cal, loading: true, error: '', token };
  if (state.calendar.data || state.calendar.error) paintCalendar();
  const stale = () => seq !== state.routeSeq || state.calendar.token !== token;
  const signal = state.routeAbort?.signal;
  try {
    let data: CalendarResponse;
    if (state.calendarView === 'radar') {
      let reference = explicit ? day : (cal.data?.reference_date || '');
      if (!reference) {
        const boot = await getJSON<CalendarResponse>(windowUrl(''), { signal });
        if (stale()) return;
        reference = boot.reference_date;
      }
      const start = monthWindow(reference).start;
      data = await getJSON<CalendarResponse>(windowUrl(`start=${reference}&end=${addDays(reference, 90)}`), { signal });
      if (stale()) return;
      const selected = explicit ? day : reference;
      state.calendar = { data, month: start, selected, focused: selected, loading: false, error: '', token, pins: cal.pins };
    } else {
      const win = explicit ? monthWindow(day) : null;
      data = await getJSON<CalendarResponse>(windowUrl(win ? `start=${win.start}&end=${win.end}` : ''), { signal });
      if (stale()) return;
      const selected = explicit ? day : data.reference_date;
      state.calendar = {
        data,
        month: monthWindow(selected).start,
        selected,
        focused: selected,
        loading: false,
        error: '',
        token,
        pins: cal.pins,
      };
    }
    if (explicit) writeHash();
    paintCalendar({
      enter: Boolean(opts.initial),
      focus: Boolean(opts.focus && explicit),
      focusSource: opts.focusSource,
    });
  } catch (err) {
    if (stale()) return;
    if (err instanceof DOMException && err.name === 'AbortError') return;
    state.calendar = { ...state.calendar, loading: false, error: errorMessage(err) };
    paintCalendar();
  }
}

/** `#/calendar?view=&date=&types=&agency=&title=&part=&doctype=&preset=` — every control writes the query. */
export async function renderCalendar(params: URLSearchParams): Promise<void> {
  state.currentSection = null;
  state.currentPart = null;
  clearTreeSelection();
  updateChatContext();
  setViewHead('');
  document.title = 'Calendar — FRAMEWORK';
  const query = decodeCalendarQuery(hasSavedCalendarPrefs() ? applyCalendarPrefsToParams(params) : params);
  state.calendarView = query.view;
  state.calendarFilters = query.filters;
  state.calendarPreset = query.preset;
  state.calendar = {
    data: null,
    month: '',
    selected: '',
    focused: '',
    loading: true,
    error: '',
    token: state.calendar.token + 1,
    pins: query.preset === 'workspaces' ? workspacePinsFromProjects() : [],
  };
  dom.view.innerHTML = skeletonHtml('cards', 'Loading federal deadlines…');
  enterView();
  // The edition-freshness note needs each installed title's edition; the library catalog
  // also feeds the rail, so fetching it here costs nothing extra.
  if (!state.navLibData) await ensureNavLibrary().catch(() => null);
  await fetchWindow(query.date, { initial: true });
}

async function stepMonth(kind: 'prev' | 'next' | 'today'): Promise<void> {
  const cal = state.calendar;
  if (!cal.data) return;
  const base = cal.selected || cal.data.reference_date;
  const day = kind === 'today' ? cal.data.reference_date : shiftMonth(base, kind === 'prev' ? -1 : 1);
  await fetchWindow(day, { focus: true });
}

function switchView(view: CalendarView): void {
  if (state.calendarView === view) return;
  state.calendarView = view;
  writeHash();
  void fetchWindow(state.calendar.selected);
}

function togglePreset(raw: string | undefined): void {
  if (raw !== 'installed' && raw !== 'workspaces') return;
  const preset: CalendarPreset = raw;
  state.calendarPreset = state.calendarPreset === preset ? null : preset;
  state.calendar = {
    ...state.calendar,
    pins: state.calendarPreset === 'workspaces' ? workspacePinsFromProjects() : [],
  };
  writeHash();
  paintCalendar();
}

/** The Federal Register chip carries the Public Inspection cache: one published record, on and off together. */
function toggleSources(raw: string | undefined): void {
  if (raw !== 'fr' && raw !== 'agenda' && raw !== 'plaw') return;
  const chip: CalendarSource = raw;
  const pair: CalendarSource[] = chip === 'fr' ? ['fr', 'pi'] : [chip];
  const on = chip === 'fr'
    ? state.calendarFilters.sources.includes('fr') && state.calendarFilters.sources.includes('pi')
    : state.calendarFilters.sources.includes(chip);
  const rest = state.calendarFilters.sources.filter(source => !pair.includes(source));
  const sources = on ? rest : [...rest, ...pair];
  if (!sources.length) return;
  // A source's kinds have no meaning while its chip is off, so the Kinds box follows the chips.
  const chipKinds = defaultKindsForSources(pair);
  const types = KIND_ORDER.filter(kind => on
    ? state.calendarFilters.types.includes(kind) && !chipKinds.includes(kind)
    : state.calendarFilters.types.includes(kind) || chipKinds.includes(kind));
  state.calendarFilters = { ...state.calendarFilters, sources, types };
  writeHash();
  void fetchWindow(state.calendar.selected, { focusSource: chip });
}

function resetFilters(): void {
  state.calendarFilters = defaultFilters();
  state.calendarPreset = null;
  writeHash();
  void fetchWindow(state.calendar.selected);
}

function selectDay(day: string, focus = false): void {
  const cal = state.calendar;
  if (!cal.data || !isIsoDay(day)) return;
  if (monthWindow(day).start !== cal.month) {
    void fetchWindow(day, { focus: true });
    return;
  }
  state.calendar = { ...cal, selected: day, focused: day };
  writeHash();
  paintCalendar({ focus });
}

function moveFocus(move: GridMove): void {
  const cal = state.calendar;
  if (!cal.data) return;
  if (monthWindow(move.date).start !== cal.month) {
    void fetchWindow(move.date, { focus: true });
    return;
  }
  state.calendar = { ...cal, focused: move.date };
  paintCalendar({ focus: true });
}

onView<MouseEvent>('click', (ev) => {
  if (!dom.view.querySelector('.cal-front')) return;
  const target = ev.target as HTMLElement | null;
  if (!target) return;
  const viewBtn = target.closest('[data-cal-view]') as HTMLElement | null;
  if (viewBtn) {
    switchView(viewBtn.dataset.calView === 'radar' ? 'radar' : 'month');
    return;
  }
  const presetBtn = target.closest('[data-cal-preset]') as HTMLElement | null;
  if (presetBtn) {
    togglePreset(presetBtn.dataset.calPreset);
    return;
  }
  const sourceBtn = target.closest('[data-cal-source]') as HTMLElement | null;
  if (sourceBtn) {
    toggleSources(sourceBtn.dataset.calSource);
    return;
  }
  if (target.closest('[data-cal-reset]')) {
    resetFilters();
    return;
  }
  const nav = target.closest('[data-cal-nav]') as HTMLElement | null;
  if (nav) {
    const kind = nav.dataset.calNav;
    if (kind === 'prev' || kind === 'next' || kind === 'today') void stepMonth(kind);
    return;
  }
  const more = target.closest('[data-cal-more]') as HTMLElement | null;
  if (more?.dataset.calMore) {
    selectDay(more.dataset.calMore, true);
    return;
  }
  const projMore = target.closest('[data-cal-proj-more]') as HTMLElement | null;
  if (projMore?.dataset.calProjMore) {
    const key = projMore.dataset.calProjMore;
    if (projectedExpanded.has(key)) projectedExpanded.delete(key);
    else projectedExpanded.add(key);
    paintCalendar();
    focusProjRow(key);
    return;
  }
  if (target.closest('[data-cal-proj-all]')) {
    projectedGroupsExpanded = !projectedGroupsExpanded;
    paintCalendar();
    focusProjAll();
    return;
  }
  const retry = target.closest('[data-cal-retry]') as HTMLElement | null;
  if (retry) {
    void renderCalendar(new URLSearchParams(location.hash.split('?')[1] || ''));
    return;
  }
  const cell = target.closest('td[data-day]') as HTMLElement | null;
  if (!cell?.dataset.day) return;
  const day = cell.dataset.day;
  const cal = state.calendar;
  if (cal.data && monthWindow(day).start !== cal.month) void fetchWindow(day, { focus: true });
  else selectDay(day, true);
});

function applyFilterField(field: 'agency' | 'title' | 'part' | 'doctype', raw: string): void {
  const next = raw.trim();
  if (state.calendarFilters[field] === next) return;
  state.calendarFilters = { ...state.calendarFilters, [field]: next };
  writeHash();
  paintCalendar({ focusFilter: field });
}

onView<KeyboardEvent>('keydown', (ev) => {
  if (!dom.view.querySelector('.cal-front')) return;
  if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
  const target = ev.target as HTMLElement | null;
  if (!target) return;
  const filterField = target.dataset.calFilter;
  if (ev.key === 'Enter' && (filterField === 'title' || filterField === 'part')) {
    ev.preventDefault();
    applyFilterField(filterField, (target as HTMLInputElement).value);
    return;
  }
  if (target.closest('button, a, input, select, textarea')) return;
  const cell = target.closest('td[data-day]') as HTMLElement | null;
  if (!cell?.dataset.day) return;
  const move = gridKeyMove(ev.key, ev.shiftKey, cell.dataset.day);
  if (!move) return;
  ev.preventDefault();
  if ('select' in move) selectDay(cell.dataset.day, true);
  else moveFocus(move);
});

onView<Event>('change', (ev) => {
  if (!dom.view.querySelector('.cal-front')) return;
  const target = ev.target as HTMLInputElement | null;
  if (!target) return;
  const kind = target.dataset.calKind as CalendarKind | undefined;
  if (kind) {
    const types = new Set(state.calendarFilters.types);
    if (target.checked) types.add(kind);
    else types.delete(kind);
    state.calendarFilters = { ...state.calendarFilters, types: KIND_ORDER.filter(k => types.has(k)) };
    writeHash();
    paintCalendar({ focusKind: kind });
    return;
  }
  const field = target.dataset.calFilter;
  if (field === 'agency' || field === 'title' || field === 'part' || field === 'doctype') {
    applyFilterField(field, target.value);
  }
});
