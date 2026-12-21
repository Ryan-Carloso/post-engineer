import { SCHEDULE_ACCOUNT_COLUMNS } from '@/lib/contracts/providers';
import type { Provider } from './providers-validation';

export const PROVIDER_ACCOUNT_COLUMNS = SCHEDULE_ACCOUNT_COLUMNS;

export type ScheduleAccountColumns = {
  [P in Provider as (typeof PROVIDER_ACCOUNT_COLUMNS)[P]]: string[];
};

function idsFor(accountIds: Partial<Record<Provider, string[] | null>>, provider: Provider): string[] {
  const ids = accountIds[provider];
  return ids === undefined || ids === null ? [] : ids;
}

export function scheduleAccountColumns(
  accountIds: Partial<Record<Provider, string[] | null>>,
): ScheduleAccountColumns {
  return {
    youtube_account_ids: idsFor(accountIds, 'youtube'),
    instagram_account_ids: idsFor(accountIds, 'instagram'),
    bluesky_account_ids: idsFor(accountIds, 'bluesky'),
    linkedin_account_ids: idsFor(accountIds, 'linkedin'),
    threads_account_ids: idsFor(accountIds, 'threads'),
    facebook_account_ids: idsFor(accountIds, 'facebook'),
    pinterest_account_ids: idsFor(accountIds, 'pinterest'),
    threespeak_account_ids: idsFor(accountIds, '3speak'),
    rumble_account_ids: idsFor(accountIds, 'rumble'),
    fanvue_account_ids: idsFor(accountIds, 'fanvue'),
    telegram_account_ids: idsFor(accountIds, 'telegram'),
    tumblr_account_ids: idsFor(accountIds, 'tumblr'),
    ghost_account_ids: idsFor(accountIds, 'ghost'),
    wordpress_account_ids: idsFor(accountIds, 'wordpress'),
    blogger_account_ids: idsFor(accountIds, 'blogger'),
    mastodon_account_ids: idsFor(accountIds, 'mastodon'),
    devto_account_ids: idsFor(accountIds, 'devto'),
    hashnode_account_ids: idsFor(accountIds, 'hashnode'),
  };
}
