// ── Motion helper ──────────────────────────────────────────────────────────
// Every reveal, dialog, and popover fade goes through here. Content is visible
// by default; the animation only enhances it. Skipped when the page is hidden
// (animations stall in background tabs and would leave content at opacity 0)
// or motion is reduced, and force-finished shortly after its expected end.

export const REDUCE_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)');
export const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';

export function safeAnimate(el, frames, duration, delay = 0) {
  if (!el || REDUCE_MOTION.matches || document.hidden || !el.animate) return null;
  const a = el.animate(frames, { duration, delay, easing: EASE_OUT, fill: 'backwards' });
  setTimeout(() => { if (a.playState !== 'finished') a.finish(); }, delay + duration + 180);
  return a;
}

export const ENTER = [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }];
export const POP = [{ opacity: 0, transform: 'translateY(-4px) scale(0.98)' }, { opacity: 1, transform: 'none' }];
export const DIALOG_IN = [{ opacity: 0, transform: 'translateY(8px) scale(0.985)' }, { opacity: 1, transform: 'none' }];
