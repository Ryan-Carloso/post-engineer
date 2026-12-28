import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { mockThumbSet, mockYoutube, mockList } = vi.hoisted(() => {
  const mockInsert = vi.fn().mockResolvedValue({
    data: { id: 'yt-123', snippet: { title: 't' } },
  });
  const mockList = vi.fn().mockResolvedValue({ data: { items: [] } });
  const mockThumbSet = vi.fn().mockResolvedValue({ data: {} });
  const mockYoutube = vi.fn(() => ({
    videos: { insert: mockInsert, list: mockList },
    thumbnails: { set: mockThumbSet },
  }));
  return { mockThumbSet, mockYoutube, mockList };
});

vi.mock('googleapis/build/src/apis/youtube/index.js', () => ({ youtube: mockYoutube }));

vi.mock('@/lib/logger', () => ({
  logger: {
    generateLogId: () => 'log-1',
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    logUploadProgress: vi.fn(),
  },
}));

import {
  getYouTubeClient,
  getYouTubeVideoStatistics,
  createVideoMetadata,
  uploadYouTubeVideo,
  setYouTubeThumbnail,
  type YouTubeUploadOptions,
} from '@/lib/youtube';
import { logger } from '@/lib/logger';

describe('getYouTubeClient', () => {
  it('calls google.youtube with version v3 and the provided auth', async () => {
    const fakeAuth = { setCredentials: vi.fn() } as never;
    const client = await getYouTubeClient(fakeAuth);

    expect(mockYoutube).toHaveBeenCalledWith(
      expect.objectContaining({ version: 'v3', auth: fakeAuth }),
    );
    expect(client).toBeDefined();
  });

  it('returns an object with videos and thumbnails', async () => {
    const fakeAuth = {} as never;
    const client = await getYouTubeClient(fakeAuth);
    expect(client.videos).toBeDefined();
    expect(client.thumbnails).toBeDefined();
  });
});

describe('createGoogleOAuth2Client', () => {
  const envBackup = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    process.env = { ...envBackup };
  });

  it('throws when GOOGLE_CLIENT_ID is missing', async () => {
    delete process.env.GOOGLE_CLIENT_ID;
    process.env.GOOGLE_CLIENT_SECRET = 'secret';
    process.env.GOOGLE_REDIRECT_URI = 'https://example.com/callback';

    const { createGoogleOAuth2Client } = await import('@/lib/youtube');
    await expect(createGoogleOAuth2Client()).rejects.toThrow(
      'GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set',
    );
  });

  it('throws when GOOGLE_CLIENT_SECRET is missing', async () => {
    process.env.GOOGLE_CLIENT_ID = 'id';
    delete process.env.GOOGLE_CLIENT_SECRET;
    process.env.GOOGLE_REDIRECT_URI = 'https://example.com/callback';

    const { createGoogleOAuth2Client } = await import('@/lib/youtube');
    await expect(createGoogleOAuth2Client()).rejects.toThrow(
      'GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set',
    );
  });

  it('throws when GOOGLE_REDIRECT_URI is missing', async () => {
    process.env.GOOGLE_CLIENT_ID = 'id';
    process.env.GOOGLE_CLIENT_SECRET = 'secret';
    delete process.env.GOOGLE_REDIRECT_URI;

    const { createGoogleOAuth2Client } = await import('@/lib/youtube');
    await expect(createGoogleOAuth2Client()).rejects.toThrow(
      'GOOGLE_REDIRECT_URI must be set',
    );
  });

  it('returns an OAuth2Client when all env vars are present', async () => {
    process.env.GOOGLE_CLIENT_ID = 'test-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
    process.env.GOOGLE_REDIRECT_URI = 'https://example.com/callback';

    const { createGoogleOAuth2Client } = await import('@/lib/youtube');
    const client = await createGoogleOAuth2Client();

    expect(client).toBeDefined();
    expect(typeof client.setCredentials).toBe('function');
  });

  it('calls logger.info with diagnostic info', async () => {
    process.env.GOOGLE_CLIENT_ID = 'test-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
    process.env.GOOGLE_REDIRECT_URI = 'https://example.com/callback';

    const { createGoogleOAuth2Client } = await import('@/lib/youtube');
    await createGoogleOAuth2Client();

    expect(logger.info).toHaveBeenCalledWith(
      expect.stringContaining('OAuth2Client'),
      expect.any(Object),
    );
  });
});

