import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ maybeSingle: vi.fn(), filters: [] as unknown[][] }));

vi.mock('@/lib/supabase/service', () => {
  const query = {
    select: () => query,
    eq: (...filter: unknown[]) => {
      db.filters.push(filter);
      return query;
    },
    maybeSingle: db.maybeSingle,
  };
  return { createSupabaseServiceClient: () => ({ from: () => query }) };
});
vi.mock('@/lib/social-accounts', () => ({ updateSocialAccountMetadata: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), error: vi.fn() } }));

import { clearEmailNotVerified, recordAccountBreakReason } from '@/lib/account-break-reason';
import { logger } from '@/lib/logger';
import { updateSocialAccountMetadata } from '@/lib/social-accounts';

const record = (error: unknown) => recordAccountBreakReason('user-1', 'youtube', 'UC1', error);

beforeEach(() => {
  vi.clearAllMocks();
  db.filters.length = 0;
  db.maybeSingle.mockResolvedValue({ data: { account_metadata: { picture: 'p.jpg' } }, error: null });
});

describe('recordAccountBreakReason', () => {
  it('stores the classified reason next to the existing metadata of the owner account', async () => {
    await record(new Error('Unauthorized'));
    expect(db.filters).toEqual([['user_id', 'user-1'], ['provider', 'youtube'], ['provider_account_id', 'UC1']]);
    expect(updateSocialAccountMetadata).toHaveBeenCalledWith(expect.anything(), 'user-1', 'youtube', 'UC1', {
      picture: 'p.jpg',
      profileSyncFailedReason: 'unauthorized',
    });
  });

  it('ignores an error that does not break the account', async () => {
    await record(new Error('socket hang up'));
    expect(db.maybeSingle).not.toHaveBeenCalled();
    expect(updateSocialAccountMetadata).not.toHaveBeenCalled();
  });

  it('does not write when the account is gone or already has the reason', async () => {
    db.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    await record(new Error('Unauthorized'));
    db.maybeSingle.mockResolvedValueOnce({ data: { account_metadata: { profileSyncFailedReason: 'unauthorized' } }, error: null });
    await record(new Error('Unauthorized'));
    expect(updateSocialAccountMetadata).not.toHaveBeenCalled();
  });

  it('logs a failed read and never throws', async () => {
    db.maybeSingle.mockResolvedValueOnce({ data: null, error: { message: 'db down' } });
    await expect(record(new Error('Unauthorized'))).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalledWith(
      '[ACCOUNT] Failed to record why the account broke',
      new Error('db down'),
      { user_id: 'user-1', provider: 'youtube', account_id: 'UC1' },
    );
    expect(updateSocialAccountMetadata).not.toHaveBeenCalled();
  });
});

describe('clearEmailNotVerified', () => {
  const clear = () => clearEmailNotVerified('user-1', 'did:plc:abc');

  it('takes the notice off and keeps the rest of the metadata', async () => {
    db.maybeSingle.mockResolvedValueOnce({
      data: { account_metadata: { avatar: 'a.jpg', profileSyncFailedReason: 'email_not_verified' } },
      error: null,
    });
    await clear();
    expect(db.filters).toEqual([['user_id', 'user-1'], ['provider', 'bluesky'], ['provider_account_id', 'did:plc:abc']]);
    expect(updateSocialAccountMetadata).toHaveBeenCalledWith(expect.anything(), 'user-1', 'bluesky', 'did:plc:abc', { avatar: 'a.jpg' });
  });

  it.each([
    ['another reason', { profileSyncFailedReason: 'unauthorized' }],
    ['no reason', {}],
    ['no metadata', null],
  ])('writes nothing with %s', async (_label, metadata) => {
    db.maybeSingle.mockResolvedValueOnce({ data: { account_metadata: metadata }, error: null });
    await clear();
    expect(updateSocialAccountMetadata).not.toHaveBeenCalled();
  });

  it('logs a failure and never throws', async () => {
    db.maybeSingle.mockResolvedValueOnce({ data: null, error: { message: 'db down' } });
    await expect(clear()).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalledWith(
      '[ACCOUNT] Failed to clear the unverified email notice',
      new Error('db down'),
      { user_id: 'user-1', provider: 'bluesky', account_id: 'did:plc:abc' },
    );
  });
});
