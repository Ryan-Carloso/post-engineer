'use client';

import { AccountPanel } from '@/components/ui/account-panel';
import { PageHeader } from '@/components/ui/page-header';
import { DeleteAccountSection } from './delete-account-section';
import { useI18n } from '@/lib/i18n/provider';

export default function AccountPage() {
  const { t } = useI18n();
  return (
    <div data-testid="account-page" className="mx-auto w-full max-w-xl">
      <PageHeader title={t('account.title')} className="mb-5" />
      <AccountPanel />
      <DeleteAccountSection />
    </div>
  );
}
