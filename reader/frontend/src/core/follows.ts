import { DigestResponse, FeedResponse, FollowItem, state } from '../state';
import { getJSON } from '../api/client';
import { isHosted } from './hosted';
import { emit } from './events';
import { escapeHtml, icon } from '../dom';

/** Whole-title follows (Campaign 018): API helpers, cached `state.follows`, the hosted-only
 *  follow buttons on title pages and Library cards, and the delegated toggle. */

export function followKey(corpus: string, unit: string): string {
  return `${corpus}:${unit}`;
}

export function isFollowing(corpus: string, unit: string): boolean {
  return (state.follows ?? []).some(f => f.corpus === corpus && f.unit === unit);
}

export function followLabelFor(corpus: string, unit: string): string {
  if (corpus === 'cfr') return `${unit} CFR`;
  if (corpus === 'usc') return `${unit} U.S.C.`;
  return 'U.S. Constitution';
}

function followInner(followed: boolean): string {
  return `${icon(followed ? 'bookmarkFilled' : 'bookmark')}<span>${followed ? 'Following' : 'Follow'}</span>`;
}

/** A follow toggle button; renders nothing outside hosted mode so the local UI and its
 *  pixel baselines stay untouched. */
export function followButtonHtml(corpus: string, unit: string, cls = 'btn btn-sm'): string {
  if (!isHosted()) return '';
  const followed = isFollowing(corpus, unit);
  const label = followLabelFor(corpus, unit);
  const title = followed ? 'Following — click to unfollow' : `Follow ${label}`;
  return `<button type="button" class="${cls} fd-follow-btn${followed ? ' is-following' : ''}"`
    + ` data-follow-corpus="${escapeHtml(corpus)}" data-follow-unit="${escapeHtml(unit)}"`
    + ` aria-pressed="${followed}" title="${escapeHtml(title)}">${followInner(followed)}</button>`;
}

/** Re-sync every rendered follow button with `state.follows` after a change. */
export function refreshFollowButtons(root: ParentNode = document): void {
  const list = state.follows ?? [];
  root.querySelectorAll<HTMLButtonElement>('[data-follow-corpus]').forEach((btn) => {
    const corpus = btn.dataset.followCorpus || '';
    const unit = btn.dataset.followUnit || '';
    const followed = list.some(f => f.corpus === corpus && f.unit === unit);
    const label = followLabelFor(corpus, unit);
    btn.classList.toggle('is-following', followed);
    btn.setAttribute('aria-pressed', String(followed));
    btn.title = followed ? 'Following — click to unfollow' : `Follow ${label}`;
    btn.innerHTML = followInner(followed);
  });
}

export async function ensureFollows(force = false): Promise<void> {
  if (!isHosted()) return;
  if (!force && state.follows !== null) return;
  try {
    const res = await getJSON<{ follows: FollowItem[]; count: number }>('/api/follows');
    state.follows = res.follows || [];
  } catch {
    if (state.follows === null) state.follows = [];
  }
  refreshFollowButtons();
}

export async function toggleFollow(corpus: string, unit: string, btn?: HTMLButtonElement | null): Promise<void> {
  if (!isHosted()) return;
  const followed = isFollowing(corpus, unit);
  if (btn) btn.disabled = true;
  try {
    if (followed) {
      const res = await fetch(`/api/follows/${encodeURIComponent(corpus)}/${encodeURIComponent(unit)}`, { method: 'DELETE' });
      if (res.ok || res.status === 404) {
        state.follows = (state.follows ?? []).filter(f => !(f.corpus === corpus && f.unit === unit));
      }
    } else {
      const res = await fetch('/api/follows', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ corpus, unit }),
      });
      if (res.ok) {
        const item = (await res.json()) as FollowItem;
        const rest = (state.follows ?? []).filter(f => !(f.corpus === corpus && f.unit === unit));
        state.follows = [...rest, item];
      }
    }
    refreshFollowButtons();
    emit('follows:changed');
  } catch {
    /* keep the previous state on a network failure */
  }
  if (btn) btn.disabled = false;
}

export async function removeFollow(corpus: string, unit: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/follows/${encodeURIComponent(corpus)}/${encodeURIComponent(unit)}`, { method: 'DELETE' });
    if (!res.ok && res.status !== 404) return false;
  } catch {
    return false;
  }
  state.follows = (state.follows ?? []).filter(f => !(f.corpus === corpus && f.unit === unit));
  emit('follows:changed');
  return true;
}

export async function fetchFeed(
  opts: { days?: number; unreadOnly?: boolean } = {},
  signal?: AbortSignal,
): Promise<FeedResponse> {
  const q = new URLSearchParams();
  if (opts.days) q.set('days', String(opts.days));
  if (opts.unreadOnly) q.set('unread_only', '1');
  const qs = q.toString();
  return getJSON<FeedResponse>(`/api/feed${qs ? `?${qs}` : ''}`, { signal });
}

export async function fetchDigest(signal?: AbortSignal): Promise<DigestResponse> {
  return getJSON<DigestResponse>('/api/feed/digest', { signal });
}

export async function markFeedSeen(
  target: 'all' | { corpus: string; unit: string } = 'all',
): Promise<{ updated: number; unread: number }> {
  const body = target === 'all' ? { all: true } : target;
  const res = await fetch('/api/feed/seen', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error('Could not update read state.');
  const out = (await res.json()) as { updated: number; unread: number };
  if (state.follows) {
    const scope = target;
    state.follows = state.follows.map(f => (
      scope === 'all' || (f.corpus === scope.corpus && f.unit === scope.unit)
        ? { ...f, unread_count: 0 }
        : f
    ));
  }
  emit('follows:changed');
  return out;
}

if (typeof document !== 'undefined') {
  document.addEventListener('click', (e) => {
    const target = e.target as Element | null;
    const btn = target?.closest<HTMLButtonElement>('[data-follow-corpus]');
    if (!btn) return;
    e.preventDefault();
    void toggleFollow(btn.dataset.followCorpus || '', btn.dataset.followUnit || '', btn);
  });
}
