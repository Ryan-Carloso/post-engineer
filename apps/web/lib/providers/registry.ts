import type { SocialAccountRecord } from '@/lib/social-accounts';
import type { AccountData, AccountSyncStatus, InstagramAccountData } from '@/lib/types';
import type { BloggerAccountData, FanvueAccountData, GhostAccountData, WordpressAccountData } from './blog-account-data';

export type { BloggerAccountData, FanvueAccountData, GhostAccountData, WordpressAccountData } from './blog-account-data';

import { ACCOUNT_PROVIDERS, SOCIAL_PROVIDERS, isAccountProvider, isSocialProvider, type AccountProvider, type SocialProvider } from '@/lib/contracts/providers';
import { asOptionalNumber, asOptionalString, asStatistics, createdAtTimestamp, lastUsedTimestamp, type ProviderDef } from './provider-def';
import { normalizeTumblrBlogName } from '@/lib/tumblr-blog-name';

export { ACCOUNT_PROVIDERS, SOCIAL_PROVIDERS, isSocialProvider, type AccountProvider, type SocialProvider };

class UnmappableAccountError extends Error {}

export const INSTAGRAM_USERNAME_FALLBACK = 'instagram_user';
export const YOUTUBE_CHANNEL_NAME_FALLBACK = 'YouTube Account';
export const YOUTUBE_PLACEHOLDER_ACCOUNT_ID = 'unknown';
const WORDPRESS_USERNAME_FALLBACK = 'wordpress_user';

export interface BlueskyAccountData {
  provider: 'bluesky'; recordId: string; did: string;
  handle: string; displayName?: string; avatar?: string;
  connectedAt: number; lastUsed: number; status?: AccountSyncStatus;
}

export interface LinkedinAccountData {
  provider: 'linkedin'; recordId: string; providerAccountId: string;
  accountName: string | null; accountMetadata?: { kind?: 'member' | 'organization'; name?: string | null }; profilePictureUrl?: string;
  connectedAt: number; lastUsed: number; status?: AccountSyncStatus;
}

export interface ThreadsAccountData {
  provider: 'threads'; recordId: string; providerAccountId: string;
  accountName: string | null; profilePictureUrl?: string; connectedAt: number;
  lastUsed: number; status?: AccountSyncStatus;
}

export interface FacebookAccountData {
  provider: 'facebook'; recordId: string; providerAccountId: string;
  accountName: string | null; profilePictureUrl?: string; category?: string;
  followersCount?: number; connectedAt: number; lastUsed: number;
  status?: AccountSyncStatus;
}

export interface PinterestAccountData {
  provider: 'pinterest'; recordId: string; providerAccountId: string;
  accountName: string | null; profilePictureUrl?: string; connectedAt: number;
  lastUsed: number; status?: AccountSyncStatus;
}

export interface ThreespeakAccountData {
  provider: '3speak'; recordId: string; providerAccountId: string;
  accountName: string | null; connectedAt: number; lastUsed: number;
  status?: AccountSyncStatus;
}

export interface RumbleAccountData {
  provider: 'rumble'; recordId: string; providerAccountId: string;
  accountName: string | null; connectedAt: number; lastUsed: number;
  status?: AccountSyncStatus;
}

export interface KickAccountData {
  provider: 'kick'; recordId: string; providerAccountId: string;
  accountName: string | null; profilePictureUrl?: string; connectedAt: number;
  lastUsed: number; status?: AccountSyncStatus;
}

export interface TelegramAccountData {
  provider: 'telegram'; recordId: string; providerAccountId: string;
  accountName: string | null; chatType?: 'channel' | 'group' | 'supergroup'; username?: string;
  botUsername?: string; connectedAt: number; lastUsed: number;
  status?: AccountSyncStatus;
}

export interface DevtoAccountData {
  provider: 'devto';
  recordId: string;
  providerAccountId: string;
  accountName: string | null;
  username?: string;
  name?: string;
  profilePictureUrl?: string;
  connectedAt: number;
  lastUsed: number;
  status?: AccountSyncStatus;
}

export interface TumblrAccountData {
  provider: 'tumblr'; recordId: string; providerAccountId: string;
  accountName: string | null; blogIdentifier: string; blogName: string;
  blogTitle?: string | null; profilePictureUrl?: string; connectedAt: number;
  lastUsed: number; status?: AccountSyncStatus;
}

