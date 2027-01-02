import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/request-auth', () => ({
  requireSupabaseSession: vi.fn(),
}));
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(async () => ({})),
}));
vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(() => ({})),
}));
vi.mock('@/lib/rate-limit', () => ({
  applyRateLimit: vi.fn(async () => null),
  RATE_LIMITS: { publishingAccounts: {} },
}));
vi.mock('@/lib/persona-publishing-accounts', () => ({
  getPersonaDefaultAccounts: vi.fn(),
  setPersonaDefaultAccounts: vi.fn(),
}));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn(), generateLogId: vi.fn(() => 'log-1') },
}));

import { PUT } from '../route';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { setPersonaDefaultAccounts } from '@/lib/persona-publishing-accounts';

const PERSONA_ID = '11111111-1111-4111-8111-111111111111';

function putRequest(body: unknown): Request {
  return new Request(`https://post-engineer.com/api/persona/publishing-accounts?personaId=${PERSONA_ID}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireSupabaseSession).mockResolvedValue({
    auth: { userId: 'user-1', accessToken: 'token' },
    error: null,
  } as never);
});

describe('PUT /api/persona/publishing-accounts', () => {
  it('writes with the service client and the id of the signed-in user', async () => {
    const service = { name: 'service' };
    vi.mocked(createSupabaseServiceClient).mockReturnValue(service as never);
    const accounts = { youtube: ['acc-1'] };

    expect((await PUT(putRequest({ accounts }))).status).toBe(200);

    expect(vi.mocked(setPersonaDefaultAccounts)).toHaveBeenCalledWith({
      supabase: service, userId: 'user-1', personaId: PERSONA_ID, accounts,
    });
  });

  it('answers 400 VALIDATION_FAILED when accounts is missing', async () => {
    const response = await PUT(putRequest({}));
    expect(response.status).toBe(400);
    const payload = (await response.json()) as Record<string, unknown>;
    expect(payload.code).toBe('VALIDATION_FAILED');
    expect(payload.field).toBe('accounts');
    expect(vi.mocked(setPersonaDefaultAccounts)).not.toHaveBeenCalled();
  });

  it('answers 400 when the body is not a JSON object', async () => {
    const response = await PUT(putRequest(['youtube']));
    expect(response.status).toBe(400);
    const payload = (await response.json()) as Record<string, unknown>;
    expect(payload.code).toBe('VALIDATION_FAILED');
    expect(vi.mocked(setPersonaDefaultAccounts)).not.toHaveBeenCalled();
  });

  it('answers 400 when a provider value is not an array', async () => {
    const response = await PUT(putRequest({ accounts: { youtube: 'acc-1' } }));
    expect(response.status).toBe(400);
    const payload = (await response.json()) as Record<string, unknown>;
    expect(payload.code).toBe('VALIDATION_FAILED');
    expect(payload.field).toBe('accounts');
    expect(String(payload.error)).toContain('Accounts for youtube must be an array of account ids.');
    expect(vi.mocked(setPersonaDefaultAccounts)).not.toHaveBeenCalled();
  });

  it('answers 400 when account ids are not strings', async () => {
    const response = await PUT(putRequest({ accounts: { youtube: [42] } }));
    expect(response.status).toBe(400);
    const payload = (await response.json()) as Record<string, unknown>;
    expect(payload.code).toBe('VALIDATION_FAILED');
    expect(vi.mocked(setPersonaDefaultAccounts)).not.toHaveBeenCalled();
  });

  it('accepts 200 accounts of one network and refuses 201', async () => {
    const ids = Array.from({ length: 201 }, (_, index) => `acc-${index}`);
    expect((await PUT(putRequest({ accounts: { youtube: ids.slice(1) } }))).status).toBe(200);
    vi.mocked(setPersonaDefaultAccounts).mockClear();
    const response = await PUT(putRequest({ accounts: { youtube: ids } }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: 'Accounts for youtube must have at most 200 account ids.', field: 'accounts' });
    expect(vi.mocked(setPersonaDefaultAccounts)).not.toHaveBeenCalled();
  });

  it('saves valid accounts and answers 200 with the defaults', async () => {
    vi.mocked(setPersonaDefaultAccounts).mockResolvedValue({ youtube: ['acc-1'] } as never);
    const response = await PUT(putRequest({ accounts: { youtube: ['acc-1'] } }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, defaults: { youtube: ['acc-1'] } });
    expect(vi.mocked(setPersonaDefaultAccounts)).toHaveBeenCalledWith(
      expect.objectContaining({ personaId: PERSONA_ID, userId: 'user-1', accounts: { youtube: ['acc-1'] } }),
    );
  });
});
