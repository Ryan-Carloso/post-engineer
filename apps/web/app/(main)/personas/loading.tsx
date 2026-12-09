import { BoneyardSkeleton } from '@/components/ui/boneyard-skeleton';
import { PersonasPageSkeleton } from './page-skeleton';

export default function PersonasLoading(): React.JSX.Element {
  return <BoneyardSkeleton name="personas" loading fallback={<PersonasPageSkeleton />} />;
}
