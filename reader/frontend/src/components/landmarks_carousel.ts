import { escapeHtml, icon, reduceMotion } from '../dom';

// Shared horizontal auto-scrolling landmark carousel (3:2 landscape cards, lead card
// scaled 20% larger on the left via GPU-only transform, 3.75s cadence). Used by both
// the U.S. Constitution (#const-landmarks) and U.S. Code (#usc-landmarks) directories.

export interface LandmarkCarouselCard {
  label: string;
  cite: string;
  why: string;
  href: string;
}

export function landmarksCarouselHtml(opts: {
  id: string;
  ariaLabel: string;
  heading: string;
  refTier: 'const' | 'usc' | 'cfr';
  instKey?: string;
  items: ReadonlyArray<LandmarkCarouselCard>;
}): string {
  const { id, ariaLabel, heading, refTier, instKey, items } = opts;
  if (!items.length) return '';
  const navHtml = items.length > 1
    ? `<div class="const-lm-nav">
        <button type="button" class="const-lm-step" data-lm-step="prev" aria-label="Previous landmark" title="Previous">${icon('chevronLeft')}</button>
        <button type="button" class="const-lm-step" data-lm-step="next" aria-label="Next landmark" title="Next">${icon('chevronRight')}</button>
      </div>`
    : '';
  const instAttr = instKey !== undefined ? ` data-inst-key="${escapeHtml(instKey)}"` : '';
  return `<nav class="const-landmarks" id="${escapeHtml(id)}" data-ref-tier="${refTier}"${instAttr} aria-label="${escapeHtml(ariaLabel)}">
      <div class="const-lm-head">
        <span class="const-landmarks-lbl">${escapeHtml(heading)}</span>
        ${navHtml}
      </div>
      <div class="const-lm-viewport">
        <div class="const-lm-track">
          ${items.map((lm, i) => `<a class="const-lm-card${i === 0 ? ' is-lead' : ''}" href="${escapeHtml(lm.href)}" title="${escapeHtml(`${lm.label} (${lm.cite}) — ${lm.why}`)}">
            <span class="const-lm-cite">${escapeHtml(lm.cite)}</span>
            <span class="const-lm-why">${escapeHtml(lm.why)}</span>
            <span class="const-lm-name">${escapeHtml(lm.label)}</span>
          </a>`).join('')}
        </div>
      </div>
    </nav>`;
}

const LM_INTERVAL_MS = 3750;
const LM_STEP_PX = 165 + 14;
const LM_ANIM_MS = 480;
let lmTimer: ReturnType<typeof setInterval> | null = null;
let lmAnimTimer: ReturnType<typeof setTimeout> | null = null;
let lmBusy = false;
let lmPaused = false;
let lmVisBound = false;

function stopLmTimers(): void {
  if (lmTimer !== null) {
    clearInterval(lmTimer);
    lmTimer = null;
  }
  if (lmAnimTimer !== null) {
    clearTimeout(lmAnimTimer);
    lmAnimTimer = null;
  }
  const track = typeof document !== 'undefined'
    ? document.querySelector<HTMLElement>('#view .const-landmarks .const-lm-track.is-stepping')
    : null;
  if (track) {
    track.classList.add('is-instant');
    track.classList.remove('is-stepping');
    const exiting = track.querySelector<HTMLElement>('.const-lm-card.is-exiting');
    if (exiting) {
      exiting.classList.remove('is-exiting');
      track.appendChild(exiting);
    }
    track.style.transform = 'translate3d(0, 0, 0)';
    void track.offsetWidth;
    track.classList.remove('is-instant');
  }
  lmBusy = false;
}

function activeCarouselRoot(): HTMLElement | null {
  return document.querySelector<HTMLElement>('#view .const-landmarks');
}

