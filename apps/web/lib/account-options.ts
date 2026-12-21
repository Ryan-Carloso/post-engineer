import { SCHEDULE_ACCOUNT_COLUMNS } from '@/lib/contracts/providers';
import type { AccountProvider, PublicAccountItem } from '@/lib/providers/registry';
import { mastodonHandle } from '@/lib/mastodon-text';
import { normalizeTumblrBlogName } from '@/lib/tumblr-blog-name';

export const PROVIDER_LABELS: Record<AccountProvider, string> = {
  youtube: 'YouTube',
  instagram: 'Instagram',
  bluesky: 'Bluesky',
  linkedin: 'LinkedIn',
  threads: 'Threads',
  facebook: 'Facebook',
  pinterest: 'Pinterest',
  '3speak': '3Speak',
  rumble: 'Rumble',
  fanvue: 'Fanvue',
  telegram: 'Telegram',
  tumblr: 'Tumblr',
  ghost: 'Ghost',
  wordpress: 'WordPress',
  blogger: 'Blogger',
  mastodon: 'Mastodon',
  devto: 'Dev.to',
  hashnode: 'Hashnode',
  kick: 'Kick',
};

const SCHEDULE_ACCOUNT_ID_KEYS = Object.values(SCHEDULE_ACCOUNT_COLUMNS).map((column) =>
  column.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()),
) as ScheduleAccountIdKey[];
type CamelCase<S extends string> = S extends `${infer Head}_${infer Tail}`
  ? `${Head}${Capitalize<CamelCase<Tail>>}`
  : S;
type ScheduleAccountIdKey = CamelCase<(typeof SCHEDULE_ACCOUNT_COLUMNS)[keyof typeof SCHEDULE_ACCOUNT_COLUMNS]>;

export function scheduleAccountIds(schedule: Partial<Record<ScheduleAccountIdKey, string[] | null>>): string[] {
  const ids: string[] = [];
  for (const key of SCHEDULE_ACCOUNT_ID_KEYS) {
    const value = schedule[key];
    if (value !== undefined && value !== null) ids.push(...value);
  }
  return ids;
}

export interface AccountOption {
  id: string;
  provider: AccountProvider;
  label: string;
}

export function formatSocialHandle(handle: string): string {
  const trimmed = handle.trim().replace(/^@+/, '');
  return `@${trimmed}`;
}

