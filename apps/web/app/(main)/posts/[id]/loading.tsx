import { BoneyardSkeleton } from '@/components/ui/boneyard-skeleton';
import { PostDetailSkeleton } from './post-detail-skeleton';

export default function PostDetailLoading(): React.JSX.Element {
  return <BoneyardSkeleton name="post-detail" loading fallback={<PostDetailSkeleton />} />;
}
