import { BoneyardSkeleton } from '@/components/ui/boneyard-skeleton';
import { AccountSkeleton } from './account-skeleton';

export default function AccountLoading(): React.JSX.Element {
  return <BoneyardSkeleton name="account" loading fallback={<AccountSkeleton />} />;
}
