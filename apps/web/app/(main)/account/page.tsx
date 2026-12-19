'use client';

import { AccountPanel } from '@/components/ui/account-panel';
import { PageHeader } from '@/components/ui/page-header';
import { useI18n } from '@/lib/i18n/provider';

export default function AccountPage() {
  const { t } = useI18n();
  return (
    <div data-testid="account-page" className="mx-auto w-full max-w-2xl">
      <PageHeader variant="simple" title={t('account.title')} description={t('account.subtitle')} />
      <AccountPanel showVersionBadge />
    </div>
  );
}
