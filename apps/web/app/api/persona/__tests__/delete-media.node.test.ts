import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';

const h = vi.hoisted(() => ({
  tasks: [] as Array<() => Promise<unknown>>,
  removedFiles: [] as string[],
  imageRemovalError: null as { message: string } | null,
  syncMediaExpiry: vi.fn(async () => 'scheduled'),
  cancelNative: vi.fn(),
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (task: () => Promise<unknown>) => {
    h.tasks.push(task);
  },
}));
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));
vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession: vi.fn() }));
vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
vi.mock('@/lib/posthog-server', () => ({ getPostHogServer: vi.fn(() => null) }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock('@/lib/dispatch/dispatch', () => ({ syncSlotsDispatch: vi.fn(async () => []) }));
vi.mock('@/lib/dispatch/media-expiry', () => ({
  syncMediaExpiry: h.syncMediaExpiry,
  syncUploadExpiry: vi.fn(async () => 'scheduled'),
  syncSlotMediaExpiry: vi.fn(async () => 'scheduled'),
}));
vi.mock('@/lib/native/sync-actions', () => ({ cancelNativeOnSchedules: h.cancelNative }));
vi.mock('@/lib/rate-limit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/rate-limit')>()),
  applyRateLimit: vi.fn(async () => null),
}));
vi.mock('@/lib/storage/media-store', () => ({
  removeMedia: async (_area: string, paths: string[]) => {
    if (h.imageRemovalError === null) h.removedFiles.push(...paths);
    return { error: h.imageRemovalError };
  },
}));
vi.mock('@/lib/videos/upload-storage', () => ({
  createVideoUploadStorage: () => ({
    remove: async (paths: string[]) => {
      h.removedFiles.push(...paths);
      return { error: null };
    },
  }),
}));

import { DELETE } from '../route';
import { answerMediaFire } from '@/lib/dispatch/media-fire';
import { logger } from '@/lib/logger';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { createSupabaseVideoUploadStore, sweepExpiredVideoUploads } from '@/lib/videos/signed-upload';
import { createVideoUploadStorage } from '@/lib/videos/upload-storage';

const USER = 'user-1';
const STRANGER = 'user-2';
const PERSONA = '33333333-3333-4333-8333-333333333333';
const DAY_MS = 24 * 60 * 60 * 1000;

type Row = Record<string, string | string[] | null>;

