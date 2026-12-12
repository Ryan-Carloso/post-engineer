import { BoneyardSkeleton } from '@/components/ui/boneyard-skeleton';
import { ScriptsSkeleton } from './scripts-skeleton';

export default function ScriptsLoading(): React.JSX.Element {
  return <BoneyardSkeleton name="posts-scripts" loading fallback={<ScriptsSkeleton />} />;
}
