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

import { POST, PATCH } from '../route';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireSupabaseSession } from '@/lib/request-auth';
import { trackApiEvent } from '@/lib/analytics';
import { logger } from '@/lib/logger';
import { CARD_SENTINEL, FIXTURE_CARD, FIXTURE_CARD_V3, cardWithSentinel } from '@/test/identity-card-fixtures';

const USER_ID = 'user-uuid-1';
const spies = [
  vi.spyOn(logger, 'info'),
  vi.spyOn(logger, 'warn'),
  vi.spyOn(logger, 'error'),
  vi.spyOn(logger, 'debug'),
];

function observedOutput(): string {
  const calls = [
    ...spies.flatMap((spy) => spy.mock.calls),
    ...vi.mocked(trackApiEvent).mock.calls,
    ...posthogMock.capture.mock.calls,
    ...posthogMock.captureAs.mock.calls,
    ...posthogMock.captureException.mock.calls,
    ...posthogMock.captureExceptionAs.mock.calls,
  ];
  return inspect(calls, { depth: 10, maxStringLength: null });
}

const DB_ROW_SENTINEL = 'fake-row-sentinel-9c41';

function dbFailure(constraint = 'personas_identity_card_object_check', code = '23514'): {
  message: string;
  details: string;
  hint: null;
  code: string;
} {
  return {
    message: `new row for relation "personas" violates check constraint "${constraint}"`,
    details: `Failing row contains (11111111-1111-4111-8111-111111111111, Maria, {"identity": {"face": {"eyes": "${DB_ROW_SENTINEL}"}}}).`,
    hint: null,
    code,
  };
}

