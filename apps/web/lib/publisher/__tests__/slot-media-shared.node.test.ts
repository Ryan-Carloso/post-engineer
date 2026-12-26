import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';

vi.mock('@/lib/storage/r2-objects', async () => (await import('@/test/r2-objects-mock')).r2ObjectsMock());

const removed = vi.hoisted(() => [] as string[]);

vi.mock('@/lib/storage/media-store', () => ({
  removeMedia: async (_area: string, paths: string[]) => {
    removed.push(...paths);
    return { error: null };
  },
}));

vi.mock('@/lib/videos/upload-storage', () => ({
  createVideoUploadStorage: () => ({
    remove: async (paths: string[]) => {
      removed.push(...paths);
      return { error: null };
    },
  }),
}));

vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import { logger } from '@/lib/logger';
import { expireSlotMedia, sweepExpiredSlotMedia } from '@/lib/publisher/slot-media-sweep';

const USER = 'user-1';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const PAST = '2026-12-01T11:00:00.000Z';
const FUTURE = '2026-12-03T12:00:00.000Z';
const VIDEO = '00000000-0000-4000-8000-0000000000a1';
const THUMBNAIL = '00000000-0000-4000-8000-0000000000a2';
const VIDEO_PATH = `${USER}/direct-uploads/v.mp4`;
const THUMBNAIL_PATH = `${USER}/direct-uploads/t.jpg`;
const IMAGE_PATH = `scheduled-media/${USER}/a.jpg`;

type Row = Record<string, string | null>;

function post(id: string, status: string, expiresAt: string | null, fields: Row = {}): Row {
  return {
    id,
    user_id: USER,
    status,
    media_expires_at: expiresAt,
    media_kind: 'upload',
    media_ref: VIDEO,
    thumbnail_upload_id: null,
    ...fields,
  };
}

function splitTopLevel(list: string): string[] {
  return Array.from(list.matchAll(/[^,(]+(?:\([^)]*\))?/g), (match) => match[0]);
}

function matches(row: Row, column: string, condition: string): boolean {
  const separator = condition.indexOf('.');
  const operator = condition.slice(0, separator);
  const value = condition.slice(separator + 1);
  const actual = row[column];
  if (actual === null || actual === undefined) return false;
  if (operator === 'eq') return actual === value;
  if (operator === 'neq') return actual !== value;
  if (operator === 'gt') return actual > value;
  if (operator === 'lte') return actual <= value;
  if (operator === 'in') return value.slice(1, -1).split(',').includes(actual);
  throw new Error(`unexpected operator ${operator}`);
}

function selected(row: Row, params: URLSearchParams): boolean {
  return [...params].every(([key, value]) => {
    if (['select', 'order', 'limit', 'columns'].includes(key)) return true;
    if (key !== 'or') return matches(row, key, value);
    return splitTopLevel(value.slice(1, -1)).some((term) => {
      const separator = term.indexOf('.');
      return matches(row, term.slice(0, separator), term.slice(separator + 1));
    });
  });
}

function database(posts: Row[], failSharedCheck = false, onRequest?: (request: string) => void) {
  const requests: string[] = [];
  const tables: Record<string, Row[]> = {
    scheduled_posts: posts,
    video_uploads: [
      { id: VIDEO, user_id: USER, storage_path: VIDEO_PATH },
      { id: THUMBNAIL, user_id: USER, storage_path: THUMBNAIL_PATH },
    ],
  };
  const answer: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const table = url.pathname.split('/').at(-1) ?? 'none';
    const shared = url.searchParams.has('or');
    const request = `${init?.method} ${table}${shared ? ' shared' : ''}`;
    requests.push(request);
    onRequest?.(request);
    if (shared && failSharedCheck) return Response.json({ message: 'db down' }, { status: 400 });
    const rows = tables[table].filter((row) => selected(row, url.searchParams));
    if (init?.method !== 'PATCH') return Response.json(rows);
    for (const row of rows) Object.assign(row, JSON.parse(String(init.body)));
    return new Response(null, { status: 204 });
  };
  return { client: createClient('http://localhost', 'key', { global: { fetch: answer } }), requests };
}

