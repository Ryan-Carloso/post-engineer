import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { logger } from '@/lib/logger';
import { markVideoScriptUsed } from '../mark-used';

function fakeSupabase(result: { error: unknown }) {
  const eq = vi.fn();
  const builder: Record<string, unknown> = {};
  builder.eq = eq.mockImplementation(() => builder);
  builder.then = (resolve: (value: unknown) => void) => resolve(result);
  const update = vi.fn(() => builder);
  const from = vi.fn(() => ({ update }));
  return { supabase: { from } as unknown as SupabaseClient, from, update, eq };
}

describe('markVideoScriptUsed', () => {
  it('moves an in-production script of the owner to used', async () => {
    const { supabase, from, update, eq } = fakeSupabase({ error: null });

    await markVideoScriptUsed(supabase, 'user-1', 'script-1', 'publisher');

    expect(from).toHaveBeenCalledWith('video_scripts');
    expect(update).toHaveBeenCalledWith({ status: 'used' });
    expect(eq.mock.calls).toEqual([
      ['id', 'script-1'],
      ['user_id', 'user-1'],
      ['status', 'in_production'],
    ]);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('logs and resolves when the update fails, so the published post is not reported as failed', async () => {
    const { supabase } = fakeSupabase({ error: { message: 'db down' } });

    await expect(markVideoScriptUsed(supabase, 'user-1', 'script-1', 'publisher')).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledWith('[publisher] script could not be marked used', { message: 'db down' }, {
      user_id: 'user-1',
      scriptId: 'script-1',
    });
  });
});
