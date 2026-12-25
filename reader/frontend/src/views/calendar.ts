import { ApiError, getJSON } from '../api/client';
import { updateChatContext } from '../components/chat';
import { clearTreeSelection } from '../components/sidebar';
import { emptyStateHtml, fmtDate } from '../components/ui';
import { setViewHead } from '../components/view_head';
import {
  agencyLabel,
  countdownLabel,
  eventsByDay,
  gridKeyMove,
  isIsoDay,
  KIND_LABELS,
  KIND_ORDER,
  KIND_SHORT_LABELS,
  lifecycleSteps,
  monthMatrix,
  monthOf,
  monthWindow,
  parseDateParam,
  shiftMonth,
} from '../core/calendar_model';
import type { CalendarEvent, CalendarResponse, CalendarViewState, Countdown, GridMove } from '../core/calendar_model';
import { newsPartHref, newsSectionHref } from '../core/news_format';
import { frDocumentHref } from '../core/routes';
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

const clip = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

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

const writeHash = (day: string): void => {
  history.replaceState(null, '', `#/calendar?date=${day}`);
};

const errorMessage = (err: unknown): string => {
  if (err instanceof ApiError) return err.message;
  return 'The calendar could not load. The server may still be starting.';
};

function focusCell(day: string): void {
  if (!day) return;
  const el = dom.view.querySelector(`td[data-day="${day}"]`) as HTMLElement | null;
  el?.focus();
}

function lifecycleClass(date: string, reference: string): string {
  if (date < reference) return 'is-past';
  return date === reference ? 'is-today' : 'is-next';
}

function pillHtml(event: CalendarEvent): string {
  const title = `${KIND_LABELS[event.kind]}: ${event.title}`;
  return `<span class="cal-pill" data-k="${event.kind}" title="${escapeHtml(title)}">`
    + `<span class="cal-pill-k">${escapeHtml(KIND_SHORT_LABELS[event.kind])}</span>`
    + `<span class="cal-pill-t">${escapeHtml(clip(event.title, 26))}</span></span>`;
}

function eventCardHtml(event: CalendarEvent, reference: string): string {
  const steps = lifecycleSteps(event);
  const countdown = countdownLabel(event.date, reference);
  const agency = agencyLabel(event.agency) || event.agencies.map(a => agencyLabel(a)).join(', ');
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
  const meta = [agency, event.doc_type, event.citation].filter(Boolean).join(' · ');
  const title = event.source === 'fr'
    ? `<a class="cal-ev-title" href="${escapeHtml(frDocumentHref(event.document_number))}">${escapeHtml(event.title)}</a>`
    : `<span class="cal-ev-title">${escapeHtml(event.title)}</span>`;
  return `<li class="cal-ev" data-k="${event.kind}">
      <div class="cal-ev-top">
        <span class="cal-kind" data-k="${event.kind}">${escapeHtml(KIND_LABELS[event.kind])}</span>
        ${countdown ? `<span class="cal-when">${escapeHtml(countdownText(countdown))}</span>` : ''}
      </div>
      <h3 class="cal-ev-h">${title}</h3>
      ${meta ? `<p class="cal-ev-meta">${escapeHtml(meta)}</p>` : ''}
      ${cfr ? `<div class="cal-chips">${cfr}</div>` : ''}
      ${tags ? `<p class="cal-tags">${tags}</p>` : ''}
      ${steps.length ? `<ol class="cal-life">${steps.map(step =>
        `<li class="${lifecycleClass(step.date, reference)}"><span class="cal-life-label">${escapeHtml(step.label)}</span><span class="cal-life-date">${escapeHtml(fmtDate(step.date))}</span></li>`
      ).join('')}</ol>` : ''}
      ${event.source === 'fr'
        ? `<a class="cal-ev-open" href="${escapeHtml(frDocumentHref(event.document_number))}">Read in the Newsroom</a>`
        : '<p class="cal-ev-note">On public inspection — the published text appears once it prints.</p>'}
    </li>`;
}

function detailHtml(data: CalendarResponse, cal: CalendarViewState): string {
  const list = eventsByDay(data.events).get(cal.selected) || [];
  const countdown = countdownLabel(cal.selected, data.reference_date);
  const emptyDay = `<div class="cal-day-empty">
      <p>No federal deadlines on this day.</p>
      <p class="cal-day-links"><a href="#/news">Browse the Newsroom</a> · <a href="#/library">Check the Library</a></p>
    </div>`;
  return `<aside class="cal-detail" data-cal-detail aria-label="${escapeHtml(fmtDate(cal.selected))} deadlines">
      <div class="cal-detail-head">
        <div>
          <div class="cal-detail-kicker">${escapeHtml(weekdayName(cal.selected))}</div>
          <h2 class="cal-detail-date">${escapeHtml(fmtDate(cal.selected))}</h2>
        </div>
        ${countdown ? `<span class="cal-when">${escapeHtml(countdownText(countdown))}</span>` : ''}
      </div>
      ${list.length ? `<ul class="cal-events">${list.map(event => eventCardHtml(event, data.reference_date)).join('')}</ul>` : emptyDay}
      <p class="cal-source-note">Dates come from the Federal Register archive and the Newsroom cache on this computer; the calendar reads them, it never fetches. Verify against the official edition before acting.</p>
    </aside>`;
}