function uuid(index: number): string {
  return `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
}

const VIDEO = uuid(1);
const THUMBNAIL = uuid(2);
const IMAGE = `scheduled-media/${USER}/a.jpg`;

function fileOf(id: string, userId = USER): string {
  return `${userId}/direct-uploads/${id}`;
}

function upload(id: string, fields: Row = {}): Row {
  return {
    id,
    user_id: USER,
    storage_path: fileOf(id),
    status: 'consumed',
    consumed_at: '2026-12-01T00:00:00.000Z',
    expires_at: '2026-12-02T00:00:00.000Z',
    ...fields,
  };
}

function post(id: string, fields: Row = {}): Row {
  const ref = fields.media_ref;
  return {
    id,
    schedule_id: 'schedule-1',
    user_id: USER,
    status: 'published',
    media_kind: null,
    media_ref: null,
    media_refs: typeof ref === 'string' ? [ref] : [],
    thumbnail_upload_id: null,
    ...fields,
  };
}

const videoPost = (id: string, fields: Row = {}) => post(id, { media_kind: 'upload', media_ref: VIDEO, ...fields });
const imagePost = (id: string, fields: Row = {}) => post(id, { media_kind: 'image', media_ref: IMAGE, ...fields });
const elsewhere = { schedule_id: 'schedule-2' };

function inList(value: string): string[] {
  return value.slice(value.indexOf('(') + 1, -1).split(',').map((item) => item.replace(/"/g, ''));
}

function holds(row: Row, column: string, condition: string): boolean {
  const actual = row[column];
  if (actual === null || actual === undefined) return false;
  if (Array.isArray(actual)) return condition.startsWith('ov.') && condition.slice(4, -1).split(',').some((ref) => actual.includes(ref));
  if (condition.startsWith('eq.')) return actual === condition.slice(3);
  if (condition.startsWith('gt.')) return actual > condition.slice(3);
  if (condition.startsWith('lte.')) return actual <= condition.slice(4);
  if (condition.startsWith('in.')) return inList(condition).includes(actual);
  throw new Error(`unexpected condition ${condition}`);
}

function selected(row: Row, params: URLSearchParams): boolean {
  return [...params].every(([column, condition]) => {
    if (['select', 'order', 'limit'].includes(column)) return true;
    if (column !== 'or') return holds(row, column, condition);
    return condition.slice(1, -2).split('),').some((term) => {
      const [name, list] = term.split('.in.(');
      return holds(row, name, `in.(${list})`);
    });
  });
}

interface Setup {
  posts: Row[];
  uploads?: Row[];
  fail?: string;
  failSkip?: number;
  failOnce?: { request: string; occurrence: number };
  returned?: number;
  lookupRows?: Row[];
}

function setup({ posts, uploads = [], fail, failSkip = 0, failOnce, returned, lookupRows }: Setup) {
  const tables: Record<string, Row[]> = {
    personas: [{ id: PERSONA, name: 'Ava', user_id: USER, photo_path: null }],
    schedules: [
      { id: 'schedule-1', persona_id: PERSONA, user_id: USER },
      { id: 'schedule-2', persona_id: 'persona-2', user_id: USER },
    ],
    scheduled_posts: posts,
    video_uploads: uploads,
  };
  const requests: string[] = [];
  const seen = new Map<string, number>();
  const answer: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const table = url.pathname.slice(url.pathname.lastIndexOf('/') + 1);
    const request = `${init?.method} ${table}`;
    requests.push(request);
    const occurrence = (seen.get(request) ?? 0) + 1;
    seen.set(request, occurrence);
    if (request === fail && occurrence > failSkip) return Response.json({ message: 'db down' }, { status: 400 });
    if (failOnce !== undefined && request === failOnce.request && occurrence === failOnce.occurrence) {
      return Response.json({ message: 'db down' }, { status: 400 });
    }
    const matched = tables[table].filter((row) => selected(row, url.searchParams));
    const total = matched.length;
    const ordered = url.searchParams.get('order')?.startsWith('id.')
      ? [...matched].sort((a, b) => String(a.id).localeCompare(String(b.id)))
      : matched;
    const limit = url.searchParams.get('limit');
    const rows = limit === null ? ordered.slice(0, 1000) : ordered.slice(0, Number(limit));
    if (init?.method === 'PATCH') {
      for (const row of matched) Object.assign(row, JSON.parse(String(init.body)));
    }
    if (init?.method === 'DELETE') tables[table] = tables[table].filter((row) => !matched.includes(row));
    if (request === 'GET scheduled_posts' && lookupRows !== undefined && occurrence > 1) {
      return Response.json(lookupRows);
    }
    if (new Headers(init?.headers).get('accept')?.includes('vnd.pgrst.object')) return Response.json(rows[0]);
    return Response.json(init?.method === 'DELETE' ? matched.slice(0, returned ?? 1000) : rows, {
      headers: { 'content-range': `0-0/${total}` },
    });
  };
  const client = createClient('http://localhost', 'key', { global: { fetch: answer } });
  vi.mocked(createSupabaseServerClient).mockResolvedValue(client);
  vi.mocked(createSupabaseServiceClient).mockReturnValue(client);
  return { tables, requests };
}

const deletePersona = () => DELETE(new Request(`http://localhost/api/persona?personaId=${PERSONA}`, { method: 'DELETE' }));

async function runBackground(): Promise<void> {
  for (const task of h.tasks.splice(0)) await task();
}

async function sweepAfter(ms: number): Promise<void> {
  await sweepExpiredVideoUploads(createSupabaseVideoUploadStore(), createVideoUploadStorage(), new Date(Date.now() + ms));
}

async function deleteAndSweep(status = 200): Promise<void> {
  expect((await deletePersona()).status).toBe(status);
  await runBackground();
  await sweepAfter(DAY_MS + 60_000);
}

beforeEach(() => {
  vi.clearAllMocks();
  h.tasks.length = 0;
  h.removedFiles.length = 0;
  h.imageRemovalError = null;
  h.cancelNative.mockResolvedValue(null);
  vi.mocked(requireSupabaseSession).mockResolvedValue({
    auth: { userId: USER, personaIds: null, accessToken: 'token' },
    error: null,
  } as never);
});

describe('stored files of a deleted persona', () => {
  it('removes the used video and thumbnail a day later and the image right after the response', async () => {
    const { tables } = setup({
      posts: [videoPost('a', { thumbnail_upload_id: THUMBNAIL }), imagePost('b', { status: 'failed' }), post('c')],
      uploads: [upload(VIDEO), upload(THUMBNAIL)],
    });

    expect((await deletePersona()).status).toBe(200);
    await runBackground();
    expect(h.removedFiles).toEqual([IMAGE]);
    expect(tables.video_uploads).toEqual([
      expect.objectContaining({ id: VIDEO, status: 'ready', consumed_at: null }),
      expect.objectContaining({ id: THUMBNAIL, status: 'ready', consumed_at: null }),
    ]);
    expect(h.syncMediaExpiry.mock.calls).toEqual([
      ['video_upload', VIDEO, tables.video_uploads[0].expires_at],
      ['video_upload', THUMBNAIL, tables.video_uploads[1].expires_at],
    ]);

    await sweepAfter(DAY_MS - 60_000);
    expect(h.removedFiles).toEqual([IMAGE]);
    await sweepAfter(DAY_MS + 60_000);
    expect(h.removedFiles).toEqual([IMAGE, fileOf(VIDEO), fileOf(THUMBNAIL)]);
    expect(tables.video_uploads).toEqual([]);
  });

  it('removes the video when its own expiry alarm fires', async () => {
    const { tables } = setup({ posts: [videoPost('a')], uploads: [upload(VIDEO)] });
    await deletePersona();
    await runBackground();

    const firedAt = new Date(String(tables.video_uploads[0].expires_at));
    expect(await answerMediaFire({ mediaKind: 'video_upload', id: VIDEO }, firedAt)).toBe('removed');
    expect(h.removedFiles).toEqual([fileOf(VIDEO)]);
  });

  it('answers before any file work starts', async () => {
    const { requests } = setup({ posts: [videoPost('a'), imagePost('b')], uploads: [upload(VIDEO)] });

    expect((await deletePersona()).status).toBe(200);
    expect(requests).toEqual([
      'GET personas',
      'GET schedules',
      'GET scheduled_posts',
      'DELETE scheduled_posts',
      'GET scheduled_posts',
      'GET scheduled_posts',
      'DELETE schedules',
      'DELETE personas',
    ]);
    expect(h.removedFiles).toEqual([]);
    expect(h.tasks).toHaveLength(1);

    requests.length = 0;
    await runBackground();
    expect(requests).toEqual(['GET scheduled_posts', 'PATCH video_uploads', 'GET scheduled_posts']);
  });

  it.each(['schedules', 'personas'])('still cleans up when the %s delete fails afterwards', async (table) => {
    setup({ posts: [videoPost('a'), imagePost('b')], uploads: [upload(VIDEO)], fail: `DELETE ${table}` });
    await deleteAndSweep(500);
    expect(h.removedFiles).toEqual([IMAGE, fileOf(VIDEO)]);
  });

  it('cleans more files than one lookup takes, each once', async () => {
    const ids = Array.from({ length: 120 }, (_, index) => uuid(index + 10));
    const images = ids.map((id) => `scheduled-media/${USER}/${id}.jpg`);
    const { tables, requests } = setup({
      posts: [
        ...ids.map((id) => videoPost(`v${id}`, { media_ref: id })),
        ...ids.map((id) => videoPost(`again${id}`, { media_ref: id })),
        ...images.map((path) => imagePost(`i${path}`, { media_ref: path })),
        videoPost('kept', { ...elsewhere, media_ref: ids[119] }),
        imagePost('kept-image', { ...elsewhere, media_ref: images[60] }),
      ],
      uploads: ids.map((id) => upload(id)),
    });
    expect((await deletePersona()).status).toBe(200);
    requests.length = 0;
    await runBackground();

    expect(tables.video_uploads.filter((row) => row.status === 'consumed').map((row) => row.id)).toEqual([ids[119]]);
    expect(h.removedFiles).toEqual(images.filter((_, index) => index !== 60));
    expect(requests.filter((request) => request === 'GET scheduled_posts')).toHaveLength(10);
    expect(requests.filter((request) => request === 'PATCH video_uploads')).toHaveLength(7);
  });

  it('releases media per batch, keeps a shared file while a later batch remains, and a retry finishes', async () => {
    const shared = `scheduled-media/${USER}/shared.jpg`;
    const unique = Array.from({ length: 99 }, (_, index) => `scheduled-media/${USER}/unique-${index}.jpg`);
    const { tables } = setup({
      posts: [
        imagePost('p000', { media_ref: shared }),
        ...unique.map((path, index) => imagePost(`p${String(index + 1).padStart(3, '0')}`, { media_ref: path })),
        imagePost('p100', { media_ref: shared }),
      ],
      failOnce: { request: 'DELETE scheduled_posts', occurrence: 2 },
    });

    expect((await deletePersona()).status).toBe(500);
    await runBackground();
    expect(h.removedFiles).toEqual(unique);
    expect(tables.scheduled_posts.map((row) => row.id)).toEqual(['p100']);
    expect(tables.personas).toHaveLength(1);
    expect(tables.schedules).toHaveLength(2);

    expect((await deletePersona()).status).toBe(200);
    await runBackground();
    expect(h.removedFiles).toEqual([...unique, shared]);
    expect(tables.scheduled_posts).toEqual([]);
    expect(tables.personas).toEqual([]);
  });
});

describe('stored files a persona delete must keep', () => {
  it.each(['pending', 'generating', 'ready', 'publishing', 'failed', 'published', 'expired', 'cancelled'])(
    'keeps files shared with a %s post of another persona',
    async (status) => {
      const { tables } = setup({
        posts: [
          videoPost('a', { thumbnail_upload_id: THUMBNAIL }),
          imagePost('b'),
          videoPost('c', { ...elsewhere, status, media_ref: THUMBNAIL, thumbnail_upload_id: VIDEO }),
          imagePost('d', { ...elsewhere, status }),
        ],
        uploads: [upload(VIDEO), upload(THUMBNAIL)],
      });
      const before = structuredClone(tables.video_uploads);
      await deleteAndSweep();
      expect(h.removedFiles).toEqual([]);
      expect(tables.video_uploads).toEqual(before);
    },
  );

  it.each<Row>([{ media_kind: 'upload', media_ref: VIDEO }, { thumbnail_upload_id: VIDEO }])(
    'keeps an upload another post holds only one way',
    async (fields) => {
      const { tables } = setup({ posts: [videoPost('a'), post('b', { ...elsewhere, ...fields })], uploads: [upload(VIDEO)] });
      await deleteAndSweep();
      expect(h.removedFiles).toEqual([]);
      expect(tables.video_uploads[0].status).toBe('consumed');
    },
  );

  it('keeps the upload and the image of another user', async () => {
    const { tables } = setup({
      posts: [videoPost('a'), imagePost('b', { media_ref: `scheduled-media/${STRANGER}/a.jpg` })],
      uploads: [upload(VIDEO, { user_id: STRANGER, storage_path: fileOf(VIDEO, STRANGER) })],
    });
    await deleteAndSweep();
    expect(h.removedFiles).toEqual([]);
    expect(tables.video_uploads[0].status).toBe('consumed');
  });

  it.each(['ready', 'pending'])('leaves a %s upload with the expiry it already has', async (status) => {
    const expires = new Date(Date.now() + 30 * DAY_MS).toISOString();
    const { tables } = setup({ posts: [videoPost('a')], uploads: [upload(VIDEO, { status, expires_at: expires })] });
    await deleteAndSweep();
    expect(h.removedFiles).toEqual([]);
    expect(tables.video_uploads[0]).toMatchObject({ status, expires_at: expires });
    expect(h.syncMediaExpiry).not.toHaveBeenCalled();
  });

  it('keeps the image of a post that was publishing, even when a finished post held it too', async () => {
    setup({ posts: [imagePost('a', { status: 'publishing' }), imagePost('b')] });
    await deleteAndSweep();
    expect(h.removedFiles).toEqual([]);
  });

  it('keeps everything when the shared check fails', async () => {
    const { tables } = setup({
      posts: [videoPost('a'), imagePost('b')],
      uploads: [upload(VIDEO)],
      fail: 'GET scheduled_posts',
      failSkip: 3,
    });
    expect((await deletePersona()).status).toBe(200);
    await runBackground();
    expect(h.removedFiles).toEqual([]);
    expect(tables.video_uploads[0].status).toBe('consumed');
    expect(logger.error).toHaveBeenCalledTimes(2);
  });

  it('keeps everything when the shared check comes back full', async () => {
    const { tables } = setup({
      posts: [videoPost('a'), imagePost('b')],
      uploads: [upload(VIDEO)],
      lookupRows: Array.from({ length: 1000 }, () => ({ media_ref: 'other', thumbnail_upload_id: null })),
    });
    await deletePersona();
    await runBackground();
    expect(h.removedFiles).toEqual([]);
    expect(tables.video_uploads[0].status).toBe('consumed');
  });

  it('keeps everything when a live native schedule refuses the delete', async () => {
    const { requests } = setup({ posts: [videoPost('a'), imagePost('b')], uploads: [upload(VIDEO)] });
    h.cancelNative.mockResolvedValue(NextResponse.json({ success: false }, { status: 409 }));
    await deleteAndSweep(409);
    expect(h.removedFiles).toEqual([]);
    expect(requests).not.toContain('PATCH video_uploads');
  });

  it('keeps everything when the posts could not be deleted', async () => {
    const { requests } = setup({
      posts: [videoPost('a'), imagePost('b')],
      uploads: [upload(VIDEO)],
      fail: 'DELETE scheduled_posts',
    });
    await deleteAndSweep(500);
    expect(h.removedFiles).toEqual([]);
    expect(requests).not.toContain('PATCH video_uploads');
  });

  it.each<Row>([
    { media_kind: 'upload', media_ref: VIDEO },
    { thumbnail_upload_id: VIDEO },
    { media_kind: 'upload', media_ref: uuid(3), media_refs: [uuid(3), VIDEO] },
  ])(
    'keeps an upload attached to a new post after the delete',
    async (fields) => {
      const { tables } = setup({ posts: [videoPost('a')], uploads: [upload(VIDEO)] });
      await deletePersona();
      await runBackground();
      tables.scheduled_posts.push(post('new', { ...elsewhere, status: 'ready', ...fields }));
      await sweepAfter(DAY_MS + 60_000);
      expect(h.removedFiles).toEqual([]);
      expect(tables.video_uploads[0].status).toBe('ready');
      expect(Date.parse(String(tables.video_uploads[0].expires_at))).toBeGreaterThan(Date.now() + DAY_MS);
    },
  );
});

describe('persona file cleanup failures', () => {
  it('logs an upload update or an image removal that failed and still answers success', async () => {
    setup({ posts: [videoPost('a'), imagePost('b')], uploads: [upload(VIDEO)], fail: 'PATCH video_uploads' });
    h.imageRemovalError = { message: 'storage down' };
    expect((await deletePersona()).status).toBe(200);
    await runBackground();
    expect(vi.mocked(logger.error).mock.calls.map(([message]) => message)).toEqual([
      '[persona-media] stored uploads could not be set to expire',
      '[persona-media] stored images could not be removed',
    ]);
    expect(h.syncMediaExpiry).not.toHaveBeenCalled();
  });

  it('warns when the database deleted more posts than it returned, and cleans only the returned ones', async () => {
    setup({ posts: [imagePost('a'), videoPost('b')], uploads: [upload(VIDEO)], returned: 1 });
    await deleteAndSweep();
    expect(h.removedFiles).toEqual([IMAGE]);
    expect(logger.warn).toHaveBeenCalledWith(
      '[api/persona] some deleted posts were not returned; their stored files stay',
      { persona_id: PERSONA, slotsDeleted: 2, returned: 1 },
    );
  });
});
