'use client';

import { DeferredLoading } from '@/components/ui/deferred-loading';
import { useI18n } from '@/lib/i18n/provider';
import { AccountsFrame } from './accounts-frame';

export default function AccountsLoading(): React.JSX.Element {
  const { t } = useI18n();
  return (
    <AccountsFrame>
      <DeferredLoading loading label={t('accounts.loading')} />
    </AccountsFrame>
  );
}
