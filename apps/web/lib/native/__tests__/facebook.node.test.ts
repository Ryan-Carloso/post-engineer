import { describe, it, expect } from 'vitest';
import {
  deleteFacebookScheduled,
  facebookScheduleParams,
  facebookScheduleUrl,
  readFacebookScheduledStatus,
  updateFacebookScheduled,
} from '@/lib/native/facebook';
import type { FacebookScheduleKind } from '@/lib/native/facebook';
import type { NativeFailureCode, NativeStatus } from '@/lib/native/types';

const GRAPH = 'https://graph.facebook.com/v23.0';
const TOKEN = 'page-token-eaab';
const VIDEO_ID = 'vid-1';
const FEED_ID = '111_222';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const TOMORROW = new Date('2026-01-16T12:00:00.000Z');
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const VIDEO: FacebookScheduleKind = 'video';
const FEED: FacebookScheduleKind = 'feed';
const POST = 'POST';
const WINDOW: NativeFailureCode = 'window';
const UNSUPPORTED: NativeFailureCode = 'unsupported';
const NOT_FOUND: NativeFailureCode = 'not_found';
const UNAUTHORIZED: NativeFailureCode = 'unauthorized';
const TRANSIENT: NativeFailureCode = 'transient';
const PUBLISHED: NativeStatus = 'published';
const SCHEDULED: NativeStatus = 'scheduled';
const PENDING: NativeStatus = 'pending';
const MISSING: NativeStatus = 'missing';
const VIDEO_URL = `${GRAPH}/${VIDEO_ID}?fields=status%7Bvideo_status%7D%2Cpublished%2Cpermalink_url`;
const FEED_URL = `${GRAPH}/${FEED_ID}?fields=is_published%2Cpermalink_url`;

interface CapturedCall {
  url: string;
  method: string;
  body: string | null;
  authorization: string | null;
}

interface Answer {
  status?: number;
  body?: unknown;
}

function stub(answer: Answer = {}): { fetchImpl: typeof fetch; calls: CapturedCall[] } {
  const calls: CapturedCall[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    calls.push({
      url: String(input),
      method: init?.method ?? 'GET',
      body: typeof init?.body === 'string' ? init.body : null,
      authorization: new Headers(init?.headers).get('authorization'),
    });
    return new Response(JSON.stringify(answer.body === undefined ? {} : answer.body), { status: answer.status ?? 200 });
  };
  return { fetchImpl, calls };
}

function neverAnswers(captured: { signal: AbortSignal | null }): typeof fetch {
  return (_input, init) =>
    new Promise<Response>((_resolve, reject) => {
      captured.signal = init?.signal ?? null;
      init?.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')));
    });
}

function throwing(error: unknown): typeof fetch {
  const failure = error instanceof Error ? error : new Error(String(error));
  return async () => {
    throw failure;
  };
}

describe('facebookScheduleParams', () => {
  it('refuses a video 9 minutes 59 seconds ahead', () => {
    const publishAt = new Date(NOW.getTime() + 10 * MINUTE_MS - 1000);
    expect(facebookScheduleParams({ kind: VIDEO, publishAt, now: NOW })).toEqual({
      ok: false,
      code: WINDOW,
      message: expect.stringContaining('10 minutes'),
    });
  });

  it('schedules a video exactly 10 minutes ahead as unpublished unix seconds on the videos edge', () => {
    const publishAt = new Date(NOW.getTime() + 10 * MINUTE_MS);
    expect(facebookScheduleParams({ kind: VIDEO, publishAt, now: NOW })).toEqual({
      ok: true,
      value: { edge: 'videos', published: false, scheduled_publish_time: 1768479000 },
    });
  });

  it('schedules a video exactly 6 months ahead and refuses one second more', () => {
    const limit = new Date('2026-07-15T12:00:00.000Z');
    expect(facebookScheduleParams({ kind: VIDEO, publishAt: limit, now: NOW })).toMatchObject({ ok: true });
    expect(facebookScheduleParams({ kind: VIDEO, publishAt: new Date(limit.getTime() + 1000), now: NOW }))
      .toMatchObject({ ok: false, code: WINDOW });
  });

  it('clamps the 6-month limit to the last day of a shorter month', () => {
    const endOfAugust = new Date('2026-08-31T12:00:00.000Z');
    const february = new Date('2027-02-28T12:00:00.000Z');
    expect(facebookScheduleParams({ kind: VIDEO, publishAt: february, now: endOfAugust })).toMatchObject({ ok: true });
    expect(facebookScheduleParams({ kind: VIDEO, publishAt: new Date('2027-03-01T00:00:00.000Z'), now: endOfAugust }))
      .toMatchObject({ ok: false, code: WINDOW });
  });

  it('schedules a feed post exactly 30 days ahead on the feed edge', () => {
    const publishAt = new Date(NOW.getTime() + 30 * DAY_MS);
    expect(facebookScheduleParams({ kind: FEED, publishAt, now: NOW })).toEqual({
      ok: true,
      value: { edge: 'feed', published: false, scheduled_publish_time: 1768478400 + 2592000 },
    });
  });

  it('refuses a feed post 30 days and one second ahead', () => {
    const publishAt = new Date(NOW.getTime() + 30 * DAY_MS + 1000);
    expect(facebookScheduleParams({ kind: FEED, publishAt, now: NOW })).toMatchObject({ ok: false, code: WINDOW });
  });

  it('never schedules a photo on the network', () => {
    const publishAt = new Date(NOW.getTime() + 10 * MINUTE_MS);
    expect(facebookScheduleParams({ kind: 'photo', publishAt, now: NOW }))
      .toMatchObject({ ok: false, code: UNSUPPORTED });
  });

  it('refuses a publish time in the past', () => {
    expect(facebookScheduleParams({ kind: VIDEO, publishAt: new Date(NOW.getTime() - MINUTE_MS), now: NOW }))
      .toMatchObject({ ok: false, code: WINDOW });
  });
});

