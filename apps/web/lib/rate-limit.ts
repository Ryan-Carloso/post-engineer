import 'server-only';

import type { NextResponse } from 'next/server';
import { isWakeupDispatch } from '@/lib/dispatch/config';
import { clientBucket, isIpAddress } from '@/lib/contracts/rate-limit-ip';
import { rateLimitedResponse } from '@/lib/rate-limit-response';
import { sharedRateLimitHit, type RateLimitDecision } from '@/lib/rate-limit-shared';

export interface RateLimitProfile {
  name: string;
  limit: number;
  windowMs: number;
  message?: string;
}

export const RATE_LIMITS = {
  youtubeUpload: { name: 'youtube-upload', limit: 5, windowMs: 60_000 },
  instagramPost: { name: 'instagram-post', limit: 10, windowMs: 60_000 },
  pinterestUpload: { name: 'pinterest-upload', limit: 10, windowMs: 60_000 },
  pinterestBoards: { name: 'pinterest-boards', limit: 60, windowMs: 60_000 },
  pinterestBoardCreate: { name: 'pinterest-board-create', limit: 10, windowMs: 60_000 },
  oauthToken: { name: 'oauth-token', limit: 30, windowMs: 60_000 },
  passwordReset: { name: 'password-reset', limit: 5, windowMs: 60_000 },
  oauthRegisterTotal: { name: 'oauth-register-total', limit: 60, windowMs: 60_000 },
  oauthRegister: { name: 'oauth-register', limit: 10, windowMs: 60_000 },
  apiKeyManage: { name: 'api-key-manage', limit: 20, windowMs: 60_000 },
  blueskyConnect: { name: 'bluesky-connect', limit: 10, windowMs: 60_000 },
  threespeakConnect: { name: 'threespeak-connect', limit: 10, windowMs: 60_000 },
  telegramConnect: { name: 'telegram-connect', limit: 10, windowMs: 60_000 },
  ghostConnect: { name: 'ghost-connect', limit: 10, windowMs: 60_000 },
  wordpressConnect: { name: 'wordpress-connect', limit: 10, windowMs: 60_000 },
  devtoConnect: { name: 'devto-connect', limit: 10, windowMs: 60_000 },
  hashnodeConnect: { name: 'hashnode-connect', limit: 10, windowMs: 60_000 },
  hashnodePublications: { name: 'hashnode-publications', limit: 20, windowMs: 60_000 },
  publishExisting: { name: 'publish-existing', limit: 10, windowMs: 60_000 },
  connectUrl: { name: 'connect-url', limit: 30, windowMs: 60_000 },
  oauthStart: { name: 'oauth-start', limit: 30, windowMs: 60_000 },
  deletePreview: { name: 'delete-preview', limit: 30, windowMs: 60_000 },
  personaDelete: { name: 'persona-delete', limit: 10, windowMs: 60_000 },
  personaWrite: { name: 'persona-write', limit: 20, windowMs: 60_000 },
  postDetail: { name: 'post-detail', limit: 120, windowMs: 60_000 },
  publishingAccounts: { name: 'publishing-accounts', limit: 60, windowMs: 60_000 },
  toolConfig: { name: 'tool-config', limit: 60, windowMs: 60_000 },
  metrics: { name: 'metrics', limit: 60, windowMs: 60_000 },
  experimentRead: { name: 'experiment-read', limit: 60, windowMs: 60_000 },
  retentionCurve: { name: 'retention-curve', limit: 30, windowMs: 60_000 },
  personaSeries: { name: 'persona-series', limit: 30, windowMs: 60_000 },
  personaCoverage: { name: 'persona-coverage', limit: 60, windowMs: 60_000 },
  signedVideoUpload: { name: 'signed-video-upload', limit: 10, windowMs: 60_000 },
  publishById: { name: 'publish-by-id', limit: 10, windowMs: 60_000 },
  mcpRemote: { name: 'mcp-remote', limit: 120, windowMs: 60_000 },
  mcpRemotePreAuth: { name: 'mcp-remote-pre-auth', limit: 300, windowMs: 60_000 },
  promptsRead: { name: 'prompts-read', limit: 120, windowMs: 60_000 },
  promptsWrite: { name: 'prompts-write', limit: 30, windowMs: 60_000 },
  accountDisconnect: { name: 'account-disconnect', limit: 10, windowMs: 60_000 },
  accountDelete: { name: 'account-delete', limit: 5, windowMs: 60_000 },
  accountRevokeAccess: { name: 'account-revoke-access', limit: 5, windowMs: 60_000 },
  accountProfileRefresh: { name: 'account-profile-refresh', limit: 5, windowMs: 60_000 },
  apiKeyList: { name: 'api-key-list', limit: 60, windowMs: 60_000 },
  connectedAppsList: { name: 'connected-apps-list', limit: 60, windowMs: 60_000 },
  connectedAppsDisconnect: { name: 'connected-apps-disconnect', limit: 20, windowMs: 60_000 },
  healthProbe: { name: 'health-probe', limit: 30, windowMs: 60_000 },
  versionProbe: { name: 'version-probe', limit: 60, windowMs: 60_000 },
  scheduleDelete: { name: 'schedule-delete', limit: 10, windowMs: 60_000 },
  slotWrite: { name: 'slot-write', limit: 30, windowMs: 60_000 },
  slotRetry: { name: 'slot-retry', limit: 10, windowMs: 60_000 },
  attentionDismissBatch: { name: 'attention-dismiss-batch', limit: 30, windowMs: 60_000 },
  attentionMute: { name: 'attention-mute', limit: 30, windowMs: 60_000 },
  commentNotices: { name: 'comment-notices', limit: 60, windowMs: 60_000 },
  commentNoticeSeen: { name: 'comment-notice-seen', limit: 60, windowMs: 60_000 },
  oauthAuthorize: { name: 'oauth-authorize', limit: 30, windowMs: 60_000 },
  oauthApprove: { name: 'oauth-approve', limit: 20, windowMs: 60_000 },
  scriptWrite: { name: 'script-write', limit: 60, windowMs: 60_000 },
  scriptRead: { name: 'script-read', limit: 120, windowMs: 60_000 },
  liveCreate: { name: 'live-create', limit: 10, windowMs: 60_000 },
  liveRead: { name: 'live-read', limit: 60, windowMs: 60_000 },
  liveEnd: { name: 'live-end', limit: 30, windowMs: 60_000 },
  livePairingMint: { name: 'live-pairing-mint', limit: 10, windowMs: 60_000 },
  livePairingExchange: { name: 'live-pairing-exchange', limit: 10, windowMs: 60_000 },
  kickOAuthStart: { name: 'kick-oauth-start', limit: 30, windowMs: 60_000 },
  tumblrOAuthStart: { name: 'tumblr-oauth-start', limit: 30, windowMs: 60_000 },
  tumblrBlogs: { name: 'tumblr-blogs', limit: 60, windowMs: 60_000 },
  tumblrSelect: { name: 'tumblr-select', limit: 10, windowMs: 60_000 },
  bloggerOAuthStart: { name: 'blogger-oauth-start', limit: 30, windowMs: 60_000 },
  bloggerBlogs: { name: 'blogger-blogs', limit: 60, windowMs: 60_000 },
  bloggerSelect: { name: 'blogger-select', limit: 10, windowMs: 60_000 },
  oauthPendingConfirm: { name: 'oauth-pending-confirm', limit: 30, windowMs: 60_000 },
  socialCallback: { name: 'social-callback', limit: 30, windowMs: 60_000 },
  mastodonCallback: { name: 'mastodon-callback', limit: 30, windowMs: 60_000 },
  mastodonConnect: { name: 'mastodon-connect', limit: 10, windowMs: 60_000 },
  whopConnect: { name: 'whop-connect', limit: 10, windowMs: 60_000 },
  whopCallback: { name: 'whop-callback', limit: 30, windowMs: 60_000 },
  whopDisconnect: { name: 'whop-disconnect', limit: 10, windowMs: 60_000 },
  whopStatus: { name: 'whop-status', limit: 60, windowMs: 60_000 },
  whopPickVariant: { name: 'whop-pick-variant', limit: 20, windowMs: 60_000 },
  whopProductRead: { name: 'whop-product-read', limit: 60, windowMs: 60_000 },
  whopProductCreate: { name: 'whop-product-create', limit: 10, windowMs: 60_000 },
  whopCheckoutCreate: { name: 'whop-checkout-create', limit: 30, windowMs: 60_000 },
  whopSalesRead: { name: 'whop-sales-read', limit: 60, windowMs: 60_000 },
  whopWebhook: { name: 'whop-webhook', limit: 300, windowMs: 60_000 },
} as const satisfies Record<string, RateLimitProfile>;

