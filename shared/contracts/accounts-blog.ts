import { z } from 'zod';

const ACCOUNT_SYNC_STATUSES = ['ok', 'error'] as const;

export const ACCOUNT_BREAK_REASONS = [
  'token_undecryptable',
  'unauthorized',
  'email_not_verified',
  'account_suspended',
  'insufficient_scopes',
  'invalid_site_url',
] as const;

const accountStatus = z.enum(ACCOUNT_SYNC_STATUSES).optional();
export const accountTimestamps = { connectedAt: z.number(), lastUsed: z.number(), status: accountStatus, statusReason: z.enum(ACCOUNT_BREAK_REASONS).optional() };

export const BloggerAccountSchema = z.object({
  provider: z.literal('blogger'),
  recordId: z.string(),
  providerAccountId: z.string(),
  accountName: z.string().nullable(),
  blogUrl: z.string(),
  customDomain: z.string().nullable().optional(),
  profilePictureUrl: z.string().optional(),
  ...accountTimestamps,
});

export const DevtoAccountSchema = z.object({
  provider: z.literal('devto'),
  recordId: z.string(),
  providerAccountId: z.string(),
  accountName: z.string().nullable(),
  username: z.string().optional(),
  name: z.string().nullable().optional(),
  profilePictureUrl: z.string().optional(),
  ...accountTimestamps,
});

export const HashnodeAccountSchema = z.object({
  provider: z.literal('hashnode'),
  recordId: z.string(),
  providerAccountId: z.string(),
  accountName: z.string().nullable(),
  publicationUrl: z.string(),
  publicationHost: z.string(),
  profilePictureUrl: z.string().optional(),
  ...accountTimestamps,
});

export const GhostAccountSchema = z.object({
  provider: z.literal('ghost'),
  recordId: z.string(),
  providerAccountId: z.string(),
  accountName: z.string().nullable(),
  siteTitle: z.string().optional(),
  siteUrl: z.string().optional(),
  icon: z.string().optional(),
  ...accountTimestamps,
});

export const WordpressAccountSchema = z.object({
  provider: z.literal('wordpress'),
  recordId: z.string(),
  providerAccountId: z.string(),
  siteUrl: z.string(),
  home: z.string(),
  siteName: z.string().nullable(),
  username: z.string(),
  avatar: z.string().optional(),
  ...accountTimestamps,
});

export const MastodonAccountSchema = z.object({
  provider: z.literal('mastodon'),
  recordId: z.string(),
  providerAccountId: z.string(),
  accountName: z.string().nullable(),
  instance: z.string(),
  acct: z.string(),
  displayName: z.string().nullable().optional(),
  avatar: z.string().nullable().optional(),
  profilePictureUrl: z.string().optional(),
  ...accountTimestamps,
});

export const TumblrAccountSchema = z.object({
  provider: z.literal('tumblr'),
  recordId: z.string(),
  providerAccountId: z.string(),
  accountName: z.string().nullable(),
  blogIdentifier: z.string(),
  blogName: z.string(),
  blogTitle: z.string().nullable().optional(),
  profilePictureUrl: z.string().optional(),
  ...accountTimestamps,
});

