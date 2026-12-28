import { getMotionLevel, reduceMotion } from '../dom';

// Codebase-wide FLIP sliding-pill transition for `.seg` segmented controls.
// One capture-phase click listener records the previously active segment before any view
// handler mutates state or re-renders; on the next animation frame a transient `.seg-glide`
// backing layer slides strictly via GPU `transform` (zero `width`/`left` animation, zero
// text distortion). Works automatically across both in-place toggles and full innerHTML redraws.

interface SegPending {
  segEl: Element;
  segKey: string;
  prevLeft: number;
  prevWidth: number;
}

const ACTIVE_SEL = '[aria-pressed="true"], .is-on, .scope-on';
const GLIDE_DURATION_MS = 210;
const GLIDE_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';

function segKeyFor(seg: Element): string {
  return seg.getAttribute('data-seg-id') || seg.getAttribute('aria-label') || '';
}

function findLiveSeg(pending: SegPending): Element | null {
  if (document.contains(pending.segEl)) return pending.segEl;
  if (!pending.segKey) return null;
  const all = document.querySelectorAll('.seg');
  for (const el of all) {
    if (segKeyFor(el) === pending.segKey) return el;
  }
  return null;
}

function runSegGlide(pending: SegPending): void {
  if (getMotionLevel() === 'none' || reduceMotion.matches) return;
  const seg = findLiveSeg(pending);
  if (!seg) return;
  const active = seg.querySelector<HTMLElement>(ACTIVE_SEL);
  if (!active || !active.animate) return;
  const nextRect = active.getBoundingClientRect();
  if (nextRect.width <= 0) return;
  const dx = pending.prevLeft - nextRect.left;
  const sx = pending.prevWidth / nextRect.width;
  if (Math.abs(dx) < 1 && Math.abs(1 - sx) < 0.02) return;

  active.querySelectorAll('.seg-glide').forEach(n => n.remove());
  const glide = document.createElement('span');
  glide.className = 'seg-glide';
  glide.setAttribute('aria-hidden', 'true');
  active.classList.add('is-gliding');
  active.appendChild(glide);

  const cleanup = () => {
    glide.remove();
    active.classList.remove('is-gliding');
  };
  const anim = glide.animate(
    [
      { transform: `translate3d(${dx.toFixed(2)}px, 0, 0) scaleX(${sx.toFixed(4)})` },
      { transform: 'none' },
    ],
    { duration: GLIDE_DURATION_MS, easing: GLIDE_EASING },
  );
  anim.onfinish = cleanup;
  anim.oncancel = cleanup;
}

if (typeof document !== 'undefined') {
  document.addEventListener('click', (e) => {
    if (getMotionLevel() === 'none' || reduceMotion.matches) return;
    const btn = (e.target as Element | null)?.closest<HTMLElement>('.seg button, .seg a');
    if (!btn || btn.hasAttribute('disabled') || btn.getAttribute('aria-disabled') === 'true') return;
    if (btn.getAttribute('aria-pressed') === 'true' || btn.classList.contains('is-on') || btn.classList.contains('scope-on')) {
      return;
    }
    const seg = btn.closest('.seg');
    if (!seg) return;
    const prev = seg.querySelector<HTMLElement>(ACTIVE_SEL);
    if (!prev || prev === btn) return;
    const rect = prev.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pending: SegPending = {
      segEl: seg,
      segKey: segKeyFor(seg),
      prevLeft: rect.left,
      prevWidth: rect.width,
    };
    requestAnimationFrame(() => runSegGlide(pending));
  }, true);
}
