import { describe, expect, it } from 'vitest';

import { mapSchedule, type ScheduleRow } from '@/lib/schedule-row';

function scheduleRow(overrides: Partial<ScheduleRow> = {}): ScheduleRow {
  return {
    id: 'sched-1',
    persona_id: null,
    providers: ['wordpress'],
    youtube_account_ids: [],
    instagram_account_ids: [],
    linkedin_account_ids: [],
    bluesky_account_ids: [],
    threads_account_ids: [],
    facebook_account_ids: [],
    pinterest_account_ids: [],
    pinterest_board_id: null,
    threespeak_account_ids: [],
    rumble_account_ids: [],
    fanvue_account_ids: [],
    telegram_account_ids: [],
    wordpress_account_ids: ['https://example.com:1'],
    blogger_account_ids: ['blog-1'],
    hashnode_account_ids: [],
    days_of_week: null,
    start_hour: null,
    end_hour: null,
    posts_per_day: 1,
    timezone: 'UTC',
    active: true,
    publish_mode: 'scheduled',
    ...overrides,
  };
}

describe('mapSchedule', () => {
  it('maps WordPress account ids and keeps the other schedule fields', () => {
    const mapped = mapSchedule(scheduleRow({ persona_id: 'persona-1', publish_mode: 'asap' }));
    expect(mapped.wordpressAccountIds).toEqual(['https://example.com:1']);
    expect(mapped.bloggerAccountIds).toEqual(['blog-1']);
    expect(mapped.personaId).toBe('persona-1');
    expect(mapped.publishMode).toBe('asap');
  });

  it('maps a null WordPress account column to an empty list', () => {
    expect(mapSchedule(scheduleRow({ wordpress_account_ids: null })).wordpressAccountIds).toEqual([]);
  });
});
