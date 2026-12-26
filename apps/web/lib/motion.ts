import { flushSync } from 'react-dom';

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';
const WIPE_MS = 500;
const SHAKE_MS = 360;

export function motionEnabled(): boolean {
  return typeof Element.prototype.animate === 'function' && !window.matchMedia(REDUCED_MOTION).matches;
}

export function shake(element: HTMLElement | null): void {
  if (element === null || !motionEnabled()) return;
  element.animate(
    [0, -6, 6, -4, 4, -2, 0].map((x) => ({ transform: `translateX(${x}px)` })),
    { duration: SHAKE_MS, easing: 'ease-in-out' },
  );
}

export function wipeFrom(origin: HTMLElement, apply: () => void): void {
  if (!motionEnabled() || typeof document.startViewTransition !== 'function') {
    apply();
    return;
  }
  const root = document.documentElement;
  const box = origin.getBoundingClientRect();
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
  root.dataset.themeWipe = '';
  const transition = document.startViewTransition(() => flushSync(apply));
  const spread = (): void => {
    root.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
      { duration: WIPE_MS, easing: 'ease-in-out', pseudoElement: '::view-transition-new(root)' },
    );
  };
  const finish = (): void => {
    delete root.dataset.themeWipe;
  };
  void transition.ready.then(spread, finish);
  void transition.finished.then(finish, finish);
}
