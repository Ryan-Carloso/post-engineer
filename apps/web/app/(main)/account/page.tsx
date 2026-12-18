'use client';

import { AccountPanel } from '@/components/ui/account-panel';
import { BoneyardSkeleton } from '@/components/ui/boneyard-skeleton';
import { AccountSkeleton } from './account-skeleton';
import { PageHeader } from '@/components/ui/page-header';
import { useI18n } from '@/lib/i18n/provider';

export default function AccountPage() {
  const { t } = useI18n();
  return (
    <BoneyardSkeleton name="account" loading={false} fallback={<AccountSkeleton />}>
      <div data-testid="account-page" className="mx-auto w-full max-w-2xl">
        <PageHeader variant="simple" title={t('account.title')} description={t('account.subtitle')} />
        <AccountPanel showVersionBadge />
      </div>
    </BoneyardSkeleton>
  );
}
