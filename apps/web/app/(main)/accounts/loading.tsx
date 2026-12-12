import { BoneyardSkeleton } from '@/components/ui/boneyard-skeleton';
import { AccountsSkeleton } from './accounts-skeleton';

export default function AccountsLoading(): React.JSX.Element {
  return <BoneyardSkeleton name="accounts" loading fallback={<AccountsSkeleton />} />;
}