describe('media shared by two posts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    removed.length = 0;
  });

  it.each([
    ['pending', null],
    ['generating', null],
    ['ready', null],
    ['publishing', null],
    ['failed', FUTURE],
    ['published', FUTURE],
  ])('keeps the video while the other post is %s, and closes the expired post', async (status, expiresAt) => {
    const a = post('a', 'failed', PAST);
    const b = post('b', status, expiresAt);
    const { client, requests } = database([a, b]);

    expect(await expireSlotMedia(client, 'a', NOW)).toBe('removed');

    expect(removed).toEqual([]);
    expect(a).toMatchObject({ media_ref: null, media_expires_at: null });
    expect(b).toMatchObject({ media_ref: VIDEO, media_expires_at: expiresAt });
    expect(requests.filter((request) => request.endsWith('shared'))).toHaveLength(1);
  });

  it.each([
    ['failed', PAST],
    ['published', null],
  ])('deletes the video when the other post is %s with expiry %s', async (status, expiresAt) => {
    const { client } = database([post('a', 'failed', PAST), post('b', status, expiresAt)]);

    expect(await expireSlotMedia(client, 'a', NOW)).toBe('removed');
    expect(removed).toEqual([VIDEO_PATH]);
  });

  it('ignores the same reference on a post of another user', async () => {
    const { client } = database([post('a', 'failed', PAST), post('b', 'ready', null, { user_id: 'user-2' })]);

    expect(await expireSlotMedia(client, 'a', NOW)).toBe('removed');
    expect(removed).toEqual([VIDEO_PATH]);
  });

  it('keeps a shared thumbnail and still deletes the video only the expired post used', async () => {
    const { client } = database([
      post('a', 'failed', PAST, { thumbnail_upload_id: THUMBNAIL }),
      post('b', 'ready', null, { media_ref: null, thumbnail_upload_id: THUMBNAIL }),
    ]);

    expect(await expireSlotMedia(client, 'a', NOW)).toBe('removed');
    expect(removed).toEqual([VIDEO_PATH]);
  });

  it('keeps an upload the other post uses in the other role', async () => {
    const { client } = database([
      post('a', 'failed', PAST, { media_ref: THUMBNAIL }),
      post('b', 'ready', null, { thumbnail_upload_id: THUMBNAIL }),
    ]);

    expect(await expireSlotMedia(client, 'a', NOW)).toBe('removed');
    expect(removed).toEqual([]);
  });

  it('keeps a shared image', async () => {
    const image = { media_kind: 'image', media_ref: IMAGE_PATH };
    const { client } = database([post('a', 'failed', PAST, image), post('b', 'ready', null, image)]);

    expect(await expireSlotMedia(client, 'a', NOW)).toBe('removed');
    expect(removed).toEqual([]);
  });

  it.each([
    ['upload', VIDEO],
    ['image', IMAGE_PATH],
  ])('keeps the %s and the expired post when the shared check fails', async (kind, ref) => {
    const a = post('a', 'failed', PAST, { media_kind: kind, media_ref: ref });
    const { client } = database([a], true);

    expect(await expireSlotMedia(client, 'a', NOW)).toBe('failed');

    expect(removed).toEqual([]);
    expect(a).toMatchObject({ media_ref: ref, media_expires_at: PAST });
    expect(logger.error).toHaveBeenCalledWith(
      '[scheduler/slot-media-sweep] shared media check failed; stored file kept',
      expect.objectContaining({ message: 'db down' }),
      { slotId: 'a' },
    );
  });

  it('deletes the file once its last post expires', async () => {
    const b = post('b', 'ready', null);
    const { client } = database([post('a', 'failed', PAST), b]);

    expect(await sweepExpiredSlotMedia(client, NOW)).toBe(1);
    expect(removed).toEqual([]);

    Object.assign(b, { status: 'published', media_expires_at: FUTURE });
    expect(await sweepExpiredSlotMedia(client, new Date(FUTURE))).toBe(1);
    expect(removed).toEqual([VIDEO_PATH]);
  });

  it('never strands the file when both posts expire together, even concurrently', async () => {
    const both = () => [post('a', 'failed', NOW.toISOString()), post('b', 'failed', NOW.toISOString())];

    expect(await sweepExpiredSlotMedia(database(both()).client, NOW)).toBe(2);
    expect(removed).toContain(VIDEO_PATH);

    removed.length = 0;
    const { client } = database(both());
    await Promise.all([expireSlotMedia(client, 'a', NOW), expireSlotMedia(client, 'b', NOW)]);
    expect(removed).toContain(VIDEO_PATH);
  });
});

