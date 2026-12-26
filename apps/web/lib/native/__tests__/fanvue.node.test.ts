import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FANVUE_NATIVE_TIMEOUT_MS,
  FANVUE_SCHEDULE_MAX_LEAD_MS,
  FANVUE_SCHEDULE_MIN_LEAD_MS,
  deleteFanvueScheduled,
  fanvueScheduleFields,
  fanvueScheduledStatusOf,
  readFanvueScheduledStatus,
  updateFanvueScheduled,
  type FanvueScheduledStatus,
} from '@/lib/native/fanvue';
import type { NativeFailureCode, NativeResult, NativeStatus } from '@/lib/native/types';
import { FANVUE_API_BASE, FANVUE_API_VERSION } from '@/lib/fanvue-http';

const NOW = new Date('2026-12-11T12:00:00.000Z');
const HOUR_MS = 60 * 60_000;
const NATIVE_STATUSES: NativeStatus[] = ['scheduled', 'published', 'pending', 'missing'];
const PUBLIC_URL = 'https://www.fanvue.com/posts/post-1';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

function stubFetch(): ReturnType<typeof vi.fn> {
  return vi.fn();
}

function asFetch(fetchImpl: ReturnType<typeof vi.fn>): typeof fetch {
  return fetchImpl as unknown as typeof fetch;
}

function callOf(fetchImpl: ReturnType<typeof vi.fn>, index = 0): { url: URL; init: RequestInit } {
  const [url, init] = fetchImpl.mock.calls[index] as [string, RequestInit];
  return { url: new URL(url), init };
}

function headersOf(init: RequestInit): Record<string, string> {
  return (init.headers ?? {}) as Record<string, string>;
}

function bodyOf(init: RequestInit): Record<string, unknown> {
  return JSON.parse(String(init.body)) as Record<string, unknown>;
}

