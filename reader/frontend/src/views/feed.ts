import type { FeedDay, FeedItem, FeedResponse } from '../state';
import { state } from '../state';
import { fetchFeed, markFeedSeen, removeFollow } from '../core/follows';
import { hideMainTabs } from '../components/reader_tabs';
import { setViewHead } from '../components/view_head';
import { escapeHtml, icon } from '../dom';
import { dom } from '../state_init';

/** `#/feed`: the cited subscriber feed for followed whole titles, grouped by day and part.
 *  Reached from the chat-first home digest slot, the Library and direct links in either mode. */

function safeRoute(route: string): string {
  return route.startsWith('#/') ? route : '#';
}

function titleHrefFor(corpus: string, unit: string): string {
  if (corpus === 'cfr') return `#/title/${encodeURIComponent(unit)}/`;
  if (corpus === 'usc') return `#/usc/${encodeURIComponent(unit)}/`;
  return '#/constitution';
}

function fmtDay(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return date;
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

function shellHtml(): string {
  return `<div class="fd-shell pg">
    <header class="fd-head">
      <div>
        <p class="fd-kicker">Your feed</p>
        <h1 class="fd-title">Changes in the titles you follow</h1>
        <p class="fd-sub" data-fd-sub>Loading…</p>
      </div>
      <div class="fd-head-acts">
        <div class="fd-filter" role="group" aria-label="Filter changes">
          <button type="button" class="fd-seg" data-fd="filter" data-unread="0">All</button>
          <button type="button" class="fd-seg" data-fd="filter" data-unread="1">Unread</button>
        </div>
        <button type="button" class="btn btn-sm" data-fd="seen">${icon('bookmark')} Mark all read</button>
      </div>
    </header>
    <div class="fd-error" role="alert" hidden></div>
    <div class="fd-body">
      <aside class="fd-rail" aria-label="Followed titles">
        <h2 class="fd-rail-title">Following</h2>
        <div class="fd-follows" data-fd-follows></div>
      </aside>
      <section class="fd-days" data-fd-days aria-live="polite"><div class="loading">Loading your feed…</div></section>
    </div>
  </div>`;
}

function itemHtml(item: FeedItem): string {
  const parts: string[] = [escapeHtml(item.follow_label || '')];
  if (item.kind === 'routed') {
    parts.push('Routed document');
  } else if (item.edition_from && item.edition_to && item.edition_from !== item.edition_to) {
    parts.push(`Edition ${escapeHtml(item.edition_from)} → ${escapeHtml(item.edition_to)}`);
  }
  const meta = parts.filter(Boolean).join(' — ');
  const unread = item.unread ? ' — <span class="fd-unread">Unread</span>' : '';
  return `<article class="fd-item${item.unread ? ' is-unread' : ''}">
    <a class="fd-item-link" href="${escapeHtml(safeRoute(item.route))}">${escapeHtml(item.summary)}</a>
    <p class="fd-item-meta">${meta}${unread}</p>
  </article>`;
}

function dayHtml(day: FeedDay): string {
  return `<section class="fd-day">
    <h2 class="fd-day-date">${escapeHtml(fmtDay(day.date))}</h2>
    ${day.parts.map(part => `<div class="fd-part">
      <h3 class="fd-part-label">${escapeHtml(part.label)}</h3>
      <div class="fd-items">${part.items.map(itemHtml).join('')}</div>
    </div>`).join('')}
  </section>`;
}

function paintFeed(root: HTMLElement): void {
  const feedState = state.feed;
  const data = feedState.data;
  const sub = root.querySelector<HTMLElement>('[data-fd-sub]');
  const followsBox = root.querySelector<HTMLElement>('[data-fd-follows]');
  const daysBox = root.querySelector<HTMLElement>('[data-fd-days]');
  const errBox = root.querySelector<HTMLElement>('.fd-error');
  if (errBox) {
    errBox.hidden = !feedState.error;
    errBox.textContent = feedState.error || '';
  }
  root.querySelectorAll<HTMLButtonElement>('[data-fd="filter"]').forEach((btn) => {
    const active = (btn.dataset.unread === '1') === feedState.unreadOnly;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  if (!data) {
    if (sub) sub.textContent = feedState.loading ? 'Loading…' : '';
    if (!feedState.loading && daysBox) daysBox.innerHTML = '';
    return;
  }
  const follows = data.follows || [];
  const unread = Number(data.unread || 0);
  if (sub) {
    sub.textContent = follows.length
      ? `${follows.length} ${follows.length === 1 ? 'title' : 'titles'} followed — ${unread} unread — last ${data.window_days} days`
      : `Nothing followed yet — last ${data.window_days} days`;
  }
  if (followsBox) {
    followsBox.innerHTML = follows.length
      ? follows.map((f) => {
        const count = Number(f.unread_count || 0);
        return `<div class="fd-follow${count ? ' has-unread' : ''}">
          <a class="fd-follow-main" href="${titleHrefFor(f.corpus, f.unit)}">
            <span class="fd-follow-label">${escapeHtml(f.label)}</span>
            <span class="fd-follow-meta">${count ? `${count} unread` : 'Up to date'}</span>
          </a>
          <button type="button" class="fd-follow-off" data-fd="unfollow" data-corpus="${escapeHtml(f.corpus)}"
            data-unit="${escapeHtml(f.unit)}" aria-label="Unfollow ${escapeHtml(f.label)}" title="Unfollow">${icon('close')}</button>
        </div>`;
      }).join('')
      : '<p class="fd-rail-empty">Follow a whole title from its page or a Library card.</p>';
  }
  if (!daysBox) return;
  if (!follows.length) {
    daysBox.innerHTML = `<div class="fd-empty">
      <h2>Follow the titles you care about</h2>
      <p>Open a CFR title page or a Library card and choose <strong>Follow</strong>. Every change to that
      title — section amendments, new sections, plus the Federal Register rules, Public Laws and Unified
      Agenda entries routed to it — lands here with a one-line summary and a link into the text.</p>
      <a class="btn btn-sm" href="#/library">Open Library</a>
    </div>`;
    return;
  }
  if (!data.days.length) {
    daysBox.innerHTML = `<div class="fd-empty">
      <h2>No ${feedState.unreadOnly ? 'unread ' : ''}changes in the last ${data.window_days} days</h2>
      <p>When the next edition changes one of your followed titles, it appears here automatically.</p>
    </div>`;
    return;
  }
  daysBox.innerHTML = data.days.map(dayHtml).join('');
}

async function loadFeed(root: HTMLElement): Promise<void> {
  const feedState = state.feed;
  const seq = state.routeSeq;
  feedState.loading = true;
  feedState.error = null;
  paintFeed(root);
  try {
    const res: FeedResponse = await fetchFeed(
      { days: feedState.days, unreadOnly: feedState.unreadOnly },
      state.routeAbort?.signal,
    );
    if (seq !== state.routeSeq) return;
    feedState.data = res;
    state.follows = res.follows || [];
    feedState.loading = false;
    paintFeed(root);
  } catch (err) {
    if (seq !== state.routeSeq) return;
    feedState.loading = false;
    feedState.error = err instanceof Error ? err.message : 'Could not load your feed.';
    paintFeed(root);
  }
}

function bindFeed(root: HTMLElement): void {
  root.addEventListener('click', (e) => {
    const btn = (e.target as Element | null)?.closest<HTMLElement>('[data-fd]');
    if (!btn || !root.contains(btn)) return;
    const act = btn.dataset.fd;
    const feedState = state.feed;
    if (act === 'filter') {
      const next = btn.dataset.unread === '1';
      if (feedState.unreadOnly === next) return;
      feedState.unreadOnly = next;
      void loadFeed(root);
    } else if (act === 'seen') {
      void markFeedSeen('all').then(() => loadFeed(root)).catch((err) => {
        feedState.error = err instanceof Error ? err.message : 'Could not update read state.';
        paintFeed(root);
      });
    } else if (act === 'unfollow') {
      const corpus = btn.dataset.corpus || '';
      const unit = btn.dataset.unit || '';
      void removeFollow(corpus, unit).then((ok) => {
        if (ok) void loadFeed(root);
      });
    }
  });
}

export async function renderFeed(): Promise<void> {
  const seq = state.routeSeq;
  hideMainTabs();
  setViewHead('');
  state.currentSection = null;
  state.currentPart = null;
  state.currentUscSection = null;
  state.currentConstUnit = null;
  document.title = 'Your feed — FRAMEWORK';
  const feedState = state.feed;
  feedState.error = null;
  feedState.data = null;
  dom.view.innerHTML = shellHtml();
  const root = dom.view.querySelector<HTMLElement>('.fd-shell');
  if (!root) return;
  bindFeed(root);
  paintFeed(root);
  if (seq !== state.routeSeq) return;
  await loadFeed(root);
}
