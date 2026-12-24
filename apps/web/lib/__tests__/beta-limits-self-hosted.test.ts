import { afterEach, describe, expect, it, vi } from 'vitest';
import { betaMonthlyPostLimit } from '@/lib/beta-limits';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('betaMonthlyPostLimit', () => {
  it('stays at 1000 when SELF_HOSTED is on so client copy does not read the env', () => {
    vi.stubEnv('SELF_HOSTED', 'true');
    expect(betaMonthlyPostLimit()).toBe(1000);
  });
});
