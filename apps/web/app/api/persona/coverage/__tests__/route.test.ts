import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn(() => ({ marker: 'service' })) }));
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn(async () => ({ marker: 'server' })) }));
vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession: vi.fn() }));
vi.mock('@/lib/rate-limit', () => ({
  applyRateLimit: vi.fn(async () => null),
  RATE_LIMITS: { personaCoverage: { name: 'persona-coverage', limit: 60, windowMs: 60_000 } },
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/persona-coverage', () => ({ getPersonaCoverage: vi.fn() }));

import { GET } from '../route';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit } from '@/lib/rate-limit';
import { getPersonaCoverage } from '@/lib/persona-coverage';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { createSupabaseServerClient } from '@/lib/supabase/server';

const PERSONA = '11111111-2222-4333-8444-555555555555';

const COVERAGE = {
  boundProviders: ['youtube', 'blogger'],
  recentProviders: ['youtube'],
  pinterestHasBoard: false,
  gaps: [{ provider: 'blogger', reason: null }],
};

function get(query = ''): Promise<Response> {
  return GET(new Request(`http://localhost:3434/api/persona/coverage${query}`));
}

function session(auth: Record<string, unknown>): void {
  vi.mocked(requireSupabaseSession).mockResolvedValue({ auth, error: null } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(applyRateLimit).mockResolvedValue(null as never);
  session({ userId: 'user-1', accessToken: 't' });
  vi.mocked(getPersonaCoverage).mockResolvedValue(COVERAGE as never);
});

describe('GET /api/persona/coverage', () => {
  it('returns the coverage for the persona with the server client', async () => {
    const response = await get(`?personaId=${PERSONA}`);
    expect(response.status).toBe(200);
    expect(applyRateLimit).toHaveBeenCalledWith(
      expect.anything(),
      { name: 'persona-coverage', limit: 60, windowMs: 60_000 },
      'user-1',
    );
    const body = await response.json();
    expect(body).toEqual({ success: true, ...COVERAGE });
    expect(getPersonaCoverage).toHaveBeenCalledWith({ marker: 'server' }, 'user-1', PERSONA, expect.any(Date), null);
    expect(createSupabaseServiceClient).not.toHaveBeenCalled();
    expect(createSupabaseServerClient).toHaveBeenCalled();
  });

  it('passes the time of the post to look for sibling posts', async () => {
    await get(`?personaId=${PERSONA}&at=2026-12-28T18:00:00.000Z`);
    expect(getPersonaCoverage).toHaveBeenCalledWith(
      { marker: 'server' }, 'user-1', PERSONA, expect.any(Date), new Date('2026-12-28T18:00:00.000Z'),
    );
  });

  it('rejects a malformed post time', async () => {
    const response = await get(`?personaId=${PERSONA}&at=yesterday`);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ field: 'at' });
    expect(getPersonaCoverage).not.toHaveBeenCalled();
  });

  it('uses the service client for api-key callers', async () => {
    session({ userId: 'user-1', accessToken: 't', isApiKey: true });
    const response = await get(`?personaId=${PERSONA}`);
    expect(response.status).toBe(200);
    expect(getPersonaCoverage).toHaveBeenCalledWith({ marker: 'service' }, 'user-1', PERSONA, expect.any(Date), null);
  });

  it('answers 401 without a session and reads nothing', async () => {
    const { NextResponse } = await import('next/server');
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: null,
      error: NextResponse.json({ success: false }, { status: 401 }),
    } as never);
    const response = await get(`?personaId=${PERSONA}`);
    expect(response.status).toBe(401);
    expect(getPersonaCoverage).not.toHaveBeenCalled();
  });

  it('answers 400 for a missing personaId and reads nothing', async () => {
    const response = await get('');
    expect(response.status).toBe(400);
    expect(getPersonaCoverage).not.toHaveBeenCalled();
  });

  it('answers 429 when the rate limit trips and reads nothing', async () => {
    const { NextResponse } = await import('next/server');
    vi.mocked(applyRateLimit).mockResolvedValue(
      NextResponse.json({ success: false }, { status: 429 }) as never,
    );
    const response = await get(`?personaId=${PERSONA}`);
    expect(response.status).toBe(429);
    expect(getPersonaCoverage).not.toHaveBeenCalled();
  });

  it('answers 404 when the persona does not exist', async () => {
    const error = new Error('Persona not found.');
    (error as { code?: string }).code = 'PERSONA_NOT_FOUND';
    vi.mocked(getPersonaCoverage).mockRejectedValue(error);
    const response = await get(`?personaId=${PERSONA}`);
    expect(response.status).toBe(404);
  });

  it('answers 500 when the coverage read fails', async () => {
    vi.mocked(getPersonaCoverage).mockRejectedValue(new Error('db down'));
    const response = await get(`?personaId=${PERSONA}`);
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.success).toBe(false);
  });
});