function expectFailure<T>(result: NativeResult<T>, code: NativeFailureCode): string {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected a failure');
  expect(result.code).toBe(code);
  return result.message;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('fanvueScheduleFields', () => {
  it('adds the ISO publishAt for a post exactly at the 10 minute lead', () => {
    const publishAt = new Date(NOW.getTime() + FANVUE_SCHEDULE_MIN_LEAD_MS);
    expect(fanvueScheduleFields({ publishAt, now: NOW })).toEqual({
      ok: true,
      value: { publishAt: publishAt.toISOString() },
    });
  });

  it('rejects a publish time one millisecond inside the 10 minute lead', () => {
    const publishAt = new Date(NOW.getTime() + FANVUE_SCHEDULE_MIN_LEAD_MS - 1);
    expect(expectFailure(fanvueScheduleFields({ publishAt, now: NOW }), 'window')).toContain(
      '10 minutes ahead',
    );
  });

  it('rejects a publish time in the past', () => {
    const publishAt = new Date(NOW.getTime() - HOUR_MS);
    expect(expectFailure(fanvueScheduleFields({ publishAt, now: NOW }), 'window')).toContain(
      '10 minutes ahead',
    );
  });

  it('accepts a publish time exactly one year ahead', () => {
    const publishAt = new Date(NOW.getTime() + FANVUE_SCHEDULE_MAX_LEAD_MS);
    expect(fanvueScheduleFields({ publishAt, now: NOW })).toEqual({
      ok: true,
      value: { publishAt: publishAt.toISOString() },
    });
  });

  it('accepts exactly 365 days across a leap year and rejects the next millisecond', () => {
    const now = new Date('2027-03-01T12:00:00.000Z');
    const publishAt = new Date(now.getTime() + FANVUE_SCHEDULE_MAX_LEAD_MS);
    expect(fanvueScheduleFields({ publishAt, now })).toEqual({
      ok: true,
      value: { publishAt: publishAt.toISOString() },
    });
    expect(expectFailure(fanvueScheduleFields({ publishAt: new Date(publishAt.getTime() + 1), now }), 'window')).toContain(
      'at most 1 year ahead',
    );
  });

  it('rejects a publish time one millisecond beyond one year', () => {
    const publishAt = new Date(NOW.getTime() + FANVUE_SCHEDULE_MAX_LEAD_MS + 1);
    expect(expectFailure(fanvueScheduleFields({ publishAt, now: NOW }), 'window')).toContain(
      'at most 1 year ahead',
    );
  });

  it('reads an ISO string as the publish time', () => {
    const iso = new Date(NOW.getTime() + HOUR_MS).toISOString();
    expect(fanvueScheduleFields({ publishAt: iso, now: NOW })).toEqual({
      ok: true,
      value: { publishAt: iso },
    });
  });

  it('rejects a publish time it cannot parse', () => {
    expect(expectFailure(fanvueScheduleFields({ publishAt: 'not-a-date', now: NOW }), 'rejected')).toContain(
      'valid date',
    );
  });
});

describe('updateFanvueScheduled', () => {
  it('PATCHes the post with only the changed fields', async () => {
    const fetchImpl = stubFetch();
    fetchImpl.mockResolvedValueOnce(jsonResponse({ uuid: 'post-1' }));
    const publishAt = new Date(NOW.getTime() + 3 * HOUR_MS);

    const result = await updateFanvueScheduled({
      token: 'at-1',
      postUuid: 'post-1',
      publishAt,
      text: 'The new text',
      price: 500,
      audience: 'subscribers',
      now: NOW,
      fetchImpl: asFetch(fetchImpl),
    });

    expect(result).toEqual({
      ok: true,
      value: { postUuid: 'post-1', fields: ['publishAt', 'text', 'price', 'audience'] },
    });
    const { url, init } = callOf(fetchImpl);
    expect(`${url.origin}${url.pathname}`).toBe(`${FANVUE_API_BASE}/posts/post-1`);
    expect(init.method).toBe('PATCH');
    expect(headersOf(init)).toMatchObject({
      Authorization: 'Bearer at-1',
      'X-Fanvue-API-Version': FANVUE_API_VERSION,
      'Content-Type': 'application/json',
    });
    expect(bodyOf(init)).toEqual({
      publishAt: publishAt.toISOString(),
      text: 'The new text',
      price: 500,
      audience: 'subscribers',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('never sends publishAt null, which would make fanvue publish at once', async () => {
    const fetchImpl = stubFetch();

    const result = await updateFanvueScheduled({
      token: 'at-1',
      postUuid: 'post-1',
      publishAt: null,
      text: 'The new text',
      fetchImpl: asFetch(fetchImpl),
    });

    expect(expectFailure(result, 'unsupported')).toContain('publishAt null');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('leaves publishAt out of the body when the caller passes undefined', async () => {
    const fetchImpl = stubFetch();
    fetchImpl.mockResolvedValueOnce(jsonResponse({ uuid: 'post-1' }));

    await updateFanvueScheduled({
      token: 'at-1',
      postUuid: 'post-1',
      publishAt: undefined,
      text: 'Only the text',
      fetchImpl: asFetch(fetchImpl),
    });

    const body = bodyOf(callOf(fetchImpl).init);
    expect(body).toEqual({ text: 'Only the text' });
    expect('publishAt' in body).toBe(false);
  });

  it('refuses a call that changes nothing instead of sending an empty body', async () => {
    const fetchImpl = stubFetch();

    const result = await updateFanvueScheduled({
      token: 'at-1',
      postUuid: 'post-1',
      fetchImpl: asFetch(fetchImpl),
    });

    expect(expectFailure(result, 'rejected')).toContain('no changed field');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('refuses a publish time inside the 10 minute window without calling fanvue', async () => {
    const fetchImpl = stubFetch();

    const result = await updateFanvueScheduled({
      token: 'at-1',
      postUuid: 'post-1',
      publishAt: new Date(NOW.getTime() + 5 * 60_000),
      now: NOW,
      fetchImpl: asFetch(fetchImpl),
    });

    expect(expectFailure(result, 'window')).toContain('10 minutes ahead');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('refuses text above the fanvue ceiling', async () => {
    const fetchImpl = stubFetch();

    const result = await updateFanvueScheduled({
      token: 'at-1',
      postUuid: 'post-1',
      text: 'a'.repeat(5001),
      fetchImpl: asFetch(fetchImpl),
    });

    expect(expectFailure(result, 'rejected')).toContain('5000 characters');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('maps 404 to not_found so the caller can reschedule from scratch', async () => {
    const fetchImpl = stubFetch();
    fetchImpl.mockResolvedValueOnce(jsonResponse({ message: 'post not found' }, 404));

    const result = await updateFanvueScheduled({
      token: 'at-1',
      postUuid: 'post-1',
      text: 'The new text',
      fetchImpl: asFetch(fetchImpl),
    });

    expect(expectFailure(result, 'not_found')).toContain('post not found');
  });

  it.each([401, 403])('maps %i to unauthorized', async (status) => {
    const fetchImpl = stubFetch();
    fetchImpl.mockResolvedValueOnce(jsonResponse({ message: 'token rejected' }, status));

    const result = await updateFanvueScheduled({
      token: 'at-1',
      postUuid: 'post-1',
      text: 'The new text',
      fetchImpl: asFetch(fetchImpl),
    });

    expect(expectFailure(result, 'unauthorized')).toContain('token rejected');
  });

  it('maps 422 to rejected with the fanvue message', async () => {
    const fetchImpl = stubFetch();
    fetchImpl.mockResolvedValueOnce(jsonResponse({ message: 'price above the subscriber limit' }, 422));

    const result = await updateFanvueScheduled({
      token: 'at-1',
      postUuid: 'post-1',
      price: 900_000,
      fetchImpl: asFetch(fetchImpl),
    });

    expect(expectFailure(result, 'rejected')).toContain('price above the subscriber limit');
  });

  it.each([429, 500, 503])('maps %i to transient', async (status) => {
    const fetchImpl = stubFetch();
    fetchImpl.mockResolvedValueOnce(jsonResponse({}, status));

    const result = await updateFanvueScheduled({
      token: 'at-1',
      postUuid: 'post-1',
      text: 'The new text',
      fetchImpl: asFetch(fetchImpl),
    });

    expect(expectFailure(result, 'transient')).toBe(`fanvue answered status ${status}`);
  });

  it('maps an edit fanvue refuses outright to unsupported', async () => {
    const fetchImpl = stubFetch();
    fetchImpl.mockResolvedValueOnce(new Response(null, { status: 405 }));

    const result = await updateFanvueScheduled({
      token: 'at-1',
      postUuid: 'post-1',
      text: 'The new text',
      fetchImpl: asFetch(fetchImpl),
    });

    expect(expectFailure(result, 'unsupported')).toBe('fanvue answered status 405');
  });

  it('maps a network error to transient without leaking the token', async () => {
    const fetchImpl = stubFetch();
    fetchImpl.mockRejectedValueOnce(new TypeError('fetch failed'));

    const result = await updateFanvueScheduled({
      token: 'at-secret-token',
      postUuid: 'post-1',
      text: 'The new text',
      fetchImpl: asFetch(fetchImpl),
    });

    const message = expectFailure(result, 'transient');
    expect(message).toBe('fanvue request failed: TypeError');
    expect(message).not.toContain('at-secret-token');
  });

  it('maps an aborted call to transient', async () => {
    const controller = new AbortController();
    const fetchImpl = stubFetch();
    fetchImpl.mockImplementationOnce(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          });
        }),
    );

    const pending = updateFanvueScheduled({
      token: 'at-1',
      postUuid: 'post-1',
      text: 'The new text',
      signal: controller.signal,
      fetchImpl: asFetch(fetchImpl),
    });
    controller.abort();

    expect(expectFailure(await pending, 'transient')).toBe('fanvue request aborted');
  });

  it('bounds the call with the fanvue timeout and reports the deadline as transient', async () => {
    const deadline = new AbortController();
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
    const fetchImpl = stubFetch();
    fetchImpl.mockImplementationOnce(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            const error = new Error('timed out');
            error.name = 'TimeoutError';
            reject(error);
          });
        }),
    );

    const pending = updateFanvueScheduled({
      token: 'at-1',
      postUuid: 'post-1',
      text: 'The new text',
      fetchImpl: asFetch(fetchImpl),
    });
    deadline.abort();

    expect(expectFailure(await pending, 'transient')).toBe('fanvue request timed out');
    expect(timeoutSpy).toHaveBeenCalledWith(FANVUE_NATIVE_TIMEOUT_MS);
  });
});

describe('deleteFanvueScheduled', () => {
  it('DELETEs the scheduled post on the network', async () => {
    const fetchImpl = stubFetch();
    fetchImpl.mockResolvedValueOnce(new Response(null, { status: 204 }));

    const result = await deleteFanvueScheduled({
      token: 'at-1',
      postUuid: 'post-1',
      fetchImpl: asFetch(fetchImpl),
    });

    expect(result).toEqual({ ok: true, value: { postUuid: 'post-1' } });
    const { url, init } = callOf(fetchImpl);
    expect(`${url.origin}${url.pathname}`).toBe(`${FANVUE_API_BASE}/posts/post-1`);
    expect(init.method).toBe('DELETE');
    expect(init.body).toBeUndefined();
    expect(headersOf(init)).toEqual({
      Authorization: 'Bearer at-1',
      'X-Fanvue-API-Version': FANVUE_API_VERSION,
    });
  });

  it('reports a post that is already gone as not_found', async () => {
    const fetchImpl = stubFetch();
    fetchImpl.mockResolvedValueOnce(jsonResponse({ message: 'post not found' }, 404));

    const result = await deleteFanvueScheduled({
      token: 'at-1',
      postUuid: 'post-1',
      fetchImpl: asFetch(fetchImpl),
    });

    expect(expectFailure(result, 'not_found')).toContain('post not found');
  });

  it('reports a network that refuses to delete scheduled posts as unsupported', async () => {
    const fetchImpl = stubFetch();
    fetchImpl.mockResolvedValueOnce(
      jsonResponse({ message: 'Scheduled posts cannot be deleted' }, 422),
    );

    const result = await deleteFanvueScheduled({
      token: 'at-1',
      postUuid: 'post-1',
      fetchImpl: asFetch(fetchImpl),
    });

    expect(expectFailure(result, 'unsupported')).toContain('Scheduled posts cannot be deleted');
  });

  it('maps a 403 token problem to unauthorized', async () => {
    const fetchImpl = stubFetch();
    fetchImpl.mockResolvedValueOnce(jsonResponse({ message: 'read:post scope missing' }, 403));

    const result = await deleteFanvueScheduled({
      token: 'at-1',
      postUuid: 'post-1',
      fetchImpl: asFetch(fetchImpl),
    });

    expect(expectFailure(result, 'unauthorized')).toContain('read:post scope missing');
  });

  it('maps a 500 to transient so the delete is retried', async () => {
    const fetchImpl = stubFetch();
    fetchImpl.mockResolvedValueOnce(new Response(null, { status: 500 }));

    const result = await deleteFanvueScheduled({
      token: 'at-1',
      postUuid: 'post-1',
      fetchImpl: asFetch(fetchImpl),
    });

    expect(expectFailure(result, 'transient')).toBe('fanvue answered status 500');
  });
});

describe('readFanvueScheduledStatus', () => {
  it('reads the post and reports a future publish time as scheduled', async () => {
    const fetchImpl = stubFetch();
    const publishAt = new Date(NOW.getTime() + 2 * HOUR_MS).toISOString();
    fetchImpl.mockResolvedValueOnce(jsonResponse({ uuid: 'post-1', publishAt, url: PUBLIC_URL }));

    const result = await readFanvueScheduledStatus({
      token: 'at-1',
      postUuid: 'post-1',
      now: NOW,
      fetchImpl: asFetch(fetchImpl),
    });

    expect(result).toEqual({
      ok: true,
      value: { status: 'scheduled', publishAt, publicUrl: null },
    });
    const { url, init } = callOf(fetchImpl);
    expect(`${url.origin}${url.pathname}`).toBe(`${FANVUE_API_BASE}/posts/post-1`);
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
    expect(headersOf(init)).toEqual({
      Authorization: 'Bearer at-1',
      'X-Fanvue-API-Version': FANVUE_API_VERSION,
    });
  });

  it('reports a passed publish time on a visible post as published with its public url', async () => {
    const fetchImpl = stubFetch();
    const publishAt = new Date(NOW.getTime() - 5 * 60_000).toISOString();
    fetchImpl.mockResolvedValueOnce(
      jsonResponse({ uuid: 'post-1', publishAt, isVisible: true, postUrl: PUBLIC_URL }),
    );

    const result = await readFanvueScheduledStatus({
      token: 'at-1',
      postUuid: 'post-1',
      now: NOW,
      fetchImpl: asFetch(fetchImpl),
    });

    expect(result).toEqual({
      ok: true,
      value: { status: 'published', publishAt, publicUrl: PUBLIC_URL },
    });
  });

  it('reports a post past its publish time that is not visible yet as pending', async () => {
    const fetchImpl = stubFetch();
    const publishAt = new Date(NOW.getTime() - 60_000).toISOString();
    fetchImpl.mockResolvedValueOnce(jsonResponse({ uuid: 'post-1', publishAt, isVisible: false }));

    const result = await readFanvueScheduledStatus({
      token: 'at-1',
      postUuid: 'post-1',
      now: NOW,
      fetchImpl: asFetch(fetchImpl),
    });

    expect(result).toEqual({
      ok: true,
      value: { status: 'pending', publishAt, publicUrl: null },
    });
  });

  it('treats a visible post without a publish time as published', async () => {
    const fetchImpl = stubFetch();
    fetchImpl.mockResolvedValueOnce(jsonResponse({ uuid: 'post-1', hidden: false, url: PUBLIC_URL }));

    const result = await readFanvueScheduledStatus({
      token: 'at-1',
      postUuid: 'post-1',
      now: NOW,
      fetchImpl: asFetch(fetchImpl),
    });

    expect(result).toEqual({
      ok: true,
      value: { status: 'published', publishAt: null, publicUrl: PUBLIC_URL },
    });
  });

  it('reports a soft deleted post as missing so the caller can upload again', async () => {
    const fetchImpl = stubFetch();
    fetchImpl.mockResolvedValueOnce(jsonResponse({ uuid: 'post-1', isDeleted: true }));

    const result = await readFanvueScheduledStatus({
      token: 'at-1',
      postUuid: 'post-1',
      now: NOW,
      fetchImpl: asFetch(fetchImpl),
    });

    expect(result).toEqual({
      ok: true,
      value: { status: 'missing', publishAt: null, publicUrl: null },
    });
  });

  it('reports a 404 as missing, not as a failure', async () => {
    const fetchImpl = stubFetch();
    fetchImpl.mockResolvedValueOnce(jsonResponse({ message: 'post not found' }, 404));

    const result = await readFanvueScheduledStatus({
      token: 'at-1',
      postUuid: 'post-1',
      fetchImpl: asFetch(fetchImpl),
    });

    expect(result).toEqual({
      ok: true,
      value: { status: 'missing', publishAt: null, publicUrl: null },
    });
  });

  it('reports a body-less 200 as transient so the confirm is retried', async () => {
    const fetchImpl = stubFetch();
    fetchImpl.mockResolvedValueOnce(new Response(null, { status: 200 }));

    const result = await readFanvueScheduledStatus({
      token: 'at-1',
      postUuid: 'post-1',
      fetchImpl: asFetch(fetchImpl),
    });

    expect(expectFailure(result, 'transient')).toContain('without a body');
  });

  it.each([429, 502])('maps %i to transient', async (status) => {
    const fetchImpl = stubFetch();
    fetchImpl.mockResolvedValueOnce(jsonResponse({}, status));

    const result = await readFanvueScheduledStatus({
      token: 'at-1',
      postUuid: 'post-1',
      fetchImpl: asFetch(fetchImpl),
    });

    expect(expectFailure(result, 'transient')).toBe(`fanvue answered status ${status}`);
  });

  it('maps a 401 to unauthorized', async () => {
    const fetchImpl = stubFetch();
    fetchImpl.mockResolvedValueOnce(jsonResponse({ error: 'invalid_token' }, 401));

    const result = await readFanvueScheduledStatus({
      token: 'at-1',
      postUuid: 'post-1',
      fetchImpl: asFetch(fetchImpl),
    });

    expect(expectFailure(result, 'unauthorized')).toContain('invalid_token');
  });
});

describe('fanvueScheduledStatusOf', () => {
  it('reads every reachable status from the post body', () => {
    const future = new Date(NOW.getTime() + HOUR_MS).toISOString();
    const past = new Date(NOW.getTime() - HOUR_MS).toISOString();

    const statuses: FanvueScheduledStatus[] = [
      fanvueScheduledStatusOf({ publishAt: future }, NOW),
      fanvueScheduledStatusOf({ publishAt: past, isVisible: true }, NOW),
      fanvueScheduledStatusOf({ publishAt: past, isVisible: false }, NOW),
      fanvueScheduledStatusOf({ deletedAt: past }, NOW),
    ];

    expect(statuses.map((entry) => entry.status)).toEqual(NATIVE_STATUSES);
    expect(statuses[1].publicUrl).toBeNull();
    expect(statuses[3]).toEqual({ status: 'missing', publishAt: null, publicUrl: null });
  });

  it('reports a publish time it cannot parse as pending', () => {
    expect(fanvueScheduledStatusOf({ publishAt: 'soon' }, NOW)).toEqual({
      status: 'pending',
      publishAt: 'soon',
      publicUrl: null,
    });
  });
});
