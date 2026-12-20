import { describe, expect, it, vi } from 'vitest';
import { getNativeAdapter, type NativeAdapterDeps, type NativeEdit, type NativeTarget, type NativeTokenResolver } from '@/lib/native/adapter';
import type { NativeNetwork } from '@/lib/native/types';

const PUBLISH_AT = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
const NOW = new Date(PUBLISH_AT.getTime() - 9 * 24 * 60 * 60 * 1000);
const TOKEN = 'token-abc';

function fetchMock(): ReturnType<typeof vi.fn<typeof fetch>> {
  return vi.fn<typeof fetch>();
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const resolver: NativeTokenResolver = async () => TOKEN;

function deps(fetchImpl: ReturnType<typeof fetchMock>, resolveToken: NativeTokenResolver = resolver): NativeAdapterDeps {
  return { fetchImpl, resolveToken };
}

function target(network: NativeNetwork, remoteId: string, kind: 'video' | 'feed' = 'video'): NativeTarget {
  return { network, userId: 'user-1', accountId: 'acct-1', remoteId, kind };
}

function parseBody(raw: string): unknown {
  if (raw.startsWith('{')) return JSON.parse(raw);
  return new URLSearchParams(raw);
}

interface Recorded {
  url: string;
  init: RequestInit;
  headers: Record<string, string>;
  body: unknown;
}

function callOf(mock: ReturnType<typeof fetchMock>, index: number): Recorded {
  const [url, init] = mock.mock.calls[index] ?? [];
  const options = init ?? {};
  const headers = (options.headers ?? {}) as Record<string, string>;
  const raw = options.body;
  const body = typeof raw === 'string' ? parseBody(raw) : null;
  return { url: String(url), init: options, headers, body };
}

describe('the YouTube native adapter', () => {
  it('reschedules with the whole snippet and a private publish time', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(
      json({ items: [{ id: 'vid-1', snippet: { title: 'Old', description: 'Copy', categoryId: '28' }, status: { privacyStatus: 'private' } }] }),
    );
    mock.mockResolvedValueOnce(json({ id: 'vid-1' }));

    const edit: NativeEdit = { publishAt: PUBLISH_AT };
    const result = await getNativeAdapter('youtube', deps(mock)).update(target('youtube', 'vid-1'), edit, NOW);

    expect(result).toEqual({ ok: true, value: { publishAt: PUBLISH_AT } });
    const put = callOf(mock, 1);
    expect(put.url).toBe('https://www.googleapis.com/youtube/v3/videos?part=snippet,status');
    expect(put.init.method).toBe('PUT');
    expect(put.headers.Authorization).toBe('Bearer ' + TOKEN);
    expect((put.body as Record<string, unknown>).status).toMatchObject({
      privacyStatus: 'private',
      publishAt: PUBLISH_AT.toISOString(),
    });
  });

  it('sets the new thumbnail on the scheduled video after it rewrites the snippet', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(
      json({ items: [{ id: 'vid-1', snippet: { title: 'Old', description: 'Copy', categoryId: '28' }, status: { privacyStatus: 'private' } }] }),
    );
    mock.mockResolvedValueOnce(json({ id: 'vid-1' }));
    mock.mockResolvedValueOnce(json({ kind: 'youtube#thumbnailSetResponse' }));
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);

    const result = await getNativeAdapter('youtube', deps(mock)).update(
      target('youtube', 'vid-1'),
      { publishAt: PUBLISH_AT, description: 'Copy', thumbnail: { buffer: bytes, contentType: 'image/jpeg' } },
      NOW,
    );

    expect(result).toEqual({ ok: true, value: { publishAt: PUBLISH_AT } });
    const set = callOf(mock, 2);
    expect(set.url).toBe('https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=vid-1');
    expect(set.init.method).toBe('POST');
    expect(set.headers['Content-Type']).toBe('image/jpeg');
  });

  it('reports the thumbnail failure instead of claiming the edit succeeded', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(
      json({ items: [{ id: 'vid-1', snippet: { title: 'Old', description: 'Copy', categoryId: '28' }, status: { privacyStatus: 'private' } }] }),
    );
    mock.mockResolvedValueOnce(json({ id: 'vid-1' }));
    mock.mockResolvedValueOnce(json({ error: { message: 'forbidden' } }, 403));
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);

    const result = await getNativeAdapter('youtube', deps(mock)).update(
      target('youtube', 'vid-1'),
      { publishAt: PUBLISH_AT, thumbnail: { buffer: bytes, contentType: 'image/jpeg' } },
      NOW,
    );

    expect(result).toMatchObject({ ok: false, code: 'unauthorized' });
  });

  it('reads the status and the public URL of the video', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(json({ items: [{ id: 'vid-1', status: { privacyStatus: 'public' } }] }));

    const reading = await getNativeAdapter('youtube', deps(mock)).read(target('youtube', 'vid-1'));

    expect(reading).toEqual({ ok: true, value: { status: 'published', url: 'https://www.youtube.com/watch?v=vid-1' } });
  });

  it('removes the scheduled item and treats an already deleted video as removed', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(new Response(null, { status: 204 }));

    const removed = await getNativeAdapter('youtube', deps(mock)).remove(target('youtube', 'vid-1'));

    expect(removed).toEqual({ ok: true, value: { removed: true } });
    const call = callOf(mock, 0);
    expect(call.url).toBe('https://www.googleapis.com/youtube/v3/videos?id=vid-1');
    expect(call.init.method).toBe('DELETE');
  });

  it('reports a deleted video as removed even when YouTube answers 404', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(json({ error: { message: 'Video not found' } }, 404));

    expect(await getNativeAdapter('youtube', deps(mock)).remove(target('youtube', 'vid-1'))).toEqual({
      ok: true,
      value: { removed: true },
    });
  });

  it('can delete on the network and links the item', () => {
    const adapter = getNativeAdapter('youtube', deps(fetchMock()));
    expect(adapter.canDeleteRemote).toBe(true);
    expect(adapter.remoteUrl(target('youtube', 'vid-1'))).toBe('https://www.youtube.com/watch?v=vid-1');
  });

  it('turns a failing token lookup into an unauthorized result without the token', async () => {
    const resolveToken = async (): Promise<string> => {
      throw new Error('Social account not found for youtube/ch-1');
    };
    const result = await getNativeAdapter('youtube', { fetchImpl: fetchMock(), resolveToken }).read(target('youtube', 'vid-1'));
    expect(result.ok).toBe(false);
    expect(result).toMatchObject({ code: 'unauthorized' });
  });
});

