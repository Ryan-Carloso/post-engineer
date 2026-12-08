import { describe, expect, it } from 'vitest';
import { shouldCaptureUiScreenshots } from '../cypress/capture-mode';

describe('Cypress CI screenshot mode', () => {
  it('enables viewport captures only when the CI flag is exactly true', () => {
    expect(shouldCaptureUiScreenshots({ CYPRESS_CAPTURE_UI_SCREENSHOTS: 'true' })).toBe(true);
    expect(shouldCaptureUiScreenshots({ CYPRESS_CAPTURE_UI_SCREENSHOTS: '1' })).toBe(false);
    expect(shouldCaptureUiScreenshots({})).toBe(false);
  });
});
