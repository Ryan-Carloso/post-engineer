import { describe, expect, it } from 'vitest';
import { isPasswordLoginEnabled } from '@/lib/password-login';

describe('isPasswordLoginEnabled', () => {
  it('is on only for the exact string true', () => {
    expect(isPasswordLoginEnabled('true')).toBe(true);
    expect(isPasswordLoginEnabled(undefined)).toBe(false);
    for (const value of ['TRUE', '1', 'yes', 'true ', '']) {
      expect(isPasswordLoginEnabled(value)).toBe(false);
    }
  });
});