describe('the Facebook native adapter', () => {
  it('refuses an update without the post text and says so', async () => {
    const mock = fetchMock();
    const result = await getNativeAdapter('facebook', deps(mock)).update(target('facebook', '1_2'), { publishAt: PUBLISH_AT }, NOW);
    expect(result).toMatchObject({ ok: false, code: 'unsupported' });
    expect(mock).not.toHaveBeenCalled();
  });

  it('posts the new schedule and text to the object', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(json({ id: '1_2' }));

    const result = await getNativeAdapter('facebook', deps(mock)).update(
      target('facebook', '1_2'),
      { publishAt: PUBLISH_AT, description: 'New copy' },
      NOW,
    );

    expect(result).toEqual({ ok: true, value: { publishAt: PUBLISH_AT } });
    const call = callOf(mock, 0);
    expect(call.url).toBe('https://graph.facebook.com/v23.0/1_2');
    const form = call.body as URLSearchParams;
    expect(form.get('scheduled_publish_time')).toBe(String(Math.floor(PUBLISH_AT.getTime() / 1000)));
    expect(form.get('description')).toBe('New copy');
  });

  it('reads a scheduled video as still scheduled', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(json({ published: false, status: { video_status: 'processing' } }));

    expect(await getNativeAdapter('facebook', deps(mock)).read(target('facebook', '1_2'))).toEqual({
      ok: true,
      value: { status: 'scheduled', url: null },
    });
  });

  it('reports that a scheduled item can be deleted, like every native network', () => {
    const adapter = getNativeAdapter('facebook', deps(fetchMock()));
    expect(adapter.canDeleteRemote).toBe(true);
    expect(adapter.remoteUrl(target('facebook', '1_2'))).toBe('https://www.facebook.com/1_2');
  });

  it('attempts the delete and reports a refused one as unsupported', async () => {
    const refused = fetchMock();
    refused.mockResolvedValueOnce(json({ error: { message: 'This post cannot be deleted' } }, 400));

    expect(await getNativeAdapter('facebook', deps(refused)).remove(target('facebook', '1_2'))).toEqual({
      ok: false,
      code: 'unsupported',
      message: 'This post cannot be deleted',
    });
    const call = callOf(refused, 0);
    expect(call.url).toBe('https://graph.facebook.com/v23.0/1_2');
    expect(call.init.method).toBe('DELETE');
  });
});

describe('the Fanvue native adapter', () => {
  it('patches the publish time and the text', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(json({ ok: true }));

    const result = await getNativeAdapter('fanvue', deps(mock)).update(
      target('fanvue', 'post-1'),
      { publishAt: PUBLISH_AT, title: 'Title', description: 'Copy' },
      NOW,
    );

    expect(result).toEqual({ ok: true, value: { publishAt: PUBLISH_AT } });
    const call = callOf(mock, 0);
    expect(call.url).toBe('https://api.fanvue.com/posts/post-1');
    expect(call.init.method).toBe('PATCH');
    expect(call.body).toMatchObject({ publishAt: PUBLISH_AT.toISOString(), text: 'Title\n\nCopy' });
  });

  it('reads the public URL once the post is visible', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(json({ isVisible: true, url: 'https://www.fanvue.com/posts/post-1' }));

    expect(await getNativeAdapter('fanvue', deps(mock)).read(target('fanvue', 'post-1'))).toEqual({
      ok: true,
      value: { status: 'published', url: 'https://www.fanvue.com/posts/post-1' },
    });
  });

  it('deletes the scheduled post on the network', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(new Response(null, { status: 204 }));

    const result = await getNativeAdapter('fanvue', deps(mock)).remove(target('fanvue', 'post-1'));

    expect(result).toEqual({ ok: true, value: { removed: true } });
    const call = callOf(mock, 0);
    expect(call.url).toBe('https://api.fanvue.com/posts/post-1');
    expect(call.init.method).toBe('DELETE');
  });

  it('can delete on the network and links the post', () => {
    const adapter = getNativeAdapter('fanvue', deps(fetchMock()));
    expect(adapter.canDeleteRemote).toBe(true);
    expect(adapter.remoteUrl(target('fanvue', 'post-1'))).toBe('https://www.fanvue.com/posts/post-1');
  });
});
