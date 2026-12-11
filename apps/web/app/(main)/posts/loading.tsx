import { BoneyardSkeleton } from '@/components/ui/boneyard-skeleton';
import { CalendarLoadingSkeleton } from './loading-skeleton';

export default function PostsLoading(): React.JSX.Element {
  return <BoneyardSkeleton name="posts-calendar" loading fallback={<CalendarLoadingSkeleton weeks={6} />} />;
}
