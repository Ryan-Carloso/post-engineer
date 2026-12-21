import type { AccountSyncStatus } from '@/lib/types';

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

export interface TumblrAccountData {
  provider: 'tumblr'; recordId: string; providerAccountId: string;
  accountName: string | null; blogIdentifier: string; blogName: string;
  blogTitle?: string | null; profilePictureUrl?: string; connectedAt: number;
  lastUsed: number; status?: AccountSyncStatus;
}
