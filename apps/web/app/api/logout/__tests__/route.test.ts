import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(),
}));

vi.mock('@/lib/logger', () => ({
  logger: {
    generateLogId: vi.fn(() => 'test-log-id'),
    info: vi.fn(),
    error: vi.fn(),
  },
}));

import { POST } from '../route';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';

describe('POST /api/logout — auth required', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 401 without a session', async () => {
    const client = {
      auth: { signOut: vi.fn(async () => ({ error: null })), getUser: vi.fn(async () => ({ data: { user: null }, error: null })) },
    };
    vi.mocked(createSupabaseServerClient).mockResolvedValue(client as never);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const response = await POST();

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ success: false, error: 'Authentication required.' });
    expect(warn).toHaveBeenCalledWith(
      '%s',
      expect.stringContaining('[POST /api/logout] 401 Authentication required.'),
      expect.objectContaining({ route: 'POST /api/logout' }),
    );
    warn.mockRestore();
  });

  it('returns 200 with a valid session', async () => {
    const client = {
      auth: { 
        signOut: vi.fn(async () => ({ error: null })), 
        getUser: vi.fn(async () => ({ data: { user: { id: 'user-1' } }, error: null })) 
      },
    };
    vi.mocked(createSupabaseServerClient).mockResolvedValue(client as never);

    const response = await POST();

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.success).toBe(true);
    expect(client.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('clears the OAuth flow cookies on sign-out so a started connection cannot finish under the next user (#1453)', async () => {
    const client = {
      auth: {
        signOut: vi.fn(async () => ({ error: null })),
        getUser: vi.fn(async () => ({ data: { user: { id: 'user-1' } }, error: null })),
      },
    };
    vi.mocked(createSupabaseServerClient).mockResolvedValue(client as never);

    const response = await POST();

    expect(response.status).toBe(200);
    const setCookie = response.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('oauth_state_nonce');
    expect(setCookie).toContain('fanvue_code_verifier');
    expect(setCookie).toContain('kick_code_verifier');
    expect(setCookie).toContain('Max-Age=0');
  });

  it('returns a generic 500 when sign-out fails (no internal details leaked)', async () => {
    const client = {
      auth: {
        signOut: vi.fn(async () => ({ error: { message: 'internal supabase failure detail' } })),
        getUser: vi.fn(async () => ({ data: { user: { id: 'user-1' } }, error: null })),
      },
    };
    vi.mocked(createSupabaseServerClient).mockResolvedValue(client as never);

    const response = await POST();

    expect(response.status).toBe(500);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.success).toBe(false);
    expect(body.error).toBe('Failed to sign out.');
    expect(body.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(body)).not.toContain('internal supabase failure detail');
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('[POST /api/logout] 500 Logout failed during sign-out'),
      { message: 'internal supabase failure detail' },
      expect.objectContaining({ route: 'POST /api/logout', code: 'INTERNAL_ERROR', logId: 'test-log-id', endpoint: '/api/logout' }),
    );
  });

  it('returns a generic 500 on unexpected errors (no internal details leaked)', async () => {
    vi.mocked(createSupabaseServerClient).mockRejectedValue(new Error('db connection string exploded'));

    const response = await POST();

    expect(response.status).toBe(500);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.success).toBe(false);
    expect(body.error).toBe('An unexpected error occurred.');
    expect(body.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(body)).not.toContain('db connection string exploded');
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('[POST /api/logout] 500 Logout failed with an unexpected error'),
      expect.objectContaining({ message: 'db connection string exploded' }),
      expect.objectContaining({ route: 'POST /api/logout', code: 'INTERNAL_ERROR', logId: 'test-log-id', endpoint: '/api/logout' }),
    );
  });
});
