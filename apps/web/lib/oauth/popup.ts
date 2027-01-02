'use client';

import type { TranslationKey } from '@/lib/i18n';

export type OAuthErrorCode =
  | 'start-failed'
  | 'popup-blocked'
  | 'popup-closed'
  | 'oauth-failed';

export interface OAuthPopupDiagnostics {
  elapsed_ms: number;
  flow_id_present: boolean;
  mirror_present: boolean;
  mirror_flow_match: boolean;
  mirror_fresh: boolean;
  mirror_payload_type: string | null;
}

export class OAuthError extends Error {
  readonly code: OAuthErrorCode;
  readonly detail?: string;
  readonly providerCode?: string;
  readonly diagnostics?: OAuthPopupDiagnostics;

  constructor(
    code: OAuthErrorCode,
    detail?: string,
    providerCodeOrDiagnostics?: string | OAuthPopupDiagnostics,
    diagnostics?: OAuthPopupDiagnostics,
  ) {
    super(code);
    this.name = 'OAuthError';
    this.code = code;
    this.detail = detail;
    if (typeof providerCodeOrDiagnostics === 'string') {
      this.providerCode = providerCodeOrDiagnostics;
      this.diagnostics = diagnostics;
    } else {
      this.providerCode = undefined;
      this.diagnostics = providerCodeOrDiagnostics ?? diagnostics;
    }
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

function openCenteredWindow(url: string, windowName: string): Window | null {
  const width = 600;
  const height = 700;
  const left = (window.innerWidth - width) / 2;
  const top = (window.innerHeight - height) / 2;

  return window.open(
    url,
    windowName,
    `width=${width},height=${height},left=${left},top=${top},scrollbars=yes,resizable=yes`
  );
}

export function openOAuthPopup(
  authUrl: string,
  windowName: string
): Window | null {
  return openCenteredWindow(authUrl, windowName);
}

export function openIsolatedOAuthPopup(authUrl: string): Window | null {
  const popup = openCenteredWindow('about:blank', '_blank');
  if (popup === null) return null;
  popup.opener = null;
  popup.location.replace(authUrl);
  return popup;
}

export interface OAuthPopupMessage {
  type?: string;
  error?: string;
  code?: string;
  account?: unknown;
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

const CLOSED_POLL_MS = 250;
const CLOSED_GRACE_MS = 2000;

interface MirrorSnapshot {
  present: boolean;
  stored: StoredOAuthPopupResult | null;
}

export function waitForOAuthPopup(
  popup: Window,
  options: {
    successType: string;
    errorType: string;
    flowId?: string | null;
    onSuccess?: (payload: OAuthPopupMessage) => void;
  }
): Promise<OAuthPopupMessage> {
  return new Promise<OAuthPopupMessage>((resolve, reject) => {
    let settled = false;
    let closedAt: number | null = null;
    const startedAt = Date.now();

    function cleanup(): void {
      clearInterval(checkClosed);
      window.removeEventListener('message', handleMessage);
      window.removeEventListener('storage', handleStorageMirror);
    }

    function diagnostics(snapshot: MirrorSnapshot): OAuthPopupDiagnostics {
      const stored = snapshot.stored;
      const payloadType = stored?.payload?.type;
      const elapsed_ms = Date.now() - startedAt;
      const flow_id_present = Boolean(options.flowId);
      const mirror_present = snapshot.present;
      const mirror_flow_match = Boolean(options.flowId) && stored?.flowId === options.flowId;
      const mirror_fresh = typeof stored?.at === 'number' && stored.at >= startedAt;
      const mirror_payload_type = typeof payloadType === 'string' ? payloadType : null;
      return {
        elapsed_ms,
        flow_id_present,
        mirror_present,
        mirror_flow_match,
        mirror_fresh,
        mirror_payload_type,
      };
    }

    function settle(outcome: OAuthPopupOutcome, snapshot?: MirrorSnapshot): void {
      if (settled) return;
      settled = true;
      cleanup();
      popup.close();
      if (outcome.ok) resolve(outcome.payload);
      else reject(new OAuthError('oauth-failed', outcome.error, outcome.providerCode, diagnostics(snapshot ?? readMirror())));
    }

    function handlePayload(message: OAuthPopupMessage | null, snapshot?: MirrorSnapshot): void {
      if (!message || typeof message !== 'object') return;
      if (message.type === options.successType) {
        try {
          if (!settled) options.onSuccess?.(message);
        } finally {
          settle({ ok: true, payload: message }, snapshot);
        }
      } else if (message.type === options.errorType) {
        settle({ ok: false, error: message.error, providerCode: message.code }, snapshot);
      }
    }

    function handleMessage(event: MessageEvent): void {
      if (settled) return;
      if (event.origin !== window.location.origin) return;
      handlePayload(event.data as OAuthPopupMessage | null);
    }

    function parseMirror(raw: string | null): MirrorSnapshot {
      if (typeof raw !== 'string') return { present: false, stored: null };
      try {
        const stored = JSON.parse(raw) as StoredOAuthPopupResult;
        if (!stored || typeof stored !== 'object') return { present: true, stored: null };
        return { present: true, stored };
      } catch {
        return { present: true, stored: null };
      }
    }

    function readMirror(): MirrorSnapshot {
      try {
        return parseMirror(window.localStorage?.getItem(OAUTH_POPUP_RESULT_STORAGE_KEY) ?? null);
      } catch {
        return { present: false, stored: null };
      }
    }

    function settleFromMirror(snapshot: MirrorSnapshot): boolean {
      const stored = snapshot.stored;
      if (!stored) return false;
      if (!options.flowId || stored.flowId !== options.flowId) return false;
      if (typeof stored.at !== 'number' || stored.at < startedAt) return false;
      const payload = stored.payload ?? null;
      if (!payload || (payload.type !== options.successType && payload.type !== options.errorType)) {
        return false;
      }
      handlePayload(payload, snapshot);
      return settled;
    }

    function handleStorageMirror(event: StorageEvent): void {
      if (settled) return;
      if (event.key !== OAUTH_POPUP_RESULT_STORAGE_KEY || typeof event.newValue !== 'string') return;
      settleFromMirror(parseMirror(event.newValue));
    }

    const checkClosed = setInterval(() => {
      if (settled || !popup.closed) return;
      const now = Date.now();
      if (closedAt === null) closedAt = now;
      const snapshot = readMirror();
      if (settleFromMirror(snapshot)) return;
      if (now - closedAt >= CLOSED_GRACE_MS) {
        settled = true;
        cleanup();
        reject(new OAuthError('popup-closed', undefined, diagnostics(snapshot)));
      }
    }, CLOSED_POLL_MS);

    window.addEventListener('message', handleMessage);
    window.addEventListener('storage', handleStorageMirror);
  });
}