describe('createVideoMetadata', () => {
  it('transforms options into the correct YouTubeVideoMetadata structure', () => {
    const options: YouTubeUploadOptions = {
      title: 'My Video',
      description: 'A description',
      tags: ['tag1', 'tag2'],
      privacyStatus: 'unlisted',
      categoryId: '28',
    };

    const result = createVideoMetadata(options);

    expect(result).toEqual({
      snippet: {
        title: 'My Video',
        description: 'A description',
        tags: ['tag1', 'tag2'],
        categoryId: '28',
      },
      status: {
        privacyStatus: 'unlisted',
        selfDeclaredMadeForKids: false,
        containsSyntheticMedia: false,
      },
    });
  });

  it('marks the video as synthetic media only when aiLabel is set', () => {
    expect(createVideoMetadata({ title: 'T', aiLabel: true }).status.containsSyntheticMedia).toBe(true);
    expect(createVideoMetadata({ title: 'T', aiLabel: false }).status.containsSyntheticMedia).toBe(false);
    expect(createVideoMetadata({ title: 'T' }).status.containsSyntheticMedia).toBe(false);
  });

  it('omits absent optional fields and defaults the category and privacy', () => {
    const result = createVideoMetadata({ title: 'T' });

    expect(result.snippet.description).toBeUndefined();
    expect(result.snippet.tags).toBeUndefined();
    expect(result.snippet.categoryId).toBe('22');
    expect(result.status.privacyStatus).toBe('public');
  });

  it('defaults selfDeclaredMadeForKids to false', () => {
    const result = createVideoMetadata({ title: 'Kids Video' });
    expect(result.status.selfDeclaredMadeForKids).toBe(false);
  });

  it('handles empty tags array', () => {
    const result = createVideoMetadata({ title: 'T', tags: [] });
    expect(result.snippet.tags).toEqual([]);
  });
});

