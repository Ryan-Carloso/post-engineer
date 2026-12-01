import type { SocialProvider } from '@/lib/providers/registry';
import type { PersonaDefaultAccounts } from '@/lib/persona-publishing-accounts';

export const SCHEDULE_ACCOUNT_COLUMN = {
  youtube: 'youtube_account_ids',
  instagram: 'instagram_account_ids',
  bluesky: 'bluesky_account_ids',
  linkedin: 'linkedin_account_ids',
  threads: 'threads_account_ids',
  facebook: 'facebook_account_ids',
  pinterest: 'pinterest_account_ids',
  '3speak': 'threespeak_account_ids',
  rumble: 'rumble_account_ids',
  fanvue: 'fanvue_account_ids',
  telegram: 'telegram_account_ids',
} as const satisfies Record<SocialProvider, string>;

export function scheduleAccountFields(accounts: PersonaDefaultAccounts): Record<string, string[] | string> {
  const fields: Record<string, string[] | string> = {};
  const providers: SocialProvider[] = [];
  for (const provider of Object.keys(SCHEDULE_ACCOUNT_COLUMN) as SocialProvider[]) {
    const ids = accounts[provider];
    fields[SCHEDULE_ACCOUNT_COLUMN[provider]] = ids;
    if (ids.length > 0) providers.push(provider);
  }
  fields.providers = providers;
  fields.times = [];
  return fields;
}
