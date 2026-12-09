import { describe, expect, it } from 'vitest';
import { captureSettleTimeoutMs, determinismCss, loadingIndicatorSelector, normalizeScrollForScreenshot, shouldCaptureUiScreenshots, sidebarFooterSettled } from '../cypress/capture-mode';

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
    const element = (tag: string, attrs: Record<string, string>, scrollTop: number, scrollLeft: number) => ({
      tag,
      attrs,
      scrollTop,
      scrollLeft,
    });
    const main = element('main', {}, 640, 12);
    const nav = element('nav', {}, 120, 0);
    const footer = element('div', { 'data-sidebar-footer': '' }, 80, 4);
    const dialog = element('div', { role: 'dialog' }, 300, 0);
    const elements = [main, nav, footer, dialog];
    const matches = (candidate: (typeof elements)[number], part: string) => {
      const selector = part.trim();
      if (selector === '*') return true;
      const attr = selector.match(/^\[([a-z-]+)(?:="([^"]*)")?\]$/);
      if (attr) return attr[2] === undefined ? attr[1] in candidate.attrs : candidate.attrs[attr[1]] === attr[2];
      return candidate.tag === selector;
    };
    const scrollToCalls: Array<[number, number]> = [];
    const win = {
      scrollTo: (x: number, y: number) => scrollToCalls.push([x, y]),
      document: {
        querySelectorAll: (selector: string) =>
          elements.filter((candidate) => selector.split(',').some((part) => matches(candidate, part))),
      },
    };
    normalizeScrollForScreenshot(win as unknown as Window);
    expect(scrollToCalls).toEqual([[0, 0]]);
    expect(main.scrollTop).toBe(0);
    expect(main.scrollLeft).toBe(0);
    expect(nav.scrollTop).toBe(0);
    expect(footer.scrollTop).toBe(0);
    expect(footer.scrollLeft).toBe(0);
    expect(dialog.scrollTop).toBe(300);
  });

  it('treats the sidebar footer as pending until its async usage card loads', () => {
    const winWith = (present: Array<string>) => ({
      document: {
        querySelector: (selector: string) => (present.includes(selector) ? {} : null),
      },
    });
    expect(sidebarFooterSettled(winWith([]) as unknown as Window)).toBe(true);
    expect(sidebarFooterSettled(winWith(['[data-sidebar-footer]']) as unknown as Window)).toBe(false);
    expect(sidebarFooterSettled(winWith(['[data-sidebar-footer]', '[data-testid="beta-usage-card"]']) as unknown as Window)).toBe(true);
  });
});
