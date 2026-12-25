import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  syncTokenAlarm: vi.fn(async () => 'scheduled'),
  cancelTokenAlarm: vi.fn(async () => 'none'),
  serviceFrom: vi.fn(),
}));

vi.mock('@/lib/dispatch/token-alarm', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/dispatch/token-alarm')>()),
  syncTokenAlarm: h.syncTokenAlarm,
  cancelTokenAlarm: h.cancelTokenAlarm,
}));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: () => ({ from: h.serviceFrom }) }));
vi.mock('@/lib/token-crypto', () => ({ encryptTokens: () => 'enc', decryptTokens: () => ({}) }));

import { deleteSocialAccount, upsertSocialAccount } from '@/lib/social-accounts';

function savedRow(provider: string) {
  return {
    id: 'row-1',
    user_id: 'u1',
    provider,
    provider_account_id: 'acc-1',
    account_name: null,
    account_metadata: {},
    token_expires_at: '2030-03-01T00:00:00.000Z',
    created_at: 't',
    updated_at: 't',
    last_used_at: null,
    needs_reconnect: false,
  };
}

function upsertChain(provider: string) {
  return { upsert: () => ({ select: () => ({ single: async () => ({ data: savedRow(provider), error: null }) }) }) };
}

function ownedChain() {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: { id: 'row-1' }, error: null }),
    delete: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }),
  };
  return chain;
}

beforeEach(() => vi.clearAllMocks());

describe('token refresh alarm on connect and disconnect', () => {
  it('arms the alarm when an Instagram, Threads or Tumblr account is connected', async () => {
    for (const provider of ['instagram', 'threads', 'tumblr'] as const) {
      h.serviceFrom.mockReturnValueOnce(upsertChain(provider));
      await upsertSocialAccount({} as never, {
        userId: 'u1',
        provider,
        providerAccountId: 'acc-1',
        tokens: { access_token: 'tok' },
        tokenExpiresAt: new Date('2030-03-01T00:00:00.000Z'),
      });
    }
    expect(h.syncTokenAlarm).toHaveBeenCalledTimes(3);
    expect(h.syncTokenAlarm).toHaveBeenNthCalledWith(1, 'row-1', '2030-03-01T00:00:00.000Z', 'instagram');
    expect(h.syncTokenAlarm).toHaveBeenNthCalledWith(2, 'row-1', '2030-03-01T00:00:00.000Z', 'threads');
    expect(h.syncTokenAlarm).toHaveBeenNthCalledWith(3, 'row-1', '2030-03-01T00:00:00.000Z', 'tumblr');
  });

  it('arms the alarm when a Blogger account is connected with its refresh window', async () => {
    h.serviceFrom.mockReturnValueOnce(upsertChain('blogger'));
    await upsertSocialAccount({} as never, {
      userId: 'u1',
      provider: 'blogger',
      providerAccountId: 'blog-1',
      tokens: { access_token: 'tok', refresh_token: 'refresh', expiry_date: 1893456000000 },
      tokenExpiresAt: new Date('2030-03-01T00:00:00.000Z'),
    });
    expect(h.syncTokenAlarm).toHaveBeenCalledWith('row-1', '2030-03-01T00:00:00.000Z', 'blogger');
  });

  it('cancels the alarm when a Blogger account is disconnected', async () => {
    h.serviceFrom.mockImplementation(() => ownedChain());
    await deleteSocialAccount({ from: () => ownedChain() } as never, 'u1', 'blogger', 'blog-1');
    expect(h.cancelTokenAlarm).toHaveBeenCalledWith('row-1');
  });

  it('arms nothing for a provider whose token is not refreshed', async () => {
    h.serviceFrom.mockReturnValueOnce(upsertChain('linkedin'));
    await upsertSocialAccount({} as never, {
      userId: 'u1',
      provider: 'linkedin',
      providerAccountId: 'acc-1',
      tokens: { access_token: 'tok' },
    });
    expect(h.syncTokenAlarm).not.toHaveBeenCalled();
  });

  it('cancels the alarm when a refreshable account is disconnected', async () => {
    const supabase = { from: () => ownedChain() } as never;
    h.serviceFrom.mockImplementation(() => ownedChain());
    await deleteSocialAccount(supabase, 'u1', 'threads', 'acc-1');
    expect(h.cancelTokenAlarm).toHaveBeenCalledWith('row-1');
    await deleteSocialAccount(supabase, 'u1', 'linkedin', 'acc-1');
    expect(h.cancelTokenAlarm).toHaveBeenCalledTimes(1);
  });
});