describe('leftovers swept with a cutoff one hour back', () => {
  const CUTOFF = new Date('2026-12-01T11:00:00.000Z');
  const TWO_HOURS_AGO = '2026-12-01T10:00:00.000Z';
  const HALF_HOUR_AGO = '2026-12-01T11:30:00.000Z';

  beforeEach(() => {
    vi.clearAllMocks();
    removed.length = 0;
  });

  it('deletes the unshared video of a post that expired two hours ago', async () => {
    const a = post('a', 'published', TWO_HOURS_AGO);

    expect(await sweepExpiredSlotMedia(database([a]).client, CUTOFF, 5)).toBe(1);
    expect(removed).toEqual([VIDEO_PATH]);
    expect(a).toMatchObject({ media_ref: null, media_expires_at: null });
  });

  it.each([
    ['published', HALF_HOUR_AGO],
    ['failed', FUTURE],
    ['ready', TWO_HOURS_AGO],
    ['publishing', TWO_HOURS_AGO],
    ['ready', null],
    ['publishing', null],
  ])('leaves a %s post with expiry %s untouched', async (status, expiresAt) => {
    const a = post('a', status, expiresAt);

    expect(await sweepExpiredSlotMedia(database([a]).client, CUTOFF, 5)).toBe(0);
    expect(removed).toEqual([]);
    expect(a).toEqual(post('a', status, expiresAt));
  });

  it.each([
    ['ready', null],
    ['publishing', null],
    ['failed', FUTURE],
    ['published', HALF_HOUR_AGO],
  ])('keeps the video while another post is %s with expiry %s', async (status, expiresAt) => {
    const b = post('b', status, expiresAt);

    expect(await sweepExpiredSlotMedia(database([post('a', 'failed', TWO_HOURS_AGO), b]).client, CUTOFF, 5)).toBe(1);
    expect(removed).toEqual([]);
    expect(b).toEqual(post('b', status, expiresAt));
  });

  it('keeps the new media of a post whose media is replaced mid-sweep', async () => {
    const a = post('a', 'failed', TWO_HOURS_AGO);
    const replacement = { status: 'ready', media_ref: THUMBNAIL, media_expires_at: null };
    const { client } = database([a], false, (request) => {
      if (request === 'GET video_uploads') Object.assign(a, replacement);
    });

    await sweepExpiredSlotMedia(client, CUTOFF, 5);

    expect(removed).toEqual([VIDEO_PATH]);
    expect(a).toEqual(post('a', 'ready', null, { media_ref: THUMBNAIL }));
  });

  it('is harmless when two sweeps run at once', async () => {
    const a = post('a', 'published', TWO_HOURS_AGO);
    const b = post('b', 'ready', null, { media_ref: THUMBNAIL });
    const { client } = database([a, b]);

    await Promise.all([sweepExpiredSlotMedia(client, CUTOFF, 5), sweepExpiredSlotMedia(client, CUTOFF, 5)]);

    expect(new Set(removed)).toEqual(new Set([VIDEO_PATH]));
    expect(a).toMatchObject({ media_ref: null, media_expires_at: null });
    expect(b).toEqual(post('b', 'ready', null, { media_ref: THUMBNAIL }));
    expect(logger.error).not.toHaveBeenCalled();
  });
});
