import { describe, expect, it } from 'vitest';
import { computeAccessStatus } from '../access-status';

const NOW = new Date('2026-11-26T12:00:00.000Z');

describe('computeAccessStatus', () => {
  it('keeps an admitted account active at day 8, 15 and 30', () => {
    for (const days of [8, 15, 30]) {
      const status = computeAccessStatus(
        { accessUntil: '2099-01-01T00:00:00.000Z' },
        new Date(NOW.getTime() + days * 24 * 60 * 60 * 1000),
      );
      expect(status).toEqual({ endsAt: '2099-01-01T00:00:00.000Z', active: true });
    }
  });

  it('becomes inactive at the exact end instant', () => {
    expect(computeAccessStatus({ accessUntil: '2026-11-26T12:00:00.000Z' }, NOW).active).toBe(false);
    expect(computeAccessStatus({ accessUntil: '2026-11-26T12:00:00.001Z' }, NOW).active).toBe(true);
  });

  it('throws on an invalid access_until', () => {
    expect(() => computeAccessStatus({ accessUntil: 'nope' }, NOW)).toThrow(
      'access_until is not a valid timestamp: nope',
    );
  });
});
