import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/request-auth', () => ({
  requireSupabaseSession: vi.fn(),
}));

vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(() => ({})),
}));

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(),
}));

import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { GET as listPersonas } from '../list/route';
import { POST as createPersona, PATCH as patchPersona, DELETE as deletePersona } from '../route';

const USER_ID = 'user-1';
const PERSONA_A = '11111111-1111-4111-8111-111111111111';
const PERSONA_B = '22222222-2222-4222-8222-222222222222';

function mockApiKeyAuth(): void {
  vi.mocked(requireSupabaseSession).mockResolvedValue({
    auth: { userId: USER_ID, accessToken: 'pe_live_key', isApiKey: true, keyId: 'key-1' },
    error: null,
  });
}

function mockPersonaLookup(row: { id: string; name: string; photo_path: string | null } | null): void {
  const updateChain = {
    eq: vi.fn().mockReturnThis(),
    then: (resolve: (value: { error: null }) => void) => resolve({ error: null }),
  };
  vi.mocked(createSupabaseServiceClient).mockReturnValue({
    from: vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue(
              row === null
                ? { data: null, error: { code: 'PGRST116' } }
                : { data: row, error: null },
            ),
          }),
        }),
      }),
      update: vi.fn().mockReturnValue(updateChain),
    }),
    storage: { from: vi.fn() },
  } as never);
}

describe('api key access to all of its user personas', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockApiKeyAuth();
  });

  it('validates a persona creation from an API key instead of refusing the key', async () => {
    const formData = new FormData();
    formData.set('name', 'New');
    const request = new Request('http://localhost:3434/api/persona', {
      method: 'POST',
      body: formData,
    });
    const response = await createPersona(request);
    expect(response.status).toBe(400);
    const data = await response.json();
    expect(data.error).toBe('Select at least one publishing account for this persona.');
  });

  it('updates any persona of the key owner', async () => {
    mockPersonaLookup({ id: PERSONA_B, name: 'Bea', photo_path: null });
    const formData = new FormData();
    formData.set('name', 'Renamed');
    const request = new Request(`http://localhost:3434/api/persona?personaId=${PERSONA_B}`, {
      method: 'PATCH',
      body: formData,
    });
    const response = await patchPersona(request);
    expect(response.status).toBe(200);
  });

  it('answers 404 for a persona of another user on update', async () => {
    mockPersonaLookup(null);
    const formData = new FormData();
    formData.set('name', 'Renamed');
    const request = new Request(`http://localhost:3434/api/persona?personaId=${PERSONA_B}`, {
      method: 'PATCH',
      body: formData,
    });
    const response = await patchPersona(request);
    expect(response.status).toBe(404);
  });

  it('answers 404 for a persona of another user on delete', async () => {
    mockPersonaLookup(null);
    const request = new Request(`http://localhost:3434/api/persona?personaId=${PERSONA_B}`, {
      method: 'DELETE',
    });
    const response = await deletePersona(request);
    expect(response.status).toBe(404);
  });

  it('lists every persona of the owner, including ones created after the key, with no id filter', async () => {
    const rows = [
      { id: PERSONA_B, name: 'Created later', photo_path: null, avatar_url: null, created_at: '2026-12-26T00:00:00.000Z', ai_label: false },
      { id: PERSONA_A, name: 'Ana', photo_path: null, avatar_url: null, created_at: '2026-01-01T00:00:00.000Z', ai_label: false },
    ];
    const order = vi.fn().mockResolvedValue({ data: rows, error: null });
    const inFilter = vi.fn().mockReturnValue({ order });
    const eqFilter = vi.fn().mockReturnValue({ order, in: inFilter });
    vi.mocked(createSupabaseServiceClient).mockReturnValue({
      from: vi.fn((table: string) => {
        if (table === 'persona_default_accounts') {
          return { select: vi.fn().mockReturnValue({ in: vi.fn().mockResolvedValue({ data: [], error: null }) }) };
        }
        return { select: vi.fn().mockReturnValue({ eq: eqFilter }) };
      }),
      storage: { from: vi.fn() },
    } as never);

    const request = new Request('http://localhost:3434/api/persona/list');
    const response = await listPersonas(request);
    expect(response.status).toBe(200);
    expect(eqFilter).toHaveBeenCalledWith('user_id', USER_ID);
    expect(inFilter).not.toHaveBeenCalled();
    const data = await response.json();
    expect(data.personas.map((persona: { id: string }) => persona.id)).toEqual([PERSONA_B, PERSONA_A]);
  });
});
