export function shouldCaptureUiScreenshots(env: Record<string, string | undefined>): boolean {
  return env.CYPRESS_CAPTURE_UI_SCREENSHOTS === 'true';
}

export const loadingIndicatorSelector = '[aria-busy="true"], .skeleton-shimmer, .animate-pulse, .animate-spin';

export const determinismCss = [
  '*, *::before, *::after {',
  '  animation: none !important;',
  '  transition: none !important;',
  '  caret-color: transparent !important;',
  '}',
].join('\n');

export const captureSettleTimeoutMs = 5000;

export const screenshotFrozenNowMs = new Date(2026, 11, 9, 10, 0, 0, 0).getTime();

export function freezeWindowDate(win: Window, nowMs: number): void {
  const datedWin = win as Window & { Date: DateConstructor };
  const RealDate = datedWin.Date;
  const FrozenDate = new Proxy(RealDate, {
    apply() {
      return new RealDate(nowMs).toString();
    },
    construct(target, args, newTarget) {
      return args.length === 0
        ? Reflect.construct(target, [nowMs], newTarget)
        : Reflect.construct(target, args, newTarget);
    },
    get(target, prop, receiver) {
      if (prop === 'now') return () => nowMs;
      return Reflect.get(target, prop, receiver);
    },
  });
  datedWin.Date = FrozenDate as unknown as DateConstructor;
}

export function sidebarFooterSettled(win: Window): boolean {
  if (win.document.querySelector('[data-sidebar-footer]') === null) return true;
  return win.document.querySelector('[data-testid="beta-usage-card"]') !== null;
}

const scrollNormalizationSelector = 'main, nav, [data-sidebar-footer]';

export function normalizeScrollForScreenshot(win: Window): void {
  win.scrollTo(0, 0);
  for (const element of win.document.querySelectorAll(scrollNormalizationSelector)) {
    element.scrollTop = 0;
    element.scrollLeft = 0;
  }
}