function mockSupabase(options: { failWrite?: boolean; constraint?: string; code?: string; message?: string | null } = {}) {
  const inserted: Array<Record<string, unknown>> = [];
  const updated: Array<Record<string, unknown>> = [];
  const removed: string[][] = [];
  const base = options.failWrite === true ? dbFailure(options.constraint, options.code) : null;
  const failure = base !== null && options.message !== undefined ? { ...base, message: options.message } : base;
  const personas = {
    insert: vi.fn((values: Record<string, unknown>) => {
      inserted.push(values);
      return { select: vi.fn(() => ({ single: vi.fn(async () => (
        failure !== null ? { data: null, error: failure } : { data: { id: '11111111-1111-4111-8111-111111111111' }, error: null }
      )) })) };
    }),
    select: vi.fn(() => ({
      eq: vi.fn(() => ({
        eq: vi.fn(() => ({
          maybeSingle: vi.fn(async () => ({ data: { id: '11111111-1111-4111-8111-111111111111' }, error: null })),
          single: vi.fn(async () => ({
            data: { id: '11111111-1111-4111-8111-111111111111', name: 'Maria', photo_path: 'u/p/photo.png', avatar_url: null, voice_id: 'v', voice_audio_path: null, cta_type: 'follow', cta_url: null, cta_instruction: null },
            error: null,
          })),
        })),
      })),
    })),
    update: vi.fn((values: Record<string, unknown>) => {
      updated.push(values);
      return { eq: vi.fn(() => ({ eq: vi.fn(async () => ({ error: failure })) })) };
    }),
    delete: vi.fn(() => ({ eq: vi.fn(() => ({ eq: vi.fn(async () => ({ error: null })) })) })),
  };
  const chainable = () => {
    const builder: Record<string, unknown> = {
      select: vi.fn(() => builder),
      delete: vi.fn(() => builder),
      in: vi.fn(() => builder),
      eq: vi.fn(() => builder),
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
    select: vi.fn(() => ({
      eq: vi.fn(async () => ({ data: [], error: null })),
    })),
    delete: vi.fn(() => {
      const builder: Record<string, unknown> = {};
      builder.eq = vi.fn(() => builder);
      builder.then = (resolve: (value: unknown) => void) => resolve({ error: null });
      return builder;
    }),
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

function createRequest(card?: string, photoUploadId?: string): Request {
  const formData = new FormData();
  formData.set('name', 'Maria');
  formData.set('publishingAccounts', JSON.stringify({ youtube: ['acct-1'] }));
  if (card !== undefined) formData.set('identityCard', card);
  if (photoUploadId !== undefined) formData.set('photoUploadId', photoUploadId);
  return new Request('http://localhost/api/persona', { method: 'POST', body: formData });
}

function patchRequest(fields: Record<string, string>): Request {
  const formData = new FormData();
  for (const [key, value] of Object.entries(fields)) formData.set(key, value);
  return new Request('http://localhost/api/persona?personaId=11111111-1111-4111-8111-111111111111', { method: 'PATCH', body: formData });
}

async function errorOf(res: Response): Promise<string> {
  return ((await res.json()) as { error: string }).error;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('POST /api/persona with an identity card', () => {
  it('stores a valid card on the new persona', async () => {
    const { inserted } = mockSupabase();
    const res = await POST(createRequest(JSON.stringify(FIXTURE_CARD)));
    expect(res.status).toBe(200);
    expect(inserted[0].identity_card).toEqual(FIXTURE_CARD);
  });

  it('stores a version 3 description card on the new persona', async () => {
    const { inserted } = mockSupabase();
    const res = await POST(createRequest(JSON.stringify(FIXTURE_CARD_V3)));
    expect(res.status).toBe(200);
    expect(inserted[0].identity_card).toEqual(FIXTURE_CARD_V3);
  });

  it('stores null when no card is sent', async () => {
    const { inserted } = mockSupabase();
    const res = await POST(createRequest());
    expect(res.status).toBe(200);
    expect(inserted[0].identity_card).toBeNull();
  });

  it.each([
    ['invalid JSON', '{nope', 'identityCard: not valid JSON'],
    ['a bad version', JSON.stringify({ ...FIXTURE_CARD, version: 4 }), 'identityCard.version: unsupported version'],
    ['an unknown key', JSON.stringify({ ...FIXTURE_CARD, extra: true }), 'identityCard: unknown field'],
    ['an over-size card', 'x'.repeat(5000), 'identityCard: at most 4096 bytes'],
  ])('rejects %s with a 400 and inserts nothing', async (_name, raw, message) => {
    const { inserted } = mockSupabase();
    const res = await POST(createRequest(raw));
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toBe(message);
    expect(inserted).toHaveLength(0);
  });

  it('treats the literal null as no card', async () => {
    const { inserted } = mockSupabase();
    const res = await POST(createRequest('null'));
    expect(res.status).toBe(200);
    expect(inserted[0].identity_card).toBeNull();
  });
});

describe('PATCH /api/persona with an identity card', () => {
  it('stores a valid card', async () => {
    const { updated } = mockSupabase();
    const res = await PATCH(patchRequest({ identityCard: JSON.stringify(FIXTURE_CARD) }));
    expect(res.status).toBe(200);
    expect(updated[0]).toEqual({ identity_card: FIXTURE_CARD });
  });

  it('clears the card on the JSON literal null', async () => {
    const { updated } = mockSupabase();
    const res = await PATCH(patchRequest({ identityCard: 'null' }));
    expect(res.status).toBe(200);
    expect(updated[0]).toEqual({ identity_card: null });
  });

  it('leaves the card alone when the field is absent or empty', async () => {
    const { updated } = mockSupabase();
    const res = await PATCH(patchRequest({ name: 'Nova', identityCard: '' }));
    expect(res.status).toBe(200);
    expect(updated[0]).toEqual({ name: 'Nova' });
    expect(updated[0]).not.toHaveProperty('identity_card');
  });

  it('answers "Nothing to update" when only an empty card field is sent', async () => {
    mockSupabase();
    const res = await PATCH(patchRequest({ identityCard: '' }));
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toBe('Nothing to update.');
  });

  it.each([
    ['invalid JSON', '[1,', 'identityCard: not valid JSON'],
    ['a bad version', JSON.stringify({ ...FIXTURE_CARD, version: '1' }), 'identityCard.version: unsupported version'],
    ['an unknown nested key', JSON.stringify({ ...FIXTURE_CARD, identity: { ...FIXTURE_CARD.identity, mind: 'x' } }), 'identityCard.identity: unknown field'],
    ['an over-size card', 'x'.repeat(4097), 'identityCard: at most 4096 bytes'],
  ])('rejects %s with a 400 and updates nothing', async (_name, raw, message) => {
    const { updated } = mockSupabase();
    const res = await PATCH(patchRequest({ identityCard: raw }));
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toBe(message);
    expect(updated).toHaveLength(0);
  });
});

describe('identity card privacy on the persona routes', () => {
  it('never logs, tracks or reports a card value, on success or failure', async () => {
    mockSupabase();
    await POST(createRequest(JSON.stringify(cardWithSentinel())));
    await PATCH(patchRequest({ identityCard: JSON.stringify(cardWithSentinel()) }));
    const tooLong = { version: 1, identity: { face: { eyes: `${CARD_SENTINEL}${'x'.repeat(100)}` } } };
    const rejectedPost = await POST(createRequest(JSON.stringify(tooLong)));
    const rejectedPatch = await PATCH(patchRequest({ identityCard: JSON.stringify(tooLong) }));
    const unknownKey = await PATCH(patchRequest({ identityCard: JSON.stringify({ ...cardWithSentinel(), [CARD_SENTINEL]: CARD_SENTINEL }) }));

    expect(rejectedPost.status).toBe(400);
    expect(rejectedPatch.status).toBe(400);
    expect(unknownKey.status).toBe(400);
    expect(spies.some((spy) => spy.mock.calls.length > 0)).toBe(true);
    expect(observedOutput()).not.toContain(CARD_SENTINEL);
    expect(await errorOf(unknownKey)).not.toContain(CARD_SENTINEL.slice(0, 20) + CARD_SENTINEL.slice(20));
  });
});

describe('persona DB failures keep the failing row out of every sink', () => {
  it('POST check violation answers 400 and never emits the row details', async () => {
    mockSupabase({ failWrite: true });
    const res = await POST(createRequest(JSON.stringify(cardWithSentinel())));
    expect(res.status).toBe(400);
    const body = await res.json() as { error: string; code: string };
    expect(body.error).toBe('identityCard: must be an object');
    expect(body.code).toBe('VALIDATION_FAILED');
    expect(spies.some((spy) => spy.mock.calls.length > 0)).toBe(true);
    expect(observedOutput()).toContain('23514');
    expect(observedOutput()).not.toContain(DB_ROW_SENTINEL);
    expect(observedOutput()).not.toContain('Failing row contains');
    expect(JSON.stringify(body)).not.toContain(DB_ROW_SENTINEL);
    expect(JSON.stringify(body)).not.toContain('violates check constraint');
  });

  it('PATCH check violation answers 400 and never emits the row details', async () => {
    mockSupabase({ failWrite: true });
    const res = await PATCH(patchRequest({ identityCard: JSON.stringify(cardWithSentinel()) }));
    expect(res.status).toBe(400);
    const body = await res.json() as { error: string; code: string };
    expect(body.error).toBe('identityCard: must be an object');
    expect(body.code).toBe('VALIDATION_FAILED');
    expect(spies.some((spy) => spy.mock.calls.length > 0)).toBe(true);
    expect(observedOutput()).toContain('23514');
    expect(observedOutput()).not.toContain(DB_ROW_SENTINEL);
    expect(observedOutput()).not.toContain('Failing row contains');
    expect(JSON.stringify(body)).not.toContain(DB_ROW_SENTINEL);
    expect(JSON.stringify(body)).not.toContain('violates check constraint');
  });
});

describe('persona check violations name the constraint that failed', () => {
  it('rolls the uploaded photo back when a 23514 insert returns 400', async () => {
    const { removed } = mockSupabase({ failWrite: true });
    const res = await POST(createRequest(JSON.stringify(FIXTURE_CARD), PHOTO_UPLOAD_ID));
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toBe('identityCard: must be an object');
    expect(removed.some((paths) => paths.some((path) => path.endsWith('/photo.png')))).toBe(true);
  });

  it.each([
    ['personas_visual_identity_check', 'A persona cannot have both a photo and an avatar. Upload a new photo to replace the avatar.'],
    ['personas_bible_object_check', 'bible: must be an object'],
    ['personas_cta_type_check', 'A persona value is not allowed.'],
    ['personas_name_length_check', 'Persona name must be at most 100 characters.'],
  ])('POST 23514 on %s returns 400 with that constraint\'s message', async (constraint, message) => {
    mockSupabase({ failWrite: true, constraint });
    const res = await POST(createRequest(JSON.stringify(FIXTURE_CARD)));
    expect(res.status).toBe(400);
    const body = JSON.stringify(await res.json());
    expect(body).toContain(message);
    expect(body).not.toContain('identityCard');
    expect(body).not.toContain('violates check constraint');
    expect(body).not.toContain(DB_ROW_SENTINEL);
  });

  it('PATCH 23514 on the visual identity check does not blame the identity card', async () => {
    mockSupabase({ failWrite: true, constraint: 'personas_visual_identity_check' });
    const res = await PATCH(patchRequest({ name: 'Nova' }));
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toBe('A persona cannot have both a photo and an avatar. Upload a new photo to replace the avatar.');
  });

  it.each([
    ['names no constraint', 'check violation'],
    ['has no message', null],
  ])('answers the generic 400 when the database error %s', async (_case, message) => {
    mockSupabase({ failWrite: true, message });
    const res = await POST(createRequest(JSON.stringify(FIXTURE_CARD)));
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toBe('A persona value is not allowed.');
    expect(observedOutput()).toContain('23514');
  });

  it('rolls the replacement photo back when a 23514 update returns 400', async () => {
    const { removed } = mockSupabase({ failWrite: true });
    const res = await PATCH(patchRequest({ photoUploadId: PHOTO_UPLOAD_ID }));
    expect(res.status).toBe(400);
    expect(removed.some((paths) => paths.some((path) => path.endsWith('.png')))).toBe(true);
  });

  it.each(['POST', 'PATCH'] as const)('a non-23514 %s failure stays 500', async (method) => {
    mockSupabase({ failWrite: true, code: '23505' });
    const res = method === 'POST'
      ? await POST(createRequest(JSON.stringify(FIXTURE_CARD)))
      : await PATCH(patchRequest({ name: 'Nova' }));
    expect(res.status).toBe(500);
    const body = await res.json() as { error: string };
    expect(body.error).toBe(method === 'POST' ? 'Failed to create persona.' : 'Failed to update persona.');
    expect(JSON.stringify(body)).not.toContain(DB_ROW_SENTINEL);
    expect(JSON.stringify(body)).not.toContain('23505');
  });
});
