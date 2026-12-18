'use client';

import { AccountPanel } from '@/components/ui/account-panel';
import { BoneyardSkeleton } from '@/components/ui/boneyard-skeleton';
import { AccountSkeleton } from './account-skeleton';
import { AccountTitle } from './account-title';

export default function AccountPage() {
  return (
    <BoneyardSkeleton name="account" loading={false} fallback={<AccountSkeleton />}>
      <div data-testid="account-page" className="mx-auto w-full max-w-2xl">
        <AccountTitle />
        <AccountPanel showVersionBadge />
      </div>
    </BoneyardSkeleton>
  );
}
