import { SCHEDULE_ACCOUNT_COLUMNS } from '@/lib/contracts/providers';
import type { Provider } from './providers-validation';

export const PROVIDER_ACCOUNT_COLUMNS = SCHEDULE_ACCOUNT_COLUMNS;

export type ScheduleAccountColumns = {
  [P in Provider as (typeof PROVIDER_ACCOUNT_COLUMNS)[P]]: string[];
};

export function scheduleAccountColumns(
  accountIds: Partial<Record<Provider, string[] | null>>,
): ScheduleAccountColumns {
  const wordpressAccountIds = accountIds.wordpress;
  const bloggerAccountIds = accountIds.blogger;
  return {
    youtube_account_ids: accountIds.youtube ?? [],
    instagram_account_ids: accountIds.instagram ?? [],
    bluesky_account_ids: accountIds.bluesky ?? [],
    linkedin_account_ids: accountIds.linkedin ?? [],
    threads_account_ids: accountIds.threads ?? [],
    facebook_account_ids: accountIds.facebook ?? [],
    pinterest_account_ids: accountIds.pinterest ?? [],
    threespeak_account_ids: accountIds['3speak'] ?? [],
    rumble_account_ids: accountIds.rumble ?? [],
    fanvue_account_ids: accountIds.fanvue ?? [],
    telegram_account_ids: accountIds.telegram ?? [],
    tumblr_account_ids: accountIds.tumblr === undefined || accountIds.tumblr === null ? [] : accountIds.tumblr,
    ghost_account_ids: accountIds.ghost === undefined || accountIds.ghost === null ? [] : accountIds.ghost,
    wordpress_account_ids:
      wordpressAccountIds === undefined || wordpressAccountIds === null ? [] : wordpressAccountIds,
    blogger_account_ids:
      bloggerAccountIds === undefined || bloggerAccountIds === null ? [] : bloggerAccountIds,
    mastodon_account_ids: accountIds.mastodon === undefined || accountIds.mastodon === null ? [] : accountIds.mastodon,
    hashnode_account_ids: Array.isArray(accountIds.hashnode) ? accountIds.hashnode : [],
  };
}
