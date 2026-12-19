'use client';

import type { ReactNode } from 'react';
import { MetaNotice } from '@/components/ui/meta-notice';
import { useI18n } from '@/lib/i18n/provider';
import { AccountsHeader } from './accounts-header';

export function AccountsFrame({ children }: { children: ReactNode }): ReactNode {
  const { t } = useI18n();
  return (
    <div className="mx-auto flex w-full max-w-375 flex-col gap-5 lg:gap-6">
      <AccountsHeader />
      <MetaNotice testId="meta-restricted-notice" title={t('accounts.metaRestrictedTitle')} message={t('accounts.metaRestrictedHint')} />
      {children}
    </div>
  );
}
