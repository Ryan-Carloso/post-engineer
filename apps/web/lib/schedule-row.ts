export interface ScheduleRow {
  id: string;
  persona_id: string | null;
  providers: string[];
  youtube_account_ids: string[];
  instagram_account_ids: string[];
  bluesky_account_ids: string[];
  linkedin_account_ids: string[];
  threads_account_ids: string[];
  facebook_account_ids: string[];
  pinterest_account_ids: string[];
  pinterest_board_id: string | null;
  threespeak_account_ids: string[];
  rumble_account_ids: string[];
  fanvue_account_ids: string[];
  telegram_account_ids: string[];
  tumblr_account_ids: string[];
  ghost_account_ids: string[];
  wordpress_account_ids: string[] | null;
  blogger_account_ids: string[];
  mastodon_account_ids: string[];
  devto_account_ids: string[];
  hashnode_account_ids: string[];
  days_of_week: number[] | null;
  start_hour: number | null;
  end_hour: number | null;
  posts_per_day: number;
  timezone: string;
  active: boolean;
  publish_mode: string | null;
}

export interface ScheduleAccountSelection {
  providers: string[];
  youtubeAccountIds: string[];
  instagramAccountIds: string[];
  blueskyAccountIds: string[];
  linkedinAccountIds: string[];
  threadsAccountIds: string[];
  facebookAccountIds: string[];
  pinterestAccountIds: string[];
  pinterestBoardId: string | null;
  threespeakAccountIds: string[];
  rumbleAccountIds: string[];
  fanvueAccountIds: string[];
  telegramAccountIds: string[];
  tumblrAccountIds: string[];
  ghostAccountIds: string[];
  wordpressAccountIds: string[];
  bloggerAccountIds: string[];
  mastodonAccountIds: string[];
  devtoAccountIds: string[];
  hashnodeAccountIds: string[];
}

export interface ScheduleConfig extends ScheduleAccountSelection {
  id: string;
  personaId: string | null;
  daysOfWeek: number[];
  startHour: number | null;
  endHour: number | null;
  postsPerDay: number;
  timezone: string;
  active: boolean;
  publishMode: 'scheduled' | 'asap';
}

export function mapSchedule(row: ScheduleRow): ScheduleConfig {
  return {
    id: row.id,
    personaId: row.persona_id,
    providers: row.providers,
    youtubeAccountIds: row.youtube_account_ids,
    instagramAccountIds: row.instagram_account_ids,
    blueskyAccountIds: row.bluesky_account_ids,
    linkedinAccountIds: row.linkedin_account_ids,
    threadsAccountIds: row.threads_account_ids,
    facebookAccountIds: row.facebook_account_ids,
    pinterestAccountIds: row.pinterest_account_ids,
    pinterestBoardId: row.pinterest_board_id ?? null,
    threespeakAccountIds: row.threespeak_account_ids,
    rumbleAccountIds: row.rumble_account_ids,
    fanvueAccountIds: row.fanvue_account_ids,
    telegramAccountIds: row.telegram_account_ids,
    tumblrAccountIds: row.tumblr_account_ids === null || row.tumblr_account_ids === undefined ? [] : row.tumblr_account_ids,

    ghostAccountIds: row.ghost_account_ids,
    wordpressAccountIds: Array.isArray(row.wordpress_account_ids) ? row.wordpress_account_ids : [],
    bloggerAccountIds: row.blogger_account_ids === null || row.blogger_account_ids === undefined ? [] : row.blogger_account_ids,
    mastodonAccountIds: row.mastodon_account_ids === null ? [] : row.mastodon_account_ids,
    devtoAccountIds: Array.isArray(row.devto_account_ids) ? row.devto_account_ids : [],
    hashnodeAccountIds: Array.isArray(row.hashnode_account_ids) ? row.hashnode_account_ids : [],
    daysOfWeek: row.days_of_week ?? [],
    startHour: row.start_hour ?? null,
    endHour: row.end_hour ?? null,
    postsPerDay: row.posts_per_day,
    timezone: row.timezone,
    active: row.active,
    publishMode: row.publish_mode === 'asap' ? 'asap' : 'scheduled',
  };
}
