import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('server-only', () => ({}));

const getClaims = vi.fn();
const createSupabaseServerClient = vi.fn();

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: () => createSupabaseServerClient(),
}));

import { serverSignedIn } from '@/lib/server-signed-in';

function claimsFor(sub: string): { claims: { sub: string }; header: { alg: string }; signature: Uint8Array } {
  return { claims: { sub }, header: { alg: 'ES256' }, signature: new Uint8Array() };
}

describe('serverSignedIn', () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    getClaims.mockReset();
    createSupabaseServerClient.mockReset();
    createSupabaseServerClient.mockResolvedValue({ auth: { getClaims } });
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  it('returns true for verified claims with a subject', async () => {
    getClaims.mockResolvedValue({ data: claimsFor('u1'), error: null });
    await expect(serverSignedIn('[recipes]')).resolves.toBe(true);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('returns false without logging when the session is missing', async () => {
    getClaims.mockResolvedValue({
      data: null,
      error: { name: 'AuthSessionMissingError', message: 'Auth session missing!' },
    });
    await expect(serverSignedIn('[recipes]')).resolves.toBe(false);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('returns false for verified claims with an empty subject', async () => {
    getClaims.mockResolvedValue({ data: claimsFor(''), error: null });
    await expect(serverSignedIn('[recipes]')).resolves.toBe(false);
  });

  it('returns false without logging when there is no session cookie', async () => {
    getClaims.mockResolvedValue({ data: null, error: null });
    await expect(serverSignedIn('[recipes]')).resolves.toBe(false);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('logs a real auth error and returns false even when claims carry a subject', async () => {
    getClaims.mockResolvedValue({
      data: claimsFor('u1'),
      error: { name: 'AuthApiError', message: 'boom' },
    });
    await expect(serverSignedIn('[recipes]')).resolves.toBe(false);
    expect(consoleError).toHaveBeenCalledWith('[recipes] getClaims failed, rendering signed out', {
      name: 'AuthApiError',
      status: null,
    });
  });

  it('logs and returns false instead of crashing when the server client cannot be created', async () => {
    createSupabaseServerClient.mockRejectedValue(new Error('NEXT_PUBLIC_SUPABASE_URL is not defined'));
    await expect(serverSignedIn('[recipes]')).resolves.toBe(false);
    expect(consoleError).toHaveBeenCalledWith('[recipes] getClaims failed, rendering signed out', {
      name: 'Error',
      status: null,
    });
  });

  it('logs and returns false when getClaims rejects', async () => {
    getClaims.mockRejectedValue(new Error('network down'));
    await expect(serverSignedIn('[recipes]')).resolves.toBe(false);
    expect(consoleError).toHaveBeenCalledWith('[recipes] getClaims failed, rendering signed out', {
      name: 'Error',
      status: null,
    });
  });
});