const ACCOUNT_OPTION_BUILDERS: Record<AccountProvider, (account: PublicAccountItem) => AccountOption> = {
  youtube: (account) => {
    if (account.provider !== 'youtube') throw new Error(`accountOption: youtube builder got a ${account.provider} account`);
    return { id: account.channelId, provider: 'youtube', label: account.channelName };
  },
  instagram: (account) => {
    if (account.provider !== 'instagram') throw new Error(`accountOption: instagram builder got a ${account.provider} account`);
    return { id: account.igUserId, provider: 'instagram', label: formatSocialHandle(account.username) };
  },
  bluesky: (account) => {
    if (account.provider !== 'bluesky') throw new Error(`accountOption: bluesky builder got a ${account.provider} account`);
    return { id: account.did, provider: 'bluesky', label: formatSocialHandle(account.handle) };
  },
  linkedin: (account) => {
    if (account.provider !== 'linkedin') throw new Error(`accountOption: linkedin builder got a ${account.provider} account`);
    return { id: account.providerAccountId, provider: 'linkedin', label: account.accountName ?? account.providerAccountId };
  },
  threads: (account) => {
    if (account.provider !== 'threads') throw new Error(`accountOption: threads builder got a ${account.provider} account`);
    return {
      id: account.providerAccountId,
      provider: 'threads',
      label: account.accountName === null ? account.providerAccountId : formatSocialHandle(account.accountName),
    };
  },
  facebook: (account) => {
    if (account.provider !== 'facebook') throw new Error(`accountOption: facebook builder got a ${account.provider} account`);
    return { id: account.providerAccountId, provider: 'facebook', label: account.accountName ?? account.providerAccountId };
  },
  pinterest: (account) => {
    if (account.provider !== 'pinterest') throw new Error(`accountOption: pinterest builder got a ${account.provider} account`);
    return { id: account.providerAccountId, provider: 'pinterest', label: account.accountName ?? account.providerAccountId };
  },
  '3speak': (account) => {
    if (account.provider !== '3speak') throw new Error(`accountOption: 3speak builder got a ${account.provider} account`);
    return { id: account.providerAccountId, provider: '3speak', label: account.accountName ?? account.providerAccountId };
  },
  rumble: (account) => {
    if (account.provider !== 'rumble') throw new Error(`accountOption: rumble builder got a ${account.provider} account`);
    return { id: account.providerAccountId, provider: 'rumble', label: account.accountName ?? account.providerAccountId };
  },
  fanvue: (account) => {
    if (account.provider !== 'fanvue') throw new Error(`accountOption: fanvue builder got a ${account.provider} account`);
    return { id: account.providerAccountId, provider: 'fanvue', label: account.accountName ?? account.providerAccountId };
  },
  telegram: (account) => {
    if (account.provider !== 'telegram') throw new Error(`accountOption: telegram builder got a ${account.provider} account`);
    return { id: account.providerAccountId, provider: 'telegram', label: account.accountName ?? account.providerAccountId };
  },
  tumblr: (account) => {
    if (account.provider !== 'tumblr') throw new Error(`accountOption: tumblr builder got a ${account.provider} account`);
    const blogName = normalizeTumblrBlogName(account.blogName);
    return { id: account.providerAccountId, provider: 'tumblr', label: blogName ?? account.providerAccountId };
  },
  ghost: (account) => {
    if (account.provider !== 'ghost') throw new Error(`accountOption: ghost builder got a ${account.provider} account`);
    return { id: account.providerAccountId, provider: 'ghost', label: account.accountName ?? account.providerAccountId };
  },
  wordpress: (account) => {
    if (account.provider !== 'wordpress') throw new Error(`accountOption: wordpress builder got a ${account.provider} account`);
    const site = account.siteName ?? account.siteUrl;
    return { id: account.providerAccountId, provider: 'wordpress', label: `${site} (${account.username})` };
  },
  blogger: (account) => {
    if (account.provider !== 'blogger') throw new Error(`accountOption: blogger builder got a ${account.provider} account`);
    return { id: account.providerAccountId, provider: 'blogger', label: account.accountName ?? account.providerAccountId };
  },
  mastodon: (account) => {
    if (account.provider !== 'mastodon') throw new Error(`accountOption: mastodon builder got a ${account.provider} account`);
    return { id: account.providerAccountId, provider: 'mastodon', label: mastodonHandle(account.acct, account.instance) };
  },
  devto: (account) => {
    if (account.provider !== 'devto') throw new Error(`accountOption: devto builder got a ${account.provider} account`);
    return {
      id: account.providerAccountId,
      provider: 'devto',
      label: account.username === undefined ? account.accountName ?? account.providerAccountId : formatSocialHandle(account.username),
    };
  },
  hashnode: (account) => {
    if (account.provider !== 'hashnode') throw new Error(`accountOption: hashnode builder got a ${account.provider} account`);
    return {
      id: account.providerAccountId,
      provider: 'hashnode',
      label: account.accountName ?? account.publicationHost ?? account.providerAccountId,
    };
  },
  kick: (account) => {
    if (account.provider !== 'kick') throw new Error(`accountOption: kick builder got a ${account.provider} account`);
    return { id: account.providerAccountId, provider: 'kick', label: account.accountName ?? account.providerAccountId };
  },
};

export function accountOption(account: PublicAccountItem): AccountOption {
  return ACCOUNT_OPTION_BUILDERS[account.provider](account);
}
