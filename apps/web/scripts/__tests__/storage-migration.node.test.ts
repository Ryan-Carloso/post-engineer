import { describe, expect, it, vi } from 'vitest';
import {
  MAX_UPLOAD_BYTES,
  classifyVideosObject,
  findOrphanedUploads,
  formatReport,
  listAllObjects,
  parseArgs,
  r2KeyFor,
  runMigration,
} from '../storage-migration.mjs';
import { createClients, main } from '../migrate-storage-to-r2.mjs';
import { MAX_VIDEO_UPLOAD_BYTES } from '@/lib/contracts/upload-types';

interface FakeObject {
  size: number;
  type?: string;
  bytes?: number[];
}

function relativeToPrefix(path: string, prefix: string): string | null {
  if (prefix === '') return path;
  if (!path.startsWith(`${prefix}/`)) return null;
  return path.slice(prefix.length + 1);
}

function fakeSupabase(buckets: Record<string, Record<string, FakeObject>>, slots: unknown[] = []) {
  const removed: string[] = [];
  const supabase = {
    storage: {
      from(bucket: string) {
        return {
          async list(prefix: string, { limit, offset }: { limit: number; offset: number }) {
            const seen = new Map<string, boolean>();
            for (const path of Object.keys(buckets[bucket] ?? {})) {
              const inside = relativeToPrefix(path, prefix);
              if (inside === null) continue;
              const [head, ...rest] = inside.split('/');
              seen.set(head, rest.length === 0);
            }
            const entries = [...seen].map(([name, isFile]) => {
              const full = prefix === '' ? name : `${prefix}/${name}`;
              const object = buckets[bucket]?.[full];
              return isFile
                ? { name, id: `id-${full}`, metadata: { size: object?.size, mimetype: object?.type } }
                : { name, id: null, metadata: null };
            });
            return { data: entries.slice(offset, offset + limit), error: null };
          },
          async download(path: string) {
            const object = buckets[bucket]?.[path];
            return object === undefined
              ? { data: null, error: { message: 'Object not found' } }
              : { data: new Blob([new Uint8Array(object.bytes ?? Array.from({ length: object.size }, () => 1))]), error: null };
          },
          async remove(paths: string[]) {
            removed.push(...paths.map((path) => `${bucket}/${path}`));
            return { error: null };
          },
        };
      },
    },
    from() {
      return { select: () => ({ eq: async () => ({ data: slots, error: null }) }) };
    },
  };
  return { supabase, removed };
}

function fakeR2(initial: Record<string, number> = {}) {
  const store = new Map(Object.entries(initial));
  return {
    store,
    r2: {
      head: vi.fn(async (key: string) => (store.has(key) ? { size: store.get(key) as number } : null)),
      put: vi.fn(async (key: string, bytes: Uint8Array) => {
        store.set(key, bytes.byteLength);
      }),
    },
  };
}

const NOW = new Date('2026-12-06T00:00:00.000Z');
const ARCHIVE = 'user-1/persona-1/task-1/final-1.mp4';

describe('parseArgs', () => {
  it('is a dry run unless --apply is given', () => {
    expect(parseArgs([])).toEqual({ apply: false, deleteSource: false });
    expect(parseArgs(['--apply', '--delete-source'])).toEqual({ apply: true, deleteSource: true });
  });

  it('refuses --delete-source without --apply and unknown flags', () => {
    expect(() => parseArgs(['--delete-source'])).toThrow('--delete-source needs --apply');
    expect(() => parseArgs(['--nope'])).toThrow('unknown argument: --nope');
  });
});

describe('r2KeyFor and classifyVideosObject', () => {
  it('prefixes the personas and uploads areas and leaves videos keys alone', () => {
    expect(r2KeyFor('personas', 'u/p/photo.jpg')).toBe('personas/u/p/photo.jpg');
    expect(r2KeyFor('uploads', 'scheduled-media/u/a.jpg')).toBe('uploads/scheduled-media/u/a.jpg');
    expect(r2KeyFor('videos', 'u/direct-uploads/a.mp4')).toBe('u/direct-uploads/a.mp4');
    expect(() => r2KeyFor('other', 'x')).toThrow('unknown bucket other');
  });

  it('tells direct uploads from legacy engine archives', () => {
    expect(classifyVideosObject('u/direct-uploads/a.mp4')).toBe('direct-upload');
    expect(classifyVideosObject(ARCHIVE)).toBe('engine-archive');
    expect(classifyVideosObject('u/voiceover/task/final-1.mp4')).toBe('engine-archive');
    expect(classifyVideosObject('u/stray.mp4')).toBe('other');
  });
});

describe('findOrphanedUploads', () => {
  it('separates unreferenced objects from those only finished slots reference', () => {
    const slots = [
      { media_ref: 'live.jpg', status: 'ready', media_expires_at: null },
      { media_ref: 'done.jpg', status: 'published', media_expires_at: null },
      { media_ref: 'kept.jpg', status: 'failed', media_expires_at: '2026-12-10T00:00:00.000Z' },
      { media_ref: null, status: 'ready', media_expires_at: null },
    ];
    expect(findOrphanedUploads(['live.jpg', 'done.jpg', 'kept.jpg', 'lost.jpg'], slots, NOW)).toEqual({
      orphans: ['lost.jpg'],
      finishedOnly: ['done.jpg'],
    });
  });
});

