import { describe, expect, it } from 'vitest';
import { captureSettleTimeoutMs, determinismCss, loadingIndicatorSelector, normalizeScrollForScreenshot, shouldCaptureUiScreenshots } from '../cypress/capture-mode';

describe('Cypress CI screenshot mode', () => {
  it('enables viewport captures only when the CI flag is exactly true', () => {
    expect(shouldCaptureUiScreenshots({ CYPRESS_CAPTURE_UI_SCREENSHOTS: 'true' })).toBe(true);
    expect(shouldCaptureUiScreenshots({ CYPRESS_CAPTURE_UI_SCREENSHOTS: '1' })).toBe(false);
    expect(shouldCaptureUiScreenshots({})).toBe(false);
  });

  it('waits for the app loading indicators and freezes animation before capturing', () => {
    expect(loadingIndicatorSelector).toContain('[aria-busy="true"]');
    expect(loadingIndicatorSelector).toContain('.skeleton-shimmer');
    expect(loadingIndicatorSelector).toContain('.animate-pulse');
    expect(loadingIndicatorSelector).toContain('.animate-spin');
    expect(determinismCss).toContain('animation: none !important');
    expect(determinismCss).toContain('transition: none !important');
    expect(determinismCss).toContain('caret-color: transparent !important');
    expect(captureSettleTimeoutMs).toBeGreaterThan(0);
    expect(captureSettleTimeoutMs).toBeLessThanOrEqual(5000);
  });

  it('normalizes window and app-shell scroll positions before capturing', () => {
    const main = { scrollTop: 640, scrollLeft: 12 };
    const nav = { scrollTop: 120, scrollLeft: 0 };
    const footer = { scrollTop: 80, scrollLeft: 4 };
    const dialog = { scrollTop: 300, scrollLeft: 0 };
    const scrollToCalls: Array<[number, number]> = [];
    const selectors: string[] = [];
    const win = {
      scrollTo: (x: number, y: number) => scrollToCalls.push([x, y]),
      document: {
        querySelectorAll: (selector: string) => {
          selectors.push(selector);
          return [main, nav, footer];
        },
      },
    };
    normalizeScrollForScreenshot(win as unknown as Window);
    expect(scrollToCalls).toEqual([[0, 0]]);
    expect(selectors[0]).toContain('main');
    expect(selectors[0]).toContain('nav');
    expect(selectors[0]).toContain('[data-sidebar-footer]');
    expect(main).toEqual({ scrollTop: 0, scrollLeft: 0 });
    expect(nav.scrollTop).toBe(0);
    expect(footer.scrollTop).toBe(0);
    expect(dialog.scrollTop).toBe(300);
  });
});
