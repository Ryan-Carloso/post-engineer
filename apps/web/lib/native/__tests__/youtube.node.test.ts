import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import {
  YOUTUBE_WATCH_URL,
  buildYoutubeScheduleParams,
  deleteYoutubeScheduled,
  readYoutubeScheduledStatus,
  setYoutubeScheduledThumbnail,
  updateYoutubeScheduled,
} from '@/lib/native/youtube';
import type { YoutubeScheduledReading } from '@/lib/native/youtube';
import type { NativeFailureCode, NativeResult, NativeStatus } from '@/lib/native/types';
import type { YouTubeVideoMetadata } from '@/lib/youtube';

const NOW = new Date('2026-12-11T12:00:00.000Z');
const VIDEOS_URL = 'https://www.googleapis.com/youtube/v3/videos';
const THUMBNAILS_URL = 'https://www.googleapis.com/upload/youtube/v3/thumbnails/set';
const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const EXISTING_PUBLISH_AT = '2027-01-05T15:00:00.000Z';
const NEW_PUBLISH_AT = '2027-02-01T10:30:00.000Z';

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(NOW.getTime());
});

afterEach(() => {
  vi.restoreAllMocks();
});

const EXISTING_VIDEO = {
  id: 'vid-1',
  snippet: {
    title: 'Old title',
    description: 'Old description',
    tags: ['old', 'tags'],
    categoryId: '28',
  },
  status: {
    privacyStatus: 'private',
    publishAt: EXISTING_PUBLISH_AT,
    uploadStatus: 'uploaded',
    selfDeclaredMadeForKids: false,
  },
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function fetchMock() {
  return vi.fn<typeof fetch>();
}

function failureOf<T>(result: NativeResult<T>): { code: NativeFailureCode; message: string } {
  if (result.ok) throw new Error('expected a failure');
  return result;
}

function valueOf<T>(result: NativeResult<T>): T {
  if (!result.ok) throw new Error('expected a value, got ' + result.code + ': ' + result.message);
  return result.value;
}

interface Recorded {
  url: URL;
  init: RequestInit;
  headers: Record<string, string>;
  body: unknown;
}

function callOf(mock: ReturnType<typeof fetchMock>, index: number): Recorded {
  const [url, init] = mock.mock.calls[index] ?? [];
  const request = new URL(String(url));
  const options = init ?? {};
  const headers = (options.headers ?? {}) as Record<string, string>;
  const body = typeof options.body === 'string' ? JSON.parse(options.body) : null;
  return { url: request, init: options, headers, body };
}

function statusResponse(status: Record<string, unknown>): Response {
  return json({ items: [{ id: 'vid-1', status }] });
}

function readingOf(result: NativeResult<YoutubeScheduledReading>): YoutubeScheduledReading {
  return valueOf(result);
}

describe('updateYoutubeScheduled', () => {
  it('resends the whole snippet it read and sets private plus the ISO publishAt', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(json({ items: [EXISTING_VIDEO] }));
    mock.mockResolvedValueOnce(json({ id: 'vid-1' }));

    const result = await updateYoutubeScheduled({
      token: 'tok-1',
      videoId: 'vid-1',
      publishAt: '2027-02-01T10:30:00Z',
      title: 'New title',
      fetchImpl: mock,
    });

    expect(result).toEqual({ ok: true, value: { publishAt: NEW_PUBLISH_AT } });

    const read = callOf(mock, 0);
    expect(`${read.url.origin}${read.url.pathname}`).toBe(VIDEOS_URL);
    expect(read.url.searchParams.get('part')).toBe('snippet,status');
    expect(read.url.searchParams.get('id')).toBe('vid-1');
    expect(read.init.method).toBe('GET');
    expect(read.headers.Authorization).toBe('Bearer tok-1');

    const update = callOf(mock, 1);
    expect(`${update.url.origin}${update.url.pathname}`).toBe(VIDEOS_URL);
    expect(update.url.searchParams.get('part')).toBe('snippet,status');
    expect(update.init.method).toBe('PUT');
    expect(update.headers['Content-Type']).toBe('application/json; charset=UTF-8');
    expect(update.body).toEqual({
      id: 'vid-1',
      snippet: {
        title: 'New title',
        description: 'Old description',
        categoryId: '28',
        tags: ['old', 'tags'],
      },
      status: { selfDeclaredMadeForKids: false, privacyStatus: 'private', publishAt: NEW_PUBLISH_AT },
    });
  });

  it('keeps the current publish time and the untouched snippet fields when the edit only changes the text', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(json({ items: [EXISTING_VIDEO] }));
    mock.mockResolvedValueOnce(json({ id: 'vid-1' }));

    const result = await updateYoutubeScheduled({
      token: 'tok-1',
      videoId: 'vid-1',
      description: 'Fresh description',
      tags: [],
      fetchImpl: mock,
    });

    expect(result).toEqual({ ok: true, value: { publishAt: EXISTING_PUBLISH_AT } });
    expect(callOf(mock, 1).body).toEqual({
      id: 'vid-1',
      snippet: { title: 'Old title', description: 'Fresh description', categoryId: '28', tags: [] },
      status: { selfDeclaredMadeForKids: false, privacyStatus: 'private', publishAt: EXISTING_PUBLISH_AT },
    });
  });

  it('returns not_found when videos.list has no item for the id', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(json({ items: [] }));

    const failure = failureOf(await updateYoutubeScheduled({ token: 'tok-1', videoId: 'vid-1', fetchImpl: mock }));
    expect(failure.code).toBe('not_found');
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it('refuses a publish time in the past as window before touching the video', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(json({ items: [EXISTING_VIDEO] }));

    const failure = failureOf(
      await updateYoutubeScheduled({
        token: 'tok-1',
        videoId: 'vid-1',
        publishAt: '2020-01-01T00:00:00Z',
        fetchImpl: mock,
      }),
    );
    expect(failure.code).toBe('window');
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it('maps a 401 to unauthorized and never puts the token in the message', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(json({ error: { status: 'UNAUTHENTICATED', message: 'Bad token' } }, 401));

    const failure = failureOf(await updateYoutubeScheduled({ token: 'tok-1', videoId: 'vid-1', fetchImpl: mock }));
    expect(failure.code).toBe('unauthorized');
    expect(failure.message).not.toContain('tok-1');
    expect(failure.message).toContain('401');
  });

  it('maps a 403 quotaExceeded to transient because the quota window reopens without the user doing anything', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(
      json(
        {
          error: {
            message: 'The request cannot be completed because you have exceeded your quota.',
            errors: [{ reason: 'quotaExceeded' }],
          },
        },
        403,
      ),
    );

    const failure = failureOf(await updateYoutubeScheduled({ token: 'tok-1', videoId: 'vid-1', fetchImpl: mock }));
    expect(failure.code).toBe('transient');
  });

  it('maps any other 403 to unauthorized because the grant no longer covers the video', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(
      json({ error: { message: 'Forbidden', errors: [{ reason: 'videoForbidden' }] } }, 403),
    );

    const failure = failureOf(await updateYoutubeScheduled({ token: 'tok-1', videoId: 'vid-1', fetchImpl: mock }));
    expect(failure.code).toBe('unauthorized');
  });

  it('maps a 500 to transient', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(json({ error: { message: 'Backend error' } }, 500));

    const failure = failureOf(await updateYoutubeScheduled({ token: 'tok-1', videoId: 'vid-1', fetchImpl: mock }));
    expect(failure.code).toBe('transient');
  });

  it('maps a 400 that names publishAt to window so the caller can ask for another time', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(json({ items: [EXISTING_VIDEO] }));
    mock.mockResolvedValueOnce(
      json({ error: { message: 'The publishAt value is invalid', errors: [{ reason: 'invalidPublishAt' }] } }, 400),
    );

    const failure = failureOf(
      await updateYoutubeScheduled({
        token: 'tok-1',
        videoId: 'vid-1',
        publishAt: NEW_PUBLISH_AT,
        fetchImpl: mock,
      }),
    );
    expect(failure.code).toBe('window');
  });

  it('maps a malformed list body to transient', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(new Response('not json', { status: 200 }));

    const failure = failureOf(await updateYoutubeScheduled({ token: 'tok-1', videoId: 'vid-1', fetchImpl: mock }));
    expect(failure.code).toBe('transient');
    expect(failure.message).toContain('not JSON');
  });

  it('maps an aborted request to transient', async () => {
    const mock = fetchMock();
    mock.mockRejectedValueOnce(new DOMException('The operation was aborted.', 'AbortError'));

    const failure = failureOf(await updateYoutubeScheduled({ token: 'tok-1', videoId: 'vid-1', fetchImpl: mock }));
    expect(failure.code).toBe('transient');
    expect(failure.message).toContain('aborted');
  });

  it('bounds the call with the caller signal', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(json({ items: [] }));
    const controller = new AbortController();

    await updateYoutubeScheduled({
      token: 'tok-1',
      videoId: 'vid-1',
      fetchImpl: mock,
      signal: controller.signal,
    });

    const { init } = callOf(mock, 0);
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.signal?.aborted).toBe(false);
    controller.abort();
    expect(init.signal?.aborted).toBe(true);
  });
});

