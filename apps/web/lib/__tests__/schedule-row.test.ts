import { describe, it, expect } from 'vitest';
import { mapSchedule, type ScheduleRow } from '@/lib/schedule-row';

const ROW: ScheduleRow = {
  id: 'schedule-1',
  persona_id: 'persona-1',
  providers: ['youtube', 'ghost'],
  youtube_account_ids: ['yt-1'],
  instagram_account_ids: ['ig-1'],
  linkedin_account_ids: ['li-1'],
  bluesky_account_ids: ['bs-1'],
  threads_account_ids: ['th-1'],
  facebook_account_ids: ['fb-1'],
  pinterest_account_ids: ['pin-1'],
  pinterest_board_id: 'board-1',
  threespeak_account_ids: ['ts-1'],
  rumble_account_ids: ['rum-1'],
  fanvue_account_ids: ['fan-1'],
  telegram_account_ids: ['tg-1'],
  ghost_account_ids: ['ghost-1', 'ghost-2'],
  days_of_week: [1, 3],
  start_hour: 9,
  end_hour: 17,
  posts_per_day: 2,
  timezone: 'Europe/Lisbon',
  active: true,
  publish_mode: 'asap',
};

describe('mapSchedule', () => {
  it('maps every provider account column, Ghost included, exactly as stored', () => {
    expect(mapSchedule(ROW)).toEqual({
      id: 'schedule-1',
      personaId: 'persona-1',
      providers: ['youtube', 'ghost'],
      youtubeAccountIds: ['yt-1'],
      instagramAccountIds: ['ig-1'],
      linkedinAccountIds: ['li-1'],
      blueskyAccountIds: ['bs-1'],
      threadsAccountIds: ['th-1'],
      facebookAccountIds: ['fb-1'],
      pinterestAccountIds: ['pin-1'],
      pinterestBoardId: 'board-1',
      threespeakAccountIds: ['ts-1'],
      rumbleAccountIds: ['rum-1'],
      fanvueAccountIds: ['fan-1'],
      telegramAccountIds: ['tg-1'],
      ghostAccountIds: ['ghost-1', 'ghost-2'],
      daysOfWeek: [1, 3],
      startHour: 9,
      endHour: 17,
      postsPerDay: 2,
      timezone: 'Europe/Lisbon',
      active: true,
      publishMode: 'asap',
    });
  });

  it('keeps empty provider columns empty and defaults only the nullable fields', () => {
    const mapped = mapSchedule({
      ...ROW,
      persona_id: null,
      ghost_account_ids: [],
      pinterest_board_id: null,
      days_of_week: null,
      start_hour: null,
      end_hour: null,
      publish_mode: null,
    });

    expect(mapped.ghostAccountIds).toEqual([]);
    expect(mapped.personaId).toBeNull();
    expect(mapped.pinterestBoardId).toBeNull();
    expect(mapped.daysOfWeek).toEqual([]);
    expect(mapped.startHour).toBeNull();
    expect(mapped.endHour).toBeNull();
    expect(mapped.publishMode).toBe('scheduled');
  });
});
