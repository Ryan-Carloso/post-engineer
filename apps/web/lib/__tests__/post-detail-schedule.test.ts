import { describe, expect, it } from 'vitest';

import { buildScheduleDetail, type ScheduleDetailRow } from '@/lib/post-detail-schedule';

function scheduleRow(overrides: Partial<ScheduleDetailRow> = {}): ScheduleDetailRow {
  return {
    id: 'sched-1',
    persona_id: 'persona-1',
    providers: ['devto'],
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
    tumblr_account_ids: [],
    ghost_account_ids: [],
    wordpress_account_ids: [],
    blogger_account_ids: [],
    mastodon_account_ids: [],
    devto_account_ids: ['devto-1'],
    hashnode_account_ids: [],
    timezone: 'UTC',
    publish_mode: 'scheduled',
    ...overrides,
  };
}

describe('buildScheduleDetail', () => {
  it('maps Dev.to account ids', () => {
    expect(buildScheduleDetail(scheduleRow()).devtoAccountIds).toEqual(['devto-1']);
  });

  it('maps a null Dev.to account column to an empty list', () => {
    expect(buildScheduleDetail(scheduleRow({ devto_account_ids: null })).devtoAccountIds).toEqual([]);
  });

  it('maps a missing Dev.to account column to an empty list', () => {
    const row = scheduleRow();
    delete (row as Partial<ScheduleDetailRow>).devto_account_ids;
    expect(buildScheduleDetail(row).devtoAccountIds).toEqual([]);
  });
});
