import { describe, expect, it } from 'vitest';
import { failureSummary } from '../publish-notices.js';

describe('failureSummary', () => {
  it('quotes provider failures and skips account actions, blanks, and non-objects', () => {
    const text = failureSummary([
      null,
      'nope',
      { code: 'token_expired', requiresUser: true, notice: 'reconnect' },
      { code: 'upload_limit', notice: '' },
      { code: 'upload_limit', notice: 3 },
      { code: 'upload_limit', notice: 'YouTube hit an upload limit.' },
      { notice: 'Provider did not publish.' },
    ]);
    expect(text).toBe(' YouTube hit an upload limit. [code=upload_limit] Provider did not publish.');
  });

  it('skips a publish_unknown failure that already reached the account notices', () => {
    expect(
      failureSummary([{ code: 'publish_unknown', requiresUser: true, notice: 'YouTube may or may not have published.' }]),
    ).toBe('');
  });

  it('quotes a publish_unknown failure that never reached the account notices', () => {
    expect(
      failureSummary([{ code: 'publish_unknown', requiresUser: false, notice: 'YouTube may or may not have published.' }]),
    ).toBe(' YouTube may or may not have published. [code=publish_unknown]');
  });

  it('quotes a parked RC quota failure with its code', () => {
    expect(
      failureSummary([
        {
          code: 'rc_quota',
          requiresUser: false,
          notice: '3Speak did not publish because the Hive account does not have enough RC mana right now.',
        },
      ]),
    ).toBe(' 3Speak did not publish because the Hive account does not have enough RC mana right now. [code=rc_quota]');
  });

  it('returns nothing when every failure was skipped', () => {
    expect(failureSummary([])).toBe('');
    expect(failureSummary([{ code: 'disconnected', requiresUser: true, notice: 'reconnect' }])).toBe('');
  });
});