export interface CallerRateLimitProfiles {
  browser: RateLimitProfile;
  machine: RateLimitProfile;
}

function callerProfiles(name: string, browserLimit: number, machineLimit: number): CallerRateLimitProfiles {
  return {
    browser: { name: `${name}-browser`, limit: browserLimit, windowMs: 60_000 },
    machine: { name: `${name}-machine`, limit: machineLimit, windowMs: 60_000 },
  };
}

export const CALLER_RATE_LIMITS = {
  accountList: callerProfiles('account-list', 120, 20),
  personaList: callerProfiles('persona-list', 120, 20),
  scheduleList: callerProfiles('schedule-list', 120, 20),
  scheduleStatus: callerProfiles('schedule-status', 240, 20),
  personaIdentityCard: callerProfiles('persona-identity-card', 120, 20),
  personaBible: callerProfiles('persona-bible', 120, 20),
  personaBibleProposal: callerProfiles('persona-bible-proposal', 30, 10),
  personaMemory: callerProfiles('persona-memory', 120, 30),
  thumbnailTags: callerProfiles('thumbnail-tags', 60, 30),
  experimentTests: callerProfiles('experiment-tests', 120, 30),
  experimentTestWrite: callerProfiles('experiment-test-write', 30, 30),
} as const satisfies Record<string, CallerRateLimitProfiles>;

