import { BoneyardSkeleton } from '@/components/ui/boneyard-skeleton';
import { PostComposer } from './post-composer';
import { NewPostSkeleton } from './new-post-skeleton';

export default function NewPostPage() {
  return (
    <BoneyardSkeleton name="new-post" loading={false} fallback={<NewPostSkeleton />}>
      <PostComposer />
    </BoneyardSkeleton>
  );
}
