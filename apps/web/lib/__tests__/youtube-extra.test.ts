import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { mockList, mockGenerateAuthUrl, mockYoutube } = vi.hoisted(() => {
  const mockInsert = vi.fn();
  const mockList = vi.fn();
  const mockGenerateAuthUrl = vi.fn().mockReturnValue('https://accounts.google.com/o/oauth2/auth?state=x');
  const mockYoutube = vi.fn((opts: unknown) => ({
    __opts: opts,
    videos: { insert: mockInsert, list: mockList },
  }));
  return { mockList, mockGenerateAuthUrl, mockYoutube };
});

vi.mock('googleapis/build/src/apis/youtube/index.js', () => ({ youtube: mockYoutube }));

vi.mock('@/lib/logger', () => ({
  logger: {
    generateLogId: () => 'log-1',
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

import { getYouTubeClient, generateGoogleAuthUrl, uploadYouTubeVideo, getYouTubeVideoInfo } from '@/lib/youtube';

const fakeAuth = { generateAuthUrl: mockGenerateAuthUrl } as never;

describe('youtube generateGoogleAuthUrl', () => {
  it('generates an auth url with consent prompt', () => {
    const url = generateGoogleAuthUrl(fakeAuth);
    expect(url).toBe('https://accounts.google.com/o/oauth2/auth?state=x');
    expect(mockGenerateAuthUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        access_type: 'offline',
        prompt: 'consent',
        scope: expect.arrayContaining(['openid', 'profile', 'email']),
      }),
    );
  });

  it('requests yt-analytics.readonly and keeps every upload/read scope', () => {
    mockGenerateAuthUrl.mockClear();
    generateGoogleAuthUrl(fakeAuth);
    const options: unknown = mockGenerateAuthUrl.mock.calls[0]?.[0];
    const scope = typeof options === 'object' && options !== null && 'scope' in options ? options.scope : undefined;
    expect(scope).toEqual([
      'openid',
      'profile',
      'email',
      'https://www.googleapis.com/auth/userinfo.email',
      'https://www.googleapis.com/auth/userinfo.profile',
      'https://www.googleapis.com/auth/youtube.upload',
      'https://www.googleapis.com/auth/youtube.readonly',
      'https://www.googleapis.com/auth/youtube.force-ssl',
      'https://www.googleapis.com/auth/yt-analytics.readonly',
    ]);
  });

  it('passes state through when provided', () => {
    generateGoogleAuthUrl(fakeAuth, 'my-state');
    expect(mockGenerateAuthUrl).toHaveBeenCalledWith(
      expect.objectContaining({ state: 'my-state' }),
    );
  });
});

describe('youtube uploadYouTubeVideo with File', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uploads the bytes of a File with its own content type', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 200, headers: { Location: 'https://upload.example/s' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'file-yt-id' }), { status: 200 }));
    const file = new File([new Uint8Array([1, 2, 3])], 'video.mp4', { type: 'video/quicktime' });
    const metadata = { snippet: { title: 'T' }, status: { privacyStatus: 'public' as const } };
    const auth = { getAccessToken: async () => ({ token: 'tok' }) } as never;

    const result = await uploadYouTubeVideo(auth, file, metadata);

    expect(result).toEqual({ id: 'file-yt-id', url: 'https://www.youtube.com/watch?v=file-yt-id' });
    const startHeaders = (fetchMock.mock.calls[0] as [string, RequestInit])[1].headers as Record<string, string>;
    expect(startHeaders['X-Upload-Content-Type']).toBe('video/quicktime');
    expect(startHeaders['X-Upload-Content-Length']).toBe('3');
    const sent = (fetchMock.mock.calls[1] as [string, RequestInit])[1].body as Blob;
    expect([...new Uint8Array(await sent.arrayBuffer())]).toEqual([1, 2, 3]);
  });
});

describe('youtube getYouTubeVideoInfo', () => {
  beforeEach(() => {
    mockList.mockReset();
  });

  it('returns the first item when videos exist', async () => {
    mockList.mockResolvedValue({
      data: { items: [{ id: 'v1', snippet: {} }] },
    });
    const result = await getYouTubeVideoInfo(fakeAuth, 'v1');
    expect(result).toEqual({ id: 'v1', snippet: {} });
    expect(mockList).toHaveBeenCalledWith(
      expect.objectContaining({ id: ['v1'] }),
      { timeout: 15_000 },
    );
  });

  it('requests contentDetails so callers can read the video duration', async () => {
    mockList.mockResolvedValue({ data: { items: [{ id: 'v1' }] } });
    await getYouTubeVideoInfo(fakeAuth, 'v1');
    expect(mockList).toHaveBeenCalledWith(
      expect.objectContaining({ part: ['snippet', 'status', 'statistics', 'contentDetails'] }),
      { timeout: 15_000 },
    );
  });

  it('throws when no videos are found', async () => {
    mockList.mockResolvedValue({ data: { items: [] } });
    await expect(getYouTubeVideoInfo(fakeAuth, 'v1')).rejects.toThrow('Video not found');
  });
});

describe('youtube getYouTubeClient', () => {
  it('forwards auth to google.youtube', async () => {
    const client = await getYouTubeClient(fakeAuth);
    expect(client).toBeDefined();
    expect(mockYoutube).toHaveBeenCalledWith(
      expect.objectContaining({ version: 'v3', auth: fakeAuth }),
    );
  });
});