function emptyMonthHtml(): string {
  const noSources = !state.installedFrameworks.fr
    && state.navNewsStatus != null
    && !state.navNewsStatus.articles;
  const title = noSources ? 'The calendar has no sources yet' : 'No federal deadlines this month';
  const body = noSources
    ? 'The calendar assembles dates from stores already on this computer. Add the Federal Register archive in the Library, or open the Newsroom so its Federal Register and inspection items sync; either one fills this grid.'
    : 'Neither the Federal Register archive nor the Newsroom cache has a comment deadline, effective date or scheduled filing in this month. Step to another month, or check the source pages.';
  return `<div class="cal-empty">${emptyStateHtml({
    title,
    body,
    actionsHtml: '<a class="btn" href="#/news">Open the Newsroom</a><a class="btn" href="#/library">Open the Library</a>',
  })}</div>`;
}

function calendarHtml(data: CalendarResponse, cal: CalendarViewState): string {
  const byDay = eventsByDay(data.events);
  const monthKey = data.start.slice(0, 7);
  const { year, month } = monthOf(data.start);
  const grid = monthMatrix(year, month);
  const empty = data.events.length === 0;

  const cellHtml = (key: string): string => {
    const list = byDay.get(key) || [];
    const inMonth = key.slice(0, 7) === monthKey;
    const selected = key === cal.selected;
    const today = key === data.reference_date;
    const focused = key === cal.focused;
    const more = list.length > 3
      ? `<button type="button" class="cal-more" data-cal-more="${key}">+${list.length - 3} more</button>`
      : '';
    const label = `${fmtDate(key)}${list.length ? `, ${plural(list.length, 'deadline')}` : ''}`;
    const classes = ['cal-day', inMonth ? '' : 'is-outside', selected ? 'is-selected' : '', today ? 'is-today' : '']
      .filter(Boolean).join(' ');
    return `<td role="gridcell" class="${classes}" data-day="${key}" tabindex="${focused ? '0' : '-1'}"`
      + `${selected ? ' aria-selected="true"' : ''}${today ? ' aria-current="date"' : ''}`
      + ` aria-label="${escapeHtml(label)}">`
      + `<div class="cal-day-head"><span class="cal-day-num">${Number(key.slice(8, 10))}</span>`
      + `${today ? '<span class="cal-today">Today</span>' : ''}</div>`
      + `<div class="cal-pills">${list.slice(0, 3).map(pillHtml).join('')}${more}</div>`
      + '</td>';
  };
  const rows = Array.from({ length: 6 }, (_, week) =>
    `<tr role="row">${grid.slice(week * 7, week * 7 + 7).map(cellHtml).join('')}</tr>`
  ).join('');

  const legend = KIND_ORDER.slice(0, 3).map(kind =>
    `<li class="cal-key" data-k="${kind}"><span class="cal-dot" aria-hidden="true"></span>${escapeHtml(KIND_LABELS[kind])}</li>`
  ).join('');

  return `<div class="cal-front">
    <header class="cal-head">
      <div>
        <div class="doc-kicker">Federal deadlines · Eastern time</div>
        <h1 class="doc-title">Calendar</h1>
        <p class="cal-sub">Comment deadlines, effective dates and public-inspection filings assembled from the Federal Register archive and the Newsroom. “Today” is ${escapeHtml(fmtDate(data.reference_date))} in Washington.</p>
      </div>
      <ul class="cal-legend" aria-label="Deadline kinds">${legend}</ul>
    </header>
    <div class="cal-toolbar"${cal.loading ? ' aria-busy="true"' : ''}>
      <div class="cal-nav">
        <button type="button" class="btn" data-cal-nav="prev">Previous</button>
        <button type="button" class="btn" data-cal-nav="today">Today</button>
        <button type="button" class="btn" data-cal-nav="next">Next</button>
      </div>
      <h2 class="cal-month" id="cal-month" aria-live="polite">${escapeHtml(monthLabel(data.start))}</h2>
      <p class="cal-count">${escapeHtml(plural(data.events.length, 'deadline'))} this month</p>
    </div>
    <div class="cal-body${empty ? ' is-empty' : ''}">
      <div class="cal-gridwrap">
        <table class="cal-grid" role="grid" aria-label="Federal deadlines calendar">
          <thead><tr role="row">${WEEKDAYS.map(name =>
            `<th role="columnheader" scope="col" abbr="${name}">${name.slice(0, 3)}</th>`
          ).join('')}</tr></thead>
          <tbody>${rows}</tbody>
        </table>
        <p class="cal-hint" id="cal-hint">Arrow keys move by day; Home and End take the week’s ends; Page Up and Page Down step a month, with Shift a year. Enter opens the focused day.</p>
        ${empty ? emptyMonthHtml() : ''}
      </div>
      ${empty ? '' : detailHtml(data, cal)}
    </div>
  </div>`;
}

