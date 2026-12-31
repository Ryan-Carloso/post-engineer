import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

vi.mock('@/lib/api-error-reporting', () => ({
  withApiErrorReporting: (_route: string, handler: unknown) => handler,
  resolveReportingUserId: vi.fn(async () => null),
  markApiErrorReported: vi.fn(),
  attachApiErrorProperties: vi.fn(),
}));
vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), generateLogId: vi.fn(() => 'log-1') },
}));
vi.mock('@/lib/rate-limit', () => ({
  applyRateLimit: vi.fn(async () => null),
  RATE_LIMITS: { oauthPendingConfirm: { name: 'oauth-pending-confirm', limit: 60, windowMs: 60_000 } },
}));
vi.mock('@/lib/request-auth', () => ({
  requireWebSession: vi.fn(),
}));
vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(() => ({ __mock: 'service' })),
}));
vi.mock('@/lib/oauth/pending-confirmation', () => ({
  readPendingConfirmation: vi.fn(),
  claimPendingConfirmation: vi.fn(),
  restorePendingConfirmation: vi.fn(async () => undefined),
}));
vi.mock('@/lib/social-accounts', () => ({
  upsertSocialAccount: vi.fn(async () => ({ id: 'row-1' })),
  touchSocialAccount: vi.fn(async () => undefined),
}));
vi.mock('@/lib/metrics/reset-retention', () => ({
  resetYouTubeRetentionWindows: vi.fn(async () => undefined),
}));

import { GET, POST } from '@/app/api/account/connect/confirm/route';
import { requireWebSession } from '@/lib/request-auth';
import {
  readPendingConfirmation,
  claimPendingConfirmation,
  restorePendingConfirmation,
} from '@/lib/oauth/pending-confirmation';
import { upsertSocialAccount, touchSocialAccount } from '@/lib/social-accounts';
import { applyRateLimit } from '@/lib/rate-limit';
import { resetYouTubeRetentionWindows } from '@/lib/metrics/reset-retention';

const PENDING = {
  provider: 'instagram',
  accounts: [
    {
      providerAccountId: 'ig-1',
      accountName: 'alice',
      accountMetadata: { username: 'alice' },
      tokens: { access_token: 'secret-token', token_type: 'bearer' },
      tokenExpiresAt: new Date('2026-06-01T00:00:00.000Z'),
    },
  ],
};

function signedIn(userId = 'user-1'): void {
  vi.mocked(requireWebSession).mockResolvedValue({ auth: { userId, accessToken: 't' }, error: null } as never);
}

function signedOut(): void {
  vi.mocked(requireWebSession).mockResolvedValue({
    auth: null,
    error: NextResponse.json({ success: false, error: 'Authentication required.' }, { status: 401 }),
  } as never);
}

function getRequest(): NextRequest {
  return new NextRequest('http://localhost/api/account/connect/confirm?state=pending-1');
}

function postRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/account/connect/confirm', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(restorePendingConfirmation).mockResolvedValue(undefined);
  vi.mocked(upsertSocialAccount).mockResolvedValue({ id: 'row-1' } as never);
});

describe('GET /api/account/connect/confirm (#1453)', () => {
  it('requires a browser session', async () => {
    signedOut();
    const response = await GET(getRequest());
    expect(response.status).toBe(401);
    expect(readPendingConfirmation).not.toHaveBeenCalled();
  });

  it('shows the pending account by name without tokens', async () => {
    signedIn();
    vi.mocked(readPendingConfirmation).mockResolvedValue(PENDING as never);
    const response = await GET(getRequest());
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      success: true,
      provider: 'instagram',
      displayName: 'Instagram',
      accounts: [{ providerAccountId: 'ig-1', accountName: 'alice' }],
    });
    expect(JSON.stringify(body)).not.toContain('secret-token');
  });

  it('answers 429 without reading the pending row when rate limited', async () => {
    vi.mocked(applyRateLimit).mockResolvedValueOnce(
      NextResponse.json({ success: false, error: 'Too many requests.' }, { status: 429 }),
    );
    const response = await GET(getRequest());
    expect(response.status).toBe(429);
    expect(readPendingConfirmation).not.toHaveBeenCalled();
  });

  it('answers 400 naming the state field when the state param is missing', async () => {
    signedIn();
    const response = await GET(new NextRequest('http://localhost/api/account/connect/confirm'));
    expect(response.status).toBe(400);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.field).toBe('state');
    expect(readPendingConfirmation).not.toHaveBeenCalled();
  });

  it('answers 500 when the pending read fails', async () => {
    signedIn();
    vi.mocked(readPendingConfirmation).mockRejectedValueOnce(new Error('db down'));
    const response = await GET(getRequest());
    expect(response.status).toBe(500);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.code).toBe('INTERNAL_ERROR');
  });

  it('answers 410 when the pending confirmation is gone or not yours', async () => {
    signedIn();
    vi.mocked(readPendingConfirmation).mockResolvedValue(null);
    const response = await GET(getRequest());
    expect(response.status).toBe(410);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.code).toBe('OAUTH_CONFIRMATION_EXPIRED');
  });
});

