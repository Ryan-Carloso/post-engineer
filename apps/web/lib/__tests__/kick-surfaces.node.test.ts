import { describe, it, expect, vi } from 'vitest';
import { PROVIDER_LABELS, accountOption } from '@/lib/account-options';
import { OAUTH_CONNECT_PROVIDERS } from '@/lib/oauth-connect';
import { PROVIDER_REGISTRY, isSocialProvider } from '@/lib/providers/registry';
import { enDictionary, ptDictionary } from '@/lib/i18n/index';
import type { SocialAccountRecord } from '@/lib/social-accounts';

vi.mock('@/lib/api', () => ({ useSocialAccountsQuery: vi.fn() }));
vi.mock('@/lib/oauth/oauth-flow', () => ({ useOAuthFlow: vi.fn() }));

import { useSocialAccountsQuery } from '@/lib/api';
import { useKickAccountsQuery } from '@/lib/kick-accounts';
import { useOAuthFlow } from '@/lib/oauth/oauth-flow';
import { useKickOAuth } from '@/lib/oauth/kick-handler';

describe('Kick across the shared surfaces', () => {
  it('is a live-only account provider, never a publishing provider', () => {
    expect(isSocialProvider('kick')).toBe(false);
    expect(OAUTH_CONNECT_PROVIDERS).toContain('kick');
    expect(PROVIDER_REGISTRY.kick.supportsOAuthCallback).toBe(true);
    expect(PROVIDER_LABELS.kick).toBe('Kick');
  });

  it('labels an account with its name or its id', () => {
    const base = { provider: 'kick' as const, recordId: 'r', providerAccountId: '12345', connectedAt: 0, lastUsed: 0 };
    expect(accountOption({ ...base, accountName: 'Streamer' })).toEqual({ id: '12345', provider: 'kick', label: 'Streamer' });
    expect(accountOption({ ...base, accountName: null }).label).toBe('12345');
  });

  it('exposes the stored account on the public account', () => {
    const record: SocialAccountRecord = {
      id: 'rec-1',
      userId: 'u',
      provider: 'kick',
      providerAccountId: '12345',
      accountName: 'Streamer',
      accountMetadata: {},
      tokenExpiresAt: null,
      createdAt: '2026-12-16T00:00:00.000Z',
      updatedAt: '2026-12-16T00:00:00.000Z',
      lastUsedAt: null,
      needsReconnect: false,
    };
    expect(PROVIDER_REGISTRY.kick.toPublicAccount(record)).toMatchObject({
      provider: 'kick',
      recordId: 'rec-1',
      providerAccountId: '12345',
      accountName: 'Streamer',
    });
  });

  it('translates the accounts section label and description in both locales', () => {
    expect(enDictionary.accounts.kickLabel).toBe('Kick');
    expect(enDictionary.accounts.kickDescription).toBe('Go live on Kick as part of a live multistream.');
    expect(ptDictionary.accounts.kickLabel).toBe('Kick');
    expect(ptDictionary.accounts.kickDescription).toBe('Faça live no Kick como parte de uma live multistream.');
  });

  it('filters the shared account payload down to kick accounts', () => {
    useKickAccountsQuery();
    const select = vi.mocked(useSocialAccountsQuery).mock.calls[0][0] as (payload: unknown) => unknown;
    const kick = { provider: 'kick', recordId: 'r1' };
    const youtube = { provider: 'youtube', recordId: 'r2' };
    expect(select({ authenticated: true, accounts: [youtube, kick] })).toEqual({
      authenticated: true,
      accounts: [kick],
    });
    expect(select({ authenticated: false, accounts: [] })).toEqual({ authenticated: false, accounts: [] });
  });

  it('wires the kick OAuth popup flow', () => {
    useKickOAuth();
    expect(useOAuthFlow).toHaveBeenCalledWith({
      provider: 'kick',
      startUrl: '/api/kick-auth/start',
      popupTitle: 'Kick OAuth',
      successType: 'kick-oauth-success',
      errorType: 'kick-oauth-error',
      queryKey: ['social-accounts'],
    });
  });
});
