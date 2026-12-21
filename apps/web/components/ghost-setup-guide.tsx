'use client';

import type { ReactNode } from 'react';
import type { TranslationKey } from '@/lib/i18n';
import { ERROR_CODES } from '@/lib/error-codes';
import { useI18n } from '@/lib/i18n/provider';

export function ghostConnectErrorKey(code: unknown): TranslationKey {
  if (code === ERROR_CODES.GHOST_INVALID_ADMIN_URL) return 'accounts.ghostErrorInvalidUrl';
  if (code === ERROR_CODES.GHOST_INVALID_API_KEY) return 'accounts.ghostErrorInvalidKey';
  if (code === ERROR_CODES.GHOST_CREDENTIAL_REJECTED) return 'accounts.ghostErrorCredentialRejected';
  if (code === ERROR_CODES.GHOST_ACCESS_FORBIDDEN) return 'accounts.ghostErrorForbidden';
  if (code === ERROR_CODES.GHOST_SITE_NOT_FOUND) return 'accounts.ghostErrorSiteNotFound';
  if (code === ERROR_CODES.GHOST_INVALID_RESPONSE) return 'accounts.ghostErrorInvalidResponse';
  if (code === ERROR_CODES.GHOST_URL_NOT_ALLOWED) return 'accounts.ghostErrorUrlNotAllowed';
  if (code === ERROR_CODES.GHOST_UNAVAILABLE) return 'accounts.ghostErrorUnavailable';
  return 'accounts.ghostConnectError';
}

export function GhostSetupGuide(): ReactNode {
  const { t } = useI18n();
  return (
    <div className="grid gap-2">
      <p className="text-sm font-medium text-ink-soft">{t('accounts.ghostSetupTitle')}</p>
      <ol className="grid list-decimal gap-1 pl-5 text-xs leading-5 text-muted-text">
        <li>{t('accounts.ghostSetupIntegration')}</li>
        <li>{t('accounts.ghostSetupKey')}</li>
        <li>{t('accounts.ghostSetupUrl')}</li>
      </ol>
    </div>
  );
}
