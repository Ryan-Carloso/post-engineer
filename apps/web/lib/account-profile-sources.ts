import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { getSocialAccountTokens, type SocialAccountRecord } from './social-accounts';
import { INSTAGRAM_USERNAME_FALLBACK, YOUTUBE_PLACEHOLDER_ACCOUNT_ID, type AccountProvider } from './providers/registry';
import { InstagramService } from './instagram';
import { fetchThreadsProfile } from './threads';
import { fetchFacebookPageProfile } from './facebook';
import { fetchPinterestUserProfile } from './pinterest';
import { getValidPinterestAccessToken } from './pinterest-tokens';
import { fetchFanvueProfile } from './fanvue';
import { getValidFanvueAccessToken } from './fanvue-tokens';
import { fetchKickProfile } from './kick';
import { getValidKickAccessToken } from './kick-tokens';
import { fetchLinkedInMemberProfile } from './linkedin';
import { fetchBlueskyPublicProfile } from './bluesky-profile';
import { createGoogleOAuth2Client } from './youtube';
import { fetchYouTubeChannel } from './youtube-channel';
import { fetchThreespeakProfile } from './threespeak-hive';
import { fetchTumblrBlogInfo } from './tumblr';
import { normalizeTumblrBlogName } from './tumblr-blog-name';
import { fetchGhostSite, parseGhostAdminKey } from './ghost';
import { GhostError } from './errors';
import { fetchBloggerBlogInfo } from './blogger';
import { getDevtoUser } from './devto';
import {
  fetchMastodonInstance,
  mastodonAccountMetadata,
  mastodonHandle,
  mastodonInstanceFromMetadata,
  verifyMastodonCredentials,
} from './mastodon';

export interface FetchedProfile {
  accountName: string | null;
  pictureUrl: string | null;
  metadata: Record<string, unknown>;
}

export interface ProfileSource {
  pictureKey: string;
  applies(record: SocialAccountRecord): boolean;
  fetch(supabase: SupabaseClient, userId: string, record: SocialAccountRecord, preloadedAccessToken?: string): Promise<FetchedProfile>;
}

async function accessToken(
  supabase: SupabaseClient,
  userId: string,
  record: SocialAccountRecord,
  preloadedAccessToken?: string,
): Promise<string> {
  if (preloadedAccessToken !== undefined) return preloadedAccessToken;
  const { tokens } = await getSocialAccountTokens(supabase, userId, record.provider, record.providerAccountId);
  return String(tokens.access_token);
}

const always = (): boolean => true;

const instagram: ProfileSource = {
  pictureKey: 'profilePictureUrl',
  applies: always,
  async fetch(supabase, userId, record, preloadedAccessToken) {
    const profile = await new InstagramService().getProfile(await accessToken(supabase, userId, record, preloadedAccessToken));
    const username = profile.username === INSTAGRAM_USERNAME_FALLBACK ? null : profile.username;
    return {
      accountName: username,
      pictureUrl: profile.profilePictureUrl ?? null,
      metadata: {
        username: username ?? undefined,
        name: profile.name,
        profilePictureUrl: profile.profilePictureUrl,
        followersCount: profile.followersCount,
        mediaCount: profile.mediaCount,
      },
    };
  },
};

const threads: ProfileSource = {
  pictureKey: 'profilePictureUrl',
  applies: always,
  async fetch(supabase, userId, record, preloadedAccessToken) {
    const profile = await fetchThreadsProfile(await accessToken(supabase, userId, record, preloadedAccessToken));
    return {
      accountName: profile.username,
      pictureUrl: profile.profilePictureUrl,
      metadata: { profilePictureUrl: profile.profilePictureUrl },
    };
  },
};

const youtube: ProfileSource = {
  pictureKey: 'thumbnail',
  applies: always,
  async fetch(supabase, userId, record) {
    const { tokens } = await getSocialAccountTokens(supabase, userId, 'youtube', record.providerAccountId);
    const client = await createGoogleOAuth2Client();
    client.setCredentials(tokens);
    const channel = await fetchYouTubeChannel(
      client,
      record.providerAccountId === YOUTUBE_PLACEHOLDER_ACCOUNT_ID ? { mine: true } : { id: record.providerAccountId },
    );
    if (channel === null) throw new Error('YOUTUBE_CHANNEL_NOT_FOUND: channel not returned');
    return {
      accountName: channel.title,
      pictureUrl: channel.thumbnail,
      metadata: {
        thumbnail: channel.thumbnail,
        customUrl: channel.customUrl,
        statistics: channel.statistics,
      },
    };
  },
};

