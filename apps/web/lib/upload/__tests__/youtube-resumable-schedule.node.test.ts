import { describe, it, expect, vi } from 'vitest';
import { uploadToCompletion } from '@/lib/upload/resumable/driver';
import { createYouTubeResumableUpload, youtubeInsertBody } from '@/lib/upload/resumable/youtube';
import type { YouTubeVideoMetadata } from '@/lib/youtube';

const SESSION_URI = 'https://upload.example/youtube/session-1';
const PUBLISH_AT = '2027-02-01T10:30:00.000Z';
const BYTES = new Blob([new Uint8Array([1, 2, 3])]);

const METADATA: YouTubeVideoMetadata = {
  snippet: { title: 'Title', description: 'Description', tags: ['tag'], categoryId: '28' },
  status: { privacyStatus: 'public', selfDeclaredMadeForKids: false, containsSyntheticMedia: false },
};

function fetchMock() {
  return vi.fn<typeof fetch>();
}

function sessionOpened(): Response {
  return new Response(null, { status: 200, headers: { Location: SESSION_URI } });
}

function callOf(mock: ReturnType<typeof fetchMock>, index: number): { url: string; init: RequestInit; body: unknown } {
  const [url, init] = mock.mock.calls[index] ?? [];
  const options = init ?? {};
  const body = typeof options.body === 'string' ? JSON.parse(options.body) : null;
  return { url: String(url), init: options, body };
}

function upload(mock: ReturnType<typeof fetchMock>, publishAt?: string) {
  return createYouTubeResumableUpload({
    accessToken: async () => 'tok-1',
    metadata: METADATA,
    contentType: 'video/mp4',
    fetchFn: mock,
    ...(publishAt === undefined ? {} : { publishAt }),
  });
}

describe('YouTube resumable insert with a publish time', () => {
  it('asks YouTube to keep the video private and publish it at the given time', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(sessionOpened());

    await upload(mock, PUBLISH_AT).start(BYTES);

    const start = callOf(mock, 0);
    expect(start.url).toBe(
      'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
    );
    expect(start.init.method).toBe('POST');
    expect(start.body).toEqual({
      snippet: METADATA.snippet,
      status: { privacyStatus: 'private', publishAt: PUBLISH_AT, selfDeclaredMadeForKids: false, containsSyntheticMedia: false },
    });
  });

  it('returns the video id the insert created as the remote id', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(sessionOpened());
    mock.mockResolvedValueOnce(
      new Response(JSON.stringify({ id: 'vid-123', status: { privacyStatus: 'private' } }), { status: 200 }),
    );

    const result = await uploadToCompletion(upload(mock, PUBLISH_AT), BYTES);

    expect(result).toEqual({ id: 'vid-123', url: 'https://www.youtube.com/watch?v=vid-123' });
    const insert = callOf(mock, 1);
    expect(insert.url).toBe(SESSION_URI);
    expect(insert.init.method).toBe('PUT');
  });

  it('leaves the metadata exactly as given when no publish time is set', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(sessionOpened());

    await upload(mock).start(BYTES);

    expect(callOf(mock, 0).body).toEqual(METADATA);
  });
});

describe('youtubeInsertBody', () => {
  it('returns the metadata unchanged without a publish time', () => {
    expect(youtubeInsertBody(METADATA)).toBe(METADATA);
  });

  it('leaves a private or unlisted video alone, because publishAt would make it public', () => {
    const privateVideo = { ...METADATA, status: { ...METADATA.status, privacyStatus: 'private' as const } };
    const unlisted = { ...METADATA, status: { ...METADATA.status, privacyStatus: 'unlisted' as const } };
    expect(youtubeInsertBody(privateVideo, PUBLISH_AT)).toBe(privateVideo);
    expect(youtubeInsertBody(unlisted, PUBLISH_AT)).toBe(unlisted);
  });

  it('does not mutate the metadata it was given', () => {
    youtubeInsertBody(METADATA, PUBLISH_AT);
    expect(METADATA.status).toEqual({
      privacyStatus: 'public',
      selfDeclaredMadeForKids: false,
      containsSyntheticMedia: false,
    });
  });
});