describe('listAllObjects', () => {
  it('walks folders and pages', async () => {
    const files = Object.fromEntries(Array.from({ length: 150 }, (_, index) => [`u/p/${index}.jpg`, { size: 1 }]));
    const { supabase } = fakeSupabase({ personas: { ...files, 'top.jpg': { size: 2, type: 'image/jpeg' } } });
    const objects = await listAllObjects(supabase.storage, 'personas');
    expect(objects).toHaveLength(151);
    expect(objects.find((object) => object.path === 'top.jpg')).toEqual({ path: 'top.jpg', size: 2, contentType: 'image/jpeg' });
    expect(objects.find((object) => object.path === 'u/p/149.jpg')?.contentType).toBe('application/octet-stream');
  });

  it('fails loudly when a listing fails', async () => {
    const storage = { from: () => ({ list: async () => ({ data: null, error: { message: 'down' } }) }) };
    await expect(listAllObjects(storage, 'personas')).rejects.toThrow('listing personas/ failed: down');
  });
});

describe('runMigration', () => {
  const buckets = {
    personas: { 'u/p/photo.jpg': { size: 3, type: 'image/jpeg' } },
    uploads: { 'scheduled-media/u/a.jpg': { size: 4, type: 'image/jpeg' }, 'scheduled-media/u/orphan.jpg': { size: 5 } },
    videos: { [ARCHIVE]: { size: 7 }, 'u/direct-uploads/d.mp4': { size: 6, type: 'video/mp4' }, 'u/stray.mp4': { size: 1 } },
  };
  const slots = [{ media_ref: 'scheduled-media/u/a.jpg', status: 'ready', media_expires_at: null }];

  it('changes nothing in a dry run and reports every group', async () => {
    const { supabase, removed } = fakeSupabase(buckets, slots);
    const { r2, store } = fakeR2();
    const lines: string[] = [];
    const report = await runMigration({ supabase, r2, apply: false, deleteSource: false, now: NOW, log: (line: string) => lines.push(line) });
    expect(removed).toEqual([]);
    expect(store.size).toBe(0);
    expect(r2.put).not.toHaveBeenCalled();
    expect(report.copied.map((item: { action: string }) => item.action)).toEqual(['would-copy', 'would-copy', 'would-copy', 'would-copy']);
    expect(report.engineArchives).toEqual([{ path: ARCHIVE, size: 7, action: 'would-delete' }]);
    expect(report.unknown).toEqual(['u/stray.mp4']);
    expect(report.orphans).toEqual(['scheduled-media/u/orphan.jpg']);
    const text = formatReport(report, false);
    expect(text).toContain('DRY RUN');
    expect(text).toContain('legacy engine archives to delete: 1 (7 bytes)');
    expect(text).toContain('uploads/scheduled-media/u/orphan.jpg');
    expect(lines).toContain('personas: 1 objects');
  });

  it('copies under the prefixed keys, verifies sizes and deletes only the engine archives', async () => {
    const { supabase, removed } = fakeSupabase(buckets, slots);
    const { r2, store } = fakeR2();
    const report = await runMigration({ supabase, r2, apply: true, deleteSource: false, now: NOW, log: () => undefined });
    expect([...store.keys()].sort()).toEqual([
      'personas/u/p/photo.jpg',
      'u/direct-uploads/d.mp4',
      'uploads/scheduled-media/u/a.jpg',
      'uploads/scheduled-media/u/orphan.jpg',
    ]);
    expect(removed).toEqual([`videos/${ARCHIVE}`]);
    expect(report.engineArchives[0].action).toBe('deleted');
    expect(report.failed).toEqual([]);
    expect(formatReport(report, true)).toContain('APPLIED');
  });

  it('skips objects R2 already holds and deletes the source only with --delete-source', async () => {
    const { supabase, removed } = fakeSupabase({ personas: buckets.personas });
    const { r2 } = fakeR2({ 'personas/u/p/photo.jpg': 3 });
    const kept = await runMigration({ supabase, r2, apply: true, deleteSource: false, now: NOW, log: () => undefined });
    expect(kept.copied[0].action).toBe('already-in-r2');
    expect(r2.put).not.toHaveBeenCalled();
    expect(removed).toEqual([]);

    const gone = await runMigration({ supabase, r2, apply: true, deleteSource: true, now: NOW, log: () => undefined });
    expect(gone.copied[0].action).toBe('already-in-r2-source-deleted');
    expect(removed).toEqual(['personas/u/p/photo.jpg']);
  });

  it('never deletes a source whose copy did not verify, and reports the failure', async () => {
    const { supabase, removed } = fakeSupabase({ personas: buckets.personas });
    const { r2 } = fakeR2();
    r2.put.mockImplementation(async () => undefined);
    const report = await runMigration({ supabase, r2, apply: true, deleteSource: true, now: NOW, log: () => undefined });
    expect(removed).toEqual([]);
    expect(report.failed).toEqual([{ bucket: 'personas', path: 'u/p/photo.jpg', error: 'copy of personas/u/p/photo.jpg did not verify' }]);
    expect(formatReport(report, true)).toContain('failures: 1');
  });

  it('uses the shared maximum video upload size as its limit', () => {
    expect(MAX_UPLOAD_BYTES).toBe(MAX_VIDEO_UPLOAD_BYTES);
  });

  it('reports an object above the maximum upload size as failed without downloading it, then copies the next', async () => {
    const { supabase } = fakeSupabase({
      videos: {
        'u/direct-uploads/huge.mp4': { size: MAX_VIDEO_UPLOAD_BYTES + 1, type: 'video/mp4' },
        'u/direct-uploads/small.mp4': { size: 3, type: 'video/mp4' },
      },
    });
    const downloads: string[] = [];
    const original = supabase.storage.from as (bucket: string) => object;
    (supabase.storage as { from: unknown }).from = (bucket: string) => ({
      ...original(bucket),
      download: async (path: string) => {
        downloads.push(path);
        return { data: new Blob([new Uint8Array([1, 2, 3])]), error: null };
      },
    });
    const { r2, store } = fakeR2();
    const report = await runMigration({ supabase, r2, apply: true, deleteSource: true, now: NOW, log: () => undefined });
    expect(report.failed).toEqual([
      {
        bucket: 'videos',
        path: 'u/direct-uploads/huge.mp4',
        error: `object videos/u/direct-uploads/huge.mp4 is ${MAX_VIDEO_UPLOAD_BYTES + 1} bytes, above the maximum upload size of ${MAX_VIDEO_UPLOAD_BYTES} bytes`,
      },
    ]);
    expect(downloads).toEqual(['u/direct-uploads/small.mp4']);
    expect([...store.keys()]).toEqual(['u/direct-uploads/small.mp4']);
    expect(report.copied.map((item: { action: string }) => item.action)).toEqual(['copied-source-deleted']);
  });

  it('copies an object exactly at the maximum upload size as before', async () => {
    const { supabase } = fakeSupabase({
      videos: { 'u/direct-uploads/at-limit.mp4': { size: MAX_VIDEO_UPLOAD_BYTES, type: 'video/mp4' } },
    });
    const original = supabase.storage.from as (bucket: string) => object;
    (supabase.storage as { from: unknown }).from = (bucket: string) => ({
      ...original(bucket),
      download: async () => ({ data: { arrayBuffer: async () => new ArrayBuffer(MAX_VIDEO_UPLOAD_BYTES) }, error: null }),
    });
    const { r2, store } = fakeR2();
    const report = await runMigration({ supabase, r2, apply: true, deleteSource: false, now: NOW, log: () => undefined });
    expect(report.failed).toEqual([]);
    expect(report.copied).toEqual([{ bucket: 'videos', path: 'u/direct-uploads/at-limit.mp4', size: MAX_VIDEO_UPLOAD_BYTES, action: 'copied' }]);
    expect(store.get('u/direct-uploads/at-limit.mp4')).toBe(MAX_VIDEO_UPLOAD_BYTES);
  });

  it('reports a failed download and a failed source delete as failures', async () => {
    const missing = fakeSupabase({ personas: buckets.personas });
    const original = missing.supabase.storage.from as (bucket: string) => object;
    (missing.supabase.storage as { from: unknown }).from = (bucket: string) => ({ ...original(bucket), download: async () => ({ data: null, error: { message: 'boom' } }) });
    const first = await runMigration({ supabase: missing.supabase, r2: fakeR2().r2, apply: true, deleteSource: false, now: NOW, log: () => undefined });
    expect(first.failed[0].error).toBe('download personas/u/p/photo.jpg failed: boom');

    const stuck = fakeSupabase({ videos: { [ARCHIVE]: { size: 1 } } });
    const base = stuck.supabase.storage.from as (bucket: string) => object;
    (stuck.supabase.storage as { from: unknown }).from = (bucket: string) => ({ ...base(bucket), remove: async () => ({ error: { message: 'locked' } }) });
    const second = await runMigration({ supabase: stuck.supabase, r2: fakeR2().r2, apply: true, deleteSource: false, now: NOW, log: () => undefined });
    expect(second.failed[0].error).toBe(`delete videos/${ARCHIVE} failed: locked`);
  });
});

describe('the command', () => {
  it('refuses to start without every credential, naming them but never their values', async () => {
    await expect(createClients({ R2_SECRET_ACCESS_KEY: 'shh' })).rejects.toThrow(
      'missing environment: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, R2_ACCOUNT_ID, R2_ACCESS_KEY_ID',
    );
    await expect(main(['--apply'], {}, () => undefined)).rejects.toThrow('missing environment');
    await expect(main(['--delete-source'], {}, () => undefined)).rejects.toThrow('--delete-source needs --apply');
  });
});
