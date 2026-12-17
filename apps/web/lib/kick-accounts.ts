'use client';

import { useSocialAccountsQuery, type ProviderAccountsResponse } from '@/lib/api';
import type { KickAccountData } from '@/lib/providers/registry';
import type { UseQueryResult } from '@tanstack/react-query';

export function useKickAccountsQuery(): UseQueryResult<ProviderAccountsResponse<KickAccountData>, Error> {
  return useSocialAccountsQuery((payload) => ({
    authenticated: payload.authenticated,
    accounts: payload.accounts.filter((item): item is KickAccountData => item.provider === 'kick'),
  }));
}