describe('deleteYoutubeScheduled', () => {
  it('deletes the video by id and accepts the empty 204 answer', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(new Response(null, { status: 204 }));

    const result = await deleteYoutubeScheduled({ token: 'tok-1', videoId: 'vid-1', fetchImpl: mock });
    expect(result).toEqual({ ok: true, value: { videoId: 'vid-1' } });

    const call = callOf(mock, 0);
    expect(`${call.url.origin}${call.url.pathname}`).toBe(VIDEOS_URL);
    expect(call.url.searchParams.get('id')).toBe('vid-1');
    expect(call.init.method).toBe('DELETE');
    expect(call.headers.Authorization).toBe('Bearer tok-1');
  });

  it('returns not_found for a 404 so the caller can treat the delete as done', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(json({ error: { message: 'Video not found' } }, 404));

    const failure = failureOf(await deleteYoutubeScheduled({ token: 'tok-1', videoId: 'vid-1', fetchImpl: mock }));
    expect(failure.code).toBe('not_found');
  });

  it('maps a 500 to transient', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(json({ error: { message: 'Backend error' } }, 500));

    const failure = failureOf(await deleteYoutubeScheduled({ token: 'tok-1', videoId: 'vid-1', fetchImpl: mock }));
    expect(failure.code).toBe('transient');
  });

  it('maps a network error to transient', async () => {
    const mock = fetchMock();
    mock.mockRejectedValueOnce(new TypeError('fetch failed'));

    const failure = failureOf(await deleteYoutubeScheduled({ token: 'tok-1', videoId: 'vid-1', fetchImpl: mock }));
    expect(failure.code).toBe('transient');
    expect(failure.message).toBe('fetch failed');
  });
});

