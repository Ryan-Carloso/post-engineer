'use client';

import type { ReactNode, RefObject } from 'react';
import { MetaNotice } from '@/components/ui/meta-notice';
import { useI18n } from '@/lib/i18n/provider';
import { AccountsHeader } from './accounts-header';

export function AccountsFrame({ children, sectionRef }: { children: ReactNode; sectionRef?: RefObject<HTMLElement | null> }): ReactNode {
  const { t } = useI18n();
  return (
    <section ref={sectionRef} id="networks" className="scroll-mt-24 space-y-6">
      <AccountsHeader />
      {children}
      <MetaNotice testId="meta-restricted-notice" title={t('accounts.metaRestrictedTitle')} message={t('accounts.metaRestrictedHint')} />
    </section>
  );
}
