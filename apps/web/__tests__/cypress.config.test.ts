import { describe, expect, it } from 'vitest';
import { captureSettleTimeoutMs, determinismCss, loadingIndicatorSelector, shouldCaptureUiScreenshots } from '../cypress/capture-mode';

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
});
