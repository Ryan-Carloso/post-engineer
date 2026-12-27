'use client';

import type { ReactNode } from 'react';
import { MetaNotice } from '@/components/ui/meta-notice';
import { useI18n } from '@/lib/i18n/provider';

export function AccountsFrame({ children }: { children: ReactNode }): ReactNode {
  const { t } = useI18n();
  return (
    <section className="space-y-6">
      <h2 className="text-2xl font-semibold tracking-tight text-ink">{t('accounts.title')}</h2>
      {children}
      <MetaNotice testId="meta-restricted-notice" title={t('accounts.metaRestrictedTitle')} message={t('accounts.metaRestrictedHint')} />
    </section>
  );
}
