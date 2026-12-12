import { BoneyardSkeleton } from '@/components/ui/boneyard-skeleton';
import { NewPostSkeleton } from './new-post-skeleton';

export default function NewPostLoading(): React.JSX.Element {
  return <BoneyardSkeleton name="new-post" loading fallback={<NewPostSkeleton />} />;
}
