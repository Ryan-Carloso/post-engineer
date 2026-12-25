import type { AccountData, AccountSyncStatus, InstagramAccountData } from '@/lib/types';

export interface BlueskyAccountData {
  provider: 'bluesky';
  recordId: string;
  did: string;
  handle: string;
  displayName?: string;
  avatar?: string;
  connectedAt: number;
  lastUsed: number;
  status?: AccountSyncStatus;
}

export interface LinkedinAccountData {
  provider: 'linkedin';
  recordId: string;
  providerAccountId: string;
  accountName: string | null;
  accountMetadata?: { kind?: 'member' | 'organization'; name?: string | null };
  profilePictureUrl?: string;
  connectedAt: number;
  lastUsed: number;
  status?: AccountSyncStatus;
}

export interface ThreadsAccountData {
  provider: 'threads';
  recordId: string;
  providerAccountId: string;
  accountName: string | null;
  profilePictureUrl?: string;
  connectedAt: number;
  lastUsed: number;
  status?: AccountSyncStatus;
}

export interface FacebookAccountData {
  provider: 'facebook';
  recordId: string;
  providerAccountId: string;
  accountName: string | null;
  profilePictureUrl?: string;
  category?: string;
  followersCount?: number;
  connectedAt: number;
  lastUsed: number;
  status?: AccountSyncStatus;
}

export interface PinterestAccountData {
  provider: 'pinterest';
  recordId: string;
  providerAccountId: string;
  accountName: string | null;
  profilePictureUrl?: string;
  connectedAt: number;
  lastUsed: number;
  status?: AccountSyncStatus;
}

export interface ThreespeakAccountData {
  provider: '3speak';
  recordId: string;
  providerAccountId: string;
  accountName: string | null;
  connectedAt: number;
  lastUsed: number;
  status?: AccountSyncStatus;
  pausedReason?: 'rc_quota';
}

export interface RumbleAccountData {
  provider: 'rumble';
  recordId: string;
  providerAccountId: string;
  accountName: string | null;
  connectedAt: number;
  lastUsed: number;
  status?: AccountSyncStatus;
}

export interface KickAccountData {
  provider: 'kick';
  recordId: string;
  providerAccountId: string;
  accountName: string | null;
  profilePictureUrl?: string;
  connectedAt: number;
  lastUsed: number;
  status?: AccountSyncStatus;
}

export interface TelegramAccountData {
  provider: 'telegram';
  recordId: string;
  providerAccountId: string;
  accountName: string | null;
  chatType?: 'channel' | 'group' | 'supergroup';
  username?: string;
  botUsername?: string;
  connectedAt: number;
  lastUsed: number;
  status?: AccountSyncStatus;
}

export interface GhostAccountData {
  provider: 'ghost';
  recordId: string;
  providerAccountId: string;
  accountName: string | null;
  siteTitle?: string;
  siteUrl?: string;
  icon?: string;
  connectedAt: number;
  lastUsed: number;
  status?: AccountSyncStatus;
}

export interface WordpressAccountData {
  provider: 'wordpress';
  recordId: string;
  providerAccountId: string;
  siteUrl: string;
  home: string;
  siteName: string | null;
  username: string;
  avatar?: string;
  connectedAt: number;
  lastUsed: number;
  status?: AccountSyncStatus;
}

export interface BloggerAccountData {
  provider: 'blogger';
  recordId: string;
  providerAccountId: string;
  accountName: string | null;
  blogUrl: string;
  customDomain?: string | null;
  profilePictureUrl?: string;
  connectedAt: number;
  lastUsed: number;
  status?: AccountSyncStatus;
}

export interface FanvueAccountData {
  provider: 'fanvue';
  recordId: string;
  providerAccountId: string;
  accountName: string | null;
  profilePictureUrl?: string;
  connectedAt: number;
  lastUsed: number;
  status?: AccountSyncStatus;
}

export interface TumblrAccountData {
  provider: 'tumblr';
  recordId: string;
  providerAccountId: string;
  accountName: string | null;
  blogIdentifier: string;
  blogName: string;
  blogTitle?: string | null;
  profilePictureUrl?: string;
  connectedAt: number;
  lastUsed: number;
  status?: AccountSyncStatus;
}

export interface MastodonAccountData {
  provider: 'mastodon';
  recordId: string;
  providerAccountId: string;
  accountName: string | null;
  instance: string;
  acct: string;
  displayName?: string;
  avatar?: string;
  profilePictureUrl?: string;
  connectedAt: number;
  lastUsed: number;
  status?: AccountSyncStatus;
}

export interface HashnodeAccountData {
  provider: 'hashnode';
  recordId: string;
  providerAccountId: string;
  accountName: string | null;
  publicationUrl: string;
  publicationHost: string;
  profilePictureUrl?: string;
  connectedAt: number;
  lastUsed: number;
  status?: AccountSyncStatus;
}

export type PublicAccountItem = AccountData | InstagramAccountData | BlueskyAccountData | LinkedinAccountData | ThreadsAccountData | FacebookAccountData | PinterestAccountData | ThreespeakAccountData | RumbleAccountData | FanvueAccountData | KickAccountData | TelegramAccountData | TumblrAccountData | GhostAccountData | WordpressAccountData
  | BloggerAccountData | MastodonAccountData | HashnodeAccountData;

