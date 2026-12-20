import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));
vi.mock('@/lib/posthog-server', () => ({
  getPostHogServer: vi.fn(() => ({ capture: vi.fn(), captureAs: vi.fn(), captureException: vi.fn(), captureExceptionAs: vi.fn() })),
}));

import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { refuseAgentBibleWriteOnRealPerson } from '../real-person-gate';

function personaRow(result: { data: unknown; error: { code: string } | null }): void {
  const builder = { select: () => builder, eq: () => builder, maybeSingle: async () => result };
  vi.mocked(createSupabaseServiceClient).mockReturnValue({ from: () => builder } as never);
}

const ROUTE = 'PUT /api/persona/bible';

beforeEach(() => vi.clearAllMocks());

describe('refuseAgentBibleWriteOnRealPerson', () => {
  it('lets the agent write the bible of a fictional persona', async () => {
    personaRow({ data: { is_real_person: false }, error: null });
    await expect(refuseAgentBibleWriteOnRealPerson('u', 'p', ROUTE)).resolves.toBeNull();
  });

  it('refuses the agent on a real-person persona and points to a proposal', async () => {
    personaRow({ data: { is_real_person: true }, error: null });
    const refused = await refuseAgentBibleWriteOnRealPerson('u', 'p', ROUTE);
    expect(refused?.status).toBe(403);
    const body: unknown = await refused?.json();
    expect(body).toMatchObject({ code: 'REAL_PERSON_OWNER_ONLY', error: expect.stringContaining('persona_bible_write (action: propose)') });
  });

  it('answers 404 for an unknown persona and 500 when the read fails', async () => {
    personaRow({ data: null, error: null });
    expect((await refuseAgentBibleWriteOnRealPerson('u', 'p', ROUTE))?.status).toBe(404);
    personaRow({ data: null, error: { code: '500' } });
    expect((await refuseAgentBibleWriteOnRealPerson('u', 'p', ROUTE))?.status).toBe(500);
  });
});
