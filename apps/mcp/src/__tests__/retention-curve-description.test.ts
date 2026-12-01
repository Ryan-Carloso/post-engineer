import { describe, expect, it } from 'vitest';

import { RETENTION_CURVE_DESCRIPTION } from '../retention-curve-description.js';
import {
  RETENTION_DROP_MIN_FRACTION,
  RETENTION_ENDING_START_RATIO,
  RETENTION_OPENING_END_RATIO,
} from '../contracts/retention-drop.js';

describe('retention_curve description', () => {
  it('names the drop field and interpolates the shared threshold and phase boundaries', () => {
    expect(RETENTION_CURVE_DESCRIPTION).toContain('drop');
    expect(RETENTION_CURVE_DESCRIPTION).toContain(`at least ${Math.round(RETENTION_DROP_MIN_FRACTION * 100)}% of the starting audience`);
    expect(RETENTION_CURVE_DESCRIPTION).toContain(`first ${Math.round(RETENTION_OPENING_END_RATIO * 100)}% of the video`);
    expect(RETENTION_CURVE_DESCRIPTION).toContain(`last ${Math.round((1 - RETENTION_ENDING_START_RATIO) * 100)}%`);
    expect(RETENTION_CURVE_DESCRIPTION).not.toMatch(/\d\.\d{3,}/);
  });
});
