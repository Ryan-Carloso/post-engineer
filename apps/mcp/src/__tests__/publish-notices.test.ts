import { describe, expect, it } from 'vitest';
import { failureSummary } from '../publish-notices.js';

describe('failureSummary', () => {
  it('quotes provider failures and skips account actions, blanks, and non-objects', () => {
    const text = failureSummary([
      null,
      'nope',
      { code: 'token_expired', notice: 'reconnect' },
      { code: 'upload_limit', notice: '' },
      { code: 'upload_limit', notice: 3 },
      { code: 'upload_limit', notice: 'YouTube hit an upload limit.' },
      { notice: 'Rumble did not publish.' },
    ]);
    expect(text).toBe(' YouTube hit an upload limit. Rumble did not publish.');
  });

  it('quotes a publish_unknown failure, which never reaches the account notices', () => {
    expect(
      failureSummary([{ code: 'publish_unknown', notice: 'YouTube may or may not have published.' }]),
    ).toBe(' YouTube may or may not have published.');
  });

  it('returns nothing when every failure was skipped', () => {
    expect(failureSummary([])).toBe('');
    expect(failureSummary([{ code: 'disconnected', notice: 'reconnect' }])).toBe('');
  });
});