describe('facebookScheduleUrl', () => {
  it('sends a video to the graph-video videos edge of the page', () => {
    expect(facebookScheduleUrl('111', VIDEO)).toBe('https://graph-video.facebook.com/v23.0/111/videos');
  });

  it('sends a feed post to the feed edge of the page', () => {
    expect(facebookScheduleUrl('111', FEED)).toBe(`${GRAPH}/111/feed`);
  });
});

describe('updateFacebookScheduled', () => {
  it('attempts the edit the Graph docs do not document: posts the new time and description to the item id', async () => {
    const { fetchImpl, calls } = stub();
    const result = await updateFacebookScheduled({
      pageAccessToken: TOKEN,
      itemId: VIDEO_ID,
      kind: VIDEO,
      publishAt: TOMORROW,
      now: NOW,
      message: 'a new caption',
      fetchImpl,
    });

    expect(result).toEqual({ ok: true, value: { publishAt: TOMORROW } });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({
      url: `${GRAPH}/${VIDEO_ID}`,
      method: POST,
      body: 'scheduled_publish_time=1768564800&description=a+new+caption',
      authorization: `Bearer ${TOKEN}`,
    });
  });

  it('sends message instead of description to a scheduled feed post', async () => {
    const { fetchImpl, calls } = stub();
    await updateFacebookScheduled({
      pageAccessToken: TOKEN,
      itemId: FEED_ID,
      kind: FEED,
      publishAt: TOMORROW,
      now: NOW,
      message: 'new copy',
      fetchImpl,
    });

    expect(calls[0].url).toBe(`${GRAPH}/${FEED_ID}`);
    expect(calls[0].body).toBe('scheduled_publish_time=1768564800&message=new+copy');
  });

  it('hands a refused edit back to the UI as unsupported, the expected answer until a preview test proves the edge accepts edits', async () => {
    const { fetchImpl } = stub({
      status: 400,
      body: { error: { message: 'Object does not support this operation', code: 100, error_subcode: 33 } },
    });
    const result = await updateFacebookScheduled({
      pageAccessToken: TOKEN,
      itemId: VIDEO_ID,
      kind: VIDEO,
      publishAt: TOMORROW,
      now: NOW,
      message: 'a new caption',
      fetchImpl,
    });

    expect(result).toEqual({
      ok: false,
      code: UNSUPPORTED,
      message: 'Object does not support this operation',
    });
  });

  it('reports a deleted item as not_found', async () => {
    const { fetchImpl } = stub({ status: 404, body: { error: { message: 'Unsupported get request.', code: 100 } } });
    const result = await updateFacebookScheduled({
      pageAccessToken: TOKEN,
      itemId: VIDEO_ID,
      kind: VIDEO,
      publishAt: TOMORROW,
      now: NOW,
      message: 'a new caption',
      fetchImpl,
    });

    expect(result).toMatchObject({ ok: false, code: NOT_FOUND });
  });

  it('reports error code 190 as unauthorized', async () => {
    const { fetchImpl } = stub({ status: 400, body: { error: { message: 'Invalid OAuth access token.', code: 190 } } });
    const result = await updateFacebookScheduled({
      pageAccessToken: TOKEN,
      itemId: VIDEO_ID,
      kind: VIDEO,
      publishAt: TOMORROW,
      now: NOW,
      message: 'a new caption',
      fetchImpl,
    });

    expect(result).toMatchObject({ ok: false, code: UNAUTHORIZED });
  });

  it('reports the rate limit codes 4 and 17 as transient', async () => {
    for (const code of [4, 17]) {
      const { fetchImpl } = stub({ status: 400, body: { error: { message: 'Application request limit reached', code } } });
      const result = await updateFacebookScheduled({
        pageAccessToken: TOKEN,
        itemId: VIDEO_ID,
        kind: VIDEO,
        publishAt: TOMORROW,
        now: NOW,
        message: 'a new caption',
        fetchImpl,
      });
      expect(result).toMatchObject({ ok: false, code: TRANSIENT });
    }
  });

  it('refuses a publish time outside the window without calling Facebook', async () => {
    const { fetchImpl, calls } = stub();
    const result = await updateFacebookScheduled({
      pageAccessToken: TOKEN,
      itemId: VIDEO_ID,
      kind: VIDEO,
      publishAt: new Date(NOW.getTime() + 6 * MINUTE_MS),
      now: NOW,
      message: 'a new caption',
      fetchImpl,
    });

    expect(result).toMatchObject({ ok: false, code: WINDOW });
    expect(calls).toHaveLength(0);
  });
});