describe('POST /api/account/connect/confirm (#1453)', () => {
  it('saves nothing on an invalid body', async () => {
    signedIn();
    const response = await POST(postRequest({ state: 'pending-1' }));
    expect(response.status).toBe(400);
    expect(claimPendingConfirmation).not.toHaveBeenCalled();
    expect(upsertSocialAccount).not.toHaveBeenCalled();
  });

  it('confirm saves every pending account under the session owner', async () => {
    signedIn();
    vi.mocked(claimPendingConfirmation).mockResolvedValue({ row: { state_hash: 'h' }, ...PENDING } as never);
    const response = await POST(postRequest({ state: 'pending-1', action: 'confirm' }));
    expect(response.status).toBe(200);
    expect(claimPendingConfirmation).toHaveBeenCalledWith(expect.anything(), 'pending-1', 'user-1');
    expect(upsertSocialAccount).toHaveBeenCalledTimes(1);
    expect(vi.mocked(upsertSocialAccount).mock.calls[0][1]).toMatchObject({
      userId: 'user-1',
      provider: 'instagram',
      providerAccountId: 'ig-1',
      accountName: 'alice',
      tokens: { access_token: 'secret-token' },
    });
    expect(vi.mocked(upsertSocialAccount).mock.calls[0][1].tokenExpiresAt).toBeInstanceOf(Date);
    expect(restorePendingConfirmation).not.toHaveBeenCalled();
  });

  it('confirm restores the pending row when saving fails so nothing is silently lost', async () => {
    signedIn();
    const claim = { row: { state_hash: 'h' }, ...PENDING };
    vi.mocked(claimPendingConfirmation).mockResolvedValue(claim as never);
    vi.mocked(upsertSocialAccount).mockRejectedValueOnce(new Error('db down'));
    const response = await POST(postRequest({ state: 'pending-1', action: 'confirm' }));
    expect(response.status).toBe(500);
    expect(restorePendingConfirmation).toHaveBeenCalledWith(expect.anything(), claim.row);
  });

  it('cancel discards the pending account and saves nothing', async () => {
    signedIn();
    vi.mocked(claimPendingConfirmation).mockResolvedValue({ row: { state_hash: 'h' }, ...PENDING } as never);
    const response = await POST(postRequest({ state: 'pending-1', action: 'cancel' }));
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ success: true, cancelled: true });
    expect(upsertSocialAccount).not.toHaveBeenCalled();
    expect(restorePendingConfirmation).not.toHaveBeenCalled();
  });

  it('answers 400 naming the body field on malformed JSON and saves nothing', async () => {
    signedIn();
    const response = await POST(
      new NextRequest('http://localhost/api/account/connect/confirm', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: 'not json{',
      }),
    );
    expect(response.status).toBe(400);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.field).toBe('body');
    expect(claimPendingConfirmation).not.toHaveBeenCalled();
  });

  it('answers 500 when the pending claim fails', async () => {
    signedIn();
    vi.mocked(claimPendingConfirmation).mockRejectedValueOnce(new Error('db down'));
    const response = await POST(postRequest({ state: 'pending-1', action: 'confirm' }));
    expect(response.status).toBe(500);
    expect(upsertSocialAccount).not.toHaveBeenCalled();
  });

  it('answers 500 even when restoring the pending row also fails', async () => {
    signedIn();
    vi.mocked(claimPendingConfirmation).mockResolvedValue({ row: { state_hash: 'h' }, ...PENDING } as never);
    vi.mocked(upsertSocialAccount).mockRejectedValueOnce(new Error('db down'));
    vi.mocked(restorePendingConfirmation).mockRejectedValueOnce(new Error('restore down'));
    const response = await POST(postRequest({ state: 'pending-1', action: 'confirm' }));
    expect(response.status).toBe(500);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.code).toBe('INTERNAL_ERROR');
  });

  it('resets YouTube retention windows after saving a YouTube account', async () => {
    signedIn();
    vi.mocked(claimPendingConfirmation).mockResolvedValue({ row: { state_hash: 'h' }, ...PENDING, provider: 'youtube' } as never);
    const response = await POST(postRequest({ state: 'pending-1', action: 'confirm' }));
    expect(response.status).toBe(200);
    expect(resetYouTubeRetentionWindows).toHaveBeenCalledWith('user-1', 'ig-1');
  });

  it('still succeeds when the post-save touch fails', async () => {
    signedIn();
    vi.mocked(claimPendingConfirmation).mockResolvedValue({ row: { state_hash: 'h' }, ...PENDING } as never);
    vi.mocked(touchSocialAccount).mockRejectedValueOnce(new Error('touch down'));
    const response = await POST(postRequest({ state: 'pending-1', action: 'confirm' }));
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ success: true, accounts: [{ providerAccountId: 'ig-1', accountName: 'alice' }] });
  });

  it('answers 410 on confirm when the pending confirmation is gone', async () => {
    signedIn();
    vi.mocked(claimPendingConfirmation).mockResolvedValue(null);
    const response = await POST(postRequest({ state: 'pending-1', action: 'confirm' }));
    expect(response.status).toBe(410);
    expect(upsertSocialAccount).not.toHaveBeenCalled();
  });
});
