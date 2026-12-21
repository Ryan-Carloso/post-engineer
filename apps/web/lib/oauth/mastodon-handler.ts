'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { ERROR_CODES } from '@/lib/error-codes';
import type { TranslationKey } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/provider';
import type { MastodonAccountData, PublicAccountItem } from '@/lib/providers/registry';
import { notifyIfSessionExpired } from '@/lib/session-expiry';
import {
  OAuthError,
  oauthPopupFlowIdFromUrl,
  openOAuthPopup,
  toOAuthErrorMessage,
  waitForOAuthPopup,
  type OAuthPopupMessage,
  type TranslateFunction,
} from './popup';

interface AccountsCachePayload {
  authenticated: boolean;
  accounts: PublicAccountItem[];
  refreshPending?: boolean;
  message?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function mastodonErrorKey(code: unknown): TranslationKey {
  if (code === ERROR_CODES.MASTODON_HOST_BLOCKED) return 'accounts.mastodonHostBlocked';
  if (code === ERROR_CODES.MASTODON_REGISTRATION_DISABLED) return 'accounts.mastodonRegistrationDisabled';
  if (code === ERROR_CODES.MASTODON_INSTANCE_REJECTED) return 'accounts.mastodonInstanceRejected';
  if (code === ERROR_CODES.MASTODON_OAUTH_FAILED) return 'accounts.mastodonOAuthFailed';
  if (code === ERROR_CODES.MASTODON_UNREACHABLE) return 'accounts.mastodonUnreachable';
  if (code === ERROR_CODES.MASTODON_RATE_LIMITED) return 'accounts.mastodonRateLimited';
  return 'accounts.mastodonConnectError';
}

function localizedByCode(code: unknown, t: TranslateFunction): string {
  if (code === undefined || code === null) return t('accounts.mastodonConnectError');
  return t(mastodonErrorKey(code));
}

function optimisticAccount(payload: OAuthPopupMessage): MastodonAccountData | null {
  const account = payload.account;
  if (!isRecord(account)) return null;
  const { provider, recordId, providerAccountId, accountName, instance, acct, displayName, avatar } = account;
  if (
    provider !== 'mastodon' ||
    typeof recordId !== 'string' ||
    typeof providerAccountId !== 'string' ||
    (accountName !== null && typeof accountName !== 'string') ||
    typeof instance !== 'string' ||
    typeof acct !== 'string'
  ) {
    return null;
  }
  const connectedAt = typeof account.connectedAt === 'number' ? account.connectedAt : Date.now();
  const lastUsed = typeof account.lastUsed === 'number' ? account.lastUsed : connectedAt;
  return {
    provider: 'mastodon',
    recordId,
    providerAccountId,
    accountName,
    instance,
    acct,
    displayName: typeof displayName === 'string' ? displayName : undefined,
    avatar: typeof avatar === 'string' ? avatar : undefined,
    profilePictureUrl: typeof avatar === 'string' ? avatar : undefined,
    connectedAt,
    lastUsed,
  };
}

function mastodonOAuthErrorMessage(error: unknown, t: TranslateFunction): string {
  if (error instanceof OAuthError) {
    if (error.providerCode !== undefined) return localizedByCode(error.providerCode, t);
    if (error.code === 'start-failed') return localizedByCode(error.detail, t);
    return toOAuthErrorMessage(error, t);
  }
  return t('accounts.mastodonConnectError');
}

export function useMastodonOAuth() {
  const queryClient = useQueryClient();
  const { t } = useI18n();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const startOAuth = async (rawInstance: string): Promise<boolean> => {
    setIsLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/mastodon-connect/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ instance: rawInstance }),
      });
      if (!response.ok) notifyIfSessionExpired(response);
      const body: unknown = await response.json().catch(() => null);
      if (!isRecord(body) || body.success !== true || typeof body.auth_url !== 'string') {
        const code = isRecord(body) ? body.code : undefined;
        setError(localizedByCode(code, t));
        return false;
      }
      const popup = openOAuthPopup(body.auth_url, 'Mastodon OAuth');
      if (popup === null) throw new OAuthError('popup-blocked');
      const payload = await waitForOAuthPopup(popup, {
        successType: 'mastodon-oauth-success',
        errorType: 'mastodon-oauth-error',
        flowId: await oauthPopupFlowIdFromUrl(body.auth_url),
      });
      const account = optimisticAccount(payload);
      if (account !== null) {
        queryClient.setQueriesData<AccountsCachePayload>({ queryKey: ['social-accounts'] }, (current) => {
          if (current === undefined || !Array.isArray(current.accounts)) return current;
          const others = current.accounts.filter(
            (item) => !(item.provider === 'mastodon' && item.providerAccountId === account.providerAccountId),
          );
          return { ...current, accounts: [...others, account] };
        });
      }
      await queryClient.invalidateQueries({ queryKey: ['social-accounts'] });
      return true;
    } catch (err) {
      setError(mastodonOAuthErrorMessage(err, t));
      return false;
    } finally {
      setIsLoading(false);
    }
  };

  return { startOAuth, isLoading, error };
}