describe('readYoutubeScheduledStatus', () => {
  it('reports published with the watch url once YouTube flipped the video public', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(statusResponse({ privacyStatus: 'public', publishAt: EXISTING_PUBLISH_AT }));

    const result = await readYoutubeScheduledStatus({ token: 'tok-1', videoId: 'vid-1', fetchImpl: mock });
    expect(result).toEqual({
      ok: true,
      value: { status: 'published', url: YOUTUBE_WATCH_URL + 'vid-1', publishAt: EXISTING_PUBLISH_AT },
    });

    const call = callOf(mock, 0);
    expect(call.url.searchParams.get('part')).toBe('status');
    expect(call.url.searchParams.get('id')).toBe('vid-1');
  });

  it('does not treat unlisted as the public flip publishAt performs', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(statusResponse({ privacyStatus: 'unlisted' }));

    const reading = readingOf(await readYoutubeScheduledStatus({ token: 'tok-1', videoId: 'vid-1', fetchImpl: mock }));
    expect(reading.status).toBe('pending');
    expect(reading.url).toBeNull();
  });

  it('reports scheduled while the publish time is still ahead', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(statusResponse({ privacyStatus: 'private', publishAt: '2999-01-01T00:00:00.000Z' }));

    const reading = readingOf(await readYoutubeScheduledStatus({ token: 'tok-1', videoId: 'vid-1', fetchImpl: mock }));
    expect(reading).toEqual({ status: 'scheduled', url: null, publishAt: '2999-01-01T00:00:00.000Z' });
  });

  it('reports pending when the publish time passed but YouTube has not flipped the video yet', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(statusResponse({ privacyStatus: 'private', publishAt: '2020-01-01T00:00:00.000Z' }));

    const reading = readingOf(await readYoutubeScheduledStatus({ token: 'tok-1', videoId: 'vid-1', fetchImpl: mock }));
    expect(reading.status).toBe('pending');
    expect(reading.url).toBeNull();
  });

  it('reports missing when the video is no longer there', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(json({ items: [] }));

    const reading = readingOf(await readYoutubeScheduledStatus({ token: 'tok-1', videoId: 'vid-1', fetchImpl: mock }));
    const status: NativeStatus = reading.status;
    expect(status).toBe('missing');
    expect(reading.publishAt).toBeNull();
  });

  it('maps a video entry without a status object to transient', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(json({ items: [{ id: 'vid-1' }] }));

    const failure = failureOf(
      await readYoutubeScheduledStatus({ token: 'tok-1', videoId: 'vid-1', fetchImpl: mock }),
    );
    expect(failure.code).toBe('transient');
  });

  it('maps a 401 to unauthorized', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(json({ error: { message: 'Invalid Credentials' } }, 401));

    const failure = failureOf(
      await readYoutubeScheduledStatus({ token: 'tok-1', videoId: 'vid-1', fetchImpl: mock }),
    );
    expect(failure.code).toBe('unauthorized');
  });
});