export type PublicAccountItem =
  | AccountData
  | InstagramAccountData
  | BlueskyAccountData
  | LinkedinAccountData
  | ThreadsAccountData
  | FacebookAccountData
  | PinterestAccountData
  | ThreespeakAccountData
  | RumbleAccountData
  | FanvueAccountData
  | KickAccountData
  | TelegramAccountData
  | TumblrAccountData
  | GhostAccountData
  | WordpressAccountData
  | BloggerAccountData
  | DevtoAccountData;

const youtubeDef: ProviderDef<true> = {
  supportsOAuthCallback: true,
  toPublicAccount(record) {
    const metadata = record.accountMetadata;
    const statistics = asStatistics(metadata.statistics);
    return {
      provider: 'youtube',
      recordId: record.id,
      channelId: record.providerAccountId,
      channelName: record.accountName || YOUTUBE_CHANNEL_NAME_FALLBACK,
      email: '',
      thumbnail: asOptionalString(metadata.thumbnail),
      customUrl: asOptionalString(metadata.customUrl),
      statistics,
      connectedAt: createdAtTimestamp(record),
      lastUsed: lastUsedTimestamp(record),
    };
  },
};

const instagramDef: ProviderDef<true> = {
  supportsOAuthCallback: true,
  toPublicAccount(record) {
    const metadata = record.accountMetadata;
    return {
      provider: 'instagram',
      recordId: record.id,
      igUserId: record.providerAccountId,
      username: record.accountName || INSTAGRAM_USERNAME_FALLBACK,
      name: asOptionalString(metadata.name) ?? '',
      profilePictureUrl: asOptionalString(metadata.profilePictureUrl),
      followersCount: asOptionalNumber(metadata.followersCount),
      mediaCount: asOptionalNumber(metadata.mediaCount),
      connectedAt: createdAtTimestamp(record),
      lastUsed: lastUsedTimestamp(record),
    };
  },
};

const blueskyDef: ProviderDef<false> = {
  supportsOAuthCallback: false,
  toPublicAccount(record) {
    return {
      provider: 'bluesky',
      recordId: record.id,
      did: record.providerAccountId,
      handle: record.accountName ?? 'bluesky.user',
      displayName: asOptionalString(record.accountMetadata.displayName),
      avatar: asOptionalString(record.accountMetadata.avatar),
      connectedAt: createdAtTimestamp(record),
      lastUsed: lastUsedTimestamp(record),
    };
  },
};

const linkedinDef: ProviderDef<true> = {
  supportsOAuthCallback: true,
  toPublicAccount(record) {
    const metadata = record.accountMetadata;
    const kind =
      metadata.kind === 'member' || metadata.kind === 'organization'
        ? metadata.kind
        : undefined;
    return {
      provider: 'linkedin',
      recordId: record.id,
      providerAccountId: record.providerAccountId,
      accountName: record.accountName,
      accountMetadata: {
        kind,
        name: asOptionalString(metadata.name),
      },
      profilePictureUrl: asOptionalString(metadata.picture),
      connectedAt: createdAtTimestamp(record),
      lastUsed: lastUsedTimestamp(record),
    };
  },
};

const threadsDef: ProviderDef<true> = {
  supportsOAuthCallback: true,
  toPublicAccount(record) {
    return {
      provider: 'threads',
      recordId: record.id,
      providerAccountId: record.providerAccountId,
      accountName: record.accountName,
      profilePictureUrl: asOptionalString(record.accountMetadata.profilePictureUrl),
      connectedAt: createdAtTimestamp(record),
      lastUsed: lastUsedTimestamp(record),
    };
  },
};

const facebookDef: ProviderDef<true> = {
  supportsOAuthCallback: true,
  toPublicAccount(record) {
    return {
      provider: 'facebook',
      recordId: record.id,
      providerAccountId: record.providerAccountId,
      accountName: record.accountName,
      profilePictureUrl: asOptionalString(record.accountMetadata.profilePictureUrl),
      category: asOptionalString(record.accountMetadata.category),
      followersCount: asOptionalNumber(record.accountMetadata.followersCount),
      connectedAt: createdAtTimestamp(record),
      lastUsed: lastUsedTimestamp(record),
    };
  },
};

const pinterestDef: ProviderDef<true> = {
  supportsOAuthCallback: true,
  toPublicAccount(record) {
    return {
      provider: 'pinterest',
      recordId: record.id,
      providerAccountId: record.providerAccountId,
      accountName: record.accountName,
      profilePictureUrl: asOptionalString(record.accountMetadata.profilePictureUrl),
      connectedAt: createdAtTimestamp(record),
      lastUsed: lastUsedTimestamp(record),
    };
  },
};

