import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@/test/repo-root';
import { QueryClient, keepPreviousData } from '@tanstack/react-query';
import { fetchScheduleRange, RANGE_MAX_SLOTS, scheduleRangeQueryOptions, type ScheduleRange } from '../schedule-range';
import { MAX_TIMER_DELAY_MS } from '../polling';

vi.mock('@/lib/supabase/client', () => ({ createSupabaseClient: () => ({ auth: { getSession: vi.fn() } }) }));

function jsonResponse(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('fetchScheduleRange', () => {
  it('requests the range and maps rows to slots', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(200, {
        success: true,
        truncated: true,
        slots: [{
          id: 'a', schedule_id: 's1', slot_at: '2030-06-05T12:00:00Z', status: 'awaiting', title: 'T',
          media: { kind: 'image', url: 'https://storage.test/signed.png', contentType: 'image/png' },
        }],
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchScheduleRange('2030-06-01T03:00:00.000Z', '2030-07-01T03:00:00.000Z');

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/schedule/status?from=2030-06-01T03%3A00%3A00.000Z&to=2030-07-01T03%3A00%3A00.000Z&mediaUrls=true',
    );
    expect(result.truncated).toBe(true);
    expect(result.slots).toMatchObject([{ id: 'a', scheduleId: 's1', slotAt: '2030-06-05T12:00:00Z', status: 'awaiting' }]);
    expect(result.slots[0]?.media?.url).toBe('https://storage.test/signed.png');
  });

  it('asks for no signed media urls when the caller shows no thumbnails', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(200, { success: true, truncated: false, slots: [] }));
    vi.stubGlobal('fetch', fetchMock);

    await fetchScheduleRange('2030-06-01T03:00:00.000Z', '2030-07-01T03:00:00.000Z', false);

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/schedule/status?from=2030-06-01T03%3A00%3A00.000Z&to=2030-07-01T03%3A00%3A00.000Z&mediaUrls=false',
    );
  });

  it.each([
    ['a non-2xx status', jsonResponse(500, { success: false })],
    ['success:false', jsonResponse(200, { success: false })],
    ['a body without slots', jsonResponse(200, { success: true })],
  ])('throws on %s', async (_name, response) => {
    vi.stubGlobal('fetch', vi.fn(async () => response));
    await expect(fetchScheduleRange('a', 'b')).rejects.toThrow('Failed to fetch schedule range');
  });

  it('throws on a non-JSON body (proxy HTML)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => { throw new Error('bad'); } }) as unknown as Response));
    await expect(fetchScheduleRange('a', 'b')).rejects.toThrow('Failed to fetch schedule range');
  });

  it('maps the dismissals of the range, dropping malformed entries', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(200, {
      success: true,
      truncated: false,
      slots: [],
      dismissals: [
        { slotId: 'a', provider: 'youtube', accountId: 'yt-1', code: 'upload_limit' },
        { slotId: 'b', provider: 'slot', code: 'slot_failed' },
        { slotId: 'c', provider: 'youtube', accountId: 42, code: 'token_expired' },
        { slotId: 'd', provider: 'youtube', accountId: 'yt-1' },
        { provider: 'youtube', accountId: 'yt-1', code: 'upload_limit' },
        'nope',
        null,
      ],
    })));

    const result = await fetchScheduleRange('a', 'b');

    expect(result.dismissals).toEqual([
      { slotId: 'a', provider: 'youtube', accountId: 'yt-1', code: 'upload_limit' },
      { slotId: 'b', provider: 'slot', accountId: '', code: 'slot_failed' },
      { slotId: 'c', provider: 'youtube', accountId: '', code: 'token_expired' },
    ]);
  });

  it('answers no dismissals when the payload omits them or sends a non-list', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(200, { success: true, truncated: false, slots: [] })));
    expect((await fetchScheduleRange('a', 'b')).dismissals).toEqual([]);

    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(200, { success: true, truncated: false, slots: [], dismissals: 'nope' })));
    expect((await fetchScheduleRange('a', 'b')).dismissals).toEqual([]);
  });
});

describe('fetchScheduleRange mutes', () => {
  it('keeps well-formed mutes and drops the rest', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(200, {
      success: true,
      slots: [],
      mutes: [
        { provider: '3speak', accountId: 'hive-1', code: 'rc_quota', accountName: 'hive-1' },
        { provider: 'youtube', accountId: 'yt-1', code: 'upload_limit' },
        { provider: 'youtube', accountId: 'yt-1', code: 'token_expired' },
        { provider: 'youtube', code: 'upload_limit' },
        null,
      ],
    })));
    expect((await fetchScheduleRange('a', 'b')).mutes).toEqual([
      { provider: '3speak', accountId: 'hive-1', code: 'rc_quota', accountName: 'hive-1' },
      { provider: 'youtube', accountId: 'yt-1', code: 'upload_limit', accountName: null },
    ]);
  });
});

describe('RANGE_MAX_SLOTS sync', () => {
  it('matches the shared contract constant', () => {
    const root = findRepoRoot(import.meta.url);
    const source = readFileSync(join(root, 'shared/contracts/schedule.ts'), 'utf8');
    expect(source.includes(`export const RANGE_MAX_SLOTS = ${RANGE_MAX_SLOTS};`)).toBe(true);
  });
});


describe('scheduleRangeQueryOptions', () => {
  it.each([
    ['corrects a remembered "never posted" answer when the month has posts', [{ id: 'a', schedule_id: 's1', slot_at: '2030-06-05T12:00:00Z', status: 'ready', title: 'T' }], true],
    ['keeps that answer when the month is empty', [], false],
  ])('%s', async (_name, slots, hasAnyPost) => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(200, { success: true, truncated: false, slots })));
    const client = new QueryClient();
    client.setQueryData(['schedule-has-any-post'], false);

    await client.fetchQuery(scheduleRangeQueryOptions('2030-06', 'from-iso', 'to-iso'));

    expect(client.getQueryData(['schedule-has-any-post'])).toBe(hasAnyPost);
  });

  it('keys a month by its range and keeps the previous month visible while the next loads', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-01-01T00:00:00.000Z'));
    const options = scheduleRangeQueryOptions('2030-06', 'from-iso', 'to-iso');
    expect(options.queryKey).toEqual(['schedule-range', '2030-06', 'from-iso', 'to-iso', true]);
    expect(scheduleRangeQueryOptions('2030-06', 'from-iso', 'to-iso', false).queryKey)
      .toEqual(['schedule-range', '2030-06', 'from-iso', 'to-iso', false]);
    expect(options.placeholderData).toBe(keepPreviousData);
    expect(options.staleTime).toBe(30_000);
    const refetchInterval = options.refetchInterval as (query: { state: { data: ScheduleRange | undefined } }) => number | false;
    expect(refetchInterval({ state: { data: { slots: [], truncated: false, dismissals: [], mutes: [] } } })).toBe(false);
    expect(refetchInterval({
      state: {
        data: {
          slots: [
            {
              id: 'a',
              scheduleId: 's1',
              slotAt: '2030-06-05T12:00:00Z',
              status: 'ready',
              title: 'T',
            },
          ],
          truncated: false,
          dismissals: [], mutes: [],
        },
      },
    })).toBe(MAX_TIMER_DELAY_MS);
  });
});
