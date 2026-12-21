export interface ScheduleDetailRow {
    id: string;
    persona_id: string | null;
    providers: string[] | null;
    youtube_account_ids: string[] | null;
    instagram_account_ids: string[] | null;
    linkedin_account_ids: string[] | null;
    bluesky_account_ids: string[] | null;
    threads_account_ids: string[] | null;
    facebook_account_ids: string[] | null;
    pinterest_account_ids: string[] | null;
    pinterest_board_id: string | null;
    threespeak_account_ids: string[] | null;
    rumble_account_ids: string[] | null;
    fanvue_account_ids: string[] | null;
    telegram_account_ids: string[] | null;
    tumblr_account_ids: string[] | null;
    ghost_account_ids: string[] | null;
    wordpress_account_ids: string[] | null;
    blogger_account_ids: string[] | null;
    mastodon_account_ids: string[] | null;
    devto_account_ids: string[] | null;
    hashnode_account_ids: string[] | null;
    timezone: string;
    publish_mode: string | null;
}

export function buildScheduleDetail(scheduleRow: ScheduleDetailRow) {
  const scheduleId2 = scheduleRow.id;
  const personaIdOut = scheduleRow.persona_id;
  const providersOut = scheduleRow.providers ?? [];
  const youtubeAccountIdsOut = scheduleRow.youtube_account_ids ?? [];
  const instagramAccountIdsOut = scheduleRow.instagram_account_ids ?? [];
  const linkedinAccountIdsOut = scheduleRow.linkedin_account_ids ?? [];
  const blueskyAccountIdsOut = scheduleRow.bluesky_account_ids ?? [];
  const threadsAccountIdsOut = scheduleRow.threads_account_ids ?? [];
  const facebookAccountIdsOut = scheduleRow.facebook_account_ids ?? [];
  const pinterestAccountIdsOut = scheduleRow.pinterest_account_ids ?? [];
  const pinterestBoardIdOut = scheduleRow.pinterest_board_id ?? null;
  const threespeakAccountIdsOut = scheduleRow.threespeak_account_ids ?? [];
  const rumbleAccountIdsOut = scheduleRow.rumble_account_ids ?? [];
  const fanvueAccountIdsOut = scheduleRow.fanvue_account_ids ?? [];
  const telegramAccountIdsOut = scheduleRow.telegram_account_ids ?? [];
  const tumblrAccountIdsOut = scheduleRow.tumblr_account_ids === null || scheduleRow.tumblr_account_ids === undefined ? [] : scheduleRow.tumblr_account_ids;
  const ghostAccountIdsOut = scheduleRow.ghost_account_ids === null ? [] : scheduleRow.ghost_account_ids;
  const wordpressAccountIdsOut = scheduleRow.wordpress_account_ids === null ? [] : scheduleRow.wordpress_account_ids;
  const bloggerAccountIdsOut = scheduleRow.blogger_account_ids === null || scheduleRow.blogger_account_ids === undefined ? [] : scheduleRow.blogger_account_ids;
  const mastodonAccountIdsOut =
    scheduleRow.mastodon_account_ids === null || scheduleRow.mastodon_account_ids === undefined
      ? []
      : scheduleRow.mastodon_account_ids;
  const devtoAccountIdsOut = Array.isArray(scheduleRow.devto_account_ids) ? scheduleRow.devto_account_ids : [];
  const hashnodeAccountIdsOut = Array.isArray(scheduleRow.hashnode_account_ids) ? scheduleRow.hashnode_account_ids : [];
  const timezoneOut = scheduleRow.timezone;
  const publishModeOut: 'asap' | 'scheduled' = scheduleRow.publish_mode === 'asap' ? 'asap' : 'scheduled';
  return {
    id: scheduleId2,
    personaId: personaIdOut,
    providers: providersOut,
    youtubeAccountIds: youtubeAccountIdsOut,
    instagramAccountIds: instagramAccountIdsOut,
    linkedinAccountIds: linkedinAccountIdsOut,
    blueskyAccountIds: blueskyAccountIdsOut,
    threadsAccountIds: threadsAccountIdsOut,
    facebookAccountIds: facebookAccountIdsOut,
    pinterestAccountIds: pinterestAccountIdsOut,
    pinterestBoardId: pinterestBoardIdOut,
    threespeakAccountIds: threespeakAccountIdsOut,
    rumbleAccountIds: rumbleAccountIdsOut,
    fanvueAccountIds: fanvueAccountIdsOut,
    telegramAccountIds: telegramAccountIdsOut,
    tumblrAccountIds: tumblrAccountIdsOut,
    ghostAccountIds: ghostAccountIdsOut,
    wordpressAccountIds: wordpressAccountIdsOut,
    bloggerAccountIds: bloggerAccountIdsOut,
    mastodonAccountIds: mastodonAccountIdsOut,
    devtoAccountIds: devtoAccountIdsOut,
    hashnodeAccountIds: hashnodeAccountIdsOut,
    timezone: timezoneOut,
    publishMode: publishModeOut,
  };
}
