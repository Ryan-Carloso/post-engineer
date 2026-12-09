import { BoneyardSkeleton } from '@/components/ui/boneyard-skeleton';
import { ReviewSkeleton } from './review-skeleton';

export default function ReviewLoading(): React.JSX.Element {
  return <BoneyardSkeleton name="posts-review" loading fallback={<ReviewSkeleton />} />;
}
