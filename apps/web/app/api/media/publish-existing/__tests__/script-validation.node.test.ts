import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), generateLogId: () => 'log-1' } }));

import { validatePublishScript } from '../script-validation';

const SCRIPT_ID = '11111111-2222-4333-8444-555555555555';

function fakeSupabase(row: unknown, error: unknown = null) {
  const maybeSingle = vi.fn(async () => ({ data: row, error }));
  const eq = vi.fn(() => ({ maybeSingle }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select }));
  return { supabase: { from } as unknown as SupabaseClient, from };
}

async function statusOf(response: Response | null): Promise<number | null> {
  return response === null ? null : response.status;
}

describe('validatePublishScript', () => {
  it('accepts an in_production script of the same persona and owner', async () => {
    const { supabase } = fakeSupabase({ id: SCRIPT_ID, user_id: 'user-1', persona_id: 'persona-1', status: 'in_production' });
    await expect(validatePublishScript(supabase, 'user-1', SCRIPT_ID, 'persona-1', 'route')).resolves.toBeNull();
  });

  it('answers 404 for an unknown script', async () => {
    const { supabase } = fakeSupabase(null);
    const response = await validatePublishScript(supabase, 'user-1', SCRIPT_ID, 'persona-1', 'route');
    expect(await statusOf(response)).toBe(404);
    expect(await response?.json()).toMatchObject({ code: 'SCRIPT_NOT_FOUND', field: 'scriptId' });
  });

  it('answers 404 for a script owned by another user', async () => {
    const { supabase } = fakeSupabase({ id: SCRIPT_ID, user_id: 'someone-else', persona_id: 'persona-1', status: 'in_production' });
    const response = await validatePublishScript(supabase, 'user-1', SCRIPT_ID, 'persona-1', 'route');
    expect(await statusOf(response)).toBe(404);
  });

  it('answers 400 when the script belongs to another persona', async () => {
    const { supabase } = fakeSupabase({ id: SCRIPT_ID, user_id: 'user-1', persona_id: 'persona-2', status: 'in_production' });
    const response = await validatePublishScript(supabase, 'user-1', SCRIPT_ID, 'persona-1', 'route');
    expect(await statusOf(response)).toBe(400);
    const noPersona = await validatePublishScript(supabase, 'user-1', SCRIPT_ID, null, 'route');
    expect(await statusOf(noPersona)).toBe(400);
  });

  it('answers 409 when the script is not in_production', async () => {
    const { supabase } = fakeSupabase({ id: SCRIPT_ID, user_id: 'user-1', persona_id: 'persona-1', status: 'approved' });
    const response = await validatePublishScript(supabase, 'user-1', SCRIPT_ID, 'persona-1', 'route');
    expect(await statusOf(response)).toBe(409);
    expect(await response?.json()).toMatchObject({ code: 'SCRIPT_STATE_CONFLICT' });
  });

  it('answers 500 when the lookup fails', async () => {
    const { supabase } = fakeSupabase(null, { message: 'db down' });
    const response = await validatePublishScript(supabase, 'user-1', SCRIPT_ID, 'persona-1', 'route');
    expect(await statusOf(response)).toBe(500);
  });
});
