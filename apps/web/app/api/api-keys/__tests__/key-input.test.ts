import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() } }));

import { parsePersonaScope, rejectUnownedPersonas } from '../key-input';
import { logger } from '@/lib/logger';

const OWNED = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

function supabaseReturning(result: { data: Array<{ id: string }> | null; error: Error | null }): SupabaseClient {
  const chain = {
    select: () => chain,
    eq: () => chain,
    in: () => Promise.resolve(result),
  };
  return { from: () => chain } as unknown as SupabaseClient;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('parsePersonaScope', () => {
  it('requires the field and accepts an explicit null', () => {
    expect(parsePersonaScope(undefined)).toEqual({
      ok: false,
      error: 'personaIds is required; send null to reach every persona.',
    });
    expect(parsePersonaScope(null)).toEqual({ ok: true, value: null });
  });

  it('rejects non-array values', () => {
    expect(parsePersonaScope('persona')).toEqual({ ok: false, error: 'personaIds must be an array of persona IDs.' });
    expect(parsePersonaScope(42)).toEqual({ ok: false, error: 'personaIds must be an array of persona IDs.' });
  });

  it('rejects empty selections, invalid ids, duplicates and non-strings', () => {
    expect(parsePersonaScope([])).toEqual({
      ok: false,
      error: 'Select at least one persona or leave the key unrestricted.',
    });
    expect(parsePersonaScope([OWNED, 'bad']).ok).toBe(false);
    expect(parsePersonaScope([OWNED, OWNED]).ok).toBe(false);
    expect(parsePersonaScope([OWNED, 42]).ok).toBe(false);
  });

  it('accepts distinct valid ids, uppercase included', () => {
    expect(parsePersonaScope([OWNED, OTHER.toUpperCase()])).toEqual({ ok: true, value: [OWNED, OTHER.toUpperCase()] });
  });
});

describe('rejectUnownedPersonas', () => {
  it('answers 500 with the internal code when the ownership read fails', async () => {
    const response = await rejectUnownedPersonas(
      supabaseReturning({ data: null, error: new Error('db down') }),
      'user-1',
      [OWNED],
      'PATCH /api/api-keys/[id]',
    );
    expect(response?.status).toBe(500);
    await expect(response?.json()).resolves.toMatchObject({
      success: false,
      error: 'Failed to verify personas.',
      code: 'INTERNAL_ERROR',
    });
    const reported = vi.mocked(logger.error).mock.calls.find(
      ([message]) => typeof message === 'string' && message.startsWith('[PATCH /api/api-keys/[id]] 500'),
    );
    expect(reported?.[2]).toMatchObject({ route: 'PATCH /api/api-keys/[id]' });
  });

  it('answers 400 naming the field when a persona belongs to someone else', async () => {
    const response = await rejectUnownedPersonas(
      supabaseReturning({ data: [{ id: OWNED }], error: null }),
      'user-1',
      [OWNED, OTHER],
      'POST /api/api-keys',
    );
    expect(response?.status).toBe(400);
    await expect(response?.json()).resolves.toMatchObject({
      success: false,
      error: 'personaIds must reference only your own personas.',
      field: 'personaIds',
    });
    expect(logger.warn).toHaveBeenCalledWith(
      '[POST /api/api-keys] 400 personaIds must reference only your own personas.',
      expect.objectContaining({ route: 'POST /api/api-keys' }),
    );
  });

  it('answers 400 when the ownership read returns no rows', async () => {
    const response = await rejectUnownedPersonas(supabaseReturning({ data: null, error: null }), 'user-1', [OWNED], 'POST /api/api-keys');
    expect(response?.status).toBe(400);
  });

  it('allows the request when every persona is owned', async () => {
    await expect(
      rejectUnownedPersonas(
        supabaseReturning({ data: [{ id: OWNED }, { id: OTHER }], error: null }),
        'user-1',
        [OWNED, OTHER],
        'POST /api/api-keys',
      ),
    ).resolves.toBeNull();
  });
});