const threespeakDef: ProviderDef<false> = {
  supportsOAuthCallback: false,
  toPublicAccount(record) {
    return {
      provider: '3speak',
      recordId: record.id,
      providerAccountId: record.providerAccountId,
      accountName: record.accountName,
      connectedAt: createdAtTimestamp(record),
      lastUsed: lastUsedTimestamp(record),
    };
  },
};

const rumbleDef: ProviderDef<false> = {
  supportsOAuthCallback: false,
  toPublicAccount(record) {
    return {
      provider: 'rumble',
      recordId: record.id,
      providerAccountId: record.providerAccountId,
      accountName: record.accountName,
      connectedAt: createdAtTimestamp(record),
      lastUsed: lastUsedTimestamp(record),
    };
  },
};

const fanvueDef: ProviderDef<true> = {
  supportsOAuthCallback: true,
  toPublicAccount(record) {
    return {
      provider: 'fanvue',
      recordId: record.id,
      providerAccountId: record.providerAccountId,
      accountName: record.accountName,
      profilePictureUrl: asOptionalString(record.accountMetadata.profilePictureUrl),
      connectedAt: createdAtTimestamp(record),
      lastUsed: lastUsedTimestamp(record),
    };
  },
};

const kickDef: ProviderDef<true> = {
  supportsOAuthCallback: true,
  toPublicAccount(record) {
    return {
      provider: 'kick',
      recordId: record.id,
      providerAccountId: record.providerAccountId,
      accountName: record.accountName,
      profilePictureUrl: asOptionalString(record.accountMetadata.profilePictureUrl),
      connectedAt: createdAtTimestamp(record),
      lastUsed: lastUsedTimestamp(record),
    };
  },
};

const tumblrDef: ProviderDef<true> = {
  supportsOAuthCallback: true,
  toPublicAccount(record) {
    const metadata = record.accountMetadata;
    const blogName = normalizeTumblrBlogName(metadata.blogName);
    const blogIdentifier = asOptionalString(metadata.blogIdentifier)?.trim();
    if (blogName === null || blogIdentifier === undefined || blogIdentifier === '') {
      throw new UnmappableAccountError('Tumblr account is missing verified blog metadata. Reconnect the blog.');
    }
    return {
      provider: 'tumblr',
      recordId: record.id,
      providerAccountId: record.providerAccountId,
      accountName: record.accountName,
      blogIdentifier,
      blogName,
      blogTitle: asOptionalString(metadata.blogTitle) ?? null,
      profilePictureUrl: asOptionalString(metadata.profilePictureUrl),
      connectedAt: createdAtTimestamp(record),
      lastUsed: lastUsedTimestamp(record),
    };
  },
};

const bloggerDef: ProviderDef<true> = {
  supportsOAuthCallback: true,
  toPublicAccount(record) {
    const metadata = record.accountMetadata;
    const blogUrl = asOptionalString(metadata.blogUrl);
    if (blogUrl === undefined || blogUrl === '') {
      throw new Error('Blogger account is missing verified blog metadata. Reconnect the blog.');
    }
    const customDomain = asOptionalString(metadata.customDomain);
    return {
      provider: 'blogger',
      recordId: record.id,
      providerAccountId: record.providerAccountId,
      accountName: record.accountName,
      blogUrl,
      customDomain: customDomain === undefined ? null : customDomain,
      profilePictureUrl: asOptionalString(metadata.profilePictureUrl),
      connectedAt: createdAtTimestamp(record),
      lastUsed: lastUsedTimestamp(record),
    };
  },
};

const telegramDef: ProviderDef<false> = {
  supportsOAuthCallback: false,
  toPublicAccount(record) {
    const metadata = record.accountMetadata;
    const chatType =
      metadata.chatType === 'channel' || metadata.chatType === 'group' || metadata.chatType === 'supergroup'
        ? metadata.chatType
        : undefined;
    return {
      provider: 'telegram',
      recordId: record.id,
      providerAccountId: record.providerAccountId,
      accountName: record.accountName,
      chatType,
      username: asOptionalString(metadata.username),
      botUsername: asOptionalString(metadata.botUsername),
      connectedAt: createdAtTimestamp(record),
      lastUsed: lastUsedTimestamp(record),
    };
  },
};