const bluesky: ProfileSource = {
  pictureKey: 'avatar',
  applies: always,
  async fetch(_supabase, _userId, record) {
    const profile = await fetchBlueskyPublicProfile(record.providerAccountId);
    return {
      accountName: profile.handle,
      pictureUrl: profile.avatar,
      metadata: { displayName: profile.displayName, avatar: profile.avatar },
    };
  },
};

const linkedin: ProfileSource = {
  pictureKey: 'picture',
  applies: (record) => record.accountMetadata.kind === 'member',
  async fetch(supabase, userId, record, preloadedAccessToken) {
    const profile = await fetchLinkedInMemberProfile(await accessToken(supabase, userId, record, preloadedAccessToken));
    return {
      accountName: profile.name,
      pictureUrl: profile.picture,
      metadata: { name: profile.name, picture: profile.picture },
    };
  },
};

const facebook: ProfileSource = {
  pictureKey: 'profilePictureUrl',
  applies: always,
  async fetch(supabase, userId, record, preloadedAccessToken) {
    const profile = await fetchFacebookPageProfile(
      record.providerAccountId,
      await accessToken(supabase, userId, record, preloadedAccessToken),
    );
    return {
      accountName: profile.name,
      pictureUrl: profile.pictureUrl,
      metadata: {
        name: profile.name,
        category: profile.category,
        profilePictureUrl: profile.pictureUrl,
        followersCount: profile.followersCount ?? undefined,
      },
    };
  },
};

const pinterest: ProfileSource = {
  pictureKey: 'profilePictureUrl',
  applies: always,
  async fetch(supabase, userId, record) {
    const profile = await fetchPinterestUserProfile(
      await getValidPinterestAccessToken(supabase, userId, record.providerAccountId),
    );
    return {
      accountName: profile.username,
      pictureUrl: profile.profileImage,
      metadata: {
        name: profile.username,
        profilePictureUrl: profile.profileImage,
      },
    };
  },
};

const threespeak: ProfileSource = {
  pictureKey: 'profilePictureUrl',
  applies: always,
  async fetch(_supabase, _userId, record) {
    const profile = await fetchThreespeakProfile(record.providerAccountId);
    return {
      accountName: profile.displayName,
      pictureUrl: profile.pictureUrl,
      metadata: { name: profile.displayName, profilePictureUrl: profile.pictureUrl },
    };
  },
};

const rumble: ProfileSource = {
  pictureKey: 'profilePictureUrl',
  applies: () => false,
  async fetch() {
    throw new Error('RUMBLE_PROFILE_UNAVAILABLE: Rumble has no profile API');
  },
};

const fanvue: ProfileSource = {
  pictureKey: 'profilePictureUrl',
  applies: always,
  async fetch(supabase, userId, record) {
    const profile = await fetchFanvueProfile(
      await getValidFanvueAccessToken(supabase, userId, record.providerAccountId),
    );
    return {
      accountName: profile.displayName ?? profile.username,
      pictureUrl: profile.avatarUrl,
      metadata: {
        name: profile.displayName ?? profile.username,
        profilePictureUrl: profile.avatarUrl,
      },
    };
  },
};

const kick: ProfileSource = {
  pictureKey: 'profilePictureUrl',
  applies: always,
  async fetch(supabase, userId, record) {
    const profile = await fetchKickProfile(
      await getValidKickAccessToken(supabase, userId, record.providerAccountId),
    );
    return {
      accountName: profile.name,
      pictureUrl: profile.profilePictureUrl,
      metadata: {
        name: profile.name,
        profilePictureUrl: profile.profilePictureUrl,
      },
    };
  },
};

const tumblr: ProfileSource = {
  pictureKey: 'profilePictureUrl',
  applies: always,
  async fetch(supabase, userId, record, preloadedAccessToken) {
    const metadata = record.accountMetadata;
    const blogIdentifier = typeof metadata.blogIdentifier === 'string' ? metadata.blogIdentifier.trim() : '';
    if (blogIdentifier === '') {
      throw new Error('Tumblr account is missing its blog identifier. Reconnect the blog.');
    }
    const blog = await fetchTumblrBlogInfo(
      blogIdentifier,
      await accessToken(supabase, userId, record, preloadedAccessToken),
    );
    const blogName = normalizeTumblrBlogName(blog.name);
    if (blogName === null) {
      throw new Error('Tumblr did not return a valid blog name for this account. Reconnect the blog.');
    }
    const accountName = blog.title !== null && blog.title.trim() !== '' ? blog.title : blogName;
    return {
      accountName,
      pictureUrl: blog.avatarUrl,
      metadata: {
        blogIdentifier: blog.identifier,
        blogName,
        blogTitle: blog.title ?? undefined,
        profilePictureUrl: blog.avatarUrl ?? undefined,
      },
    };
  },
};

