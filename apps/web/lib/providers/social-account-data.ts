import type { AccountSyncStatus } from '@/lib/types';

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

