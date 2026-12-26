import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import { selectPosts } from '../posts-by-persona';

const PERSONA = '11111111-2222-4333-8444-555555555555';

function fakeSupabase() {
  const calls: { method: string; args: unknown[] }[] = [];
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'in', 'is', 'or']) {
    builder[method] = vi.fn((...args: unknown[]) => {
      calls.push({ method, args });
      return builder;
    });
  }
  const supabase = { from: vi.fn(() => builder) } as unknown as SupabaseClient;
  return { supabase, calls };
}

describe('selectPosts persona scope filter', () => {
  it('rejects a persona id carrying PostgREST filter syntax before interpolating it into or()', () => {
    const { supabase } = fakeSupabase();
    const crafted = `${PERSONA}),persona_id.not.is.null,persona_id.eq.(`;
    expect(() =>
      selectPosts(supabase, { personaIds: [crafted], withUnassigned: true }, 'id'),
    ).toThrow('invalid persona scope');
  });

  it('builds the unassigned or() filter from valid uuid persona ids', () => {
    const { supabase, calls } = fakeSupabase();
    selectPosts(supabase, { personaIds: [PERSONA], withUnassigned: true }, 'id');
    expect(calls).toContainEqual({
      method: 'or',
      args: [`persona_id.is.null,persona_id.in.(${PERSONA})`],
    });
  });

  it('uses the parameterized in() filter when unassigned posts are out of scope', () => {
    const { supabase, calls } = fakeSupabase();
    selectPosts(supabase, { personaIds: [PERSONA], withUnassigned: false }, 'id');
    expect(calls).toContainEqual({ method: 'in', args: ['persona_id', [PERSONA]] });
    expect(calls.some((call) => call.method === 'or')).toBe(false);
  });
});
