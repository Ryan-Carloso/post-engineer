import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { isSelfHosted } from '@/lib/self-hosted';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('isSelfHosted', () => {
  it('is on only for the exact string true', () => {
    expect(isSelfHosted('true')).toBe(true);
    expect(isSelfHosted(undefined)).toBe(false);
    for (const value of ['TRUE', '1', 'yes', 'true ', ' false', '']) {
      expect(isSelfHosted(value)).toBe(false);
    }
  });

  it('reads SELF_HOSTED from the environment when no value is passed', () => {
    vi.stubEnv('SELF_HOSTED', 'true');
    expect(isSelfHosted()).toBe(true);
    vi.stubEnv('SELF_HOSTED', 'false');
    expect(isSelfHosted()).toBe(false);
  });
});
