import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: () => ({}) }));
vi.mock('@/lib/social-token-refresh-store', () => ({
  createTokenRefreshStore: () => ({ listExpiring: vi.fn(), saveRefreshed: vi.fn() }),
}));
vi.mock('@/lib/dispatch/token-alarm', () => ({ syncTokenAlarm: vi.fn() }));
vi.mock('@/lib/owner-alert-mail', () => ({ notifyAccountBreak: vi.fn() }));
vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));

import {
  ACCOUNT_PROVIDERS,
  PROVIDER_TOKEN_RENEWAL,
  SOCIAL_PROVIDERS,
  TOKEN_REFRESH_PENDING_PROVIDERS,
  TOKEN_REFRESH_PROVIDERS,
} from '@/lib/contracts/providers';
import { createTokenRefreshDeps } from '@/lib/social-token-refresh-deps';

const RENEWAL_MECHANISMS = ['refresh-token', 'session-refresh', 'stored-credential'];

describe('provider token renewal declaration', () => {
  it('declares an auto-renewal mechanism for every account provider, kick included', () => {
    expect(Object.keys(PROVIDER_TOKEN_RENEWAL).sort()).toEqual([...ACCOUNT_PROVIDERS].sort());
    for (const provider of ACCOUNT_PROVIDERS) {
      expect(RENEWAL_MECHANISMS).toContain(PROVIDER_TOKEN_RENEWAL[provider]);
    }
    expect(PROVIDER_TOKEN_RENEWAL.kick).toBe('refresh-token');
    expect(PROVIDER_TOKEN_RENEWAL.bluesky).toBe('session-refresh');
    expect(PROVIDER_TOKEN_RENEWAL.facebook).toBe('refresh-token');
  });

  it('derives the scheduled refresh list from the declaration in social provider order', () => {
    const scheduled = SOCIAL_PROVIDERS.filter(
      (provider) => PROVIDER_TOKEN_RENEWAL[provider] === 'refresh-token',
    );
    expect([...TOKEN_REFRESH_PROVIDERS, ...TOKEN_REFRESH_PENDING_PROVIDERS].sort()).toEqual([...scheduled].sort());
    expect(TOKEN_REFRESH_PENDING_PROVIDERS).toEqual(['linkedin']);
  });

  it('registers a refresher for exactly the scheduled providers', () => {
    expect(Object.keys(createTokenRefreshDeps().refreshers).sort()).toEqual([...TOKEN_REFRESH_PROVIDERS].sort());
  });
});