const ghostDef: ProviderDef<false> = {
  supportsOAuthCallback: false,
  toPublicAccount(record) {
    const metadata = record.accountMetadata;
    return {
      provider: 'ghost',
      recordId: record.id,
      providerAccountId: record.providerAccountId,
      accountName: record.accountName,
      siteTitle: asOptionalString(metadata.siteTitle),
      siteUrl: asOptionalString(metadata.siteUrl),
      icon: asOptionalString(metadata.icon),
      connectedAt: createdAtTimestamp(record),
      lastUsed: lastUsedTimestamp(record),
    };
  },
};

const wordpressDef: ProviderDef<false> = {
  supportsOAuthCallback: false,
  toPublicAccount(record) {
    const metadata = record.accountMetadata;
    const siteUrl = asOptionalString(metadata.siteUrl) ?? record.providerAccountId.replace(/:\d+$/, '');
    return {
      provider: 'wordpress',
      recordId: record.id,
      providerAccountId: record.providerAccountId,
      siteUrl,
      home: asOptionalString(metadata.home) ?? siteUrl,
      siteName: asOptionalString(metadata.siteName) ?? record.accountName ?? null,
      username: asOptionalString(metadata.username) ?? record.accountName ?? WORDPRESS_USERNAME_FALLBACK,
      avatar: asOptionalString(metadata.avatar),
      connectedAt: createdAtTimestamp(record),
      lastUsed: lastUsedTimestamp(record),
    };
  },
};

const devtoDef: ProviderDef<false> = {
  supportsOAuthCallback: false,
  toPublicAccount(record) {
    const metadata = record.accountMetadata;
    const profileImage = asOptionalString(metadata.profile_image) ?? asOptionalString(metadata.profilePictureUrl);
    return {
      provider: 'devto',
      recordId: record.id,
      providerAccountId: record.providerAccountId,
      accountName: record.accountName,
      username: asOptionalString(metadata.username),
      name: asOptionalString(metadata.name) ?? record.accountName ?? undefined,
      profilePictureUrl: profileImage === undefined || profileImage === '' ? undefined : profileImage,
      connectedAt: createdAtTimestamp(record),
      lastUsed: lastUsedTimestamp(record),
    };
  },
};

export const PROVIDER_REGISTRY = {
  youtube: youtubeDef,
  instagram: instagramDef,
  bluesky: blueskyDef,
  linkedin: linkedinDef,
  threads: threadsDef,
  facebook: facebookDef,
  pinterest: pinterestDef,
  '3speak': threespeakDef,
  rumble: rumbleDef,
  fanvue: fanvueDef,
  kick: kickDef,
  telegram: telegramDef,
  wordpress: wordpressDef,
  blogger: bloggerDef,
  devto: devtoDef,
  youtube: youtubeDef, instagram: instagramDef, bluesky: blueskyDef, linkedin: linkedinDef,
  threads: threadsDef, facebook: facebookDef, pinterest: pinterestDef, '3speak': threespeakDef,
  rumble: rumbleDef, fanvue: fanvueDef, kick: kickDef, telegram: telegramDef,
  tumblr: tumblrDef, ghost: ghostDef, wordpress: wordpressDef, blogger: bloggerDef,
} satisfies Record<AccountProvider, ProviderDef>;

export type OAuthProvider = {
  [K in AccountProvider]: (typeof PROVIDER_REGISTRY)[K]['supportsOAuthCallback'] extends true ? K : never;
}[AccountProvider];

export function isOAuthProvider(value: unknown): value is OAuthProvider {
  return isAccountProvider(value) && PROVIDER_REGISTRY[value].supportsOAuthCallback;
}

export function toPublicAccount(record: SocialAccountRecord, status: AccountSyncStatus = 'ok'): PublicAccountItem {
  if (!isAccountProvider(record.provider)) {
    throw new Error(`Unknown social provider: ${String(record.provider)}`);
  }
  return { ...PROVIDER_REGISTRY[record.provider].toPublicAccount(record), status };
}

export function toPublicAccountSafe(record: SocialAccountRecord, status: AccountSyncStatus = 'ok'): PublicAccountItem | null {
  if (!isAccountProvider(record.provider)) return null;
  try {
    return { ...PROVIDER_REGISTRY[record.provider].toPublicAccount(record), status };
  } catch (error) {
    if (error instanceof UnmappableAccountError) return null;
    throw error;
  }
}
