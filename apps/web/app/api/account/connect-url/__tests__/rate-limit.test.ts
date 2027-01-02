import { describe, it, expect, vi, afterEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

vi.mock('@/lib/request-auth', () => ({
  requireSupabaseSession: vi.fn(),
}));

import { POST } from '../route';
import { requireSupabaseSession } from '@/lib/request-auth';
import { RATE_LIMITS } from '@/lib/rate-limit';

describe('POST /api/account/connect-url session check', () => {
  it('keeps the retry answer when the session could not be checked', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValueOnce({
      auth: null,
      error: NextResponse.json({ success: false }, { status: 503 }),
    });
    const response = await POST(
      new NextRequest('http://localhost:3434/api/account/connect-url', {
        method: 'POST',
        headers: { 'x-forwarded-for': '10.250.0.8' },
        body: '{}',
      }),
    );
    expect(response.status).toBe(503);
  });
});

describe('POST /api/account/connect-url rate limiting', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns 429 after the connectUrl profile limit is exhausted', async () => {
    vi.stubEnv('VERCEL', '1');
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: null,
      error: NextResponse.json({ success: false }, { status: 401 }),
    });
    const headers = {
      'Content-Type': 'application/json',
      'x-vercel-forwarded-for': '10.250.0.7',
    };
    const url = 'http://localhost:3434/api/account/connect-url';
    for (let i = 0; i < RATE_LIMITS.connectUrl.limit; i++) {
      const res = await POST(
        new NextRequest(url, { method: 'POST', headers, body: '{}' }),
      );
      expect(res.status).toBe(401);
    }
    const blocked = await POST(new NextRequest(url, { method: 'POST', headers, body: '{}' }));
    expect(blocked.status).toBe(429);
  });
});
