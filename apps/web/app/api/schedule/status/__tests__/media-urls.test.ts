import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/storage/r2-objects', async () => (await import('@/test/r2-objects-mock')).r2ObjectsMock());
vi.mock('@/lib/storage/r2', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/storage/r2')>()),
  presignR2Get: vi.fn(async (key: string) => `https://storage.test/${key}`),
}));
vi.mock('@/lib/rate-limit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/rate-limit')>()),
  applyRateLimit: vi.fn(async () => null),
}));
vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(() => 'test-log-id'), warn: vi.fn(() => 'test-log-id'), info: vi.fn() },
}));

import { ListPostsInRangeResponseSchema, ListPostsResponseSchema } from '@/lib/contracts/schedule';
import { requireSupabaseSession } from '@/lib/request-auth';
import { headR2Object } from '@/lib/storage/r2-objects';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { GET } from '../route';

const USER_ID = 'user-1';
const UPLOAD_ID = '11111111-1111-4111-8111-111111111111';
const UPLOAD_PATH = 'user-1/direct-uploads/clip.mp4';
const IMAGE_REF = 'scheduled-media/user-1/pic.jpg';
const STATUS_URL = 'https://example.com/api/schedule/status';
const RANGE_QUERY = 'from=2026-11-01T00:00:00.000Z&to=2026-12-01T00:00:00.000Z';

const SESSION = { userId: USER_ID, accessToken: 't' };
const API_KEY = { userId: USER_ID, accessToken: 'pe_test_key', isApiKey: true };
const OAUTH = { userId: USER_ID, accessToken: 'oauth', isOAuth: true };

function readyRow(id: string, media: Record<string, unknown>) {
  return {
    id, slot_at: '2026-11-02T10:00:00Z', status: 'ready', title: id, schedule_id: 's1',
    error: null, published_at: null, ...media,
  };
}

const ROWS = [
  readyRow('video', { media_kind: 'upload', media_ref: UPLOAD_ID, media_content_type: 'video/mp4' }),
  readyRow('image', { media_kind: 'image', media_ref: IMAGE_REF, media_content_type: 'image/jpeg' }),
  readyRow('text', { media_kind: 'text', media_ref: null, media_content_type: null }),
];

function signInAs(auth: Record<string, unknown>) {
  const uploads = [{ id: UPLOAD_ID, storage_path: UPLOAD_PATH, user_id: USER_ID, status: 'ready' }];
  const from = vi.fn((table: string) => {
    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      lt: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn(async () => ({ data: ROWS, error: null })),
      range: vi.fn(async (from: number, to: number) => ({ data: ROWS.slice(from, to + 1), error: null })),
      then: (resolve: (value: unknown) => void) =>
        resolve({ data: table === 'video_uploads' ? uploads : [], error: null }),
    };
    return chain;
  });
  vi.mocked(requireSupabaseSession).mockResolvedValue({ auth, error: null } as never);
  vi.mocked(createSupabaseServerClient).mockResolvedValue({ from } as never);
  vi.mocked(createSupabaseServiceClient).mockReturnValue({ from } as never);
  return from;
}

function mediaById(slots: { id: string; media: unknown }[]) {
  return Object.fromEntries(slots.map((slot) => [slot.id, slot.media]));
}

const SIGNED = {
  video: { kind: 'upload', url: `https://storage.test/${UPLOAD_PATH}`, contentType: 'video/mp4', uploadId: UPLOAD_ID },
  image: { kind: 'image', url: `https://storage.test/uploads/${IMAGE_REF}`, contentType: 'image/jpeg', uploadId: null },
  text: { kind: 'text', url: null, contentType: null },
};
const UNSIGNED = {
  video: { ...SIGNED.video, url: null },
  image: { ...SIGNED.image, url: null },
  text: SIGNED.text,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(headR2Object).mockResolvedValue({ sizeBytes: 1 });
});

describe('GET /api/schedule/status mediaUrls', () => {
  it.each([
    ['a browser session', SESSION],
    ['an API key', API_KEY],
    ['an OAuth token', OAUTH],
  ])('signs every media URL for %s when mediaUrls is absent or true', async (_name, auth) => {
    for (const query of [RANGE_QUERY, `${RANGE_QUERY}&mediaUrls=true`]) {
      signInAs(auth);
      vi.mocked(headR2Object).mockClear();

      const body = await (await GET(new Request(`${STATUS_URL}?${query}`))).json();

      expect(ListPostsInRangeResponseSchema.safeParse(body).success).toBe(true);
      expect(mediaById(body.slots)).toEqual(SIGNED);
      expect(headR2Object).toHaveBeenCalledTimes(2);
    }
  });

  it.each([
    ['a browser session', SESSION],
    ['an API key', API_KEY],
  ])('answers a range for %s with mediaUrls=false without asking storage or looking uploads up', async (_name, auth) => {
    const from = signInAs(auth);

    const response = await GET(new Request(`${STATUS_URL}?${RANGE_QUERY}&mediaUrls=false`));

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(ListPostsInRangeResponseSchema.safeParse(body).success).toBe(true);
    expect(mediaById(body.slots)).toEqual(UNSIGNED);
    expect(headR2Object).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalledWith('video_uploads');
  });

  it('answers upcoming and recent with mediaUrls=false without asking storage', async () => {
    const from = signInAs(SESSION);

    const body = await (await GET(new Request(`${STATUS_URL}?limit=3&mediaUrls=false`))).json();

    expect(ListPostsResponseSchema.safeParse(body).success).toBe(true);
    expect(mediaById(body.upcoming)).toEqual(UNSIGNED);
    expect(mediaById(body.recent)).toEqual(UNSIGNED);
    expect(headR2Object).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalledWith('video_uploads');
  });

  it('still answers with mediaUrls=false while storage is down', async () => {
    signInAs(SESSION);
    vi.mocked(headR2Object).mockRejectedValue(new Error('storage down'));

    const response = await GET(new Request(`${STATUS_URL}?${RANGE_QUERY}&mediaUrls=false`));

    expect(response.status).toBe(200);
    expect(headR2Object).not.toHaveBeenCalled();
  });

  it.each(['0', 'no', 'FALSE', ''])('rejects mediaUrls=%j before reading anything', async (value) => {
    const from = signInAs(SESSION);

    const response = await GET(new Request(`${STATUS_URL}?${RANGE_QUERY}&mediaUrls=${value}`));

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: 'mediaUrls must be true or false.' });
    expect(from).not.toHaveBeenCalled();
  });
});