describe('buildYoutubeScheduleParams', () => {
  const metadata: YouTubeVideoMetadata = {
    snippet: { title: 'Title', description: 'Description', tags: ['tag'], categoryId: '28' },
    status: { privacyStatus: 'public', selfDeclaredMadeForKids: false, containsSyntheticMedia: true },
  };

  it('forces a private insert with the ISO publishAt and keeps the rest of the metadata', () => {
    const result = buildYoutubeScheduleParams({ publishAt: '2027-02-01T10:30:00Z', metadata });

    expect(result).toEqual({
      ok: true,
      value: {
        publishAt: NEW_PUBLISH_AT,
        metadata: {
          snippet: metadata.snippet,
          status: {
            privacyStatus: 'private',
            publishAt: NEW_PUBLISH_AT,
            selfDeclaredMadeForKids: false,
            containsSyntheticMedia: true,
          },
        },
      },
    });
  });

  it('rejects a publish time in the past as window', () => {
    const failure = failureOf(buildYoutubeScheduleParams({ publishAt: '2020-01-01T00:00:00Z', metadata }));
    expect(failure.code).toBe('window');
  });

  it('rejects an unparseable publish time as window', () => {
    const failure = failureOf(buildYoutubeScheduleParams({ publishAt: 'tomorrow-ish', metadata }));
    expect(failure.code).toBe('window');
  });
});

describe('setYoutubeScheduledThumbnail', () => {
  it('posts the image bytes to thumbnails.set with the token and the image content type', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(json({ kind: 'youtube#thumbnailSetResponse' }));

    const result = await setYoutubeScheduledThumbnail({
      token: 'tok-1',
      videoId: 'vid-1',
      thumbnail: { buffer: JPEG_BYTES, contentType: 'image/jpeg' },
      fetchImpl: mock,
    });

    expect(result).toEqual({ ok: true, value: { videoId: 'vid-1' } });
    const set = callOf(mock, 0);
    expect(`${set.url.origin}${set.url.pathname}`).toBe(THUMBNAILS_URL);
    expect(set.url.searchParams.get('videoId')).toBe('vid-1');
    expect(set.init.method).toBe('POST');
    expect(set.headers.Authorization).toBe('Bearer tok-1');
    expect(set.headers['Content-Type']).toBe('image/jpeg');
    expect(Buffer.from(set.init.body as Uint8Array).equals(JPEG_BYTES)).toBe(true);
  });

  it('rejects bytes that are not the declared image type, without calling YouTube', async () => {
    const mock = fetchMock();

    const failure = failureOf(
      await setYoutubeScheduledThumbnail({
        token: 'tok-1',
        videoId: 'vid-1',
        thumbnail: { buffer: JPEG_BYTES, contentType: 'image/png' },
        fetchImpl: mock,
      }),
    );

    expect(failure.code).toBe('rejected');
    expect(mock).not.toHaveBeenCalled();
  });

  it('maps a 403 to unauthorized so the caller can show the channel warning', async () => {
    const mock = fetchMock();
    mock.mockResolvedValueOnce(json({ error: { message: 'forbidden' } }, 403));

    const failure = failureOf(
      await setYoutubeScheduledThumbnail({
        token: 'tok-1',
        videoId: 'vid-1',
        thumbnail: { buffer: JPEG_BYTES, contentType: 'image/jpeg' },
        fetchImpl: mock,
      }),
    );

    expect(failure.code).toBe('unauthorized');
  });
});
