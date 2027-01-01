import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  rows: { data: [] as unknown[] | null, error: null as { message: string } | null },
  filters: [] as Array<[string, string, unknown]>,
  trackApiEvent: vi.fn(),
  warn: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/analytics', () => ({ trackApiEvent: h.trackApiEvent }));
vi.mock('@/lib/logger', () => ({ logger: { warn: h.warn, info: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: () => ({
    from: () => {
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => { h.filters.push(['eq', column, value]); return query; },
        in: (column: string, value: unknown) => { h.filters.push(['in', column, value]); return query; },
        lt: (column: string, value: unknown) => { h.filters.push(['lt', column, value]); return Promise.resolve(h.rows); },
      };
      return query;
    },
  }),
}));

import { SOCIAL_PROVIDERS } from '@/lib/providers/registry';
import { reportPublishedDespiteNeedsReconnect } from '@/lib/upload/needs-reconnect-publish';

const STARTED = new Date('2030-01-02T00:00:00.000Z');
const row = {
  provider_account_id: 'acct-1',
  account_metadata: { profileSyncFailedReason: 'unauthorized', handle: 'someone' },
  token_expires_at: null,
  updated_at: '2030-01-01T18:00:00.000Z',
};

beforeEach(() => {
  vi.clearAllMocks();
  h.rows = { data: [], error: null };
  h.filters.length = 0;
});

describe('reportPublishedDespiteNeedsReconnect', () => {
  it.each(SOCIAL_PROVIDERS)('sends one event for a flagged %s account that published', async (provider) => {
    h.rows = { data: [row], error: null };
    await reportPublishedDespiteNeedsReconnect('user-1', provider, ['acct-1', 'acct-2'], STARTED);
    expect(h.trackApiEvent).toHaveBeenCalledTimes(1);
    expect(h.trackApiEvent).toHaveBeenCalledWith('published_despite_needs_reconnect', {
      provider,
      account_id: 'acct-1',
      user_id: 'user-1',
      reason: 'unauthorized',
      flagged_hours_at_least: 6,
      expires_in_hours: null,
    });
  });

  it('asks only for flagged accounts of the owner whose flag is older than this publish', async () => {
    await reportPublishedDespiteNeedsReconnect('user-1', 'threads', ['acct-1'], STARTED);
    expect(h.filters).toEqual([
      ['eq', 'user_id', 'user-1'],
      ['eq', 'provider', 'threads'],
      ['eq', 'needs_reconnect', true],
      ['in', 'provider_account_id', ['acct-1']],
      ['lt', 'updated_at', STARTED.toISOString()],
    ]);
    expect(h.trackApiEvent).not.toHaveBeenCalled();
  });

  it('says how long the credential still has when it has an expiry, and no reason when none is stored', async () => {
    h.rows = { data: [{ ...row, account_metadata: null, token_expires_at: '2030-01-04T00:00:00.000Z' }], error: null };
    await reportPublishedDespiteNeedsReconnect('user-1', 'linkedin', ['acct-1'], STARTED);
    expect(h.trackApiEvent).toHaveBeenCalledWith(
      'published_despite_needs_reconnect',
      expect.objectContaining({ reason: null, expires_in_hours: 48 }),
    );
  });

  it('reads nothing when no account published', async () => {
    await reportPublishedDespiteNeedsReconnect('user-1', 'threads', [], STARTED);
    expect(h.filters).toEqual([]);
  });

  it('logs a failed lookup and never fails the publish', async () => {
    h.rows = { data: null, error: { message: 'db down' } };
    await expect(reportPublishedDespiteNeedsReconnect('user-1', 'threads', ['acct-1'], STARTED)).resolves.toBeUndefined();
    expect(h.warn).toHaveBeenCalledTimes(1);
    expect(h.trackApiEvent).not.toHaveBeenCalled();
  });
});
