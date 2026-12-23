import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));
vi.mock('@/lib/rate-limit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/rate-limit')>();
  return { ...actual, applyRateLimit: vi.fn().mockResolvedValue(null) };
});
vi.mock('@/lib/bluesky', () => ({ BlueskyError: class extends Error {}, loginToBluesky: vi.fn() }));
vi.mock('@/lib/bluesky-profile', () => ({ fetchBlueskyPublicProfile: vi.fn() }));
vi.mock('@/lib/threespeak', () => ({
  ThreespeakError: class extends Error {},
  fetchThreespeakProfile: vi.fn(),
  loginToThreespeak: vi.fn(),
}));
vi.mock('@/lib/rumble', () => ({ isValidRumbleAccessToken: vi.fn() }));
vi.mock('@/lib/telegram', () => ({
  assertBotCanPost: vi.fn(),
  getTelegramBot: vi.fn(),
  getTelegramChat: vi.fn(),
  isValidTelegramBotToken: vi.fn(),
}));
vi.mock('@/lib/ghost', () => ({
  fetchGhostSite: vi.fn(),
  normalizeGhostAdminUrl: vi.fn(),
  parseGhostAdminKey: vi.fn(),
}));
vi.mock('@/lib/wordpress', () => ({ testWordpressConnection: vi.fn() }));
vi.mock('@/lib/devto', () => ({ getDevtoUser: vi.fn() }));
vi.mock('@/lib/hashnode', () => ({
  hashnodePublicationMetadataOf: vi.fn(),
  hashnodePublicationNameOf: vi.fn(),
  listHashnodePublications: vi.fn(),
  resolveHashnodePublication: vi.fn(),
}));
vi.mock('@/lib/social-accounts', () => ({ upsertSocialAccount: vi.fn() }));
vi.mock('@/lib/account-profile-telemetry', () => ({
  reportProfileFetchFailed: vi.fn(),
  reportProfileFetched: vi.fn(),
}));
vi.mock('@/lib/token-crypto', () => ({ encryptTokens: vi.fn(), decryptTokens: vi.fn() }));

import { POST as blueskyConnect } from '@/app/api/bluesky-connect/route';
import { POST as threespeakConnect } from '@/app/api/threespeak-connect/route';
import { POST as rumbleConnect } from '@/app/api/rumble-connect/route';
import { POST as telegramConnect } from '@/app/api/telegram-connect/route';
import { POST as ghostConnect } from '@/app/api/ghost-connect/route';
import { POST as wordpressConnect } from '@/app/api/wordpress-connect/route';
import { POST as devtoConnect } from '@/app/api/devto-connect/route';
import { POST as hashnodeConnect } from '@/app/api/hashnode-connect/route';
import { loginToBluesky } from '@/lib/bluesky';
import { loginToThreespeak } from '@/lib/threespeak';
import { isValidRumbleAccessToken } from '@/lib/rumble';
import { getTelegramBot } from '@/lib/telegram';
import { fetchGhostSite } from '@/lib/ghost';
import { testWordpressConnection } from '@/lib/wordpress';
import { getDevtoUser } from '@/lib/devto';
import { listHashnodePublications } from '@/lib/hashnode';
import { upsertSocialAccount } from '@/lib/social-accounts';
import { encryptTokens } from '@/lib/token-crypto';
import { applyRateLimit } from '@/lib/rate-limit';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { reportProfileFetchFailed } from '@/lib/account-profile-telemetry';

const ENDPOINTS = [
  ['bluesky', '/api/bluesky-connect', blueskyConnect],
  ['3speak', '/api/threespeak-connect', threespeakConnect],
  ['rumble', '/api/rumble-connect', rumbleConnect],
  ['telegram', '/api/telegram-connect', telegramConnect],
  ['ghost', '/api/ghost-connect', ghostConnect],
  ['wordpress', '/api/wordpress-connect', wordpressConnect],
  ['devto', '/api/devto-connect', devtoConnect],
  ['hashnode', '/api/hashnode-connect', hashnodeConnect],
] as const;

const MACHINE_AUTH = [
  [
    'scoped API key',
    { authorization: 'Bearer pe_live_11111111111111111111111111111111' },
  ],
  [
    'unscoped API key',
    { authorization: 'Bearer pe_live_22222222222222222222222222222222' },
  ],
  [
    'OAuth JWT',
    { authorization: 'Bearer eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ1c2VyLWlkIn0.signature' },
  ],
] as const;

const SECRET_BODY = JSON.stringify({
  handle: 'user.bsky.social',
  appPassword: 'top-secret-credential',
  username: 'alice',
  postingKey: 'top-secret-credential',
  channelId: 'chan-1',
  accessToken: 'top-secret-credential',
  botToken: 'top-secret-credential',
  chatId: '-1001',
  chatType: 'group',
  adminApiUrl: 'https://example.com',
  adminApiKey: 'top-secret-credential',
  siteUrl: 'https://example.com',
  applicationPassword: 'top-secret-credential',
  apiKey: 'top-secret-credential',
  pat: 'top-secret-credential',
});

describe('direct-connect POST routes reject machine credentials without processing the body', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each(ENDPOINTS.flatMap(([provider, path, handler]) => MACHINE_AUTH.map(([authName, headers]) => [provider, path, handler, authName, headers] as const)))(
    '%s rejects %s with 403 BROWSER_SESSION_REQUIRED',
    async (_provider, path, handler, _authName, headers) => {
      const request = new Request(`https://post-engineer.test${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: SECRET_BODY,
      });

      const response = await handler(request);
      const body = await response.json();

      expect(response.status).toBe(403);
      expect(body).toMatchObject({ success: false, code: 'BROWSER_SESSION_REQUIRED' });
      expect(JSON.stringify(body)).not.toContain('top-secret-credential');
      expect(applyRateLimit).toHaveBeenCalledOnce();
      expect(createSupabaseServerClient).not.toHaveBeenCalled();
      expect(createSupabaseServiceClient).not.toHaveBeenCalled();
      expect(loginToBluesky).not.toHaveBeenCalled();
      expect(loginToThreespeak).not.toHaveBeenCalled();
      expect(isValidRumbleAccessToken).not.toHaveBeenCalled();
      expect(getTelegramBot).not.toHaveBeenCalled();
      expect(fetchGhostSite).not.toHaveBeenCalled();
      expect(testWordpressConnection).not.toHaveBeenCalled();
      expect(getDevtoUser).not.toHaveBeenCalled();
      expect(listHashnodePublications).not.toHaveBeenCalled();
      expect(upsertSocialAccount).not.toHaveBeenCalled();
      expect(encryptTokens).not.toHaveBeenCalled();
      expect(reportProfileFetchFailed).not.toHaveBeenCalled();
    },
  );
});
