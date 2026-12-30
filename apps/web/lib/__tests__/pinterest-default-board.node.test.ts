import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));

import { AccountNotFoundError, ValidationError } from '@/lib/errors';
import { requirePinterestBoard, savePinterestDefaultBoard } from '@/lib/pinterest-default-board';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

const calls: unknown[][] = [];

function client(result: { data: unknown; error: { message: string } | null }): SupabaseClient {
  const builder: Record<string, unknown> = {
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve),
  };
  for (const method of ['from', 'select', 'update', 'eq', 'in']) {
    builder[method] = (...args: unknown[]) => {
      calls.push([method, ...args]);
      return builder;
    };
  }
  return { from: builder.from } as unknown as SupabaseClient;
}

const saved = (boardId: string | null) => client({ data: [{ provider_account_id: 'pin1', pinterest_board_id: boardId }], error: null });

beforeEach(() => {
  calls.length = 0;
});

describe('requirePinterestBoard', () => {
  it('prefers the board named by the caller', async () => {
    await expect(requirePinterestBoard(saved('b1'), 'u1', ['pin1'], ' b9 ', 'boardId')).resolves.toBe('b9');
    expect(calls).toEqual([]);
  });

  it('falls back to the default board of the only account, read as its owner', async () => {
    await expect(requirePinterestBoard(saved('b1'), 'u1', ['pin1'], null, 'boardId')).resolves.toBe('b1');
    expect(calls).toContainEqual(['eq', 'user_id', 'u1']);
  });

  it.each([
    ['the account has no default board', ['pin1']],
    ['the post goes to several accounts', ['pin1', 'pin2']],
  ])('asks for a board when %s', async (_name, accountIds) => {
    const error = await requirePinterestBoard(saved(null), 'u1', accountIds, null, 'boardId').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ValidationError);
    expect(error).toMatchObject({ field: 'boardId' });
  });
});

describe('savePinterestDefaultBoard', () => {
  it('writes the board only on the account of the user', async () => {
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client({ data: [{ id: 'r1' }], error: null }) as never);
    await savePinterestDefaultBoard('u1', 'pin1', { id: 'b1', name: 'Receitas' });
    expect(calls).toContainEqual(['update', expect.objectContaining({ pinterest_board_id: 'b1', pinterest_board_name: 'Receitas' })]);
    expect(calls).toContainEqual(['eq', 'user_id', 'u1']);
    expect(calls).toContainEqual(['eq', 'provider', 'pinterest']);
    expect(calls).toContainEqual(['eq', 'provider_account_id', 'pin1']);
  });

  it('fails when the account is not there or the write fails', async () => {
    const board = { id: 'b1', name: 'Receitas' };
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client({ data: [], error: null }) as never);
    await expect(savePinterestDefaultBoard('u1', 'pin1', board)).rejects.toBeInstanceOf(AccountNotFoundError);
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client({ data: null, error: { message: 'boom' } }) as never);
    await expect(savePinterestDefaultBoard('u1', 'pin1', board)).rejects.toThrow('boom');
  });
});