function stepLmCarousel(root: HTMLElement, dir: 'next' | 'prev'): void {
  const track = root.querySelector<HTMLElement>('.const-lm-track');
  if (!track || !track.isConnected) {
    stopLmTimers();
    return;
  }
  const cards = [...track.querySelectorAll<HTMLElement>('.const-lm-card')];
  if (cards.length < 2 || lmBusy) return;

  if (reduceMotion.matches) {
    track.classList.add('is-instant');
    if (dir === 'next') {
      cards[0]!.classList.remove('is-lead');
      cards[1]!.classList.add('is-lead');
      track.appendChild(cards[0]!);
    } else {
      const last = cards[cards.length - 1]!;
      cards[0]!.classList.remove('is-lead');
      last.classList.add('is-lead');
      track.prepend(last);
    }
    track.style.transform = 'translate3d(0, 0, 0)';
    void track.offsetWidth;
    track.classList.remove('is-instant');
    return;
  }

  lmBusy = true;
  if (dir === 'next') {
    track.classList.add('is-stepping');
    cards[0]!.classList.remove('is-lead');
    cards[0]!.classList.add('is-exiting');
    cards[1]!.classList.add('is-lead');
    track.style.transform = `translate3d(-${LM_STEP_PX}px, 0, 0)`;
    lmAnimTimer = setTimeout(() => {
      lmAnimTimer = null;
      track.classList.add('is-instant');
      track.classList.remove('is-stepping');
      cards[0]!.classList.remove('is-exiting');
      track.appendChild(cards[0]!);
      track.style.transform = 'translate3d(0, 0, 0)';
      void track.offsetWidth;
      track.classList.remove('is-instant');
      lmBusy = false;
    }, LM_ANIM_MS + 20);
  } else {
    const last = cards[cards.length - 1]!;
    track.classList.add('is-instant');
    last.classList.add('is-exiting');
    track.prepend(last);
    track.style.transform = `translate3d(-${LM_STEP_PX}px, 0, 0)`;
    void track.offsetWidth;
    track.classList.remove('is-instant');
    track.classList.add('is-stepping');
    cards[0]!.classList.remove('is-lead');
    last.classList.remove('is-exiting');
    last.classList.add('is-lead');
    track.style.transform = 'translate3d(0, 0, 0)';
    lmAnimTimer = setTimeout(() => {
      lmAnimTimer = null;
      track.classList.remove('is-stepping');
      lmBusy = false;
    }, LM_ANIM_MS + 20);
  }
}

function resetLmInterval(root: HTMLElement): void {
  if (lmTimer !== null) {
    clearInterval(lmTimer);
    lmTimer = null;
  }
  if (reduceMotion.matches) return;
  if (root.querySelectorAll('.const-lm-card').length < 2) return;
  lmTimer = setInterval(() => {
    if (!root.isConnected || root.hidden) {
      if (!root.isConnected) stopLmTimers();
      return;
    }
    if (lmPaused || document.hidden) return;
    stepLmCarousel(root, 'next');
  }, LM_INTERVAL_MS);
}

/** Bind auto-advance (3.75s), hover/focus pause, and manual prev/next stepping. */
export function initLandmarksCarousel(): void {
  stopLmTimers();
  const root = activeCarouselRoot();
  if (!root || root.dataset.lmBound === '1') {
    if (root) resetLmInterval(root);
    return;
  }
  root.dataset.lmBound = '1';
  lmPaused = false;

  root.addEventListener('pointerenter', () => { lmPaused = true; });
  root.addEventListener('pointerleave', () => {
    if (!root.contains(document.activeElement)) lmPaused = false;
  });
  root.addEventListener('focusin', () => { lmPaused = true; });
  root.addEventListener('focusout', () => {
    setTimeout(() => {
      if (!root.contains(document.activeElement) && !root.matches(':hover')) lmPaused = false;
    }, 0);
  });
  root.addEventListener('click', (e) => {
    const btn = (e.target as Element | null)?.closest<HTMLButtonElement>('button[data-lm-step]');
    if (!btn) return;
    const dir = btn.dataset.lmStep === 'prev' ? 'prev' : 'next';
    stepLmCarousel(root, dir);
    resetLmInterval(root);
  });

  if (!lmVisBound && typeof document !== 'undefined') {
    lmVisBound = true;
    document.addEventListener('visibilitychange', () => {
      const live = activeCarouselRoot();
      if (!live) {
        stopLmTimers();
        return;
      }
      if (!document.hidden) resetLmInterval(live);
    });
  }
  resetLmInterval(root);
}
