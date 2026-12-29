import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const mockResetPasswordForEmail = vi.fn();
const mockApplyRateLimit = vi.hoisted(() => vi.fn());

vi.mock('@/lib/rate-limit', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/lib/rate-limit')>();
  return { ...mod, applyRateLimit: mockApplyRateLimit };
});

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(async () => ({
    auth: { resetPasswordForEmail: mockResetPasswordForEmail },
  })),
}));

vi.mock('@/lib/api-error-reporting', () => ({
  withApiErrorReporting: (_route: string, handler: unknown) => handler,
  resolveReportingUserId: vi.fn(),
  markApiErrorReported: vi.fn(),
  attachApiErrorProperties: vi.fn(),
}));

vi.mock('@/lib/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(() => 'error-id'),
    debug: vi.fn(),
    generateLogId: vi.fn(() => 'test-log-id'),
  },
}));

import { POST } from '../route';
import { RATE_LIMITS } from '@/lib/rate-limit';

function makeRequest(body: unknown): NextRequest {
  return new NextRequest('https://post-engineer.com/api/auth/reset-password', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  });
}

describe('POST /api/auth/reset-password', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApplyRateLimit.mockResolvedValue(null);
    mockResetPasswordForEmail.mockResolvedValue({ error: null });
  });

  it('sends a reset email through Supabase with the recovery callback', async () => {
    const response = await POST(makeRequest({ email: 'ada@example.com' }));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ success: true });
    expect(mockResetPasswordForEmail).toHaveBeenCalledTimes(1);
    const [email, options] = mockResetPasswordForEmail.mock.calls[0] as [string, { redirectTo: string }];
    expect(email).toBe('ada@example.com');
    expect(options.redirectTo).toBe(
      'https://post-engineer.com/auth/callback?next=%2Freset-password',
    );
  });

  it('uses its own password-reset rate-limit profile', async () => {
    await POST(makeRequest({ email: 'ada@example.com' }));
    expect(mockApplyRateLimit).toHaveBeenCalledTimes(1);
    const profile = mockApplyRateLimit.mock.calls[0]?.[1] as { name: string };
    expect(profile.name).toBe(RATE_LIMITS.passwordReset.name);
    expect(profile.name).toBe('password-reset');
  });

  it('answers 429 and sends nothing once the rate limit answers', async () => {
    mockApplyRateLimit.mockResolvedValue(
      NextResponse.json({ success: false, errorType: 'RATE_LIMITED' }, { status: 429 }),
    );
    const response = await POST(makeRequest({ email: 'ada@example.com' }));
    expect(response.status).toBe(429);
    expect(mockResetPasswordForEmail).not.toHaveBeenCalled();
  });

  it('rejects an invalid email before calling Supabase', async () => {
    const response = await POST(makeRequest({ email: 'not-an-email' }));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ success: false, field: 'email' });
    expect(mockResetPasswordForEmail).not.toHaveBeenCalled();
  });

  it('rejects a body with extra fields before calling Supabase', async () => {
    const response = await POST(makeRequest({ email: 'ada@example.com', password: 'x' }));
    expect(response.status).toBe(400);
    expect(mockResetPasswordForEmail).not.toHaveBeenCalled();
  });

  it('rejects a malformed JSON body before calling Supabase', async () => {
    const response = await POST(makeRequest('{nope'));
    expect(response.status).toBe(400);
    expect(mockResetPasswordForEmail).not.toHaveBeenCalled();
  });

  it('answers a fixed 500 without the upstream text or the email when Supabase fails', async () => {
    mockResetPasswordForEmail.mockResolvedValue({
      error: new Error('smtp exploded for ada@example.com'),
    });
    const response = await POST(makeRequest({ email: 'ada@example.com' }));
    expect(response.status).toBe(500);
    const text = await response.text();
    expect(text).not.toContain('ada@example.com');
    expect(text).not.toContain('smtp exploded');
  });
});
