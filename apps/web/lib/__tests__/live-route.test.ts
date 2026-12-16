import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: () => ({ from: vi.fn() }) }));
vi.mock('@/lib/live-tokens', () => ({ liveAccessToken: vi.fn(async () => 'provider-token') }));

import { liveCaller, liveOutcomeResponse, liveService, liveSessionId, readLiveBody } from '@/lib/live-route';
import { LiveService } from '@/lib/live-service';

const SESSION_ID = '22222222-2222-4222-8222-222222222222';
const PERSONA_ID = '11111111-2222-4333-8444-555555555555';

function post(body: string): Request {
  return new Request('https://post-engineer.test/api/live', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  });
}

describe('liveService and liveCaller', () => {
  it('builds the service on the service client', () => {
    expect(liveService()).toBeInstanceOf(LiveService);
  });

  it('maps an unscoped session to a null persona scope', () => {
    expect(liveCaller({ userId: 'user-1' } as never)).toEqual({ userId: 'user-1', scopedPersonaIds: null });
    expect(liveCaller({ userId: 'user-1', isApiKey: true, personaIds: null } as never)).toEqual({
      userId: 'user-1',
      scopedPersonaIds: null,
    });
  });

  it('maps a scoped key to its persona list, empty list included', () => {
    expect(liveCaller({ userId: 'user-1', isApiKey: true, personaIds: [PERSONA_ID] } as never)).toEqual({
      userId: 'user-1',
      scopedPersonaIds: [PERSONA_ID],
    });
    expect(liveCaller({ userId: 'user-1', isApiKey: true, personaIds: [] } as never)).toEqual({
      userId: 'user-1',
      scopedPersonaIds: [],
    });
  });
});

describe('liveOutcomeResponse', () => {
  it('returns the value with the given status on success', async () => {
    const response = liveOutcomeResponse('POST /api/live', { ok: true, value: { success: true } }, 201);
    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({ success: true });
    const defaulted = liveOutcomeResponse('GET /api/live', { ok: true, value: { success: true } });
    expect(defaulted.status).toBe(200);
  });

  it('returns the failure status, message and code', async () => {
    const response = liveOutcomeResponse('POST /api/live/pairing/exchange', {
      ok: false,
      status: 401,
      message: 'Pairing code is invalid or expired.',
      code: 'LIVE_PAIRING_INVALID',
    });
    expect(response.status).toBe(401);
    const body = (await response.json()) as Record<string, unknown>;
    expect(JSON.stringify(body)).toContain('LIVE_PAIRING_INVALID');
    expect(JSON.stringify(body)).toContain('Pairing code is invalid or expired.');
  });
});

describe('readLiveBody', () => {
  const schema = z.object({ title: z.string().min(1), destinations: z.array(z.object({ accountId: z.string() })) });

  it('parses a valid body', async () => {
    const parsed = await readLiveBody(post('{"title":"Live","destinations":[{"accountId":"a"}]}'), 'POST /api/live', schema);
    expect(parsed).toEqual({ title: 'Live', destinations: [{ accountId: 'a' }] });
  });

  it('rejects a body over the size limit before parsing', async () => {
    const parsed = await readLiveBody(post('x'.repeat(16_385)), 'POST /api/live', schema);
    expect(parsed).toBeInstanceOf(Response);
    if (!(parsed instanceof Response)) return;
    expect(parsed.status).toBe(400);
    expect(JSON.stringify(await parsed.json())).toContain('at most 16384 bytes');
  });

  it('rejects invalid JSON', async () => {
    const parsed = await readLiveBody(post('{nope'), 'POST /api/live', schema);
    expect(parsed).toBeInstanceOf(Response);
    if (!(parsed instanceof Response)) return;
    expect(parsed.status).toBe(400);
    expect(JSON.stringify(await parsed.json())).toContain('valid JSON');
  });

  it('names the failing field on a schema error', async () => {
    const parsed = await readLiveBody(post('{"title":"","destinations":[]}'), 'POST /api/live', schema);
    expect(parsed).toBeInstanceOf(Response);
    if (!(parsed instanceof Response)) return;
    expect(parsed.status).toBe(400);
    expect(JSON.stringify(await parsed.json())).toContain('title');
  });
});

describe('liveSessionId', () => {
  it('accepts a uuid and answers 404 for anything else', async () => {
    expect(liveSessionId(SESSION_ID, 'GET /api/live/[id]')).toBe(SESSION_ID);
    const refused = liveSessionId('nope', 'GET /api/live/[id]');
    expect(refused).toBeInstanceOf(Response);
    if (!(refused instanceof Response)) return;
    expect(refused.status).toBe(404);
    expect(JSON.stringify(await refused.json())).toContain('LIVE_SESSION_NOT_FOUND');
  });
});

describe('liveOutcomeResponse failure statuses', () => {
  it.each([401, 403, 404, 409, 500])('passes through status %i', (status) => {
    const response = liveOutcomeResponse('POST /api/live', {
      ok: false,
      status,
      message: 'Nope.',
      code: 'LIVE_SESSION_NOT_FOUND',
    });
    expect(response.status).toBe(status);
  });

  it('maps an unexpected failure status to 500', () => {
    const response = liveOutcomeResponse('POST /api/live', {
      ok: false,
      status: 418,
      message: 'Nope.',
      code: 'INTERNAL_ERROR',
    });
    expect(response.status).toBe(500);
  });
});
