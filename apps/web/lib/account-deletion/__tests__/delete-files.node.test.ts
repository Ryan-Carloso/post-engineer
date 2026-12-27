import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.gen';
import { FakeBackend, listingXml } from './fake-backend';
import { deleteAccountFiles, hasAccountFiles } from '@/lib/account-deletion/delete-files';
import { parseR2Listing } from '@/lib/storage/r2-list';

const ANA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PREFIX = `${ANA}/`;

let backend: FakeBackend;
const client = () => backend.client as unknown as SupabaseClient<Database>;
const wipe = () => deleteAccountFiles(client(), ANA, () => undefined);

beforeEach(() => {
  vi.stubEnv('R2_ENDPOINT', 'https://r2.test');
  vi.stubEnv('R2_ACCESS_KEY_ID', 'AKIDEXAMPLE');
  vi.stubEnv('R2_SECRET_ACCESS_KEY', 'secret-example');
  backend = new FakeBackend();
  vi.stubGlobal('fetch', backend.fetch);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('parseR2Listing', () => {
  it('decodes named and numeric XML entities', () => {
    const xml = `<KeyCount>1</KeyCount><Key>${PREFIX}a&amp;lt;b&#39;c&#x41;&quot;.mp4</Key>`;
    expect(parseR2Listing(xml, PREFIX)).toEqual([`${PREFIX}a&lt;b'cA".mp4`]);
  });

  it.each([
    ['an error page', '<html>proxy error</html>', 'KeyCount missing'],
    ['a key count that differs', listingXml([`${PREFIX}a`], false, 2), 'KeyCount 2, 1 keys'],
    ['a truncated page without keys', listingXml([], true), 'truncated page has no keys'],
    ['an unknown entity', `<KeyCount>1</KeyCount><Key>${PREFIX}&nope;</Key>`, 'unknown XML entity'],
    ['a key of another user', listingXml(['someone-else/a.mp4']), 'outside the prefix'],
    ['a key that climbs out of the prefix', listingXml([`${PREFIX}../other/a.mp4`]), 'outside the prefix'],
  ])('refuses %s', (_name, xml, message) => {
    expect(() => parseR2Listing(xml, PREFIX)).toThrow(message);
  });
});

describe('deleteAccountFiles', () => {
  it('deletes nothing from a listing it cannot trust', async () => {
    backend.r2.add(`${PREFIX}a.mp4`);
    backend.listXml = () => listingXml([`${PREFIX}a.mp4`, 'someone-else/a.mp4']);
    await expect(wipe()).rejects.toThrow('outside the prefix');
    expect(backend.calls).not.toContain('r2 delete');
  });

  it('stops when deleted files keep coming back', async () => {
    backend.listXml = () => listingXml([`${PREFIX}a.mp4`]);
    await expect(wipe()).rejects.toThrow('no progress');
  });

  it('treats a removed legacy bucket as empty and any other storage error as a failure', async () => {
    backend.failures.set('list bucket videos', { message: 'Bucket not found', status: 404 });
    await expect(wipe()).resolves.toBeUndefined();
    backend.failures.set('list bucket videos', { message: 'timeout' });
    await expect(wipe()).rejects.toThrow('legacy storage list failed: timeout');
  });

  it('deletes nested legacy folders', async () => {
    ['a.mp4', 'p/t/one.mp4', 'p/t/two.mp4'].forEach((name) => backend.legacy.videos.add(PREFIX + name));
    await wipe();
    expect(backend.legacy.videos.size).toBe(0);
  });
});

describe('hasAccountFiles', () => {
  it.each([
    ['r2 video', () => backend.r2.add(`${PREFIX}a.mp4`)],
    ['r2 persona photo', () => backend.r2.add(`personas/${PREFIX}a.png`)],
    ['r2 scheduled image', () => backend.r2.add(`uploads/scheduled-media/${PREFIX}a.png`)],
    ['legacy image', () => backend.legacy.uploads.add(`scheduled-media/${PREFIX}a.png`)],
  ])('sees a %s', async (_name, add) => {
    await expect(hasAccountFiles(client(), ANA)).resolves.toBe(false);
    add();
    await expect(hasAccountFiles(client(), ANA)).resolves.toBe(true);
  });
});