describe('uploadYouTubeVideo', () => {
  const fetchMock = vi.fn();
  const fakeAuth = { getAccessToken: vi.fn(async () => ({ token: 'tok-1' })) } as never;
  const metadata = {
    snippet: { title: 'T', description: '', tags: [] },
    status: { privacyStatus: 'public' as const },
  };
  const sessionResponse = () => new Response(null, { status: 200, headers: { Location: 'https://upload.example/session-1' } });
  const doneResponse = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns { id, url } on success', async () => {
    fetchMock.mockResolvedValueOnce(sessionResponse()).mockResolvedValueOnce(doneResponse({ id: 'yt-123' }));
    const result = await uploadYouTubeVideo(fakeAuth, Buffer.from('video-content'), metadata);

    expect(result).toEqual({ id: 'yt-123', url: 'https://www.youtube.com/watch?v=yt-123' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('throws when the API returns no video id', async () => {
    fetchMock.mockResolvedValueOnce(sessionResponse()).mockResolvedValueOnce(doneResponse({}));

    await expect(uploadYouTubeVideo(fakeAuth, Buffer.from('video-content'), metadata)).rejects.toThrow(
      'Failed to upload video - no video ID returned',
    );
  });

  it('throws on a rejected session with the reason and without the token', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { message: 'quota exceeded', errors: [{ reason: 'quotaExceeded' }] } }), { status: 403 }),
    );

    await expect(uploadYouTubeVideo(fakeAuth, Buffer.from('video-content'), metadata)).rejects.toThrow(
      /YouTube upload session failed \(HTTP 403: quotaExceeded: quota exceeded\)/,
    );
  });

  it('sends only the viewed bytes of a pooled Buffer with a non-zero byte offset', async () => {
    fetchMock.mockResolvedValueOnce(sessionResponse()).mockResolvedValueOnce(doneResponse({ id: 'yt-offset' }));
    const backing = Buffer.from([9, 9, 1, 2, 3, 9, 9]);
    const pooled = backing.subarray(2, 5);
    expect(pooled.byteOffset).not.toBe(0);

    await uploadYouTubeVideo(fakeAuth, pooled, metadata);

    const [, startInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((startInit.headers as Record<string, string>)['X-Upload-Content-Length']).toBe('3');
    const [, putInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    const sent = putInit.body as Blob;
    expect([...new Uint8Array(await sent.arrayBuffer())]).toEqual([1, 2, 3]);
  });

  it('wraps a Buffer in a zero-copy view of its memory instead of copying the bytes', async () => {
    const RealBlob = globalThis.Blob;
    const seenParts: BlobPart[][] = [];
    class CapturingBlob extends RealBlob {
      constructor(parts?: BlobPart[], options?: BlobPropertyBag) {
        super(parts, options);
        seenParts.push([...(parts ?? [])]);
      }
    }
    const backing = Buffer.from([9, 9, 4, 5, 6, 9, 9]);
    const pooled = backing.subarray(2, 5);
    vi.stubGlobal('Blob', CapturingBlob);
    try {
      fetchMock.mockResolvedValueOnce(sessionResponse()).mockResolvedValueOnce(doneResponse({ id: 'yt-view' }));
      await uploadYouTubeVideo(fakeAuth, pooled, metadata);
    } finally {
      vi.stubGlobal('Blob', RealBlob);
    }

    const views = seenParts.flat().filter((part): part is Uint8Array<ArrayBuffer> => part instanceof Uint8Array);
    const videoView = views.find((view) => view.byteLength === pooled.byteLength);
    expect(videoView).toBeDefined();
    expect(videoView?.buffer).toBe(backing.buffer);
    expect(videoView?.byteOffset).toBe(pooled.byteOffset);
    expect([...(videoView ?? [])]).toEqual([4, 5, 6]);
  });

  it('opens a resumable session with the metadata, then sends the bytes with the token', async () => {
    fetchMock.mockResolvedValueOnce(sessionResponse()).mockResolvedValueOnce(doneResponse({ id: 'yt-9' }));
    await uploadYouTubeVideo(fakeAuth, Buffer.from('test'), metadata);

    const [startUrl, startInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(startUrl).toContain('uploadType=resumable');
    expect(startUrl).toContain('part=snippet,status');
    expect(JSON.parse(String(startInit.body))).toEqual(metadata);
    expect((startInit.headers as Record<string, string>).Authorization).toBe('Bearer tok-1');
    const [putUrl, putInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(putUrl).toBe('https://upload.example/session-1');
    expect((putInit.headers as Record<string, string>)['Content-Range']).toBe('bytes 0-3/4');
  });
});

describe('setYouTubeThumbnail', () => {
  const fakeAuth = { setCredentials: vi.fn() } as never;

  beforeEach(() => {
    mockThumbSet.mockClear();
    mockThumbSet.mockResolvedValue({ data: {} });
  });

  it('sends the image bytes with their MIME type to thumbnails.set for the video', async () => {
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
    await setYouTubeThumbnail(fakeAuth, 'yt-123', { buffer: bytes, contentType: 'image/jpeg' });

    expect(mockThumbSet).toHaveBeenCalledTimes(1);
    expect(mockThumbSet.mock.calls[0][1]).toEqual({ timeout: 30_000, signal: expect.any(AbortSignal) });
    const request = mockThumbSet.mock.calls[0][0] as { videoId: string; media: { mimeType: string; body: AsyncIterable<Buffer> } };
    expect(request.videoId).toBe('yt-123');
    expect(request.media.mimeType).toBe('image/jpeg');
    const chunks: Buffer[] = [];
    for await (const chunk of request.media.body) chunks.push(Buffer.from(chunk));
    expect(Buffer.concat(chunks).equals(bytes)).toBe(true);
  });

  it('lets a YouTube refusal reach the caller instead of swallowing it', async () => {
    mockThumbSet.mockRejectedValueOnce(Object.assign(new Error('forbidden'), { code: 403 }));
    await expect(setYouTubeThumbnail(fakeAuth, 'yt-123', { buffer: Buffer.from([1]), contentType: 'image/png' })).rejects.toMatchObject({ code: 403 });
  });

  it('stops the thumbnail request when the invocation deadline aborts', async () => {
    const call = new AbortController();
    await setYouTubeThumbnail(
      fakeAuth,
      'yt-123',
      { buffer: Buffer.from([1]), contentType: 'image/png' },
      call.signal,
    );

    const options = mockThumbSet.mock.calls[0][1] as { timeout: number; signal: AbortSignal };
    expect(options.timeout).toBe(30_000);
    expect(options.signal.aborted).toBe(false);
    call.abort();
    expect(options.signal.aborted).toBe(true);
  });
});

describe('getYouTubeVideoStatistics', () => {
  it('reads the counts of many videos in one call', async () => {
    mockList.mockResolvedValueOnce({ data: { items: [{ id: 'a' }, { id: 'b' }] } });
    await expect(getYouTubeVideoStatistics({} as never, ['a', 'b'])).resolves.toHaveLength(2);
    expect(mockList).toHaveBeenLastCalledWith(
      { part: ['statistics'], id: ['a', 'b'], maxResults: 50 },
      expect.objectContaining({ timeout: expect.any(Number) }),
    );
  });

  it('fails when YouTube answers no list', async () => {
    mockList.mockResolvedValueOnce({ data: {} });
    await expect(getYouTubeVideoStatistics({} as never, ['a'])).rejects.toThrow('answered no items');
  });
});
