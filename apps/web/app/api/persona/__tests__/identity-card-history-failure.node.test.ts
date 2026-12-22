import { inspect } from 'node:util';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/storage/r2-objects', async () => (await import('@/test/r2-objects-mock')).r2ObjectsMock());
vi.mock('@/lib/persona-photo-upload', async () => (await import('@/test/persona-photo-upload-mock')).personaPhotoUploadMock());
import { PHOTO_UPLOAD_ID } from '@/test/persona-photo-upload-mock';

vi.mock('next/server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/server')>();
  return { ...actual, after: (callback: () => unknown) => { void Promise.resolve().then(() => callback()); } };
});
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));
vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession: vi.fn() }));
vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
vi.mock('@/lib/rate-limit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/rate-limit')>();
  return { ...actual, applyRateLimit: vi.fn(async () => null) };
});
const posthogMock = vi.hoisted(() => ({
  capture: vi.fn(),
  captureAs: vi.fn(),
  captureException: vi.fn(),
  captureExceptionAs: vi.fn(),
}));
vi.mock('@/lib/posthog-server', () => ({ getPostHogServer: vi.fn(() => posthogMock) }));
vi.mock('@/lib/persona-identity-card-history', () => {
  class IdentityCardHistoryError extends Error {
    constructor(
      readonly code: string,
      message: string,
    ) {
      super(message);
      this.name = 'IdentityCardHistoryError';
    }
  }
  return { IdentityCardHistoryError, recordIdentityCardVersion: vi.fn() };
});

import { POST, PATCH } from '../route';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireSupabaseSession } from '@/lib/request-auth';
import {
  IdentityCardHistoryError,
  recordIdentityCardVersion,
} from '@/lib/persona-identity-card-history';
import { logger } from '@/lib/logger';
import { FIXTURE_CARD } from '@/test/identity-card-fixtures';

const USER_ID = 'user-uuid-1';
const HISTORY_SENTINEL = 'history-upstream-sentinel-7b21';
const loggerError = vi.spyOn(logger, 'error');

function mockSupabase() {
  const inserted: Array<Record<string, unknown>> = [];
  const updated: Array<Record<string, unknown>> = [];
  const removed: string[][] = [];
  const personas = {
    insert: vi.fn((values: Record<string, unknown>) => {
      inserted.push(values);
      return { select: vi.fn(() => ({ single: vi.fn(async () => ({ data: { id: 'persona-uuid-1' }, error: null })) })) };
    }),
    select: vi.fn(() => ({
      eq: vi.fn(() => ({
        eq: vi.fn(() => ({
          maybeSingle: vi.fn(async () => ({ data: { id: 'persona-uuid-1' }, error: null })),
          single: vi.fn(async () => ({
            data: { id: 'persona-uuid-1', name: 'Maria', photo_path: 'u/p/photo.png', avatar_url: null, voice_id: 'v', voice_audio_path: null, cta_type: 'follow', cta_url: null, cta_instruction: null },
            error: null,
          })),
        })),
      })),
    })),
    update: vi.fn((values: Record<string, unknown>) => {
      updated.push(values);
      return { eq: vi.fn(() => ({ eq: vi.fn(async () => ({ error: null })) })) };
    }),
    delete: vi.fn(() => ({ eq: vi.fn(() => ({ eq: vi.fn(async () => ({ error: null })) })) })),
  };
  const chainable = () => {
    const builder: Record<string, unknown> = {
      select: vi.fn(() => builder),
      delete: vi.fn(() => builder),
      insert: vi.fn(() => builder),
      in: vi.fn(() => builder),
      eq: vi.fn(() => builder),
      order: vi.fn(() => builder),
      limit: vi.fn(() => builder),
      maybeSingle: vi.fn(async () => ({ data: null, error: null })),
      then: (resolve: (value: unknown) => void) => resolve({ data: [], error: null }),
    };
    return builder;
  };
  const socialAccounts = {
    select: vi.fn(() => ({
      eq: vi.fn(async () => ({ data: [{ provider: 'youtube', provider_account_id: 'acct-1' }], error: null })),
    })),
  };
  const binding = {
    delete: vi.fn(() => ({ eq: vi.fn(async () => ({ error: null })) })),
    insert: vi.fn(() => ({ error: null })),
  };
  const client = {
    rpc: vi.fn(async () => ({ data: null, error: null })),
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: USER_ID } }, error: null })) },
    storage: {
      from: vi.fn(() => ({
        upload: vi.fn(async () => ({ data: {}, error: null })),
        remove: vi.fn(async (paths: string[]) => {
          removed.push(paths);
          return { error: null };
        }),
      })),
    },
    from: vi.fn((table: string) => {
      if (table === 'personas') return personas;
      if (table === 'social_accounts') return socialAccounts;
      if (table === 'persona_default_accounts') return binding;
      return chainable();
    }),
  };
  vi.mocked(createSupabaseServerClient).mockResolvedValue(client as never);
  vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
  vi.mocked(requireSupabaseSession).mockResolvedValue({ auth: { userId: USER_ID, accessToken: 't' }, error: null });
  return { inserted, updated, removed };
}

