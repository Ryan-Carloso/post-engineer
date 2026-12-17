'use client';

import type { ReactNode } from 'react';
import { useI18n } from '@/lib/i18n/provider';
import { whatsappUrl } from '@/lib/public-links';

export function MetaRestrictedNotice(): ReactNode {
  const { t } = useI18n();
  return (
    <div data-testid="meta-restricted-notice" className="rounded-2xl bg-warning-soft px-4 py-3 ring-1 ring-hairline">
      <p className="text-sm font-semibold text-warning">{t('accounts.metaRestrictedTitle')}</p>
      <p className="mt-1 text-sm text-ink-soft">
        {t('accounts.metaRestrictedHint')}{' '}
        <a href={whatsappUrl()} target="_blank" rel="noreferrer" className="font-semibold underline">
          WhatsApp
        </a>
      </p>
    </div>
  );
}
