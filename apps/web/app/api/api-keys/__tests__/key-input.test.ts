import { describe, expect, it } from 'vitest';

import { isUuid, serializeKey } from '../key-input';

describe('isUuid', () => {
  it('accepts uuids, uppercase included, and rejects anything else', () => {
    expect(isUuid('11111111-1111-4111-8111-111111111111')).toBe(true);
    expect(isUuid('AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA')).toBe(true);
    expect(isUuid('not-a-uuid')).toBe(false);
    expect(isUuid('')).toBe(false);
  });
});

describe('serializeKey', () => {
  it('exposes no persona selection', () => {
    expect(
      serializeKey({
        id: 'key-1',
        name: 'Agent',
        key_prefix: 'pe_live_ab12...',
        created_at: '2026-12-01T12:00:00.000Z',
        last_used_at: null,
        revoked_at: null,
      }),
    ).toEqual({
      id: 'key-1',
      name: 'Agent',
      keyPrefix: 'pe_live_ab12...',
      createdAt: '2026-12-01T12:00:00.000Z',
      lastUsedAt: null,
      revokedAt: null,
    });
  });
});