const ghost: ProfileSource = {
  pictureKey: 'icon',
  applies: always,
  async fetch(supabase, userId, record, preloadedAccessToken) {
    const rawKey = await accessToken(supabase, userId, record, preloadedAccessToken);
    const key = parseGhostAdminKey(rawKey);
    if (key === null) throw new GhostError('invalid_key', 'Ghost Admin API key is missing or invalid.');
    const site = await fetchGhostSite(record.providerAccountId, key);
    return {
      accountName: site.title,
      pictureUrl: site.icon ?? null,
      metadata: {
        siteTitle: site.title,
        siteUrl: site.url,
        icon: site.icon,
      },
    };
  },
};

const blogger: ProfileSource = {
  pictureKey: 'profilePictureUrl',
  applies: always,
  async fetch(supabase, userId, record, preloadedAccessToken) {
    const metadata = record.accountMetadata;
    const blogId = typeof metadata.blogId === 'string' ? metadata.blogId.trim() : '';
    if (blogId === '') {
      throw new Error('Blogger account is missing its blog id. Reconnect the blog.');
    }
    const blog = await fetchBloggerBlogInfo(
      blogId,
      await accessToken(supabase, userId, record, preloadedAccessToken),
    );
    return {
      accountName: blog.name,
      pictureUrl: blog.avatarUrl,
      metadata: {
        blogId: blog.id,
        blogName: blog.name,
        blogUrl: blog.url,
        customDomain: blog.customDomain,
        profilePictureUrl: blog.avatarUrl ?? undefined,
      },
    };
  },
};

const telegram: ProfileSource = {
  pictureKey: 'profilePictureUrl',
  applies: () => false,
  async fetch(_supabase, _userId, record) {
    return { accountName: record.accountName, pictureUrl: null, metadata: {} };
  },
};

const wordpress: ProfileSource = {
  pictureKey: 'avatar',
  applies: () => false,
  async fetch(_supabase, _userId, record) {
    return { accountName: record.accountName, pictureUrl: null, metadata: {} };
  },
};

const devto: ProfileSource = {
  pictureKey: 'profile_image',
  applies: always,
  async fetch(supabase, userId, record, preloadedAccessToken) {
    const profile = await getDevtoUser(await accessToken(supabase, userId, record, preloadedAccessToken));
    return {
      accountName: profile.name,
      pictureUrl: profile.profileImage === '' ? null : profile.profileImage,
      metadata: {
        username: profile.username,
        name: profile.name,
        profile_image: profile.profileImage,
      },
    };
  },
};

const mastodon: ProfileSource = {
  pictureKey: 'profilePictureUrl',
  applies: always,
  async fetch(supabase, userId, record, preloadedAccessToken) {
    const instanceHost = mastodonInstanceFromMetadata(record.accountMetadata);
    if (instanceHost === null) {
      throw new Error('MASTODON_INSTANCE_MISSING: Mastodon account metadata has no instance');
    }
    const token = await accessToken(supabase, userId, record, preloadedAccessToken);
    const profile = await verifyMastodonCredentials(instanceHost, token);
    const instance = await fetchMastodonInstance(instanceHost);
    return {
      accountName: mastodonHandle(profile.acct, instance.host),
      pictureUrl: profile.avatar,
      metadata: {
        ...mastodonAccountMetadata(instance, profile),
        profileSyncedAt: new Date().toISOString(),
      },
    };
  },
};

const hashnode: ProfileSource = {
  pictureKey: 'avatar',
  applies: () => false,
  async fetch(_supabase, _userId, record) {
    const avatar = record.accountMetadata.avatar;
    return {
      accountName: record.accountName,
      pictureUrl: typeof avatar === 'string' && avatar !== '' ? avatar : null,
      metadata: record.accountMetadata,
    };
  },
};

export const PROFILE_SOURCES: Record<AccountProvider, ProfileSource> = {
  youtube,
  instagram,
  bluesky,
  linkedin,
  threads,
  facebook,
  pinterest,
  '3speak': threespeak,
  rumble,
  fanvue,
  telegram,
  tumblr,
  ghost,
  wordpress,
  blogger,
  devto,
  mastodon,
  hashnode,
  kick,
};