function paintCalendar(opts: { enter?: boolean; focus?: boolean } = {}): void {
  const cal = state.calendar;
  const top = dom.main.scrollTop;
  if (!cal.data) {
    dom.view.innerHTML = cal.error
      ? `<div class="cal-front"><div class="cal-head"><div><div class="doc-kicker">Federal deadlines · Eastern time</div><h1 class="doc-title">Calendar</h1></div></div>`
        + emptyStateHtml({
          title: 'The calendar didn’t load',
          body: escapeHtml(cal.error),
          actionsHtml: '<button type="button" class="btn" data-cal-retry>Try again</button>',
        })
        + '</div>'
      : skeletonHtml('cards', 'Loading federal deadlines…');
  } else {
    dom.view.innerHTML = calendarHtml(cal.data, cal);
  }
  if (opts.enter) enterView();
  else dom.main.scrollTop = top;
  if (opts.focus) focusCell(cal.focused);
}

/** Fetch one month (or the server's current ET month when `day` is empty). */
async function fetchWindow(day: string, opts: { initial?: boolean; focus?: boolean } = {}): Promise<void> {
  const seq = state.routeSeq;
  const cal = state.calendar;
  const token = cal.token + 1;
  const explicit = Boolean(day) && isIsoDay(day);
  const win = explicit ? monthWindow(day) : null;
  state.calendar = { ...cal, loading: true, error: '', token };
  if (state.calendar.data || state.calendar.error) paintCalendar();
  try {
    const url = win ? `/api/calendar?start=${win.start}&end=${win.end}` : '/api/calendar';
    const data = await getJSON<CalendarResponse>(url, { signal: state.routeAbort?.signal });
    if (seq !== state.routeSeq || state.calendar.token !== token) return;
    const selected = explicit ? day : data.reference_date;
    state.calendar = {
      data,
      month: monthWindow(selected).start,
      selected,
      focused: selected,
      loading: false,
      error: '',
      token,
    };
    if (explicit) writeHash(day);
    paintCalendar({ enter: Boolean(opts.initial), focus: Boolean(opts.focus && explicit) });
  } catch (err) {
    if (seq !== state.routeSeq || state.calendar.token !== token) return;
    if (err instanceof DOMException && err.name === 'AbortError') return;
    state.calendar = { ...state.calendar, loading: false, error: errorMessage(err) };
    paintCalendar();
  }
}

/** The month grid; `?date=` picks the open day (clamped) and the month to fetch. */
export async function renderCalendar(params: URLSearchParams): Promise<void> {
  state.currentSection = null;
  state.currentPart = null;
  clearTreeSelection();
  updateChatContext();
  setViewHead('');
  document.title = 'Calendar · FRAMEWORK';
  const raw = params.get('date');
  const requested = raw ? parseDateParam(raw, '') : '';
  state.calendar = {
    data: null,
    month: '',
    selected: '',
    focused: '',
    loading: true,
    error: '',
    token: state.calendar.token + 1,
  };
  dom.view.innerHTML = skeletonHtml('cards', 'Loading federal deadlines…');
  enterView();
  await fetchWindow(requested, { initial: true });
}

async function stepMonth(kind: 'prev' | 'next' | 'today'): Promise<void> {
  const cal = state.calendar;
  if (!cal.data) return;
  const base = cal.selected || cal.data.reference_date;
  const day = kind === 'today' ? cal.data.reference_date : shiftMonth(base, kind === 'prev' ? -1 : 1);
  await fetchWindow(day, { focus: true });
  if (state.calendar.data && state.calendar.selected === day) writeHash(day);
}

function selectDay(day: string, focus = false): void {
  const cal = state.calendar;
  if (!cal.data || !isIsoDay(day)) return;
  if (monthWindow(day).start !== cal.month) {
    void fetchWindow(day, { focus: true });
    return;
  }
  state.calendar = { ...cal, selected: day, focused: day };
  writeHash(day);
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
  const retry = target.closest('[data-cal-retry]') as HTMLElement | null;
  if (retry) {
    void renderCalendar(new URLSearchParams());
    return;
  }
  const cell = target.closest('td[data-day]') as HTMLElement | null;
  if (!cell?.dataset.day) return;
  const day = cell.dataset.day;
  const cal = state.calendar;
  if (cal.data && monthWindow(day).start !== cal.month) void fetchWindow(day, { focus: true });
  else selectDay(day, true);
});

onView<KeyboardEvent>('keydown', (ev) => {
  if (!dom.view.querySelector('.cal-front')) return;
  if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
  const target = ev.target as HTMLElement | null;
  if (!target || target.closest('button, a, input, select, textarea')) return;
  const cell = target.closest('td[data-day]') as HTMLElement | null;
  if (!cell?.dataset.day) return;
  const move = gridKeyMove(ev.key, ev.shiftKey, cell.dataset.day);
  if (!move) return;
  ev.preventDefault();
  if ('select' in move) selectDay(cell.dataset.day, true);
  else moveFocus(move);
});
