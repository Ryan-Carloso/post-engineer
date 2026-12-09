import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { pipelineCaller } from '@/lib/pipeline-caller';

const KEY_ID = 'key-1';
const PERSONA_ID = '11111111-1111-4111-8111-111111111111';

function supabaseWithRows(rows: unknown[] | null, error: unknown = null): SupabaseClient {
  return {
    from: vi.fn(() => ({
      select: () => ({
        eq: async () => ({ data: rows, error }),
      }),
    })),
  } as unknown as SupabaseClient;
}

describe('pipelineCaller', () => {
  it('gives a web session full access without reading the permissions table', async () => {
    const supabase = supabaseWithRows([]);
    const caller = await pipelineCaller(supabase, { userId: 'user-1' });
    expect(caller.ok).toBe(true);
    if (!caller.ok) return;
    expect(caller.value.grants).toBe('all');
    expect(caller.value.isApiKey).toBe(false);
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it('returns the stored grants for an API key with permission rows', async () => {
    const supabase = supabaseWithRows([
      { api_key_id: KEY_ID, persona_id: PERSONA_ID, scopes: ['scripts:create', 'approve'], requires_approval: true },
    ]);
    const caller = await pipelineCaller(supabase, {
      userId: 'user-1',
      isApiKey: true,
      keyId: KEY_ID,
      personaIds: [PERSONA_ID],
      approvalMode: 'yolo',
    });
    expect(caller.ok).toBe(true);
    if (!caller.ok) return;
    expect(caller.value.grants).toEqual([{ personaId: PERSONA_ID, scopes: ['scripts:create', 'approve'], requiresApproval: true }]);
    expect(caller.value.legacyScopes).toBeNull();
  });

  it('denies every scope when the key has no permission rows, even with legacy persona ids', async () => {
    const supabase = supabaseWithRows([]);
    const caller = await pipelineCaller(supabase, {
      userId: 'user-1',
      isApiKey: true,
      keyId: KEY_ID,
      personaIds: [PERSONA_ID],
      approvalMode: 'yolo',
    });
    expect(caller.ok).toBe(true);
    if (!caller.ok) return;
    expect(caller.value.grants).toEqual([]);
    expect(caller.value.legacyScopes).toBeNull();
  });

  it('denies every scope when the key has no permission rows and no persona ids', async () => {
    const supabase = supabaseWithRows([]);
    const caller = await pipelineCaller(supabase, {
      userId: 'user-1',
      isApiKey: true,
      keyId: KEY_ID,
      personaIds: null,
      approvalMode: 'yolo',
    });
    expect(caller.ok).toBe(true);
    if (!caller.ok) return;
    expect(caller.value.grants).toEqual([]);
    expect(caller.value.legacyScopes).toBeNull();
  });

  it('denies every scope when the key has no permission rows and an empty persona list', async () => {
    const supabase = supabaseWithRows([]);
    const caller = await pipelineCaller(supabase, {
      userId: 'user-1',
      isApiKey: true,
      keyId: KEY_ID,
      personaIds: [],
      approvalMode: 'yolo',
    });
    expect(caller.ok).toBe(true);
    if (!caller.ok) return;
    expect(caller.value.grants).toEqual([]);
  });

  it('rejects an API key call without a key id', async () => {
    const supabase = supabaseWithRows([]);
    const caller = await pipelineCaller(supabase, { userId: 'user-1', isApiKey: true });
    expect(caller).toEqual({ ok: false, failure: { status: 403, error: 'API key is required.' } });
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it('returns 500 when the permissions read fails', async () => {
    const supabase = supabaseWithRows(null, new Error('db down'));
    const caller = await pipelineCaller(supabase, { userId: 'user-1', isApiKey: true, keyId: KEY_ID });
    expect(caller).toEqual({ ok: false, failure: { status: 500, error: 'Failed to read API key permissions.' } });
  });
});