describe('deleteFacebookScheduled', () => {
  it('deletes the scheduled object on the page id', async () => {
    const { fetchImpl, calls } = stub({ body: { success: true } });
    const result = await deleteFacebookScheduled({ pageAccessToken: TOKEN, itemId: VIDEO_ID, fetchImpl });

    expect(result).toEqual({ ok: true, value: { deleted: true } });
    expect(calls).toEqual([
      { url: `${GRAPH}/${VIDEO_ID}`, method: 'DELETE', body: null, authorization: `Bearer ${TOKEN}` },
    ]);
  });

  it.each<{ label: string; code: NativeFailureCode; status: number; body: unknown }>([
    { label: 'a missing object', code: NOT_FOUND, status: 404, body: { error: { message: 'Unknown path components', code: 100 } } },
    { label: 'error code 100', code: NOT_FOUND, status: 400, body: { error: { message: 'Unsupported delete request.', code: 100 } } },
    { label: 'a refusal of the edge', code: UNSUPPORTED, status: 400, body: { error: { message: 'Unsupported delete request.' } } },
    { label: 'rate limit code 613', code: TRANSIENT, status: 400, body: { error: { message: 'Calls to this api have exceeded the rate limit', code: 613 } } },
    { label: 'a server error', code: TRANSIENT, status: 500, body: { error: { message: 'Internal error' } } },
  ])('maps $label to $code on delete', async ({ code, status, body }) => {
    const { fetchImpl } = stub({ status, body });
    const result = await deleteFacebookScheduled({ pageAccessToken: TOKEN, itemId: FEED_ID, fetchImpl });

    expect(result).toMatchObject({ ok: false, code });
  });

  it('reports a network failure as transient', async () => {
    const fetchImpl = throwing(new Error('getaddrinfo ENOTFOUND graph.facebook.com'));
    const result = await deleteFacebookScheduled({ pageAccessToken: TOKEN, itemId: VIDEO_ID, fetchImpl });

    expect(result).toEqual({ ok: false, code: TRANSIENT, message: 'getaddrinfo ENOTFOUND graph.facebook.com' });
  });

  it('bounds the call with a timeout that aborts the request and reports it as transient', async () => {
    const captured: { signal: AbortSignal | null } = { signal: null };
    const result = await deleteFacebookScheduled({
      pageAccessToken: TOKEN,
      itemId: VIDEO_ID,
      fetchImpl: neverAnswers(captured),
      timeoutMs: 5,
    });

    expect(result).toEqual({ ok: false, code: TRANSIENT, message: 'the Facebook request timed out' });
    expect(captured.signal?.aborted).toBe(true);
  });

  it('reports a caller abort as transient', async () => {
    const controller = new AbortController();
    const captured: { signal: AbortSignal | null } = { signal: null };
    const pending = deleteFacebookScheduled({
      pageAccessToken: TOKEN,
      itemId: VIDEO_ID,
      fetchImpl: neverAnswers(captured),
      signal: controller.signal,
    });
    controller.abort();

    await expect(pending).resolves.toEqual({
      ok: false,
      code: TRANSIENT,
      message: 'the Facebook request was aborted',
    });
  });
});