export function profileForCaller(
  auth: { isApiKey?: boolean; isOAuth?: boolean },
  profiles: CallerRateLimitProfiles
): RateLimitProfile {
  return auth.isApiKey === true || auth.isOAuth === true ? profiles.machine : profiles.browser;
}

interface WindowCounter {
  count: number;
  expiresAt: number;
}

interface RateLimitGlobal {
  __rateLimitStore?: Map<string, WindowCounter>;
}

const globalForRateLimit = globalThis as unknown as RateLimitGlobal;

function rateLimitStore(): Map<string, WindowCounter> {
  const existing = globalForRateLimit.__rateLimitStore;
  if (existing !== undefined) return existing;
  const created = new Map<string, WindowCounter>();
  globalForRateLimit.__rateLimitStore = created;
  return created;
}

export const MAX_TRACKED_KEYS = 10_000;

function makeRoom(store: Map<string, WindowCounter>, now: number): void {
  for (const [key, entry] of store) {
    if (now >= entry.expiresAt) store.delete(key);
  }
  for (const key of store.keys()) {
    if (store.size < MAX_TRACKED_KEYS) return;
    store.delete(key);
  }
}

function hit(key: string, profile: RateLimitProfile, now: number): RateLimitDecision {
  const store = rateLimitStore();
  const existing = store.get(key);
  store.delete(key);

  if (existing === undefined || now >= existing.expiresAt) {
    if (store.size >= MAX_TRACKED_KEYS) makeRoom(store, now);
    store.set(key, { count: 1, expiresAt: now + profile.windowMs });
    return { allowed: true, remaining: profile.limit - 1, retryAfterSeconds: 0 };
  }

  store.set(key, existing);
  if (existing.count >= profile.limit) {
    const retryAfterSeconds = Math.max(1, Math.ceil((existing.expiresAt - now) / 1000));
    return { allowed: false, remaining: 0, retryAfterSeconds };
  }

  existing.count += 1;
  return { allowed: true, remaining: profile.limit - existing.count, retryAfterSeconds: 0 };
}

function isRunningOnVercel(): boolean {
  return process.env.VERCEL === '1';
}

function trimmedEnv(env: NodeJS.ProcessEnv, name: string): string | null {
  const value = env[name]?.trim();
  return value === undefined || value === '' ? null : value;
}

export function trustedProxyHops(env: NodeJS.ProcessEnv = process.env): number {
  const raw = trimmedEnv(env, 'TRUSTED_PROXY_HOPS');
  if (raw === null || !/^\d+$/.test(raw)) return 0;
  return Number.parseInt(raw, 10);
}

export function trustedProxyHopsProblem(env: NodeJS.ProcessEnv = process.env): string | null {
  const raw = trimmedEnv(env, 'TRUSTED_PROXY_HOPS');
  if (raw === null || /^\d+$/.test(raw)) return null;
  return `TRUSTED_PROXY_HOPS must be a non-negative integer, got "${raw}"`;
}

export function getClientIp(request: Request): string {
  if (isRunningOnVercel()) {
    const vercelForwarded = request.headers.get('x-vercel-forwarded-for');
    if (vercelForwarded) {
      const clientIp = vercelForwarded.split(',')[0]?.trim();
      if (clientIp) return clientIp;
    }
  }
  const hops = trustedProxyHops();
  if (hops <= 0) return 'unknown';
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const entries = forwarded
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
    if (entries.length < hops) return 'unknown';
    const candidate = entries[entries.length - hops];
    return candidate !== undefined && isIpAddress(candidate) ? candidate : 'unknown';
  }
  const realIp = request.headers.get('x-real-ip')?.trim();
  return realIp !== undefined && realIp !== '' && isIpAddress(realIp) ? realIp : 'unknown';
}

export async function applyRateLimit(
  request: Request,
  profile: RateLimitProfile,
  identifier?: string
): Promise<NextResponse | null> {
  const id = identifier ?? clientBucket(getClientIp(request));
  const key = `${profile.name}:${id}`;
  const now = Date.now();
  const result = isWakeupDispatch()
    ? await sharedRateLimitHit(key, profile, now, () => hit(key, profile, now))
    : hit(key, profile, now);

  if (!result.allowed) {
    return rateLimitedResponse(
      result,
      profile.limit,
      profile.message ?? 'Too many requests. Please wait before trying again.',
    );
  }

  return null;
}
