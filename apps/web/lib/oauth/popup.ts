'use client';

import type { TranslationKey } from '@/lib/i18n';

export type OAuthErrorCode =
  | 'start-failed'
  | 'popup-blocked'
  | 'popup-closed'
  | 'oauth-failed';

export class OAuthError extends Error {
  readonly code: OAuthErrorCode;
  readonly detail?: string;
  readonly providerCode?: string;

  constructor(code: OAuthErrorCode, detail?: string, providerCode?: string) {
    super(code);
    this.name = 'OAuthError';
    this.code = code;
    this.detail = detail;
    this.providerCode = providerCode;
  }
}

export type TranslateFunction = (
  key: TranslationKey,
  vars?: Record<string, string | number>
) => string;

export function toOAuthErrorMessage(
  err: unknown,
  t: TranslateFunction
): string {
  if (err instanceof OAuthError) {
    if (err.detail) return err.detail;
    switch (err.code) {
      case 'start-failed':
        return t('oauth.startFailed');
      case 'popup-blocked':
        return t('oauth.popupBlocked');
      case 'popup-closed':
        return t('oauth.popupClosed');
      case 'oauth-failed':
        return t('oauth.failed');
    }
  }
  return t('oauth.failed');
}

export function openOAuthPopup(
  authUrl: string,
  windowName: string
): Window | null {
  const width = 600;
  const height = 700;
  const left = (window.innerWidth - width) / 2;
  const top = (window.innerHeight - height) / 2;

  const popup = window.open(
    authUrl,
    windowName,
    `width=${width},height=${height},left=${left},top=${top},scrollbars=yes,resizable=yes`
  );

  return popup;
}

export interface OAuthPopupMessage {
  type?: string;
  error?: string;
  code?: string;
  [key: string]: unknown;
}

export const OAUTH_POPUP_RESULT_STORAGE_KEY = 'post-engineer.oauth-popup-result';

export async function oauthPopupFlowId(state: string): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  try {
    const digest = await subtle.digest('SHA-256', new TextEncoder().encode(state));
    return Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, '0')
    ).join('');
  } catch {
    return null;
  }
}

export async function oauthPopupFlowIdFromUrl(url: string): Promise<string | null> {
  let state: string | null;
  try {
    state = new URL(url).searchParams.get('state');
  } catch {
    return null;
  }
  if (!state) return null;
  return oauthPopupFlowId(state);
}

interface StoredOAuthPopupResult {
  at?: unknown;
  flowId?: unknown;
  payload?: OAuthPopupMessage | null;
}

type OAuthPopupOutcome =
  | { ok: true; payload: OAuthPopupMessage }
  | { ok: false; error?: string; providerCode?: string };

export function waitForOAuthPopup(
  popup: Window,
  options: { successType: string; errorType: string; flowId?: string | null }
): Promise<OAuthPopupMessage> {
  return new Promise<OAuthPopupMessage>((resolve, reject) => {
    let settled = false;
    const startedAt = Date.now();

    function cleanup(): void {
      clearInterval(checkClosed);
      window.removeEventListener('message', handleMessage);
      window.removeEventListener('storage', handleStorageMirror);
    }

    function settle(outcome: OAuthPopupOutcome): void {
      if (settled) return;
      settled = true;
      cleanup();
      popup.close();
      if (outcome.ok) resolve(outcome.payload);
      else reject(new OAuthError('oauth-failed', outcome.error, outcome.providerCode));
    }

    function handlePayload(message: OAuthPopupMessage | null): void {
      if (!message || typeof message !== 'object') return;
      if (message.type === options.successType) {
        settle({ ok: true, payload: message });
      } else if (message.type === options.errorType) {
        settle({ ok: false, error: message.error, providerCode: message.code });
      }
    }

    function handleMessage(event: MessageEvent): void {
      if (settled) return;
      if (event.origin !== window.location.origin) return;
      handlePayload(event.data as OAuthPopupMessage | null);
    }

    function handleStorageMirror(event: StorageEvent): void {
      if (settled) return;
      if (event.key !== OAUTH_POPUP_RESULT_STORAGE_KEY || typeof event.newValue !== 'string') return;
      let stored: StoredOAuthPopupResult;
      try {
        stored = JSON.parse(event.newValue) as StoredOAuthPopupResult;
      } catch {
        return;
      }
      if (!stored || typeof stored !== 'object') return;
      if (!options.flowId || stored.flowId !== options.flowId) return;
      if (typeof stored.at !== 'number' || stored.at < startedAt) return;
      handlePayload(stored.payload ?? null);
    }

    const checkClosed = setInterval(() => {
      if (settled) return;
      if (popup.closed) {
        settled = true;
        cleanup();
        reject(new OAuthError('popup-closed'));
      }
    }, 1000);

    window.addEventListener('message', handleMessage);
    window.addEventListener('storage', handleStorageMirror);
  });
}