describe('readFacebookScheduledStatus', () => {
  it('reads a published video status and its permalink', async () => {
    const { fetchImpl, calls } = stub({
      body: { published: true, status: { video_status: 'ready' }, permalink_url: '/111/videos/1/' },
    });
    const result = await readFacebookScheduledStatus({
      pageAccessToken: TOKEN,
      itemId: VIDEO_ID,
      kind: VIDEO,
      fetchImpl,
    });

    expect(result).toEqual({
      ok: true,
      value: { status: PUBLISHED, url: 'https://www.facebook.com/111/videos/1/' },
    });
    expect(calls[0]).toEqual({ url: VIDEO_URL, method: 'GET', body: null, authorization: `Bearer ${TOKEN}` });
  });

  it('reads a video Facebook still holds as scheduled', async () => {
    const { fetchImpl } = stub({ body: { published: false, status: { video_status: 'ready' } } });
    const result = await readFacebookScheduledStatus({
      pageAccessToken: TOKEN,
      itemId: VIDEO_ID,
      kind: VIDEO,
      fetchImpl,
    });

    expect(result).toEqual({ ok: true, value: { status: SCHEDULED, url: null } });
  });

  it('reads a video still processing as pending', async () => {
    const { fetchImpl } = stub({ body: { status: { video_status: 'processing' } } });
    const result = await readFacebookScheduledStatus({
      pageAccessToken: TOKEN,
      itemId: VIDEO_ID,
      kind: VIDEO,
      fetchImpl,
    });

    expect(result).toEqual({ ok: true, value: { status: PENDING, url: null } });
  });

  it('reads a published feed post and keeps an absolute permalink', async () => {
    const { fetchImpl, calls } = stub({
      body: { is_published: true, permalink_url: 'https://www.facebook.com/111/posts/9' },
    });
    const result = await readFacebookScheduledStatus({
      pageAccessToken: TOKEN,
      itemId: FEED_ID,
      kind: FEED,
      fetchImpl,
    });

    expect(result).toEqual({
      ok: true,
      value: { status: PUBLISHED, url: 'https://www.facebook.com/111/posts/9' },
    });
    expect(calls[0].url).toBe(FEED_URL);
  });

  it('reads a feed post the page has not published yet as scheduled', async () => {
    const { fetchImpl } = stub({ body: { is_published: false } });
    const result = await readFacebookScheduledStatus({
      pageAccessToken: TOKEN,
      itemId: FEED_ID,
      kind: FEED,
      fetchImpl,
    });

    expect(result).toEqual({ ok: true, value: { status: SCHEDULED, url: null } });
  });

  it('reports a deleted video as missing, not as a failure', async () => {
    const { fetchImpl } = stub({ status: 404, body: { error: { message: 'Unsupported get request.', code: 100 } } });
    const result = await readFacebookScheduledStatus({
      pageAccessToken: TOKEN,
      itemId: VIDEO_ID,
      kind: VIDEO,
      fetchImpl,
    });

    expect(result).toEqual({ ok: true, value: { status: MISSING, url: null } });
  });

  it('reports a deleted feed post as missing', async () => {
    const { fetchImpl } = stub({ status: 404, body: { error: { message: 'Unsupported get request.' } } });
    const result = await readFacebookScheduledStatus({
      pageAccessToken: TOKEN,
      itemId: FEED_ID,
      kind: FEED,
      fetchImpl,
    });

    expect(result).toEqual({ ok: true, value: { status: MISSING, url: null } });
  });

  it('reports error code 190 as unauthorized', async () => {
    const { fetchImpl } = stub({ status: 400, body: { error: { message: 'Invalid OAuth access token.', code: 190 } } });
    const result = await readFacebookScheduledStatus({
      pageAccessToken: TOKEN,
      itemId: VIDEO_ID,
      kind: VIDEO,
      fetchImpl,
    });

    expect(result).toMatchObject({ ok: false, code: UNAUTHORIZED });
  });

  it('reports a refused read as unsupported', async () => {
    const { fetchImpl } = stub({ status: 400, body: { error: { message: 'Unsupported get request.' } } });
    const result = await readFacebookScheduledStatus({
      pageAccessToken: TOKEN,
      itemId: VIDEO_ID,
      kind: VIDEO,
      fetchImpl,
    });

    expect(result).toEqual({ ok: false, code: UNSUPPORTED, message: 'Unsupported get request.' });
  });
});
