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
  hashnode: 'Hashnode',
  kick: 'Kick',
};
export function scheduleAccountIds(schedule: {
  youtubeAccountIds?: string[];
  instagramAccountIds?: string[];
  blueskyAccountIds?: string[];
  linkedinAccountIds?: string[];
  threadsAccountIds?: string[];
  facebookAccountIds?: string[];
  pinterestAccountIds?: string[];
  threespeakAccountIds?: string[];
  rumbleAccountIds?: string[];
  fanvueAccountIds?: string[];
  telegramAccountIds?: string[];
  tumblrAccountIds?: string[] | null;
  ghostAccountIds?: string[];
  wordpressAccountIds?: string[] | null;
  bloggerAccountIds?: string[];
  mastodonAccountIds?: string[];
  hashnodeAccountIds?: string[];
}): string[] {
  return [
    ...(schedule.youtubeAccountIds ?? []),
    ...(schedule.instagramAccountIds ?? []),
    ...(schedule.blueskyAccountIds ?? []),
    ...(schedule.linkedinAccountIds ?? []),
    ...(schedule.threadsAccountIds ?? []),
    ...(schedule.facebookAccountIds ?? []),
    ...(schedule.pinterestAccountIds ?? []),
    ...(schedule.threespeakAccountIds ?? []),
    ...(schedule.rumbleAccountIds ?? []),
    ...(schedule.fanvueAccountIds ?? []),
    ...(schedule.telegramAccountIds ?? []),
    ...(schedule.tumblrAccountIds === undefined || schedule.tumblrAccountIds === null ? [] : schedule.tumblrAccountIds),
    ...(schedule.ghostAccountIds === undefined ? [] : schedule.ghostAccountIds),
    ...(schedule.wordpressAccountIds === undefined || schedule.wordpressAccountIds === null
      ? []
      : schedule.wordpressAccountIds),
    ...(schedule.bloggerAccountIds === undefined ? [] : schedule.bloggerAccountIds),
    ...(schedule.mastodonAccountIds === undefined ? [] : schedule.mastodonAccountIds),
    ...(Array.isArray(schedule.hashnodeAccountIds) ? schedule.hashnodeAccountIds : []),
  ];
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