function createRequest(): Request {
  const formData = new FormData();
  formData.set('name', 'Maria');
  formData.set('publishingAccounts', JSON.stringify({ youtube: ['acct-1'] }));
  formData.set('identityCard', JSON.stringify(FIXTURE_CARD));
  return new Request('http://localhost/api/persona', { method: 'POST', body: formData });
}

function patchRequest(fields: Record<string, string>): Request {
  const formData = new FormData();
  for (const [key, value] of Object.entries(fields)) formData.set(key, value);
  return new Request('http://localhost/api/persona?personaId=persona-uuid-1', { method: 'PATCH', body: formData });
}

function historyLogCalls(): string {
  return inspect(loggerError.mock.calls, { depth: 10, maxStringLength: null });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(recordIdentityCardVersion).mockRejectedValue(
    new IdentityCardHistoryError('storage', `identity card history insert failed: ${HISTORY_SENTINEL}`),
  );
});

describe('identity card history failure after a committed persona write', () => {
  it('POST still succeeds once, without a duplicate persona, and logs the history failure', async () => {
    const { inserted } = mockSupabase();
    const res = await POST(createRequest());
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ success: true, personaId: 'persona-uuid-1' });
    expect(inserted).toHaveLength(1);
    expect(recordIdentityCardVersion).toHaveBeenCalledTimes(1);
    expect(historyLogCalls()).toContain('identity card history write failed');
    expect(historyLogCalls()).toContain('persona-uuid-1');
    expect(historyLogCalls()).not.toContain(HISTORY_SENTINEL);
  });

  it('PATCH still succeeds and stale photo cleanup still runs', async () => {
    const { updated, removed } = mockSupabase();
    const res = await PATCH(patchRequest({
      identityCard: JSON.stringify(FIXTURE_CARD),
      photoUploadId: PHOTO_UPLOAD_ID,
    }));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ success: true });
    expect(updated).toHaveLength(1);
    expect(updated[0].identity_card).toEqual(FIXTURE_CARD);
    expect(recordIdentityCardVersion).toHaveBeenCalledTimes(1);
    expect(removed).toContainEqual(['u/p/photo.png']);
    expect(historyLogCalls()).toContain('identity card history write failed');
    expect(historyLogCalls()).toContain('persona-uuid-1');
    expect(historyLogCalls()).not.toContain(HISTORY_SENTINEL);
  });

  it('PATCH clearing the card still succeeds when the clear marker write fails', async () => {
    const { updated } = mockSupabase();
    const res = await PATCH(patchRequest({ identityCard: 'null' }));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ success: true });
    expect(updated[0]).toEqual({ identity_card: null });
    expect(recordIdentityCardVersion).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ personaId: 'persona-uuid-1', card: null }),
    );
    expect(historyLogCalls()).toContain('identity card history write failed');
    expect(historyLogCalls()).not.toContain(HISTORY_SENTINEL);
  });

  it('PATCH clearing the card returns a fixed 500 when purging older history fails', async () => {
    vi.mocked(recordIdentityCardVersion).mockRejectedValue(
      new IdentityCardHistoryError('purge_failed', `identity card history purge failed: ${HISTORY_SENTINEL}`),
    );
    const { updated, removed } = mockSupabase();
    const res = await PATCH(patchRequest({ identityCard: 'null', photoUploadId: PHOTO_UPLOAD_ID }));
    expect(res.status).toBe(500);
    const body: unknown = await res.json();
    expect(body).toMatchObject({
      success: false,
      error: 'Failed to clear the identity card history. Please retry clearing the identity card.',
      code: 'INTERNAL_ERROR',
    });
    expect(JSON.stringify(body)).not.toContain(HISTORY_SENTINEL);
    expect(updated[0]).toMatchObject({ identity_card: null });
    expect(recordIdentityCardVersion).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ personaId: 'persona-uuid-1', card: null }),
    );
    expect(removed).toContainEqual(['u/p/photo.png']);
    expect(historyLogCalls()).toContain('purge_failed');
    expect(historyLogCalls()).toContain('persona-uuid-1');
    expect(historyLogCalls()).not.toContain(HISTORY_SENTINEL);
  });
});
