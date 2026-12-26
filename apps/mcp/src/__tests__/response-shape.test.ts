import { describe, it, expect } from 'vitest';
import {
  camelizeKeys,
  presentPostList,
  presentPostRange,
  presentScheduleList,
} from '../response-shape.js';

const API_ROW = {
  id: 'slot-1',
  slot_at: '2026-12-20T10:00:00.000Z',
  schedule_id: 'sch-1',
  published_at: null,
  status: 'pending',
  media: { kind: 'upload' as const, url: null, content_type: 'video/mp4' },
};

describe('camelizeKeys', () => {
  it('renames snake_case keys at every depth', () => {
    expect(camelizeKeys({ slot_at: 1, nested: [{ first_comment: 'x' }] })).toEqual({
      slotAt: 1,
      nested: [{ firstComment: 'x' }],
    });
  });

  it('leaves names without an underscore alone, and keeps null and dates', () => {
    const when = new Date('2026-12-20T10:00:00.000Z');
    expect(camelizeKeys({ id: 'a', alias: null, when, speak: 3 })).toEqual({
      id: 'a',
      alias: null,
      when,
      speak: 3,
    });
  });

  it('ignores an own __proto__ key instead of replacing the prototype', () => {
    const hostile = JSON.parse('{"slot_at":"x","__proto__":{"polluted":true}}');
    const safe = camelizeKeys(hostile) as Record<string, unknown>;
    expect(safe).toEqual({ slotAt: 'x' });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('does not mutate the payload it was given', () => {
    const payload = { slot_at: 'x' };
    camelizeKeys(payload);
    expect(payload).toEqual({ slot_at: 'x' });
  });
});

describe('presentPostList', () => {
  it('names every row postId and camelCases its fields', () => {
    const listed = presentPostList({ success: true, upcoming: [API_ROW], recent: [], hasAnyPost: true });
    expect(listed.upcoming).toEqual([
      {
        postId: 'slot-1',
        publishAt: '2026-12-20T10:00:00.000Z',
        scheduleId: 'sch-1',
        publishedAt: null,
        status: 'pending',
        media: { kind: 'upload', url: null, contentType: 'video/mp4' },
      },
    ]);
    expect(listed).toMatchObject({ success: true, recent: [], hasAnyPost: true });
  });

  it('keeps a row that has no id, so a malformed entry never disappears', () => {
    const listed = presentPostList({ upcoming: [{ slot_at: 'x', status: 'pending' }] });
    expect(listed.upcoming).toEqual([{ publishAt: 'x', status: 'pending' }]);
  });
});

describe('presentPostRange', () => {
  it('names the rows of a window postId too', () => {
    const range = presentPostRange({ success: true, slots: [API_ROW], truncated: false });
    expect(range).toMatchObject({ success: true, truncated: false });
    const posts = (range as unknown as { posts: Array<Record<string, unknown>> }).posts;
    expect(posts[0]).toMatchObject({ postId: 'slot-1', publishAt: '2026-12-20T10:00:00.000Z' });
    expect((range as unknown as Record<string, unknown>).slots).toBeUndefined();
  });
});

describe('presentScheduleList', () => {
  it('names a schedule scheduleId, its posts postId, and one accounts list', () => {
    const listed = presentScheduleList({
      success: true,
      schedules: [
        {
          id: 'sch-1',
          persona_id: 'per-1',
          youtube_account_ids: ['acc-1'],
          pinterest_board_id: 'b-1',
          slots: [{ id: 'slot-1', slot_at: '2026-12-20T10:00:00.000Z', status: 'pending' }],
        },
      ],
    });
    const [schedule] = listed.schedules as Record<string, unknown>[];
    expect(schedule).toEqual({
      scheduleId: 'sch-1',
      personaId: 'per-1',
      pinterestBoardId: 'b-1',
      accounts: [{ provider: 'youtube', accountIds: ['acc-1'] }],
      posts: [{ postId: 'slot-1', publishAt: '2026-12-20T10:00:00.000Z', status: 'pending' }],
    });
  });

  it('covers devto and hashnode accounts too', () => {
    const listed = presentScheduleList({
      success: true,
      schedules: [{ id: 'sch-2', devto_account_ids: ['dev-1'], hashnode_account_ids: ['hash-1'] }],
    });
    const [schedule] = listed.schedules as Record<string, unknown>[];
    expect(schedule).toEqual({
      scheduleId: 'sch-2',
      accounts: [
        { provider: 'devto', accountIds: ['dev-1'] },
        { provider: 'hashnode', accountIds: ['hash-1'] },
      ],
    });
  });

  it('passes a payload without schedules through untouched', () => {
    expect(presentScheduleList({ success: true } as { schedules?: unknown })).toEqual({ success: true });
  });
});
