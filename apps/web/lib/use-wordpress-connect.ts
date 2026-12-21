'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { useI18n } from '@/lib/i18n/provider';
import type { PublicAccountItem, WordpressAccountData } from '@/lib/providers/registry';
import { notifyIfSessionExpired } from '@/lib/session-expiry';
import { wordpressConnectErrorKey } from '@/lib/wordpress-connect-client';

interface AccountsPayload {
  authenticated: boolean;
  accounts: PublicAccountItem[];
  refreshPending?: boolean;
  message?: string;
}

interface WordpressConnectResponse {
  success: true;
  accountId: string;
  providerAccountId: string;
  siteUrl: string;
  home: string;
  siteName: string | null;
  username: string;
  avatar?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseConnectResponse(value: unknown): WordpressConnectResponse | null {
  if (!isRecord(value) || value.success !== true) return null;
  const stringFields = ['accountId', 'providerAccountId', 'siteUrl', 'home', 'username'] as const;
  if (stringFields.some((field) => typeof value[field] !== 'string')) return null;
  if (value.siteName !== null && typeof value.siteName !== 'string') return null;
  if (value.avatar !== undefined && typeof value.avatar !== 'string') return null;
  return {
    success: true,
    accountId: value.accountId as string,
    providerAccountId: value.providerAccountId as string,
    siteUrl: value.siteUrl as string,
    home: value.home as string,
    siteName: value.siteName as string | null,
    username: value.username as string,
    ...(typeof value.avatar === 'string' ? { avatar: value.avatar } : {}),
  };
}

export interface WordpressConnect {
  open: boolean;
  show: (prefill?: { siteUrl?: string; username?: string }) => void;
  dialogProps: {
    siteUrl: string;
    username: string;
    applicationPassword: string;
    error: string | null;
    pending: boolean;
    onSiteUrlChange: (value: string) => void;
    onUsernameChange: (value: string) => void;
    onPasswordChange: (value: string) => void;
    onSubmit: () => void;
    onClose: () => void;
  };
}

export function useWordpressConnect(onConnected?: () => void): WordpressConnect {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [siteUrl, setSiteUrl] = useState('');
  const [username, setUsername] = useState('');
  const [applicationPassword, setApplicationPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const edit = (setter: (value: string) => void) => (value: string) => {
    setter(value);
    if (error !== null) setError(null);
  };

  const rollback = (snapshot: AccountsPayload | undefined): void => {
    if (snapshot === undefined) {
      void queryClient.invalidateQueries({ queryKey: ['social-accounts'] });
      return;
    }
    queryClient.setQueryData<AccountsPayload>(['social-accounts'], snapshot);
  };

  const connect = async (): Promise<void> => {
    if (pending) return;
    const cleanSiteUrl = siteUrl.trim();
    const cleanUsername = username.trim();
    if (cleanSiteUrl === '' || cleanUsername === '' || applicationPassword.trim() === '') {
      setError(t('accounts.wordpressConnectError'));
      return;
    }
    setPending(true);
    setError(null);
    const snapshot = queryClient.getQueryData<AccountsPayload>(['social-accounts']);
    const optimisticRecordId = `optimistic-wordpress-${Date.now()}`;
    const optimistic: WordpressAccountData = {
      provider: 'wordpress',
      recordId: optimisticRecordId,
      providerAccountId: optimisticRecordId,
      siteUrl: cleanSiteUrl,
      home: cleanSiteUrl,
      siteName: null,
      username: cleanUsername,
      connectedAt: Date.now(),
      lastUsed: Date.now(),
      status: 'ok',
    };
    if (snapshot !== undefined) {
      queryClient.setQueryData<AccountsPayload>(['social-accounts'], {
        ...snapshot,
        accounts: [...snapshot.accounts, optimistic],
      });
    }
    try {
      const response = await fetch('/api/wordpress-connect', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ siteUrl: cleanSiteUrl, username: cleanUsername, applicationPassword }),
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        notifyIfSessionExpired(response);
        rollback(snapshot);
        const code = isRecord(body) ? body.code : undefined;
        setError(t(wordpressConnectErrorKey(code)));
        setApplicationPassword('');
        return;
      }
      const parsed = parseConnectResponse(body);
      if (parsed === null) {
        rollback(snapshot);
        void queryClient.invalidateQueries({ queryKey: ['social-accounts'] });
        setError(t('accounts.wordpressConnectError'));
        setApplicationPassword('');
        return;
      }
      const current = queryClient.getQueryData<AccountsPayload>(['social-accounts']);
      if (current !== undefined) {
        const reconciled: WordpressAccountData = {
          provider: 'wordpress',
          recordId: parsed.accountId,
          providerAccountId: parsed.providerAccountId,
          siteUrl: parsed.siteUrl,
          home: parsed.home,
          siteName: parsed.siteName,
          username: parsed.username,
          ...(parsed.avatar === undefined ? {} : { avatar: parsed.avatar }),
          connectedAt: Date.now(),
          lastUsed: Date.now(),
          status: 'ok',
        };
        const accounts = current.accounts.filter(
          (account) =>
            !(
              account.provider === 'wordpress' &&
              (account.recordId === optimisticRecordId ||
                account.providerAccountId === parsed.providerAccountId)
            ),
        );
        queryClient.setQueryData<AccountsPayload>(['social-accounts'], {
          ...current,
          accounts: [...accounts, reconciled],
        });
      }
      setOpen(false);
      setSiteUrl('');
      setUsername('');
      setApplicationPassword('');
      onConnected?.();
      void queryClient.invalidateQueries({ queryKey: ['social-accounts'] });
    } catch {
      rollback(snapshot);
      setError(t('accounts.wordpressConnectError'));
      setApplicationPassword('');
    } finally {
      setPending(false);
    }
  };

  const show = (prefill?: { siteUrl?: string; username?: string }): void => {
    setSiteUrl(prefill?.siteUrl === undefined ? '' : prefill.siteUrl);
    setUsername(prefill?.username === undefined ? '' : prefill.username);
    setApplicationPassword('');
    setError(null);
    setOpen(true);
  };

  return {
    open,
    show,
    dialogProps: {
      siteUrl,
      username,
      applicationPassword,
      error,
      pending,
      onSiteUrlChange: edit(setSiteUrl),
      onUsernameChange: edit(setUsername),
      onPasswordChange: edit(setApplicationPassword),
      onSubmit: () => void connect(),
      onClose: () => {
        setOpen(false);
        setApplicationPassword('');
      },
    },
  };
}
